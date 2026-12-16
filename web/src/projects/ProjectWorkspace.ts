// Project Workspace: pure logic for project registry, path helpers and per-project session store.
// A project is a single root folder. Registry and sessions live in ~/.marklite (never inside the project folder).
import type { FileEntry } from '../bridge';
import type { PersistedSession, PersistedTabEntry } from '../tabs/TabManager';

export const LOOSE_KEY = '__loose__';

/** Directory names never shown in the project tree (hidden files are already skipped natively). */
export const IGNORED_DIR_NAMES = new Set(['node_modules', 'dist']);

export interface ProjectEntry {
  id: string;
  name: string;
  rootPath: string;
  lastOpenedAt: number;
  pinned: boolean;
  /** Where ⌘N creates new files, relative to rootPath ('/'-separated). Absent means the root itself. */
  newFileDir?: string;
}

export interface ProjectRegistryFile {
  version: 1;
  projects: ProjectEntry[];
}

export interface ProjectSessionEntry extends PersistedSession {
  expandedDirs?: string[];
}

export interface WorkspaceSessionV2 {
  version: 2;
  activeKey: string;
  sessions: Record<string, ProjectSessionEntry>;
}

// ── Path helpers ──
export function normalizeRootPath(path: string): string {
  const trimmed = String(path ?? '').trim();
  const stripped = trimmed.replace(/\/+$/, '');
  return stripped || (trimmed.startsWith('/') ? '/' : '');
}

export function folderBaseName(path: string): string {
  const norm = normalizeRootPath(path);
  return norm.split('/').filter(Boolean).pop() || norm || '/';
}

export function isPathInside(root: string, path: string): boolean {
  const r = normalizeRootPath(root);
  const p = normalizeRootPath(path);
  if (!r || !p) return false;
  if (r === '/') return p.startsWith('/');
  return p === r || p.startsWith(`${r}/`);
}

/** Path relative to root ('' for root itself), or null when outside the root. */
export function relativeToRoot(root: string, path: string): string | null {
  if (!isPathInside(root, path)) return null;
  const r = normalizeRootPath(root);
  const p = normalizeRootPath(path);
  if (p === r) return '';
  return r === '/' ? p.slice(1) : p.slice(r.length + 1);
}

/** Directories between root (exclusive) and dir (inclusive), outermost first. Empty when dir is outside root. */
export function ancestorDirsWithin(root: string, dir: string): string[] {
  const rel = relativeToRoot(root, dir);
  if (!rel) return [];
  const base = normalizeRootPath(root) === '/' ? '' : normalizeRootPath(root);
  const out: string[] = [];
  let acc = base;
  for (const seg of rel.split('/')) {
    acc = `${acc}/${seg}`;
    out.push(acc);
  }
  return out;
}

export type RevealPlan =
  | { kind: 'ok'; expand: string[] }
  | { kind: 'untitled' }
  | { kind: 'outside'; owner: ProjectEntry | null }
  | { kind: 'hidden'; dirName: string };

/**
 * How to reveal the open file in the project tree: the folders to expand (outermost first, root excluded),
 * or why it cannot be shown — not saved yet, outside the project (naming the registered project that
 * holds it, deepest root wins), or under a folder the tree hides (same rule as filterTreeEntries).
 */
export function planReveal(root: string, filePath: string | null | undefined, projects: ProjectEntry[]): RevealPlan {
  if (!filePath) return { kind: 'untitled' };
  const rel = relativeToRoot(root, filePath);
  if (rel === null || rel === '') {
    const owners = projects.filter(p => isPathInside(p.rootPath, filePath) && normalizeRootPath(p.rootPath) !== normalizeRootPath(filePath));
    owners.sort((a, b) => normalizeRootPath(b.rootPath).length - normalizeRootPath(a.rootPath).length);
    return { kind: 'outside', owner: owners[0] ?? null };
  }
  const dirSegs = rel.split('/').slice(0, -1);
  const hidden = dirSegs.find(seg => IGNORED_DIR_NAMES.has(seg) || seg.startsWith('.'));
  if (hidden) return { kind: 'hidden', dirName: hidden };
  const base = normalizeRootPath(root) === '/' ? '' : normalizeRootPath(root);
  const expand: string[] = [];
  let acc = base;
  for (const seg of dirSegs) {
    acc = `${acc}/${seg}`;
    expand.push(acc);
  }
  return { kind: 'ok', expand };
}

/** Directories first (minus ignored names), then editable files; each group in natural name order. */
export function filterTreeEntries(entries: FileEntry[], isEditable: (name: string) => boolean): FileEntry[] {
  const cmp = (a: FileEntry, b: FileEntry) => a.name.localeCompare(b.name, undefined, { numeric: true });
  const dirs = entries.filter(e => e.isDir && !IGNORED_DIR_NAMES.has(e.name) && !e.name.startsWith('.')).sort(cmp);
  const files = entries.filter(e => !e.isDir && isEditable(e.name)).sort(cmp);
  return [...dirs, ...files];
}

// ── Project registry ──
export function createProjectId(): string {
  return `p_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

export function upsertProject(
  projects: ProjectEntry[],
  rootPath: string,
  now: number,
  idFactory: () => string = createProjectId
): { projects: ProjectEntry[]; project: ProjectEntry; created: boolean } {
  const root = normalizeRootPath(rootPath);
  const existing = projects.find(p => p.rootPath === root);
  if (existing) {
    const project = { ...existing, lastOpenedAt: now };
    return { projects: projects.map(p => (p.id === existing.id ? project : p)), project, created: false };
  }
  const project: ProjectEntry = { id: idFactory(), name: folderBaseName(root), rootPath: root, lastOpenedAt: now, pinned: false };
  return { projects: [...projects, project], project, created: true };
}

export function touchProject(projects: ProjectEntry[], id: string, now: number): ProjectEntry[] {
  return projects.map(p => (p.id === id ? { ...p, lastOpenedAt: now } : p));
}

export function renameProject(projects: ProjectEntry[], id: string, name: string): ProjectEntry[] {
  return projects.map(p => (p.id === id ? { ...p, name: name.trim() || folderBaseName(p.rootPath) } : p));
}

export function togglePinProject(projects: ProjectEntry[], id: string): ProjectEntry[] {
  return projects.map(p => (p.id === id ? { ...p, pinned: !p.pinned } : p));
}

export function removeProject(projects: ProjectEntry[], id: string): ProjectEntry[] {
  return projects.filter(p => p.id !== id);
}

export function sortProjects(projects: ProjectEntry[]): ProjectEntry[] {
  return [...projects].sort((a, b) => {
    if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
    return b.lastOpenedAt - a.lastOpenedAt;
  });
}

export function sanitizeProjects(raw: unknown): ProjectEntry[] {
  const list = raw && typeof raw === 'object' ? (raw as { projects?: unknown }).projects : undefined;
  if (!Array.isArray(list)) return [];
  const out: ProjectEntry[] = [];
  const seen = new Set<string>();
  for (const item of list) {
    if (!item || typeof item !== 'object') continue;
    const r = item as Record<string, unknown>;
    if (typeof r.id !== 'string' || !r.id || typeof r.rootPath !== 'string') continue;
    const root = normalizeRootPath(r.rootPath);
    if (!root || seen.has(root)) continue;
    seen.add(root);
    out.push({
      id: r.id,
      name: typeof r.name === 'string' && r.name.trim() ? r.name.trim() : folderBaseName(root),
      rootPath: root,
      lastOpenedAt: typeof r.lastOpenedAt === 'number' ? r.lastOpenedAt : 0,
      pinned: r.pinned === true,
      ...withNewFileDir(normalizeNewFileDir(r.newFileDir))
    });
  }
  return out;
}

export function toRegistryFile(projects: ProjectEntry[]): ProjectRegistryFile {
  return { version: 1, projects };
}

// ── Session v1 → v2 migration ──
function isPersistedSessionLike(raw: unknown): raw is ProjectSessionEntry {
  return Boolean(raw) && typeof raw === 'object' && Array.isArray((raw as { tabs?: unknown }).tabs);
}

function sanitizeSessionEntry(raw: ProjectSessionEntry): ProjectSessionEntry {
  const entry: ProjectSessionEntry = {
    version: 1,
    activeIndex: typeof raw.activeIndex === 'number' ? raw.activeIndex : 0,
    lastDirPath: typeof raw.lastDirPath === 'string' ? raw.lastDirPath : null,
    tabs: raw.tabs.filter((t): t is PersistedTabEntry => Boolean(t) && typeof t === 'object')
  };
  if (Array.isArray(raw.expandedDirs)) {
    entry.expandedDirs = raw.expandedDirs.filter((d): d is string => typeof d === 'string');
  }
  return entry;
}

export function emptyWorkspaceSession(): WorkspaceSessionV2 {
  return { version: 2, activeKey: LOOSE_KEY, sessions: {} };
}

export function migrateWorkspaceSession(raw: unknown, knownProjectIds: string[]): WorkspaceSessionV2 {
  const out = emptyWorkspaceSession();
  if (!raw || typeof raw !== 'object') return out;
  const r = raw as Record<string, unknown>;

  if (r.version === 2 && r.sessions && typeof r.sessions === 'object') {
    const known = new Set([LOOSE_KEY, ...knownProjectIds]);
    for (const [key, entry] of Object.entries(r.sessions as Record<string, unknown>)) {
      if (!known.has(key) || !isPersistedSessionLike(entry)) continue;
      out.sessions[key] = sanitizeSessionEntry(entry);
    }
    if (typeof r.activeKey === 'string' && known.has(r.activeKey)) {
      out.activeKey = r.activeKey;
    }
    return out;
  }

  // v1 (or version-less legacy): the whole session becomes the loose workspace
  if (isPersistedSessionLike(raw) && (raw as ProjectSessionEntry).tabs.length > 0) {
    out.sessions[LOOSE_KEY] = sanitizeSessionEntry(raw as ProjectSessionEntry);
  }
  return out;
}

/** In-memory holder of every project's persisted session; only the active one is live in a TabManager. */
export class WorkspaceSessionStore {
  private data: WorkspaceSessionV2;

  constructor(initial: WorkspaceSessionV2) {
    this.data = { version: 2, activeKey: initial.activeKey, sessions: { ...initial.sessions } };
  }

  get activeKey(): string {
    return this.data.activeKey;
  }

  setActive(key: string): void {
    this.data.activeKey = key;
  }

  getSession(key: string): ProjectSessionEntry | null {
    return this.data.sessions[key] ?? null;
  }

  setSession(key: string, entry: ProjectSessionEntry): void {
    this.data.sessions[key] = entry;
  }

  removeSession(key: string): void {
    delete this.data.sessions[key];
    if (this.data.activeKey === key) this.data.activeKey = LOOSE_KEY;
  }

  countUnsavedDrafts(key: string): number {
    const entry = this.getSession(key);
    if (!entry) return 0;
    return entry.tabs.filter(t => !t.filePath && t.isDirty && t.draftContent !== undefined).length;
  }

  toJSON(): WorkspaceSessionV2 {
    return { version: 2, activeKey: this.data.activeKey, sessions: { ...this.data.sessions } };
  }
}

// ── Default directory for new files (⌘N) ──

/** `{ newFileDir }` when rel is a real subdirectory, `{}` for the root, so the root never writes the field. */
function withNewFileDir(rel: string): { newFileDir?: string } {
  return rel ? { newFileDir: rel } : {};
}

function withoutNewFileDir(project: ProjectEntry): ProjectEntry {
  const { newFileDir: _drop, ...rest } = project;
  return rest;
}

/**
 * Canonical relative form of a stored `newFileDir`: segments joined by '/', no '.' or empty segments.
 * Anything that could leave the root (absolute path, '..', NUL) or is not a string means the root: ''.
 */
export function normalizeNewFileDir(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const trimmed = raw.trim();
  if (!trimmed || trimmed.startsWith('/') || trimmed.includes('\u0000')) return '';
  const segs = trimmed.split('/').filter(seg => seg && seg !== '.');
  if (segs.some(seg => seg === '..')) return '';
  return segs.join('/');
}

/** Absolute directory where ⌘N creates files in this project; always inside the root. */
export function resolveNewFileDir(project: ProjectEntry): string {
  const root = normalizeRootPath(project.rootPath);
  const rel = normalizeNewFileDir(project.newFileDir);
  if (!rel) return root;
  return root === '/' ? `/${rel}` : `${root}/${rel}`;
}

/** Set a project's default new-file directory from an absolute path; the root clears it, outside paths are ignored. */
export function setProjectNewFileDir(projects: ProjectEntry[], id: string, absDir: string): ProjectEntry[] {
  return projects.map((p) => {
    if (p.id !== id) return p;
    const rel = relativeToRoot(p.rootPath, absDir);
    if (rel === null) return p;
    const norm = normalizeNewFileDir(rel);
    return norm ? { ...p, newFileDir: norm } : withoutNewFileDir(p);
  });
}

/** Follow a rename of `from` → `to` when it is the default directory or one of its ancestors. Same object when unaffected. */
export function remapProjectNewFileDir(project: ProjectEntry, from: string, to: string): ProjectEntry {
  if (!normalizeNewFileDir(project.newFileDir)) return project;
  const abs = resolveNewFileDir(project);
  const f = normalizeRootPath(from);
  if (!isPathInside(f, abs)) return project;
  const moved = normalizeRootPath(to) + abs.slice(f.length);
  const rel = relativeToRoot(project.rootPath, moved);
  const norm = rel === null ? '' : normalizeNewFileDir(rel);
  return norm ? { ...project, newFileDir: norm } : withoutNewFileDir(project);
}

/** Drop the setting when the default directory (or an ancestor) was trashed. Same object when unaffected. */
export function clearProjectNewFileDirUnder(project: ProjectEntry, removedPath: string): ProjectEntry {
  if (!normalizeNewFileDir(project.newFileDir)) return project;
  return isPathInside(removedPath, resolveNewFileDir(project)) ? withoutNewFileDir(project) : project;
}

/**
 * Tree order with the default new-file directory first among its siblings. When it is nested,
 * each folder on the way down from the root is lifted too, so the path to it sits at the top.
 * Everything else keeps its order; same array when nothing moves.
 */
export function pinNewFileDirFirst<T extends { path: string; isDir: boolean }>(entries: T[], project: ProjectEntry): T[] {
  if (!normalizeNewFileDir(project.newFileDir)) return entries;
  const chain = new Set(ancestorDirsWithin(project.rootPath, resolveNewFileDir(project)));
  const idx = entries.findIndex(e => e.isDir && chain.has(normalizeRootPath(e.path)));
  if (idx <= 0) return entries;
  return [entries[idx], ...entries.slice(0, idx), ...entries.slice(idx + 1)];
}
