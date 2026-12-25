import {
  defaultExtensionForFormat,
  detectDocFormat,
  supportsInlineAnnotationComment,
  type DocFormat
} from '../editor/FileFormat';
import {
  extractAnnotationsFromMarkdown,
  type AnnotationItem
} from '../editor/Annotations';
import { extractFrontmatter } from '../editor/Frontmatter';

export interface TabSession {
  id: string;
  filePath: string | null;
  dirPath: string | null;
  title: string;
  format: DocFormat;
  content: string;           // Clean content (without frontmatter for markdown body, or full raw text for json/txt)
  frontmatter: string | null;
  annotations: AnnotationItem[];
  isDirty: boolean;
  isSourceMode: boolean;
  isWelcome: boolean;
  scrollTop: number;
  selection: { from: number; to: number };
  /** Created on disk by ⌘N inside a project: trashed on close if the user never wrote anything. */
  autoCreated?: boolean;
  /** File system times (ms) for the title bar; memory only, re-read from disk, never written to the session. */
  createdAt?: number | null;
  modifiedAt?: number | null;
  /** Open help book behind a CHM tab. Held in memory only; the book is reopened from `filePath`. */
  chmBookId?: string;
  /** Where a CHM tab starts when it has not been turned to a page yet. */
  chmHome?: string;
  /** Pages of the CHM book, used as a table of contents when the book has none. */
  chmPages?: string[];
}

export interface PersistedTabEntry {
  filePath: string | null;
  dirPath: string | null;
  title: string;
  format: DocFormat;
  isSourceMode: boolean;
  // Draft fields persisted when filePath is null or unsaved draft exists
  draftContent?: string;
  draftFrontmatter?: string | null;
  draftAnnotations?: AnnotationItem[];
  isDirty?: boolean;
  autoCreated?: boolean;
}

export type TabCloseScope = 'self' | 'others' | 'right' | 'left' | 'all';

export interface PersistedSession {
  version: 1;
  activeIndex: number;
  lastDirPath: string | null;
  tabs: PersistedTabEntry[];
}

// Module-level counter: tab ids must stay unique across TabManager instances (one per project session)
let globalTabIdSeq = 1;

export class TabManager {
  private tabs: TabSession[] = [];
  private activeTabId = '';
  private untitledSeq = 1;
  private readonly welcomeMd: string;
  /** Back/forward navigation history of visited tab IDs. */
  private navHistory: string[] = [];
  private navCursor = -1;
  private readonly maxNavHistory = 100;
  /** Most-recently-used order of live tab IDs (tail = most recent). */
  private mruStack: string[] = [];

  constructor(initialWelcomeMd = '') {
    this.welcomeMd = initialWelcomeMd;
    const first = this.buildWelcomeTab();
    this.tabs = [first];
    this.activeTabId = first.id;
    this.resetHistoryToActive();
  }

  getTabs(): readonly TabSession[] {
    return this.tabs;
  }

  getActiveTab(): TabSession {
    const found = this.tabs.find(t => t.id === this.activeTabId);
    if (found) return found;
    this.activeTabId = this.tabs[0].id;
    return this.tabs[0];
  }

  getTabById(tabId: string): TabSession | undefined {
    return this.tabs.find(t => t.id === tabId);
  }

  findTabByPath(filePath: string): TabSession | undefined {
    return this.tabs.find(t => t.filePath === filePath);
  }

  createNewTab(opts?: {
    format?: DocFormat;
    title?: string;
    rawContent?: string;
    dirPath?: string | null;
    insertAfterTabId?: string;
  }): TabSession {
    const format: DocFormat = opts?.format && opts.format !== 'unsupported' ? opts.format : 'markdown';
    const ext = defaultExtensionForFormat(format);
    const title = opts?.title || `未命名-${this.untitledSeq++}.${ext}`;
    const defaultContent =
      opts?.rawContent !== undefined
        ? opts.rawContent
        : format === 'json'
          ? '{\n  \n}\n'
          : format === 'text'
            ? ''
            : '# 新文档\n\n';

    const fallbackDir =
      this.tabs.find(t => t.id === this.activeTabId)?.dirPath ??
      this.tabs[0]?.dirPath ??
      null;

    const tab = this.buildTab({
      title,
      format,
      rawContent: defaultContent,
      dirPath: opts?.dirPath !== undefined ? opts.dirPath : fallbackDir,
      isWelcome: false
    });
    const afterIdx = opts?.insertAfterTabId
      ? this.tabs.findIndex(t => t.id === opts.insertAfterTabId)
      : -1;
    if (afterIdx >= 0) {
      this.tabs.splice(afterIdx + 1, 0, tab);
    } else {
      this.tabs.push(tab);
    }
    this.setActiveWithHistory(tab.id);
    return tab;
  }

  /**
   * A file that has a viewer but no editor, such as a CHM help book.
   * It carries no text: it is read-only, never dirty, and is reopened from its path.
   */
  openOrActivateViewOnlyFile(params: { filePath: string; dirPath: string; title: string; format: 'chm' }): { tab: TabSession; existed: boolean } {
    const existing = this.findTabByPath(params.filePath);
    if (existing) {
      this.setActiveWithHistory(existing.id);
      return { tab: existing, existed: true };
    }
    const welcome =
      this.tabs.length === 1 && this.tabs[0].isWelcome && !this.tabs[0].isDirty && !this.tabs[0].filePath
        ? this.tabs[0]
        : null;
    const tab =
      welcome ??
      this.buildTab({
        title: params.title,
        format: params.format,
        rawContent: '',
        dirPath: params.dirPath,
        isWelcome: false
      });
    // Take the place of an untouched welcome tab so the first file does not leave clutter.
    tab.filePath = params.filePath;
    tab.dirPath = params.dirPath;
    tab.title = params.title;
    tab.format = params.format;
    tab.content = '';
    tab.frontmatter = null;
    tab.annotations = [];
    tab.isDirty = false;
    tab.isWelcome = false;
    if (!welcome) this.tabs.push(tab);
    this.setActiveWithHistory(tab.id);
    return { tab, existed: false };
  }

  openOrActivateFile(params: {
    filePath: string;
    dirPath: string;
    title: string;
    rawContent: string;
    annotationStorage: 'inline_comment' | 'sidecar';
    sidecarItems?: AnnotationItem[];
  }): { tab: TabSession; existed: boolean } {
    const existing = this.findTabByPath(params.filePath);
    if (existing) {
      this.setActiveWithHistory(existing.id);
      return { tab: existing, existed: true };
    }

    const format = detectDocFormat(params.filePath);
    if (format === 'unsupported') {
      throw new Error(`暂不支持编辑该文件格式：${params.title}`);
    }

    let cleanContent = params.rawContent;
    let annotations: AnnotationItem[] = [];

    if (supportsInlineAnnotationComment(format) && params.annotationStorage === 'inline_comment') {
      const parsed = extractAnnotationsFromMarkdown(params.rawContent);
      cleanContent = parsed.cleanMarkdown;
      annotations = parsed.items;
    } else {
      // Even in sidecar mode for Markdown, strip trailing inline comment if file came from another user
      if (supportsInlineAnnotationComment(format)) {
        const parsed = extractAnnotationsFromMarkdown(params.rawContent);
        cleanContent = parsed.cleanMarkdown;
        annotations = Array.isArray(params.sidecarItems) && params.sidecarItems.length > 0
          ? params.sidecarItems
          : parsed.items;
      } else {
        annotations = Array.isArray(params.sidecarItems) ? params.sidecarItems : [];
      }
    }

    let frontmatter: string | null = null;
    let body = cleanContent;
    if (format === 'markdown') {
      const fm = extractFrontmatter(cleanContent);
      frontmatter = fm.frontmatter;
      body = fm.body;
    }

    // Replace initial untouched welcome tab so opening first file doesn't leave clutter
    if (this.tabs.length === 1 && this.tabs[0].isWelcome && !this.tabs[0].isDirty && !this.tabs[0].filePath) {
      const target = this.tabs[0];
      target.filePath = params.filePath;
      target.dirPath = params.dirPath;
      target.title = params.title;
      target.format = format;
      target.content = body;
      target.frontmatter = frontmatter;
      target.annotations = annotations;
      target.isDirty = false;
      target.isSourceMode = false;
      target.isWelcome = false;
      target.scrollTop = 0;
      target.selection = { from: 0, to: 0 };
      this.setActiveWithHistory(target.id);
      return { tab: target, existed: false };
    }

    const nextTab: TabSession = {
      id: this.nextId(),
      filePath: params.filePath,
      dirPath: params.dirPath,
      title: params.title,
      format,
      content: body,
      frontmatter,
      annotations,
      isDirty: false,
      isSourceMode: false,
      isWelcome: false,
      scrollTop: 0,
      selection: { from: 0, to: 0 }
    };
    this.tabs.push(nextTab);
    this.setActiveWithHistory(nextTab.id);
    return { tab: nextTab, existed: false };
  }

  activateTab(tabId: string): TabSession {
    const found = this.tabs.find(t => t.id === tabId);
    if (found) {
      this.setActiveWithHistory(found.id);
      return found;
    }
    return this.getActiveTab();
  }

  activateAdjacentTab(delta: 1 | -1): TabSession {
    if (this.tabs.length <= 1) return this.getActiveTab();
    const idx = this.tabs.findIndex(t => t.id === this.activeTabId);
    const cur = idx >= 0 ? idx : 0;
    const nextIdx = (cur + delta + this.tabs.length) % this.tabs.length;
    this.setActiveWithHistory(this.tabs[nextIdx].id);
    return this.tabs[nextIdx];
  }

  activateTabByIndex(zeroBasedIndex: number): TabSession {
    if (this.tabs.length === 0) return this.getActiveTab();
    const clamped = Math.max(0, Math.min(zeroBasedIndex, this.tabs.length - 1));
    this.setActiveWithHistory(this.tabs[clamped].id);
    return this.tabs[clamped];
  }

  canGoBack(): boolean {
    return this.navCursor > 0;
  }

  canGoForward(): boolean {
    return this.navCursor >= 0 && this.navCursor < this.navHistory.length - 1;
  }

  peekBackTab(): TabSession | undefined {
    if (!this.canGoBack()) return undefined;
    return this.getTabById(this.navHistory[this.navCursor - 1]);
  }

  peekForwardTab(): TabSession | undefined {
    if (!this.canGoForward()) return undefined;
    return this.getTabById(this.navHistory[this.navCursor + 1]);
  }

  goBack(): TabSession | null {
    if (!this.canGoBack()) return null;
    this.navCursor -= 1;
    const targetId = this.navHistory[this.navCursor];
    const found = this.getTabById(targetId);
    if (!found) {
      this.pruneNavAndMru();
      return null;
    }
    this.activeTabId = found.id;
    this.touchMru(found.id);
    return found;
  }

  goForward(): TabSession | null {
    if (!this.canGoForward()) return null;
    this.navCursor += 1;
    const targetId = this.navHistory[this.navCursor];
    const found = this.getTabById(targetId);
    if (!found) {
      this.pruneNavAndMru();
      return null;
    }
    this.activeTabId = found.id;
    this.touchMru(found.id);
    return found;
  }

  updateTab(tabId: string, patch: Partial<Omit<TabSession, 'id'>>): TabSession | undefined {
    const target = this.tabs.find(t => t.id === tabId);
    if (!target) return undefined;
    Object.assign(target, patch);
    if (patch.filePath || patch.title) {
      const detected = detectDocFormat(target.filePath || target.title);
      if (detected !== 'unsupported') {
        target.format = detected;
      }
    }
    return target;
  }

  getTabsToClose(targetTabId: string, scope: TabCloseScope): TabSession[] {
    if (scope === 'all') return [...this.tabs];
    const idx = this.tabs.findIndex(t => t.id === targetTabId);
    if (idx < 0) return [];
    switch (scope) {
      case 'self':
        return [this.tabs[idx]];
      case 'others':
        return this.tabs.filter(t => t.id !== targetTabId);
      case 'right':
        return this.tabs.slice(idx + 1);
      case 'left':
        return this.tabs.slice(0, idx);
    }
  }

  /**
   * `whenEmpty` decides what replaces the last tab: an untitled draft (loose mode), or the welcome page
   * (project mode, where every new document must go through ⌘N and land on disk).
   */
  closeTabs(
    tabIds: readonly string[],
    preferredActiveId?: string,
    opts?: { whenEmpty?: 'draft' | 'welcome' }
  ): {
    closed: TabSession[];
    active: TabSession;
    wasLastTab: boolean;
  } {
    if (tabIds.length === 0) {
      return { closed: [], active: this.getActiveTab(), wasLastTab: false };
    }
    const closeSet = new Set(tabIds);
    const prevActiveId = this.activeTabId;
    const prevActiveIdx = this.tabs.findIndex(t => t.id === prevActiveId);
    let survivingBeforePrevActive = 0;
    const closed: TabSession[] = [];
    const surviving: TabSession[] = [];

    this.tabs.forEach((t, i) => {
      if (closeSet.has(t.id)) {
        closed.push(t);
      } else {
        surviving.push(t);
        if (prevActiveIdx >= 0 && i < prevActiveIdx) {
          survivingBeforePrevActive++;
        }
      }
    });

    if (closed.length === 0) {
      return { closed: [], active: this.getActiveTab(), wasLastTab: false };
    }

    this.tabs = surviving;
    if (this.tabs.length === 0) {
      if (opts?.whenEmpty === 'welcome') {
        const welcome = this.buildWelcomeTab();
        this.tabs = [welcome];
        this.activeTabId = welcome.id;
        this.resetHistoryToActive();
        return { closed, active: welcome, wasLastTab: true };
      }
      const fallbackDir =
        closed.find(t => t.id === prevActiveId)?.dirPath ??
        closed[closed.length - 1]?.dirPath ??
        null;
      const fresh = this.createNewTab({ format: 'markdown', dirPath: fallbackDir });
      this.resetHistoryToActive();
      return { closed, active: fresh, wasLastTab: true };
    }

    if (!this.tabs.some(t => t.id === this.activeTabId)) {
      if (preferredActiveId && this.tabs.some(t => t.id === preferredActiveId)) {
        this.activeTabId = preferredActiveId;
      } else {
        // Prefer the most recently visited surviving tab rather than a mechanical neighbor.
        const survivingIds = new Set(this.tabs.map(t => t.id));
        let recentId: string | null = null;
        for (let i = this.mruStack.length - 1; i >= 0; i -= 1) {
          if (survivingIds.has(this.mruStack[i])) {
            recentId = this.mruStack[i];
            break;
          }
        }
        if (recentId) {
          this.activeTabId = recentId;
        } else {
          const fallbackIdx = Math.min(survivingBeforePrevActive, this.tabs.length - 1);
          this.activeTabId = this.tabs[fallbackIdx].id;
        }
      }
    }

    this.pruneNavAndMru();
    return { closed, active: this.getActiveTab(), wasLastTab: false };
  }

  closeTab(tabId: string, opts?: { whenEmpty?: 'draft' | 'welcome' }): {
    closed: TabSession | null;
    active: TabSession;
    wasLastTab: boolean;
  } {
    const res = this.closeTabs([tabId], undefined, opts);
    return {
      closed: res.closed[0] ?? null,
      active: res.active,
      wasLastTab: res.wasLastTab
    };
  }

  /** Move a tab to sit right after `anchorId` (used when a file created from a tab's menu opens elsewhere). */
  moveTabAfter(tabId: string, anchorId: string): void {
    if (tabId === anchorId) return;
    const from = this.tabs.findIndex(t => t.id === tabId);
    if (from < 0 || !this.tabs.some(t => t.id === anchorId)) return;
    const [tab] = this.tabs.splice(from, 1);
    const anchorIdx = this.tabs.findIndex(t => t.id === anchorId);
    this.tabs.splice(anchorIdx + 1, 0, tab);
  }

  hasUnsavedUntitledTabs(): TabSession[] {
    return this.tabs.filter(t => !t.filePath && t.isDirty && !t.isWelcome);
  }

  toPersistedSession(currentDirPath: string | null): PersistedSession {
    const activeIdx = Math.max(
      0,
      this.tabs.findIndex(t => t.id === this.activeTabId)
    );
    const entries: PersistedTabEntry[] = this.tabs
      .filter(t => !t.isWelcome || t.isDirty || Boolean(t.filePath))
      .map((t) => {
        const keepDraft = !t.filePath || t.isDirty;
        return {
          filePath: t.filePath,
          dirPath: t.dirPath,
          title: t.title,
          format: t.format,
          isSourceMode: t.isSourceMode,
          ...(t.autoCreated ? { autoCreated: true } : {}),
          ...(keepDraft
            ? {
                draftContent: t.content,
                draftFrontmatter: t.frontmatter,
                draftAnnotations: t.annotations,
                isDirty: t.isDirty
              }
            : {})
        };
      });

    return {
      version: 1,
      activeIndex: Math.min(activeIdx, Math.max(0, entries.length - 1)),
      lastDirPath: currentDirPath,
      tabs: entries
    };
  }

  replaceAllWithRestoredTabs(restored: TabSession[], activeIndex: number): TabSession {
    if (!restored.length) return this.getActiveTab();
    this.tabs = restored;
    const safeIdx = Math.max(0, Math.min(activeIndex, restored.length - 1));
    this.activeTabId = restored[safeIdx].id;
    this.resetHistoryToActive();
    return this.getActiveTab();
  }

  createDraftTabFromPersisted(entry: PersistedTabEntry): TabSession {
    const format: DocFormat =
      entry.format && entry.format !== 'unsupported'
        ? entry.format
        : detectDocFormat(entry.filePath || entry.title);
    return {
      id: this.nextId(),
      filePath: entry.filePath,
      dirPath: entry.dirPath,
      title: entry.title || '未命名.md',
      format: format === 'unsupported' ? 'markdown' : format,
      content: entry.draftContent ?? '',
      frontmatter: entry.draftFrontmatter ?? null,
      annotations: Array.isArray(entry.draftAnnotations) ? entry.draftAnnotations : [],
      isDirty: Boolean(entry.isDirty),
      isSourceMode: Boolean(entry.isSourceMode),
      isWelcome: false,
      scrollTop: 0,
      selection: { from: 0, to: 0 },
      ...(entry.autoCreated ? { autoCreated: true } : {})
    };
  }

  private buildWelcomeTab(): TabSession {
    return this.buildTab({ title: '欢迎使用.md', format: 'markdown', rawContent: this.welcomeMd, isWelcome: true });
  }

  private buildTab(opts: {
    title: string;
    format: DocFormat;
    rawContent: string;
    filePath?: string | null;
    dirPath?: string | null;
    isWelcome?: boolean;
  }): TabSession {
    let frontmatter: string | null = null;
    let body = opts.rawContent;
    if (opts.format === 'markdown') {
      const fm = extractFrontmatter(opts.rawContent);
      frontmatter = fm.frontmatter;
      body = fm.body;
    }
    return {
      id: this.nextId(),
      filePath: opts.filePath ?? null,
      dirPath: opts.dirPath ?? null,
      title: opts.title,
      format: opts.format,
      content: body,
      frontmatter,
      annotations: [],
      isDirty: false,
      isSourceMode: false,
      isWelcome: Boolean(opts.isWelcome),
      scrollTop: 0,
      selection: { from: 0, to: 0 }
    };
  }

  private resetHistoryToActive(): void {
    this.navHistory = this.activeTabId ? [this.activeTabId] : [];
    this.navCursor = this.navHistory.length - 1;
    this.mruStack = this.activeTabId ? [this.activeTabId] : [];
  }

  private touchMru(tabId: string): void {
    if (!tabId) return;
    this.mruStack = this.mruStack.filter(id => id !== tabId);
    this.mruStack.push(tabId);
  }

  private setActiveWithHistory(tabId: string): void {
    this.activeTabId = tabId;
    this.touchMru(tabId);
    if (this.navCursor >= 0 && this.navHistory[this.navCursor] === tabId) return;
    if (this.navCursor < this.navHistory.length - 1) {
      this.navHistory = this.navHistory.slice(0, this.navCursor + 1);
    }
    this.navHistory.push(tabId);
    if (this.navHistory.length > this.maxNavHistory) {
      this.navHistory.shift();
    }
    this.navCursor = this.navHistory.length - 1;
  }

  private pruneNavAndMru(): void {
    const liveIds = new Set(this.tabs.map(t => t.id));
    this.mruStack = this.mruStack.filter(id => liveIds.has(id));

    const nextHistory: string[] = [];
    let nextCursor = -1;
    for (let i = 0; i < this.navHistory.length; i += 1) {
      const id = this.navHistory[i];
      if (!liveIds.has(id)) continue;
      if (nextHistory[nextHistory.length - 1] !== id) {
        nextHistory.push(id);
      }
      if (i <= this.navCursor) {
        nextCursor = nextHistory.length - 1;
      }
    }

    this.navHistory = nextHistory;
    this.navCursor = Math.min(nextCursor, nextHistory.length - 1);

    if (this.activeTabId && liveIds.has(this.activeTabId)) {
      this.touchMru(this.activeTabId);
      if (this.navHistory.length === 0) {
        this.navHistory = [this.activeTabId];
        this.navCursor = 0;
      } else if (this.navCursor < 0) {
        this.navCursor = 0;
        if (this.navHistory[0] !== this.activeTabId) {
          this.navHistory.unshift(this.activeTabId);
        }
      } else if (this.navHistory[this.navCursor] !== this.activeTabId) {
        if (this.navCursor > 0 && this.navHistory[this.navCursor - 1] === this.activeTabId) {
          this.navCursor -= 1;
        } else if (this.navCursor + 1 < this.navHistory.length && this.navHistory[this.navCursor + 1] === this.activeTabId) {
          this.navCursor += 1;
        } else {
          this.navHistory = this.navHistory.slice(0, this.navCursor + 1);
          this.navHistory.push(this.activeTabId);
          if (this.navHistory.length > this.maxNavHistory) {
            this.navHistory.shift();
          }
          this.navCursor = this.navHistory.length - 1;
        }
      }
    }
  }

  private nextId(): string {
    return `tab_${globalTabIdSeq++}_${Date.now().toString(36)}`;
  }
}
