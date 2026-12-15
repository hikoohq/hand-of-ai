# AI 之手 · Hand of AI

AI 之手是 Hikoo 的 Skill、MCP 与组合管理插件。桌面壳可以单独打开工具窗口。Skill、MCP、组合和 Harness 的公开文件都位于 `HIKOO_HOME`（默认 `~/.hikoo`），也可由其他程序按开放规范读写。

## 下载安装

AI之手（Hand of AI）既内置于 **Hikoo** 主应用，也提供独立桌面应用安装包（`Hand-of-AI-*`），请前往 [Hikoo Releases](https://github.com/hikoohq/hikoo/releases) 或 [Hikoo 官网下载页](https://hikoohq.com/download) 下载（macOS / Windows / Linux）。

> 所有 6 款 Hikoo 桌面应用均统一由 [`hikoohq/hikoo`](https://github.com/hikoohq/hikoo/releases) 发版，本仓不单独重复上传安装包。

- **资源管理**支持导入 Skill、登记 MCP、编辑组合和标签。删除资源后，已运行会话继续使用启动时的冻结副本。
- **凭据**在 Hikoo 主窗口录入。插件只展示键名及配置状态。后台根据配置、可执行目标和选定的 Harness 验证确认记录，再为连接检查和运行注入凭据。
- **工具组合**按类型与目标去重；配置冲突需修改来源。v1 在启动时冻结所选内容，遇到显式历史版本会终止准备并提示原因。
- **市场分类与本机标签**各自存储。资源以 `categories` 保存分类，读取旧资源时会识别单选 `category`。本机标签通过 Core 的 `tags.*` 写入，旧宿主仍能读取已在资源中保存的标签。
- **市场同步**通过 `market.skills.export/apply` 与 `market.mcps.export/apply` 供 `hikoo.market` 导出纯资源并按 `expectedRevision` 写回本机。`tooling.consumers` 用于查询真实使用方。材料记录由后台按调用身份管理。

依赖的 `vortex-of-ai` 工作区与本仓库放在同一级目录；先在那里执行 `pnpm install` 和 `pnpm build`，再在此执行 `pnpm install`、`pnpm build`、`pnpm typecheck` 和 `pnpm check:boundaries`。

`pnpm pack:release --key <Ed25519私钥文件> --out <目录>` 会生成自包含 ESM 后端、Weaver 页面资源、压缩包、SHA-256 与签名 JSON。签名覆盖插件 ID、版本、目标平台与完整压缩包摘要。使用 Hikoo CLI 的 `install` 命令安装压缩包和签名文件，再用 `--open hikoo.hand-of-ai` 打开窗口。
