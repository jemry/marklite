# 项目内新建即落盘 + 默认新建目录 规格

> 分支：`feat/new-file-default-dir`　状态：已实现，单元测试与端到端测试通过，待真机验收

## 1. 背景与目标

现状：⌘N / 标签栏「＋」新建的是**未命名草稿**（无 `filePath`），正文只存在 `~/.marklite/session.json` 的 `draftContent` 里；自动保存只对有 `filePath` 的标签生效（`saveTabToDisk(tab, silent)` 对无路径标签直接返回 false）。`session.json` 一旦被清空或损坏，所有草稿一起丢失。

目标：**在项目模式下新建的文件，创建瞬间就成为项目目录里的真实文件**，此后走已有的自动保存链路，不再依赖 `session.json`。每个项目可以单独指定新文件放在哪个子目录（如 `inbox/`），未指定时放项目根目录。

## 2. 已确认的决策

| # | 决策 | 结论 |
|---|---|---|
| 1 | 默认目录粒度 | 按项目设置；未设置的项目默认放根目录 |
| 2 | 文件名 | 复用现有 `timestampFileName`：`YYYY-MM-DD-HHmm.md`，重名按 `uniqueEntryName` 追加 `-2`、`-3` |
| 3 | 空文件 | 新建后未写任何内容就关闭标签 → 移到系统废纸篓（可恢复） |
| 4 | 「未归属文件」模式 | 保持草稿行为不变（没有目录可放） |

## 3. 数据模型

### 3.1 `~/.marklite/projects.json` 新增可选字段 `newFileDir`

```json
{ "id": "p_xxx", "name": "MyNote", "rootPath": "/abs/root", "lastOpenedAt": 0, "pinned": false,
  "newFileDir": "inbox" }
```

| 项 | 规则 |
|---|---|
| 存储形式 | **相对项目根目录**的路径，`/` 分隔，不以 `/` 开头或结尾；缺省、空字符串、`.` 都表示根目录 |
| 校验 | 读取时规范化；含 `..`、绝对路径、NUL 的值视为非法，按根目录处理 |
| 兼容 | 旧文件没有该字段，行为等同根目录；**`sanitizeProjects` 目前会丢弃未知字段，必须同步加上该字段的透传，否则一保存就丢** |
| 零污染 | 仍不在项目文件夹内写任何配置文件 |

### 3.2 会话标签新增标记 `autoCreated`

`PersistedTabEntry` / `TabSession` 增加可选 `autoCreated?: boolean`，标记「由⌘N 自动创建的文件」，用于第 5 节的空文件清理。随会话持久化，重启后仍有效。

## 4. 交互

| 场景 | 行为 |
|---|---|
| 设置默认目录 | 文件树右键**目录** → 新菜单项「📥 设为新建文件默认目录」；当前默认目录的该项显示为「✓ 新建文件默认目录」（不可点） |
| 恢复根目录 | 已设置时，右键**根目录 / 树空白处**出现「恢复为根目录新建」 |
| 可见性 | 文件树中默认目录的行尾显示一个 📥 标记；⌘N 成功后 toast 显示「已新建 inbox/2026-12-16-1130.md」 |
| 排序 | 默认目录在同级中排第一；如果是嵌套目录（如 `notes/inbox`），沿途各级上级目录也在各自层级排第一。其余仍按名称排序；改变或恢复默认目录后立即重排 |
| ⌘N / ⌘T / 标签栏「＋」/ 菜单「新建」（项目模式） | 在默认目录下创建 `YYYY-MM-DD-HHmm.md`，初始内容沿用 `initialContentForNewFile`（`# 文件名`），自动打开并聚焦正文 |
| 标签栏「＋」下拉选 JSON / TXT（项目模式） | 同上，扩展名换成 `.json` / `.txt` |
| 未归属模式 | 与现在完全一致：生成未命名草稿 |
| 关闭项目里的最后一个标签 | 补一个欢迎页，**不再补未命名草稿**（草稿的正文只存在会话里，正是本功能要消除的风险）；未归属模式仍补草稿 |
| 默认目录已被删除或改名到别处 | 新建时逐级补建缺失的目录（每一级都过越界校验）；补建失败则回退到根目录并 toast 提示 |
| 在树里重命名默认目录（或其上级） | `newFileDir` 随之重映射（复用 `remapPath` 思路，换算回相对路径） |
| 把默认目录移到废纸篓 | 清空 `newFileDir`，回到根目录，toast 提示 |
| 创建失败（权限、iCloud 未下载等） | toast 报错，**回退为生成草稿**，保证用户至少能写 |

## 5. 空文件清理规则

关闭标签时，同时满足以下条件才移到废纸篓：

1. 标签带 `autoCreated: true`；
2. 当前正文去掉首尾空白后，为空或等于该文件名对应的初始内容（`initialContentForNewFile(name).trim()`）；
3. **磁盘上的文件也是空白**：关闭前重新读一次文件再判断，防止误删其他程序写进去的内容；读取失败时一律保留；
4. 文件仍在项目根目录内（越界校验沿用 `planTrash`）。

不满足任何一条都按普通文件关闭。补充约定：

- 只在**关闭标签**时清理；退出 App、切换项目时不清理（标签会随会话恢复，下次关闭时再判断）。
- 用户一旦重命名过该文件，视为有意保留，清除 `autoCreated`。
- 清理不弹确认（文件进的是废纸篓，可恢复），toast 提示「空白文件已移到废纸篓」。

## 6. 实现要点

| 模块 | 改动 |
|---|---|
| `web/src/projects/ProjectWorkspace.ts` | `ProjectEntry.newFileDir?: string`；`sanitizeProjects` 透传并规范化；新增纯函数 `setNewFileDir` / `resolveNewFileDir(root, rel)`（返回绝对路径，越界回退根目录）/ `remapNewFileDir(project, from, to)` |
| `web/src/projects/FileOps.ts` | 新增 `isUntouchedNewFile(name, content)`（第 5 节条件 2，忽略所有空白后比较）；`timestampFileName` 增加扩展名参数 |
| `web/src/tabs/TabManager.ts` | `autoCreated` 字段的创建、持久化、恢复；`closeTab` 增加 `whenEmpty: 'draft' \| 'welcome'`，决定最后一个标签关闭后补什么 |
| `web/src/main.ts` | `createNewDocumentTab`：项目模式下改走「解析默认目录 → `ensureProjectDir` 逐级补建（用 `listDir` 判断是否存在，大小写不敏感）→ `createEntry` → `openFileAtPath` → 标记 `autoCreated`」，多次连按串行执行；失败回退草稿。`requestCloseTab`：加第 5 节判断，调用 `trashPath`。树右键菜单加两项；树行渲染加 📥 标记；重命名 / 废纸篓流程里同步 `newFileDir` |
| 原生层 | **不改**。复用已有的 `createEntry`（已存在则失败、不覆盖，`withIntermediateDirectories: false` 所以前端逐级补建）、`trashPath`、`listDir` |
| `web/src/bridge.ts` | 浏览器回退无需改动（`projects` 整体存 localStorage） |

## 7. 测试

| 层 | 用例 |
|---|---|
| Vitest 单元测试 | `newFileDir` 规范化（空、`.`、首尾 `/`、`..`、绝对路径）；`sanitizeProjects` 透传；`resolveNewFileDir` 越界回退；重命名重映射（自身、上级、同前缀兄弟不受影响）；`isUntouchedNewFile`（空、仅初始标题、标题被改、多写一个字符）；`autoCreated` 随会话持久化与恢复 |
| fast-check 属性测试 | 任意 `newFileDir` 输入，解析结果始终在项目根目录之内 |
| Playwright 端到端 | 用例 13：未归属模式仍为草稿；项目根目录新建 → 原样关闭进废纸篓；设 `docs` 为默认目录（树上标记、菜单状态）→ ⌘N 落在 `docs/`、输入后自动保存、同一分钟第二个文件为 `-2` → 清空 `marklite_session` 后刷新，文件与设置都在 → 重命名默认目录随之更新、移到废纸篓后回到根目录 → 不存在的 `notes/inbox` 逐级补建 → JSON 用 `.json` 扩展名。用例 12 中「未保存文档无法定位」的检查改到未归属模式进行（项目内 ⌘N 不再产生草稿） |
| 真机 | `./scripts/build_app.sh` 构建后，在一个 iCloud 目录项目里实际操作：设默认目录、⌘N 写内容、**删掉 `session.json` 后重启**确认文件在磁盘上、空文件关闭后进废纸篓；截图作为验收证据（操作前先备份 `~/.marklite`） |

## 8. 不在本期

- 文件名模板可配置（固定时间戳）
- 已有未命名草稿的批量迁移落盘（本期只改新建行为；存量草稿仍需 ⌘S 手动保存）
- 未归属模式的全局默认目录
