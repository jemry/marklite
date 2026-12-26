// Clean Promise-based Bridge between WKWebView (JS) and Native macOS Swift Shell
import { findMatchesInText } from './projects/ProjectSearch';

export interface FileEntry {
  name: string;
  path: string;
  isDir: boolean;
}

export interface AiProvider {
  id: string;
  name: string;
  baseUrl: string;
  apiKey: string;
  model: string;
}

export interface AiPreset {
  id: string;
  name: string;
  modelId: string;
  scope: 'selection' | 'document';
  outputMode: 'insert_below' | 'replace' | 'preview';
  systemPrompt: string;
}

export interface AppConfig {
  theme: 'github' | 'night';
  annotationStorage: 'inline_comment' | 'sidecar';
  /** Show the floating quick toolbar automatically after selecting text (absent = enabled) */
  selectionToolbar?: boolean;
  activeModelId: string;
  wordWrap: boolean;
  /** Show line numbers on code blocks in rich (WYSIWYG) Markdown mode */
  codeBlockLineNumbers: boolean;
  /** Show the open file's creation / modification time in the title bar */
  showDocTimes: boolean;
  /** Whether to automatically check GitHub Releases for updates on launch */
  autoCheckUpdates?: boolean;
  /** Specific version skipped by the user (e.g. "0.3.2"); newer versions will still prompt */
  skippedVersion?: string;
  providers: AiProvider[];
  presets: AiPreset[];
}

export const DEFAULT_CONFIG: AppConfig = {
  theme: 'github',
  annotationStorage: 'inline_comment',
  selectionToolbar: true,
  activeModelId: 'deepseek',
  wordWrap: true,
  codeBlockLineNumbers: true,
  showDocTimes: true,
  autoCheckUpdates: true,
  skippedVersion: '',
  providers: [
    {
      id: 'deepseek',
      name: 'DeepSeek-V3',
      baseUrl: 'https://api.deepseek.com/v1',
      apiKey: '',
      model: 'deepseek-chat'
    },
    {
      id: 'ollama',
      name: '本地 Ollama (Qwen2.5)',
      baseUrl: 'http://127.0.0.1:11434/v1',
      apiKey: 'ollama',
      model: 'qwen2.5:14b'
    },
    {
      id: 'openai',
      name: 'OpenAI 兼容接口',
      baseUrl: 'https://api.openai.com/v1',
      apiKey: '',
      model: 'gpt-4o-mini'
    }
  ],
  presets: [
    {
      id: 'data-summary',
      name: '📊 总结选中数据',
      modelId: '',
      scope: 'selection',
      outputMode: 'insert_below',
      systemPrompt: '你是资深数据分析师。请基于用户选中的文本、JSON 或表格，提炼 3 条量化核心结论与 1 条风险提示，输出紧凑规范的 Markdown 列表。'
    },
    {
      id: 'to-table',
      name: '📋 整理为 Markdown 表格',
      modelId: '',
      scope: 'selection',
      outputMode: 'replace',
      systemPrompt: '请将用户提供的文本或 JSON 整理为结构清晰、字段对齐的标准 Markdown 表格，不要多余解释。'
    },
    {
      id: 'polish',
      name: '✨ 润色精简',
      modelId: '',
      scope: 'selection',
      outputMode: 'replace',
      systemPrompt: '保持原意与专业术语，精简冗余表述，使语句更干练清晰，直接输出改写后的内容。'
    },
    {
      id: 'translate',
      name: '🌐 中英互译',
      modelId: '',
      scope: 'selection',
      outputMode: 'insert_below',
      systemPrompt: '若输入为中文则翻译为地道英文，若为英文则翻译为自然流畅的中文，保留原有结构与格式。'
    }
  ]
};

declare global {
  interface Window {
    webkit?: {
      messageHandlers?: {
        marklite?: { postMessage: (msg: unknown) => void };
      };
    };
    __mlResolve?: (id: string, ok: boolean, data: unknown) => void;
    __mlEvent?: (event: string, payload: unknown) => void;
  }
}

type Pending = { resolve: (v: unknown) => void; reject: (e: Error) => void };
const pendingMap = new Map<string, Pending>();
const eventListeners = new Map<string, Set<(payload: unknown) => void>>();
let reqSeq = 1;

if (typeof window !== 'undefined') {
  window.__mlResolve = (id: string, ok: boolean, data: unknown) => {
    const p = pendingMap.get(id);
    if (!p) return;
    pendingMap.delete(id);
    if (ok) p.resolve(data);
    else p.reject(new Error(typeof data === 'string' ? data : JSON.stringify(data)));
  };

  window.__mlEvent = (event: string, payload: unknown) => {
    const set = eventListeners.get(event);
    if (set) set.forEach(fn => fn(payload));
  };
}

export function isNative(): boolean {
  return typeof window !== 'undefined' && Boolean(window.webkit?.messageHandlers?.marklite);
}

export function onNativeEvent(event: string, fn: (payload: unknown) => void): () => void {
  if (!eventListeners.has(event)) eventListeners.set(event, new Set());
  eventListeners.get(event)!.add(fn);
  return () => eventListeners.get(event)?.delete(fn);
}

export function invokeNative<T = unknown>(action: string, payload: Record<string, unknown> = {}): Promise<T> {
  if (!isNative()) {
    return browserFallback<T>(action, payload);
  }
  const id = `req_${reqSeq++}_${Date.now()}`;
  return new Promise<T>((resolve, reject) => {
    pendingMap.set(id, { resolve: resolve as (v: unknown) => void, reject });
    window.webkit!.messageHandlers!.marklite!.postMessage({ id, action, payload });
  });
}

// Virtual file store in browser dev / automated E2E mode
function readBrowserVfs(): Record<string, string> {
  try {
    return JSON.parse(localStorage.getItem('marklite_vfs') || '{}');
  } catch {
    return {};
  }
}

function writeBrowserVfs(vfs: Record<string, string>): void {
  localStorage.setItem('marklite_vfs', JSON.stringify(vfs));
}

type BrowserFileTimes = Record<string, { createdAt: number; modifiedAt: number }>;

function readBrowserFileTimes(): BrowserFileTimes {
  try {
    return JSON.parse(localStorage.getItem('marklite_vfs_times') || '{}');
  } catch {
    return {};
  }
}

function writeBrowserFileTimes(times: BrowserFileTimes): void {
  localStorage.setItem('marklite_vfs_times', JSON.stringify(times));
}

/** Record a write like a file system: creation time set once, modification time on every write. */
function touchBrowserFileTimes(path: string): { createdAt: number; modifiedAt: number } {
  const times = readBrowserFileTimes();
  const now = Date.now();
  times[path] = { createdAt: times[path]?.createdAt ?? now, modifiedAt: now };
  writeBrowserFileTimes(times);
  return times[path];
}

// Browser dev fallback so web/ can be run & E2E-tested cleanly in Chromium/WebKit via Vite
async function browserFallback<T>(action: string, payload: Record<string, unknown>): Promise<T> {
  if (action === 'loadConfig') {
    const raw = localStorage.getItem('marklite_config');
    return (raw ? { ...DEFAULT_CONFIG, ...JSON.parse(raw) } : DEFAULT_CONFIG) as T;
  }
  if (action === 'saveConfig') {
    localStorage.setItem('marklite_config', JSON.stringify(payload.config));
    return { ok: true } as T;
  }
  if (action === 'loadSession') {
    const raw = localStorage.getItem('marklite_session');
    return (raw ? (JSON.parse(raw) as unknown) : {}) as T;
  }
  if (action === 'saveSession') {
    localStorage.setItem('marklite_session', JSON.stringify(payload.session));
    return { ok: true } as T;
  }
  if (action === 'loadProjects') {
    const raw = localStorage.getItem('marklite_projects');
    return (raw ? JSON.parse(raw) : {}) as T;
  }
  if (action === 'saveProjects') {
    localStorage.setItem('marklite_projects', JSON.stringify(payload.registry));
    return { ok: true } as T;
  }
  if (action === 'readFile') {
    const p = String(payload.path || '');
    const vfs = readBrowserVfs();
    if (!(p in vfs)) {
      throw new Error(`File not found: ${p}`);
    }
    const parts = p.split('/');
    const name = parts.pop() || 'untitled.md';
    const dir = parts.join('/') || '/workspace';
    return { content: vfs[p], name, dir } as T;
  }
  if (action === 'writeFile') {
    const p = String(payload.path || '');
    const content = String(payload.content ?? '');
    if (p) {
      const vfs = readBrowserVfs();
      vfs[p] = content;
      writeBrowserVfs(vfs);
      return { ok: true, ...touchBrowserFileTimes(p) } as T;
    }
    return { ok: true } as T;
  }
  if (action === 'statPath') {
    const p = String(payload.path || '');
    const times = readBrowserFileTimes()[p];
    // Seeded VFS files have no recorded times: behave like a file system that cannot tell
    if (!times) throw new Error('无法读取文件信息');
    return times as T;
  }
  if (action === 'listDir') {
    const dir = String(payload.path || '').replace(/\/+$/, '');
    const vfs = readBrowserVfs();
    const entries: FileEntry[] = [];
    const seenDirs = new Set<string>();
    for (const fullPath of Object.keys(vfs)) {
      if (!dir || !fullPath.startsWith(dir + '/')) continue;
      const rest = fullPath.slice(dir.length + 1);
      if (!rest) continue;
      const segs = rest.split('/');
      if (segs.length === 1) {
        entries.push({ name: segs[0], path: fullPath, isDir: false });
      } else if (!seenDirs.has(segs[0])) {
        seenDirs.add(segs[0]);
        entries.push({ name: segs[0], path: `${dir}/${segs[0]}`, isDir: true });
      }
    }
    entries.sort((a, b) => a.name.localeCompare(b.name));
    return entries as T;
  }
  if (action === 'searchProject') {
    const root = String(payload.root || '').replace(/\/+$/, '');
    const query = String(payload.query || '');
    const exts = new Set(((payload.exts as string[]) || []).map(e => e.toLowerCase()));
    const ignored = new Set((payload.ignoredDirs as string[]) || []);
    const limits = (payload.limits || {}) as { maxMatches?: number; maxFiles?: number };
    const maxMatches = limits.maxMatches ?? 500;
    const maxFiles = limits.maxFiles ?? 200;
    const vfs = readBrowserVfs();
    const matches: unknown[] = [];
    let fileCount = 0;
    let truncated = false;
    for (const path of Object.keys(vfs).sort()) {
      if (!path.startsWith(`${root}/`)) continue;
      const segs = path.slice(root.length + 1).split('/');
      if (segs.some(seg => seg.startsWith('.') || ignored.has(seg))) continue;
      if (!exts.has((path.split('.').pop() || '').toLowerCase())) continue;
      const hits = findMatchesInText(vfs[path], query, Boolean(payload.caseSensitive));
      if (!hits.length) continue;
      if (fileCount >= maxFiles) { truncated = true; break; }
      fileCount++;
      for (const h of hits) {
        if (matches.length >= maxMatches) { truncated = true; break; }
        matches.push({ path, line: h.line, column: h.column, length: h.length, occurrence: h.occurrence, text: h.lineText });
      }
      if (truncated) break;
    }
    return { matches, fileCount, truncated } as T;
  }
  if (action === 'watchProject' || action === 'unwatchProject') {
    // No file system to watch in the browser; E2E tests simulate `fsChanged` events directly
    return { ok: true } as T;
  }
  // Project tree file operations: directories are implicit in the VFS (an empty one keeps a `.keep` marker)
  if (action === 'createEntry' || action === 'renamePath' || action === 'trashPath') {
    const vfs = readBrowserVfs();
    const existsAt = (p: string) => p in vfs || Object.keys(vfs).some(k => k.startsWith(`${p}/`));
    if (action === 'createEntry') {
      const p = String(payload.path || '');
      if (!p || existsAt(p)) throw new Error('同名文件或文件夹已存在');
      if (payload.kind === 'dir') vfs[`${p}/.keep`] = '';
      else {
        vfs[p] = String(payload.content ?? '');
        touchBrowserFileTimes(p);
      }
    } else if (action === 'renamePath') {
      const from = String(payload.from || '');
      const to = String(payload.to || '');
      if (!existsAt(from)) throw new Error('原文件不存在，可能已被移动或删除');
      if (existsAt(to)) throw new Error('同名文件或文件夹已存在');
      const times = readBrowserFileTimes();
      for (const k of Object.keys(vfs)) {
        if (k === from || k.startsWith(`${from}/`)) {
          vfs[to + k.slice(from.length)] = vfs[k];
          delete vfs[k];
          // A rename keeps the file (same inode on disk): its times move with it
          if (times[k]) {
            times[to + k.slice(from.length)] = times[k];
            delete times[k];
          }
        }
      }
      writeBrowserFileTimes(times);
    } else {
      const p = String(payload.path || '');
      for (const k of Object.keys(vfs)) {
        if (k === p || k.startsWith(`${p}/`)) delete vfs[k];
      }
    }
    writeBrowserVfs(vfs);
    return { ok: true } as T;
  }
  if (action === 'loadSidecarAnnotations') {
    const key = `marklite_sidecar_${String(payload.path || '')}`;
    const raw = localStorage.getItem(key);
    return (raw ? JSON.parse(raw) : { items: [] }) as T;
  }
  if (action === 'saveSidecarAnnotations') {
    const key = `marklite_sidecar_${String(payload.path || '')}`;
    localStorage.setItem(key, JSON.stringify({ version: 1, items: payload.items || [] }));
    return { ok: true } as T;
  }
  if (action === 'loadVersionHistory') {
    const key = `marklite_history_${String(payload.key || '')}`;
    const raw = localStorage.getItem(key);
    return (raw ? JSON.parse(raw) : { snapshots: [] }) as T;
  }
  if (action === 'saveVersionHistory') {
    const key = `marklite_history_${String(payload.key || '')}`;
    localStorage.setItem(key, JSON.stringify({ version: 1, snapshots: payload.snapshots || [] }));
    return { ok: true } as T;
  }
  if (action === 'migrateVersionHistory') {
    const fromKey = `marklite_history_${String(payload.fromKey || '')}`;
    const toKey = `marklite_history_${String(payload.toKey || '')}`;
    const raw = localStorage.getItem(fromKey);
    if (raw) {
      localStorage.setItem(toKey, raw);
      localStorage.removeItem(fromKey);
    }
    return { ok: true } as T;
  }
  if (action === 'saveImage') {
    const dir = String(payload.dir || '').trim();
    const ext = String(payload.ext || 'png').toLowerCase();
    const isDraft = !dir;
    const filename = `img-${Date.now()}.${ext}`;
    const relPath = isDraft ? `./.draft-assets/${filename}` : `./assets/${filename}`;
    return { relPath, absPath: dir ? `${dir}/assets/${filename}` : relPath, filename, isDraft } as T;
  }
  if (action === 'importExternalImage') {
    const src = String(payload.sourcePath || 'image.png');
    const dir = String(payload.dir || '').trim();
    const isDraft = !dir;
    const base = src.split('/').pop() || 'img.png';
    const relPath = isDraft ? `./.draft-assets/${base}` : `./assets/${base}`;
    return { relPath, absPath: dir ? `${dir}/assets/${base}` : relPath, filename: base, isDraft } as T;
  }
  if (action === 'readClipboardImage') {
    return { found: false } as T;
  }
  if (action === 'migrateDraftImages') {
    const names = Array.isArray(payload.filenames) ? payload.filenames : [];
    return { migrated: names } as T;
  }
  if (action === 'openExternal') {
    const raw = String(payload.url || '');
    if (!/^https?:\/\//i.test(raw)) {
      throw new Error('Blocked non-HTTP(S) external URL');
    }
    return { ok: true } as T;
  }
  if (action === 'toggleWindowZoom') {
    const winAny = window as unknown as { __mlZoomToggles?: number };
    winAny.__mlZoomToggles = (winAny.__mlZoomToggles || 0) + 1;
    return { ok: true } as T;
  }
  if (action === 'startDrag' || action === 'confirmCloseWindow') return { ok: true } as T;
  if (action === 'getAppVersion') {
    return { version: '0.3.1' } as T;
  }
  if (action === 'checkForUpdates') {
    const winAny = window as unknown as { __mlMockUpdateRelease?: unknown };
    if (winAny.__mlMockUpdateRelease) {
      return winAny.__mlMockUpdateRelease as T;
    }
    const resp = await fetch('https://api.github.com/repos/wolfsheep/marklite/releases/latest', {
      headers: { Accept: 'application/vnd.github+json' }
    });
    if (!resp.ok) throw new Error(`更新服务返回 HTTP ${resp.status}`);
    const j = (await resp.json()) as {
      tag_name?: string;
      name?: string;
      body?: string;
      published_at?: string;
      html_url?: string;
      assets?: Array<{ name?: string; browser_download_url?: string }>;
    };
    const tagName = j.tag_name || 'v0.3.1';
    const latestVersion = tagName.replace(/^[vV]/, '');
    const assets = Array.isArray(j.assets) ? j.assets : [];
    const dmgUrl = assets.find((a) => (a.name || '').toLowerCase().endsWith('.dmg'))?.browser_download_url || '';
    const zipUrl = assets.find((a) => (a.name || '').toLowerCase().endsWith('.zip'))?.browser_download_url || '';
    return {
      currentVersion: '0.3.1',
      latestVersion,
      tagName,
      hasUpdate: latestVersion !== '0.3.1',
      releaseName: j.name || `MarkLite ${tagName}`,
      releaseNotes: j.body || '',
      publishedAt: j.published_at || '',
      htmlUrl: j.html_url || 'https://github.com/wolfsheep/marklite/releases',
      dmgUrl,
      zipUrl
    } as T;
  }
  if (action === 'aiStream') {
    const streamId = String(payload.streamId || '');
    const provider = payload.provider as AiProvider;
    const messages = payload.messages as Array<{ role: string; content: string }>;

    // Deterministic mock stream mode for automated UI tests
    if (provider?.apiKey === 'mock-test-key') {
      const userMsg = messages[messages.length - 1]?.content || '';
      const sysMsg = messages[0]?.content || '';
      const reply = sysMsg.includes('解释')
        ? `【AI 解释】「${userMsg.slice(0, 24)}」表示核心指标具备显著改善（趋势 A --> B）。`
        : `### 核心总结结论\n\n| 维度 | 结论 |\n| --- | --- |\n| 吞吐表现 | 提升 **85%** |\n| 风险评估 | 无阻塞项 |\n\n- 核心数据已校验通过`;
      const chunks = [reply.slice(0, 18), reply.slice(18, 45), reply.slice(45)];
      chunks.forEach((delta, i) => {
        setTimeout(() => {
          if (delta) window.__mlEvent?.('aiChunk', { streamId, delta });
          if (i === chunks.length - 1) {
            window.__mlEvent?.('aiDone', { streamId });
          }
        }, 25 * (i + 1));
      });
      return { ok: true } as T;
    }

    if (!provider?.apiKey) {
      setTimeout(() => {
        window.__mlEvent?.('aiChunk', {
          streamId,
          delta: '（当前未填写 API Key，请在右上角「⚙ 设置 → 模型池」配置 DeepSeek / OpenAI / 本地 Ollama 后即可真实流式输出。）'
        });
        window.__mlEvent?.('aiDone', { streamId });
      }, 100);
      return { ok: true } as T;
    }
    try {
      const resp = await fetch(`${provider.baseUrl.replace(/\/$/, '')}/chat/completions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${provider.apiKey}` },
        body: JSON.stringify({ model: provider.model, messages, stream: true })
      });
      const reader = resp.body?.getReader();
      const dec = new TextDecoder();
      if (reader) {
        let buf = '';
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          buf += dec.decode(value, { stream: true });
          const lines = buf.split('\n');
          buf = lines.pop() || '';
          for (const line of lines) {
            const trimmed = line.trim();
            if (!trimmed.startsWith('data:')) continue;
            const dataStr = trimmed.slice(5).trim();
            if (dataStr === '[DONE]') continue;
            try {
              const j = JSON.parse(dataStr);
              const delta = j.choices?.[0]?.delta?.content;
              if (delta) window.__mlEvent?.('aiChunk', { streamId, delta });
            } catch { /* ignore partial */ }
          }
        }
      }
      window.__mlEvent?.('aiDone', { streamId });
    } catch (e) {
      window.__mlEvent?.('aiError', { streamId, error: String(e) });
    }
    return { ok: true } as T;
  }
  return { ok: true } as T;
}
