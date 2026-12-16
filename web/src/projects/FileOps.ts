// File operations on the project tree (P1): pure planning & path remapping.
// Every plan is checked against the project root here; the native layer re-checks after resolving symlinks.
import { detectDocFormat, isEditableFileEntry } from '../editor/FileFormat';
import { isPathInside, normalizeRootPath, type ProjectSessionEntry } from './ProjectWorkspace';

export type EntryKind = 'file' | 'dir';
export type Plan = { ok: true; path: string; name: string } | { ok: false; error: string };
export type NameCheck = { ok: true; name: string } | { ok: false; error: string };

const MAX_NAME_BYTES = 255;

export function validateEntryName(raw: string): NameCheck {
  const name = String(raw ?? '').trim();
  if (!name) return { ok: false, error: '名称不能为空' };
  if (name.includes('/') || name.includes('\u0000')) return { ok: false, error: '名称不能包含 / 或空字符' };
  if (name === '.' || name === '..') return { ok: false, error: '名称不能是 . 或 ..' };
  if (name.startsWith('.')) return { ok: false, error: '名称不能以 . 开头（隐藏文件在树中不可见）' };
  if (new TextEncoder().encode(name).length > MAX_NAME_BYTES) return { ok: false, error: '名称过长（超过 255 字节）' };
  return { ok: true, name };
}

export function joinPath(dir: string, name: string): string {
  const d = normalizeRootPath(dir);
  return d === '/' ? `/${name}` : `${d}/${name}`;
}

export function parentDir(path: string): string {
  const p = normalizeRootPath(path);
  const idx = p.lastIndexOf('/');
  return idx <= 0 ? '/' : p.slice(0, idx);
}

export function baseName(path: string): string {
  const p = normalizeRootPath(path);
  return p.slice(p.lastIndexOf('/') + 1);
}

/** Map `path` from the renamed `from` to `to` (itself or a descendant); anything else is returned unchanged. */
export function remapPath(path: string, from: string, to: string): string {
  const p = normalizeRootPath(path);
  const f = normalizeRootPath(from);
  if (p === f) return normalizeRootPath(to);
  if (p.startsWith(`${f}/`)) return normalizeRootPath(to) + p.slice(f.length);
  return path;
}

function hasExtension(name: string): boolean {
  return /\.[^.]+$/.test(name);
}

/** Entry must be strictly inside the root (the root itself can never be created, renamed or trashed). */
function isStrictlyInside(root: string, path: string): boolean {
  return isPathInside(root, path) && normalizeRootPath(path) !== normalizeRootPath(root);
}

export function planCreate(root: string, dir: string, rawName: string, kind: EntryKind): Plan {
  const checked = validateEntryName(rawName);
  if (!checked.ok) return checked;
  let name = checked.name;
  if (kind === 'file') {
    if (!hasExtension(name)) name = `${name}.md`;
    if (!isEditableFileEntry(name)) return { ok: false, error: `不支持新建该类型的文件：${name}` };
  }
  if (!isPathInside(root, dir)) return { ok: false, error: '目标目录不在当前项目内' };
  const path = joinPath(dir, name);
  if (!isStrictlyInside(root, path)) return { ok: false, error: '目标路径不在当前项目内' };
  return { ok: true, path, name };
}

export function planRename(root: string, fromPath: string, rawName: string, isDir = false): Plan {
  if (!isStrictlyInside(root, fromPath)) return { ok: false, error: '只能重命名当前项目内的文件或文件夹' };
  const checked = validateEntryName(rawName);
  if (!checked.ok) return checked;
  const name = checked.name;
  if (name === baseName(fromPath)) return { ok: false, error: '名称没有变化' };
  if (!isDir && !isEditableFileEntry(name)) return { ok: false, error: `不支持的文件类型：${name}` };
  const path = joinPath(parentDir(fromPath), name);
  if (!isStrictlyInside(root, path)) return { ok: false, error: '目标路径不在当前项目内' };
  return { ok: true, path, name };
}

export function planTrash(root: string, path: string): { ok: true; path: string } | { ok: false; error: string } {
  if (!isStrictlyInside(root, path)) return { ok: false, error: '只能删除当前项目内的文件或文件夹' };
  return { ok: true, path: normalizeRootPath(path) };
}

export function initialContentForNewFile(name: string): string {
  const fmt = detectDocFormat(name);
  if (fmt === 'markdown') return `# ${name.replace(/\.[^.]+$/, '')}\n\n`;
  if (fmt === 'json') return '{\n  \n}\n';
  return '';
}

/**
 * True when a file created by ⌘N still holds nothing the user wrote: blank, or only its initial content.
 * Whitespace is ignored so editor normalisation (trailing newlines, JSON indentation) does not count as an edit.
 */
export function isUntouchedNewFile(name: string, content: string): boolean {
  const squash = (s: string) => s.replace(/\s+/g, '');
  const body = squash(content);
  return body === '' || body === squash(initialContentForNewFile(name));
}

/** Rewrite every path in a persisted session after `from` was renamed to `to`. */
export function remapSessionEntry(entry: ProjectSessionEntry, from: string, to: string): ProjectSessionEntry {
  const remapOpt = (p: string | null) => (p ? remapPath(p, from, to) : p);
  return {
    ...entry,
    lastDirPath: remapOpt(entry.lastDirPath),
    ...(entry.expandedDirs ? { expandedDirs: entry.expandedDirs.map(d => remapPath(d, from, to)) } : {}),
    tabs: entry.tabs.map((t) => {
      const filePath = remapOpt(t.filePath);
      if (filePath === t.filePath) return { ...t, dirPath: remapOpt(t.dirPath) };
      const fmt = detectDocFormat(filePath);
      return {
        ...t,
        filePath,
        dirPath: remapOpt(t.dirPath),
        title: filePath ? baseName(filePath) : t.title,
        format: fmt === 'unsupported' ? t.format : fmt
      };
    })
  };
}

const pad2 = (n: number) => String(n).padStart(2, '0');

/** Default name for a new file in the tree: local time `YYYY-MM-DD-HHmm.md` (no spaces or colons, shell friendly). */
export function timestampFileName(now: Date, ext = 'md'): string {
  return `${now.getFullYear()}-${pad2(now.getMonth() + 1)}-${pad2(now.getDate())}-${pad2(now.getHours())}${pad2(now.getMinutes())}.${ext}`;
}

/**
 * First free variant of `name` among `existing` (case-insensitive, as on APFS):
 * files get `stem-2.ext`, folders get Finder-style `name 2`.
 */
export function uniqueEntryName(name: string, existing: Iterable<string>, kind: EntryKind): string {
  const taken = new Set([...existing].map(n => n.toLowerCase()));
  if (!taken.has(name.toLowerCase())) return name;
  const m = kind === 'file' ? /^(.*?)(\.[^.]+)?$/.exec(name) : null;
  const stem = m ? m[1] : name;
  const ext = m?.[2] ?? '';
  for (let i = 2; ; i++) {
    const candidate = kind === 'file' ? `${stem}-${i}${ext}` : `${name} ${i}`;
    if (!taken.has(candidate.toLowerCase())) return candidate;
  }
}

/**
 * Where the tree toolbar's "new file / folder" lands: the folder the user last selected in the tree,
 * else the folder of the file being edited, else the project root. Never outside the root.
 */
export function resolveCreateDir(root: string, selectedDir: string | null, activeFilePath: string | null): string {
  if (selectedDir && isPathInside(root, selectedDir)) return normalizeRootPath(selectedDir);
  if (activeFilePath && isPathInside(root, activeFilePath)) {
    const dir = parentDir(activeFilePath);
    if (isPathInside(root, dir)) return normalizeRootPath(dir);
  }
  return normalizeRootPath(root);
}
