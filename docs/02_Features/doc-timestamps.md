# 文档创建时间 / 修改时间显示 规格

> 分支：`feat/doc-timestamps`（基于 `feat/new-file-default-dir`）　状态：已实现，单元、原生、端到端测试通过，待真机验收

## 1. 目标

在文档头部（路径面包屑旁）显示当前文档的**创建时间**和**修改时间**，数据取自文件系统，不往文件里写任何内容。

## 2. 前置问题：保存会重置创建时间（已实验确认）

原生层 `writeFile` 使用 `content.write(to:atomically: true)`：先写临时文件再改名覆盖，**文件会换一个新的 inode（文件系统内部的文件编号），创建时间变成本次保存的时刻**。

| 实验（2026-12-16，本机 APFS） | 结果 |
|---|---|
| 原子写两次，间隔 2s | inode 变化，`creationDate` 被重置为第二次写入时间 |
| 写入前记下 `creationDate`，原子写后用 `FileManager.setAttributes([.creationDate: 旧值])` 恢复 | 本地目录、iCloud 云盘目录均恢复成功，`modificationDate` 正常更新 |

影响：任何用 MarkLite 保存过的已有笔记，创建时间都会被改成保存的时刻，而且**改了就找不回来**（文件系统里只存这一个值）。因此必须**先修这个问题**，再做显示，否则显示出来的创建时间是错的。

修复（单独提交 `fix(native): 保存时保留文件创建时间`）：

- `writeFile`：目标文件已存在时，先读 `creationDate`；原子写完成后写回。读不到或写回失败都不影响保存本身（`try?`）。逻辑在只依赖 Foundation 的 `FileTimes.swift` 中，`scripts/test_file_times.sh` 直接编译它做原生检查（去掉修复的对照组会失败）。
- 其他写入点逐一核对：`createEntry` 是新文件，无需处理；`renamePath` 是同一卷内改名，inode 不变；图片 / 配置 / PDF 导出不在范围内。

## 3. 数据来源

| 字段 | 来源 | 说明 |
|---|---|---|
| 创建时间 | 文件系统 `creationDate`（birthtime，文件诞生时间） | 修复后，MarkLite 的保存不再改动它 |
| 修改时间 | 文件系统 `modificationDate`（mtime） | 无论是 MarkLite 还是其他程序改的都算 |

**不采用 frontmatter 方案**（在 Markdown 头部写 `created:` / `updated:`）：会改动用户文件内容，违背项目的零污染原则；JSON/TXT 写不了；存量笔记都没有这两个字段，显示不出来。

已知局限（推断，未实验）：通过 `git clone`、跨盘复制、从其他设备首次同步下来的文件，其 birthtime 可能是复制或下载的时刻，而不是最初创建的时刻。这是文件系统本身的限制，界面上不做额外处理。

## 4. 交互

| 场景 | 显示 |
|---|---|
| 位置 | 文档头部，路径面包屑同一行靠右，浅灰小字：`创建 2020-05-04 · 修改 12-16 11:30` |
| 时间格式 | 当天：`今天 11:30`；昨天：`昨天 23:59`；当年：`12-16 11:30`；跨年：`2020-05-04`。悬停显示完整时间 `2020-05-04 20:28:31` |
| 有未保存改动 | 修改时间仍显示磁盘上的值（自动保存后刷新），不另加标记 |
| 未命名草稿 | 不显示 |
| 读取失败（文件被删、无权限） | 不显示，不报错 |
| 偏好设置 | 「显示文档时间」开关，默认开启，存 `config.json` |

## 5. 刷新时机

| 时机 | 做法 |
|---|---|
| 打开文件 / 切换标签 | 标签第一次显示时调用 `statPath` 读取（惰性，读取失败记为不可用、不再重试）；这样打开、恢复会话、草稿恢复等各条路径都不用单独处理 |
| MarkLite 自己保存后 | 用 `writeFile` 返回的新时间 |
| 外部程序修改了已打开的文件 | 复用 P2 的 `fsChanged` 事件：变化目录包含当前文件所在目录时，调 `statPath` 刷新 |
| 重命名 | 时间不变，路径随之更新 |

## 6. 实现要点

| 模块 | 改动 |
|---|---|
| `native/.../FileTimes.swift`（新增）+ `WebBridge.swift` | `writeFile` 保留创建时间（第 2 节），并返回 `{ createdAt, modifiedAt }`（毫秒时间戳）；新增动作 `statPath(path)` 返回同样两个字段；`readFile` 不改 |
| `web/src/bridge.ts` | 浏览器回退用 `localStorage.marklite_vfs_times` 模拟文件系统时间：新建时记创建时间，每次写入更新修改时间，重命名随文件移动；没有记录的文件 `statPath` 报错，界面不显示 |
| `web/src/utils/` 新增 `formatDocTime.ts` | 纯函数 `formatDocTime(ms, now)`，按第 4 节规则输出短格式与完整格式 |
| `web/src/tabs/TabManager.ts` | `TabSession` 增加 `createdAt?` / `modifiedAt?`，只放内存，**不写进会话**（每次从磁盘读取，避免过期） |
| `web/src/main.ts` + `index.html` | 头部新增时间元素；在 `updatePathBreadcrumb` 里一并渲染；保存成功和 `fsChanged` 时刷新 |
| `web/src/ai/ConfigModal.ts` | 新增「显示文档时间」开关 |

## 7. 测试

| 层 | 用例 |
|---|---|
| Vitest 单元测试 | `formatDocTime`：当天、昨天、前天、当年、跨年、1 月 1 日的「昨天」、补零、缺失与非法值 |
| Playwright 端到端 | 用例 14：草稿与读不到时间的文件不显示；悬停全文；编辑自动保存后修改时间前进、创建时间不变；`fsChanged` 后刷新；⌘N 新文件；切换标签；偏好开关；时间不写入会话 |
| 原生（Swift 脚本） | 对临时文件连续调用 `writeFile` 逻辑两次，断言 `creationDate` 不变、`modificationDate` 递增 |
| 真机 | 打开一篇旧笔记，记下 Finder「简介」里的创建时间 → 在 MarkLite 中修改并保存 → Finder 里创建时间不变，界面显示与 Finder 一致；在终端 `touch` 该文件，界面上的修改时间自动刷新。截图作为验收证据 |

## 8. 不在本期

- 文件树里显示时间、按时间排序
- 读取 frontmatter 里的 `created` / `date` 字段作为创建时间
- 已被重置的创建时间的找回（没有数据源）
