import { randomUUID } from "node:crypto";
import { chmod, copyFile, cp, lstat, mkdir, mkdtemp, readFile, readdir, realpath, rename, rm, stat, symlink, writeFile } from "node:fs/promises";
import { dirname, join, relative, sep } from "node:path";
import { failedPrecondition, invalidArgument } from "@hikoo-core/ai-law-contracts";
import { isPublicMarketSkillPath, marketPathParts, putSkill, readResource, removeResource, SKILL_FRONTMATTER_MAX_ALIASES, splitFrontmatter, type Document, type Skill } from "@hikoo-core/ai-scroll-spec";
import { isPathWithin } from "@hikoo-core/ai-tide-core";

const excluded = new Set([".git", ".DS_Store", "node_modules", "__pycache__"]);
const skipped = (name: string) => excluded.has(name) || (name.startsWith(".") && name.endsWith(".tmp"));
const localEditPrivate = (name: string) => skipped(name) || name.toLowerCase().startsWith(".env");
export const skillMarketExclusions = [".hikoo-*", ".DS_Store", ".git", ".env*（*.example 除外）", "node_modules", "__pycache__", ".*.tmp"] as const;
const marketPrivate = (name: string) => !isPublicMarketSkillPath(name);

async function checkedSkillPath(root: string, name: string): Promise<string> {
  const path = await realpath(join(root, name));
  if (!isPathWithin(root, path)) {
    throw invalidArgument(
      `Skill 导入失败，文件「${name}」链接到了 Skill 目录之外。请移除该快捷方式/软链接，或把真实文件放进目录后重试。`,
      { code: "SKILL_SYMLINK_ESCAPE", name },
    );
  }
  return path;
}

async function skillFiles(root: string, skip = skipped) {
  const files: { name: string; path: string; mode: number }[] = [];
  async function visit(name: string, parents: string[]): Promise<void> {
    const path = await checkedSkillPath(root, name);
    if (relative(root, path).split(sep).some(skip)) return;
    const info = await stat(path);
    if (info.isFile()) {
      files.push({ name, path, mode: info.mode & 0o100 ? 0o700 : 0o600 });
      return;
    }
    if (!info.isDirectory() || parents.includes(path)) throw invalidArgument("Unsupported or cyclic skill entry: " + name);
    for (const child of await readdir(path)) {
      if (!skip(child)) await visit(name ? name + "/" + child : child, [...parents, path]);
    }
  }
  await visit("", []);
  return files;
}

export type MarketSkillFiles = Record<string, { contentBase64: string; mode: "100644" | "100755" }>;

export async function readMarketSkillFiles(skill: Skill): Promise<MarketSkillFiles> {
  const entries = await skillFiles(skill.root, name => skipped(name) || marketPrivate(name));
  return Object.fromEntries(await Promise.all(entries.map(async ({ name, path, mode }) => [name, {
    contentBase64: (await readFile(path)).toString("base64"), mode: mode === 0o700 ? "100755" : "100644",
  } as const])));
}

async function preserveLocalSkillFiles(root: string, stage: string, preserve: (name: string) => boolean, preservePrivateLinks = false) {
  const gitEntries: string[] = [];
  async function copy(name: string, linkTarget?: string) {
    const from = join(root, name), to = join(stage, name);
    try {
      if (await lstat(to).catch((error: NodeJS.ErrnoException) => {
        if (error.code !== "ENOENT") throw error;
      })) return;
      await mkdir(dirname(to), { recursive: true, mode: 0o700 });
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code === "ENOTDIR" || code === "EEXIST")
        throw failedPrecondition("新版 Skill 的文件与本地文件所在目录冲突，已取消更新。请先迁移该目录中的本地文件。", { directory: dirname(name) });
      throw error;
    }
    if (linkTarget) {
      const type = (await stat(linkTarget)).isDirectory() ? "dir" : "file";
      await symlink(relative(dirname(from), linkTarget), to, type);
    } else {
      await cp(from, to, { recursive: true, verbatimSymlinks: true, force: false, errorOnExist: true });
    }
  }
  async function visit(dir: string): Promise<void> {
    for (const entry of await readdir(join(root, dir), { withFileTypes: true })) {
      if (!dir && entry.name === ".hikoo-skill.json") continue;
      const name = join(dir, entry.name);
      if (entry.name === ".git" && preserve(entry.name)) gitEntries.push(name);
      else if (preservePrivateLinks && entry.isSymbolicLink() && !skipped(entry.name)) {
        const target = await checkedSkillPath(root, name);
        if (preserve(entry.name) || relative(root, target).split(sep).some(preserve)) await copy(name, target);
      } else if (preserve(entry.name)) await copy(name);
      else if (entry.isDirectory() && !skipped(entry.name)) await visit(name);
    }
  }
  await visit("");
  for (const name of gitEntries) await copy(name);
}

export function preserveSkillEditFiles(skill: Skill, stage: string) {
  return preserveLocalSkillFiles(skill.root, stage, localEditPrivate, true);
}

export async function putMarketSkill(home: string, id: string, files: MarketSkillFiles, metadata: Document, current?: Skill) {
  const decoded = Object.fromEntries(Object.entries(files).flatMap(([name, { contentBase64, mode }]) => {
    const parts = marketPathParts(name);
    if (parts.some(marketPrivate)) return [];
    if (parts.some(skipped)) throw invalidArgument("Invalid market Skill file: " + name);
    const bytes = Buffer.from(contentBase64, "base64");
    if (bytes.toString("base64") !== contentBase64) throw invalidArgument("Invalid base64 for Skill file: " + name);
    return [[name, { bytes, executable: mode === "100755" }] as const];
  }));
  if (!Object.hasOwn(decoded, "SKILL.md")) throw invalidArgument("Missing SKILL.md.");
  let markdown: string;
  try { markdown = new TextDecoder("utf-8", { fatal: true }).decode(decoded["SKILL.md"].bytes); }
  catch { throw invalidArgument("SKILL.md must be valid UTF-8."); }
  const front = splitFrontmatter(markdown, { strict: true, label: "SKILL.md", maxAliasCount: SKILL_FRONTMATTER_MAX_ALIASES });
  if (typeof front?.data.name !== "string" || !front.data.name.trim() ||
      typeof front.data.description !== "string" || !front.data.description.trim()) {
    throw invalidArgument("SKILL.md frontmatter requires a name and description.");
  }
  return putSkill(home, id, { files: decoded }, metadata, current !== undefined,
    current && (stage => preserveLocalSkillFiles(current.root, stage, marketPrivate)));
}

export async function removeMarketSkill(home: string, id: string) {
  const source = join(home, "skills", id);
  const entry = await lstat(source).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== "ENOENT") throw error;
  });
  if (!entry?.isDirectory()) return removeResource(home, "skill", id);
  await readResource(home, "skill", id);

  const archive = join(home, "skills-archived");
  try {
    await mkdir(archive, { recursive: true, mode: 0o700 });
    if (!(await lstat(archive)).isDirectory()) throw new Error("Expected a local Skill archive directory.");
    await rename(source, join(archive, id + "-" + randomUUID()));
  } catch {
    throw failedPrecondition("无法归档 Skill 本地文件，卸载已取消。", { id });
  }
  return true;
}

export async function putSkillEdits(
  home: string, skill: Skill, patch: Document, files: Record<string, string>, prepareStage?: (stage: string) => Promise<void>,
) {
  const stage = await mkdtemp(join(home, ".hikoo-skill-edit-"));
  try {
    for (const { name, path, mode } of await skillFiles(skill.root, localEditPrivate)) {
      const target = join(stage, name);
      await mkdir(dirname(target), { recursive: true, mode: 0o700 });
      await copyFile(path, target);
      await chmod(target, mode);
    }
    for (const [name, content] of Object.entries(files)) {
      const parts = marketPathParts(name);
      if (parts.some(localEditPrivate)) throw invalidArgument("Invalid skill file: " + name);
      const target = join(stage, ...parts);
      await mkdir(dirname(target), { recursive: true, mode: 0o700 });
      await writeFile(target, content, { mode: 0o600 });
    }
    return await putSkill(home, skill.id, { directory: stage }, patch, true, prepareStage);
  } finally {
    await rm(stage, { recursive: true, force: true }).catch(() => undefined);
  }
}
