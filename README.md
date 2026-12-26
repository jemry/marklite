# MarkLite

> 轻量、极速、贴合 macOS 原生美学的类 Typora 多标签文档工作台 —— 支持多项目工作区与全文搜索，原生分流 Markdown / JSON / TXT / 代码高亮与 HTML 沙箱预览，内置防丢版本时间机器、多模型 AI 总结解释与零污染划词批注。

![Version](https://img.shields.io/badge/Version-v0.3.1-007AFF)
![macOS](https://img.shields.io/badge/macOS-13%2B%20Universal%20(arm64%20%2B%20x86__64)-000000?logo=apple)
![Swift](https://img.shields.io/badge/Swift-6-F05138?logo=swift)
![DMG Size](https://img.shields.io/badge/DMG-~4.4%20MB%20(App%20~7.9%20MB)-34C759)
![Tests](https://img.shields.io/badge/Tests-Unit%20%2B%20Property%20%2B%20E2E-007AFF)
![License](https://img.shields.io/badge/License-MIT-007AFF)

![MarkLite 多标签浅色主题实景](docs/screenshots/01-editor-light.png)

---

## 核心特性

### 1. macOS 原生质感与多开标签工作台
- **极速轻量 Universal 通用包（DMG 仅 ~4.4 MB / App ~7.9 MB）**：采用 **Swift 6 + AppKit + 系统 WKWebView** 混合架构，单包原生覆盖 **Apple Silicon (`arm64`) 与 Intel (`x86_64`)**（最低支持 `macOS 13.0+`），零第三方 Swift 依赖、不捆绑冗余 Chromium，冷启动毫秒级响应，10 秒即可本地编译出原生 `.app`。
- **浏览器 & Notepad++ 风格多开标签页**：支持单窗口并行打开多份不同格式文档（`⌘T` / `⌘N` 新建、`⌘W` 或鼠标中键关闭、`⌃Tab` 或 `⌘⇧[` / `⌘⇧]` 顺序切签、`⌘1~9` 直达标签），**右键任意标签**支持 **关闭当前标签、关闭其他标签、关闭右侧标签、关闭左侧标签、关闭全部标签、在右侧新建标签** 以及已落盘文件的 **在 Finder 中显示 / 复制路径**（批量关闭自动保护未保存草稿并静默存盘已落盘改动）；重复打开同一路径自动聚焦去重，退出或关闭时自动持久化会话与**未保存草稿**（`~/.marklite/session.json`），下次启动无损恢复。
- **纯正 macOS 原生交互**：
  - `NSVisualEffectView` 原生毛玻璃侧边栏 + **macOS 原生顶部图标页签毛玻璃偏好设置窗口（`⌘,`）**；
  - **双击顶部标题栏 / 标签栏空白区**原生放大铺满屏幕或还原窗口（自动遵循系统「双击窗口标题栏」偏好），按住移动 `≥4pt` 丝滑拖动窗口；
  - 支持直接从 Finder / 桌面 / IDE **拖拽单文件、多文件、文件夹或图片**进入窗口即开；
  - **左下角合一实时字数统计**：常态显示全文总字数与总行数，划选任意正文、代码或预览内容时实时切换为 **`已选 X / Y 字`**（跨行同步显示 `已选 M / N 行`）；
  - **内置 GitHub Releases 自动检查更新**：零第三方依赖原生直连检查最新版本（支持启动静默检查、顶部菜单栏 `MarkLite → 检查更新…` 与设置页手动检查），弹窗提供 **「立即更新」**（直链下载 `.dmg` 安装包）、**「跳过当前版本」**、**「不再提示」** 与 **「稍后提醒」** 偏好控制，并在设置页内置 GitHub 仓库直达入口。

### 2. 多项目工作区、文件树管理与全文搜索
- **多项目一键切换与标签隔离（`⌘⇧O`）**：打开或直接拖入任意文件夹即可登记为独立项目（登记表存于 `~/.marklite/projects.json`，`0600` 权限，**绝不在项目目录内写入任何隐藏文件**）；支持置顶、自定义显示别名与无损移除；切换项目时自动保存当前标签与草稿，并独立恢复目标项目的标签组与文件树展开状态（会话自动从 v1 无损迁移至 v2）。
- **可展开文件树与原生文件操作**：自动忽略 `node_modules`、`dist` 与隐藏文件，支持 **`⌘⇧J`（或文件面板「定位」按钮）一键展开并定位当前打开文件**；右键目录/文件/空白处或点「＋」（按选中文件夹 → 当前文件所在目录 → 项目根目录智能归位）即可行内**新建文件/文件夹、同级重命名、移到系统废纸篓（可恢复）、在 Finder 中显示、复制路径**；重命名自动同步已打开标签、会话记录、版本历史与侧存批注，前后端双层越界防护（原生解析符号链接校验）。
- **项目内新建即落盘**：在项目中按 `⌘N` / `⌘T` 或点「＋」，直接在项目目录里创建 `YYYY-MM-DD-HHmm.md`（JSON/TXT 同理）并全程自动保存，不再依赖会话文件；每个项目可在文件树右键目录「设为新建文件默认目录」（如 `inbox/`，目录被删时自动补建），未设置时放项目根目录；新建后未写任何内容就关闭的文件自动移到系统废纸篓。
- **文档创建 / 修改时间**：标题栏显示当前文件的创建时间与修改时间（取自文件系统，不写入文件；悬停看完整时间，可在偏好设置中关闭）；保存时保留文件原有的创建时间，不会因原子写入被重置为保存时刻。
- **项目全文搜索（`⌘⇧K`）与 `FSEvents` 自动刷新**：侧边栏内置「搜索」分栏，原生后台线程扫描项目内可编辑文件（跳过 >2MB 及非 UTF-8 文件），支持大小写开关（`Aa`）、按文件分组与零 XSS 命中高亮，点击结果直接打开文件并精准定位行列/匹配项；原生 `FSEvents` 监听当前项目根目录，外部增删文件后自动防抖刷新文件树。

### 3. 多格式轻量分流（一专多能，绝不臃肿）
- **Markdown（`.md` / `.markdown` / `.mdx`）**：类 Typora 所见即所得 + 可折叠 YAML Frontmatter 属性卡（点击卡片下方空白直接聚焦进入正文、保存草稿智能提取首行标题作为默认文件名）+ `⌘/` 源码模式无缝往返。
- **JSON / TXT / 代码文件（`.json` / `.jsonc` / `.txt` / `.log` / `.js` / `.ts` / `.yaml` / `.py` / `.sh` / `.sql` 等）**：
  - 独立带**折行感知精确对齐行号**的可编辑工作区，支持 2 空格 `Tab` / `Shift+Tab` 缩进、自动折行开关与**一键复制全文**；
  - **JSON 专属能力**：实时语法诊断（精确提示错误位置）+ **✨ 一键格式化（2 空格）** + **⇄ 单行压缩** + 顶层键值自动映射至左侧大纲点击跳转；
  - **语法高亮预览**：基于 `lowlight` 零 XSS AST 渲染器一键切换只读高亮视图。
- **HTML 安全沙箱预览（`.html` / `.htm`）**：在剥离系统桥接与跨源权限的隔离沙箱（`<iframe sandbox="allow-scripts">`，无 `allow-same-origin`）中安全渲染报告与网页产物，支持一键切换 HTML 源码编辑或唤起系统默认浏览器打开。
- **CHM 帮助文档只读阅读（`.chm`）**：原生解析 + 自写 LZX 解压，按需解码不整包展开；左侧目录可折叠筛选，页内跳转时目录高亮跟随。页面在无脚本沙箱中渲染，保存一律拒绝；可一键**整本导出为普通 HTML**（保留样式、图片与页间链接，页面统一转为 UTF-8）（详见 [规格文档](docs/02_Features/chm-viewer.md)）。

### 4. 本地防丢版本历史与无损回退（`⌘Y`）
- **五重自动快照兜底**：在「首次编辑落盘前基线」「`⌘S` 手动保存」「AI 总结/改稿写回前」「每 3 分钟大幅编辑增量」及「执行回退前」自动将纯净快照侧存至 `~/.marklite/history/`（不污染原文档与 Git 工作区）。
- **星标里程碑与红绿 Diff 对比**：支持随时输入备注手动锁定星标版本（`★` 永不自动淘汰），内置行级 **LCS 红绿差异对比** / **该版完整原文预览**、**在新标签页打开历史版本** 及 **一键无损回退**（回退前自动备份当前最新现场，随时可撤回）。

### 5. 类 Typora 深度兼容、纯净复制与全场景插图
- **全场景图片粘贴与拖入**：
  - 支持系统截图直接 `⌘V`、在 Finder 中对本地图片 `⌘C` 后进编辑器 `⌘V`、直接拖入 `.png/.jpg/.webp/.svg/.gif` 图片，在所见即所得与源码模式（`⌘/`）下均可用；
  - **草稿与纯相对路径保护**：已保存文档自动拷入同级 `./assets/` 并在 Markdown 中仅保存干净的 `![](./assets/xxx.png)` 相对路径；**未命名草稿**同样支持直接贴图（暂存至 `~/.marklite/draft-assets/`，首次 `⌘S` 保存时自动迁移至文档同级 `./assets/` 并无感改写路径）。
- **纯净表格/正文复制（`⌘C` vs `⌘⇧C`）**：
  - **`⌘C`（纯净文本）**：彻底解决富文本/表格复制吐出 `<table>` HTML 标签痛点——单格选区复制纯文字，跨多格/多行选区自动输出标准 **`\t` 制表符分列 + `\n` 换行分行** 纯文本（粘贴至微信、飞书、Excel/Numbers、终端均整齐对齐，0 HTML 噪音）；
  - **`⌘⇧C`（复制为 Markdown）**：右键或快捷键一键将选区（含局部表格行）序列化为标准 GFM 管道表与 Markdown 语法。
- **AI 时代语法全兼容**：YAML Frontmatter 双列属性卡、GitHub Alerts / Obsidian Callouts（`[!NOTE]` / `[!TIP]` / `[!IMPORTANT]` / `[!WARNING]` / `[!CAUTION]`）、AI 提示词伪 XML 标签（`<rule>` / `<example>`）防吞保护、`<details>` 折叠块、KaTeX 公式、严格安全模式 Mermaid 图表与可视化表格行列工具条。

### 6. 零污染划词批注与多模型 AI 工作流
- **划词快捷工具条**：鼠标划选文字后自动在选区松手端上方浮现工具条（反向划选跟随左端，上方放不下时翻到下方），一键标红、荧光高亮、已有标记时动态「✕」清除、写评论、打标签、AI 解释，「⋯」展开完整菜单；拖出编辑区边界松手也能触发，点别处、按 `Esc`、键盘删改、切换模式或选区滚出视口即收起，可在设置「通用」中关闭。富文本正文、Markdown 源码、TXT / JSON / 代码（含彩色高亮预览）与 HTML 沙箱预览均可用，工具条是编辑器之外的独立元素，不向正文插入任何节点。
- **零挤压划词批注**：选中任意文本右键即可标红（`⌘⇧R`）、标蓝（`⌘⇧B`）、荧光高亮（`⌘⇧H`）、波浪下划线（`⌘⇧U`）、毛玻璃悬浮框写评论（`⌘⇧M`）、打标签（`⌘⇧T`）、加书签（`⌘D`）或让 AI 生成术语解释（`⌘⇧E`）。
- **严格零污染铁律**：Markdown 支持「尾部隐藏注释块 `<!-- marklite-annotations: {...} -->`」或「外部侧存」；**JSON / TXT / 代码文件强制锁定外部侧存**（SHA-256 键隔离在 `~/.marklite/annotations/`），确保原文件 100% 合法且零额外字符。
- **macOS 原生顶部页签偏好设置中心（`⌘,`）**：
  - 对标 Safari / 访达 / Raycast 等 macOS 原生应用偏好设置，采用**「顶部一体化毛玻璃图标页签栏（`NSToolbar` 风格，支持 `←` / `→` 方向键循环切换与 `0ms` 瞬时响应）+ 主从列表白卡详情分栏 / 居中分组白卡」**布局，内置 **DeepSeek / OpenAI / 硅基流动 / 本地 Ollama** 一键填充胶囊；
  - 请求走 Swift 原生 `URLSession` SSE 流式直连免跨域，支持 **`⚡ 测试连接` 实时探测往返耗时**；API Key 默认掩码保护（支持 `👁 显示明文` 切换），本机配置文件强制锁定 **`0600` 权限**；
  - 支持自定义多条右键 **AI 指令模板**（可单独绑定专属模型、选区/全文范围、插入下方/替换选中/仅预览模式），写回正文自动解析渲染完整 GFM 富表格与多级标题块。

---

## 界面实景预览

| Night 深色主题 · 批注卡片栏 + 右侧 AI Copilot | 右键毛玻璃菜单 · 零挤压划词批注 & AI 快捷指令 |
| :---: | :---: |
| ![Night + Marks + Copilot](docs/screenshots/02-editor-night-copilot.png) | ![Frosted Context Menu](docs/screenshots/05-context-annotation-ai.png) |

| macOS 原生顶部页签偏好设置 (`⌘,`) · 模型服务池 | macOS 原生顶部页签偏好设置 (`⌘,`) · 通用与外观 |
| :---: | :---: |
| ![Top-Tab Settings Providers](docs/screenshots/03-settings-providers.png) | ![Top-Tab Settings General](docs/screenshots/04-settings-general.png) |

| JSON / 代码专属工作区 · 语法高亮预览与键值大纲联动 | 本地防丢版本历史 (`⌘Y`) · 红绿行级 LCS Diff 与无损回退 |
| :---: | :---: |
| ![JSON Multi-Format Workspace](docs/screenshots/06-json-workspace.png) | ![Version History & Diff Rollback](docs/screenshots/07-version-history.png) |

---

## 常用快捷键

| 功能 | 快捷键 | 功能 | 快捷键 |
| :--- | :--- | :--- | :--- |
| 新建标签页 / 打开文件（支持多选） | `⌘T` (`⌘N`) / `⌘O` | 保存当前文档并记录版本快照 | `⌘S` |
| 关闭当前标签页 | `⌘W` | 顺序切换标签 / 直达第 1~9 标签 | `⌃⇥` (`⌘⇧[` `]`) / `⌘1~9` |
| 版本历史对比与无损回退 | `⌘Y` | 切换所见即所得 / 源码视图 | `⌘/` |
| 纯净文本 / 表格分列复制 | `⌘C` | 复制选中内容为 Markdown | `⌘⇧C` |
| 粘贴截图 / 访达本地图片 | `⌘V` | 全文查找与替换 / 专注模式 | `⌘F` / `⌘⇧F` |
| 折叠左侧栏 / 唤起右侧 Copilot | `⌘⇧L` / `⌘⇧A` | 打开毛玻璃偏好设置窗口 | `⌘,` |
| 标红 / 标蓝 / 高亮 / 下划线 | `⌘⇧R` / `⌘⇧B` / `⌘⇧H` / `⌘⇧U` | 评论 / 标签 / 书签 / AI 解释 | `⌘⇧M` / `⌘⇧T` / `⌘D` / `⌘⇧E` |
| 窗口最大化铺满 / 还原尺寸 | `双击顶部标题栏空白区` | 在系统默认浏览器打开外链 | `⌘ + 点击链接` |
| 切换项目工作区 | `⌘⇧O` | 项目全文搜索 / 在目录树定位当前文件 | `⌘⇧K` / `⌘⇧J` |
| 标签右键批量操作（关闭其他/左右侧/右侧新建） | `右键点击任意标签` | 鼠标中键快捷关闭标签 | `中键点击标签` |

---

## 下载与安装（macOS 13+，无需本地编译）

1. 前往 [**Releases 页面**](https://github.com/wolfsheep/marklite/releases/latest) 下载 `MarkLite-v0.3.1-macOS-universal.dmg`（或 `.zip`，Apple Silicon & Intel 通用）；
2. 打开 `.dmg`，将 `MarkLite.app` 拖入 `Applications` 文件夹；
3. **首次打开解除 macOS 隔离提示**（因采用开源免费自签名，只需在终端执行一次）：
   ```bash
   xattr -cr /Applications/MarkLite.app
   ```
4. **设为 `.md` 默认打开应用**：在 Finder 中右键任意 `.md` 文件 → **显示简介 (`⌘I`)** → **打开方式** 选择 `MarkLite.app` → 点击 **全部更改…**。

### 从源码自行构建

环境要求：Node.js 20+、macOS Xcode Command Line Tools（自带 `swiftc`）。

```bash
# 1. 安装前端依赖
cd web && npm install && cd ..

# 2. 一键构建 MarkLite.app（约 5~10 秒，产物位于 build/MarkLite.app）
./scripts/build_app.sh

# 3. 安装到系统「应用程序」目录
cp -R build/MarkLite.app /Applications/
```

---

## 项目结构

```text
marklite/
├── native/                              # Swift 6 + AppKit + WKWebView 原生层（零第三方依赖）
│   ├── Info.plist                       # v0.3.1 多格式文件关联 (.md/.json/.txt/.html/代码)
│   └── Sources/MarkLite/
│       ├── main.swift                   # 单实例 AppDelegate、原生菜单栏 (⌘T/⌘W/⌘Y/检查更新) 与文件打开路由
│       ├── MainWindowController.swift   # 毛玻璃窗口、全格式文件/文件夹/图片拖拽拦截、安全资源协议
│       ├── UpdateChecker.swift          # 原生 URLSession 检查 GitHub Releases 最新版本与语义化版本比较
│       └── WebBridge.swift              # 0600 权限隔离存储、项目登记/文件操作/全文搜索、FSEvents 监听、版本快照库与原生 SSE 流式 AI
├── web/                                 # Vite + TypeScript + TipTap (ProseMirror) 编辑器与工作台层
│   ├── e2e/
│   │   └── marklite.spec.ts             # Playwright 真实浏览器端到端 UI 回归测试套件（13 大核心场景）
│   └── src/
│       ├── main.ts                      # 多项目/多标签调度、文件树操作、全文搜索、防丢快照触发器与全场景插图
│       ├── bridge.ts                    # WKWebView Promise 通信桥接与浏览器虚拟文件系统回退
│       ├── projects/
│       │   ├── ProjectWorkspace.ts      # 多项目工作区模型、路径归属判断与会话 v1→v2 迁移
│       │   ├── FileOps.ts               # 文件名校验、新建/重命名/废纸篓规划与会话路径重映射
│       │   ├── ProjectSearch.ts         # UTF-16 偏移全文匹配、预览片段截断、分组与目录变化过滤
│       │   └── __tests__/               # 项目工作区、文件操作与全文搜索 Vitest 单元测试 + 属性测试
│       ├── tabs/TabManager.ts           # Notepad++ 风格多标签状态机、路径去重与草稿会话恢复
│       ├── history/VersionHistory.ts    # 多版本快照去重、星标保留淘汰算法与行级 LCS Diff 引擎
│       ├── editor/
│       │   ├── FileFormat.ts            # 多格式识别、JSON 语法诊断/格式化与有效字数统计
│       │   ├── CleanClipboard.ts        # ⌘C 纯净文本 / 表格 TSV 分列与 GFM Markdown 剪贴板序列化器
│       │   ├── LocalImageExtension.ts   # 无污染本地/草稿图片 NodeView 渲染与首次保存路径重写
│       │   ├── Annotations.ts           # 跨节点零挤压划词批注与 HTML 注释尾块安全转义
│       │   ├── Frontmatter.ts           # YAML Frontmatter 提取与双列属性卡片渲染
│       │   ├── AiMarkdownCompat.ts      # GitHub Alerts 卡片与伪 XML 标签防吞保护
│       │   └── __tests__/               # Vitest 单元测试 (core.test.ts) + fast-check 属性测试 (properties.test.ts)
│       ├── ai/
│       │   ├── AiService.ts             # 多模型流式对话管理
│       │   └── ConfigModal.ts           # macOS 原生顶部页签毛玻璃偏好设置窗口（主从列表白卡分栏 + 连通性检测 + 软件更新）
│       ├── update/
│       │   ├── UpdateChecker.ts         # 语义化版本对比、跳过/不再提示策略、下载链接选择与防 XSS 更新日志渲染
│       │   └── __tests__/               # 更新检查与偏好策略 Vitest 单元测试
│       ├── utils/security.ts            # HTML 转义与外部 URL / 本地媒体资源白名单校验
│       └── styles/                      # macOS 原生浅色毛玻璃样式系统与 Typora GitHub/Night 双主题
├── scripts/
│   ├── build_app.sh                     # 一键编译构建与签名 MarkLite.app
│   └── precommit_check.sh               # 提交前隐私/合规/TS类型/单测+属性测试/Swift 五重门禁
├── AGENTS.md                            # 工程架构红线与提交规范
└── LICENSE                              # MIT License
```

---

## 质量门禁与三层自动化测试

项目内置五重提交前强制检查（本地 `.git/hooks/pre-commit` 与 GitHub Actions CI 自动执行）以及三层自动化验证体系：

```bash
# 1. 运行五重提交门禁（隐私路径扫描 + LICENSE 合规 + tsc 严格类型 + Vitest 单测与属性测试 + Swift 6 类型检查）
./scripts/precommit_check.sh

# 2. 运行真实浏览器 Playwright E2E UI 自动化回归测试
cd web && npm run test:ui
```

测试覆盖矩阵：
1. **Vitest 单元测试 + `fast-check` 属性测试（7 个测试集共 112 项全通过）**：
   - 编辑器核心与属性测试：Frontmatter 无损往返、批注 `-->` 闭合符防截断与序列化幂等、跨格式 JSON 校验格式化、版本历史淘汰与 LCS Diff 100% 字节级重建、草稿图片路径重写、表格局部选区 `⌘C` 零 HTML 泄漏、标签页右侧插入与左右侧/其他批量关闭状态机。
   - 项目工作区、文件操作与搜索测试：多项目去重/置顶/改名与随机切换零串扰、会话 v1→v2 迁移、名称校验与越界/符号链接防护、路径重映射可逆性、中文与 Emoji UTF-16 偏移匹配、分组与 `FSEvents` 变化过滤、折行行号测量与标题默认文件名提取。
   - 软件更新测试：语义化版本与预发布版比较、「不再提示」与「跳过当前版本」过滤策略、安全下载链接优先级选择与更新说明 XSS 转义防护。
2. **Playwright 端到端 UI 测试（13 组全链路场景）**：覆盖多标签会话持久化恢复、浏览器风格标签页右键批量关闭与右侧新建、存储型 XSS 免疫、右键 AI 解释与富表格插入、JSON 诊断高亮与侧存零污染、左下角实时选中字数、版本历史红绿 Diff 回退、图片粘贴拖拽、毛玻璃设置中心，以及**多项目切换与恢复、文件树新建/重命名/废纸篓/当前文件定位、项目全文搜索跳转与 `fsChanged` 自动刷新**全流程。

---

## License

[MIT](LICENSE) © 2026 yxw
