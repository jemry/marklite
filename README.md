# MarkLite

轻量、极速、贴合 macOS 原生美学的类 Typora Markdown 编辑器，内置多模型 AI 定制能力与零侵入划词批注。

## 特性
- **macOS 原生体验**：Swift 6 + AppKit + WKWebView，原生毛玻璃一体化标题栏，标准 `.app` 可设为 `.md` 默认打开应用
- **类 Typora 所见即所得**：GitHub 浅色 / Night 深色主题、大纲/文件树、可视化表格、代码高亮、KaTeX 公式、Mermaid 图表、专注/打字机/源码模式
- **零侵入划词批注**：右键菜单与快捷键支持标红/标蓝/高亮/加粗/下划线/书签/标签/评论/AI 解释，单文件尾部注释零污染落盘
- **可定制 AI 工作流**：多模型配置中心（OpenAI 兼容 / DeepSeek / Ollama）、自定义 Prompt 划词与 `/ai` 指令模板、流式 Diff 插入、文档侧边栏 Copilot 与一键按批注改稿

## 构建
```bash
./scripts/build_app.sh
```
