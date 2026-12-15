# MarkLite

> 轻量、极速、贴合 macOS 原生美学的类 Typora Markdown 编辑器，内置多模型 AI 定制能力与零侵入划词批注。

![macOS](https://img.shields.io/badge/macOS-13%2B-000000?logo=apple)
![Swift](https://img.shields.io/badge/Swift-6-F05138?logo=swift)
![Bundle Size](https://img.shields.io/badge/App%20Size-~5.7%20MB-34C759)
![License](https://img.shields.io/badge/License-MIT-007AFF)

![MarkLite 浅色主题实景](docs/screenshots/01-editor-light.png)

---

## 核心特性

### 1. macOS 原生体验与多标签多格式工作台
- **仅 ~7.4 MB 安装包**：采用 **Swift 6 + AppKit + 系统 WKWebView** 混合架构，无需打包冗余 Chromium，零外部 Swift 依赖，10 秒即可本地编译出原生 `.app`。
- **Notepad++ 风格多开标签页**：支持同时打开多份文档（`⌘T` 新建、`⌘W` 关闭、`⌃Tab` / `⌘1~9` 极速切签），关闭自动持久化会话与未保存草稿，重启无损恢复。
- **多格式轻量分流（零臃肿）**：
  - **Markdown（`.md`/`.mdx`）**：所见即所得 + YAML Frontmatter 属性卡 + `⌘/` 源码模式；
  - **JSON / TXT / 代码文件（`.json`/`.txt`/`.js`/`.ts`/`.yaml`/`.py` 等）**：带行号可编辑工作区、JSON 实时语法诊断与一键格式化/压缩、`lowlight` 语法高亮预览及一键复制全文，批注强制外部侧存（原文件 100% 零污染）；
  - **HTML（`.html`/`.htm`）**：零系统权限隔离沙箱预览（`sandbox="allow-scripts"`）+ 一键切换源码视图与系统浏览器打开。
- **贴合原生视觉与交互**：`NSVisualEffectView` 原生毛玻璃侧边栏、双击顶部标题栏原生放大/还原窗口、macOS 系统设置风格浅色毛玻璃偏好设置窗口（`⌘,`）、文件/文件夹/图片直接拖拽即开。
- **本地防丢版本历史（`⌘Y`）**：在首次编辑前、`⌘S` 保存、AI 写回前及回退前自动生成外部侧存快照，支持手动星标里程碑、红绿行级 LCS Diff 对比与一键无损回退。

### 2. 类 Typora 所见即所得 + AI 时代 Markdown 兼容
- **经典双主题**：内置 Typora 风格 **GitHub 浅色** 与 **Night 深色** 主题，支持源码模式一键切换（`⌘/`）、专注模式（`⌘⇧F`）、文内查找替换（`⌘F`）、原生导出纯净多页 PDF / 自包含 HTML。
- **YAML Frontmatter 属性卡片**：打开 `SKILL.md`、`CLAUDE.md`、`AGENTS.md` 或博客文章时，自动解析顶部 `--- ... ---` 为可折叠双列属性卡片，支持切换原码编辑并 100% 无损写回。
- **AI 时代语法全兼容**：
  - **GitHub Alerts / Obsidian Callouts**（`> [!NOTE]` / `[!TIP]` / `[!IMPORTANT]` / `[!WARNING]` / `[!CAUTION]`）五色原生提示卡；
  - **AI 规则伪 XML 标签防吞**：自动保护 `<rule>`、`<example>`、`<instructions>` 等规则标签不被编辑器吞掉，同时原生支持 `<details><summary>` 折叠块；
  - **代码块、公式与图表**：100+ 语言语法高亮 + 右上角语言角标与一键复制、KaTeX 数学公式（`$$...$$` / ```` ```math ````）、Mermaid 流程图实时预览、可视化表格增删行列浮条、`⌘V` 粘贴截图自动落盘至 `./assets/`。

### 3. 零侵入划词批注（评论、标色、书签、AI 解释）
- 选中正文点击**右键**或使用快捷键：标红（`⌘⇧R`）、标蓝（`⌘⇧B`）、荧光高亮（`⌘⇧H`）、波浪下划线（`⌘⇧U`）、评论（`⌘⇧M`）、标签（`⌘⇧T`）、书签（`⌘D`）、AI 生成解释（`⌘⇧E`）。
- 贴合光标的 **macOS 毛玻璃悬浮评论/标签输入框**，正文零排版挤压，Hover 悬浮查看详情。
- 默认以隐藏注释块 `<!-- marklite-annotations: {...} -->` 写入 `.md` 文件最末尾（GitHub / Typora 打开完全不可见，拷贝单文件不丢批注），也可在设置中切换「外部侧存」实现原文件 0 改动。
- 左侧「标记」面板汇总全文批注，支持**一键复制改稿 Prompt** 或 **✦ AI 按批注自动改稿**。

### 4. 可定制多模型 AI 工作流
- **多模型配置中心**：支持 DeepSeek、本地 Ollama 及所有 OpenAI 协议兼容接口；网络请求由 Swift 原生 `URLSession` SSE 流式直连，彻底规避 CORS；API Key 仅保存在本机 `~/.marklite/config.json`，永不入仓。
- **自定义 AI 指令模板**：自由增删 Prompt 模板（如总结选中数据、整理表格、润色、中英互译），实时同步到右键菜单，流式输出 Diff 预览卡片支持「插入下方 / 替换选中 / 复制 / 取消」。
- **文档侧边栏 Copilot（`⌘⇧A`）**：基于当前文档上下文连续追问，支持一键将回答插入正文末尾。

---

## 更多界面预览

| Night 深色主题 + 右侧 Copilot + 左侧批注标记 | 多模型与自定义 AI 指令配置中心 |
| :---: | :---: |
| ![Night + Copilot](docs/screenshots/02-editor-night-copilot.png) | ![AI Settings](docs/screenshots/03-settings-ai.png) |

---

## 常用快捷键

| 功能 | 快捷键 | 功能 | 快捷键 |
| :--- | :--- | :--- | :--- |
| 保存 / 打开 / 新建 | `⌘S` / `⌘O` / `⌘N` | 切换源码模式 | `⌘/` |
| 查找与替换 | `⌘F` | 专注模式 | `⌘⇧F` |
| 切换左侧栏 | `⌘⇧L` | 切换 AI Copilot | `⌘⇧A` |
| 打开 AI 与偏好设置 | `⌘,` | 在浏览器打开链接 | `⌘ + 点击` |
| 标红 / 标蓝 / 高亮 / 下划线 | `⌘⇧R` / `⌘⇧B` / `⌘⇧H` / `⌘⇧U` | 评论 / 标签 / 书签 / AI 解释 | `⌘⇧M` / `⌘⇧T` / `⌘D` / `⌘⇧E` |

---

## 下载与安装（macOS 13+，无需本地编译）

1. 前往 [**Releases 页面**](https://github.com/wolfsheep/marklite/releases/latest) 下载 `MarkLite-v*-macOS-arm64.dmg`（或 `.zip`）；
2. 打开 `.dmg`，将 `MarkLite.app` 拖入 `Applications` 文件夹；
3. **首次打开解除 macOS 隔离提示**（因使用免费自签名，未购 Apple 公证证书，只需执行一次）：
   ```bash
   xattr -cr /Applications/MarkLite.app
   ```
4. **设为 `.md` 默认打开应用**：在 Finder 中右键任意 `.md` 文件 → **显示简介 (`⌘I`)** → **打开方式** 选择 `MarkLite.app` → 点击 **全部更改…**。

### 从源码自行构建

环境要求：Node.js 20+、macOS Xcode Command Line Tools（自带 `swiftc`）。

```bash
# 1. 安装前端依赖
cd web && npm install && cd ..

# 2. 一键构建 MarkLite.app（约 5~10 秒）
./scripts/build_app.sh

# 3. 安装到「应用程序」
cp -R build/MarkLite.app /Applications/
```

---

## 项目结构

```text
marklite/
├── native/                     # Swift 6 + AppKit + WKWebView 原生外壳
│   ├── Info.plist              # macOS .md/.markdown/.mdx 文件关联配置
│   └── Sources/MarkLite/
│       ├── main.swift          # 单实例 AppDelegate、原生菜单栏与文件打开事件
│       ├── MainWindowController.swift  # 毛玻璃窗口、拖拽拦截、WKUIDelegate、本地资源协议
│       └── WebBridge.swift     # 文件读写、Finder 定位、PDF/HTML 导出、原生 SSE 流式 AI
├── web/                        # Vite + TypeScript + TipTap (ProseMirror) 编辑器层
│   └── src/
│       ├── main.ts             # 编辑器主控、快捷键、自动保存、毛玻璃悬浮评论框
│       ├── bridge.ts           # WKWebView Promise 通信桥接
│       ├── editor/             # Frontmatter 卡片、零挤压批注、AI 时代 MD Decoration 插件
│       ├── ai/                 # 流式 AI 服务与设置弹窗
│       └── styles/             # macOS 原生样式与 Typora GitHub/Night 双主题
├── scripts/
│   ├── build_app.sh            # 一键构建 MarkLite.app
│   └── precommit_check.sh      # 提交前隐私/合规/类型/单测/Swift 五重门禁
├── AGENTS.md                   # 工程规范与提交约束
└── LICENSE                     # MIT License
```

---

## 质量门禁与测试

项目内置五重提交前强制检查（本地 `.git/hooks/pre-commit` 与 GitHub Actions CI 自动执行）：

```bash
./scripts/precommit_check.sh
```

检查涵盖：
1. **隐私与敏感信息扫描**：拦截 API Key、Token、私钥与本机绝对路径；
2. **开源合规检查**：校验 `LICENSE` 完整性；
3. **TypeScript 严格类型检查**（`tsc --noEmit`）；
4. **Vitest 单元测试**（Frontmatter、零污染批注、AI 伪 XML 保护等核心逻辑）；
5. **Swift 6 原生层语法校验**（`swiftc -typecheck`）。

---

## License

[MIT](LICENSE) © 2026 yxw
