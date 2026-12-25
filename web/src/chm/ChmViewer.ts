import { invokeNative, onNativeEvent } from '../bridge';
import './chm.css';

/**
 * Viewer for CHM (compiled HTML Help) books.
 *
 * The native layer opens a book and gives it an id. Its pages are then served by the native
 * `mlchm://<id>/<page>` scheme into a sandboxed frame that has scripts disabled. This module
 * owns everything CHM specific: the bridge calls, the table of contents, and which page each
 * tab is on. It knows nothing about tabs or the editor.
 */

/** One row of the book's table of contents. `p` is empty for a row that only groups others. */
export interface ChmTocNode {
  t: string;
  p: string;
  c: ChmTocNode[];
}

export interface ChmBookInfo {
  id: string;
  pageCount: number;
  pages: string[];
  defaultTopic: string;
}

export const CHM_SCHEME = 'mlchm';

const tocCache = new Map<string, Promise<ChmTocNode[]>>();
/** Books opened through this module, so that the ones without a tab left can be handed back. */
const knownBooks = new Set<string>();
/** The page each tab is on, by tab id. Memory only. */
const tabPages = new Map<string, string>();

interface ChmView {
  tabId: string;
  bookId: string;
  root: HTMLElement;
  tree: HTMLElement;
  frame: HTMLIFrameElement;
  filter: HTMLInputElement | null;
  pages: string[];
  /** Page to open when the tab has not been turned to one yet. */
  home: string;
  nodes: ChmTocNode[];
  /** Keys (index paths such as "2.0") of the rows whose children are folded away. */
  collapsed: Set<string>;
  /** Bumped whenever the view is mounted for another tab; stale loads check against it. */
  generation: number;
}

let view: ChmView | null = null;
let generation = 0;
let unbindView: (() => void) | null = null;

// ── Bridge ──

/** Opens a book, or finds the one already open at that path. */
export async function openChmBook(path: string): Promise<ChmBookInfo> {
  const info = await invokeNative<Partial<ChmBookInfo>>('chmOpen', { path });
  if (!info || typeof info.id !== 'string' || !info.id) {
    throw new Error('无法打开该 CHM 文件');
  }
  knownBooks.add(info.id);
  return {
    id: info.id,
    pageCount: Number(info.pageCount) || 0,
    pages: Array.isArray(info.pages) ? info.pages.filter((p) => typeof p === 'string') : [],
    defaultTopic: typeof info.defaultTopic === 'string' ? info.defaultTopic : ''
  };
}

/** The book's table of contents, cleaned up. It is read from the book once. */
export function loadChmToc(bookId: string): Promise<ChmTocNode[]> {
  let pending = tocCache.get(bookId);
  if (!pending) {
    pending = invokeNative<{ nodes?: ChmTocNode[] }>('chmToc', { id: bookId }).then(
      (res) => tidyToc(res?.nodes ?? [])
    );
    tocCache.set(bookId, pending);
    void pending.catch(() => tocCache.delete(bookId));
  }
  return pending;
}

/** Hands back every book that no tab refers to any more. */
export function releaseUnusedBooks(liveBookIds: Iterable<string>): void {
  const live = new Set(liveBookIds);
  for (const id of [...knownBooks]) {
    if (live.has(id)) continue;
    knownBooks.delete(id);
    tocCache.delete(id);
    void invokeNative('chmRelease', { id }).catch(() => {});
  }
}

/** Drops remembered page positions for tabs that are no longer open. */
export function pruneChmTabState(liveTabIds: Iterable<string>): void {
  const live = new Set(liveTabIds);
  for (const tabId of [...tabPages.keys()]) {
    if (!live.has(tabId)) tabPages.delete(tabId);
  }
}

/** The page a tab is on, if it has been shown already. */
export function pageOf(tabId: string): string | undefined {
  return tabPages.get(tabId);
}

// ── Pure helpers ──

/** `a.html#top` → `a.html`, without leading slashes and lower-cased, to compare pages. */
export function topicKey(path: string): string {
  const withoutFragment = path.split('#', 1)[0] ?? '';
  return withoutFragment.replace(/\\/g, '/').replace(/^\/+/, '').toLowerCase();
}

/** URL the frame loads for one page of a book. A fragment, if any, is kept. */
export function buildChmUrl(bookId: string, path: string): string {
  const hashAt = path.indexOf('#');
  const file = (hashAt >= 0 ? path.slice(0, hashAt) : path).replace(/\\/g, '/');
  const fragment = hashAt >= 0 ? path.slice(hashAt + 1) : '';
  const encoded = file
    .split('/')
    .filter(Boolean)
    .map((segment) => encodeURIComponent(segment))
    .join('/');
  return `${CHM_SCHEME}://${bookId}/${encoded}${fragment ? `#${fragment}` : ''}`;
}

const isSitemapFile = (path: string) => /\.(hhc|hhk)$/i.test(topicKey(path));

/**
 * Cleans up a sitemap the way the help compiler wrote it: rows without a title and without
 * children are dropped, and a link to a nested sitemap file becomes a plain group row.
 */
export function tidyToc(nodes: ChmTocNode[]): ChmTocNode[] {
  const out: ChmTocNode[] = [];
  for (const raw of nodes ?? []) {
    if (!raw || typeof raw !== 'object') continue;
    const children = tidyToc(Array.isArray(raw.c) ? raw.c : []);
    const title = typeof raw.t === 'string' ? raw.t.trim() : '';
    const path = typeof raw.p === 'string' ? raw.p.trim() : '';
    const link = path && !isSitemapFile(path) ? path : '';
    if (!title && !link && children.length === 0) continue;
    out.push({ t: title, p: link, c: children });
  }
  return out;
}

/** Table of contents for a book that has no sitemap: every page, by file name. */
export function pagesAsToc(pages: string[]): ChmTocNode[] {
  return [...pages]
    .sort((a, b) => a.localeCompare(b, 'en', { numeric: true }))
    .map((path) => ({ t: path.split('/').pop() || path, p: path, c: [] }));
}

/**
 * Keeps the rows whose title matches `query` (case-insensitive), the rows that lead to
 * such a row, and everything below a matching row.
 */
export function filterToc(nodes: ChmTocNode[], query: string): ChmTocNode[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return nodes;
  const out: ChmTocNode[] = [];
  for (const node of nodes) {
    const children = filterToc(node.c, query);
    if (node.t.toLowerCase().includes(needle)) out.push({ ...node, c: children.length ? children : node.c });
    else if (children.length) out.push({ ...node, c: children });
  }
  return out;
}

/** Index path (such as "1.2.0") of the first row that `test` accepts, or null. */
export function findTocRow(nodes: ChmTocNode[], test: (node: ChmTocNode) => boolean, prefix = ''): string | null {
  for (let i = 0; i < nodes.length; i += 1) {
    const key = prefix ? `${prefix}.${i}` : String(i);
    if (test(nodes[i])) return key;
    const below = findTocRow(nodes[i].c, test, key);
    if (below) return below;
  }
  return null;
}

/** Title of the row that points at `path`, or an empty string when the book has none. */
export function topicTitle(nodes: ChmTocNode[], path: string): string {
  const key = topicKey(path);
  if (!key) return '';
  for (const node of nodes) {
    if (node.p && topicKey(node.p) === key) return node.t;
    const below = topicTitle(node.c, path);
    if (below) return below;
  }
  return '';
}

// ── Viewer ──

export interface ChmViewParams {
  tabId: string;
  bookId: string;
  /** Page to open when the tab has not been turned to one yet. */
  home: string;
  pages: string[];
  root: HTMLElement;
  tree: HTMLElement;
  frame: HTMLIFrameElement;
  filter: HTMLInputElement | null;
}

/** Shows a tab's book in the workspace: the page it was on (or its first page) and the contents. */
export function mountChmView(params: ChmViewParams): void {
  unmountChmView();
  generation += 1;
  const mine = generation;

  // Groups on the first level start open; the ones further down start folded.
  const collapsed = new Set<string>();
  const v: ChmView = {
    tabId: params.tabId,
    bookId: params.bookId,
    root: params.root,
    tree: params.tree,
    frame: params.frame,
    filter: params.filter,
    pages: params.pages,
    home: params.home,
    nodes: [],
    collapsed,
    generation: mine
  };
  view = v;

  const onTreeClick = (event: MouseEvent) => {
    const target = event.target as HTMLElement | null;
    const twisty = target?.closest<HTMLButtonElement>('.ml-chm-toc-twisty');
    if (twisty) {
      const key = twisty.dataset.toggle ?? '';
      if (collapsed.has(key)) collapsed.delete(key);
      else collapsed.add(key);
      render();
      return;
    }
    const link = target?.closest<HTMLElement>('.ml-chm-toc-link[data-page]');
    if (link?.dataset.page) {
      event.preventDefault();
      showPage(v, link.dataset.page);
    }
  };
  const onFilter = () => render();
  v.tree.addEventListener('click', onTreeClick);
  v.filter?.addEventListener('input', onFilter);
  unbindView = () => {
    v.tree.removeEventListener('click', onTreeClick);
    v.filter?.removeEventListener('input', onFilter);
  };

  v.tree.replaceChildren(hint('正在读取目录…'));
  void loadChmToc(v.bookId)
    .then((nodes) => {
      if (view !== v) return;
      v.nodes = nodes.length ? nodes : pagesAsToc(v.pages);
      for (let i = 0; i < v.nodes.length; i += 1) foldGroups(v.nodes[i].c, String(i), collapsed);
      render();
      revealCurrent(v);
    })
    .catch((e: unknown) => {
      if (view !== v) return;
      v.nodes = pagesAsToc(v.pages);
      render();
      if (!v.nodes.length) v.tree.replaceChildren(hint(`目录读取失败：${e instanceof Error ? e.message : String(e)}`));
    });

  showPage(v, pageOf(v.tabId) ?? v.home ?? v.pages[0] ?? '');
}

export function unmountChmView(): void {
  if (view) {
    view.frame.src = 'about:blank';
  }
  unbindView?.();
  unbindView = null;
  view = null;
  generation += 1;
}

/** Follows a link inside the page: another page was served into the frame. */
onNativeEvent('chmNavigated', (payload) => {
  const data = payload as { id?: string; path?: string } | null;
  const v = view;
  if (!v || !data || data.id !== v.bookId || typeof data.path !== 'string' || !data.path) return;
  tabPages.set(v.tabId, data.path);
  revealCurrent(v);
});

function showPage(v: ChmView, page: string): void {
  if (!page) {
    v.frame.src = 'about:blank';
    return;
  }
  tabPages.set(v.tabId, page);
  v.frame.src = buildChmUrl(v.bookId, page);
  revealCurrent(v);
}

/** Opens the groups above the page on show and marks its row, so the contents follow the reading. */
function revealCurrent(v: ChmView): void {
  const page = pageOf(v.tabId);
  const key = page ? topicKey(page) : '';
  if (!key) return;
  const row = findTocRow(v.nodes, (node) => Boolean(node.p) && topicKey(node.p) === key);
  if (!row) return;
  // "1.2.3" names the row; "1" and "1.2" are the groups it sits in.
  let changed = false;
  for (let cut = row.indexOf('.'); cut > 0; cut = row.indexOf('.', cut + 1)) {
    const group = row.slice(0, cut);
    if (v.collapsed.delete(group)) changed = true;
  }
  if (changed) render();
  else markCurrent(v, key);
}

function markCurrent(v: ChmView, key: string): void {
  const links = v.tree.querySelectorAll<HTMLElement>('.ml-chm-toc-link[data-page]');
  const current: HTMLElement[] = [];
  links.forEach((link) => {
    const active = link.dataset.page ? topicKey(link.dataset.page) === key : false;
    link.closest('.ml-chm-toc-row')?.classList.toggle('active', active);
    if (active) current.push(link);
  });
  current[0]?.scrollIntoView({ block: 'nearest' });
}

function foldGroups(nodes: ChmTocNode[], prefix: string, collapsed: Set<string>): void {
  nodes.forEach((node, i) => {
    const key = `${prefix}.${i}`;
    if (node.c.length) {
      collapsed.add(key);
      foldGroups(node.c, key, collapsed);
    }
  });
}

function render(): void {
  const v = view;
  if (!v) return;
  const query = v.filter?.value ?? '';
  const nodes = query ? filterToc(v.nodes, query) : v.nodes;
  if (!nodes.length) {
    v.tree.replaceChildren(
      hint(v.nodes.length ? '没有匹配的目录项' : v.pages.length ? '' : '这本帮助文档没有可显示的页面')
    );
    return;
  }
  v.tree.replaceChildren(buildList(nodes, '', Boolean(query), v.collapsed));
  const page = pageOf(v.tabId);
  if (page) markCurrent(v, topicKey(page));
}

function buildList(nodes: ChmTocNode[], prefix: string, expandAll: boolean, collapsed: Set<string>): HTMLUListElement {
  const list = document.createElement('ul');
  list.className = 'ml-chm-toc-list';
  nodes.forEach((node, i) => {
    const key = prefix ? `${prefix}.${i}` : String(i);
    const item = document.createElement('li');
    item.className = 'ml-chm-toc-item';
    const row = document.createElement('div');
    row.className = 'ml-chm-toc-row';
    if (node.c.length) {
      item.classList.add('has-children');
      if (expandAll || !collapsed.has(key)) item.classList.add('expanded');
      const twisty = document.createElement('button');
      twisty.type = 'button';
      twisty.className = 'ml-chm-toc-twisty';
      twisty.dataset.toggle = key;
      twisty.setAttribute('aria-label', (collapsed.has(key) ? '展开 ' : '折叠 ') + (node.t || '分组'));
      twisty.textContent = '▸';
      row.append(twisty);
    }
    const label = node.t || node.p;
    if (node.p) {
      const link = document.createElement('a');
      link.className = 'ml-chm-toc-link';
      link.href = '#';
      link.dataset.page = node.p;
      link.textContent = label;
      link.title = label;
      row.append(link);
    } else {
      const group = document.createElement('span');
      group.className = 'ml-chm-toc-link group';
      group.textContent = label;
      row.append(group);
    }
    item.append(row);
    if (node.c.length) item.append(buildList(node.c, key, expandAll, collapsed));
    list.append(item);
  });
  return list;
}

function hint(text: string): HTMLDivElement {
  const el = document.createElement('div');
  el.className = 'ml-chm-toc-empty';
  el.textContent = text;
  return el;
}
