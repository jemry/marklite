import './styles/macos-native.css';
import './styles/typora-themes.css';
import 'katex/dist/katex.min.css';

import { Editor } from '@tiptap/core';
import { DOMParser as PMDOMParser } from '@tiptap/pm/model';
import StarterKit from '@tiptap/starter-kit';
import Table from '@tiptap/extension-table';
import TableRow from '@tiptap/extension-table-row';
import TableCell from '@tiptap/extension-table-cell';
import TableHeader from '@tiptap/extension-table-header';
import TaskList from '@tiptap/extension-task-list';
import TaskItem from '@tiptap/extension-task-item';
import Link from '@tiptap/extension-link';
import Placeholder from '@tiptap/extension-placeholder';
import CodeBlockLowlight from '@tiptap/extension-code-block-lowlight';
import { Markdown } from 'tiptap-markdown';
import { common, createLowlight } from 'lowlight';
import mermaid from 'mermaid';

import {
  DEFAULT_CONFIG,
  invokeNative,
  isNative,
  onNativeEvent,
  type AiPreset,
  type AppConfig,
  type FileEntry
} from './bridge';
import {
  formatReleaseDate,
  formatReleaseNotesHtml,
  normalizeVersion,
  pickUpdateDownloadUrl,
  shouldPromptUpdate,
  type UpdateReleaseInfo
} from './update/UpdateChecker';
import {
  AnnotationMark,
  buildRevisePrompt,
  clearAnnotationsInSelection,
  hasAnnotationInSelection,
  removeAnnotationMarkById,
  restoreAnnotationsInEditor,
  serializeAnnotationsToMarkdown,
  styleColorHex,
  styleLabel,
  type AnnotationItem,
  type AnnotationStyle
} from './editor/Annotations';
import {
  buildHtmlPreviewSrcdoc,
  buildLocalHtmlPreviewBaseUrl,
  resolveRelativeHtmlLink
} from './editor/HtmlPreviewBridge';
import {
  extractFrontmatter,
  renderFrontmatterCard,
  serializeFrontmatter
} from './editor/Frontmatter';
import {
  createSelectionToolbar,
  hasSelectableText,
  isDomSelectionBackward,
  isRectVisibleInViewport,
  measureTextareaSelectionRect,
  offsetFrameSelectionRect,
  pickBoundaryLineRect,
  type Point as SelectionPoint,
  type SelectionRect
} from './editor/SelectionToolbar';
import {
  AiMarkdownCompatExtension,
  formatShortDirPath,
  protectPseudoXmlTags
} from './editor/AiMarkdownCompat';
import {
  computeTextStats,
  defaultExtensionForFormat,
  detectCodeLanguage,
  detectDocFormat,
  formatBadgeMeta,
  formatJsonContent,
  isOpenableFileEntry,
  isViewOnlyFormat,
  supportsInlineAnnotationComment,
  validateJsonContent,
  editableExtensions,
  type DocFormat
} from './editor/FileFormat';
import {
  mountChmView,
  openChmBook,
  pruneChmTabState,
  releaseUnusedBooks,
  unmountChmView,
  type ChmBookInfo
} from './chm/ChmViewer';
import {
  SEARCH_LIMITS,
  buildPreview,
  groupSearchHits,
  isRelevantFsChange,
  offsetOfLineColumn,
  type SearchHit
} from './projects/ProjectSearch';
import {
  TabManager,
  type PersistedTabEntry,
  type TabCloseScope,
  type TabSession
} from './tabs/TabManager';
import { isTabFullyVisible, scrollTabElementIntoView } from './tabs/tabScroll';
import { TextSelection } from '@tiptap/pm/state';
import { LineGutter } from './editor/LineGutter';
import {
  baseName,
  initialContentForNewFile,
  isUntouchedNewFile,
  timestampFileName,
  uniqueEntryName,
  parentDir,
  planCreate,
  planRename,
  planTrash,
  remapPath,
  remapSessionEntry,
  resolveCreateDir,
  validateEntryName,
  type EntryKind
} from './projects/FileOps';
import {
  IGNORED_DIR_NAMES,
  LOOSE_KEY,
  WorkspaceSessionStore,
  ancestorDirsWithin,
  clearProjectNewFileDirUnder,
  pinNewFileDirFirst,
  isPathInside,
  emptyWorkspaceSession,
  filterTreeEntries,
  migrateWorkspaceSession,
  planReveal,
  relativeToRoot,
  remapProjectNewFileDir,
  removeProject,
  renameProject,
  resolveNewFileDir,
  sanitizeProjects,
  setProjectNewFileDir,
  sortProjects,
  toRegistryFile,
  togglePinProject,
  touchProject,
  upsertProject,
  type ProjectEntry
} from './projects/ProjectWorkspace';
import {
  escapeHtml,
  isSafeExternalUrl
} from './utils/security';
import { describeDocTimes } from './utils/formatDocTime';
import {
  createLocalAwareImageExtension,
  extractAndRewriteDraftImages,
  registerBrowserImagePreview
} from './editor/LocalImageExtension';
import {
  CleanClipboardExtension,
  serializeSliceToCleanMarkdown,
  serializeSliceToPlainText
} from './editor/CleanClipboard';
import { SmartSelectAllExtension } from './editor/SmartSelectAll';
import {
  EditorTabBehaviorExtension,
  TRAILING_PARAGRAPH_META,
  focusNewMarkdownTitle,
  isSelectionInLeadingH1
} from './editor/EditorTabBehavior';
import { attachEditorCaretOverlay, type EditorCaretController } from './editor/EditorCaretOverlay';
import {
  evaluateTitleFilenameSync,
  getFilenameExtension,
  getFilenameStem
} from './editor/TitleFilenameSync';
import {
  appendVersionSnapshot,
  computeLineDiff,
  reasonBadgeLabel,
  toggleSnapshotPin,
  type SnapshotReason,
  type VersionSnapshot
} from './history/VersionHistory';
import { cancelStream, resolveProvider, streamChat } from './ai/AiService';
import { renderSettingsModal, type SettingsTabId } from './ai/ConfigModal';

const lowlight = createLowlight(common);
// Hardened securityLevel ('strict' prevents embedded script / click handlers in untrusted Mermaid blocks)
mermaid.initialize({ startOnLoad: false, theme: 'default', securityLevel: 'strict' });

const WELCOME_MD = `# 欢迎使用 MarkLite

> 轻量、极速、贴合 macOS 原生美学的文档工作台，支持多标签页并行打开 Markdown / JSON / TXT，内置多模型 AI 总结解释与零污染批注。

## 1. 常用快捷键

- **多标签管理**：\`⌘T\` / \`⌘N\` 新建标签 · \`⌘W\` 关闭当前标签 · \`⌘⇧[\` / \`⌘⇧]\` 或 \`⌃Tab\` 切换标签 · \`⌘1~9\` 直达标签
- **保存 / 打开 / 源码模式**：\`⌘S\` / \`⌘O\`（支持多选文件）/ \`⌘/\`（切换 Markdown 源码模式）
- **零挤压划词批注**：选中文字后自动弹出 **快捷工具条**（也可 **右键**），或按 \`⌘⇧R\` 标红、\`⌘⇧H\` 高亮、\`⌘⇧M\` 写评论、\`⌘D\` 加书签、\`⌘⇧E\` 让 AI 生成解释
- **多格式无损编辑**：直接打开 \`.json\`（支持实时语法校验与一键格式化）与 \`.txt\`，右键同样支持评论、AI 解释与数据总结（批注自动走外部侧存，原文件 0 污染）

## 2. 示例数据表格（选中后右键 → 📊 总结选中数据）

| 指标模块 | 优化前 | 优化后 | 变化幅度 |
| --- | --- | --- | --- |
| 内存占用 | 320 MB | 54 MB | -83.1% |
| 启动耗时 | 1,100 ms | 160 ms | -85.5% |
| 安装包体积 | 102 MB | 4.6 MB | -95.5% |

## 3. 代码高亮、任务列表与图表

- [x] Notepad++ 风格多开标签页与下次启动会话自动恢复
- [x] Markdown / JSON / TXT 分流编辑与零污染批注隔离
- [x] XSS 转义与原生桥接白名单安全加固
- [ ] 点击右上角 ⚙ 设置你的 DeepSeek / Ollama / OpenAI 模型 Key

\`\`\`typescript
export function greet(name: string): string {
  return \`Hello, \${name} — multi-tab distraction-free workspace.\`;
}
\`\`\`
`;

// ── State & Multi-Tab Manager ──
let config: AppConfig = { ...DEFAULT_CONFIG };
// Reassigned on project switch: each project owns an independent tab set rebuilt from its persisted session
let tabManager = new TabManager(WELCOME_MD);
let currentDirPath: string | null = null;

// ── Project Workspace State ──
let projects: ProjectEntry[] = [];
const workspace = new WorkspaceSessionStore(emptyWorkspaceSession());
let expandedDirs = new Set<string>();
// Folder last clicked in the project tree: where the toolbar's "+" creates (cleared when a file is opened)
let treeSelectedDir: string | null = null;
let looseTreeRoot: string | null = null;
let isSwitchingProject = false;
const treeChildrenCache = new Map<string, FileEntry[]>();
let treeRenderSeq = 0;
/** Inline name editor shown in the tree (P1): create a file/folder inside `dir`, or rename `path`. */
type TreeEdit =
  | { kind: 'create'; dir: string; entryKind: EntryKind; draft: string; initial: string }
  | { kind: 'rename'; path: string; isDir: boolean; draft: string };
let pendingTreeEdit: TreeEdit | null = null;
let isHydratingTab = false;
let isCodeHighlightMode = false;
let isEditorComposing = false;
let wasSelectionInLeadingH1 = false;
let isRenamingActiveFile = false;
const dismissedTitleSyncH1 = new Map<string, string>();
let pendingTitleSyncSuggestion: { tabId: string; targetName: string; h1: string } | null = null;
let isInlineDocTitleEditing = false;

let activeStreamId: string | null = null;
let lastAiOutput = '';
let lastAiTargetTabId: string | null = null;
let lastAiPresetMode: 'insert_below' | 'replace' | 'preview' = 'insert_below';
let lastRichSelectionRange: { from: number; to: number } | null = null;
let lastCodeSelectionRange: { start: number; end: number } | null = null;
let settingsTab: SettingsTabId = 'providers';

const autoSaveTimers = new Map<string, number>();
let sessionSaveTimer: number | null = null;
let findMatches: Array<{ start: number; end: number }> = [];
let findActiveIdx = -1;

// ── DOM References ──
const appEl = document.getElementById('app')!;
const docDirCrumbEl = document.getElementById('doc-dir-crumb')!;
const docTitleWrapEl = document.getElementById('doc-title-wrap')!;
const docTitleEl = document.getElementById('doc-title')!;
const docTitleInputEl = document.getElementById('doc-title-input') as HTMLInputElement;
const docTitleSyncPillEl = document.getElementById('doc-title-sync-pill')!;
const btnSyncTitleNameEl = document.getElementById('btn-sync-title-name') as HTMLButtonElement;
const btnDismissTitleSyncEl = document.getElementById('btn-dismiss-title-sync') as HTMLButtonElement;
const copyPathBtnEl = document.getElementById('btn-copy-path')!;
const docTimesEl = document.getElementById('doc-times')!;
const dirtyDotEl = document.getElementById('doc-dirty-dot')!;
const btnTabBackEl = document.getElementById('btn-tab-back') as HTMLButtonElement;
const btnTabForwardEl = document.getElementById('btn-tab-forward') as HTMLButtonElement;
const tabsListEl = document.getElementById('ml-tabs-list')!;
const tabMenuEl = document.getElementById('ml-tab-menu')!;
const newTabPopEl = document.getElementById('ml-new-tab-pop')!;
const sidebarEl = document.getElementById('ml-sidebar')!;
const copilotEl = document.getElementById('ml-copilot')!;
const scrollerEl = document.getElementById('ml-editor-scroller')!;
const editorCaretEl = document.getElementById('ml-editor-caret')!;
const frontmatterHost = document.getElementById('ml-frontmatter-host')!;
const editorMount = document.getElementById('ml-editor-mount')!;
const sourceEditor = document.getElementById('ml-source-editor') as HTMLTextAreaElement;
const codeBarEl = document.getElementById('ml-code-bar')!;
const formatPillEl = document.getElementById('ml-format-pill')!;
const jsonStatusEl = document.getElementById('ml-json-status')!;
const htmlWorkspaceEl = document.getElementById('ml-html-workspace')!;
const htmlFrameEl = document.getElementById('ml-html-frame') as HTMLIFrameElement;
const btnHtmlPreviewToggle = document.getElementById('btn-html-preview-toggle') as HTMLButtonElement;
const btnHtmlOpenBrowser = document.getElementById('btn-html-open-browser') as HTMLButtonElement;
const chmWorkspaceEl = document.getElementById('ml-chm-workspace')!;
const chmTocTreeEl = document.getElementById('ml-chm-toc-tree')!;
const chmFrameEl = document.getElementById('ml-chm-frame') as HTMLIFrameElement;
const chmTocFilterEl = document.getElementById('ml-chm-toc-filter') as HTMLInputElement | null;
const btnChmTocToggle = document.getElementById('btn-chm-toc-toggle') as HTMLButtonElement;
const btnChmExport = document.getElementById('btn-chm-export') as HTMLButtonElement;
const dropOverlayEl = document.getElementById('ml-drop-overlay')!;
const codeWorkspaceEl = document.getElementById('ml-code-workspace')!;
const codeGutterEl = document.getElementById('ml-code-gutter')!;
const sourceGutterEl = document.getElementById('ml-source-gutter')!;
const codeEditor = document.getElementById('ml-code-editor') as HTMLTextAreaElement;
const codeLineGutter = new LineGutter(codeEditor, codeGutterEl, scrollerEl);
const sourceLineGutter = new LineGutter(sourceEditor, sourceGutterEl, scrollerEl);
const codePreviewEl = document.getElementById('ml-code-preview')!;
const codePreviewBodyEl = document.getElementById('ml-code-preview-body')!;
const tableBarEl = document.getElementById('ml-table-bar')!;
const ctxMenuEl = document.getElementById('ml-ctx-menu')!;
const ctxRichSwatchGroupEl = document.getElementById('ctx-rich-swatch-group')!;
const annPopEl = document.getElementById('ml-ann-pop')!;
const composerEl = document.getElementById('ml-ann-composer')!;
const composerInputEl = document.getElementById('ml-comp-input') as HTMLTextAreaElement;
let composerState: {
  mode: 'comment' | 'tag';
  tabId: string;
  format: DocFormat;
  from: number;
  to: number;
  quote: string;
} | null = null;
const diffCardEl = document.getElementById('ml-diff-card')!;
const diffTitleEl = document.getElementById('diff-title')!;
const diffBadgeEl = document.getElementById('diff-model-badge')!;
const diffBodyEl = document.getElementById('diff-body')!;
const diffReplaceBtn = document.getElementById('btn-diff-replace')!;
const diffInsertBtn = document.getElementById('btn-diff-insert')!;
const settingsModalEl = document.getElementById('ml-settings-modal')!;
const settingsBodyEl = document.getElementById('settings-body')!;
const updateModalEl = document.getElementById('ml-update-modal')!;
const updateTitleEl = document.getElementById('update-modal-title')!;
const updateSubEl = document.getElementById('update-modal-sub')!;
const updateNotesEl = document.getElementById('update-modal-notes')!;
let appVersion = '';
let pendingUpdateRelease: UpdateReleaseInfo | null = null;
let isCheckingUpdates = false;
const exportPopEl = document.getElementById('ml-export-pop')!;
const toastEl = document.getElementById('ml-toast')!;
const btnSourceEl = document.getElementById('btn-source') as HTMLButtonElement;

function showToast(msg: string) {
  toastEl.textContent = msg;
  toastEl.classList.remove('hidden');
  window.clearTimeout((toastEl as unknown as { _t?: number })._t);
  (toastEl as unknown as { _t?: number })._t = window.setTimeout(() => {
    toastEl.classList.add('hidden');
  }, 2400);
}

let caretOverlay: EditorCaretController | null = null;

// ── TipTap ProseMirror Editor (shared single instance across Markdown tabs) ──
const editor = new Editor({
  element: editorMount,
  extensions: [
    StarterKit.configure({ codeBlock: false }),
    CodeBlockLowlight.configure({ lowlight }),
    Table.configure({ resizable: true }),
    TableRow,
    TableHeader,
    TableCell,
    TaskList,
    TaskItem.configure({ nested: true }),
    Link.configure({ openOnClick: false }),
    createLocalAwareImageExtension(() => tabManager.getActiveTab().dirPath || currentDirPath).configure({
      inline: false,
      allowBase64: true
    }),
    Placeholder.configure({ placeholder: '开始写作，或划词选中任意段落，快捷工具条即可添加批注与 AI 总结...' }),
    AnnotationMark,
    AiMarkdownCompatExtension,
    CleanClipboardExtension,
    SmartSelectAllExtension,
    EditorTabBehaviorExtension,
    Markdown.configure({
      html: true,
      tightLists: true,
      bulletListMarker: '-',
      transformPastedText: true,
      transformCopiedText: false
    })
  ],
  content: WELCOME_MD,
  onUpdate: ({ transaction }) => {
    if (isHydratingTab) return;
    // Appending the click-to-body placeholder paragraph is not an edit: nothing to save until the user types
    if (transaction.getMeta(TRAILING_PARAGRAPH_META)) return;
    const tab = tabManager.getActiveTab();
    if (tab.format !== 'markdown' || tab.isSourceMode) return;
    tab.content = getRichEditorBodyMarkdown();
    tab.isWelcome = false;
    markTabDirty(tab, true);
    updateStatsAndOutline();
    onMarkdownTitleMaybeChanged(tab);
    caretOverlay?.scheduleUpdate(true);
  },
  onSelectionUpdate: () => {
    updateSelectionStatsUI();
    const tab = tabManager.getActiveTab();
    if (tab.format !== 'markdown' || tab.isSourceMode) {
      wasSelectionInLeadingH1 = false;
      tableBarEl.classList.add('hidden');
      caretOverlay?.hide();
      return;
    }
    const nowInLeadingH1 = isSelectionInLeadingH1(editor.state);
    if (wasSelectionInLeadingH1 && !nowInLeadingH1) {
      void flushAutoRenameForTab(tab);
    }
    wasSelectionInLeadingH1 = nowInLeadingH1;
    updateFocusBlock();
    tableBarEl.classList.toggle('hidden', !editor.isActive('table'));
    caretOverlay?.scheduleUpdate(true);
  }
});

caretOverlay = attachEditorCaretOverlay({
  editor,
  scrollerEl,
  caretEl: editorCaretEl,
  isMarkdownRichActive: () => {
    const t = tabManager.getActiveTab();
    return t.format === 'markdown' && !t.isSourceMode;
  }
});

editor.view.dom.addEventListener('compositionstart', () => {
  isEditorComposing = true;
});
editor.view.dom.addEventListener('compositionend', () => {
  isEditorComposing = false;
  const tab = tabManager.getActiveTab();
  if (tab.format === 'markdown' && !tab.isSourceMode) {
    refreshTitleSyncUI(tab);
  }
});
editor.view.dom.addEventListener('blur', () => {
  const tab = tabManager.getActiveTab();
  if (tab.format === 'markdown' && !tab.isSourceMode) {
    void flushAutoRenameForTab(tab);
  }
});

interface MarkdownStorageInternal {
  getMarkdown: () => string;
  parser?: {
    parse: (md: string, opts?: { inline?: boolean }) => string;
  };
  serializer?: {
    serialize: (content: unknown) => string;
  };
}

function getMarkdownStorage(): MarkdownStorageInternal | undefined {
  return (editor.storage as unknown as { markdown?: MarkdownStorageInternal }).markdown;
}

function getRichEditorBodyMarkdown(): string {
  const mdStorage = getMarkdownStorage();
  return mdStorage ? mdStorage.getMarkdown() : editor.getText();
}

/**
 * Return full clean document text of the active tab (without trailing annotation comment).
 */
function getActiveCleanDocumentText(): string {
  const tab = tabManager.getActiveTab();
  if (tab.format === 'html') {
    return tab.isSourceMode ? codeEditor.value : tab.content;
  }
  // A view-only tab (a CHM help book) has no text to hand to search, AI or copy.
  if (isViewOnlyFormat(tab.format)) return '';
  if (tab.format !== 'markdown') {
    return codeEditor.value;
  }
  if (tab.isSourceMode) {
    return sourceEditor.value;
  }
  const body = getRichEditorBodyMarkdown();
  return serializeFrontmatter(tab.frontmatter, body);
}

/**
 * Snapshot live DOM editor state back into the active TabSession before switching or saving.
 */
function captureActiveTabSnapshot(): TabSession {
  const tab = tabManager.getActiveTab();
  tab.scrollTop = scrollerEl.scrollTop;

  if (tab.format === 'markdown') {
    if (tab.isSourceMode) {
      const parsed = extractFrontmatter(sourceEditor.value);
      tab.frontmatter = parsed.frontmatter;
      tab.content = parsed.body;
      tab.selection = {
        from: sourceEditor.selectionStart || 0,
        to: sourceEditor.selectionEnd || 0
      };
    } else {
      tab.content = getRichEditorBodyMarkdown();
      tab.selection = {
        from: editor.state.selection.from,
        to: editor.state.selection.to
      };
    }
  } else if ((tab.format === 'html' && !tab.isSourceMode) || isViewOnlyFormat(tab.format)) {
    // The HTML sandbox preview is read-only, and so is a help book: tab.content already holds all there is.
  } else {
    tab.content = codeEditor.value;
    tab.selection = {
      from: codeEditor.selectionStart || 0,
      to: codeEditor.selectionEnd || 0
    };
  }
  return tab;
}

/**
 * Mount the currently active TabSession into the appropriate editor view (Markdown / HTML Sandbox / Code).
 */
function mountActiveTabIntoEditors() {
  // 上一份文档的选区对切换后的标签无意义，工具条必须随之收起
  hideSelectionToolbar();
  isHydratingTab = true;
  try {
    const tab = tabManager.getActiveTab();
    isCodeHighlightMode = false;

    cancelInlineDocTitleRename();
    docTitleEl.textContent = tab.title;
    updateDocTitleInteractiveState(tab);
    dirtyDotEl.classList.toggle('dirty', tab.isDirty);
    if (tab.dirPath) currentDirPath = tab.dirPath;
    updatePathBreadcrumb(tab);

    const badgeMeta = formatBadgeMeta(tab.format, tab.filePath || tab.title);
    document.getElementById('sb-format')!.textContent = badgeMeta.badge;
    document.getElementById('sb-tabs-count')!.textContent = `${tabManager.getTabs().length} 个标签`;

    scrollerEl.classList.remove('html-fullbleed');
    htmlWorkspaceEl.classList.add('hidden');
    btnHtmlPreviewToggle.classList.add('hidden');
    btnHtmlOpenBrowser.classList.add('hidden');
    const isShowingHtmlPreview = tab.format === 'html' && !tab.isSourceMode;
    if (!isShowingHtmlPreview) {
      if (lastRenderedHtmlSrcdoc || lastRenderedHtmlTabId) {
        htmlFrameEl.srcdoc = '';
        lastRenderedHtmlSrcdoc = '';
        lastRenderedHtmlTabId = '';
      }
      latestHtmlIframeSelection = '';
    }
    // The CHM viewer belongs to whichever tab had it: take it down before anything else is shown.
    unmountChmView();
    chmWorkspaceEl.classList.add('hidden');
    btnChmTocToggle.classList.add('hidden');
    btnChmExport.classList.add('hidden');
    document.getElementById('btn-code-copy')!.classList.remove('hidden');

    if (tab.format === 'markdown') {
      codeBarEl.classList.add('hidden');
      codeWorkspaceEl.classList.add('hidden');
      btnSourceEl.disabled = false;
      btnSourceEl.classList.toggle('active', tab.isSourceMode);
      document.getElementById('sb-mode')!.textContent = tab.isSourceMode ? '源码模式' : '所见即所得';

      if (tab.isSourceMode) {
        frontmatterHost.classList.add('hidden');
        editorMount.classList.add('hidden');
        tableBarEl.classList.add('hidden');
        sourceEditor.classList.remove('hidden');
        sourceEditor.value = serializeFrontmatter(tab.frontmatter, tab.content);
        sourceLineGutter.update();
      } else {
        sourceEditor.classList.add('hidden');
        editorMount.classList.remove('hidden');
        syncFrontmatterUI(tab);
        editor.commands.setContent(protectPseudoXmlTags(tab.content), false);
        restoreAnnotationsInEditor(editor, tab.annotations);
        resolveLocalImagesInDOM(tab.dirPath);
      }
    } else if (tab.format === 'html') {
      frontmatterHost.classList.add('hidden');
      editorMount.classList.add('hidden');
      sourceEditor.classList.add('hidden');
      tableBarEl.classList.add('hidden');
      codePreviewEl.classList.add('hidden');

      codeBarEl.classList.remove('hidden');
      formatPillEl.textContent = 'HTML';
      document.getElementById('btn-json-format')!.classList.add('hidden');
      document.getElementById('btn-json-minify')!.classList.add('hidden');
      document.getElementById('btn-code-highlight-toggle')!.classList.add('hidden');
      btnHtmlPreviewToggle.classList.remove('hidden');
      btnHtmlOpenBrowser.classList.toggle('hidden', !tab.filePath);
      btnSourceEl.disabled = false;
      btnSourceEl.classList.toggle('active', tab.isSourceMode);

      if (tab.isSourceMode) {
        document.getElementById('btn-code-wrap')!.classList.remove('hidden');
        btnHtmlPreviewToggle.textContent = '🌐 网页预览';
        btnHtmlPreviewToggle.classList.remove('active');
        jsonStatusEl.classList.remove('ok', 'err');
        codeWorkspaceEl.classList.remove('hidden');
        codeEditor.classList.remove('hidden');
        codeEditor.value = tab.content;
        applyWordWrapUI();
        updateCodeGutterAndValidation(tab);
        document.getElementById('sb-mode')!.textContent = 'HTML 源码模式';
      } else {
        document.getElementById('btn-code-wrap')!.classList.add('hidden');
        codeWorkspaceEl.classList.add('hidden');
        scrollerEl.classList.add('html-fullbleed');
        htmlWorkspaceEl.classList.remove('hidden');
        btnHtmlPreviewToggle.textContent = '</> 查看源码';
        btnHtmlPreviewToggle.classList.add('active');
        jsonStatusEl.classList.remove('err');
        jsonStatusEl.classList.add('ok');
        jsonStatusEl.textContent = '✓ 安全沙箱预览（已隔离原生系统权限）';
        const baseUrl = buildLocalHtmlPreviewBaseUrl(tab.filePath);
        const nextSrcdoc = buildHtmlPreviewSrcdoc(tab.content, { baseUrl });
        if (lastRenderedHtmlSrcdoc !== nextSrcdoc || lastRenderedHtmlTabId !== tab.id) {
          latestHtmlIframeSelection = '';
          lastRenderedHtmlSrcdoc = nextSrcdoc;
          lastRenderedHtmlTabId = tab.id;
          htmlFrameEl.srcdoc = nextSrcdoc;
        } else {
          syncAnnotationsToHtmlPreview(tab);
        }
        document.getElementById('sb-mode')!.textContent = 'HTML 沙箱预览';
      }
    } else if (tab.format === 'chm') {
      // Help book: table of contents beside the page. Nothing here is an editor.
      frontmatterHost.classList.add('hidden');
      editorMount.classList.add('hidden');
      sourceEditor.classList.add('hidden');
      tableBarEl.classList.add('hidden');
      codePreviewEl.classList.add('hidden');
      codeWorkspaceEl.classList.add('hidden');

      codeBarEl.classList.remove('hidden');
      formatPillEl.textContent = badgeMeta.badge;
      document.getElementById('btn-code-copy')!.classList.add('hidden');
      document.getElementById('btn-json-format')!.classList.add('hidden');
      document.getElementById('btn-json-minify')!.classList.add('hidden');
      document.getElementById('btn-code-highlight-toggle')!.classList.add('hidden');
      document.getElementById('btn-code-wrap')!.classList.add('hidden');
      btnChmTocToggle.classList.remove('hidden');
      btnChmTocToggle.classList.toggle('active', !chmWorkspaceEl.classList.contains('toc-hidden'));
      btnChmExport.classList.remove('hidden');
      btnSourceEl.classList.remove('active');
      btnSourceEl.disabled = true;

      scrollerEl.classList.add('html-fullbleed');
      chmWorkspaceEl.classList.remove('hidden');
      jsonStatusEl.classList.remove('err');
      jsonStatusEl.classList.add('ok');
      jsonStatusEl.textContent = `📚 只读帮助文档 · ${tab.chmPages?.length ?? 0} 页 · 页面脚本已禁用`;
      document.getElementById('sb-mode')!.textContent = badgeMeta.modeLabel;

      if (tab.chmBookId) {
        mountChmView({
          tabId: tab.id,
          bookId: tab.chmBookId,
          home: tab.chmHome ?? '',
          pages: tab.chmPages ?? [],
          root: chmWorkspaceEl,
          tree: chmTocTreeEl,
          frame: chmFrameEl,
          filter: chmTocFilterEl
        });
      }
    } else {
      // Dedicated TXT / JSON / Code (JS/TS/YAML/PY/SH) Editable Workspace
      frontmatterHost.classList.add('hidden');
      editorMount.classList.add('hidden');
      sourceEditor.classList.add('hidden');
      tableBarEl.classList.add('hidden');
      btnSourceEl.classList.remove('active');
      btnSourceEl.disabled = true;

      codeBarEl.classList.remove('hidden');
      codeWorkspaceEl.classList.remove('hidden');
      codePreviewEl.classList.add('hidden');
      codeEditor.classList.remove('hidden');
      document.getElementById('btn-code-wrap')!.classList.remove('hidden');
      document.getElementById('btn-code-highlight-toggle')!.classList.remove('active');

      const isJson = tab.format === 'json';
      const canSyntaxHighlight = tab.format === 'json' || tab.format === 'code';
      formatPillEl.textContent = badgeMeta.badge;
      document.getElementById('btn-json-format')!.classList.toggle('hidden', !isJson);
      document.getElementById('btn-json-minify')!.classList.toggle('hidden', !isJson);
      document.getElementById('btn-code-highlight-toggle')!.classList.toggle('hidden', !canSyntaxHighlight);
      document.getElementById('sb-mode')!.textContent = badgeMeta.modeLabel;

      codeEditor.value = tab.content;
      applyWordWrapUI();
      updateCodeGutterAndValidation(tab);
    }

    updateAnnotationStorageBadge(tab);
    refreshTitleSyncUI(tab);
    wasSelectionInLeadingH1 = tab.format === 'markdown' && !tab.isSourceMode && isSelectionInLeadingH1(editor.state);
    if (tab.format === 'markdown' && !tab.isSourceMode) {
      caretOverlay?.scheduleUpdate(false);
    } else {
      caretOverlay?.hide();
    }
    renderTabBar({ ensureActiveVisible: true });
    renderAnnotationsSidebar();
    updateStatsAndOutline();
    updateSelectionStatsUI();
    highlightActiveFileInTree();
    void refreshHistoryBadge(tab);

    window.requestAnimationFrame(() => {
      scrollerEl.scrollTop = tab.scrollTop || 0;
    });
  } finally {
    isHydratingTab = false;
  }
}

function updateAnnotationStorageBadge(tab: TabSession) {
  const el = document.getElementById('sb-ann-mode')!;
  if (isViewOnlyFormat(tab.format)) {
    el.textContent = '批注：不适用（只读文档）';
  } else if (!supportsInlineAnnotationComment(tab.format)) {
    el.textContent = '批注：外部侧存（零污染锁定）';
  } else {
    el.textContent =
      config.annotationStorage === 'inline_comment' ? '批注：单文件尾部' : '批注：外部侧存';
  }
}

let tabMenuTargetId: string | null = null;
let pendingTabScrollRaf: number | null = null;

function scrollActiveTabIntoView(tabEl?: HTMLElement | null) {
  const target = tabEl ?? tabsListEl.querySelector<HTMLElement>('.ml-tab-item.active');
  if (!target || !target.isConnected) return;

  if (tabsListEl.clientWidth <= 0) {
    if (pendingTabScrollRaf !== null) return;
    pendingTabScrollRaf = window.requestAnimationFrame(() => {
      pendingTabScrollRaf = null;
      const latest = tabsListEl.querySelector<HTMLElement>('.ml-tab-item.active');
      if (latest && latest.isConnected) {
        scrollTabElementIntoView(tabsListEl, latest);
      }
    });
    return;
  }

  scrollTabElementIntoView(tabsListEl, target);
}

function renderTabBar(opts?: { ensureActiveVisible?: boolean }) {
  const tabs = tabManager.getTabs();
  const active = tabManager.getActiveTab();
  const prevScrollLeft = tabsListEl.scrollLeft;
  const prevActiveEl = tabsListEl.querySelector<HTMLElement>('.ml-tab-item.active');
  const activeWasVisible = Boolean(prevActiveEl && isTabFullyVisible(tabsListEl, prevActiveEl));
  let activeBtn: HTMLElement | null = null;

  tabsListEl.innerHTML = '';

  tabs.forEach((t, idx) => {
    const meta = formatBadgeMeta(t.format, t.filePath || t.title);
    const btn = document.createElement('div');
    btn.className = `ml-tab-item${t.id === active.id ? ' active' : ''}${t.id === tabMenuTargetId ? ' ctx-target' : ''}`;
    if (t.id === active.id) activeBtn = btn;
    btn.setAttribute('role', 'tab');
    btn.setAttribute('aria-selected', t.id === active.id ? 'true' : 'false');
    btn.dataset.tabId = t.id;
    btn.title = t.filePath ? `${t.filePath} (⌘${idx + 1})` : `${t.title} (未保存草稿)`;

    const badge = document.createElement('span');
    badge.className = `ml-tab-badge fmt-${t.format}`;
    badge.textContent = meta.badge;

    const titleSpan = document.createElement('span');
    titleSpan.className = 'ml-tab-title';
    titleSpan.textContent = t.title;

    btn.appendChild(badge);
    btn.appendChild(titleSpan);

    if (t.isDirty) {
      const dot = document.createElement('span');
      dot.className = 'ml-tab-dirty';
      dot.title = '有未保存更改';
      btn.appendChild(dot);
    }

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'ml-tab-close';
    closeBtn.dataset.closeTab = t.id;
    closeBtn.title = '关闭标签页 (⌘W)';
    closeBtn.textContent = '✕';
    btn.appendChild(closeBtn);

    btn.addEventListener('mousedown', (e) => {
      // Middle-click closes tab like Notepad++ / browsers
      if (e.button === 1) {
        e.preventDefault();
        void requestCloseTab(t.id);
      }
    });

    btn.addEventListener('click', (e) => {
      if ((e.target as HTMLElement).closest('[data-close-tab]')) {
        e.stopPropagation();
        void requestCloseTab(t.id);
        return;
      }
      switchToTab(t.id);
    });

    btn.addEventListener('contextmenu', (e) => openTabMenu(e, t.id));

    tabsListEl.appendChild(btn);
  });

  tabsListEl.scrollLeft = prevScrollLeft;
  if (opts?.ensureActiveVisible || activeWasVisible) {
    scrollActiveTabIntoView(activeBtn);
  }

  document.getElementById('sb-tabs-count')!.textContent = `${tabs.length} 个标签`;
  updateTabNavButtons();
}

function updateTabNavButtons() {
  const backTab = tabManager.peekBackTab();
  const fwdTab = tabManager.peekForwardTab();
  btnTabBackEl.disabled = !backTab;
  btnTabBackEl.title = backTab ? `后退到 ${backTab.title} (⌘[)` : '暂无后退记录 (⌘[)';
  btnTabForwardEl.disabled = !fwdTab;
  btnTabForwardEl.title = fwdTab ? `前进到 ${fwdTab.title} (⌘])` : '暂无前进记录 (⌘])';
}

function navigateTabHistory(direction: 'back' | 'forward') {
  const canMove = direction === 'back' ? tabManager.canGoBack() : tabManager.canGoForward();
  if (!canMove) return;
  const current = tabManager.getActiveTab();
  captureActiveTabSnapshot();
  if (current.isDirty && current.filePath) {
    flushPendingAutoSave(current);
  }
  void flushAutoRenameForTab(current);
  const next = direction === 'back' ? tabManager.goBack() : tabManager.goForward();
  if (!next) return;
  mountActiveTabIntoEditors();
  scheduleSessionPersist();
}

btnTabBackEl.addEventListener('click', () => navigateTabHistory('back'));
btnTabForwardEl.addEventListener('click', () => navigateTabHistory('forward'));

function closeTabMenu() {
  if (tabMenuEl.classList.contains('hidden') && !tabMenuTargetId) return;
  tabMenuEl.classList.add('hidden');
  tabMenuTargetId = null;
  tabsListEl.querySelectorAll('.ml-tab-item.ctx-target').forEach(el => el.classList.remove('ctx-target'));
  syncPopOpenClass();
}

function showTabMenuAt(x: number, y: number, tabId: string) {
  const tabs = tabManager.getTabs();
  const idx = tabs.findIndex(t => t.id === tabId);
  if (idx < 0) return;
  const target = tabs[idx];
  const active = tabManager.getActiveTab();

  ctxMenuEl.classList.add('hidden');
  treeMenuEl.classList.add('hidden');
  newTabPopEl.classList.add('hidden');
  projectPopEl.classList.add('hidden');
  exportPopEl.classList.add('hidden');

  tabMenuTargetId = tabId;
  tabsListEl.querySelectorAll<HTMLElement>('.ml-tab-item').forEach((el) => {
    el.classList.toggle('ctx-target', el.dataset.tabId === tabId);
  });

  const items: HTMLElement[] = [];
  const add = (
    label: string,
    run: () => void,
    opts?: { kbd?: string; disabled?: boolean; defer?: boolean; actionId?: string }
  ) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'ml-ctx-item';
    if (opts?.actionId) btn.dataset.tabAction = opts.actionId;
    if (opts?.disabled) btn.disabled = true;

    const span = document.createElement('span');
    span.textContent = label;
    btn.appendChild(span);

    if (opts?.kbd) {
      const kbd = document.createElement('kbd');
      kbd.textContent = opts.kbd;
      btn.appendChild(kbd);
    }

    if (!opts?.disabled) {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        closeTabMenu();
        if (opts?.defer) {
          window.requestAnimationFrame(() => window.setTimeout(run, 0));
        } else {
          run();
        }
      });
    }
    items.push(btn);
  };
  const divider = () => items.push(Object.assign(document.createElement('div'), { className: 'ml-ctx-div' }));

  const hasOthers = tabs.length > 1;
  const hasRight = idx < tabs.length - 1;
  const hasLeft = idx > 0;
  const canCloseAll = tabs.length > 1 || Boolean(target.filePath) || target.isDirty;

  add('关闭当前标签', () => void requestCloseTabsByScope(target.id, 'self'), {
    kbd: target.id === active.id ? '⌘W' : undefined,
    defer: true,
    actionId: 'close-self'
  });
  add('关闭其他标签', () => void requestCloseTabsByScope(target.id, 'others'), {
    disabled: !hasOthers,
    defer: true,
    actionId: 'close-others'
  });
  add('关闭右侧标签', () => void requestCloseTabsByScope(target.id, 'right'), {
    disabled: !hasRight,
    defer: true,
    actionId: 'close-right'
  });
  add('关闭左侧标签', () => void requestCloseTabsByScope(target.id, 'left'), {
    disabled: !hasLeft,
    defer: true,
    actionId: 'close-left'
  });
  add('关闭全部标签', () => void requestCloseTabsByScope(target.id, 'all'), {
    disabled: !canCloseAll,
    defer: true,
    actionId: 'close-all'
  });

  divider();
  add('在右侧新建标签', () => createNewDocumentTab('markdown', target.id), {
    actionId: 'new-right'
  });

  if (target.filePath) {
    const filePath = target.filePath;
    divider();
    add('在 Finder 中显示', () => void invokeNative('revealInFinder', { path: filePath }).catch(() => {}), {
      actionId: 'reveal-finder'
    });
    add('复制路径', () => void copyTextWithFeedback(filePath, '已复制路径'), {
      actionId: 'copy-path'
    });
  }

  tabMenuEl.replaceChildren(...items);
  tabMenuEl.classList.remove('hidden');
  const w = tabMenuEl.offsetWidth || 190;
  const h = tabMenuEl.offsetHeight || 210;
  tabMenuEl.style.left = `${Math.max(8, Math.min(x, window.innerWidth - w - 8))}px`;
  tabMenuEl.style.top = `${Math.max(8, Math.min(y, window.innerHeight - h - 8))}px`;
  syncPopOpenClass();
}

function openTabMenu(e: MouseEvent, tabId: string) {
  e.preventDefault();
  e.stopPropagation();
  showTabMenuAt(e.clientX, e.clientY, tabId);
}

tabMenuEl.addEventListener('contextmenu', (e) => e.preventDefault());

function switchToTab(tabId: string) {
  const current = tabManager.getActiveTab();
  if (current.id === tabId) {
    scrollActiveTabIntoView();
    return;
  }
  captureActiveTabSnapshot();
  // Flush pending auto-save for existing disk-backed tab immediately on tab switch
  if (current.isDirty && current.filePath) {
    flushPendingAutoSave(current);
  }
  void flushAutoRenameForTab(current);
  tabManager.activateTab(tabId);
  mountActiveTabIntoEditors();
  scheduleSessionPersist();
}

async function requestCloseTabsByScope(targetTabId: string, scope: TabCloseScope) {
  captureActiveTabSnapshot();
  const candidates = tabManager.getTabsToClose(targetTabId, scope);
  if (candidates.length === 0) return;

  // ⌘N files the user never wrote into: closed without saving, then trashed (disk content re-checked first)
  const blankNewFiles: TabSession[] = [];
  for (const t of candidates) {
    if (isDiscardableNewFile(t) && (await isBlankOnDisk(t.filePath!))) blankNewFiles.push(t);
  }
  const blankIds = new Set(blankNewFiles.map(t => t.id));

  const unsavedDrafts = candidates.filter(t => t.isDirty && !t.filePath && !t.isWelcome);
  if (unsavedDrafts.length === 1) {
    const shouldDiscard = window.confirm(`标签「${unsavedDrafts[0].title}」尚未保存，确定放弃更改并关闭吗？`);
    if (!shouldDiscard) return;
  } else if (unsavedDrafts.length > 1) {
    const names = unsavedDrafts.slice(0, 3).map(t => `「${t.title}」`).join('、');
    const suffix = unsavedDrafts.length > 3 ? ` 等 ${unsavedDrafts.length} 个标签` : '';
    const shouldDiscard = window.confirm(`标签 ${names}${suffix} 尚未保存，确定放弃更改并关闭吗？`);
    if (!shouldDiscard) return;
  }

  for (const t of candidates) {
    if (blankIds.has(t.id)) continue;
    if (t.isDirty && t.filePath) {
      if (t.format === 'json' && !validateJsonContent(t.content).valid) {
        const discardInvalid = window.confirm(`JSON 标签「${t.title}」存在语法错误无法自动保存，确定放弃未保存修改并关闭吗？`);
        if (!discardInvalid) return;
      } else {
        await saveTabToDisk(t, true);
      }
    }
  }

  const prevActiveId = tabManager.getActiveTab().id;
  for (const t of candidates) {
    clearAutoSaveTimer(t.id);
  }
  const preferredActiveId = scope === 'self' || scope === 'all' ? undefined : targetTabId;
  const { active, wasLastTab } = tabManager.closeTabs(
    candidates.map(t => t.id),
    preferredActiveId,
    { whenEmpty: activeProject() ? 'welcome' : 'draft' }
  );

  if (wasLastTab || active.id !== prevActiveId) {
    mountActiveTabIntoEditors();
  } else {
    renderTabBar();
  }
  scheduleSessionPersist();
  if (blankNewFiles.length) await trashBlankNewFiles(blankNewFiles);
}

async function requestCloseTab(tabId: string) {
  await requestCloseTabsByScope(tabId, 'self');
}

function syncFrontmatterUI(tab: TabSession) {
  renderFrontmatterCard(frontmatterHost, tab.frontmatter, (nextFm) => {
    tab.frontmatter = nextFm;
    tab.isWelcome = false;
    markTabDirty(tab, true);
  });
}

/** Close a tab; in a project the last tab gives way to the welcome page, never to a session-only draft. */
function closeTabInManager(tabId: string) {
  tabManager.closeTab(tabId, { whenEmpty: activeProject() ? 'welcome' : 'draft' });
}

/** The file on disk is blank too: guards against trashing text another program wrote into it. Unreadable → keep it. */
async function isBlankOnDisk(path: string): Promise<boolean> {
  try {
    const res = await invokeNative<{ content: string }>('readFile', { path });
    return isUntouchedNewFile(baseName(path), res.content ?? '');
  } catch {
    return false;
  }
}

/** A file ⌘N created in a project that still holds nothing the user wrote (no body, frontmatter or annotations). */
function isDiscardableNewFile(tab: TabSession): boolean {
  return Boolean(
    tab.autoCreated &&
    tab.filePath &&
    !tab.frontmatter?.trim() &&
    !tab.annotations.length &&
    isUntouchedNewFile(baseName(tab.filePath), tab.content)
  );
}

/** Move blank ⌘N files (already closed) to the system Trash (recoverable); one toast for the lot. */
async function trashBlankNewFiles(tabs: readonly TabSession[]) {
  const trashed: string[] = [];
  for (const tab of tabs) {
    const path = tab.filePath!;
    const owner = [activeProject(), ...projects].find(p => p && isPathInside(p.rootPath, path)) ?? null;
    const plan = owner ? planTrash(owner.rootPath, path) : null;
    if (!owner || !plan?.ok) continue;
    try {
      await invokeNative('trashPath', { root: owner.rootPath, path: plan.path });
      trashed.push(baseName(path));
    } catch (e) {
      showToast(errorText(e));
    }
  }
  if (trashed.length === 0) return;
  await refreshFileTree().catch(() => {});
  showToast(trashed.length === 1 ? `空白文件 ${trashed[0]} 已移到废纸篓` : `${trashed.length} 个空白文件已移到废纸篓`);
}

function clearAutoSaveTimer(tabId: string) {
  const existing = autoSaveTimers.get(tabId);
  if (existing) {
    window.clearTimeout(existing);
    autoSaveTimers.delete(tabId);
  }
}

function flushPendingAutoSave(tab: TabSession) {
  clearAutoSaveTimer(tab.id);
  if (!tab.filePath || !tab.isDirty) return;
  if (tab.format === 'json' && !validateJsonContent(tab.content).valid) {
    // Do not auto-overwrite broken mid-typing JSON on disk; user can still manual Cmd+S if desired
    return;
  }
  void saveTabToDisk(tab, true).catch(() => {});
}

// ── Local Version History & Baseline Tracking ──
const tabBaselineContentMap = new Map<string, { content: string; annotations: AnnotationItem[]; recorded: boolean }>();
const historyCache = new Map<string, VersionSnapshot[]>();

function getHistoryKeyForTab(tab: TabSession): string {
  return tab.filePath ? tab.filePath : `draft_${tab.id}`;
}

function getFullTabCleanContent(tab: TabSession): string {
  if (tab.format === 'markdown') {
    return serializeFrontmatter(tab.frontmatter, tab.content);
  }
  return tab.content;
}

async function loadTabSnapshots(tab: TabSession): Promise<VersionSnapshot[]> {
  const key = getHistoryKeyForTab(tab);
  if (historyCache.has(key)) {
    return historyCache.get(key)!;
  }
  try {
    const res = await invokeNative<{ snapshots?: VersionSnapshot[] }>('loadVersionHistory', { key });
    const list = Array.isArray(res?.snapshots) ? res.snapshots : [];
    historyCache.set(key, list);
    return list;
  } catch {
    return [];
  }
}

async function refreshHistoryBadge(tab: TabSession) {
  const badge = document.getElementById('history-count-badge');
  if (!badge) return;
  const list = await loadTabSnapshots(tab);
  if (tab.id !== tabManager.getActiveTab().id) return;
  badge.textContent = String(list.length);
  badge.classList.toggle('hidden', list.length === 0);
}

async function recordVersionSnapshotForTab(
  tab: TabSession,
  reason: SnapshotReason,
  opts?: { explicitContent?: string; explicitAnnotations?: AnnotationItem[]; label?: string; pinned?: boolean }
): Promise<boolean> {
  const key = getHistoryKeyForTab(tab);
  const existing = await loadTabSnapshots(tab);
  const content =
    opts?.explicitContent !== undefined
      ? opts.explicitContent
      : tab.id === tabManager.getActiveTab().id && !isHydratingTab
        ? getActiveCleanDocumentText()
        : getFullTabCleanContent(tab);
  if (!content.trim() && reason !== 'milestone') return false;

  const { snapshots, added } = appendVersionSnapshot(existing, {
    reason,
    content,
    annotations: opts?.explicitAnnotations ?? tab.annotations,
    label: opts?.label,
    pinned: opts?.pinned
  });

  if (added) {
    historyCache.set(key, snapshots);
    await invokeNative('saveVersionHistory', { key, snapshots }).catch(() => {});
    if (tab.id === tabManager.getActiveTab().id) {
      void refreshHistoryBadge(tab);
    }
  }
  return added;
}

function registerCleanBaselineForTab(tab: TabSession) {
  tabBaselineContentMap.set(tab.id, {
    content: getFullTabCleanContent(tab),
    annotations: tab.annotations.map(a => ({ ...a })),
    recorded: false
  });
}

function markTabDirty(tab: TabSession, dirty: boolean) {
  if (dirty) {
    // Before first edit mutates disk via 1.5s auto-save, freeze the original baseline snapshot!
    const base = tabBaselineContentMap.get(tab.id);
    if (base && !base.recorded && base.content.trim()) {
      base.recorded = true;
      void recordVersionSnapshotForTab(tab, 'baseline', {
        explicitContent: base.content,
        explicitAnnotations: base.annotations
      });
    }
  }

  tab.isDirty = dirty;
  if (tab.id === tabManager.getActiveTab().id) {
    dirtyDotEl.classList.toggle('dirty', dirty);
  }
  renderTabBar();
  scheduleSessionPersist();

  if (dirty && tab.filePath) {
    clearAutoSaveTimer(tab.id);
    const timer = window.setTimeout(() => {
      autoSaveTimers.delete(tab.id);
      if (!tab.isDirty || !tab.filePath) return;
      if (tab.id === tabManager.getActiveTab().id) {
        captureActiveTabSnapshot();
      }
      if (tab.format === 'json' && !validateJsonContent(tab.content).valid) {
        return;
      }
      void saveTabToDisk(tab, true).catch(() => {});
    }, 1500);
    autoSaveTimers.set(tab.id, timer);
  }
}

// Periodic 3-minute interval snapshot when substantial edits (>= 20 chars delta) occur
window.setInterval(() => {
  const tab = tabManager.getActiveTab();
  if (tab.isWelcome) return;
  const key = getHistoryKeyForTab(tab);
  const latest = historyCache.get(key)?.[0];
  const curText = getActiveCleanDocumentText();
  if (!curText.trim()) return;
  const curWords = computeTextStats(curText).nonSpaceChars;
  if (!latest || Math.abs(curWords - latest.wordCount) >= 20) {
    void recordVersionSnapshotForTab(tab, 'auto_interval', { explicitContent: curText });
  }
}, 180_000);

function scheduleSessionPersist() {
  if (sessionSaveTimer) window.clearTimeout(sessionSaveTimer);
  sessionSaveTimer = window.setTimeout(() => {
    sessionSaveTimer = null;
    if (isSwitchingProject) return; // switchProject persists explicitly once the new tab set is live
    if (!isHydratingTab) {
      captureActiveTabSnapshot();
    }
    // Tabs come and go between two saves: drop stale CHM tab state and hand back unused books.
    const tabs = tabManager.getTabs();
    pruneChmTabState(tabs.map((t) => t.id));
    releaseUnusedBooks(
      tabs.map((t) => t.chmBookId).filter((id): id is string => Boolean(id))
    );
    persistWorkspaceSession().catch(() => {});
  }, 400);
}

function captureActiveSessionIntoWorkspace() {
  workspace.setSession(workspace.activeKey, {
    ...tabManager.toPersistedSession(currentDirPath),
    expandedDirs: [...expandedDirs]
  });
}

async function persistWorkspaceSession() {
  captureActiveSessionIntoWorkspace();
  await invokeNative('saveSession', { session: workspace.toJSON() });
}

function resolveLocalImagesInDOM(_dirPath: string | null) {
  // Handled cleanly & losslessly by LocalAwareImageExtension NodeView without mutating DOM/attrs!
}

// ── Code Workspace (TXT & JSON) Helpers ──
function applyWordWrapUI() {
  codeEditor.classList.toggle('nowrap', !config.wordWrap);
  codeLineGutter.update();
  document.getElementById('btn-code-wrap')!.classList.toggle('active', config.wordWrap);
}

function updateCodeGutterAndValidation(tab: TabSession) {
  const raw = codeEditor.value;
  const lineCount = Math.max(1, raw.split('\n').length);
  codeLineGutter.update();

  if (tab.format === 'json') {
    const res = validateJsonContent(raw);
    jsonStatusEl.classList.toggle('ok', res.valid);
    jsonStatusEl.classList.toggle('err', !res.valid);
    jsonStatusEl.textContent = res.valid ? `✓ ${res.summary}` : `⚠ ${res.error}`;
  } else if (tab.format === 'code') {
    const langInfo = detectCodeLanguage(tab.filePath || tab.title);
    jsonStatusEl.classList.remove('ok', 'err');
    jsonStatusEl.textContent = `${langInfo.badge} 代码视图 · ${lineCount} 行`;
  } else {
    jsonStatusEl.classList.remove('ok', 'err');
    jsonStatusEl.textContent = `纯文本可编辑 · ${lineCount} 行`;
  }

  if (isCodeHighlightMode && (tab.format === 'json' || tab.format === 'code')) {
    const lang = detectCodeLanguage(tab.filePath || tab.title).lang;
    renderLowlightDom(raw, lang, codePreviewBodyEl);
  }
}

interface HastNode {
  type: string;
  value?: string;
  tagName?: string;
  properties?: { className?: string[] };
  children?: HastNode[];
}

/**
 * Zero-XSS DOM renderer for lowlight syntax highlight AST.
 */
function renderLowlightDom(code: string, lang: string, container: HTMLElement) {
  container.innerHTML = '';
  try {
    const tree = lowlight.highlight(lang, code) as unknown as { children?: HastNode[] };
    const appendNodes = (nodes: HastNode[] | undefined, parent: Node) => {
      if (!nodes) return;
      for (const n of nodes) {
        if (n.type === 'text') {
          parent.appendChild(document.createTextNode(n.value || ''));
        } else if (n.type === 'element') {
          const span = document.createElement(n.tagName === 'span' ? 'span' : 'span');
          if (n.properties?.className?.length) {
            span.className = n.properties.className.join(' ');
          }
          appendNodes(n.children, span);
          parent.appendChild(span);
        }
      }
    };
    appendNodes(tree.children, container);
  } catch {
    container.textContent = code;
  }
}

// ── Stats & Outline Sidebar ──
let latestDocTotalWords = 0;
let latestDocTotalLines = 1;
let latestHtmlIframeSelection = '';
let lastRenderedHtmlSrcdoc = '';
let lastRenderedHtmlTabId = '';

function updateStatsAndOutline() {
  const tab = tabManager.getActiveTab();
  const fullText = getActiveCleanDocumentText();
  const baseText =
    tab.format === 'markdown' && !tab.isSourceMode ? editor.getText() : fullText;
  const fullStats = computeTextStats(baseText);
  latestDocTotalWords = fullStats.nonSpaceChars;
  latestDocTotalLines = Math.max(1, fullText.split('\n').length);
  latestHtmlIframeSelection = '';
  renderUnifiedWordAndLineStatus();

  const pane = document.getElementById('pane-outline')!;
  pane.innerHTML = '';

  if (tab.format === 'json') {
    // Outline top-level keys for JSON objects/arrays
    try {
      const parsed = JSON.parse(codeEditor.value);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        const keys = Object.keys(parsed);
        if (!keys.length) {
          pane.innerHTML = '<div class="ml-empty-hint">空 JSON 对象 {}</div>';
          return;
        }
        keys.slice(0, 120).forEach((k) => {
          const val = (parsed as Record<string, unknown>)[k];
          const typeTag = Array.isArray(val) ? `[${val.length}]` : val && typeof val === 'object' ? '{…}' : String(val).slice(0, 18);
          const item = document.createElement('div');
          item.className = 'ml-outline-item lv1';
          item.textContent = `${k}: ${typeTag}`;
          item.title = `${k}: ${typeTag}`; // 行被省略号截断时悬停可看全
          item.addEventListener('click', () => {
            const needle = `"${k}"`;
            const idx = codeEditor.value.indexOf(needle);
            if (idx >= 0) {
              if (isCodeHighlightMode) toggleCodeHighlightPreview();
              codeEditor.focus();
              codeEditor.setSelectionRange(idx, idx + needle.length);
            }
          });
          pane.appendChild(item);
        });
        return;
      }
    } catch {
      // Fallback below
    }
    const hint = document.createElement('div');
    hint.className = 'ml-empty-hint';
    hint.textContent = 'JSON 结构视图（对象顶层字段将自动列出）';
    pane.appendChild(hint);
    return;
  }

  if (tab.format === 'text' || tab.format === 'html' || tab.format === 'code' || tab.format === 'chm') {
    const hint = document.createElement('div');
    hint.className = 'ml-empty-hint';
    hint.textContent =
      tab.format === 'chm'
        ? '帮助文档由目录面板导航'
        : tab.format === 'html'
        ? 'HTML 页面由自带导航或源码视图承载'
        : tab.format === 'code'
          ? '代码文件模式（支持高亮预览与一键复制）'
          : '纯文本模式无标题大纲';
    pane.appendChild(hint);
    return;
  }

  if (tab.isSourceMode) {
    const lines = sourceEditor.value.split('\n');
    const mdHeadings: Array<{ level: number; text: string; offset: number }> = [];
    let runningOffset = 0;
    for (const ln of lines) {
      const m = ln.match(/^(#{1,6})\s+(.+)$/);
      if (m) {
        mdHeadings.push({ level: m[1].length, text: m[2].trim(), offset: runningOffset });
      }
      runningOffset += ln.length + 1;
    }
    if (!mdHeadings.length) {
      pane.innerHTML = '<div class="ml-empty-hint">暂无标题大纲</div>';
      return;
    }
    mdHeadings.forEach((h) => {
      const div = document.createElement('div');
      div.className = `ml-outline-item lv${Math.min(h.level, 3)}`;
      div.textContent = h.text;
      div.title = h.text; // 单行省略号截断时悬停可看全标题
      div.addEventListener('click', () => {
        sourceEditor.focus();
        sourceEditor.setSelectionRange(h.offset, h.offset + h.text.length);
      });
      pane.appendChild(div);
    });
    return;
  }

  const headings: Array<{ level: number; text: string; pos: number }> = [];
  editor.state.doc.descendants((node, pos) => {
    if (node.type.name === 'heading') {
      headings.push({ level: node.attrs.level, text: node.textContent, pos });
    }
  });
  if (!headings.length) {
    pane.innerHTML = '<div class="ml-empty-hint">暂无标题大纲</div>';
    return;
  }
  headings.forEach(h => {
    const div = document.createElement('div');
    div.className = `ml-outline-item lv${Math.min(h.level, 3)}`;
    div.textContent = h.text || '(空标题)';
    div.title = h.text || '(空标题)'; // 单行省略号截断时悬停可看全标题
    div.addEventListener('click', () => {
      editor.commands.focus(h.pos + 1);
      const dom = editor.view.nodeDOM(h.pos) as HTMLElement | null;
      dom?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    });
    pane.appendChild(div);
  });
}

function updateFocusBlock() {
  if (!appEl.classList.contains('focus-mode')) return;
  const root = editor.view.dom;
  root.querySelectorAll('.is-focused-block').forEach(el => el.classList.remove('is-focused-block'));
  const sel = window.getSelection();
  let node = sel?.anchorNode as HTMLElement | null;
  while (node && node.parentElement && node.parentElement !== root) {
    node = node.parentElement;
  }
  if (node && node.parentElement === root) node.classList.add('is-focused-block');
}

function updatePathBreadcrumb(tab: TabSession) {
  if (tab.filePath && tab.dirPath) {
    const proj = activeProject();
    const rel = proj ? relativeToRoot(proj.rootPath, tab.dirPath) : null;
    docDirCrumbEl.textContent =
      proj && rel !== null ? `${proj.name}${rel ? ` / ${rel}` : ''} /` : `${formatShortDirPath(tab.dirPath)} /`;
    docDirCrumbEl.title = `点击在 Finder 中定位：${tab.filePath}`;
    docDirCrumbEl.classList.remove('hidden');
    copyPathBtnEl.classList.remove('hidden');
  } else {
    docDirCrumbEl.classList.add('hidden');
    copyPathBtnEl.classList.add('hidden');
  }
  renderDocTimes(tab);
}

/** Title-bar creation / modification time of the active file; looked up lazily the first time a tab is shown. */
function renderDocTimes(tab: TabSession) {
  const enabled = config.showDocTimes !== false && Boolean(tab.filePath);
  const info = enabled ? describeDocTimes(tab, new Date()) : null;
  docTimesEl.classList.toggle('hidden', !info);
  docTimesEl.textContent = info?.text ?? '';
  docTimesEl.title = info?.title ?? '';
  if (enabled && tab.createdAt === undefined && tab.modifiedAt === undefined) void refreshDocTimes(tab);
}

/** Re-read a tab's file times from disk (open, external change); a failed lookup just hides them. */
async function refreshDocTimes(tab: TabSession) {
  const path = tab.filePath;
  if (!path) return;
  // Mark as looked up so an unreadable file is not stat'ed again on every render
  tab.createdAt ??= null;
  tab.modifiedAt ??= null;
  try {
    const t = await invokeNative<{ createdAt?: number; modifiedAt?: number }>('statPath', { path });
    if (tab.filePath !== path) return; // renamed or re-targeted meanwhile
    tab.createdAt = t?.createdAt ?? null;
    tab.modifiedAt = t?.modifiedAt ?? null;
  } catch {
    return;
  }
  if (tabManager.getActiveTab().id === tab.id) renderDocTimes(tab);
}

// ── File Operations (Multi-Tab Aware) ──
async function openFileAtPath(path: string, activate = true): Promise<boolean> {
  const fmt = detectDocFormat(path);
  // A help book has a viewer instead of an editor, so it takes its own way in.
  if (fmt === 'chm') return openChmFile(path, activate);
  if (fmt === 'unsupported') {
    showToast('暂不支持将 HTML 等非纯文本文档作为编辑格式打开');
    return false;
  }

  // If already open in a tab, simply switch to it
  const existing = tabManager.findTabByPath(path);
  if (existing) {
    if (activate) switchToTab(existing.id);
    return true;
  }

  try {
    captureActiveTabSnapshot();
    const prevActive = tabManager.getActiveTab();
    if (prevActive.isDirty && prevActive.filePath) {
      flushPendingAutoSave(prevActive);
    }
    if (activate) {
      void flushAutoRenameForTab(prevActive);
    }

    const res = await invokeNative<{ content: string; name: string; dir: string }>('readFile', { path });
    let sidecarItems: AnnotationItem[] = [];
    if (!supportsInlineAnnotationComment(fmt) || config.annotationStorage === 'sidecar') {
      const side = await invokeNative<{ items?: AnnotationItem[] }>('loadSidecarAnnotations', { path }).catch(() => ({ items: [] }));
      sidecarItems = Array.isArray(side.items) ? side.items : [];
    }

    const opened = tabManager.openOrActivateFile({
      filePath: path,
      dirPath: res.dir,
      title: res.name,
      rawContent: res.content,
      annotationStorage: config.annotationStorage,
      sidecarItems
    });
    registerCleanBaselineForTab(opened.tab);

    if (activate) {
      mountActiveTabIntoEditors();
    } else {
      renderTabBar();
    }
    if (res.dir) void refreshFileTree(res.dir);
    scheduleSessionPersist();
    return true;
  } catch (e) {
    showToast(`打开失败：${e instanceof Error ? e.message : String(e)}`);
    return false;
  }
}

/**
 * Opens a CHM help book in a read-only tab. The native layer opens the book and hands back an id;
 * the tab only remembers that id and where the book starts.
 */
async function openChmFile(path: string, activate = true, opts: { restoring?: boolean } = {}): Promise<boolean> {
  const existing = tabManager.findTabByPath(path);
  // While a session is being restored the tab set is still being assembled: nothing may be
  // snapshotted or saved until the restored tabs have replaced it.
  if (activate && !opts.restoring) {
    captureActiveTabSnapshot();
    const prevActive = tabManager.getActiveTab();
    if (prevActive.isDirty && prevActive.filePath) {
      flushPendingAutoSave(prevActive);
    }
    if (activate) {
      void flushAutoRenameForTab(prevActive);
    }
  }
  try {
    const book = await openChmBook(path);
    if (existing) {
      applyChmBook(existing, book);
      if (activate) switchToTab(existing.id);
      else renderTabBar();
      return true;
    }
    const dirPath = path.split('/').slice(0, -1).join('/') || '/';
    const { tab } = tabManager.openOrActivateViewOnlyFile({ filePath: path, dirPath, title: baseName(path), format: 'chm' });
    applyChmBook(tab, book);
    if (activate) mountActiveTabIntoEditors();
    else renderTabBar();
    if (!opts.restoring) {
      void refreshFileTree(dirPath);
      scheduleSessionPersist();
    }
    return true;
  } catch (e) {
    showToast(`打开失败：${e instanceof Error ? e.message : String(e)}`);
    return false;
  }
}

/**
 * Writes the whole help book out as ordinary HTML files, so that it can be read page by page in
 * MarkLite like any other HTML. In a project the files go into a new folder at the project root;
 * without one, the native layer has the user pick where.
 */
async function exportChmBook(): Promise<void> {
  const tab = tabManager.getActiveTab();
  if (tab.format !== 'chm' || !tab.chmBookId || !tab.filePath) return;
  const proj = activeProject();
  try {
    // Without a project the native layer asks where to put it, and answers with nothing if that is cancelled.
    const res = await invokeNative<{ dir?: string; count?: number }>('chmExport', {
      id: tab.chmBookId,
      ...(proj ? { destDir: proj.rootPath } : {})
    });
    if (!res?.dir) return;
    showToast(`已导出 ${Number(res.count) || 0} 个文件到 ${res.dir}`);
    void refreshFileTree(res.dir);
    // Take the reader straight to where the book starts, as a tab that can be annotated.
    if (tab.chmHome) {
      const exportDir = res.dir.replace(/\/+$/, '');
      const target = resolveRelativeHtmlLink(`${exportDir}/__index__.html`, tab.chmHome);
      if (target && target.startsWith(`${exportDir}/`)) {
        void openFileAtPath(target, true);
      }
    }
  } catch (e) {
    showToast(errorText(e));
  }
}

function applyChmBook(tab: TabSession, book: ChmBookInfo): void {
  tab.chmBookId = book.id;
  tab.chmHome = book.defaultTopic;
  tab.chmPages = book.pages;
}

async function saveTabToDisk(tab: TabSession, silent = false): Promise<boolean> {
  // A view-only tab must never reach the file it shows: there is nothing of it in the editor to write.
  if (isViewOnlyFormat(tab.format)) {
    if (!silent) showToast('帮助文档是只读的，不能保存');
    return false;
  }
  if (tab.id === tabManager.getActiveTab().id) {
    captureActiveTabSnapshot();
  }

  let targetPath = tab.filePath;
  const previousDraftHistoryKey = !targetPath ? getHistoryKeyForTab(tab) : null;
  if (!targetPath) {
    if (silent) return false;
    const picked = await invokeNative<{ path?: string; name?: string; dir?: string }>('saveFileDialog', {
      defaultName: tab.title || '未命名.md'
    });
    if (!picked?.path) return false;
    targetPath = picked.path;
    const nextFmt = detectDocFormat(targetPath);
    if (nextFmt === 'unsupported') {
      showToast('不支持保存为该二进制格式');
      return false;
    }

    // Migrate any temporary draft pasted images from ~/.marklite/draft-assets/ into <picked.dir>/assets/
    if (nextFmt === 'markdown' && picked.dir) {
      const migratedImg = extractAndRewriteDraftImages(tab.content);
      if (migratedImg.draftFilenames.length > 0) {
        await invokeNative('migrateDraftImages', {
          targetDir: picked.dir,
          filenames: migratedImg.draftFilenames
        }).catch(() => {});
        tab.content = migratedImg.rewrittenMarkdown;
      }
    }

    const fmtChanged = nextFmt !== tab.format;
    tabManager.updateTab(tab.id, {
      filePath: targetPath,
      title: picked.name || tab.title,
      dirPath: picked.dir || tab.dirPath
    });

    // Seamlessly carry over draft version history to the newly saved file path
    if (previousDraftHistoryKey) {
      const draftSnaps = historyCache.get(previousDraftHistoryKey);
      if (draftSnaps) {
        historyCache.set(targetPath, draftSnaps);
        historyCache.delete(previousDraftHistoryKey);
      }
      await invokeNative('migrateVersionHistory', {
        fromKey: previousDraftHistoryKey,
        toKey: targetPath
      }).catch(() => {});
    }

    if (tab.id === tabManager.getActiveTab().id) {
      mountActiveTabIntoEditors();
    }
  }

  clearAutoSaveTimer(tab.id);

  let diskContent: string;
  let cleanSnapshotContent: string;
  const useInlineAnn =
    supportsInlineAnnotationComment(tab.format) && config.annotationStorage === 'inline_comment';

  if (tab.format === 'markdown') {
    const cleanMd = serializeFrontmatter(tab.frontmatter, tab.content);
    cleanSnapshotContent = cleanMd;
    diskContent = useInlineAnn ? serializeAnnotationsToMarkdown(cleanMd, tab.annotations) : cleanMd;
  } else {
    // Zero-pollution guarantee: TXT, JSON, Code & HTML are written verbatim with 0 annotation noise!
    cleanSnapshotContent = tab.content;
    diskContent = tab.content;
  }

  const written = await invokeNative<{ createdAt?: number; modifiedAt?: number }>('writeFile', { path: targetPath, content: diskContent });
  if (typeof written?.modifiedAt === 'number') {
    tab.createdAt = written.createdAt ?? null;
    tab.modifiedAt = written.modifiedAt;
  } else {
    tab.createdAt = tab.modifiedAt = undefined; // unknown: looked up again on next render
  }

  if (!useInlineAnn) {
    await invokeNative('saveSidecarAnnotations', {
      path: targetPath,
      items: tab.annotations
    }).catch(() => {});
  }

  tab.isDirty = false;
  tab.isWelcome = false;
  if (tab.id === tabManager.getActiveTab().id) {
    dirtyDotEl.classList.remove('dirty');
    renderDocTimes(tab);
  }
  renderTabBar();
  scheduleSessionPersist();

  if (!silent) {
    await recordVersionSnapshotForTab(tab, 'manual_save', {
      explicitContent: cleanSnapshotContent
    });
    showToast(`已保存 ${tab.title}`);
    if (tab.dirPath) void refreshFileTree(tab.dirPath);
  }
  return true;
}

async function saveCurrentFile(silent = false) {
  const active = tabManager.getActiveTab();
  if (!silent) {
    await flushAutoRenameForTab(active);
  }
  await saveTabToDisk(tabManager.getActiveTab(), silent);
}

// ── Title ↔ Filename Synchronization & Inline Titlebar Rename ──
function canInlineRenameTab(tab: TabSession): boolean {
  return !tab.isWelcome && !isViewOnlyFormat(tab.format);
}

function updateDocTitleInteractiveState(tab: TabSession) {
  const editable = canInlineRenameTab(tab);
  docTitleWrapEl.classList.toggle('readonly', !editable);
  docTitleWrapEl.title = editable ? '点击重命名文档' : tab.title;
}

function refreshTitleSyncUI(tab: TabSession) {
  if (tab.id !== tabManager.getActiveTab().id || isInlineDocTitleEditing) {
    docTitleSyncPillEl.classList.add('hidden');
    pendingTitleSyncSuggestion = null;
    return;
  }
  const plan = evaluateTitleFilenameSync({
    format: tab.format,
    currentTitle: tab.title,
    filePath: tab.filePath,
    autoCreated: tab.autoCreated,
    isWelcome: tab.isWelcome,
    markdownBody: tab.content,
    dismissedForH1: dismissedTitleSyncH1.get(tab.id) ?? null
  });
  if (plan.kind === 'suggest') {
    pendingTitleSyncSuggestion = { tabId: tab.id, targetName: plan.targetName, h1: plan.h1 };
    btnSyncTitleNameEl.textContent = `↻ 同步为「${plan.targetName}」`;
    btnSyncTitleNameEl.title = `将文件名重命名为 ${plan.targetName}`;
    docTitleSyncPillEl.classList.remove('hidden');
  } else {
    pendingTitleSyncSuggestion = null;
    docTitleSyncPillEl.classList.add('hidden');
  }
}

function onMarkdownTitleMaybeChanged(tab: TabSession) {
  // Auto-rename for new files/drafts runs only on title/editor blur, tab switch, or manual save.
  // Existing documents update the titlebar sync pill immediately.
  refreshTitleSyncUI(tab);
}

async function flushAutoRenameForTab(tab: TabSession): Promise<boolean> {
  if (isEditorComposing || isRenamingActiveFile) return false;
  if (tab.id === tabManager.getActiveTab().id && tab.format === 'markdown') {
    if (tab.isSourceMode) {
      const parsed = extractFrontmatter(sourceEditor.value);
      tab.frontmatter = parsed.frontmatter;
      tab.content = parsed.body;
    } else {
      tab.content = getRichEditorBodyMarkdown();
    }
  }

  const plan = evaluateTitleFilenameSync({
    format: tab.format,
    currentTitle: tab.title,
    filePath: tab.filePath,
    autoCreated: tab.autoCreated,
    isWelcome: tab.isWelcome,
    markdownBody: tab.content,
    dismissedForH1: dismissedTitleSyncH1.get(tab.id) ?? null
  });
  if (plan.kind !== 'auto') return false;

  if (!tab.filePath) {
    tabManager.updateTab(tab.id, { title: plan.targetName });
    if (tab.id === tabManager.getActiveTab().id) {
      docTitleEl.textContent = tab.title;
      refreshTitleSyncUI(tab);
    }
    renderTabBar();
    scheduleSessionPersist();
    return true;
  }

  return renameTabFileSilently(tab, plan.targetName, {
    autoResolveCollision: true,
    toastPrefix: '已同步文件名：'
  });
}

/**
 * Rename a tab's backing file on disk (or untitled draft title) without remounting the active editor,
 * preserving caret position, selection, and undo history.
 */
async function renameTabFileSilently(
  tab: TabSession,
  rawName: string,
  opts?: { autoResolveCollision?: boolean; toastPrefix?: string }
): Promise<boolean> {
  if (isRenamingActiveFile) return false;
  const trimmed = String(rawName ?? '').trim();
  if (!trimmed) {
    showToast('名称不能为空');
    return false;
  }

  const currentExt = getFilenameExtension(tab.filePath || tab.title, '.md');
  const desiredName = /\.[^.]+$/.test(trimmed) ? trimmed : `${trimmed}${currentExt}`;

  if (!tab.filePath) {
    const check = validateEntryName(desiredName);
    if (!check.ok) {
      showToast(check.error);
      return false;
    }
    if (check.name === tab.title) return false;
    tabManager.updateTab(tab.id, { title: check.name });
    if (tab.id === tabManager.getActiveTab().id) {
      docTitleEl.textContent = tab.title;
      refreshTitleSyncUI(tab);
    }
    renderTabBar();
    scheduleSessionPersist();
    showToast(`${opts?.toastPrefix ?? '已重命名为 '}${check.name}`);
    return true;
  }

  const oldPath = tab.filePath;
  const dir = parentDir(oldPath);
  const proj = activeProject();
  const root = proj && isPathInside(proj.rootPath, oldPath) ? proj.rootPath : dir;

  let finalName = desiredName;
  if (opts?.autoResolveCollision) {
    const listing = await invokeNative<FileEntry[]>('listDir', { path: dir }).catch(() => [] as FileEntry[]);
    const curLower = baseName(oldPath).toLowerCase();
    const siblingNames = (Array.isArray(listing) ? listing : [])
      .map(e => e.name)
      .filter(n => n.toLowerCase() !== curLower);
    finalName = uniqueEntryName(desiredName, siblingNames, 'file');
  }

  if (finalName === baseName(oldPath)) {
    if (tab.autoCreated) {
      tabManager.updateTab(tab.id, { autoCreated: false });
    }
    refreshTitleSyncUI(tab);
    return false;
  }

  const plan = planRename(root, oldPath, finalName, false);
  if (!plan.ok) {
    showToast(plan.error);
    return false;
  }

  isRenamingActiveFile = true;
  try {
    if (tab.isDirty) {
      clearAutoSaveTimer(tab.id);
      if (tab.format !== 'json' || validateJsonContent(tab.content).valid) {
        await saveTabToDisk(tab, true);
      }
    }
    await invokeNative('renamePath', { root, from: oldPath, to: plan.path });
  } catch (e) {
    showToast(errorText(e));
    return false;
  } finally {
    isRenamingActiveFile = false;
  }

  for (const t of tabManager.getTabs()) {
    if (t.filePath === oldPath) {
      tabManager.updateTab(t.id, {
        filePath: plan.path,
        dirPath: parentDir(plan.path),
        title: baseName(plan.path),
        autoCreated: false
      });
    }
  }
  for (const [key, entry] of Object.entries(workspace.toJSON().sessions)) {
    if (key !== workspace.activeKey) workspace.setSession(key, remapSessionEntry(entry, oldPath, plan.path));
  }
  expandedDirs = new Set([...expandedDirs].map(d => remapPath(d, oldPath, plan.path)));
  if (treeSelectedDir) treeSelectedDir = remapPath(treeSelectedDir, oldPath, plan.path);
  if (currentDirPath) currentDirPath = remapPath(currentDirPath, oldPath, plan.path);
  historyCache.clear();
  const remappedProjects = projects.map(p => remapProjectNewFileDir(p, oldPath, plan.path));
  if (remappedProjects.some((p, i) => p !== projects[i])) {
    projects = remappedProjects;
    await saveProjectRegistry();
  }
  dismissedTitleSyncH1.delete(tab.id);

  if (tab.id === tabManager.getActiveTab().id) {
    docTitleEl.textContent = tab.title;
    updatePathBreadcrumb(tab);
    updateDocTitleInteractiveState(tab);
    refreshTitleSyncUI(tab);
  }
  renderTabBar();
  highlightActiveFileInTree();
  treeChildrenCache.delete(dir);
  void refreshFileTree().catch(() => {});
  scheduleSessionPersist();
  showToast(`${opts?.toastPrefix ?? '已重命名为 '}${plan.name}`);
  return true;
}

function cancelInlineDocTitleRename() {
  if (!isInlineDocTitleEditing) return;
  isInlineDocTitleEditing = false;
  docTitleInputEl.classList.add('hidden');
  docTitleWrapEl.classList.remove('hidden');
  refreshTitleSyncUI(tabManager.getActiveTab());
}

function beginInlineDocTitleRename() {
  const tab = tabManager.getActiveTab();
  if (!canInlineRenameTab(tab) || isInlineDocTitleEditing) return;
  isInlineDocTitleEditing = true;
  docTitleWrapEl.classList.add('hidden');
  docTitleSyncPillEl.classList.add('hidden');
  docTitleInputEl.value = tab.title;
  docTitleInputEl.classList.remove('hidden');
  docTitleInputEl.focus();
  const stem = getFilenameStem(tab.title);
  docTitleInputEl.setSelectionRange(0, stem.length || tab.title.length);
}

async function commitInlineDocTitleRename() {
  if (!isInlineDocTitleEditing) return;
  const tab = tabManager.getActiveTab();
  const nextRaw = docTitleInputEl.value.trim();
  cancelInlineDocTitleRename();
  if (!nextRaw || nextRaw === tab.title) return;
  await renameTabFileSilently(tab, nextRaw, { autoResolveCollision: false });
}

docTitleWrapEl.addEventListener('click', (e) => {
  e.stopPropagation();
  beginInlineDocTitleRename();
});

docTitleInputEl.addEventListener('keydown', (e) => {
  e.stopPropagation();
  if (e.key === 'Enter') {
    e.preventDefault();
    void commitInlineDocTitleRename();
  } else if (e.key === 'Escape') {
    e.preventDefault();
    cancelInlineDocTitleRename();
    if (tabManager.getActiveTab().format === 'markdown' && !tabManager.getActiveTab().isSourceMode) {
      editor.commands.focus();
    }
  }
});

docTitleInputEl.addEventListener('blur', () => {
  if (isInlineDocTitleEditing) {
    void commitInlineDocTitleRename();
  }
});

btnSyncTitleNameEl.addEventListener('click', (e) => {
  e.stopPropagation();
  const suggestion = pendingTitleSyncSuggestion;
  if (!suggestion) return;
  const tab = tabManager.getTabById(suggestion.tabId);
  if (!tab) return;
  void renameTabFileSilently(tab, suggestion.targetName, {
    autoResolveCollision: true,
    toastPrefix: '已同步文件名：'
  });
});

btnDismissTitleSyncEl.addEventListener('click', (e) => {
  e.stopPropagation();
  const suggestion = pendingTitleSyncSuggestion;
  if (!suggestion) return;
  dismissedTitleSyncH1.set(suggestion.tabId, suggestion.h1);
  docTitleSyncPillEl.classList.add('hidden');
  pendingTitleSyncSuggestion = null;
});

function highlightActiveFileInTree() {
  const activePath = tabManager.getActiveTab().filePath;
  document.querySelectorAll<HTMLElement>('#files-list [data-file-path]').forEach((el) => {
    el.classList.toggle('active', Boolean(activePath && el.dataset.filePath === activePath));
  });
}

function activeProject(): ProjectEntry | null {
  return projects.find(p => p.id === workspace.activeKey) ?? null;
}

async function loadTreeChildren(dir: string): Promise<FileEntry[]> {
  const cached = treeChildrenCache.get(dir);
  if (cached) return cached;
  const entries = await invokeNative<FileEntry[]>('listDir', { path: dir }).catch(() => [] as FileEntry[]);
  const filtered = filterTreeEntries(Array.isArray(entries) ? entries : [], isOpenableFileEntry);
  treeChildrenCache.set(dir, filtered);
  return filtered;
}

function fileIconFor(name: string): string {
  const fmt = detectDocFormat(name);
  return fmt === 'json' ? '{}' : fmt === 'code' ? '</>' : fmt === 'html' ? '🌐' : fmt === 'text' ? '📄' : '📝';
}

function buildTreeRow(depth: number, twisty: string, label: string, title: string): HTMLDivElement {
  const div = document.createElement('div');
  div.className = 'ml-file-item ml-tree-row';
  div.style.paddingLeft = `${6 + depth * 12}px`;
  div.title = title;
  const tw = document.createElement('span');
  tw.className = 'ml-tree-twisty';
  tw.textContent = twisty;
  const text = document.createElement('span');
  text.className = 'ml-tree-label';
  text.textContent = label;
  div.append(tw, text);
  return div;
}

function buildTreeEditRow(depth: number, edit: TreeEdit, icon: string): HTMLDivElement {
  const row = buildTreeRow(depth, '', '', '');
  row.classList.add('is-editing');
  const label = row.querySelector('.ml-tree-label')!;
  const input = document.createElement('input');
  input.className = 'ml-tree-input';
  input.value = edit.draft;
  input.placeholder = edit.kind === 'create' ? (edit.entryKind === 'dir' ? '文件夹名称' : '文件名（默认 .md）') : '';
  input.spellcheck = false;
  label.replaceWith(Object.assign(document.createElement('span'), { textContent: `${icon} ` }), input);

  let settled = false;
  const settle = (commit: boolean) => {
    if (settled) return;
    settled = true;
    if (commit && input.value.trim() && input.value.trim() !== (edit.kind === 'rename' ? baseName(edit.path) : '')) {
      void commitTreeEdit(edit, input.value);
    } else {
      pendingTreeEdit = null;
      void refreshFileTree(null, { keepCache: true });
    }
  };
  input.addEventListener('click', e => e.stopPropagation());
  input.addEventListener('contextmenu', e => e.stopPropagation());
  input.addEventListener('keydown', (e) => {
    e.stopPropagation();
    if (e.key === 'Enter' && !e.isComposing) {
      e.preventDefault();
      settle(true);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      settle(false);
    }
  });
  // Keep the typed text in the pending edit so a tree re-render (e.g. after auto-save) rebuilds it intact
  input.addEventListener('input', () => {
    edit.draft = input.value;
  });
  // A re-render detaches this input: only a real focus loss (input still in the DOM) commits
  input.addEventListener('blur', () => {
    window.setTimeout(() => {
      // Clicking away from an untouched default name cancels; anything typed is kept
      if (input.isConnected) settle(!(edit.kind === 'create' && input.value === edit.initial));
    }, 0);
  });
  return row;
}

async function buildTreeRows(dir: string, depth: number): Promise<HTMLElement[]> {
  const proj = activeProject();
  const listed = await loadTreeChildren(dir);
  // The default new-file folder (and the folders leading to it) sit at the top of their level
  const entries = proj ? pinNewFileDirFirst(listed, proj) : listed;
  const activePath = tabManager.getActiveTab().filePath;
  const newFileDir = proj?.newFileDir ? resolveNewFileDir(proj) : null;
  // Load expanded sibling directories in parallel, then assemble in display order
  const childRows = new Map<string, Promise<HTMLElement[]>>();
  entries.forEach(e => {
    if (e.isDir && expandedDirs.has(e.path)) childRows.set(e.path, buildTreeRows(e.path, depth + 1));
  });

  const rows: HTMLElement[] = [];
  const edit = pendingTreeEdit;
  if (edit?.kind === 'create' && edit.dir === dir) {
    rows.push(buildTreeEditRow(depth, edit, edit.entryKind === 'dir' ? '📁' : '📝'));
  }
  for (const e of entries) {
    if (edit?.kind === 'rename' && edit.path === e.path) {
      rows.push(buildTreeEditRow(depth, edit, e.isDir ? '📁' : fileIconFor(e.name)));
      if (e.isDir && expandedDirs.has(e.path)) rows.push(...(await childRows.get(e.path)!));
      continue;
    }
    if (e.isDir) {
      const open = expandedDirs.has(e.path);
      const row = buildTreeRow(depth, open ? '▾' : '▸', `📁 ${e.name}`, e.path);
      row.classList.add('is-dir');
      row.dataset.dirPath = e.path;
      row.classList.toggle('selected', e.path === treeSelectedDir);
      row.addEventListener('click', () => {
        treeSelectedDir = e.path;
        toggleTreeDir(e.path);
      });
      row.addEventListener('contextmenu', ev => openTreeMenu(ev, { path: e.path, isDir: true, isRoot: false }));
      if (e.path === newFileDir) {
        row.append(Object.assign(document.createElement('span'), {
          className: 'ml-tree-badge',
          textContent: '📥',
          title: '新建文件默认目录（⌘N 新建的文件放在这里）'
        }));
      }
      rows.push(row);
      if (open) rows.push(...(await childRows.get(e.path)!));
    } else {
      const row = buildTreeRow(depth, '', `${fileIconFor(e.name)} ${e.name}`, e.path);
      row.dataset.filePath = e.path;
      row.classList.toggle('active', e.path === activePath);
      row.addEventListener('click', () => {
        treeSelectedDir = null;
        void openFileAtPath(e.path);
      });
      row.addEventListener('contextmenu', ev => openTreeMenu(ev, { path: e.path, isDir: false, isRoot: false }));
      rows.push(row);
    }
  }
  return rows;
}

function toggleTreeDir(dir: string) {
  if (expandedDirs.has(dir)) expandedDirs.delete(dir);
  else expandedDirs.add(dir);
  void refreshFileTree(null, { keepCache: true });
  scheduleSessionPersist();
}

/**
 * Re-render the sidebar file tree.
 * Project mode: rooted at the project folder; `focusDir` only expands its ancestors so the file is revealed.
 * Loose mode: `focusDir` becomes the new root (legacy behaviour, with ".." to go up).
 */
async function refreshFileTree(focusDir?: string | null, opts?: { keepCache?: boolean }) {
  const proj = activeProject();
  if (proj) {
    if (focusDir) ancestorDirsWithin(proj.rootPath, focusDir).forEach(d => expandedDirs.add(d));
  } else if (focusDir) {
    looseTreeRoot = focusDir;
    currentDirPath = focusDir;
  }
  if (!opts?.keepCache) treeChildrenCache.clear();

  const root = proj ? proj.rootPath : looseTreeRoot;
  const seq = ++treeRenderSeq;
  const listEl = document.getElementById('files-list')!;
  const dirLabel = document.getElementById('files-dir-name')!;

  if (!root) {
    dirLabel.textContent = '当前目录';
    dirLabel.title = '';
    listEl.replaceChildren(Object.assign(document.createElement('div'), {
      className: 'ml-empty-hint',
      textContent: '尚未打开文件夹'
    }));
    return;
  }

  const rows: HTMLElement[] = [];
  if (!proj) {
    const parentDir = root.replace(/\/+$/, '').split('/').slice(0, -1).join('/') || '/';
    if (parentDir !== root) {
      const up = buildTreeRow(0, '', '↩ .. (上一级目录)', parentDir);
      up.addEventListener('click', () => void refreshFileTree(parentDir));
      rows.push(up);
    }
  }
  const treeRows = await buildTreeRows(root, 0);
  if (seq !== treeRenderSeq) return; // a newer refresh superseded this one

  dirLabel.textContent = proj ? proj.name : formatShortDirPath(root);
  dirLabel.title = root;
  treeNewBtn.classList.toggle('hidden', !proj);
  rows.push(...treeRows);
  if (!treeRows.length) {
    rows.push(Object.assign(document.createElement('div'), {
      className: 'ml-empty-hint',
      textContent: '该目录下暂无 MD / JSON / TXT 文件'
    }));
  }
  listEl.replaceChildren(...rows);
  const editInput = listEl.querySelector<HTMLInputElement>('.ml-tree-input');
  if (editInput) {
    editInput.focus();
    // Select the stem only when renaming a file, like Finder
    const selectStem =
      (pendingTreeEdit?.kind === 'rename' && !pendingTreeEdit.isDir) ||
      (pendingTreeEdit?.kind === 'create' && pendingTreeEdit.entryKind === 'file');
    const dot = selectStem ? editInput.value.lastIndexOf('.') : -1;
    editInput.setSelectionRange(0, dot > 0 ? dot : editInput.value.length);
  }
}

// ── Project Tree File Operations (P1) ──
const treeMenuEl = document.getElementById('ml-tree-menu')!;
const treeNewBtn = document.getElementById('btn-tree-new')!;
/** `createOnly`: the toolbar "＋" menu, which offers creation only (no rename / trash / default-dir items). */
type TreeMenuTarget = { path: string; isDir: boolean; isRoot: boolean; createOnly?: boolean };

function errorText(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

function closeTreeMenu() {
  treeMenuEl.classList.add('hidden');
  syncPopOpenClass();
}

function showTreeMenuAt(x: number, y: number, target: TreeMenuTarget) {
  closeTabMenu();
  ctxMenuEl.classList.add('hidden');
  const proj = activeProject();
  const items: HTMLElement[] = [];
  const add = (label: string, run: () => void, danger = false) => {
    const btn = document.createElement('button');
    btn.className = `ml-ctx-item${danger ? ' danger' : ''}`;
    btn.textContent = label;
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      closeTreeMenu();
      // Let the menu disappear first: a native confirm() would otherwise block the repaint and leave it on screen
      window.requestAnimationFrame(() => window.setTimeout(run, 0));
    });
    items.push(btn);
  };
  const divider = () => items.push(Object.assign(document.createElement('div'), { className: 'ml-ctx-div' }));
  const note = (label: string) => {
    const btn = document.createElement('button');
    btn.className = 'ml-ctx-item is-note';
    btn.textContent = label;
    btn.disabled = true;
    items.push(btn);
  };

  if (proj) {
    if (target.isDir) {
      add('📝 新建文件', () => void beginTreeCreate(target.path, 'file'));
      add('📁 新建文件夹', () => void beginTreeCreate(target.path, 'dir'));
      if (!target.createOnly) {
        const defaultDir = resolveNewFileDir(proj);
        if (!target.isRoot) {
          if (target.path === defaultDir) note('✓ 新建文件默认目录');
          else add('📥 设为新建文件默认目录', () => void setNewFileDirTo(target.path));
        } else if (defaultDir !== proj.rootPath) {
          add('↩ 恢复为根目录新建', () => void setNewFileDirTo(proj.rootPath));
        }
      }
    }
    if (!target.isRoot) {
      add('✎ 重命名', () => beginTreeRename(target.path, target.isDir));
      add('🗑 移到废纸篓', () => void trashTreeEntry(target.path, target.isDir), true);
    }
    if (items.length) divider();
  }
  add('在 Finder 中显示', () => void invokeNative('revealInFinder', { path: target.path }).catch(() => {}));
  add('复制路径', () => void copyTextWithFeedback(target.path, '已复制路径'));

  treeMenuEl.replaceChildren(...items);
  treeMenuEl.classList.remove('hidden');
  const w = treeMenuEl.offsetWidth || 200;
  const h = treeMenuEl.offsetHeight || 200;
  treeMenuEl.style.left = `${Math.max(8, Math.min(x, window.innerWidth - w - 8))}px`;
  treeMenuEl.style.top = `${Math.max(8, Math.min(y, window.innerHeight - h - 8))}px`;
  syncPopOpenClass();
}

/** Make `dir` (absolute, inside the active project) where ⌘N creates files; the root resets the setting. */
async function setNewFileDirTo(dir: string) {
  const proj = activeProject();
  if (!proj) return;
  projects = setProjectNewFileDir(projects, proj.id, dir);
  await saveProjectRegistry();
  await refreshFileTree(null, { keepCache: true }).catch(() => {});
  const rel = relativeToRoot(proj.rootPath, dir);
  showToast(rel ? `⌘N 新建的文件将放在「${rel}」` : '⌘N 新建的文件将放在项目根目录');
}

function openTreeMenu(e: MouseEvent, target: TreeMenuTarget) {
  e.preventDefault();
  e.stopPropagation();
  showTreeMenuAt(e.clientX, e.clientY, target);
}

function treeRootTarget(): TreeMenuTarget | null {
  const root = activeProject()?.rootPath ?? looseTreeRoot;
  return root ? { path: root, isDir: true, isRoot: true } : null;
}

async function beginTreeCreate(dir: string, entryKind: EntryKind) {
  const proj = activeProject();
  if (!proj) return;
  if (dir !== proj.rootPath) expandedDirs.add(dir);
  // Pre-fill a free default name: a timestamp for files, Finder-style for folders
  const existing = (await loadTreeChildren(dir)).map(e => e.name);
  const draft = entryKind === 'file'
    ? uniqueEntryName(timestampFileName(new Date()), existing, 'file')
    : uniqueEntryName('新建文件夹', existing, 'dir');
  pendingTreeEdit = { kind: 'create', dir, entryKind, draft, initial: draft };
  void refreshFileTree(null, { keepCache: true });
}

function beginTreeRename(path: string, isDir: boolean) {
  pendingTreeEdit = { kind: 'rename', path, isDir, draft: baseName(path) };
  void refreshFileTree(null, { keepCache: true });
}

async function commitTreeEdit(edit: TreeEdit, value: string) {
  const ok = edit.kind === 'create'
    ? await createTreeEntry(edit.dir, value, edit.entryKind)
    : await renameTreeEntry(edit.path, edit.isDir, value);
  if (ok) {
    pendingTreeEdit = null;
  } else {
    // Keep the editor open with what the user typed so the name can be fixed
    pendingTreeEdit = { ...edit, draft: value };
    await refreshFileTree(null, { keepCache: true });
  }
}

async function flushDirtyTabsUnder(path: string) {
  captureActiveTabSnapshot();
  for (const t of tabManager.getTabs()) {
    if (!t.filePath || !isPathInside(path, t.filePath)) continue;
    clearAutoSaveTimer(t.id);
    if (t.isDirty && (t.format !== 'json' || validateJsonContent(t.content).valid)) {
      await saveTabToDisk(t, true).catch(() => false);
    }
  }
}

async function createTreeEntry(dir: string, rawName: string, entryKind: EntryKind): Promise<boolean> {
  const proj = activeProject();
  if (!proj) return false;
  const plan = planCreate(proj.rootPath, dir, rawName, entryKind);
  if (!plan.ok) {
    showToast(plan.error);
    return false;
  }
  try {
    await invokeNative('createEntry', {
      root: proj.rootPath,
      path: plan.path,
      kind: entryKind,
      content: entryKind === 'file' ? initialContentForNewFile(plan.name) : ''
    });
  } catch (e) {
    showToast(errorText(e));
    return false;
  }
  pendingTreeEdit = null;
  if (entryKind === 'dir') expandedDirs.add(plan.path);
  await refreshFileTree().catch(() => {});
  if (entryKind === 'file') await openFileAtPath(plan.path);
  scheduleSessionPersist();
  showToast(`已新建 ${plan.name}`);
  return true;
}

async function renameTreeEntry(path: string, isDir: boolean, rawName: string): Promise<boolean> {
  const proj = activeProject();
  if (!proj) return false;
  const plan = planRename(proj.rootPath, path, rawName, isDir);
  if (!plan.ok) {
    showToast(plan.error);
    return false;
  }
  await flushDirtyTabsUnder(path);
  try {
    await invokeNative('renamePath', { root: proj.rootPath, from: path, to: plan.path });
  } catch (e) {
    showToast(errorText(e));
    return false;
  }

  const active = tabManager.getActiveTab();
  let activeAffected = false;
  for (const t of tabManager.getTabs()) {
    if (t.filePath && isPathInside(path, t.filePath)) {
      const np = remapPath(t.filePath, path, plan.path);
      // Naming an auto-created file means the user wants to keep it: never trash it as blank later
      const renamedSelf = t.filePath === path;
      tabManager.updateTab(t.id, {
        filePath: np,
        dirPath: parentDir(np),
        title: baseName(np),
        ...(renamedSelf ? { autoCreated: false } : {})
      });
      if (t.id === active.id) activeAffected = true;
    } else if (t.dirPath && isPathInside(path, t.dirPath)) {
      t.dirPath = remapPath(t.dirPath, path, plan.path);
    }
  }
  // Inactive projects' sessions may reference the renamed path too
  for (const [key, entry] of Object.entries(workspace.toJSON().sessions)) {
    if (key !== workspace.activeKey) workspace.setSession(key, remapSessionEntry(entry, path, plan.path));
  }
  expandedDirs = new Set([...expandedDirs].map(d => remapPath(d, path, plan.path)));
  if (treeSelectedDir) treeSelectedDir = remapPath(treeSelectedDir, path, plan.path);
  if (currentDirPath) currentDirPath = remapPath(currentDirPath, path, plan.path);
  historyCache.clear(); // history files were migrated natively under the new path keys
  const remappedProjects = projects.map(p => remapProjectNewFileDir(p, path, plan.path));
  if (remappedProjects.some((p, i) => p !== projects[i])) {
    projects = remappedProjects;
    await saveProjectRegistry();
  }

  pendingTreeEdit = null;
  if (activeAffected) mountActiveTabIntoEditors();
  else renderTabBar();
  await refreshFileTree().catch(() => {});
  scheduleSessionPersist();
  showToast(`已重命名为 ${plan.name}`);
  return true;
}

async function trashTreeEntry(path: string, isDir: boolean) {
  const proj = activeProject();
  if (!proj) return;
  const plan = planTrash(proj.rootPath, path);
  if (!plan.ok) return showToast(plan.error);

  captureActiveTabSnapshot();
  const affected = tabManager.getTabs().filter(t => t.filePath && isPathInside(path, t.filePath));
  const lines = [`将${isDir ? '文件夹' : ''}「${baseName(path)}」${isDir ? '及其中所有文件' : ''}移到废纸篓？`, '可以在废纸篓中恢复。'];
  if (affected.length) lines.push(`将关闭 ${affected.length} 个已打开的标签（未保存的改动会先存盘，随文件一起进入废纸篓）。`);
  if (!window.confirm(lines.join('\n'))) return;

  await flushDirtyTabsUnder(path);
  try {
    await invokeNative('trashPath', { root: proj.rootPath, path: plan.path });
  } catch (e) {
    return showToast(errorText(e));
  }
  if (treeSelectedDir && isPathInside(path, treeSelectedDir)) treeSelectedDir = null;
  for (const t of affected) {
    clearAutoSaveTimer(t.id);
    closeTabInManager(t.id);
  }
  expandedDirs = new Set([...expandedDirs].filter(d => !isPathInside(path, d)));
  const clearedProjects = projects.map(p => clearProjectNewFileDirUnder(p, path));
  const defaultDirCleared = clearedProjects.some((p, i) => p !== projects[i]);
  if (defaultDirCleared) {
    projects = clearedProjects;
    await saveProjectRegistry();
  }
  mountActiveTabIntoEditors();
  await refreshFileTree().catch(() => {});
  scheduleSessionPersist();
  showToast(`已将 ${baseName(path)} 移到废纸篓${defaultDirCleared ? '；⌘N 新建的文件改回项目根目录' : ''}`);
}

document.getElementById('files-list')!.addEventListener('contextmenu', (e) => {
  const target = treeRootTarget();
  if (target) openTreeMenu(e, target);
});
treeNewBtn.addEventListener('click', (e) => {
  e.stopPropagation();
  const proj = activeProject();
  if (!proj) return;
  // Create where the user is: the selected folder, else the open file's folder, else the root.
  // The toolbar menu only creates, so it never offers rename / trash for that folder.
  const dir = resolveCreateDir(proj.rootPath, treeSelectedDir, tabManager.getActiveTab().filePath ?? null);
  const rect = treeNewBtn.getBoundingClientRect();
  showTreeMenuAt(rect.left, rect.bottom + 4, { path: dir, isDir: true, isRoot: true, createOnly: true });
});

// ── Reveal the open file in the tree (⌘⇧J / "定位") ──
function findTreeFileRow(path: string): HTMLElement | null {
  return document.querySelector<HTMLElement>(`#files-list [data-file-path="${CSS.escape(path)}"]`);
}

async function revealActiveFileInTree() {
  const tab = tabManager.getActiveTab();
  const proj = activeProject();
  const filePath = tab.filePath ?? null;
  if (proj) {
    const plan = planReveal(proj.rootPath, filePath, projects);
    if (plan.kind === 'untitled') return showToast('文档尚未保存，无法在目录树中定位');
    if (plan.kind === 'outside') {
      return showToast(plan.owner
        ? `该文件不在项目「${proj.name}」中，它属于项目「${plan.owner.name}」（⌘⇧O 切换项目）`
        : `该文件不在项目「${proj.name}」中`);
    }
    if (plan.kind === 'hidden') return showToast(`该文件所在的「${plan.dirName}」目录在目录树中被隐藏`);
    plan.expand.forEach(d => expandedDirs.add(d));
  } else if (!filePath) {
    return showToast('文档尚未保存，无法在目录树中定位');
  }
  const path = filePath!;

  if (sidebarEl.classList.contains('collapsed')) document.getElementById('btn-sidebar')!.click();
  document.querySelector<HTMLButtonElement>('[data-side-tab="files"]')?.click();
  treeSelectedDir = null; // "+" now creates next to this file

  // Listings stay fresh without a re-read: opening a file and FS events already refresh the tree
  if (proj) await refreshFileTree(null, { keepCache: true });
  else await refreshFileTree(tab.dirPath || parentDir(path), { keepCache: true });
  const row = findTreeFileRow(path);
  if (!row) return showToast('目录树中未找到该文件');
  row.scrollIntoView({ block: 'center' });
  row.classList.remove('ml-reveal-flash');
  void row.offsetWidth; // restart the animation on repeated reveals
  row.classList.add('ml-reveal-flash');
  window.setTimeout(() => row.classList.remove('ml-reveal-flash'), 1300);
  scheduleSessionPersist(); // expanded folders are part of the session
}

document.getElementById('btn-tree-reveal')!.addEventListener('click', (e) => {
  e.stopPropagation();
  void revealActiveFileInTree();
});

// ── Selection Helpers Across Rich Markdown / HTML Preview / Source / Code Modes ──
function getActiveSelectionInfo(): {
  tab: TabSession;
  text: string;
  from: number;
  to: number;
} {
  const tab = tabManager.getActiveTab();
  if (tab.format === 'markdown' && !tab.isSourceMode) {
    const { from, to } = editor.state.selection;
    const text = from !== to ? editor.state.doc.textBetween(from, to, ' ').trim() : '';
    return { tab, text, from, to };
  }
  if (isCodeHighlightMode && (tab.format === 'json' || tab.format === 'code')) {
    const domSel = window.getSelection();
    const raw =
      domSel && !domSel.isCollapsed && codePreviewEl.contains(domSel.anchorNode)
        ? domSel.toString().trim()
        : '';
    if (!raw) return { tab, text: '', from: 0, to: 0 };
    const idx = codeEditor.value.indexOf(raw);
    const from = idx >= 0 ? idx : 0;
    return { tab, text: raw, from, to: from + raw.length };
  }
  if (tab.format === 'html' && !tab.isSourceMode) {
    const text = latestHtmlIframeSelection.trim();
    return { tab, text, from: 0, to: text.length };
  }
  const activeTa = tab.format === 'markdown' ? sourceEditor : codeEditor;
  const from = activeTa.selectionStart || 0;
  const to = activeTa.selectionEnd || 0;
  const text = from !== to ? activeTa.value.slice(from, to).trim() : '';
  return { tab, text, from, to };
}

function syncAnnotationsToHtmlPreview(tab: TabSession = tabManager.getActiveTab()) {
  if (tab.id !== tabManager.getActiveTab().id) return;
  if (tab.format !== 'html' || tab.isSourceMode) return;
  try {
    htmlFrameEl.contentWindow?.postMessage(
      {
        __mlHtmlRenderAnns: tab.annotations.map(a => ({
          id: a.id,
          style: a.style,
          quote: a.quote
        }))
      },
      '*'
    );
  } catch { /* sandbox frame may not be ready yet */ }
}

/**
 * Persist annotation changes without dirtying/rewriting the source file when sidecar storage is used.
 * Guarantees true zero-pollution (and preserves original encoding like GB2312) for HTML/TXT/JSON/Code files.
 */
function persistAnnotationsChange(tab: TabSession) {
  const useInlineAnn =
    supportsInlineAnnotationComment(tab.format) && config.annotationStorage === 'inline_comment';
  if (!useInlineAnn && tab.filePath) {
    void invokeNative('saveSidecarAnnotations', {
      path: tab.filePath,
      items: tab.annotations
    }).catch(() => {});
  } else {
    markTabDirty(tab, true);
  }
  syncAnnotationsToHtmlPreview(tab);
}

// ── Annotations: Apply, Render Sidebar (Zero-XSS), Hover Popover, Right-Click ──
function applyAnnotation(
  style: AnnotationStyle,
  customNote?: string,
  customTag?: string,
  explicitQuote?: { tabId: string; from: number; to: number; quote: string }
) {
  const tab = explicitQuote
    ? tabManager.getTabById(explicitQuote.tabId) || tabManager.getActiveTab()
    : tabManager.getActiveTab();

  let from: number;
  let to: number;
  let quote: string;

  if (explicitQuote) {
    from = explicitQuote.from;
    to = explicitQuote.to;
    quote = explicitQuote.quote;
  } else {
    const sel = getActiveSelectionInfo();
    from = sel.from;
    to = sel.to;
    quote = sel.text;
  }

  if (from === to || !quote) {
    showToast('请先选中一段文字或字段');
    return;
  }

  const isRichMd = tab.format === 'markdown' && !tab.isSourceMode && tab.id === tabManager.getActiveTab().id;

  if (style === 'bold') {
    if (isRichMd) {
      editor.chain().focus().toggleBold().run();
    } else {
      showToast('纯文本 / 源码模式不支持富文本加粗');
    }
    return;
  }

  const id = 'ann_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6);
  if (isRichMd) {
    editor.chain().focus().setTextSelection({ from, to }).setMark('annotation', { annId: id, annStyle: style }).run();
  }

  const item: AnnotationItem = {
    id,
    style,
    quote,
    note: customNote,
    tag: customTag,
    createdAt: new Date().toISOString().slice(0, 16).replace('T', ' ')
  };
  tab.annotations.push(item);
  tab.isWelcome = false;
  persistAnnotationsChange(tab);
  if (tab.id === tabManager.getActiveTab().id) {
    renderAnnotationsSidebar();
  }

  if (style === 'explain') {
    runAiExplainForAnnotation(tab.id, item);
  }
}

function annotationMatchesSelection(quote: string, selText: string): boolean {
  return Boolean(quote && (quote === selText || selText.includes(quote)));
}

function clearSelectionAnnotation() {
  const tab = tabManager.getActiveTab();
  if (tab.format === 'markdown' && !tab.isSourceMode) {
    const removedIds = clearAnnotationsInSelection(editor);
    if (removedIds.length > 0) {
      const idSet = new Set(removedIds);
      tab.annotations = tab.annotations.filter(a => !idSet.has(a.id));
    } else {
      const sel = getActiveSelectionInfo();
      if (!sel.text) return;
      tab.annotations = tab.annotations.filter(a => a.quote !== sel.text);
    }
  } else {
    const sel = getActiveSelectionInfo();
    if (!sel.text) return;
    tab.annotations = tab.annotations.filter(a => !annotationMatchesSelection(a.quote, sel.text));
  }
  persistAnnotationsChange(tab);
  renderAnnotationsSidebar();
}

/**
 * Pure DOM construction for annotation sidebar cards:
 * 100% immune to stored XSS even if quote / note / tag contain raw `<script>` or `<img onerror=...>`!
 */
function renderAnnotationsSidebar() {
  const tab = tabManager.getActiveTab();
  const annotations = tab.annotations;
  document.getElementById('marks-count')!.textContent = String(annotations.length);
  const list = document.getElementById('marks-list')!;
  list.innerHTML = '';

  if (!annotations.length) {
    const empty = document.createElement('div');
    empty.className = 'ml-empty-hint';
    empty.textContent =
      tab.format === 'markdown'
        ? '划词选中正文即可标红、高亮、写评论或生成 AI 解释（也可右键）'
        : `划词选中 ${tab.format.toUpperCase()} 片段即可写评论或生成 AI 解释（也可右键；自动外部侧存，0 污染原文件）`;
    list.appendChild(empty);
    return;
  }

  annotations.forEach(item => {
    const card = document.createElement('div');
    card.className = 'ml-mark-card';
    card.dataset.annCardId = item.id;

    const metaRow = document.createElement('div');
    metaRow.className = 'ml-mark-meta';

    const leftLabel = document.createElement('span');
    const dot = document.createElement('span');
    dot.className = 'ml-mark-dot';
    dot.style.background = styleColorHex(item.style);
    leftLabel.appendChild(dot);
    leftLabel.appendChild(
      document.createTextNode(`${styleLabel(item.style)}${item.tag ? ` · #${item.tag}` : ''}`)
    );

    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.className = 'ml-mini-btn';
    delBtn.dataset.delAnn = item.id;
    delBtn.style.padding = '1px 5px';
    delBtn.style.fontSize = '10px';
    delBtn.textContent = '✕';

    metaRow.appendChild(leftLabel);
    metaRow.appendChild(delBtn);

    const quoteDiv = document.createElement('div');
    quoteDiv.className = 'ml-mark-quote';
    quoteDiv.textContent = item.quote;

    card.appendChild(metaRow);
    card.appendChild(quoteDiv);

    if (item.note) {
      const noteDiv = document.createElement('div');
      noteDiv.className = 'ml-mark-note';
      noteDiv.dataset.annNoteId = item.id;
      noteDiv.textContent = item.note;
      card.appendChild(noteDiv);
    }

    card.addEventListener('click', (e) => {
      if ((e.target as HTMLElement).closest('[data-del-ann]')) {
        tab.annotations = tab.annotations.filter(a => a.id !== item.id);
        if (tab.format === 'markdown' && !tab.isSourceMode) {
          removeAnnotationMarkById(editor, item.id);
        }
        persistAnnotationsChange(tab);
        renderAnnotationsSidebar();
        return;
      }

      if (tab.format === 'markdown' && !tab.isSourceMode) {
        const markEl = Array.from(editor.view.dom.querySelectorAll<HTMLElement>('mark.ml-ann')).find(
          el => el.dataset.annId === item.id
        );
        markEl?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      } else if (tab.format === 'html' && !tab.isSourceMode) {
        try {
          htmlFrameEl.contentWindow?.postMessage(
            { __mlHtmlScrollToAnn: { id: item.id, quote: item.quote, style: item.style } },
            '*'
          );
        } catch { /* ignore */ }
      } else {
        const ta = tab.format === 'markdown' ? sourceEditor : codeEditor;
        const idx = ta.value.indexOf(item.quote);
        if (idx >= 0) {
          if (isCodeHighlightMode) toggleCodeHighlightPreview();
          ta.focus();
          ta.setSelectionRange(idx, idx + item.quote.length);
        }
      }
    });

    list.appendChild(card);
  });
}

/**
 * Incrementally update single annotation note node during AI streaming to avoid full DOM rebuild flicker.
 */
function updateSingleAnnotationNoteInSidebar(tabId: string, item: AnnotationItem) {
  if (tabId !== tabManager.getActiveTab().id) return;
  const existingNoteEl = document.querySelector<HTMLElement>(
    `#marks-list [data-ann-note-id="${CSS.escape(item.id)}"]`
  );
  if (existingNoteEl) {
    existingNoteEl.textContent = item.note || '';
  } else {
    renderAnnotationsSidebar();
  }
}

// Hover popover on inline marks (Zero-XSS pure DOM rendering)
editorMount.addEventListener('mouseover', (e) => {
  const mark = (e.target as HTMLElement).closest('mark.ml-ann') as HTMLElement | null;
  if (!mark) return;
  const id = mark.dataset.annId;
  const tab = tabManager.getActiveTab();
  const item = tab.annotations.find(a => a.id === id);
  if (!item || (!item.note && !item.tag)) return;

  const rect = mark.getBoundingClientRect();
  annPopEl.innerHTML = '';

  const hd = document.createElement('div');
  hd.className = 'ml-ann-pop-hd';
  const styleSpan = document.createElement('span');
  styleSpan.textContent = styleLabel(item.style);
  const timeSpan = document.createElement('span');
  timeSpan.textContent = item.createdAt;
  hd.appendChild(styleSpan);
  hd.appendChild(timeSpan);
  annPopEl.appendChild(hd);

  if (item.tag) {
    const tagDiv = document.createElement('div');
    tagDiv.style.marginBottom = '4px';
    tagDiv.style.color = '#58a6ff';
    tagDiv.textContent = `#${item.tag}`;
    annPopEl.appendChild(tagDiv);
  }

  if (item.note) {
    const noteDiv = document.createElement('div');
    noteDiv.textContent = item.note;
    annPopEl.appendChild(noteDiv);
  }

  annPopEl.style.left = `${Math.min(rect.left, window.innerWidth - 340)}px`;
  annPopEl.style.top = `${Math.min(rect.bottom + 8, window.innerHeight - 140)}px`;
  annPopEl.classList.remove('hidden');
});

editorMount.addEventListener('mouseout', (e) => {
  if ((e.target as HTMLElement).closest('mark.ml-ann')) annPopEl.classList.add('hidden');
});

// ── Rich Block Markdown Insertion Helper (renders tables, headings, lists properly!) ──
function applyAiMarkdownOutputToRichEditor(
  aiMarkdown: string,
  mode: 'insert_below' | 'replace',
  savedRange: { from: number; to: number } | null,
  tab: TabSession
) {
  const trimmed = aiMarkdown.trim();
  if (!trimmed) return;

  if (mode === 'replace' && !savedRange) {
    // Full-document replace: preserve existing frontmatter unless AI explicitly emitted one
    const parsedFm = extractFrontmatter(trimmed);
    if (parsedFm.frontmatter !== null) {
      tab.frontmatter = parsedFm.frontmatter;
      syncFrontmatterUI(tab);
    }
    editor.commands.setContent(protectPseudoXmlTags(parsedFm.body), true);
    restoreAnnotationsInEditor(editor, tab.annotations);
    return;
  }

  const mdStorage = getMarkdownStorage();
  const blockHtml = mdStorage?.parser
    ? mdStorage.parser.parse(protectPseudoXmlTags(trimmed), { inline: false })
    : `<p>${escapeHtml(trimmed)}</p>`;

  const wrapper = document.createElement('div');
  wrapper.innerHTML = blockHtml;
  const parsedDoc = PMDOMParser.fromSchema(editor.schema).parse(wrapper);

  const docSize = editor.state.doc.content.size;
  const tr = editor.state.tr;

  if (mode === 'insert_below') {
    let insertPos = docSize;
    if (savedRange) {
      const clampedTo = Math.max(0, Math.min(savedRange.to, docSize));
      const $to = editor.state.doc.resolve(clampedTo);
      // Insert cleanly after the top-level block (e.g. below the entire table or paragraph!)
      insertPos = $to.depth >= 1 ? $to.after(1) : docSize;
    }
    tr.insert(insertPos, parsedDoc.content);
    editor.view.dispatch(tr.scrollIntoView());
    return;
  }

  // mode === 'replace' with a selection range
  if (savedRange) {
    const from = Math.max(0, Math.min(savedRange.from, docSize));
    const to = Math.max(from, Math.min(savedRange.to, docSize));
    const $from = editor.state.doc.resolve(from);
    const $to = editor.state.doc.resolve(to);
    const hasComplexBlock = wrapper.querySelector('table, pre, ul, ol, blockquote, h1, h2, h3, h4, h5, h6') !== null;

    if (hasComplexBlock && ($from.depth > 1 || $to.depth > 1)) {
      // Selection was inside a table/list and replacement is a full block: replace enclosing top-level block
      const blockStart = $from.before(1);
      const blockEnd = $to.after(1);
      tr.replaceWith(blockStart, blockEnd, parsedDoc.content);
    } else {
      const slice = PMDOMParser.fromSchema(editor.schema).parseSlice(wrapper);
      tr.replaceRange(from, to, slice);
    }
    editor.view.dispatch(tr.scrollIntoView());
  }
}

// ── AI Actions: Presets, Explain (Tab-Isolated), Auto-Revise, Copilot ──
function runPresetAction(preset: AiPreset) {
  const tab = tabManager.getActiveTab();
  lastAiTargetTabId = tab.id;
  lastAiPresetMode = preset.outputMode;

  let selectedText = '';
  if (tab.format === 'markdown' && !tab.isSourceMode) {
    const { from, to } = editor.state.selection;
    selectedText = from !== to ? editor.state.doc.textBetween(from, to, '\n').trim() : '';
    lastRichSelectionRange = from !== to ? { from, to } : null;
    lastCodeSelectionRange = null;
  } else if (isCodeHighlightMode && (tab.format === 'json' || tab.format === 'code')) {
    selectedText = getRawSelectedText().trim();
    const idx = selectedText ? codeEditor.value.indexOf(selectedText) : -1;
    lastCodeSelectionRange = idx >= 0 ? { start: idx, end: idx + selectedText.length } : null;
    lastRichSelectionRange = null;
  } else {
    const ta = tab.format === 'markdown' ? sourceEditor : codeEditor;
    const start = ta.selectionStart || 0;
    const end = ta.selectionEnd || 0;
    selectedText = start !== end ? ta.value.slice(start, end).trim() : '';
    lastCodeSelectionRange = start !== end ? { start, end } : null;
    lastRichSelectionRange = null;
  }

  const input = preset.scope === 'document' || !selectedText ? getActiveCleanDocumentText() : selectedText;
  const provider = resolveProvider(config, preset.modelId);
  if (!provider) {
    showToast('请先在设置中配置模型');
    return;
  }

  openDiffCard(`✦ ${preset.name}`, provider.name, preset.outputMode);
  activeStreamId = streamChat(
    provider,
    [
      { role: 'system', content: preset.systemPrompt },
      { role: 'user', content: input }
    ],
    {
      onChunk: (d) => {
        lastAiOutput += d;
        diffBodyEl.textContent = lastAiOutput;
      },
      onDone: () => {
        activeStreamId = null;
        diffTitleEl.textContent = `✓ ${preset.name}（已完成）`;
      },
      onError: (err) => {
        activeStreamId = null;
        diffBodyEl.textContent = `调用失败：${err}`;
      }
    }
  );
}

function runAiExplainForAnnotation(targetTabId: string, item: AnnotationItem) {
  const provider = resolveProvider(config);
  if (!provider) return;
  item.note = 'AI 正在生成解释...';
  updateSingleAnnotationNoteInSidebar(targetTabId, item);

  let acc = '';
  streamChat(
    provider,
    [
      { role: 'system', content: '用简洁通俗的中文（≤120字）解释用户选中的术语、代码字段或句子。' },
      { role: 'user', content: item.quote }
    ],
    {
      onChunk: (d) => {
        acc += d;
        item.note = acc;
        updateSingleAnnotationNoteInSidebar(targetTabId, item);
      },
      onDone: () => {
        const ownerTab = tabManager.getTabById(targetTabId);
        if (ownerTab) {
          persistAnnotationsChange(ownerTab);
        }
        showToast('AI 解释已写入批注');
      },
      onError: (err) => {
        item.note = `生成失败：${err}`;
        updateSingleAnnotationNoteInSidebar(targetTabId, item);
      }
    }
  );
}

function runAiReviseFromAnnotations() {
  const tab = tabManager.getActiveTab();
  if (!tab.annotations.length) {
    showToast('当前标签页还没有批注标记');
    return;
  }
  const provider = resolveProvider(config);
  if (!provider) return;

  lastAiTargetTabId = tab.id;
  lastRichSelectionRange = null;
  lastCodeSelectionRange = null;
  const prompt = buildRevisePrompt(tab.title || '当前文档', tab.annotations);

  openDiffCard('✦ AI 按全部批注自动改稿', provider.name, 'replace');
  activeStreamId = streamChat(
    provider,
    [
      {
        role: 'system',
        content: `你是专业文档与代码编辑。严格按照用户的逐条批注意见修订内容，直接输出修订后的完整 ${tab.format.toUpperCase()} 原文。`
      },
      { role: 'user', content: `${prompt}\n\n---\n原文如下：\n${getActiveCleanDocumentText()}` }
    ],
    {
      onChunk: (d) => {
        lastAiOutput += d;
        diffBodyEl.textContent = lastAiOutput;
      },
      onDone: () => {
        activeStreamId = null;
        diffTitleEl.textContent = '✓ 按批注改稿已完成';
      },
      onError: (err) => {
        activeStreamId = null;
        diffBodyEl.textContent = `调用失败：${err}`;
      }
    }
  );
}

function openDiffCard(
  title: string,
  modelName: string,
  preferredMode: 'insert_below' | 'replace' | 'preview' = 'insert_below'
) {
  if (activeStreamId) cancelStream(activeStreamId);
  lastAiOutput = '';
  lastAiPresetMode = preferredMode;
  diffTitleEl.textContent = title;
  diffBadgeEl.textContent = modelName;
  diffBodyEl.textContent = '正在思考...';

  // Highlight recommended button based on preset.outputMode!
  diffReplaceBtn.className = preferredMode === 'replace' ? 'ml-btn-primary' : 'ml-btn-secondary';
  diffInsertBtn.className = preferredMode === 'insert_below' ? 'ml-btn-primary' : 'ml-btn-secondary';
  diffCardEl.classList.remove('hidden');
}

function commitDiffOutput(mode: 'insert_below' | 'replace') {
  if (!lastAiOutput.trim()) return;
  if (lastAiTargetTabId && lastAiTargetTabId !== tabManager.getActiveTab().id) {
    switchToTab(lastAiTargetTabId);
  }
  const tab = tabManager.getActiveTab();
  // Auto-backup snapshot right before AI modifies document content!
  void recordVersionSnapshotForTab(tab, 'before_ai', {
    explicitContent: getActiveCleanDocumentText()
  });

  if (tab.format === 'markdown' && !tab.isSourceMode) {
    applyAiMarkdownOutputToRichEditor(lastAiOutput, mode, lastRichSelectionRange, tab);
    tab.content = getRichEditorBodyMarkdown();
    markTabDirty(tab, true);
  } else {
    const ta = tab.format === 'markdown' ? sourceEditor : codeEditor;
    const val = ta.value;
    if (mode === 'insert_below') {
      const pos = lastCodeSelectionRange ? lastCodeSelectionRange.end : val.length;
      const prefix = val.slice(0, pos);
      const suffix = val.slice(pos);
      const sep = prefix.endsWith('\n') || !prefix ? '\n' : '\n\n';
      ta.value = `${prefix}${sep}${lastAiOutput.trim()}\n${suffix}`;
    } else if (lastCodeSelectionRange) {
      ta.value =
        val.slice(0, lastCodeSelectionRange.start) +
        lastAiOutput.trim() +
        val.slice(lastCodeSelectionRange.end);
    } else {
      ta.value = lastAiOutput.trim() + '\n';
    }
    if (tab.format === 'markdown') {
      const parsed = extractFrontmatter(ta.value);
      tab.frontmatter = parsed.frontmatter;
      tab.content = parsed.body;
    } else {
      tab.content = ta.value;
      updateCodeGutterAndValidation(tab);
    }
    markTabDirty(tab, true);
    updateStatsAndOutline();
  }
  diffCardEl.classList.add('hidden');
}

// ── UI Wiring & Config Persistence (Zero-XSS) ──
function applyConfigToUI() {
  document.documentElement.dataset.theme = config.theme;
  const activeProv = resolveProvider(config);
  document.getElementById('sb-model')!.textContent = activeProv ? activeProv.name : '未配置模型';
  updateAnnotationStorageBadge(tabManager.getActiveTab());
  applyWordWrapUI();
  appEl.classList.toggle('hide-code-lines', config.codeBlockLineNumbers === false);
  if (config.selectionToolbar === false) hideSelectionToolbar();
  renderDocTimes(tabManager.getActiveTab());

  // Sync Copilot model selector safely
  const sel = document.getElementById('copilot-model-select') as HTMLSelectElement;
  sel.innerHTML = '';
  config.providers.forEach((p) => {
    const opt = document.createElement('option');
    opt.value = p.id;
    opt.selected = p.id === config.activeModelId;
    opt.textContent = p.name;
    sel.appendChild(opt);
  });

  // Sync Right-click AI Presets safely
  const ctxAi = document.getElementById('ctx-ai-presets')!;
  ctxAi.innerHTML = '';
  config.presets.forEach((pr) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'ml-ctx-item';
    btn.dataset.runPreset = pr.id;
    const span = document.createElement('span');
    span.textContent = pr.name;
    btn.appendChild(span);
    ctxAi.appendChild(btn);
  });
}

async function persistConfig(next: AppConfig) {
  config = next;
  applyConfigToUI();
  await invokeNative('saveConfig', { config });
}

// Preserve textarea text selection when right-clicking anywhere inside code/source area
let pendingTextareaRightClickSel: { ta: HTMLTextAreaElement; start: number; end: number } | null = null;
function preserveSelectionOnRightMouseDown(e: MouseEvent, ta: HTMLTextAreaElement) {
  if (e.button === 2 && ta.selectionStart !== ta.selectionEnd) {
    pendingTextareaRightClickSel = {
      ta,
      start: ta.selectionStart,
      end: ta.selectionEnd
    };
  }
}
sourceEditor.addEventListener('mousedown', (e) => preserveSelectionOnRightMouseDown(e, sourceEditor));
codeEditor.addEventListener('mousedown', (e) => preserveSelectionOnRightMouseDown(e, codeEditor));
codeWorkspaceEl.addEventListener('mousedown', (e) => preserveSelectionOnRightMouseDown(e, codeEditor));

// ── Live Unified Selection / Total Word & Line Counter & Copy Helpers ──
const sbWordsEl = document.getElementById('sb-words')!;
const sbLinesEl = document.getElementById('sb-lines')!;
const ctxCopySelBtn = document.getElementById('ctx-copy-selection')!;
const ctxCopySelLabel = document.getElementById('ctx-copy-selection-label')!;
const ctxCopyMdBtn = document.getElementById('ctx-copy-markdown')!;
const ctxCopyAllBtn = document.getElementById('ctx-copy-all')!;

window.addEventListener('message', (e) => {
  const activeTab = tabManager.getActiveTab();
  if (activeTab.format !== 'html' || activeTab.isSourceMode) return;
  if (e.source !== htmlFrameEl.contentWindow || !e.data || typeof e.data !== 'object') return;
  const d = e.data as Record<string, unknown>;
  if (typeof d.__mlHtmlSel === 'string') {
    latestHtmlIframeSelection = d.__mlHtmlSel;
    if (!hasSelectableText(d.__mlHtmlSel)) hideSelectionToolbar();
    updateSelectionStatsUI();
  } else if (d.__mlHtmlReady === true) {
    syncAnnotationsToHtmlPreview(activeTab);
  } else if (d.__mlHtmlDismissMenu === true) {
    ctxMenuEl.classList.add('hidden');
    hideSelectionToolbar();
    closeTabMenu();
    treeMenuEl.classList.add('hidden');
    exportPopEl.classList.add('hidden');
    newTabPopEl.classList.add('hidden');
    projectPopEl.classList.add('hidden');
    composerEl.classList.add('hidden');
    composerState = null;
    syncPopOpenClass();
  } else if (d.__mlHtmlSelEnd && typeof d.__mlHtmlSelEnd === 'object') {
    const end = d.__mlHtmlSelEnd as { text?: unknown; rect?: unknown };
    if (typeof end.text === 'string' && end.text.trim()) {
      latestHtmlIframeSelection = end.text;
      const fr = htmlFrameEl.getBoundingClientRect();
      const frameRect = { left: fr.left, top: fr.top, right: fr.right, bottom: fr.bottom };
      // iframe 内容不可信：矩形分量逐一校验；滚出 iframe 可视区时不弹，结构非法则退回 iframe 中心
      const mapped = offsetFrameSelectionRect(end.rect, frameRect);
      if (mapped) {
        scheduleSelectionToolbar(undefined, mapped);
      } else {
        const raw = end.rect as Record<string, unknown> | null;
        const allFinite =
          Boolean(raw && typeof raw === 'object') &&
          ['left', 'right', 'top', 'bottom'].every(
            (k) => typeof raw![k] === 'number' && Number.isFinite(raw![k] as number)
          );
        if (!allFinite) {
          scheduleSelectionToolbar(undefined, {
            left: fr.left + fr.width / 2,
            right: fr.left + fr.width / 2,
            top: fr.top + fr.height / 2,
            bottom: fr.top + fr.height / 2 + 22
          });
        } else {
          hideSelectionToolbar();
        }
      }
    }
  } else if (d.__mlHtmlScroll && typeof d.__mlHtmlScroll === 'object') {
    if (!selectionToolbar.isVisible() && !selectionToolbarTimer) return;
    const payload = d.__mlHtmlScroll as { text?: unknown; rect?: unknown };
    if (typeof payload.text === 'string') latestHtmlIframeSelection = payload.text;
    if (typeof payload.text !== 'string' || !hasSelectableText(payload.text)) {
      hideSelectionToolbar();
      return;
    }
    const fr = htmlFrameEl.getBoundingClientRect();
    const mapped = offsetFrameSelectionRect(payload.rect, {
      left: fr.left,
      top: fr.top,
      right: fr.right,
      bottom: fr.bottom
    });
    if (mapped && config.selectionToolbar !== false) {
      if (selectionToolbarTimer) {
        window.clearTimeout(selectionToolbarTimer);
        selectionToolbarTimer = 0;
      }
      selectionToolbar.show(mapped);
    } else {
      hideSelectionToolbar();
    }
  } else if (d.__mlHtmlCtx && typeof d.__mlHtmlCtx === 'object') {
    const ctx = d.__mlHtmlCtx as { text?: unknown; clientX?: unknown; clientY?: unknown };
    if (typeof ctx.text === 'string') {
      latestHtmlIframeSelection = ctx.text;
    }
    const rect = htmlFrameEl.getBoundingClientRect();
    const rawX = typeof ctx.clientX === 'number' && Number.isFinite(ctx.clientX) ? ctx.clientX : 0;
    const rawY = typeof ctx.clientY === 'number' && Number.isFinite(ctx.clientY) ? ctx.clientY : 0;
    const clampedX = Math.max(0, Math.min(rect.width, rawX));
    const clampedY = Math.max(0, Math.min(rect.height, rawY));
    showEditorContextMenuAt(rect.left + clampedX, rect.top + clampedY);
  } else if (typeof d.__mlHtmlNav === 'string') {
    if (activeTab.filePath) {
      const target = resolveRelativeHtmlLink(activeTab.filePath, d.__mlHtmlNav);
      if (target) void openFileAtPath(target);
    }
  }
});

function getRawSelectedText(): string {
  const tab = tabManager.getActiveTab();
  if (tab.format === 'markdown' && !tab.isSourceMode) {
    const { from, to } = editor.state.selection;
    if (from !== to) {
      return serializeSliceToPlainText(editor.state.selection.content());
    }
    const domSel = window.getSelection();
    if (domSel && !domSel.isCollapsed && scrollerEl.contains(domSel.anchorNode)) {
      return domSel.toString();
    }
    return '';
  }
  if (isCodeHighlightMode && (tab.format === 'json' || tab.format === 'code')) {
    const domSel = window.getSelection();
    if (domSel && !domSel.isCollapsed && codePreviewEl.contains(domSel.anchorNode)) {
      return domSel.toString();
    }
    return '';
  }
  if (tab.format === 'html' && !tab.isSourceMode) {
    return latestHtmlIframeSelection;
  }
  const activeTa = tab.format === 'markdown' ? sourceEditor : codeEditor;
  const start = activeTa.selectionStart || 0;
  const end = activeTa.selectionEnd || 0;
  return start !== end ? activeTa.value.slice(start, end) : '';
}

function getSelectedCleanMarkdown(): string {
  const tab = tabManager.getActiveTab();
  if (tab.format !== 'markdown' || tab.isSourceMode) return getRawSelectedText();
  const { from, to } = editor.state.selection;
  if (from === to) return '';
  const slice = editor.state.selection.content();
  const mdSerializer = getMarkdownStorage()?.serializer;
  return serializeSliceToCleanMarkdown(
    slice,
    mdSerializer ? (frag) => mdSerializer.serialize(frag) : undefined
  );
}

let lastStatsSelKey = '';

function renderUnifiedWordAndLineStatus() {
  const rawSel = getRawSelectedText();
  const tab = tabManager.getActiveTab();
  const isRichMd = tab.format === 'markdown' && !tab.isSourceMode;
  const nextKey = `${isRichMd ? 1 : 0}:${latestDocTotalWords}:${latestDocTotalLines}:${rawSel}`;
  if (nextKey === lastStatsSelKey) return;
  lastStatsSelKey = nextKey;

  if (!rawSel) {
    sbWordsEl.textContent = `${latestDocTotalWords} 字`;
    sbWordsEl.removeAttribute('title');
    sbLinesEl.textContent = `${latestDocTotalLines} 行`;
    ctxCopySelBtn.classList.add('hidden');
    ctxCopyMdBtn.classList.add('hidden');
    return;
  }

  const st = computeTextStats(rawSel);
  // Safe pure DOM build: "已选 X / Y 字" right in the bottom-left total word counter slot!
  sbWordsEl.innerHTML = '';
  const strongW = document.createElement('span');
  strongW.className = 'ml-sel-num';
  strongW.textContent = `已选 ${st.nonSpaceChars}`;
  sbWordsEl.appendChild(strongW);
  sbWordsEl.appendChild(document.createTextNode(` / ${latestDocTotalWords} 字`));
  sbWordsEl.title = `选中有效字数：${st.nonSpaceChars} · 含空格字符：${st.totalChars} · 跨越行数：${st.lines}`;

  if (st.lines > 1) {
    sbLinesEl.innerHTML = '';
    const strongL = document.createElement('span');
    strongL.className = 'ml-sel-num';
    strongL.textContent = `已选 ${st.lines}`;
    sbLinesEl.appendChild(strongL);
    sbLinesEl.appendChild(document.createTextNode(` / ${latestDocTotalLines} 行`));
  } else {
    sbLinesEl.textContent = `${latestDocTotalLines} 行`;
  }

  ctxCopySelLabel.textContent = `📋 复制选中（${st.nonSpaceChars} 字）`;
  ctxCopySelBtn.classList.remove('hidden');
  ctxCopyMdBtn.classList.toggle('hidden', !isRichMd);
}

function updateSelectionStatsUI() {
  renderUnifiedWordAndLineStatus();
}

document.addEventListener('selectionchange', () => {
  updateSelectionStatsUI();
});
['select', 'keyup', 'mouseup', 'input'].forEach((evtName) => {
  sourceEditor.addEventListener(evtName, updateSelectionStatsUI);
  codeEditor.addEventListener(evtName, updateSelectionStatsUI);
});

async function copyTextWithFeedback(text: string, toastMsg: string, btnToFlash?: HTMLElement, originalLabel?: string) {
  await navigator.clipboard.writeText(text);
  showToast(toastMsg);
  if (btnToFlash && originalLabel) {
    btnToFlash.textContent = '✓ 已复制';
    window.setTimeout(() => {
      btnToFlash.textContent = originalLabel;
    }, 1400);
  }
}

ctxCopySelBtn.addEventListener('click', () => {
  ctxMenuEl.classList.add('hidden');
  const rawSel = getRawSelectedText();
  if (!rawSel) return;
  const st = computeTextStats(rawSel);
  void copyTextWithFeedback(rawSel, `已复制选中内容（${st.nonSpaceChars} 字）`);
});

ctxCopyMdBtn.addEventListener('click', () => {
  ctxMenuEl.classList.add('hidden');
  const mdSel = getSelectedCleanMarkdown();
  if (!mdSel) return;
  const st = computeTextStats(mdSel);
  void copyTextWithFeedback(mdSel, `已复制为 Markdown（${st.nonSpaceChars} 字）`);
});

ctxCopyAllBtn.addEventListener('click', () => {
  ctxMenuEl.classList.add('hidden');
  const full = getActiveCleanDocumentText();
  const st = computeTextStats(full);
  void copyTextWithFeedback(full, `已复制全文（${st.nonSpaceChars} 字 · ${st.lines} 行）`);
});

// Context menu on right-click across Markdown WYSIWYG, HTML Preview, Markdown Source, and TXT/JSON/Code Editor
function showEditorContextMenuAt(clientX: number, clientY: number) {
  closeTabMenu();
  treeMenuEl.classList.add('hidden');
  if (pendingTextareaRightClickSel) {
    const { ta, start, end } = pendingTextareaRightClickSel;
    pendingTextareaRightClickSel = null;
    ta.focus();
    ta.setSelectionRange(start, end);
  }
  updateSelectionStatsUI();
  const tab = tabManager.getActiveTab();
  const supportsVisualHighlight = (tab.format === 'markdown' || tab.format === 'html') && !tab.isSourceMode;
  ctxRichSwatchGroupEl.classList.toggle('hidden', !supportsVisualHighlight);

  ctxMenuEl.classList.remove('hidden');
  const menuW = ctxMenuEl.offsetWidth || 235;
  const menuH = ctxMenuEl.offsetHeight || 360;
  const x = Math.min(clientX, window.innerWidth - menuW - 8);
  const y = Math.min(clientY, window.innerHeight - menuH - 8);
  ctxMenuEl.style.left = `${Math.max(8, x)}px`;
  ctxMenuEl.style.top = `${Math.max(8, y)}px`;
  syncPopOpenClass();
}

function showEditorContextMenu(e: MouseEvent) {
  e.preventDefault();
  showEditorContextMenuAt(e.clientX, e.clientY);
}

editorMount.addEventListener('contextmenu', showEditorContextMenu);
sourceEditor.addEventListener('contextmenu', showEditorContextMenu);
codeWorkspaceEl.addEventListener('contextmenu', showEditorContextMenu);

// ── Selection Toolbar: 划词自动浮现快捷工具条（右键菜单的免右键入口，动作全部复用原函数） ──
// 松开鼠标后稍等再弹：等双击 / 三击连选与 ProseMirror 选区同步落定，避免闪一下又变位
const SELECTION_TOOLBAR_SHOW_DELAY_MS = 90;
// 与 .ml-sel-bar 的高度 + 间距一致，用于把接力打开的评论框 / 完整菜单放到工具条下方
const SELECTION_TOOLBAR_DROP_OFFSET = 34;
const selectionToolbarEl = document.getElementById('ml-sel-bar')!;
let selectionToolbarTimer = 0;
let isSelectingInEditor = false;
let suppressNextCtxOutsideClick = false;
const selectionToolbar = createSelectionToolbar(selectionToolbarEl, {
  supportsVisualHighlight: () => {
    const tab = tabManager.getActiveTab();
    return (tab.format === 'markdown' || tab.format === 'html') && !tab.isSourceMode;
  },
  hasSelectionAnnotation: () => {
    const tab = tabManager.getActiveTab();
    if (isViewOnlyFormat(tab.format)) return false;
    const sel = getActiveSelectionInfo();
    if (tab.format === 'markdown' && !tab.isSourceMode) {
      return (
        hasAnnotationInSelection(editor) ||
        (Boolean(sel.text) && tab.annotations.some(a => a.quote === sel.text))
      );
    }
    return Boolean(sel.text) && tab.annotations.some(a => annotationMatchesSelection(a.quote, sel.text));
  },
  onAction: (action, origin, anchor) => {
    if (action === 'clear') {
      clearSelectionAnnotation();
    } else if (action === 'more') {
      // mousedown 即刻弹出菜单，吸收紧随其后松手派发的那一次 click，避免刚打开就被关闭
      suppressNextCtxOutsideClick = true;
      const pt = anchor ?? { x: origin.x, y: origin.y + SELECTION_TOOLBAR_DROP_OFFSET };
      showEditorContextMenuAt(pt.x, pt.y);
    } else if (action === 'comment' || action === 'tag') {
      openAnnotationComposer(action, { x: origin.x, y: origin.y + SELECTION_TOOLBAR_DROP_OFFSET });
    } else {
      applyAnnotation(action);
    }
  },
  onContextMenu: (point) => showEditorContextMenuAt(point.x, point.y)
});

function hideSelectionToolbar() {
  if (selectionToolbarTimer) {
    window.clearTimeout(selectionToolbarTimer);
    selectionToolbarTimer = 0;
  }
  selectionToolbar.hide();
}

function isSelectableEditorTarget(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  if (!el) return false;
  if (el.closest?.('#ml-sel-bar') || el.closest?.('#ml-frontmatter-host') || el.closest?.('.ml-code-gutter')) {
    return false;
  }
  const tab = tabManager.getActiveTab();
  if (isViewOnlyFormat(tab.format)) return false;
  return (
    editorMount.contains(el) ||
    sourceEditor.contains(el) ||
    codeEditor.contains(el) ||
    codePreviewEl.contains(el) ||
    el === scrollerEl
  );
}

/**
 * 选区活动端（head）所在行的矩形（视口坐标）；没有可用选区或已滚出可视区时返回 null。
 * - 富文本：使用 selection.head（跟随正向/反向划选松手端）并校验 scrollerEl 可视边界；
 * - 代码高亮预览 / DOM 兜底：仅限定在 editorMount 或 codePreviewEl 内并按方向取首/末行；
 * - 源码 / 代码文本框：通过离屏镜像精确测量，无布局或超长文本时退回夹紧后的鼠标点。
 */
function resolveSelectionRect(mouse?: SelectionPoint): SelectionRect | null {
  const tab = tabManager.getActiveTab();
  if (isViewOnlyFormat(tab.format) || !hasSelectableText(getRawSelectedText())) return null;
  // HTML 预览的选区在沙箱 iframe 里，宿主拿不到坐标，只能由 iframe 主动上报
  if (tab.format === 'html' && !tab.isSourceMode) return null;

  const bounds = scrollerEl.getBoundingClientRect();
  const hasViewportBounds = bounds.width > 0 && bounds.height > 0;

  if (tab.format === 'markdown' && !tab.isSourceMode) {
    const { anchor, head, empty } = editor.state.selection;
    if (empty) return null;
    try {
      const end = editor.view.coordsAtPos(head);
      if (end.bottom > end.top || end.right > end.left) {
        const backward = head < anchor;
        const rect: SelectionRect = {
          left: end.left,
          right: end.right,
          top: end.top,
          bottom: end.bottom,
          anchorX: backward ? end.left : end.right
        };
        if (hasViewportBounds && !isRectVisibleInViewport(rect, bounds)) return null;
        return rect;
      }
    } catch { /* 坐标不可用时退到 DOM 选区 */ }
  }

  const domSel = window.getSelection();
  if (
    domSel &&
    !domSel.isCollapsed &&
    domSel.anchorNode &&
    domSel.rangeCount > 0 &&
    (editorMount.contains(domSel.anchorNode) || codePreviewEl.contains(domSel.anchorNode))
  ) {
    const edge = pickBoundaryLineRect(domSel.getRangeAt(0).getClientRects(), isDomSelectionBackward(domSel));
    if (edge) {
      if (hasViewportBounds && !isRectVisibleInViewport(edge, bounds)) return null;
      return edge;
    }
  }

  if (
    (tab.format === 'markdown' && tab.isSourceMode) ||
    ((tab.format === 'json' || tab.format === 'text' || tab.format === 'code' || tab.format === 'html') &&
      !isCodeHighlightMode)
  ) {
    const activeTa = tab.format === 'markdown' ? sourceEditor : codeEditor;
    const measured = measureTextareaSelectionRect(activeTa);
    if (measured) {
      if (hasViewportBounds && !isRectVisibleInViewport(measured, bounds)) return null;
      return measured;
    }
  }

  if (!mouse) return null;
  const cx = hasViewportBounds ? Math.min(Math.max(mouse.x, bounds.left + 8), bounds.right - 8) : mouse.x;
  const cy = hasViewportBounds ? Math.min(Math.max(mouse.y, bounds.top + 8), bounds.bottom - 8) : mouse.y;
  return { left: cx, right: cx, top: cy - 20, bottom: cy + 2, anchorX: cx };
}

function scheduleSelectionToolbar(mouse?: SelectionPoint, presetRect?: SelectionRect) {
  if (selectionToolbarTimer) window.clearTimeout(selectionToolbarTimer);
  selectionToolbarTimer = window.setTimeout(() => {
    selectionToolbarTimer = 0;
    if (config.selectionToolbar === false) return;
    const rect = presetRect || resolveSelectionRect(mouse);
    if (rect) {
      selectionToolbar.show(rect);
    } else {
      selectionToolbar.hide();
    }
  }, SELECTION_TOOLBAR_SHOW_DELAY_MS);
}

// 重新按下鼠标（点击别处 / 开始新的选择）时立即收起，并记录本次划选是否从编辑面起手
document.addEventListener('mousedown', (e) => {
  suppressNextCtxOutsideClick = false;
  if ((e.target as HTMLElement | null)?.closest?.('#ml-sel-bar')) return;
  if (selectionToolbarTimer || selectionToolbar.isVisible()) hideSelectionToolbar();
  isSelectingInEditor = e.button === 0 && isSelectableEditorTarget(e.target);
}, true);

// 全局收口 mouseup：鼠标拖到正文左右留白、行号栏或侧边栏外松手也能正常弹出工具条
window.addEventListener('mouseup', (e) => {
  if (e.button !== 0 || !isSelectingInEditor) return;
  isSelectingInEditor = false;
  scheduleSelectionToolbar({ x: e.clientX, y: e.clientY });
});
window.addEventListener('blur', () => {
  isSelectingInEditor = false;
});
document.addEventListener('dragend', () => {
  isSelectingInEditor = false;
});

// 选区变化（折叠 / 删改 / 键盘扩选）时即时收起或重新定位（无 300ms 盲窗）
document.addEventListener('selectionchange', () => {
  const tab = tabManager.getActiveTab();
  if (tab.format === 'html' && !tab.isSourceMode) return;
  if (!selectionToolbar.isVisible() && !selectionToolbarTimer) return;
  if (!hasSelectableText(getRawSelectedText())) {
    hideSelectionToolbar();
    return;
  }
  if (selectionToolbar.isVisible()) scheduleSelectionToolbar();
});

// macOS WKWebView 下 <textarea> 键盘删改与方向键可能不派发 document selectionchange，单独兜底
[sourceEditor, codeEditor].forEach((ta) => {
  ta.addEventListener('input', () => {
    if (selectionToolbarTimer || selectionToolbar.isVisible()) hideSelectionToolbar();
  });
  ta.addEventListener('keyup', () => {
    if (!selectionToolbarTimer && !selectionToolbar.isVisible()) return;
    if (!hasSelectableText(getRawSelectedText())) {
      hideSelectionToolbar();
    } else if (selectionToolbar.isVisible()) {
      scheduleSelectionToolbar();
    }
  });
});

scrollerEl.addEventListener('scroll', () => {
  if (selectionToolbar.isVisible()) scheduleSelectionToolbar();
}, { passive: true });
codeEditor.addEventListener('scroll', () => {
  if (selectionToolbar.isVisible()) scheduleSelectionToolbar();
}, { passive: true });
window.addEventListener('resize', hideSelectionToolbar);
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && (selectionToolbarTimer || selectionToolbar.isVisible())) hideSelectionToolbar();
}, true);

document.addEventListener('contextmenu', (e) => {
  const t = e.target as HTMLElement;
  if (!t.closest('.ml-tab-item') && !t.closest('#ml-tab-menu')) {
    closeTabMenu();
  }
});

document.addEventListener('click', (e) => {
  const t = e.target as HTMLElement;
  if (suppressNextCtxOutsideClick) {
    suppressNextCtxOutsideClick = false;
    if (!t.closest('#ml-ctx-menu')) return;
  }
  if (!t.closest('#ml-ctx-menu')) ctxMenuEl.classList.add('hidden');
  if (!t.closest('#ml-export-pop') && !t.closest('#btn-export')) exportPopEl.classList.add('hidden');
  if (!t.closest('#ml-new-tab-pop') && !t.closest('#btn-tab-add-menu')) newTabPopEl.classList.add('hidden');
  if (!t.closest('#ml-project-pop') && !t.closest('#btn-project-switch')) projectPopEl.classList.add('hidden');
  if (!t.closest('#ml-tree-menu') && !t.closest('#btn-tree-new')) treeMenuEl.classList.add('hidden');
  if (!t.closest('#ml-tab-menu')) closeTabMenu();
  if (!t.closest('#ml-ann-composer') && !t.closest('#ml-ctx-menu')) {
    composerEl.classList.add('hidden');
    composerState = null;
  }
  syncPopOpenClass();
});

function syncPopOpenClass() {
  const histEl = document.getElementById('ml-history-modal');
  const anyOpen =
    !newTabPopEl.classList.contains('hidden') ||
    !projectPopEl.classList.contains('hidden') ||
    !treeMenuEl.classList.contains('hidden') ||
    !tabMenuEl.classList.contains('hidden') ||
    !exportPopEl.classList.contains('hidden') ||
    !ctxMenuEl.classList.contains('hidden') ||
    !settingsModalEl.classList.contains('hidden') ||
    !updateModalEl.classList.contains('hidden') ||
    Boolean(histEl && !histEl.classList.contains('hidden'));
  if (anyOpen) {
    // 完整菜单 / 评论框 / 弹窗接管了选区操作，划词工具条不再叠加显示
    hideSelectionToolbar();
  }
  // 仅当真正挂载了 HTML / CHM 沙箱 iframe 时才切换根容器 .pop-open 并刷布局，
  // 避免在普通 Markdown / 代码编辑模式下触发全树样式重算与强制同步 reflow。
  const hasIframeSurface =
    !htmlWorkspaceEl.classList.contains('hidden') || !chmWorkspaceEl.classList.contains('hidden');
  if (!hasIframeSurface) {
    if (appEl.classList.contains('pop-open')) appEl.classList.remove('pop-open');
    return;
  }
  const changed = appEl.classList.contains('pop-open') !== anyOpen;
  appEl.classList.toggle('pop-open', anyOpen);
  if (anyOpen && changed) {
    // Force synchronous layout flush so sandboxed OOPIF hit-test surface detaches immediately
    void htmlWorkspaceEl.offsetHeight;
  }
}

function openAnnotationComposer(mode: 'comment' | 'tag', anchorPos?: { x: number; y: number }) {
  const sel = getActiveSelectionInfo();
  if (sel.from === sel.to || !sel.text) {
    showToast('请先选中一段文字或代码字段');
    return;
  }

  composerState = {
    mode,
    tabId: sel.tab.id,
    format: sel.tab.format,
    from: sel.from,
    to: sel.to,
    quote: sel.text
  };

  document.getElementById('ml-comp-title')!.textContent = mode === 'comment' ? '💬 添加评论' : '🏷️ 添加标签';
  document.getElementById('ml-comp-hint')!.textContent = mode === 'comment' ? '⌘↵ 保存 · Esc 取消' : 'Enter 保存 · Esc 取消';
  document.getElementById('ml-comp-quote')!.textContent = `「${sel.text.slice(0, 60)}${sel.text.length > 60 ? '…' : ''}」`;
  document.getElementById('ml-comp-quick-tags')!.classList.toggle('hidden', mode !== 'tag');
  composerInputEl.rows = mode === 'comment' ? 3 : 1;
  composerInputEl.placeholder = mode === 'comment' ? '输入批注或改稿意见...' : '输入标签名（或点上方快捷标签）...';
  composerInputEl.value = '';

  let rawLeft = window.innerWidth / 2 - 165;
  let rawTop = 140;
  if (sel.tab.format === 'markdown' && !sel.tab.isSourceMode) {
    try {
      const coords = editor.view.coordsAtPos(sel.to);
      rawLeft = coords.left;
      rawTop = coords.bottom + 10;
    } catch { /* use fallback */ }
  } else if (anchorPos) {
    rawLeft = anchorPos.x;
    rawTop = anchorPos.y + 8;
  }

  const left = Math.max(16, Math.min(rawLeft, window.innerWidth - 350));
  const top = Math.max(72, Math.min(rawTop, window.innerHeight - 230));
  composerEl.style.left = `${left}px`;
  composerEl.style.top = `${top}px`;
  composerEl.classList.remove('hidden');
  composerInputEl.focus();
}

function submitAnnotationComposer() {
  if (!composerState) return;
  const val = composerInputEl.value.trim();
  const state = composerState;
  composerEl.classList.add('hidden');
  composerState = null;
  if (!val) return;

  const explicit = {
    tabId: state.tabId,
    from: state.from,
    to: state.to,
    quote: state.quote
  };
  if (state.mode === 'comment') applyAnnotation('comment', val, undefined, explicit);
  else applyAnnotation('tag', undefined, val.replace(/^#/, ''), explicit);
}

document.getElementById('ml-comp-cancel')!.addEventListener('click', () => {
  composerEl.classList.add('hidden');
  composerState = null;
});
document.getElementById('ml-comp-save')!.addEventListener('click', submitAnnotationComposer);
composerInputEl.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    e.preventDefault();
    composerEl.classList.add('hidden');
    composerState = null;
  } else if (e.key === 'Enter' && (e.metaKey || e.ctrlKey || composerState?.mode === 'tag')) {
    e.preventDefault();
    submitAnnotationComposer();
  }
});
document.querySelectorAll<HTMLButtonElement>('[data-qtag]').forEach(btn => {
  btn.addEventListener('click', () => {
    composerInputEl.value = btn.dataset.qtag || '';
    submitAnnotationComposer();
  });
});

ctxMenuEl.addEventListener('click', (e) => {
  const me = e as MouseEvent;
  const annBtn = (e.target as HTMLElement).closest<HTMLElement>('[data-ann]');
  if (annBtn) {
    const act = annBtn.dataset.ann!;
    ctxMenuEl.classList.add('hidden');
    if (act === 'clear') {
      clearSelectionAnnotation();
    } else if (act === 'comment') {
      openAnnotationComposer('comment', { x: me.clientX, y: me.clientY });
    } else if (act === 'tag') {
      openAnnotationComposer('tag', { x: me.clientX, y: me.clientY });
    } else {
      applyAnnotation(act as AnnotationStyle);
    }
    return;
  }
  const presetBtn = (e.target as HTMLElement).closest<HTMLElement>('[data-run-preset]');
  if (presetBtn) {
    ctxMenuEl.classList.add('hidden');
    const pr = config.presets.find(p => p.id === presetBtn.dataset.runPreset);
    if (pr) runPresetAction(pr);
  }
});

// Diff card actions
document.getElementById('btn-diff-cancel')!.addEventListener('click', () => {
  if (activeStreamId) cancelStream(activeStreamId);
  diffCardEl.classList.add('hidden');
});
document.getElementById('btn-diff-copy')!.addEventListener('click', () => {
  void navigator.clipboard.writeText(lastAiOutput);
  showToast('已复制到剪贴板');
});
diffInsertBtn.addEventListener('click', () => commitDiffOutput('insert_below'));
diffReplaceBtn.addEventListener('click', () => commitDiffOutput('replace'));

// Status bar storage mode quick toggle
document.getElementById('sb-ann-mode')!.addEventListener('click', () => {
  const tab = tabManager.getActiveTab();
  if (!supportsInlineAnnotationComment(tab.format)) {
    showToast('JSON / TXT 文件固定使用外部侧存，确保原文件 0 污染');
    return;
  }
  const nextMode = config.annotationStorage === 'inline_comment' ? 'sidecar' : 'inline_comment';
  void persistConfig({ ...config, annotationStorage: nextMode });
  showToast(nextMode === 'inline_comment' ? '已切换为：单文件尾部注释存储' : '已切换为：外部侧存（原文件 0 改动）');
});

// ── New Tab & File Toolbar Actions ──
// Serialises ⌘N inside a project: two quick presses in the same minute must not race for one timestamp name
let newProjectFileChain: Promise<void> = Promise.resolve();

/**
 * ⌘N / ＋: inside a project, create a real file in the project's default directory (so auto-save covers it
 * from the first keystroke and nothing depends on session.json); in loose mode, an untitled draft as before.
 */
function createNewDocumentTab(format: DocFormat = 'markdown', insertAfterTabId?: string) {
  const proj = activeProject();
  if (!proj) {
    createDraftTab(format, insertAfterTabId);
    return;
  }
  newProjectFileChain = newProjectFileChain.then(() => createProjectFile(proj, format, insertAfterTabId)).catch(() => {});
}

/** Create every missing folder from the project root down to `dir` (each create is checked against the root natively). */
async function ensureProjectDir(root: string, dir: string): Promise<void> {
  for (const d of ancestorDirsWithin(root, dir)) {
    const parent = parentDir(d);
    const name = baseName(d);
    const listing = await invokeNative<FileEntry[]>('listDir', { path: parent });
    // APFS is case-insensitive by default: "Inbox" already satisfies "inbox"
    if ((Array.isArray(listing) ? listing : []).some(e => e.isDir && e.name.toLowerCase() === name.toLowerCase())) continue;
    const plan = planCreate(root, parent, name, 'dir');
    if (!plan.ok) throw new Error(plan.error);
    await invokeNative('createEntry', { root, path: plan.path, kind: 'dir', content: '' });
    treeChildrenCache.delete(parent);
  }
}

async function createProjectFile(proj: ProjectEntry, format: DocFormat, insertAfterTabId?: string) {
  const root = proj.rootPath;
  let dir = resolveNewFileDir(proj);
  if (dir !== root) {
    try {
      await ensureProjectDir(root, dir);
    } catch (e) {
      showToast(`默认目录「${relativeToRoot(root, dir)}」不可用，改在项目根目录新建（${errorText(e)}）`);
      dir = root;
    }
  }

  const ext = defaultExtensionForFormat(format);
  const listing = await invokeNative<FileEntry[]>('listDir', { path: dir }).catch(() => [] as FileEntry[]);
  const name = uniqueEntryName(timestampFileName(new Date(), ext), (Array.isArray(listing) ? listing : []).map(e => e.name), 'file');
  const plan = planCreate(root, dir, name, 'file');
  try {
    if (!plan.ok) throw new Error(plan.error);
    await invokeNative('createEntry', { root, path: plan.path, kind: 'file', content: initialContentForNewFile(plan.name) });
  } catch (e) {
    // Never leave the user without somewhere to write
    showToast(`新建文件失败，已改为未命名草稿（${errorText(e)}）`);
    createDraftTab(format, insertAfterTabId);
    return;
  }
  treeChildrenCache.delete(dir);
  // The user switched project while the file was being created: it stays on disk, just don't open it here
  if (activeProject()?.id !== proj.id) return;
  if (!(await openFileAtPath(plan.path))) return;
  const tab = tabManager.findTabByPath(plan.path);
  if (tab) {
    tabManager.updateTab(tab.id, { autoCreated: true });
    // "在右侧新建标签": keep the new file next to the tab the menu was opened on
    if (insertAfterTabId) {
      tabManager.moveTabAfter(tab.id, insertAfterTabId);
      renderTabBar({ ensureActiveVisible: true });
    }
  }
  scheduleSessionPersist();
  if (format === 'markdown' && !tabManager.getActiveTab().isSourceMode) focusNewMarkdownTitle(editor);
  showToast(`已新建 ${relativeToRoot(root, plan.path) ?? plan.name}`);
}

function createDraftTab(format: DocFormat = 'markdown', insertAfterTabId?: string) {
  captureActiveTabSnapshot();
  const prev = tabManager.getActiveTab();
  if (prev.isDirty && prev.filePath) {
    flushPendingAutoSave(prev);
  }
  void flushAutoRenameForTab(prev);
  const anchorDir = insertAfterTabId ? tabManager.getTabById(insertAfterTabId)?.dirPath : undefined;
  tabManager.createNewTab({
    format,
    dirPath: anchorDir ?? currentDirPath,
    insertAfterTabId
  });
  mountActiveTabIntoEditors();
  if (format === 'markdown' && !tabManager.getActiveTab().isSourceMode) focusNewMarkdownTitle(editor);
  scheduleSessionPersist();
}

document.getElementById('btn-new')!.addEventListener('click', () => createNewDocumentTab('markdown'));
document.getElementById('btn-tab-add')!.addEventListener('click', () => createNewDocumentTab('markdown'));
const btnTabAddMenuEl = document.getElementById('btn-tab-add-menu')!;
btnTabAddMenuEl.addEventListener('pointerdown', () => {
  // Detach sandboxed OOPIF hit-test surface BEFORE click completes
  if (newTabPopEl.classList.contains('hidden')) {
    appEl.classList.add('pop-open');
    void htmlWorkspaceEl.offsetHeight;
  }
});
btnTabAddMenuEl.addEventListener('click', (e) => {
  e.stopPropagation();
  window.focus();
  const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
  newTabPopEl.style.right = `${Math.max(8, window.innerWidth - rect.right)}px`;
  newTabPopEl.style.top = `${rect.bottom + 4}px`;
  newTabPopEl.classList.toggle('hidden');
  syncPopOpenClass();
});
newTabPopEl.querySelectorAll<HTMLButtonElement>('[data-new-fmt]').forEach((btn) => {
  const triggerNewFmt = (e: Event) => {
    e.preventDefault();
    e.stopPropagation();
    if (newTabPopEl.classList.contains('hidden')) return;
    newTabPopEl.classList.add('hidden');
    syncPopOpenClass();
    createNewDocumentTab(btn.dataset.newFmt as DocFormat);
  };
  btn.addEventListener('pointerdown', triggerNewFmt);
  btn.addEventListener('click', triggerNewFmt);
});

// Titlebar buttons
document.getElementById('btn-sidebar')!.addEventListener('click', function () {
  sidebarEl.classList.toggle('collapsed');
  this.classList.toggle('active');
});
document.getElementById('btn-copilot')!.addEventListener('click', function () {
  copilotEl.classList.toggle('hidden');
  this.classList.toggle('active');
});
document.getElementById('btn-focus')!.addEventListener('click', function () {
  appEl.classList.toggle('focus-mode');
  this.classList.toggle('active');
  updateFocusBlock();
});
document.getElementById('btn-theme')!.addEventListener('click', () => {
  void persistConfig({ ...config, theme: config.theme === 'github' ? 'night' : 'github' });
});
btnSourceEl.addEventListener('click', toggleSourceMode);

document.getElementById('btn-open')!.addEventListener('click', async () => {
  const res = await invokeNative<{ path?: string; paths?: string[] }>('openFileDialog');
  const list = Array.isArray(res?.paths) && res.paths.length ? res.paths : res?.path ? [res.path] : [];
  for (let i = 0; i < list.length; i++) {
    await openFileAtPath(list[i], i === list.length - 1);
  }
});
document.getElementById('btn-open-folder')!.addEventListener('click', async () => {
  const res = await invokeNative<{ path?: string }>('openFolderDialog');
  if (res?.path) await openFolderAsProject(res.path);
});
document.getElementById('btn-reveal-dir')!.addEventListener('click', () => {
  const tab = tabManager.getActiveTab();
  if (tab.filePath) invokeNative('revealInFinder', { path: tab.filePath }).catch(() => {});
  else if (currentDirPath) invokeNative('revealInFinder', { path: currentDirPath }).catch(() => {});
});
docDirCrumbEl.addEventListener('click', (e) => {
  e.stopPropagation();
  const tab = tabManager.getActiveTab();
  if (tab.filePath) invokeNative('revealInFinder', { path: tab.filePath }).catch(() => {});
});
copyPathBtnEl.addEventListener('click', (e) => {
  e.stopPropagation();
  const tab = tabManager.getActiveTab();
  if (tab.filePath) {
    void navigator.clipboard.writeText(tab.filePath);
    showToast('已复制完整文件路径');
  }
});

// Native macOS window dragging (>= 3px move threshold so double-click is never swallowed by AppKit performDrag!)
// and standard double-click titlebar/tabbar-blank zoom/restore (`win.zoom(nil)`).
const titlebarEl = document.getElementById('ml-titlebar')!;
const tabbarEl = document.getElementById('ml-tabbar')!;
const CHROME_INTERACTIVE_SELECTOR = 'button, a, input, select, textarea, .ml-tab-item, .ml-doc-title-wrap, .ml-title-sync-pill';

let pendingWindowDrag: { startX: number; startY: number; triggered: boolean } | null = null;

function isBlankChromeBackground(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  if (!el) return false;
  return !el.closest(CHROME_INTERACTIVE_SELECTOR);
}

function handleChromeMouseDown(e: MouseEvent) {
  if (e.button !== 0 || !isBlankChromeBackground(e.target)) return;
  if (e.detail >= 2) {
    // Second click of a double-click: cancel any pending drag so dblclick fires cleanly
    pendingWindowDrag = null;
    return;
  }
  pendingWindowDrag = { startX: e.screenX, startY: e.screenY, triggered: false };
}

function handleChromeDoubleClick(e: MouseEvent) {
  if (!isBlankChromeBackground(e.target)) return;
  e.preventDefault();
  pendingWindowDrag = null;
  invokeNative('toggleWindowZoom').catch(() => {});
}

titlebarEl.addEventListener('mousedown', handleChromeMouseDown);
tabbarEl.addEventListener('mousedown', handleChromeMouseDown);
titlebarEl.addEventListener('dblclick', handleChromeDoubleClick);
tabbarEl.addEventListener('dblclick', handleChromeDoubleClick);

window.addEventListener('mousemove', (e) => {
  if (!pendingWindowDrag || pendingWindowDrag.triggered) return;
  if ((e.buttons & 1) === 0) {
    pendingWindowDrag = null;
    return;
  }
  if (Math.hypot(e.screenX - pendingWindowDrag.startX, e.screenY - pendingWindowDrag.startY) >= 4) {
    pendingWindowDrag.triggered = true;
    invokeNative('startDrag').catch(() => {});
  }
});
window.addEventListener('mouseup', (e) => {
  pendingWindowDrag = null;
  if (e.button === 3) {
    e.preventDefault();
    navigateTabHistory('back');
  } else if (e.button === 4) {
    e.preventDefault();
    navigateTabHistory('forward');
  }
});
window.addEventListener('blur', () => {
  pendingWindowDrag = null;
});

// Sidebar tab switching
document.querySelectorAll<HTMLButtonElement>('[data-side-tab]').forEach(btn => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('[data-side-tab]').forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
    const sideTab = btn.dataset.sideTab!;
    document.getElementById('pane-outline')!.classList.toggle('hidden', sideTab !== 'outline');
    document.getElementById('pane-files')!.classList.toggle('hidden', sideTab !== 'files');
    document.getElementById('pane-search')!.classList.toggle('hidden', sideTab !== 'search');
    document.getElementById('pane-marks')!.classList.toggle('hidden', sideTab !== 'marks');
  });
});

// Marks footer actions
document.getElementById('btn-copy-revise-prompt')!.addEventListener('click', () => {
  const tab = tabManager.getActiveTab();
  if (!tab.annotations.length) return showToast('暂无批注');
  void navigator.clipboard.writeText(buildRevisePrompt(tab.title || '当前文档', tab.annotations));
  showToast('已复制改稿 Prompt');
});
document.getElementById('btn-ai-revise-marks')!.addEventListener('click', runAiReviseFromAnnotations);

// Table bar actions
tableBarEl.addEventListener('click', (e) => {
  const btn = (e.target as HTMLElement).closest<HTMLElement>('[data-tbl]');
  if (!btn) return;
  const cmd = btn.dataset.tbl as 'addRowAfter' | 'addColumnAfter' | 'deleteRow' | 'deleteColumn' | 'deleteTable';
  editor.chain().focus()[cmd]().run();
});

// ── Markdown Source Mode, HTML Sandbox Toggle & TXT/JSON Code Editor Wiring ──
function toggleSourceMode() {
  hideSelectionToolbar();
  const tab = tabManager.getActiveTab();
  if (tab.format === 'html') {
    if (tab.isSourceMode) {
      tab.content = codeEditor.value;
    }
    tab.isSourceMode = !tab.isSourceMode;
    mountActiveTabIntoEditors();
    scheduleSessionPersist();
    return;
  }
  if (tab.format !== 'markdown') return;

  if (!tab.isSourceMode) {
    const fullMd = serializeFrontmatter(tab.frontmatter, getRichEditorBodyMarkdown());
    tab.isSourceMode = true;
    sourceEditor.value = fullMd;
    sourceLineGutter.update();
    frontmatterHost.classList.add('hidden');
    editorMount.classList.add('hidden');
    tableBarEl.classList.add('hidden');
    caretOverlay?.hide();
    sourceEditor.classList.remove('hidden');
    sourceEditor.focus();
  } else {
    tab.isSourceMode = false;
    const fmParsed = extractFrontmatter(sourceEditor.value);
    tab.frontmatter = fmParsed.frontmatter;
    tab.content = fmParsed.body;
    isHydratingTab = true;
    try {
      syncFrontmatterUI(tab);
      editor.commands.setContent(protectPseudoXmlTags(fmParsed.body), false);
      restoreAnnotationsInEditor(editor, tab.annotations);
      resolveLocalImagesInDOM(tab.dirPath);
    } finally {
      isHydratingTab = false;
    }
    sourceEditor.classList.add('hidden');
    editorMount.classList.remove('hidden');
    editor.commands.focus();
  }
  btnSourceEl.classList.toggle('active', tab.isSourceMode);
  document.getElementById('sb-mode')!.textContent = tab.isSourceMode ? '源码模式' : '所见即所得';
  updateStatsAndOutline();
  scheduleSessionPersist();
}

sourceEditor.addEventListener('input', () => {
  if (isHydratingTab) return;
  const tab = tabManager.getActiveTab();
  const parsed = extractFrontmatter(sourceEditor.value);
  tab.frontmatter = parsed.frontmatter;
  tab.content = parsed.body;
  tab.isWelcome = false;
  markTabDirty(tab, true);
  updateStatsAndOutline();
  onMarkdownTitleMaybeChanged(tab);
});

sourceEditor.addEventListener('blur', () => {
  const tab = tabManager.getActiveTab();
  if (tab.format === 'markdown' && tab.isSourceMode) {
    void flushAutoRenameForTab(tab);
  }
});

codeEditor.addEventListener('input', () => {
  if (isHydratingTab) return;
  const tab = tabManager.getActiveTab();
  tab.content = codeEditor.value;
  tab.isWelcome = false;
  updateCodeGutterAndValidation(tab);
  markTabDirty(tab, true);
  updateStatsAndOutline();
});

// Support 2-space Tab indentation inside codeEditor & sourceEditor
function handleCodeTabKey(e: KeyboardEvent, ta: HTMLTextAreaElement) {
  if (e.key !== 'Tab') return;
  e.preventDefault();
  const start = ta.selectionStart;
  const end = ta.selectionEnd;
  const val = ta.value;
  if (e.shiftKey) {
    // Outdent leading 2 spaces on current line
    const lineStart = val.lastIndexOf('\n', start - 1) + 1;
    if (val.slice(lineStart, lineStart + 2) === '  ') {
      ta.value = val.slice(0, lineStart) + val.slice(lineStart + 2);
      ta.selectionStart = Math.max(lineStart, start - 2);
      ta.selectionEnd = Math.max(lineStart, end - 2);
      ta.dispatchEvent(new Event('input'));
    }
  } else {
    ta.value = val.slice(0, start) + '  ' + val.slice(end);
    ta.selectionStart = ta.selectionEnd = start + 2;
    ta.dispatchEvent(new Event('input'));
  }
}
codeEditor.addEventListener('keydown', (e) => handleCodeTabKey(e, codeEditor));
sourceEditor.addEventListener('keydown', (e) => handleCodeTabKey(e, sourceEditor));

btnHtmlPreviewToggle.addEventListener('click', toggleSourceMode);
btnChmTocToggle.addEventListener('click', () => {
  const hidden = chmWorkspaceEl.classList.toggle('toc-hidden');
  btnChmTocToggle.classList.toggle('active', !hidden);
});
btnChmExport.addEventListener('click', () => void exportChmBook());
btnHtmlOpenBrowser.addEventListener('click', () => {
  const tab = tabManager.getActiveTab();
  if (tab.filePath) {
    invokeNative('openHtmlInBrowser', { path: tab.filePath }).catch(() => {});
  }
});

// JSON Toolbar Actions
document.getElementById('btn-json-format')!.addEventListener('click', () => {
  const tab = tabManager.getActiveTab();
  if (tab.format !== 'json') return;
  const res = formatJsonContent(codeEditor.value, 2);
  if (!res.ok) {
    showToast(res.error);
    return;
  }
  codeEditor.value = res.output;
  tab.content = res.output;
  updateCodeGutterAndValidation(tab);
  markTabDirty(tab, true);
  updateStatsAndOutline();
  showToast('JSON 已格式化');
});

document.getElementById('btn-json-minify')!.addEventListener('click', () => {
  const tab = tabManager.getActiveTab();
  if (tab.format !== 'json') return;
  const res = formatJsonContent(codeEditor.value, 0);
  if (!res.ok) {
    showToast(res.error);
    return;
  }
  codeEditor.value = res.output;
  tab.content = res.output;
  updateCodeGutterAndValidation(tab);
  markTabDirty(tab, true);
  updateStatsAndOutline();
  showToast('JSON 已压缩为单行');
});

const btnCodeCopyEl = document.getElementById('btn-code-copy') as HTMLButtonElement;
btnCodeCopyEl.addEventListener('click', () => {
  const full = getActiveCleanDocumentText();
  const st = computeTextStats(full);
  void copyTextWithFeedback(
    full,
    `已复制全文（${st.nonSpaceChars} 字 · ${st.lines} 行）`,
    btnCodeCopyEl,
    '📋 复制全文'
  );
});

function toggleCodeHighlightPreview() {
  hideSelectionToolbar();
  const tab = tabManager.getActiveTab();
  if (tab.format !== 'json' && tab.format !== 'code') return;
  isCodeHighlightMode = !isCodeHighlightMode;
  const btn = document.getElementById('btn-code-highlight-toggle')!;
  btn.classList.toggle('active', isCodeHighlightMode);
  if (isCodeHighlightMode) {
    const lang = detectCodeLanguage(tab.filePath || tab.title).lang;
    renderLowlightDom(codeEditor.value, lang, codePreviewBodyEl);
    codeEditor.classList.add('hidden');
    codePreviewEl.classList.remove('hidden');
  } else {
    codePreviewEl.classList.add('hidden');
    codeEditor.classList.remove('hidden');
    codeEditor.focus();
  }
  updateSelectionStatsUI();
}
document.getElementById('btn-code-highlight-toggle')!.addEventListener('click', toggleCodeHighlightPreview);
document.getElementById('btn-code-wrap')!.addEventListener('click', () => {
  void persistConfig({ ...config, wordWrap: !config.wordWrap });
});

// Settings modal (macOS Native Frosted Glass SettingsWindow — Top Toolbar Tabs)
function renderActiveSettingsPane() {
  document.querySelectorAll<HTMLButtonElement>('[data-cfg-tab]').forEach((b) => {
    const isActive = b.dataset.cfgTab === settingsTab;
    b.classList.toggle('active', isActive);
    b.setAttribute('aria-selected', isActive ? 'true' : 'false');
  });
  renderSettingsModal(settingsBodyEl, config, settingsTab, {
    onChange: (next) => void persistConfig(next),
    onOpenHistory: () => void openHistoryModal(),
    appVersion,
    onCheckUpdates: () => void checkForUpdates(true),
    onOpenExternal: (url) => void invokeNative('openExternal', { url })
  });
}

function closeUpdateModal() {
  updateModalEl.classList.add('hidden');
  pendingUpdateRelease = null;
  syncPopOpenClass();
}

function openUpdateModal(release: UpdateReleaseInfo) {
  pendingUpdateRelease = release;
  const latestVer = normalizeVersion(release.latestVersion) || release.tagName;
  const currentVer = normalizeVersion(release.currentVersion || appVersion);
  const dateStr = formatReleaseDate(release.publishedAt);
  updateTitleEl.textContent = `发现新版本 v${latestVer}`;
  updateSubEl.textContent = [
    currentVer ? `当前版本 v${currentVer}` : '',
    dateStr ? `发布于 ${dateStr}` : ''
  ]
    .filter(Boolean)
    .join(' · ');
  updateNotesEl.innerHTML = formatReleaseNotesHtml(release.releaseNotes);
  updateModalEl.classList.remove('hidden');
  syncPopOpenClass();
}

async function checkForUpdates(manual: boolean) {
  if (isCheckingUpdates) {
    if (manual) showToast('正在检查更新…');
    return;
  }
  isCheckingUpdates = true;
  if (manual) showToast('正在检查新版本…');
  try {
    const release = await invokeNative<UpdateReleaseInfo>('checkForUpdates');
    if (release?.currentVersion) {
      appVersion = normalizeVersion(release.currentVersion);
    }
    if (shouldPromptUpdate(release, config, manual)) {
      openUpdateModal(release);
    } else if (manual) {
      const cur = normalizeVersion(release?.currentVersion || appVersion);
      showToast(cur ? `当前已是最新版本 (v${cur})` : '当前已是最新版本');
    }
  } catch (err) {
    if (manual) {
      const msg = err instanceof Error ? err.message : String(err);
      showToast(`检查更新失败：${msg}`);
    }
  } finally {
    isCheckingUpdates = false;
  }
}

document.getElementById('btn-close-update')!.addEventListener('click', closeUpdateModal);
document.getElementById('btn-update-later')!.addEventListener('click', closeUpdateModal);
updateModalEl.addEventListener('click', (e) => {
  if (e.target === updateModalEl) closeUpdateModal();
});
document.getElementById('btn-update-never')!.addEventListener('click', () => {
  closeUpdateModal();
  void persistConfig({ ...config, autoCheckUpdates: false });
  if (!settingsModalEl.classList.contains('hidden')) renderActiveSettingsPane();
  showToast('已关闭自动更新提示，可随时在菜单栏或设置中手动检查');
});
document.getElementById('btn-update-skip')!.addEventListener('click', () => {
  const skipped = normalizeVersion(pendingUpdateRelease?.latestVersion || pendingUpdateRelease?.tagName);
  closeUpdateModal();
  if (skipped) {
    void persistConfig({ ...config, skippedVersion: skipped });
    if (!settingsModalEl.classList.contains('hidden')) renderActiveSettingsPane();
    showToast(`已跳过 v${skipped}，下次发布更高版本时再提醒`);
  }
});
document.getElementById('btn-update-now')!.addEventListener('click', () => {
  if (!pendingUpdateRelease) return;
  const targetUrl = pickUpdateDownloadUrl(pendingUpdateRelease);
  closeUpdateModal();
  void invokeNative('openExternal', { url: targetUrl });
  showToast('已开始下载新版安装包，完成后拖入「应用程序」覆盖即可');
});
document.getElementById('btn-update-release-page')!.addEventListener('click', () => {
  if (!pendingUpdateRelease) return;
  const url = pendingUpdateRelease.htmlUrl || pickUpdateDownloadUrl(pendingUpdateRelease);
  void invokeNative('openExternal', { url });
});

function openSettings() {
  settingsModalEl.classList.remove('hidden');
  syncPopOpenClass();
  renderActiveSettingsPane();
}
document.getElementById('btn-settings')!.addEventListener('click', openSettings);
document.getElementById('btn-close-settings')!.addEventListener('click', () => {
  settingsModalEl.classList.add('hidden');
  syncPopOpenClass();
});
settingsModalEl.addEventListener('click', (e) => {
  if (e.target === settingsModalEl) {
    settingsModalEl.classList.add('hidden');
    syncPopOpenClass();
  }
});
const cfgTabButtons = Array.from(document.querySelectorAll<HTMLButtonElement>('[data-cfg-tab]'));
cfgTabButtons.forEach((btn, idx) => {
  btn.addEventListener('click', () => {
    settingsTab = btn.dataset.cfgTab as SettingsTabId;
    renderActiveSettingsPane();
  });
  btn.addEventListener('keydown', (e) => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    e.preventDefault();
    const nextIdx =
      e.key === 'ArrowRight'
        ? (idx + 1) % cfgTabButtons.length
        : (idx - 1 + cfgTabButtons.length) % cfgTabButtons.length;
    const nextBtn = cfgTabButtons[nextIdx];
    nextBtn.focus();
    settingsTab = nextBtn.dataset.cfgTab as SettingsTabId;
    renderActiveSettingsPane();
  });
});

// Export popover (escaped HTML title!)
document.getElementById('btn-export')!.addEventListener('click', (e) => {
  e.stopPropagation();
  const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
  exportPopEl.style.right = `${window.innerWidth - rect.right}px`;
  exportPopEl.style.top = `${rect.bottom + 6}px`;
  exportPopEl.classList.toggle('hidden');
  syncPopOpenClass();
});
document.getElementById('btn-do-export-pdf')!.addEventListener('click', async () => {
  exportPopEl.classList.add('hidden');
  const baseTitle = (tabManager.getActiveTab().title || 'document').replace(/\.(md|markdown|txt|json)$/i, '');
  await invokeNative('exportPDF', { title: baseTitle });
  showToast('PDF 导出完成');
});
document.getElementById('btn-do-export-html')!.addEventListener('click', async () => {
  exportPopEl.classList.add('hidden');
  const tab = tabManager.getActiveTab();
  const baseTitle = (tab.title || 'document').replace(/\.(md|markdown|txt|json)$/i, '');
  const bodyHtml =
    tab.format === 'markdown' && !tab.isSourceMode
      ? editor.getHTML()
      : `<pre>${escapeHtml(getActiveCleanDocumentText())}</pre>`;
  const html = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>${escapeHtml(tab.title)}</title><style>body{max-width:820px;margin:40px auto;padding:0 24px;font:15.5px/1.72 -apple-system,BlinkMacSystemFont,"PingFang SC",sans-serif;color:#24292f}table{border-collapse:collapse;width:100%}th,td{border:1px solid #d8dee4;padding:7px 12px}pre{background:#f6f8fa;padding:12px;border-radius:8px;overflow:auto}</style></head><body>${bodyHtml}</body></html>`;
  await invokeNative('exportHTML', { title: baseTitle, html });
  showToast('HTML 导出完成');
});

// ── Complete Find & Replace Bar (⌘F) Across All Formats ──
const findBarEl = document.getElementById('ml-find-bar')!;
const findInput = document.getElementById('find-input') as HTMLInputElement;
const replaceInput = document.getElementById('replace-input') as HTMLInputElement;
const findStatEl = document.getElementById('find-stat')!;

function recomputeFindMatches() {
  const q = findInput.value;
  findMatches = [];
  findActiveIdx = -1;
  if (!q) {
    findStatEl.textContent = '0/0';
    return;
  }
  const haystack = getActiveCleanDocumentText();
  const lowerH = haystack.toLowerCase();
  const lowerQ = q.toLowerCase();
  let idx = 0;
  while (idx <= lowerH.length - lowerQ.length) {
    const found = lowerH.indexOf(lowerQ, idx);
    if (found < 0) break;
    findMatches.push({ start: found, end: found + q.length });
    idx = found + Math.max(1, q.length);
  }
  if (findMatches.length > 0) {
    findActiveIdx = 0;
    findStatEl.textContent = `1/${findMatches.length}`;
  } else {
    findStatEl.textContent = '0/0';
  }
}

function stepFindMatch(delta: 1 | -1) {
  const q = findInput.value;
  if (!q) return;
  if (!findMatches.length) recomputeFindMatches();
  if (!findMatches.length) return;

  findActiveIdx = (findActiveIdx + delta + findMatches.length) % findMatches.length;
  findStatEl.textContent = `${findActiveIdx + 1}/${findMatches.length}`;

  const tab = tabManager.getActiveTab();
  const match = findMatches[findActiveIdx];
  if (tab.format === 'markdown' && !tab.isSourceMode) {
    const winFind = window as unknown as {
      find?: (s: string, caseSens?: boolean, backwards?: boolean, wrap?: boolean) => boolean;
    };
    winFind.find?.(q, false, delta < 0, true);
  } else {
    const ta = tab.format === 'markdown' ? sourceEditor : codeEditor;
    if (isCodeHighlightMode) toggleCodeHighlightPreview();
    ta.focus();
    ta.setSelectionRange(match.start, match.end);
  }
}

function performFindReplace(all: boolean) {
  const q = findInput.value;
  if (!q) return;
  const replacement = replaceInput.value;
  const tab = tabManager.getActiveTab();

  if (tab.format === 'markdown' && !tab.isSourceMode) {
    // Replace only within body so YAML Frontmatter stays intact
    const body = getRichEditorBodyMarkdown();
    if (!body.includes(q)) {
      showToast('未找到匹配内容');
      return;
    }
    const nextBody = all ? body.split(q).join(replacement) : body.replace(q, replacement);
    tab.content = nextBody;
    editor.commands.setContent(protectPseudoXmlTags(nextBody), false);
    restoreAnnotationsInEditor(editor, tab.annotations);
  } else {
    const ta = tab.format === 'markdown' ? sourceEditor : codeEditor;
    if (!ta.value.includes(q)) {
      showToast('未找到匹配内容');
      return;
    }
    ta.value = all ? ta.value.split(q).join(replacement) : ta.value.replace(q, replacement);
    if (tab.format === 'markdown') {
      const fm = extractFrontmatter(ta.value);
      tab.frontmatter = fm.frontmatter;
      tab.content = fm.body;
    } else {
      tab.content = ta.value;
      updateCodeGutterAndValidation(tab);
    }
  }
  markTabDirty(tab, true);
  updateStatsAndOutline();
  recomputeFindMatches();
}

findInput.addEventListener('input', recomputeFindMatches);
findInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {
    e.preventDefault();
    stepFindMatch(e.shiftKey ? -1 : 1);
  } else if (e.key === 'Escape') {
    findBarEl.classList.add('hidden');
  }
});
document.getElementById('btn-search')!.addEventListener('click', () => {
  findBarEl.classList.toggle('hidden');
  if (!findBarEl.classList.contains('hidden')) {
    recomputeFindMatches();
    findInput.focus();
    findInput.select();
  }
});
document.getElementById('btn-find-close')!.addEventListener('click', () => findBarEl.classList.add('hidden'));
document.getElementById('btn-find-prev')!.addEventListener('click', () => stepFindMatch(-1));
document.getElementById('btn-find-next')!.addEventListener('click', () => stepFindMatch(1));
document.getElementById('btn-replace-one')!.addEventListener('click', () => performFindReplace(false));
document.getElementById('btn-replace-all')!.addEventListener('click', () => performFindReplace(true));

// ── Document Copilot ──
const copMsgsEl = document.getElementById('copilot-msgs')!;
const copInputEl = document.getElementById('copilot-input') as HTMLTextAreaElement;
const copModelSel = document.getElementById('copilot-model-select') as HTMLSelectElement;
copModelSel.addEventListener('change', () => void persistConfig({ ...config, activeModelId: copModelSel.value }));

function sendCopilotMessage(question: string) {
  const q = question.trim();
  if (!q) return;
  const provider = resolveProvider(config, copModelSel.value);
  if (!provider) return showToast('请先配置模型');

  const tab = tabManager.getActiveTab();
  const originTabId = tab.id;

  const userDiv = document.createElement('div');
  userDiv.className = 'ml-chat-msg user';
  userDiv.textContent = q;
  copMsgsEl.appendChild(userDiv);

  const aiDiv = document.createElement('div');
  aiDiv.className = 'ml-chat-msg ai';
  const textEl = document.createElement('div');
  textEl.textContent = '思考中...';
  aiDiv.appendChild(textEl);
  copMsgsEl.appendChild(aiDiv);
  copMsgsEl.scrollTop = copMsgsEl.scrollHeight;

  let acc = '';
  streamChat(
    provider,
    [
      {
        role: 'system',
        content: '你是嵌入在多格式文档工作台 MarkLite 中的助手。请基于当前标签页内容（Markdown / JSON / TXT）精准回答，必要时输出规范 Markdown。'
      },
      {
        role: 'user',
        content: `【当前文档：${tab.title} (${tab.format.toUpperCase()})】\n${getActiveCleanDocumentText().slice(0, 14000)}\n\n【用户问题】\n${q}`
      }
    ],
    {
      onChunk: (d) => {
        acc += d;
        textEl.textContent = acc;
        copMsgsEl.scrollTop = copMsgsEl.scrollHeight;
      },
      onDone: () => {
        const bar = document.createElement('div');
        bar.style.marginTop = '6px';
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'ml-mini-btn';
        btn.textContent = '插入文档末尾';
        btn.addEventListener('click', () => {
          if (tabManager.getTabById(originTabId) && tabManager.getActiveTab().id !== originTabId) {
            switchToTab(originTabId);
          }
          const cur = tabManager.getActiveTab();
          if (cur.format === 'markdown' && !cur.isSourceMode) {
            applyAiMarkdownOutputToRichEditor(acc, 'insert_below', null, cur);
            cur.content = getRichEditorBodyMarkdown();
            markTabDirty(cur, true);
          } else {
            const ta = cur.format === 'markdown' ? sourceEditor : codeEditor;
            ta.value = `${ta.value.replace(/\s+$/, '')}\n\n${acc.trim()}\n`;
            cur.content = ta.value;
            if (cur.format !== 'markdown') updateCodeGutterAndValidation(cur);
            markTabDirty(cur, true);
          }
          showToast('已插入文档末尾');
        });
        bar.appendChild(btn);
        aiDiv.appendChild(bar);
      },
      onError: (err) => {
        textEl.textContent = `调用失败：${err}`;
      }
    }
  );
}

document.getElementById('btn-copilot-send')!.addEventListener('click', () => {
  sendCopilotMessage(copInputEl.value);
  copInputEl.value = '';
});
copInputEl.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.shiftKey) {
    e.preventDefault();
    sendCopilotMessage(copInputEl.value);
    copInputEl.value = '';
  }
});
document.querySelectorAll<HTMLButtonElement>('[data-cop-q]').forEach(btn => {
  btn.addEventListener('click', () => sendCopilotMessage(btn.dataset.copQ!));
});

// ⌘+Click opens external HTTP(S) links safely; Paste screenshot auto-saves to ./assets/
editorMount.addEventListener('click', (e) => {
  if (!e.metaKey && !e.ctrlKey) return;
  const link = (e.target as HTMLElement).closest('a') as HTMLAnchorElement | null;
  if (link?.href && isSafeExternalUrl(link.href)) {
    e.preventDefault();
    invokeNative('openExternal', { url: link.href }).catch(() => window.open(link.href, '_blank', 'noopener,noreferrer'));
  }
});

// ── Full-Scenario Image Paste & Drag-Drop (Drafts, Saved Files, WYSIWYG, Source & Finder Copy) ──
function insertImageMarkdownIntoActiveEditor(relPath: string, altText = 'image') {
  const tab = tabManager.getActiveTab();
  if (tab.format !== 'markdown') {
    showToast('当前不是 Markdown 标签页，已跳过插图');
    return;
  }
  if (!tab.isSourceMode) {
    // Collapse any active NodeSelection (e.g., previously inserted image) to `to` so consecutive drops/pastes append cleanly!
    const { to, empty } = editor.state.selection;
    if (!empty) {
      editor.commands.setTextSelection(to);
    }
    editor
      .chain()
      .focus()
      .insertContent({ type: 'image', attrs: { src: relPath, alt: altText } })
      .run();
    const afterPos = Math.min(editor.state.selection.to, editor.state.doc.content.size);
    editor.commands.setTextSelection(afterPos);
    tab.content = getRichEditorBodyMarkdown();
  } else {
    const start = sourceEditor.selectionStart || 0;
    const end = sourceEditor.selectionEnd || 0;
    const val = sourceEditor.value;
    const mdSyntax = `![${altText}](${relPath})`;
    sourceEditor.value = val.slice(0, start) + mdSyntax + val.slice(end);
    sourceLineGutter.update();
    const nextCursor = start + mdSyntax.length;
    sourceEditor.setSelectionRange(nextCursor, nextCursor);
    const parsed = extractFrontmatter(sourceEditor.value);
    tab.frontmatter = parsed.frontmatter;
    tab.content = parsed.body;
  }
  tab.isWelcome = false;
  markTabDirty(tab, true);
  updateStatsAndOutline();
}

async function handleImageFilePasteOrBlob(file: File, targetDir: string) {
  return new Promise<boolean>((resolve) => {
    const reader = new FileReader();
    reader.onload = async () => {
      try {
        const dataUrl = String(reader.result || '');
        const base64 = dataUrl.split(',')[1];
        const mime = file.type.toLowerCase();
        const ext = mime.includes('jpeg') || mime.includes('jpg')
          ? 'jpg'
          : mime.includes('webp')
            ? 'webp'
            : mime.includes('gif')
              ? 'gif'
              : mime.includes('svg')
                ? 'svg'
                : 'png';
        if (!base64) {
          resolve(false);
          return;
        }
        const saved = await invokeNative<{ relPath?: string; isDraft?: boolean }>('saveImage', {
          dir: targetDir,
          base64,
          ext
        });
        if (saved?.relPath) {
          if (!isNative()) {
            registerBrowserImagePreview(saved.relPath, dataUrl);
          }
          insertImageMarkdownIntoActiveEditor(saved.relPath);
          showToast(
            saved.isDraft
              ? '图片已暂存至草稿库（首次 ⌘S 保存文档时将自动迁入同级 ./assets/）'
              : `图片已保存到 ${saved.relPath}`
          );
          resolve(true);
          return;
        }
      } catch { /* fall through */ }
      resolve(false);
    };
    reader.onerror = () => resolve(false);
    reader.readAsDataURL(file);
  });
}

function handleMarkdownPasteEvent(e: ClipboardEvent) {
  const tab = tabManager.getActiveTab();
  if (tab.format !== 'markdown') return;
  const targetDir = tab.dirPath || '';
  const dt = e.clipboardData;
  if (!dt) return;

  // 1. Direct image bitmap / file items from system screenshot, WeChat, or browser copy
  const items = Array.from(dt.items || []);
  const imgItem = items.find(it => it.type.startsWith('image/'));
  if (imgItem) {
    const file = imgItem.getAsFile();
    if (file) {
      e.preventDefault();
      e.stopPropagation();
      void handleImageFilePasteOrBlob(file, targetDir);
      return;
    }
  }

  const files = Array.from(dt.files || []);
  const imgFile = files.find(f => /\.(png|jpe?g|gif|webp|svg|bmp|avif)$/i.test(f.name) || f.type.startsWith('image/'));
  if (imgFile) {
    e.preventDefault();
    e.stopPropagation();
    void handleImageFilePasteOrBlob(imgFile, targetDir);
    return;
  }

  // 2. macOS Finder ⌘C on a local .png/.jpg file: clipboard holds file URL without text/plain or with filename only
  const hasPlainText = dt.types.includes('text/plain') && Boolean(dt.getData('text/plain'));
  const hasHtml = dt.types.includes('text/html') && Boolean(dt.getData('text/html'));
  if (isNative() && !hasHtml && (!hasPlainText || /\.(png|jpe?g|gif|webp|svg|bmp|avif)$/i.test(dt.getData('text/plain').trim()))) {
    e.preventDefault();
    e.stopPropagation();
    void (async () => {
      const clipRes = await invokeNative<{ found?: boolean; relPath?: string; isDraft?: boolean }>('readClipboardImage', {
        dir: targetDir
      }).catch((): { found?: boolean; relPath?: string; isDraft?: boolean } => ({ found: false }));
      if (clipRes?.found && clipRes.relPath) {
        insertImageMarkdownIntoActiveEditor(clipRes.relPath);
        showToast(
          clipRes.isDraft
            ? '图片已暂存至草稿库（首次保存文档时自动迁入 ./assets/）'
            : `图片已拷入 ${clipRes.relPath}`
        );
      } else if (hasPlainText) {
        const plain = dt.getData('text/plain');
        if (!tab.isSourceMode) {
          editor.commands.insertContent(plain);
        } else {
          const s = sourceEditor.selectionStart || 0;
          const end = sourceEditor.selectionEnd || 0;
          sourceEditor.value = sourceEditor.value.slice(0, s) + plain + sourceEditor.value.slice(end);
          sourceLineGutter.update();
          sourceEditor.dispatchEvent(new Event('input'));
        }
      }
    })();
  }
}

// Capture phase (`true`) ensures image paste runs BEFORE ProseMirror's internal paste handler swallows it!
editorMount.addEventListener('paste', handleMarkdownPasteEvent, true);
sourceEditor.addEventListener('paste', handleMarkdownPasteEvent, true);

// ── Version History & Lossless Rollback Workbench (⌘Y) ──
const historyModalEl = document.getElementById('ml-history-modal')!;
const historyDocNameEl = document.getElementById('history-doc-name')!;
const historyNoteInputEl = document.getElementById('history-note-input') as HTMLInputElement;
const historyListEl = document.getElementById('history-list')!;
const historySummaryEl = document.getElementById('history-diff-summary')!;
const historyDiffViewEl = document.getElementById('history-diff-view')!;
const historyRestoreBtn = document.getElementById('btn-history-restore') as HTMLButtonElement;
const historyOpenTabBtn = document.getElementById('btn-history-open-tab') as HTMLButtonElement;

let selectedSnapshotId: string | null = null;
let historyPreviewMode: 'diff' | 'raw' = 'diff';

async function openHistoryModal() {
  captureActiveTabSnapshot();
  const tab = tabManager.getActiveTab();
  historyDocNameEl.textContent = tab.filePath ? `${tab.title} (${formatShortDirPath(tab.dirPath || '')})` : `${tab.title} (草稿)`;
  historyNoteInputEl.value = '';
  historyModalEl.classList.remove('hidden');
  syncPopOpenClass();

  const snapshots = await loadTabSnapshots(tab);
  selectedSnapshotId = snapshots[0]?.id ?? null;
  renderHistoryModalContent(tab, snapshots);
}

function closeHistoryModal() {
  historyModalEl.classList.add('hidden');
  syncPopOpenClass();
}

function renderHistoryModalContent(tab: TabSession, snapshots: VersionSnapshot[]) {
  historyListEl.innerHTML = '';
  historyDiffViewEl.innerHTML = '';

  const hasSelection = Boolean(selectedSnapshotId && snapshots.some(s => s.id === selectedSnapshotId));
  if (!hasSelection && snapshots.length > 0) {
    selectedSnapshotId = snapshots[0].id;
  }

  historyRestoreBtn.disabled = snapshots.length === 0;
  historyOpenTabBtn.disabled = snapshots.length === 0;

  if (snapshots.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'ml-empty-hint';
    empty.textContent = '暂无历史快照。点击右上角「📌 保存当前版本」或按 ⌘S 保存即可创建版本点。';
    historyListEl.appendChild(empty);
    historySummaryEl.textContent = '当前尚未产生历史快照';
    return;
  }

  snapshots.forEach((snap) => {
    const item = document.createElement('div');
    item.className = `ml-hist-item ${snap.id === selectedSnapshotId ? 'active' : ''}`;
    item.dataset.snapId = snap.id;

    const top = document.createElement('div');
    top.className = 'ml-hist-item-top';

    const reasonSpan = document.createElement('span');
    reasonSpan.className = `ml-hist-reason ${snap.pinned ? 'pinned' : ''}`;
    reasonSpan.textContent = reasonBadgeLabel(snap.reason);

    const ops = document.createElement('div');
    ops.className = 'ml-hist-item-ops';

    const pinBtn = document.createElement('button');
    pinBtn.type = 'button';
    pinBtn.className = `ml-hist-icon-btn ${snap.pinned ? 'starred' : ''}`;
    pinBtn.title = snap.pinned ? '已锁定（永不自动清理）' : '加星锁定此版本';
    pinBtn.textContent = snap.pinned ? '★' : '☆';
    pinBtn.addEventListener('click', async (e) => {
      e.stopPropagation();
      const key = getHistoryKeyForTab(tab);
      const next = toggleSnapshotPin(snapshots, snap.id);
      historyCache.set(key, next);
      await invokeNative('saveVersionHistory', { key, snapshots: next }).catch(() => {});
      renderHistoryModalContent(tab, next);
    });

    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.className = 'ml-hist-icon-btn';
    delBtn.title = '删除此快照';
    delBtn.textContent = '✕';
    delBtn.addEventListener('click', async (e) => {
      e.stopPropagation();
      const key = getHistoryKeyForTab(tab);
      const next = snapshots.filter(s => s.id !== snap.id);
      historyCache.set(key, next);
      await invokeNative('saveVersionHistory', { key, snapshots: next }).catch(() => {});
      void refreshHistoryBadge(tab);
      renderHistoryModalContent(tab, next);
    });

    ops.appendChild(pinBtn);
    ops.appendChild(delBtn);
    top.appendChild(reasonSpan);
    top.appendChild(ops);

    const timeRow = document.createElement('div');
    timeRow.className = 'ml-hist-time';
    const tsSpan = document.createElement('span');
    tsSpan.textContent = snap.createdAt;
    const deltaSpan = document.createElement('span');
    deltaSpan.className = `ml-hist-delta ${snap.deltaWords > 0 ? 'plus' : snap.deltaWords < 0 ? 'minus' : ''}`;
    deltaSpan.textContent =
      snap.deltaWords > 0
        ? `+${snap.deltaWords} 字 (${snap.wordCount})`
        : snap.deltaWords < 0
          ? `${snap.deltaWords} 字 (${snap.wordCount})`
          : `${snap.wordCount} 字`;
    timeRow.appendChild(tsSpan);
    timeRow.appendChild(deltaSpan);

    item.appendChild(top);
    item.appendChild(timeRow);

    if (snap.label) {
      const note = document.createElement('div');
      note.className = 'ml-hist-note';
      note.textContent = `📝 ${snap.label}`;
      item.appendChild(note);
    }

    item.addEventListener('click', () => {
      selectedSnapshotId = snap.id;
      renderHistoryModalContent(tab, snapshots);
    });

    historyListEl.appendChild(item);
  });

  const activeSnap = snapshots.find(s => s.id === selectedSnapshotId) || snapshots[0];
  renderSnapshotPreviewPane(tab, activeSnap);
}

function renderSnapshotPreviewPane(_tab: TabSession, snap: VersionSnapshot) {
  historyDiffViewEl.innerHTML = '';
  const currentLiveText = getActiveCleanDocumentText();

  if (historyPreviewMode === 'raw') {
    historySummaryEl.textContent = `正在预览该版本完整原文（${snap.createdAt} · 共 ${snap.wordCount} 字）`;
    const lines = snap.content.split('\n');
    lines.forEach((ln, i) => {
      const row = document.createElement('div');
      row.className = 'ml-diff-row';
      const num = document.createElement('span');
      num.className = 'ml-diff-ln';
      num.textContent = String(i + 1);
      const txt = document.createElement('span');
      txt.className = 'ml-diff-txt';
      txt.textContent = ln || ' ';
      row.appendChild(num);
      row.appendChild(txt);
      historyDiffViewEl.appendChild(row);
    });
    return;
  }

  // Diff direction: currentLiveText -> snap.content (shows what restoring to this version will add/remove!)
  const diff = computeLineDiff(currentLiveText, snap.content);
  if (diff.identical) {
    historySummaryEl.textContent = `该历史版本（${snap.createdAt}）与当前编辑器内容完全一致`;
  } else {
    historySummaryEl.textContent = `对比当前版本 → 回退到该版将恢复 +${diff.added} 行 / 移除 -${diff.removed} 行`;
  }

  diff.lines.forEach((dl) => {
    const row = document.createElement('div');
    row.className = `ml-diff-row ${dl.type === 'add' ? 'add' : dl.type === 'del' ? 'del' : ''}`;

    const num = document.createElement('span');
    num.className = 'ml-diff-ln';
    num.textContent = String(dl.newLine ?? dl.oldLine ?? '');

    const sign = document.createElement('span');
    sign.className = 'ml-diff-sign';
    sign.textContent = dl.type === 'add' ? '+' : dl.type === 'del' ? '-' : ' ';

    const txt = document.createElement('span');
    txt.className = 'ml-diff-txt';
    txt.textContent = dl.text || ' ';

    row.appendChild(num);
    row.appendChild(sign);
    row.appendChild(txt);
    historyDiffViewEl.appendChild(row);
  });
}

document.getElementById('btn-history')!.addEventListener('click', () => void openHistoryModal());
document.getElementById('btn-close-history')!.addEventListener('click', closeHistoryModal);
historyModalEl.addEventListener('click', (e) => {
  if (e.target === historyModalEl) closeHistoryModal();
});

document.querySelectorAll<HTMLButtonElement>('[data-hist-view]').forEach((btn) => {
  btn.addEventListener('click', async () => {
    document.querySelectorAll('[data-hist-view]').forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
    historyPreviewMode = btn.dataset.histView as 'diff' | 'raw';
    const tab = tabManager.getActiveTab();
    const snaps = await loadTabSnapshots(tab);
    renderHistoryModalContent(tab, snaps);
  });
});

document.getElementById('btn-save-milestone')!.addEventListener('click', async () => {
  captureActiveTabSnapshot();
  const tab = tabManager.getActiveTab();
  const note = historyNoteInputEl.value.trim();
  await recordVersionSnapshotForTab(tab, 'milestone', {
    explicitContent: getActiveCleanDocumentText(),
    label: note || '手动保存版本点',
    pinned: true
  });
  historyNoteInputEl.value = '';
  const snaps = await loadTabSnapshots(tab);
  selectedSnapshotId = snaps[0]?.id ?? null;
  renderHistoryModalContent(tab, snaps);
  showToast('已保存并锁定当前版本');
});

historyNoteInputEl.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {
    e.preventDefault();
    document.getElementById('btn-save-milestone')!.click();
  }
});

historyOpenTabBtn.addEventListener('click', async () => {
  const tab = tabManager.getActiveTab();
  const snaps = await loadTabSnapshots(tab);
  const target = snaps.find(s => s.id === selectedSnapshotId);
  if (!target) return;
  closeHistoryModal();

  captureActiveTabSnapshot();
  const extMatch = tab.title.match(/\.[^.]+$/);
  const ext = extMatch ? extMatch[0] : '.md';
  const baseName = tab.title.replace(/\.[^.]+$/, '');
  const snapTime = target.createdAt.slice(11, 16).replace(':', '');
  const nextTab = tabManager.createNewTab({
    format: tab.format,
    title: `${baseName}@${snapTime}${ext}`,
    rawContent: target.content,
    dirPath: tab.dirPath
  });
  nextTab.annotations = target.annotations.map(a => ({ ...a }));
  mountActiveTabIntoEditors();
  scheduleSessionPersist();
  showToast(`已在新标签页打开历史版本 (${target.createdAt})`);
});

historyRestoreBtn.addEventListener('click', async () => {
  const tab = tabManager.getActiveTab();
  const snaps = await loadTabSnapshots(tab);
  const target = snaps.find(s => s.id === selectedSnapshotId);
  if (!target) return;

  // Lossless safeguard: backup current live state before applying rollback!
  const currentLive = getActiveCleanDocumentText();
  if (currentLive !== target.content) {
    await recordVersionSnapshotForTab(tab, 'before_restore', {
      explicitContent: currentLive
    });
  }

  if (tab.format === 'markdown') {
    const fm = extractFrontmatter(target.content);
    tab.frontmatter = fm.frontmatter;
    tab.content = fm.body;
  } else {
    tab.content = target.content;
  }
  tab.annotations = target.annotations.map(a => ({ ...a }));
  tab.isWelcome = false;

  closeHistoryModal();
  mountActiveTabIntoEditors();
  markTabDirty(tab, true);
  if (tab.filePath) {
    await saveTabToDisk(tab, true).catch(() => {});
  }
  showToast(`已无损回退到 ${target.createdAt} 版本（原内容已自动备份）`);
});

// ── Global macOS & Multi-Tab Keyboard Shortcuts ──
window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    if (!updateModalEl.classList.contains('hidden')) {
      e.preventDefault();
      closeUpdateModal();
      return;
    }
    if (!settingsModalEl.classList.contains('hidden')) {
      e.preventDefault();
      settingsModalEl.classList.add('hidden');
      syncPopOpenClass();
      return;
    }
    if (!historyModalEl.classList.contains('hidden')) {
      e.preventDefault();
      closeHistoryModal();
      return;
    }
    if (!projectPopEl.classList.contains('hidden')) {
      e.preventDefault();
      closeProjectPop();
      return;
    }
    if (!treeMenuEl.classList.contains('hidden')) {
      e.preventDefault();
      closeTreeMenu();
      return;
    }
    if (!tabMenuEl.classList.contains('hidden')) {
      e.preventDefault();
      closeTabMenu();
      return;
    }
  }

  // Ctrl+Tab / Ctrl+Shift+Tab switches tabs like Notepad++ & Chrome
  if (e.ctrlKey && !e.metaKey && !e.altKey && e.key === 'Tab') {
    e.preventDefault();
    captureActiveTabSnapshot();
    tabManager.activateAdjacentTab(e.shiftKey ? -1 : 1);
    mountActiveTabIntoEditors();
    scheduleSessionPersist();
    return;
  }

  const meta = e.metaKey || e.ctrlKey;
  if (!meta) return;
  const k = e.key.toLowerCase();

  // Cmd+1 .. Cmd+9 jumps directly to tab 1..9
  if (!e.shiftKey && !e.altKey && /^[1-9]$/.test(k)) {
    const idx = Number(k) - 1;
    if (idx < tabManager.getTabs().length) {
      e.preventDefault();
      switchToTab(tabManager.getTabs()[idx].id);
    }
    return;
  }

  // In browser/Vite mode, handle menu shortcuts directly (in native app, NSMenu dispatches menuAction)
  if (!isNative()) {
    if (k === 's') { e.preventDefault(); void saveCurrentFile(); return; }
    if (k === 'o' && !e.shiftKey) { e.preventDefault(); document.getElementById('btn-open')!.click(); return; }
    if (k === 'n' || (k === 't' && !e.shiftKey)) { e.preventDefault(); createNewDocumentTab('markdown'); return; }
    if (k === 'w' && !e.shiftKey) { e.preventDefault(); void requestCloseTab(tabManager.getActiveTab().id); return; }
    if (k === '/') { e.preventDefault(); toggleSourceMode(); return; }
    if (k === 'y' && !e.shiftKey) { e.preventDefault(); void openHistoryModal(); return; }
    if (k === ',') { e.preventDefault(); openSettings(); return; }
    if (e.shiftKey && (e.key === '[' || e.key === '{')) {
      e.preventDefault();
      captureActiveTabSnapshot();
      tabManager.activateAdjacentTab(-1);
      mountActiveTabIntoEditors();
      return;
    }
    if (e.shiftKey && (e.key === ']' || e.key === '}')) {
      e.preventDefault();
      captureActiveTabSnapshot();
      tabManager.activateAdjacentTab(1);
      mountActiveTabIntoEditors();
      return;
    }
    if (!e.shiftKey && !e.altKey && e.key === '[') {
      e.preventDefault();
      navigateTabHistory('back');
      return;
    }
    if (!e.shiftKey && !e.altKey && e.key === ']') {
      e.preventDefault();
      navigateTabHistory('forward');
      return;
    }
  }

  if (k === 'f' && !e.shiftKey) {
    e.preventDefault();
    findBarEl.classList.remove('hidden');
    recomputeFindMatches();
    findInput.focus();
    findInput.select();
  } else if (k === 'f' && e.shiftKey) { e.preventDefault(); document.getElementById('btn-focus')!.click(); }
  else if (k === 'l' && e.shiftKey) { e.preventDefault(); document.getElementById('btn-sidebar')!.click(); }
  else if (k === 'o' && e.shiftKey) { e.preventDefault(); toggleProjectPop(); }
  else if (k === 'k' && e.shiftKey) { e.preventDefault(); focusProjectSearch(); }
  else if (k === 'j' && e.shiftKey) { e.preventDefault(); void revealActiveFileInTree(); }
  else if (k === 'a' && e.shiftKey) { e.preventDefault(); document.getElementById('btn-copilot')!.click(); }
  else if (k === 'r' && e.shiftKey) { e.preventDefault(); applyAnnotation('red'); }
  else if (k === 'b' && e.shiftKey) { e.preventDefault(); applyAnnotation('blue'); }
  else if (k === 'h' && e.shiftKey) { e.preventDefault(); applyAnnotation('yellow'); }
  else if (k === 'u' && e.shiftKey) { e.preventDefault(); applyAnnotation('underline'); }
  else if (k === 'm' && e.shiftKey) { e.preventDefault(); openAnnotationComposer('comment'); }
  else if (k === 't' && e.shiftKey) { e.preventDefault(); openAnnotationComposer('tag'); }
  else if (k === 'e' && e.shiftKey) { e.preventDefault(); applyAnnotation('explain'); }
  else if (k === 'c' && e.shiftKey) {
    const mdSel = getSelectedCleanMarkdown();
    if (mdSel) {
      e.preventDefault();
      const st = computeTextStats(mdSel);
      void copyTextWithFeedback(mdSel, `已复制为 Markdown（${st.nonSpaceChars} 字）`);
    }
  }
  else if (k === 'd' && !e.shiftKey) { e.preventDefault(); applyAnnotation('bookmark'); }
});

// ── Native Lifecycle, Drag-and-Drop & Window Close Protection ──
onNativeEvent('openFile', (payload) => {
  const { path } = payload as { path: string };
  if (path) void openFileAtPath(path, true);
});

onNativeEvent('openFolder', (payload) => {
  const { path } = payload as { path: string };
  if (path) void openFolderAsProject(path);
});

onNativeEvent('dragHover', (payload) => {
  const { active } = payload as { active?: boolean };
  dropOverlayEl.classList.toggle('hidden', !active);
});

onNativeEvent('dropImage', (payload) => {
  const { path } = payload as { path: string };
  if (!path) return;
  const tab = tabManager.getActiveTab();
  if (tab.format !== 'markdown') {
    showToast('请先切换到 Markdown 标签页再拖入图片');
    return;
  }
  void (async () => {
    try {
      const imported = await invokeNative<{ relPath?: string; isDraft?: boolean }>('importExternalImage', {
        sourcePath: path,
        dir: tab.dirPath || ''
      });
      if (imported?.relPath) {
        insertImageMarkdownIntoActiveEditor(imported.relPath);
        showToast(
          imported.isDraft
            ? '拖入图片已暂存至草稿库（首次保存文档时自动迁入 ./assets/）'
            : `图片已拷入并插入：${imported.relPath}`
        );
      }
    } catch (err) {
      showToast(`导入图片失败：${err instanceof Error ? err.message : String(err)}`);
    }
  })();
});

// HTML5 File Drag & Drop fallback for browser / Vite mode (supports both docs & images!)
window.addEventListener('dragover', (e) => {
  if (e.dataTransfer?.types?.includes('Files')) {
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
    if (!isNative()) dropOverlayEl.classList.remove('hidden');
  }
});
window.addEventListener('dragleave', (e) => {
  if (!e.relatedTarget) dropOverlayEl.classList.add('hidden');
});
window.addEventListener('drop', async (e) => {
  dropOverlayEl.classList.add('hidden');
  if (isNative()) return; // Handled natively with full disk paths by MarkLiteWebView
  const files = e.dataTransfer?.files;
  if (!files || !files.length) return;
  e.preventDefault();
  for (const file of Array.from(files)) {
    if (file.type.startsWith('image/') || /\.(png|jpe?g|gif|webp|svg|bmp|avif)$/i.test(file.name)) {
      const tab = tabManager.getActiveTab();
      if (tab.format === 'markdown') {
        await handleImageFilePasteOrBlob(file, tab.dirPath || '');
      }
      continue;
    }
    const fmt = detectDocFormat(file.name);
    if (fmt === 'unsupported') {
      showToast(`暂不支持该格式：${file.name}`);
      continue;
    }
    const text = await file.text();
    captureActiveTabSnapshot();
    tabManager.createNewTab({ format: fmt, title: file.name, rawContent: text });
    mountActiveTabIntoEditors();
  }
  scheduleSessionPersist();
});

function handleSelectAllAction() {
  const activeEl = document.activeElement as HTMLElement | null;
  if (activeEl instanceof HTMLInputElement || activeEl instanceof HTMLTextAreaElement) {
    activeEl.select();
    return;
  }

  const tab = tabManager.getActiveTab();
  const isRichMd = tab.format === 'markdown' && !tab.isSourceMode;
  const modalOpen =
    !settingsModalEl.classList.contains('hidden') ||
    !historyModalEl.classList.contains('hidden') ||
    !updateModalEl.classList.contains('hidden');

  if (isRichMd && !modalOpen && (editor.isFocused || (activeEl !== null && editorMount.contains(activeEl)))) {
    editor.commands.smartSelectAll();
    return;
  }

  if (isRichMd && !modalOpen && (!activeEl || activeEl === document.body || scrollerEl.contains(activeEl))) {
    editor.chain().focus().smartSelectAll().run();
    return;
  }

  if (
    isCodeHighlightMode &&
    !codePreviewEl.classList.contains('hidden') &&
    !modalOpen &&
    (!activeEl || activeEl === document.body || codeWorkspaceEl.contains(activeEl))
  ) {
    const sel = window.getSelection();
    if (sel) {
      const range = document.createRange();
      range.selectNodeContents(codePreviewBodyEl);
      sel.removeAllRanges();
      sel.addRange(range);
      return;
    }
  }

  document.execCommand('selectAll');
}

onNativeEvent('menuAction', (payload) => {
  const { action } = payload as { action: string };
  if (action === 'selectAll') handleSelectAllAction();
  else if (action === 'save') void saveCurrentFile();
  else if (action === 'history') void openHistoryModal();
  else if (action === 'open') document.getElementById('btn-open')!.click();
  else if (action === 'new' || action === 'newTab') createNewDocumentTab('markdown');
  else if (action === 'closeTab') {
    const tabs = tabManager.getTabs();
    const active = tabManager.getActiveTab();
    if (tabs.length === 1 && !active.filePath && !active.isDirty) {
      void handleWindowCloseRequest();
    } else {
      void requestCloseTab(active.id);
    }
  } else if (action === 'prevTab') {
    captureActiveTabSnapshot();
    tabManager.activateAdjacentTab(-1);
    mountActiveTabIntoEditors();
    scheduleSessionPersist();
  } else if (action === 'nextTab') {
    captureActiveTabSnapshot();
    tabManager.activateAdjacentTab(1);
    mountActiveTabIntoEditors();
    scheduleSessionPersist();
  } else if (action === 'navBack') {
    navigateTabHistory('back');
  } else if (action === 'navForward') {
    navigateTabHistory('forward');
  } else if (action === 'toggleSource') toggleSourceMode();
  else if (action === 'settings') openSettings();
  else if (action === 'checkForUpdates') void checkForUpdates(true);
  else if (action === 'exportPDF') document.getElementById('btn-do-export-pdf')!.click();
});

async function handleWindowCloseRequest() {
  captureActiveTabSnapshot();
  // Flush any dirty disk-backed tabs
  for (const t of tabManager.getTabs()) {
    if (t.filePath && t.isDirty) {
      if (t.format !== 'json' || validateJsonContent(t.content).valid) {
        await saveTabToDisk(t, true).catch(() => {});
      }
    }
  }
  // Persist full workspace session (every project, including untitled drafts!) so nothing is lost on reopen
  await persistWorkspaceSession().catch(() => {});
  await invokeNative('confirmCloseWindow').catch(() => {});
}

onNativeEvent('requestWindowClose', () => {
  void handleWindowCloseRequest();
});

/**
 * Rebuild TabSessions from persisted entries: disk-backed tabs are re-read from disk (fresh content),
 * while untitled drafts and unsaved disk edits (e.g. mid-edit invalid JSON) are restored from their draft.
 */
async function restoreTabsFromEntries(entries: PersistedTabEntry[]): Promise<TabSession[]> {
  const restoredTabs: TabSession[] = [];
  for (const entry of entries) {
    if (entry.filePath && entry.isDirty && entry.draftContent !== undefined) {
      restoredTabs.push(tabManager.createDraftTabFromPersisted(entry));
      continue;
    }
    if (entry.filePath) {
      // A help book has no text to re-read: it is opened again as a view-only tab.
      if (detectDocFormat(entry.filePath) === 'chm') {
        // The book takes the usual way in, which may have it take over the untouched welcome tab.
        // So "newly opened" is told by the path, not by the tab id.
        const openedBefore = Boolean(tabManager.findTabByPath(entry.filePath));
        if (await openChmFile(entry.filePath, false, { restoring: true })) {
          const opened = tabManager.findTabByPath(entry.filePath);
          if (opened && !openedBefore) restoredTabs.push(opened);
        }
        continue;
      }
      try {
        const res = await invokeNative<{ content: string; name: string; dir: string }>('readFile', {
          path: entry.filePath
        });
        const fmt = detectDocFormat(entry.filePath);
        if (fmt === 'unsupported') continue;

        let sidecarItems: AnnotationItem[] | undefined;
        const useInline = supportsInlineAnnotationComment(fmt) && config.annotationStorage === 'inline_comment';
        if (!useInline) {
          const side = await invokeNative<{ items?: AnnotationItem[] }>('loadSidecarAnnotations', {
            path: entry.filePath
          }).catch(() => ({ items: [] }));
          sidecarItems = Array.isArray(side.items) ? side.items : [];
        }
        const tempMgr = new TabManager('');
        const opened = tempMgr.openOrActivateFile({
          filePath: entry.filePath,
          dirPath: res.dir,
          title: res.name,
          rawContent: res.content,
          annotationStorage: useInline ? 'inline_comment' : 'sidecar',
          sidecarItems
        });
        restoredTabs.push({
          ...opened.tab,
          isSourceMode: Boolean(entry.isSourceMode),
          ...(entry.autoCreated ? { autoCreated: true } : {})
        });
      } catch {
        // File was deleted or moved outside MarkLite: skip silently unless draftContent exists
        if (entry.draftContent !== undefined) {
          restoredTabs.push(tabManager.createDraftTabFromPersisted(entry));
        }
      }
    } else if (entry.draftContent !== undefined) {
      restoredTabs.push(tabManager.createDraftTabFromPersisted(entry));
    }
  }
  return restoredTabs;
}

/** Replace the live TabManager with the active workspace key's persisted session. */
async function hydrateActiveWorkspace() {
  const entry = workspace.getSession(workspace.activeKey);
  const proj = activeProject();
  tabManager = new TabManager(WELCOME_MD);
  expandedDirs = new Set(entry?.expandedDirs ?? []);
  currentDirPath = entry?.lastDirPath ?? proj?.rootPath ?? null;
  looseTreeRoot = proj ? null : currentDirPath;
  treeChildrenCache.clear();
  if (entry && entry.tabs.length) {
    try {
      const restored = await restoreTabsFromEntries(entry.tabs);
      if (restored.length) tabManager.replaceAllWithRestoredTabs(restored, entry.activeIndex ?? 0);
    } catch {
      // Ignore corrupt session and keep welcome tab
    }
  }
}

async function loadWorkspaceState() {
  try {
    projects = sanitizeProjects(await invokeNative<unknown>('loadProjects'));
  } catch {
    projects = [];
  }
  try {
    const raw = await invokeNative<unknown>('loadSession');
    const migrated = migrateWorkspaceSession(raw, projects.map(p => p.id));
    workspace.setActive(migrated.activeKey);
    for (const [key, entry] of Object.entries(migrated.sessions)) workspace.setSession(key, entry);
  } catch {
    // keep empty workspace
  }
}

function saveProjectRegistry(): Promise<unknown> {
  return invokeNative('saveProjects', { registry: toRegistryFile(projects) }).catch(() => {});
}

// ── Project Switching ──
async function switchProject(key: string) {
  if (isSwitchingProject || key === workspace.activeKey) return;
  if (key !== LOOSE_KEY && !projects.some(p => p.id === key)) return;
  isSwitchingProject = true;
  try {
    if (sessionSaveTimer) {
      window.clearTimeout(sessionSaveTimer);
      sessionSaveTimer = null;
    }
    captureActiveTabSnapshot();
    // Flush disk-backed edits now; untitled drafts (and invalid JSON) travel inside the persisted session
    for (const t of tabManager.getTabs()) {
      clearAutoSaveTimer(t.id);
      if (t.filePath && t.isDirty && (t.format !== 'json' || validateJsonContent(t.content).valid)) {
        await saveTabToDisk(t, true).catch(() => false);
      }
    }
    captureActiveSessionIntoWorkspace();

    workspace.setActive(key);
    if (key !== LOOSE_KEY) {
      projects = touchProject(projects, key, Date.now());
      void saveProjectRegistry();
    }
    pendingTreeEdit = null;
    treeSelectedDir = null;
    await hydrateActiveWorkspace();
    mountActiveTabIntoEditors();
    renderProjectBar();
    syncProjectWatchAndSearch();
    await refreshFileTree().catch(() => {});
  } finally {
    isSwitchingProject = false;
  }
  await persistWorkspaceSession().catch(() => {});
  showToast(`已切换到「${activeProject()?.name ?? '未归属文件'}」`);
}

function revealFilesPane() {
  sidebarEl.classList.remove('collapsed');
  document.getElementById('btn-sidebar')!.classList.add('active');
  document.querySelector<HTMLButtonElement>('[data-side-tab="files"]')?.click();
}

async function openFolderAsProject(path: string) {
  const res = upsertProject(projects, path, Date.now());
  projects = res.projects;
  await saveProjectRegistry();
  revealFilesPane();
  if (res.project.id === workspace.activeKey) {
    renderProjectBar();
    await refreshFileTree().catch(() => {});
    return;
  }
  await switchProject(res.project.id);
}

async function removeProjectById(id: string) {
  if (workspace.activeKey === id) await switchProject(LOOSE_KEY);
  if (workspace.activeKey === id) return; // switch was blocked
  projects = removeProject(projects, id);
  workspace.removeSession(id);
  await saveProjectRegistry();
  await persistWorkspaceSession().catch(() => {});
  renderProjectBar();
}

function countUnsavedDraftsForProject(id: string): number {
  if (id === workspace.activeKey) {
    captureActiveTabSnapshot();
    return tabManager.hasUnsavedUntitledTabs().length;
  }
  return workspace.countUnsavedDrafts(id);
}

// ── Project Bar & Switcher Popover ──
const projectPopEl = document.getElementById('ml-project-pop')!;
const projectSwitchBtn = document.getElementById('btn-project-switch')!;

function renderProjectBar() {
  const proj = activeProject();
  const nameEl = document.getElementById('project-name')!;
  nameEl.textContent = proj ? proj.name : '未归属文件';
  projectSwitchBtn.title = proj ? `${proj.rootPath}\n切换项目 (⌘⇧O)` : '切换项目 (⌘⇧O)';
  if (!projectPopEl.classList.contains('hidden')) renderProjectPop();
}

function makeIconButton(text: string, title: string, onClick: () => void): HTMLButtonElement {
  const btn = document.createElement('button');
  btn.className = 'ml-project-act';
  btn.textContent = text;
  btn.title = title;
  btn.addEventListener('click', (e) => {
    e.stopPropagation();
    onClick();
  });
  return btn;
}

function beginRenameProject(row: HTMLElement, proj: ProjectEntry) {
  const nameEl = row.querySelector<HTMLElement>('.ml-project-row-name');
  if (!nameEl) return;
  const input = document.createElement('input');
  input.className = 'ml-project-rename';
  input.value = proj.name;
  let done = false;
  const commit = (save: boolean) => {
    if (done) return;
    done = true;
    if (save) {
      projects = renameProject(projects, proj.id, input.value);
      void saveProjectRegistry();
      if (proj.id === workspace.activeKey) {
        updatePathBreadcrumb(tabManager.getActiveTab());
        void refreshFileTree(null, { keepCache: true });
      }
    }
    renderProjectBar();
  };
  input.addEventListener('click', e => e.stopPropagation());
  input.addEventListener('keydown', (e) => {
    e.stopPropagation();
    if (e.key === 'Enter') commit(true);
    else if (e.key === 'Escape') commit(false);
  });
  input.addEventListener('blur', () => commit(true));
  nameEl.replaceWith(input);
  input.focus();
  input.select();
}

function renderProjectPop() {
  const items: HTMLElement[] = [];
  const head = document.createElement('div');
  head.className = 'ml-project-pop-hd';
  head.textContent = '项目';
  items.push(head);

  const sorted = sortProjects(projects);
  if (!sorted.length) {
    items.push(Object.assign(document.createElement('div'), {
      className: 'ml-project-empty',
      textContent: '还没有项目：添加一个文件夹，或把文件夹拖进窗口'
    }));
  }
  for (const proj of sorted) {
    const row = document.createElement('div');
    row.className = 'ml-project-row';
    row.classList.toggle('active', proj.id === workspace.activeKey);
    row.dataset.projectId = proj.id;
    row.title = proj.rootPath;

    const main = document.createElement('div');
    main.className = 'ml-project-row-main';
    const name = document.createElement('div');
    name.className = 'ml-project-row-name';
    name.textContent = `${proj.pinned ? '★ ' : ''}${proj.name}`;
    const sub = document.createElement('div');
    sub.className = 'ml-project-row-path';
    sub.textContent = formatShortDirPath(proj.rootPath);
    main.append(name, sub);

    const acts = document.createElement('div');
    acts.className = 'ml-project-acts';
    acts.append(
      makeIconButton(proj.pinned ? '★' : '☆', proj.pinned ? '取消置顶' : '置顶', () => {
        projects = togglePinProject(projects, proj.id);
        void saveProjectRegistry();
        renderProjectPop();
      }),
      makeIconButton('✎', '改名（只改显示名，不改文件夹）', () => beginRenameProject(row, proj))
    );
    const removeBtn = makeIconButton('✕', '从列表移除（不删除磁盘文件）', () => {
      const drafts = countUnsavedDraftsForProject(proj.id);
      if (drafts > 0 && removeBtn.dataset.armed !== '1') {
        removeBtn.dataset.armed = '1';
        removeBtn.textContent = `丢弃 ${drafts} 个草稿并移除？`;
        removeBtn.classList.add('armed');
        return;
      }
      void removeProjectById(proj.id);
    });
    removeBtn.classList.add('danger');
    acts.append(removeBtn);

    row.append(main, acts);
    row.addEventListener('click', () => {
      closeProjectPop();
      void switchProject(proj.id);
    });
    items.push(row);
  }

  items.push(Object.assign(document.createElement('div'), { className: 'ml-ctx-div' }));
  const loose = document.createElement('button');
  loose.className = 'ml-ctx-item';
  loose.classList.toggle('active', workspace.activeKey === LOOSE_KEY);
  loose.dataset.projectId = LOOSE_KEY;
  loose.textContent = `${workspace.activeKey === LOOSE_KEY ? '✓ ' : ''}📄 未归属文件`;
  loose.addEventListener('click', () => {
    closeProjectPop();
    void switchProject(LOOSE_KEY);
  });
  const add = document.createElement('button');
  add.className = 'ml-ctx-item';
  add.id = 'btn-project-add';
  add.textContent = '＋ 添加项目文件夹…';
  add.addEventListener('click', async () => {
    closeProjectPop();
    const res = await invokeNative<{ path?: string }>('openFolderDialog');
    if (res?.path) await openFolderAsProject(res.path);
  });
  items.push(loose, add);
  projectPopEl.replaceChildren(...items);
}

function openProjectPop() {
  const rect = projectSwitchBtn.getBoundingClientRect();
  projectPopEl.style.left = `${Math.max(8, rect.left)}px`;
  projectPopEl.style.top = `${rect.bottom + 4}px`;
  projectPopEl.style.width = `${Math.max(rect.width, 280)}px`;
  renderProjectPop();
  projectPopEl.classList.remove('hidden');
  syncPopOpenClass();
}

function closeProjectPop() {
  projectPopEl.classList.add('hidden');
  syncPopOpenClass();
}

function toggleProjectPop() {
  if (projectPopEl.classList.contains('hidden')) {
    sidebarEl.classList.remove('collapsed');
    document.getElementById('btn-sidebar')!.classList.add('active');
    openProjectPop();
  } else {
    closeProjectPop();
  }
}

projectSwitchBtn.addEventListener('pointerdown', () => {
  if (projectPopEl.classList.contains('hidden')) {
    appEl.classList.add('pop-open');
    void htmlWorkspaceEl.offsetHeight;
  }
});
projectSwitchBtn.addEventListener('click', (e) => {
  e.stopPropagation();
  toggleProjectPop();
});

// ── Click Below the Last Block Enters the Body ──
// A heading-only document (e.g. a freshly created file) has no paragraph to click into:
// clicking the empty space under the last block appends one and puts the caret there.
// The document is only changed on this explicit click, never when a file is opened.
function placeCaretInTrailingParagraph() {
  const { state } = editor;
  const last = state.doc.lastChild;
  if (last && last.type.name === 'paragraph' && last.content.size === 0) {
    editor.chain().focus().setTextSelection(state.doc.content.size - 1).run();
    return;
  }
  editor
    .chain()
    .focus()
    .command(({ tr }) => {
      tr.insert(tr.doc.content.size, state.schema.nodes.paragraph.create());
      tr.setSelection(TextSelection.create(tr.doc, tr.doc.content.size - 1));
      tr.setMeta(TRAILING_PARAGRAPH_META, true);
      return true;
    })
    .run();
}

scrollerEl.addEventListener(
  'mousedown',
  (e) => {
    const tab = tabManager.getActiveTab();
    if (e.button !== 0 || tab.format !== 'markdown' || tab.isSourceMode) return;
    const target = e.target as HTMLElement;
    if (target.closest('button, a, input, textarea, select, .ml-fm-card, .ml-find-bar, .ml-code-toolbar')) return;
    const root = editor.view.dom as HTMLElement;
    const lastBlock = root.lastElementChild as HTMLElement | null;
    const bottom = (lastBlock ?? root).getBoundingClientRect().bottom;
    if (e.clientY <= bottom) return; // a click on content keeps ProseMirror's native behaviour
    e.preventDefault();
    e.stopPropagation();
    placeCaretInTrailingParagraph();
  },
  true
);

// ── Project Full-Text Search & FS Auto-Refresh (P2) ──
const searchInputEl = document.getElementById('project-search-input') as HTMLInputElement;
const searchStatusEl = document.getElementById('project-search-status')!;
const searchResultsEl = document.getElementById('project-search-results')!;
const searchCaseBtn = document.getElementById('btn-search-case')!;
let searchCaseSensitive = false;
let searchSeq = 0;
let searchTimer: number | null = null;
let fsChangeTimer: number | null = null;

function scheduleProjectSearch(delay = 250) {
  if (searchTimer) window.clearTimeout(searchTimer);
  searchTimer = window.setTimeout(() => {
    searchTimer = null;
    void runProjectSearch();
  }, delay);
}

async function runProjectSearch() {
  const seq = ++searchSeq;
  const proj = activeProject();
  const query = searchInputEl.value;
  if (!proj) {
    searchResultsEl.replaceChildren();
    searchStatusEl.textContent = '请先打开项目：拖入文件夹，或在顶部项目菜单中添加';
    return;
  }
  if (!query.trim()) {
    searchResultsEl.replaceChildren();
    searchStatusEl.textContent = '';
    return;
  }
  const caseSensitive = searchCaseSensitive;
  searchStatusEl.textContent = '搜索中…';
  try {
    const res = await invokeNative<{ matches?: SearchHit[]; fileCount?: number; truncated?: boolean }>('searchProject', {
      root: proj.rootPath,
      query,
      caseSensitive,
      exts: editableExtensions(),
      ignoredDirs: [...IGNORED_DIR_NAMES],
      limits: SEARCH_LIMITS
    });
    if (seq !== searchSeq) return; // a newer search superseded this one
    renderSearchResults(proj.rootPath, query, caseSensitive, res.matches ?? [], res.fileCount ?? 0, Boolean(res.truncated));
  } catch (e) {
    if (seq !== searchSeq) return;
    searchResultsEl.replaceChildren();
    searchStatusEl.textContent = `搜索失败：${errorText(e)}`;
  }
}

function renderSearchResults(root: string, query: string, caseSensitive: boolean, hits: SearchHit[], fileCount: number, truncated: boolean) {
  if (!hits.length) {
    searchResultsEl.replaceChildren();
    searchStatusEl.textContent = '没有找到匹配内容';
    return;
  }
  searchStatusEl.textContent =
    `${fileCount} 个文件中共 ${hits.length} 处匹配` + (truncated ? `（结果过多，仅显示前 ${hits.length} 处）` : '');
  const nodes: HTMLElement[] = [];
  for (const group of groupSearchHits(hits, root)) {
    const head = document.createElement('div');
    head.className = 'ml-search-file';
    head.title = group.path;
    const name = Object.assign(document.createElement('span'), {
      className: 'ml-search-file-path',
      textContent: `${fileIconFor(group.relPath)} ${group.relPath}`
    });
    const count = Object.assign(document.createElement('span'), {
      className: 'ml-search-count',
      textContent: String(group.hits.length)
    });
    head.append(name, count);
    nodes.push(head);

    for (const hit of group.hits) {
      const row = document.createElement('div');
      row.className = 'ml-search-hit';
      row.dataset.path = hit.path;
      row.dataset.line = String(hit.line);
      const p = buildPreview(hit.text, hit.column, hit.length);
      const snippet = document.createElement('span');
      snippet.className = 'ml-search-snippet';
      // Text nodes only: file content never reaches innerHTML
      snippet.append(
        document.createTextNode(`${p.leadingEllipsis ? '…' : ''}${p.before}`),
        Object.assign(document.createElement('mark'), { textContent: p.match }),
        document.createTextNode(`${p.after}${p.trailingEllipsis ? '…' : ''}`)
      );
      row.append(Object.assign(document.createElement('span'), { className: 'ml-search-line', textContent: String(hit.line) }), snippet);
      row.addEventListener('click', () => void openSearchHit(hit, query, caseSensitive));
      nodes.push(row);
    }
  }
  searchResultsEl.replaceChildren(...nodes);
}

async function openSearchHit(hit: SearchHit, query: string, caseSensitive: boolean) {
  const ok = await openFileAtPath(hit.path);
  const tab = tabManager.getActiveTab();
  if (!ok || tab.filePath !== hit.path) return;
  // Pre-fill the find bar so the user can keep stepping through matches in this file
  findBarEl.classList.remove('hidden');
  findInput.value = query;
  recomputeFindMatches();

  if (tab.format === 'markdown' && !tab.isSourceMode) {
    // Rich mode has no line mapping: select the N-th rendered occurrence (approximate by design)
    const sel = window.getSelection();
    const range = document.createRange();
    range.setStart(editor.view.dom, 0);
    range.collapse(true);
    sel?.removeAllRanges();
    sel?.addRange(range);
    const winFind = window as unknown as { find?: (s: string, cs?: boolean, back?: boolean, wrap?: boolean) => boolean };
    for (let i = 0; i <= hit.occurrence; i++) {
      if (!winFind.find?.(query, caseSensitive, false, false)) break;
    }
    syncFindCounter(Math.min(hit.occurrence, findMatches.length - 1));
  } else {
    const ta = tab.format === 'markdown' ? sourceEditor : codeEditor;
    if (isCodeHighlightMode) toggleCodeHighlightPreview();
    const start = offsetOfLineColumn(ta.value, hit.line, hit.column);
    ta.focus();
    ta.setSelectionRange(start, start + hit.length);
    syncFindCounter(findMatches.findIndex(m => m.start === start));
    // Scroll the selected line to roughly the upper third of the viewport
    const lineHeight = parseFloat(getComputedStyle(ta).lineHeight) || 20;
    scrollerEl.scrollTop = Math.max(0, ta.offsetTop + (hit.line - 1) * lineHeight - scrollerEl.clientHeight / 3);
  }
}

/** Keep the find bar's "n/total" counter in step with the match a search hit jumped to. */
function syncFindCounter(idx: number) {
  if (idx < 0 || idx >= findMatches.length) return;
  findActiveIdx = idx;
  findStatEl.textContent = `${idx + 1}/${findMatches.length}`;
}

function focusProjectSearch() {
  sidebarEl.classList.remove('collapsed');
  document.getElementById('btn-sidebar')!.classList.add('active');
  document.querySelector<HTMLButtonElement>('[data-side-tab="search"]')?.click();
  searchInputEl.focus();
  searchInputEl.select();
  if (!activeProject()) void runProjectSearch();
}

/** Point the native watcher at the active project and reset search results for it. */
function syncProjectWatchAndSearch() {
  const proj = activeProject();
  if (proj) invokeNative('watchProject', { root: proj.rootPath }).catch(() => {});
  else invokeNative('unwatchProject').catch(() => {});
  searchResultsEl.replaceChildren();
  searchStatusEl.textContent = '';
  if (searchInputEl.value.trim() || !proj) scheduleProjectSearch(0);
}

searchInputEl.addEventListener('input', () => scheduleProjectSearch());
searchInputEl.addEventListener('keydown', (e) => {
  e.stopPropagation();
  if (e.key === 'Enter' && !e.isComposing) {
    e.preventDefault();
    scheduleProjectSearch(0);
  } else if (e.key === 'Escape') {
    searchInputEl.blur();
  }
});
searchCaseBtn.addEventListener('click', () => {
  searchCaseSensitive = !searchCaseSensitive;
  searchCaseBtn.classList.toggle('active', searchCaseSensitive);
  scheduleProjectSearch(0);
});

onNativeEvent('fsChanged', (payload) => {
  const proj = activeProject();
  const { root, paths } = payload as { root?: string; paths?: string[] };
  // Ignore events from a previously watched project and changes under ignored/hidden directories
  if (!proj || root !== proj.rootPath || !(paths ?? []).some(isRelevantFsChange)) return;
  if (fsChangeTimer) window.clearTimeout(fsChangeTimer);
  fsChangeTimer = window.setTimeout(() => {
    fsChangeTimer = null;
    if (isSwitchingProject || activeProject()?.id !== proj.id) return;
    void refreshFileTree().catch(() => {});
    // Another program may have edited the open file: its modification time follows
    const active = tabManager.getActiveTab();
    if (active.filePath && config.showDocTimes !== false) void refreshDocTimes(active);
  }, 250);
});

// ── Bootstrap ──
(async () => {
  try {
    const loaded = await invokeNative<AppConfig>('loadConfig');
    if (loaded && Array.isArray(loaded.providers)) {
      config = { ...DEFAULT_CONFIG, ...loaded };
    }
  } catch { /* use defaults */ }

  await loadWorkspaceState();
  await hydrateActiveWorkspace();
  applyConfigToUI();
  mountActiveTabIntoEditors();
  renderProjectBar();
  syncProjectWatchAndSearch();
  if (activeProject() || looseTreeRoot) {
    void refreshFileTree().catch(() => {});
  }
  invokeNative('ready').catch(() => {});
  invokeNative<{ version?: string }>('getAppVersion')
    .then((res) => {
      if (res?.version) appVersion = normalizeVersion(res.version);
    })
    .catch(() => {});
  if (isNative() && config.autoCheckUpdates !== false) {
    window.setTimeout(() => {
      if (config.autoCheckUpdates !== false) {
        void checkForUpdates(false);
      }
    }, 3500);
  }
})();
