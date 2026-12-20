import { Button, CollapsibleDocBlock, StatusBadge } from "@hikoo-core/ai-weaver-ui/react";
import {
  fieldOf,
  marketSourceLabel,
  readItemMarketCategories,
  readItemUserTags,
  type CatalogItem,
  type McpDetail,
  type SkillDetail,
} from "../hand-types.js";
import { t } from "../i18n.js";

export type ComboPreviewEntry =
  | { status: "loading"; digest?: string }
  | { status: "loaded"; kind: "skill"; data: SkillDetail; digest?: string }
  | { status: "loaded"; kind: "mcp"; data: McpDetail; digest?: string }
  | { status: "error"; message: string; digest?: string };

const EXCERPT_MAX_CHARS = 420;

function extractSkillExcerpt(raw: string | undefined): string {
  if (!raw) return "";
  const stripped = raw.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, "").trim();
  if (!stripped) return "";
  if (stripped.length <= EXCERPT_MAX_CHARS) return stripped;
  return `${stripped.slice(0, EXCERPT_MAX_CHARS).trimEnd()}…`;
}

export interface ComboItemPreviewCardProps {
  kind: "skill" | "mcp";
  item: CatalogItem;
  entry: ComboPreviewEntry | undefined;
  onRetry: () => void;
  onOpenDetail: () => void;
}

export function ComboItemPreviewCard({
  kind,
  item,
  entry,
  onRetry,
  onOpenDetail,
}: ComboItemPreviewCardProps) {
  if (!entry || entry.status === "loading") {
    return (
      <div className="hand-combo-preview-card" data-combo-preview-state="loading">
        <div className="hand-combo-preview-status">{t("hand.combo.loading", "正在读取详情…")}</div>
        <div className="hand-combo-preview-foot">
          <Button size="small" variant="quiet" data-action="combo-jump-detail" onClick={onOpenDetail}>
            {t("hand.combo.openDetailEdit", "前往详情页编辑 ↗")}
          </Button>
        </div>
      </div>
    );
  }

  if (entry.status === "error") {
    return (
      <div className="hand-combo-preview-card" data-combo-preview-state="error">
        <div className="hand-combo-preview-error">
          <span>{entry.message}</span>
          <Button size="small" onClick={onRetry}>
            {t("hand.combo.retry", "重试")}
          </Button>
        </div>
        <div className="hand-combo-preview-foot">
          <Button size="small" variant="quiet" data-action="combo-jump-detail" onClick={onOpenDetail}>
            {t("hand.combo.openDetailEdit", "前往详情页编辑 ↗")}
          </Button>
        </div>
      </div>
    );
  }

  if (kind === "skill" && entry.kind === "skill") {
    const detail = entry.data;
    const desc = fieldOf(item, "description").trim();
    const sourceText = detail.harnessSource
      ? t("hand.combo.sourceSymlink", "{name} · 软链", { name: detail.harnessSource.displayName })
      : detail.fromMarket
        ? marketSourceLabel()
        : t("hand.combo.sourceLocal", "本机资源库");
    const tags = [...new Set([...readItemUserTags(item), ...readItemMarketCategories(item)])];
    const excerpt = extractSkillExcerpt(detail.content);

    return (
      <div className="hand-combo-preview-card" data-combo-preview-state="loaded" data-combo-preview-kind="skill">
        <dl className="hand-combo-preview-facts">
          {desc && (
            <div className="hand-combo-preview-fact">
              <dt>{t("hand.combo.fieldDesc", "简介")}</dt>
              <dd>{desc}</dd>
            </div>
          )}
          <div className="hand-combo-preview-fact">
            <dt>{t("hand.combo.fieldSource", "来源")}</dt>
            <dd>{sourceText}</dd>
          </div>
          {tags.length > 0 && (
            <div className="hand-combo-preview-fact">
              <dt>{t("hand.combo.fieldTags", "标签")}</dt>
              <dd>
                <div className="hand-combo-preview-tags">
                  {tags.map((tag) => (
                    <span className="hand-combo-preview-tag" key={tag} title={tag}>
                      {tag}
                    </span>
                  ))}
                </div>
              </dd>
            </div>
          )}
          <div className="hand-combo-preview-fact">
            <dt>{t("hand.combo.fieldExcerpt", "内容摘要")}</dt>
            <dd>
              {excerpt ? (
                <CollapsibleDocBlock
                  summary={t("hand.doc.comboSkillSummary", "查看 Skill 正文摘要")}
                  markdown={excerpt}
                  maxHeight={240}
                />
              ) : (
                <span className="hand-combo-preview-muted">{t("hand.combo.emptyDoc", "暂无正文内容")}</span>
              )}
            </dd>
          </div>
        </dl>
        <div className="hand-combo-preview-foot">
          <Button size="small" variant="quiet" data-action="combo-jump-detail" onClick={onOpenDetail}>
            {t("hand.combo.openDetailEdit", "前往详情页编辑 ↗")}
          </Button>
        </div>
      </div>
    );
  }

  if (kind === "mcp" && entry.kind === "mcp") {
    const detail = entry.data;
    const isStdio = detail.transport === "stdio";
    const commandLine = [detail.command, ...(detail.args ?? [])].filter(Boolean).join(" ").trim();
    const endpointText = isStdio ? commandLine : (detail.url ?? "").trim();
    const secretRows = [...detail.env, ...detail.headers].filter((row) => row.secret !== false);
    const configuredCount = secretRows.filter((row) => row.configured).length;
    const ownershipText = detail.harnessSource
      ? t("hand.combo.sourceMapped", "{name} · 原生映射", { name: detail.harnessSource.displayName })
      : detail.fromMarket
        ? marketSourceLabel()
        : t("hand.combo.sourceLocalMcp", "本机登记");

    return (
      <div className="hand-combo-preview-card" data-combo-preview-state="loaded" data-combo-preview-kind="mcp">
        <dl className="hand-combo-preview-facts">
          <div className="hand-combo-preview-fact">
            <dt>{t("hand.combo.fieldTransport", "协议")}</dt>
            <dd>
              <span className="hand-badge hand-badge--mcp">{detail.transport.toUpperCase()}</span>
            </dd>
          </div>
          {endpointText && (
            <div className="hand-combo-preview-fact">
              <dt>{isStdio ? t("hand.combo.fieldCommand", "执行命令") : t("hand.combo.fieldUrl", "服务地址")}</dt>
              <dd className="sp-mono sp-selectable hand-combo-preview-code">{endpointText}</dd>
            </div>
          )}
          {isStdio && detail.cwd?.trim() && (
            <div className="hand-combo-preview-fact">
              <dt>{t("hand.combo.fieldCwd", "工作目录")}</dt>
              <dd className="sp-mono sp-selectable hand-combo-preview-code">{detail.cwd.trim()}</dd>
            </div>
          )}
          <div className="hand-combo-preview-fact">
            <dt>{t("hand.combo.fieldSecrets", "密钥就绪")}</dt>
            <dd>
              {secretRows.length === 0 ? (
                <StatusBadge tone="idle">{t("hand.combo.secretsNone", "无需凭据")}</StatusBadge>
              ) : configuredCount === secretRows.length ? (
                <StatusBadge tone="ok">
                  {t("hand.combo.secretsReady", "密钥就绪 ({ready}/{total})", {
                    ready: configuredCount,
                    total: secretRows.length,
                  })}
                </StatusBadge>
              ) : (
                <StatusBadge tone="waiting">
                  {t("hand.combo.secretsPartial", "待补齐 ({ready}/{total} 已配置)", {
                    ready: configuredCount,
                    total: secretRows.length,
                  })}
                </StatusBadge>
              )}
            </dd>
          </div>
          <div className="hand-combo-preview-fact">
            <dt>{t("hand.combo.fieldHarness", "归属来源")}</dt>
            <dd>{ownershipText}</dd>
          </div>
        </dl>
        <div className="hand-combo-preview-foot">
          <Button size="small" variant="quiet" data-action="combo-jump-detail" onClick={onOpenDetail}>
            {t("hand.combo.openDetailEdit", "前往详情页编辑 ↗")}
          </Button>
        </div>
      </div>
    );
  }

  return null;
}
