import type { PluginHostBridge, UserTagsStoreFile } from "@hikoo-core/ai-law-contracts";
import { resolveResourceUserTags, type Combination, type Mcp, type Skill } from "@hikoo-core/ai-scroll-spec";

type UserTagResource = Pick<Skill | Mcp | Combination, "kind" | "id">;
export class UserTagsClient {
  constructor(private readonly host: PluginHostBridge) {}

  list(): Promise<UserTagsStoreFile> {
    return this.host.callCapability("hikoo.core", "tags.list", {}, { pluginId: "vortex.core" });
  }

  get({ kind, id }: UserTagResource): Promise<string[]> {
    return this.host.callCapability("hikoo.core", "tags.get", { kind, id }, { pluginId: "vortex.core" });
  }

  forResource({ kind, id }: UserTagResource, store: UserTagsStoreFile): string[] {
    return resolveResourceUserTags(store, kind, id);
  }

  async set(kind: UserTagResource["kind"], id: string, tags: string[]): Promise<void> {
    await this.host.callCapability("hikoo.core", "tags.set", { kind, id, tags }, { pluginId: "vortex.core" });
  }

  async remove(kind: UserTagResource["kind"], id: string): Promise<void> {
    await this.host.callCapability("hikoo.core", "tags.remove", { kind, id }, { pluginId: "vortex.core" });
  }
}
