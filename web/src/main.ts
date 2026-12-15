import './styles/macos-native.css';
import './styles/typora-themes.css';
import 'katex/dist/katex.min.css';

import { Editor } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import Table from '@tiptap/extension-table';
import TableRow from '@tiptap/extension-table-row';
import TableCell from '@tiptap/extension-table-cell';
import TableHeader from '@tiptap/extension-table-header';
import TaskList from '@tiptap/extension-task-list';
import TaskItem from '@tiptap/extension-task-item';
import Link from '@tiptap/extension-link';
import Image from '@tiptap/extension-image';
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
  AnnotationMark,
  buildRevisePrompt,
  extractAnnotationsFromMarkdown,
  restoreAnnotationsInEditor,
  serializeAnnotationsToMarkdown,
  styleColorHex,
  styleLabel,
  type AnnotationItem,
  type AnnotationStyle
} from './editor/Annotations';
import {
  extractFrontmatter,
  renderFrontmatterCard,
  serializeFrontmatter
} from './editor/Frontmatter';
import {
  AiMarkdownCompatExtension,
  formatShortDirPath,
  protectPseudoXmlTags
} from './editor/AiMarkdownCompat';
import { cancelStream, resolveProvider, streamChat } from './ai/AiService';
import { renderSettingsModal } from './ai/ConfigModal';

const lowlight = createLowlight(common);
mermaid.initialize({ startOnLoad: false, theme: 'default', securityLevel: 'loose' });

const WELCOME_MD = `# 欢迎使用 MarkLite

> 轻量、极速、贴合 macOS 原生美学的类 Typora Markdown 编辑器，内置多模型 AI 定制能力与零侵入划词批注。

## 1. 常用快捷键

- **保存 / 打开 / 新建**：\`⌘S\` / \`⌘O\` / \`⌘N\`
- **源码模式切换**：\`⌘/\`（与 Typora 一致）
- **专注模式 / 查找替换**：\`⌘⇧F\` / \`⌘F\`
- **零挤压划词批注**：选中文字后 **右键** 或按 \`⌘⇧R\` 标红、\`⌘⇧H\` 高亮、\`⌘⇧M\` 写评论、\`⌘D\` 加书签、\`⌘⇧E\` 让 AI 生成解释
- **AI 定制指令**：选中数据或段落后右键选择自定义 AI 指令，或按 \`⌘⇧A\` 打开右侧 **文档 Copilot**

## 2. 示例数据表格（可试试选中后右键 → 📊 总结选中数据）

| 指标模块 | 优化前 | 优化后 | 变化幅度 |
| --- | --- | --- | --- |
| 内存占用 | 320 MB | 54 MB | -83.1% |
| 启动耗时 | 1,100 ms | 160 ms | -85.5% |
| 安装包体积 | 102 MB | 4.6 MB | -95.5% |

## 3. 代码高亮、任务列表与图表

- [x] macOS 原生毛玻璃侧边栏与一体化标题栏
- [x] Typora GitHub 浅色 / Night 深色双主题
- [x] 单文件尾部隐藏注释落盘批注（GitHub/Typora 打开 0 污染）
- [ ] 点击右上角 ⚙ 设置你的 DeepSeek / Ollama / OpenAI 模型 Key

\`\`\`typescript
// 支持 100+ 语言语法高亮
export function greet(name: string): string {
  return \`Hello, \${name} — ready for distraction-free writing.\`;
}
\`\`\`
`;

// ── Global State ──
let config: AppConfig = { ...DEFAULT_CONFIG };
let currentFilePath: string | null = null;
let currentDirPath: string | null = null;
let isDirty = false;
let isSourceMode = false;
let currentFrontmatter: string | null = null;
let annotations: AnnotationItem[] = [];
let activeStreamId: string | null = null;
let lastAiOutput = '';
let lastSelectionRange: { from: number; to: number } | null = null;
let settingsTab: 'providers' | 'presets' | 'general' = 'providers';
let autoSaveTimer: number | null = null;

// ── DOM References ──
const appEl = document.getElementById('app')!;
const docDirCrumbEl = document.getElementById('doc-dir-crumb')!;
const docTitleEl = document.getElementById('doc-title')!;
const copyPathBtnEl = document.getElementById('btn-copy-path')!;
const dirtyDotEl = document.getElementById('doc-dirty-dot')!;
const sidebarEl = document.getElementById('ml-sidebar')!;
const copilotEl = document.getElementById('ml-copilot')!;
const frontmatterHost = document.getElementById('ml-frontmatter-host')!;
const editorMount = document.getElementById('ml-editor-mount')!;
const sourceEditor = document.getElementById('ml-source-editor') as HTMLTextAreaElement;
const tableBarEl = document.getElementById('ml-table-bar')!;
const ctxMenuEl = document.getElementById('ml-ctx-menu')!;
const annPopEl = document.getElementById('ml-ann-pop')!;
const composerEl = document.getElementById('ml-ann-composer')!;
const composerInputEl = document.getElementById('ml-comp-input') as HTMLTextAreaElement;
let composerState: { mode: 'comment' | 'tag'; from: number; to: number } | null = null;
const diffCardEl = document.getElementById('ml-diff-card')!;
const diffTitleEl = document.getElementById('diff-title')!;
const diffBadgeEl = document.getElementById('diff-model-badge')!;
const diffBodyEl = document.getElementById('diff-body')!;
const settingsModalEl = document.getElementById('ml-settings-modal')!;
const settingsBodyEl = document.getElementById('settings-body')!;
const exportPopEl = document.getElementById('ml-export-pop')!;
const toastEl = document.getElementById('ml-toast')!;

function showToast(msg: string) {
  toastEl.textContent = msg;
  toastEl.classList.remove('hidden');
  window.clearTimeout((toastEl as unknown as { _t?: number })._t);
  (toastEl as unknown as { _t?: number })._t = window.setTimeout(() => {
    toastEl.classList.add('hidden');
  }, 2200);
}

// ── TipTap ProseMirror Editor ──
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
    Image.configure({ inline: false, allowBase64: true }),
    Placeholder.configure({ placeholder: '开始写作，或输入 / 唤起快捷块与 AI 指令...' }),
    AnnotationMark,
    AiMarkdownCompatExtension,
    Markdown.configure({
      html: true,
      tightLists: true,
      bulletListMarker: '-',
      transformPastedText: true,
      transformCopiedText: true
    })
  ],
  content: WELCOME_MD,
  onUpdate: () => {
    setDirty(true);
    updateStatsAndOutline();
    scheduleDiagramRender();
  },
  onSelectionUpdate: () => {
    updateFocusBlock();
    tableBarEl.classList.toggle('hidden', !editor.isActive('table'));
  }
});

function getCleanMarkdown(): string {
  if (isSourceMode) return sourceEditor.value;
  const storage = editor.storage as unknown as { markdown?: { getMarkdown: () => string } };
  const body = storage.markdown ? storage.markdown.getMarkdown() : editor.getText();
  return serializeFrontmatter(currentFrontmatter, body);
}

function syncFrontmatterUI() {
  renderFrontmatterCard(frontmatterHost, currentFrontmatter, (nextFm) => {
    currentFrontmatter = nextFm;
    setDirty(true);
  });
}

function setDirty(dirty: boolean) {
  isDirty = dirty;
  dirtyDotEl.classList.toggle('dirty', dirty);
  if (dirty && currentFilePath) {
    if (autoSaveTimer) window.clearTimeout(autoSaveTimer);
    autoSaveTimer = window.setTimeout(() => {
      if (isDirty && currentFilePath) saveCurrentFile(true).catch(() => {});
    }, 1500);
  }
}

function resolveLocalImagesInDOM() {
  if (!currentDirPath || !isNative()) return;
  editorMount.querySelectorAll<HTMLImageElement>('img').forEach((img) => {
    const raw = img.getAttribute('src') || '';
    if (!raw || /^(https?:|data:|marklite:|blob:)/i.test(raw)) return;
    const abs = raw.startsWith('/') ? raw : `${currentDirPath}/${raw.replace(/^\.\//, '')}`;
    img.src = `marklite://local-file?path=${encodeURIComponent(abs)}`;
  });
}

function updateStatsAndOutline() {
  const text = editor.getText();
  const words = text.replace(/\s+/g, '').length;
  const lines = Math.max(1, getCleanMarkdown().split('\n').length);
  document.getElementById('sb-words')!.textContent = `${words} 字`;
  document.getElementById('sb-lines')!.textContent = `${lines} 行`;

  // Rebuild outline from headings
  const pane = document.getElementById('pane-outline')!;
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
  pane.innerHTML = '';
  headings.forEach(h => {
    const div = document.createElement('div');
    div.className = `ml-outline-item lv${Math.min(h.level, 3)}`;
    div.textContent = h.text || '(空标题)';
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

function scheduleDiagramRender() {
  // Handled reactively by AiMarkdownCompatExtension ProseMirror Decorations
}

function updatePathBreadcrumb() {
  if (currentFilePath && currentDirPath) {
    docDirCrumbEl.textContent = `${formatShortDirPath(currentDirPath)} /`;
    docDirCrumbEl.title = `点击在 Finder 中定位：${currentFilePath}`;
    docDirCrumbEl.classList.remove('hidden');
    copyPathBtnEl.classList.remove('hidden');
  } else {
    docDirCrumbEl.classList.add('hidden');
    copyPathBtnEl.classList.add('hidden');
  }
}

// ── File Operations ──
async function openFileAtPath(path: string) {
  try {
    const res = await invokeNative<{ content: string; name: string; dir: string }>('readFile', { path });
    currentFilePath = path;
    currentDirPath = res.dir;
    docTitleEl.textContent = res.name;
    updatePathBreadcrumb();

    let cleanMd = res.content;
    if (config.annotationStorage === 'inline_comment') {
      const parsed = extractAnnotationsFromMarkdown(res.content);
      cleanMd = parsed.cleanMarkdown;
      annotations = parsed.items;
    } else {
      const side = await invokeNative<{ items?: AnnotationItem[] }>('loadSidecarAnnotations', { path }).catch(() => ({ items: [] }));
      annotations = Array.isArray(side.items) ? side.items : [];
    }

    const fmParsed = extractFrontmatter(cleanMd);
    currentFrontmatter = fmParsed.frontmatter;

    if (isSourceMode) {
      frontmatterHost.classList.add('hidden');
      sourceEditor.value = cleanMd;
    } else {
      syncFrontmatterUI();
      editor.commands.setContent(protectPseudoXmlTags(fmParsed.body), false);
      restoreAnnotationsInEditor(editor, annotations);
      resolveLocalImagesInDOM();
    }
    setDirty(false);
    updateStatsAndOutline();
    renderAnnotationsSidebar();
    scheduleDiagramRender();
    if (currentDirPath) refreshFileTree(currentDirPath);
  } catch (e) {
    showToast(`打开失败：${e}`);
  }
}

async function saveCurrentFile(silent = false) {
  let targetPath = currentFilePath;
  if (!targetPath) {
    if (silent) return;
    const picked = await invokeNative<{ path?: string; name?: string; dir?: string }>('saveFileDialog', {
      defaultName: docTitleEl.textContent || '未命名.md'
    });
    if (!picked?.path) return;
    targetPath = picked.path;
    currentFilePath = targetPath;
    if (picked.name) docTitleEl.textContent = picked.name;
    if (picked.dir) currentDirPath = picked.dir;
    updatePathBreadcrumb();
  }

  const cleanMd = getCleanMarkdown();
  const finalContent =
    config.annotationStorage === 'inline_comment'
      ? serializeAnnotationsToMarkdown(cleanMd, annotations)
      : cleanMd;

  await invokeNative('writeFile', { path: targetPath, content: finalContent });
  if (config.annotationStorage === 'sidecar') {
    await invokeNative('saveSidecarAnnotations', { path: targetPath, items: annotations }).catch(() => {});
  }
  setDirty(false);
  if (!silent) showToast('已保存');
  if (currentDirPath && !silent) refreshFileTree(currentDirPath);
}

async function refreshFileTree(dir: string) {
  currentDirPath = dir;
  const entries = await invokeNative<FileEntry[]>('listDir', { path: dir });
  const listEl = document.getElementById('files-list')!;
  const dirLabel = document.getElementById('files-dir-name')!;
  dirLabel.textContent = formatShortDirPath(dir);
  dirLabel.title = dir;
  listEl.innerHTML = '';

  // Parent directory item (..)
  const parentDir = dir.replace(/\/+$/, '').split('/').slice(0, -1).join('/') || '/';
  if (parentDir !== dir) {
    const up = document.createElement('div');
    up.className = 'ml-file-item';
    up.textContent = '↩ .. (上一级目录)';
    up.addEventListener('click', () => refreshFileTree(parentDir));
    listEl.appendChild(up);
  }

  // Subdirectories first, then Markdown/Text files
  const dirs = entries.filter(e => e.isDir);
  const mdFiles = entries.filter(e => !e.isDir && /\.(md|markdown|mdx|txt)$/i.test(e.name));

  dirs.forEach(d => {
    const div = document.createElement('div');
    div.className = 'ml-file-item';
    div.textContent = `📁 ${d.name}`;
    div.addEventListener('click', () => refreshFileTree(d.path));
    listEl.appendChild(div);
  });

  if (!dirs.length && !mdFiles.length) {
    const empty = document.createElement('div');
    empty.className = 'ml-empty-hint';
    empty.textContent = '该目录下暂无 Markdown 文件';
    listEl.appendChild(empty);
    return;
  }

  mdFiles.forEach(f => {
    const div = document.createElement('div');
    div.className = `ml-file-item ${f.path === currentFilePath ? 'active' : ''}`;
    div.textContent = `📄 ${f.name}`;
    div.title = f.path;
    div.addEventListener('click', () => openFileAtPath(f.path));
    listEl.appendChild(div);
  });
}

// ── Annotations: Apply, Render Sidebar, Hover Popover, Right-Click Menu ──
function applyAnnotation(style: AnnotationStyle, customNote?: string, customTag?: string) {
  const { from, to } = editor.state.selection;
  if (from === to) {
    showToast('请先选中一段文字');
    return;
  }
  const quote = editor.state.doc.textBetween(from, to, ' ').trim();
  if (!quote) return;

  if (style === 'bold') {
    editor.chain().focus().toggleBold().run();
    return;
  }

  const id = 'ann_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6);
  editor.chain().focus().setMark('annotation', { annId: id, annStyle: style }).run();

  const item: AnnotationItem = {
    id,
    style,
    quote,
    note: customNote,
    tag: customTag,
    createdAt: new Date().toISOString().slice(0, 16).replace('T', ' ')
  };
  annotations.push(item);
  setDirty(true);
  renderAnnotationsSidebar();

  if (style === 'explain') {
    runAiExplainForAnnotation(item);
  }
}

function clearSelectionAnnotation() {
  const { from, to } = editor.state.selection;
  if (from === to) return;
  const quote = editor.state.doc.textBetween(from, to, ' ').trim();
  editor.chain().focus().unsetMark('annotation').run();
  annotations = annotations.filter(a => a.quote !== quote);
  setDirty(true);
  renderAnnotationsSidebar();
}

function renderAnnotationsSidebar() {
  document.getElementById('marks-count')!.textContent = String(annotations.length);
  const list = document.getElementById('marks-list')!;
  if (!annotations.length) {
    list.innerHTML = '<div class="ml-empty-hint">选中正文右键即可标红、高亮、写评论或生成 AI 解释</div>';
    return;
  }
  list.innerHTML = '';
  annotations.forEach(item => {
    const card = document.createElement('div');
    card.className = 'ml-mark-card';
    card.innerHTML = `
      <div class="ml-mark-meta">
        <span><span class="ml-mark-dot" style="background:${styleColorHex(item.style)}"></span>${styleLabel(item.style)}${item.tag ? ` · #${item.tag}` : ''}</span>
        <button class="ml-mini-btn" data-del-ann="${item.id}" style="padding:1px 5px;font-size:10px">✕</button>
      </div>
      <div class="ml-mark-quote">${item.quote}</div>
      ${item.note ? `<div class="ml-mark-note">${item.note}</div>` : ''}
    `;
    card.addEventListener('click', (e) => {
      if ((e.target as HTMLElement).closest('[data-del-ann]')) {
        annotations = annotations.filter(a => a.id !== item.id);
        const markEl = editor.view.dom.querySelector(`mark[data-ann-id="${item.id}"]`);
        if (markEl) {
          const pos = editor.view.posAtDOM(markEl, 0);
          editor.chain().setTextSelection({ from: pos, to: pos + item.quote.length }).unsetMark('annotation').run();
        }
        setDirty(true);
        renderAnnotationsSidebar();
        return;
      }
      const markEl = editor.view.dom.querySelector(`mark[data-ann-id="${item.id}"]`) as HTMLElement | null;
      markEl?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    });
    list.appendChild(card);
  });
}

// Hover popover on inline marks
editorMount.addEventListener('mouseover', (e) => {
  const mark = (e.target as HTMLElement).closest('mark.ml-ann') as HTMLElement | null;
  if (!mark) return;
  const id = mark.dataset.annId;
  const item = annotations.find(a => a.id === id);
  if (!item || (!item.note && !item.tag)) return;
  const rect = mark.getBoundingClientRect();
  annPopEl.innerHTML = `
    <div class="ml-ann-pop-hd"><span>${styleLabel(item.style)}</span><span>${item.createdAt}</span></div>
    ${item.tag ? `<div style="margin-bottom:4px;color:#58a6ff">#${item.tag}</div>` : ''}
    <div>${item.note || ''}</div>
  `;
  annPopEl.style.left = `${Math.min(rect.left, window.innerWidth - 340)}px`;
  annPopEl.style.top = `${Math.min(rect.bottom + 8, window.innerHeight - 140)}px`;
  annPopEl.classList.remove('hidden');
});
editorMount.addEventListener('mouseout', (e) => {
  if ((e.target as HTMLElement).closest('mark.ml-ann')) annPopEl.classList.add('hidden');
});

// ── AI Actions: Presets, Explain, Auto-Revise by Marks, Copilot ──
function runPresetAction(preset: AiPreset) {
  const { from, to } = editor.state.selection;
  const selectedText = from !== to ? editor.state.doc.textBetween(from, to, '\n').trim() : '';
  const input = preset.scope === 'document' || !selectedText ? getCleanMarkdown() : selectedText;
  lastSelectionRange = from !== to ? { from, to } : null;

  const provider = resolveProvider(config, preset.modelId);
  if (!provider) {
    showToast('请先在设置中配置模型');
    return;
  }

  openDiffCard(`✦ ${preset.name}`, provider.name);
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

function runAiExplainForAnnotation(item: AnnotationItem) {
  const provider = resolveProvider(config);
  if (!provider) return;
  item.note = 'AI 正在生成解释...';
  renderAnnotationsSidebar();
  let acc = '';
  streamChat(
    provider,
    [
      { role: 'system', content: '用简洁通俗的中文（≤120字）解释用户选中的术语或句子。' },
      { role: 'user', content: item.quote }
    ],
    {
      onChunk: (d) => {
        acc += d;
        item.note = acc;
        renderAnnotationsSidebar();
      },
      onDone: () => {
        setDirty(true);
        showToast('AI 解释已写入批注');
      },
      onError: (err) => {
        item.note = `生成失败：${err}`;
        renderAnnotationsSidebar();
      }
    }
  );
}

function runAiReviseFromAnnotations() {
  if (!annotations.length) {
    showToast('当前文档还没有批注标记');
    return;
  }
  const provider = resolveProvider(config);
  if (!provider) return;
  const prompt = buildRevisePrompt(docTitleEl.textContent || '当前文档', annotations);
  lastSelectionRange = null;
  openDiffCard('✦ AI 按全部批注自动改稿', provider.name);
  activeStreamId = streamChat(
    provider,
    [
      { role: 'system', content: '你是专业文档编辑。严格按照用户的逐条批注意见修订 Markdown 文档，直接输出修订后的完整 Markdown。' },
      { role: 'user', content: `${prompt}\n\n---\n原文如下：\n${getCleanMarkdown()}` }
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

function openDiffCard(title: string, modelName: string) {
  if (activeStreamId) cancelStream(activeStreamId);
  lastAiOutput = '';
  diffTitleEl.textContent = title;
  diffBadgeEl.textContent = modelName;
  diffBodyEl.textContent = '正在思考...';
  diffCardEl.classList.remove('hidden');
}

// ── UI Wiring ──
function applyConfigToUI() {
  document.documentElement.dataset.theme = config.theme;
  const activeProv = resolveProvider(config);
  document.getElementById('sb-model')!.textContent = activeProv ? activeProv.name : '未配置模型';
  document.getElementById('sb-ann-mode')!.textContent =
    config.annotationStorage === 'inline_comment' ? '批注：单文件尾部' : '批注：外部侧存';

  // Sync Copilot model selector
  const sel = document.getElementById('copilot-model-select') as HTMLSelectElement;
  sel.innerHTML = config.providers
    .map(p => `<option value="${p.id}" ${p.id === config.activeModelId ? 'selected' : ''}>${p.name}</option>`)
    .join('');

  // Sync Right-click AI Presets
  const ctxAi = document.getElementById('ctx-ai-presets')!;
  ctxAi.innerHTML = config.presets
    .map(pr => `<button class="ml-ctx-item" data-run-preset="${pr.id}"><span>${pr.name}</span></button>`)
    .join('');
}

async function persistConfig(next: AppConfig) {
  config = next;
  applyConfigToUI();
  await invokeNative('saveConfig', { config });
}

// Context menu on right-click inside editor
editorMount.addEventListener('contextmenu', (e) => {
  e.preventDefault();
  const x = Math.min(e.clientX, window.innerWidth - 230);
  const y = Math.min(e.clientY, window.innerHeight - 340);
  ctxMenuEl.style.left = `${x}px`;
  ctxMenuEl.style.top = `${y}px`;
  ctxMenuEl.classList.remove('hidden');
});

document.addEventListener('click', (e) => {
  const t = e.target as HTMLElement;
  if (!t.closest('#ml-ctx-menu')) ctxMenuEl.classList.add('hidden');
  if (!t.closest('#ml-export-pop') && !t.closest('#btn-export')) exportPopEl.classList.add('hidden');
  if (!t.closest('#ml-ann-composer') && !t.closest('#ml-ctx-menu')) {
    composerEl.classList.add('hidden');
    composerState = null;
  }
});

function openAnnotationComposer(mode: 'comment' | 'tag') {
  const { from, to } = editor.state.selection;
  if (from === to) {
    showToast('请先选中一段文字');
    return;
  }
  const quote = editor.state.doc.textBetween(from, to, ' ').trim();
  if (!quote) return;

  composerState = { mode, from, to };
  document.getElementById('ml-comp-title')!.textContent = mode === 'comment' ? '💬 添加评论' : '🏷️ 添加标签';
  document.getElementById('ml-comp-hint')!.textContent = mode === 'comment' ? '⌘↵ 保存 · Esc 取消' : 'Enter 保存 · Esc 取消';
  document.getElementById('ml-comp-quote')!.textContent = `「${quote.slice(0, 60)}${quote.length > 60 ? '…' : ''}」`;
  document.getElementById('ml-comp-quick-tags')!.classList.toggle('hidden', mode !== 'tag');
  composerInputEl.rows = mode === 'comment' ? 3 : 1;
  composerInputEl.placeholder = mode === 'comment' ? '输入批注或改稿意见...' : '输入标签名（或点上方快捷标签）...';
  composerInputEl.value = '';

  const coords = editor.view.coordsAtPos(to);
  const left = Math.max(16, Math.min(coords.left, window.innerWidth - 350));
  const top = Math.max(48, Math.min(coords.bottom + 10, window.innerHeight - 230));
  composerEl.style.left = `${left}px`;
  composerEl.style.top = `${top}px`;
  composerEl.classList.remove('hidden');
  composerInputEl.focus();
}

function submitAnnotationComposer() {
  if (!composerState) return;
  const val = composerInputEl.value.trim();
  const { mode, from, to } = composerState;
  composerEl.classList.add('hidden');
  composerState = null;
  if (!val) return;
  editor.commands.setTextSelection({ from, to });
  if (mode === 'comment') applyAnnotation('comment', val);
  else applyAnnotation('tag', undefined, val.replace(/^#/, ''));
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
  const annBtn = (e.target as HTMLElement).closest<HTMLElement>('[data-ann]');
  if (annBtn) {
    const act = annBtn.dataset.ann!;
    ctxMenuEl.classList.add('hidden');
    if (act === 'clear') {
      clearSelectionAnnotation();
    } else if (act === 'comment') {
      openAnnotationComposer('comment');
    } else if (act === 'tag') {
      openAnnotationComposer('tag');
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
  navigator.clipboard.writeText(lastAiOutput);
  showToast('已复制到剪贴板');
});
document.getElementById('btn-diff-insert')!.addEventListener('click', () => {
  if (lastSelectionRange) {
    editor.chain().focus().setTextSelection(lastSelectionRange.to).insertContent(`\n\n${lastAiOutput}\n`).run();
  } else {
    editor.chain().focus('end').insertContent(`\n\n${lastAiOutput}\n`).run();
  }
  diffCardEl.classList.add('hidden');
});
document.getElementById('btn-diff-replace')!.addEventListener('click', () => {
  if (lastSelectionRange) {
    editor.chain().focus().setTextSelection(lastSelectionRange).insertContent(lastAiOutput).run();
  } else {
    editor.commands.setContent(lastAiOutput, true);
  }
  diffCardEl.classList.add('hidden');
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
  persistConfig({ ...config, theme: config.theme === 'github' ? 'night' : 'github' });
});
document.getElementById('btn-source')!.addEventListener('click', toggleSourceMode);
document.getElementById('btn-open')!.addEventListener('click', async () => {
  const res = await invokeNative<{ path?: string }>('openFileDialog');
  if (res?.path) openFileAtPath(res.path);
});
document.getElementById('btn-open-folder')!.addEventListener('click', async () => {
  const res = await invokeNative<{ path?: string }>('openFolderDialog');
  if (res?.path) {
    refreshFileTree(res.path);
  }
});
document.getElementById('btn-reveal-dir')!.addEventListener('click', () => {
  if (currentFilePath) invokeNative('revealInFinder', { path: currentFilePath }).catch(() => {});
  else if (currentDirPath) invokeNative('revealInFinder', { path: currentDirPath }).catch(() => {});
});
docDirCrumbEl.addEventListener('click', (e) => {
  e.stopPropagation();
  if (currentFilePath) invokeNative('revealInFinder', { path: currentFilePath }).catch(() => {});
});
copyPathBtnEl.addEventListener('click', (e) => {
  e.stopPropagation();
  if (currentFilePath) {
    navigator.clipboard.writeText(currentFilePath);
    showToast('已复制完整文件路径');
  }
});
document.getElementById('btn-new')!.addEventListener('click', () => {
  currentFilePath = null;
  currentFrontmatter = null;
  docTitleEl.textContent = '未命名.md';
  updatePathBreadcrumb();
  annotations = [];
  syncFrontmatterUI();
  editor.commands.setContent('# 新文档\n\n', false);
  setDirty(false);
  renderAnnotationsSidebar();
  updateStatsAndOutline();
});

// Native window dragging on titlebar center (ignore clicks on breadcrumb/copy buttons)
document.getElementById('ml-drag-region')!.addEventListener('mousedown', (e) => {
  if ((e.target as HTMLElement).closest('button')) return;
  if (e.button === 0) invokeNative('startDrag').catch(() => {});
});

// Sidebar tab switching
document.querySelectorAll<HTMLButtonElement>('[data-side-tab]').forEach(btn => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('[data-side-tab]').forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
    const tab = btn.dataset.sideTab!;
    document.getElementById('pane-outline')!.classList.toggle('hidden', tab !== 'outline');
    document.getElementById('pane-files')!.classList.toggle('hidden', tab !== 'files');
    document.getElementById('pane-marks')!.classList.toggle('hidden', tab !== 'marks');
  });
});

// Marks footer actions
document.getElementById('btn-copy-revise-prompt')!.addEventListener('click', () => {
  if (!annotations.length) return showToast('暂无批注');
  navigator.clipboard.writeText(buildRevisePrompt(docTitleEl.textContent || '当前文档', annotations));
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

// Source mode toggle
function toggleSourceMode() {
  const nextSourceMode = !isSourceMode;
  if (nextSourceMode) {
    // Must read markdown from TipTap BEFORE flipping isSourceMode to true
    sourceEditor.value = getCleanMarkdown();
    isSourceMode = true;
    frontmatterHost.classList.add('hidden');
    editorMount.classList.add('hidden');
    sourceEditor.classList.remove('hidden');
    sourceEditor.focus();
  } else {
    isSourceMode = false;
    const fmParsed = extractFrontmatter(sourceEditor.value);
    currentFrontmatter = fmParsed.frontmatter;
    syncFrontmatterUI();
    editor.commands.setContent(protectPseudoXmlTags(fmParsed.body), false);
    restoreAnnotationsInEditor(editor, annotations);
    sourceEditor.classList.add('hidden');
    editorMount.classList.remove('hidden');
    editor.commands.focus();
    scheduleDiagramRender();
  }
  document.getElementById('btn-source')!.classList.toggle('active', isSourceMode);
  document.getElementById('sb-mode')!.textContent = isSourceMode ? '源码模式' : '所见即所得';
}
sourceEditor.addEventListener('input', () => setDirty(true));

// Settings modal
function openSettings() {
  settingsModalEl.classList.remove('hidden');
  renderSettingsModal(settingsBodyEl, config, settingsTab, (next) => persistConfig(next));
}
document.getElementById('btn-settings')!.addEventListener('click', openSettings);
document.getElementById('btn-close-settings')!.addEventListener('click', () => settingsModalEl.classList.add('hidden'));
settingsModalEl.addEventListener('click', (e) => {
  if (e.target === settingsModalEl) settingsModalEl.classList.add('hidden');
});
document.querySelectorAll<HTMLButtonElement>('[data-cfg-tab]').forEach(btn => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('[data-cfg-tab]').forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
    settingsTab = btn.dataset.cfgTab as 'providers' | 'presets' | 'general';
    renderSettingsModal(settingsBodyEl, config, settingsTab, (next) => persistConfig(next));
  });
});

// Export popover
document.getElementById('btn-export')!.addEventListener('click', (e) => {
  const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
  exportPopEl.style.right = `${window.innerWidth - rect.right}px`;
  exportPopEl.style.top = `${rect.bottom + 6}px`;
  exportPopEl.classList.toggle('hidden');
});
document.getElementById('btn-do-export-pdf')!.addEventListener('click', async () => {
  exportPopEl.classList.add('hidden');
  await invokeNative('exportPDF', { title: (docTitleEl.textContent || 'document').replace(/\.md$/i, '') });
  showToast('PDF 导出完成');
});
document.getElementById('btn-do-export-html')!.addEventListener('click', async () => {
  exportPopEl.classList.add('hidden');
  const html = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>${docTitleEl.textContent}</title><style>body{max-width:820px;margin:40px auto;padding:0 24px;font:15.5px/1.72 -apple-system,BlinkMacSystemFont,"PingFang SC",sans-serif;color:#24292f}table{border-collapse:collapse;width:100%}th,td{border:1px solid #d8dee4;padding:7px 12px}pre{background:#f6f8fa;padding:12px;border-radius:8px;overflow:auto}</style></head><body>${editor.getHTML()}</body></html>`;
  await invokeNative('exportHTML', { title: (docTitleEl.textContent || 'document').replace(/\.md$/i, ''), html });
  showToast('HTML 导出完成');
});

// Find & Replace
const findBarEl = document.getElementById('ml-find-bar')!;
const findInput = document.getElementById('find-input') as HTMLInputElement;
const replaceInput = document.getElementById('replace-input') as HTMLInputElement;
document.getElementById('btn-search')!.addEventListener('click', () => {
  findBarEl.classList.toggle('hidden');
  if (!findBarEl.classList.contains('hidden')) findInput.focus();
});
document.getElementById('btn-find-close')!.addEventListener('click', () => findBarEl.classList.add('hidden'));
document.getElementById('btn-find-next')!.addEventListener('click', () => {
  if (findInput.value) (window as unknown as { find: (q: string) => boolean }).find(findInput.value);
});
document.getElementById('btn-replace-one')!.addEventListener('click', () => {
  const q = findInput.value;
  if (!q) return;
  const md = getCleanMarkdown();
  if (md.includes(q)) {
    const next = md.replace(q, replaceInput.value);
    if (isSourceMode) sourceEditor.value = next;
    else editor.commands.setContent(next, true);
    setDirty(true);
  }
});

// Document Copilot
const copMsgsEl = document.getElementById('copilot-msgs')!;
const copInputEl = document.getElementById('copilot-input') as HTMLTextAreaElement;
const copModelSel = document.getElementById('copilot-model-select') as HTMLSelectElement;
copModelSel.addEventListener('change', () => persistConfig({ ...config, activeModelId: copModelSel.value }));

function sendCopilotMessage(question: string) {
  const q = question.trim();
  if (!q) return;
  const provider = resolveProvider(config, copModelSel.value);
  if (!provider) return showToast('请先配置模型');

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
      { role: 'system', content: '你是嵌入在 Markdown 编辑器 MarkLite 中的文档助手。请基于当前文档内容精准回答，必要时输出可直接插入的 Markdown。' },
      { role: 'user', content: `【当前文档】\n${getCleanMarkdown().slice(0, 12000)}\n\n【用户问题】\n${q}` }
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
        btn.className = 'ml-mini-btn';
        btn.textContent = '插入正文末尾';
        btn.addEventListener('click', () => {
          editor.chain().focus('end').insertContent(`\n\n${acc}\n`).run();
          showToast('已插入正文末尾');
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

// ⌘+Click opens external links in default browser; Paste screenshot auto-saves to ./assets/
editorMount.addEventListener('click', (e) => {
  if (!e.metaKey && !e.ctrlKey) return;
  const link = (e.target as HTMLElement).closest('a') as HTMLAnchorElement | null;
  if (link?.href && /^https?:/i.test(link.href)) {
    e.preventDefault();
    invokeNative('openExternal', { url: link.href }).catch(() => window.open(link.href, '_blank'));
  }
});

editorMount.addEventListener('paste', (e) => {
  const items = e.clipboardData?.items;
  if (!items || !currentDirPath || !isNative()) return;
  for (const item of Array.from(items)) {
    if (item.type.startsWith('image/')) {
      const file = item.getAsFile();
      if (!file) continue;
      e.preventDefault();
      const reader = new FileReader();
      reader.onload = async () => {
        const dataUrl = String(reader.result || '');
        const base64 = dataUrl.split(',')[1];
        const ext = item.type.includes('jpeg') ? 'jpg' : 'png';
        if (!base64 || !currentDirPath) return;
        const saved = await invokeNative<{ relPath?: string; absPath?: string }>('saveImage', {
          dir: currentDirPath,
          base64,
          ext
        });
        if (saved?.relPath) {
          editor.chain().focus().setImage({ src: saved.relPath }).run();
          window.setTimeout(resolveLocalImagesInDOM, 60);
          showToast(`图片已保存到 ${saved.relPath}`);
        }
      };
      reader.readAsDataURL(file);
      return;
    }
  }
});

// ── Global macOS Keyboard Shortcuts ──
window.addEventListener('keydown', (e) => {
  const meta = e.metaKey || e.ctrlKey;
  if (!meta) return;
  const k = e.key.toLowerCase();
  // In native macOS app, ⌘S/⌘O/⌘N/⌘//⌘, are handled by NSMenu to avoid double-triggering
  if (!isNative()) {
    if (k === 's') { e.preventDefault(); saveCurrentFile(); return; }
    if (k === 'o') { e.preventDefault(); document.getElementById('btn-open')!.click(); return; }
    if (k === 'n') { e.preventDefault(); document.getElementById('btn-new')!.click(); return; }
    if (k === '/') { e.preventDefault(); toggleSourceMode(); return; }
    if (k === ',') { e.preventDefault(); openSettings(); return; }
  }
  if (k === 'f' && !e.shiftKey) { e.preventDefault(); findBarEl.classList.remove('hidden'); findInput.focus(); }
  else if (k === 'f' && e.shiftKey) { e.preventDefault(); document.getElementById('btn-focus')!.click(); }
  else if (k === 'l' && e.shiftKey) { e.preventDefault(); document.getElementById('btn-sidebar')!.click(); }
  else if (k === 'a' && e.shiftKey) { e.preventDefault(); document.getElementById('btn-copilot')!.click(); }
  else if (k === 'r' && e.shiftKey) { e.preventDefault(); applyAnnotation('red'); }
  else if (k === 'b' && e.shiftKey) { e.preventDefault(); applyAnnotation('blue'); }
  else if (k === 'h' && e.shiftKey) { e.preventDefault(); applyAnnotation('yellow'); }
  else if (k === 'u' && e.shiftKey) { e.preventDefault(); applyAnnotation('underline'); }
  else if (k === 'm' && e.shiftKey) {
    e.preventDefault();
    openAnnotationComposer('comment');
  }
  else if (k === 't' && e.shiftKey) {
    e.preventDefault();
    openAnnotationComposer('tag');
  }
  else if (k === 'e' && e.shiftKey) { e.preventDefault(); applyAnnotation('explain'); }
  else if (k === 'd' && !e.shiftKey) { e.preventDefault(); applyAnnotation('bookmark'); }
});

// Listen for native openFile events (e.g., double-clicking a .md file in Finder!)
onNativeEvent('openFile', (payload) => {
  const { path } = payload as { path: string };
  if (path) openFileAtPath(path);
});
onNativeEvent('menuAction', (payload) => {
  const { action } = payload as { action: string };
  if (action === 'save') saveCurrentFile();
  else if (action === 'open') document.getElementById('btn-open')!.click();
  else if (action === 'new') document.getElementById('btn-new')!.click();
  else if (action === 'toggleSource') toggleSourceMode();
  else if (action === 'settings') openSettings();
  else if (action === 'exportPDF') document.getElementById('btn-do-export-pdf')!.click();
});

// Bootstrap
(async () => {
  try {
    const loaded = await invokeNative<AppConfig>('loadConfig');
    if (loaded && loaded.providers) config = { ...DEFAULT_CONFIG, ...loaded };
  } catch { /* use defaults */ }
  applyConfigToUI();
  updateStatsAndOutline();
  renderAnnotationsSidebar();
  scheduleDiagramRender();
  invokeNative('ready').catch(() => {});
})();
