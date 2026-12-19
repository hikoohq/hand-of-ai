简体中文 | [English](./README_EN.md)

[![Hikoo](https://img.shields.io/badge/Project-Hikoo-blue)](https://github.com/hikoohq/hikoo)
[![Releases](https://img.shields.io/badge/Desktop-Releases-blue)](https://github.com/hikoohq/hand-of-ai/releases/latest)
[![Website](https://img.shields.io/badge/Hikoo-Website-555)](https://hikoohq.com)
[![License](https://img.shields.io/badge/License-Apache--2.0-green)](./LICENSE)

# AI之手 · Hand of AI — Skill 与 MCP 工具管理

AI之手管理 Hikoo 的 Skill、MCP 服务和工具组合。它可以在 Hikoo 主应用中使用，也提供独立桌面窗口。

## 核心能力

- 在 `~/.hikoo` 管理开放格式的 Skill 包，登记本机 stdio 与远程 HTTP/SSE MCP 服务，并查看系统按角色自动注入的内置 MCP。
- 使用前由底座预览并确认 MCP 的实际命令或端点，运行时分开注入所需凭据。
- 将 Skill 和 MCP 归入可复用的工具组合。会话启动时去重并固定本次会话使用的工具。
- 查询 Skill 和 MCP 在工具组合与身份中的使用情况。
- 从 Market of AI 采用资源，或导出并提交可共享的工具配置。

## 下载安装

AI之手独立窗口安装包在本仓发布。请从 [Hand of AI Releases](https://github.com/hikoohq/hand-of-ai/releases/latest) 选择适合系统与架构的 `Hand-of-AI-` 安装包。

在 Hikoo 内使用时，请从 [Hikoo Releases](https://github.com/hikoohq/hikoo/releases/latest) 选择对应的 `Hikoo-` 主应用安装包。

## 从源码构建

使用 Git、Node.js 22.12 或更新版本与 pnpm 10.31.0。从本仓根目录开始。

1. 在相邻目录检出底座，以 `vortex.ref` 指定的提交为准。已有相邻副本时跳过克隆。

   ```sh
   git clone https://github.com/hikoohq/vortex-of-ai.git ../vortex-of-ai
   git -C ../vortex-of-ai checkout --detach "$(cat vortex.ref)"
   ```

2. 在相邻的 `vortex-of-ai` 目录安装依赖并构建底座。

   ```sh
   (cd ../vortex-of-ai && pnpm install --frozen-lockfile && pnpm run build)
   ```

3. 在本仓安装依赖并构建插件与界面产物。

   ```sh
   pnpm install --frozen-lockfile && pnpm run build
   ```

运行 `pnpm run verify` 检查仓库健康、类型与依赖边界，并执行测试。

单独运行时可用 `pnpm run build` 构建插件、`pnpm run typecheck` 检查类型、`pnpm run test` 运行测试，或用 `pnpm run check:boundaries` 检查依赖边界。

## 相关仓库与许可

- [Hikoo 主仓](https://github.com/hikoohq/hikoo) 提供产品总览与主应用安装包。
- [Vortex of AI](https://github.com/hikoohq/vortex-of-ai) 提供桌面基座与插件运行时。
- 本仓采用 [Apache-2.0](./LICENSE) 许可。归属声明见 [NOTICE](./NOTICE)。
