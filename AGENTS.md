# MarkLite 工程开发与提交规范

> 维护人：`yxw`

## 一、隐私与合规红线（提交硬门禁）
1. **严禁提交任何密钥与个人凭据**：API Key、Token、私钥仅保存在本机 `~/.marklite/config.json`，严禁写入仓库代码、测试或文档。
2. **严禁硬编码本机绝对路径与内网域名**：源码与文档中不得出现 `/Users/<用户名>/` 绝对路径或企业内网地址。
3. **开源许可合规**：本项目采用 MIT License，新增第三方依赖须确认兼容 MIT / Apache-2.0 / BSD 等宽松开源协议，禁止引入 GPL 强传染或商业闭源组件。

## 二、架构与代码约束
1. **原生层（`native/`）**：保持纯 Swift + Apple 系统框架（`AppKit` / `WebKit` / `UniformTypeIdentifiers`），零第三方 Swift 包依赖；主窗口单实例由 `ensureMainController()` 统一管理。
2. **前端编辑层（`web/`）**：严禁直接往 ProseMirror `editor.view.dom` 外部硬插 DOM（会被 DOMObserver 清除），所有扩展渲染必须走 `Decoration.node` / `Decoration.widget` 或标准 TipTap Extension。
3. **批注零污染铁律**：行内标色/评论/标签不得把 `<span>` 噪音塞进 Markdown 正文，统一通过尾部 `<!-- marklite-annotations: {...} -->` 或外部侧存落盘。

## 三、提交前强制检查（`.git/hooks/pre-commit` 自动拦截）
每次 `git commit` 自动执行 `./scripts/precommit_check.sh`，以下任一项失败将拒绝提交：
1. **隐私与敏感信息扫描**（密钥前缀、私钥块、本机路径泄漏）；
2. **合规性检查**（`LICENSE` 存在性校验）；
3. **TypeScript 严格类型检查**（`npx tsc --noEmit`）；
4. **Vitest 单元测试全通过**（`npm test`）；
5. **Swift 原生层语法检查**（`swiftc -typecheck`）。

## 四、E2E 与无头截图约定
- **Playwright 独立脚本通道与异步开签时序** → 独立 Node/Playwright 脚本启动浏览器须与 `web/playwright.config.ts` 对齐显式传 `chromium.launch({ channel: 'chrome' })`（避免缺少独立 `chromium_headless_shell` 报错）；批量调用 `window.__mlEvent('openFile', { path })` 打开多格式标签页时必须逐个串行等待落定，禁止同步循环连发导致异步标签切换竞态覆盖当前激活视图。

---

**最后更新**: 2026-12-15 19:57:54 CST
