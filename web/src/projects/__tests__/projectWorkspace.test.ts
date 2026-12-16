import { describe, expect, it } from 'vitest';
import fc from 'fast-check';

import {
  LOOSE_KEY,
  ancestorDirsWithin,
  filterTreeEntries,
  isPathInside,
  migrateWorkspaceSession,
  normalizeRootPath,
  planReveal,
  relativeToRoot,
  removeProject,
  renameProject,
  sanitizeProjects,
  sortProjects,
  togglePinProject,
  upsertProject,
  WorkspaceSessionStore,
  type ProjectEntry
} from '../ProjectWorkspace';
import { TabManager, type PersistedSession } from '../../tabs/TabManager';

let seq = 0;
const idf = () => `p_${++seq}`;

function v1Session(paths: string[]): PersistedSession {
  return {
    version: 1,
    activeIndex: 0,
    lastDirPath: '/work/a',
    tabs: paths.map(p => ({ filePath: p, dirPath: '/work/a', title: p.split('/').pop()!, format: 'markdown', isSourceMode: false }))
  };
}

describe('ProjectWorkspace · 路径工具', () => {
  it('normalizeRootPath 去掉末尾斜杠但保留根目录', () => {
    expect(normalizeRootPath('/work/a/')).toBe('/work/a');
    expect(normalizeRootPath('/work/a///')).toBe('/work/a');
    expect(normalizeRootPath('/')).toBe('/');
    expect(normalizeRootPath('  /work/a  ')).toBe('/work/a');
  });

  it('isPathInside 不把同前缀的兄弟目录当成子路径', () => {
    expect(isPathInside('/a/b', '/a/b/c.md')).toBe(true);
    expect(isPathInside('/a/b', '/a/b')).toBe(true);
    expect(isPathInside('/a/b/', '/a/b/x/y.md')).toBe(true);
    expect(isPathInside('/a/b', '/a/bc/x.md')).toBe(false);
    expect(isPathInside('/a/b', '/a')).toBe(false);
    expect(isPathInside('/', '/anything')).toBe(true);
  });

  it('relativeToRoot 返回项目内相对路径', () => {
    expect(relativeToRoot('/a/b', '/a/b/docs/x')).toBe('docs/x');
    expect(relativeToRoot('/a/b', '/a/b')).toBe('');
    expect(relativeToRoot('/a/b', '/z/q')).toBeNull();
  });

  it('ancestorDirsWithin 列出根目录（不含）到目标目录（含）之间的各级目录', () => {
    expect(ancestorDirsWithin('/r', '/r/a/b')).toEqual(['/r/a', '/r/a/b']);
    expect(ancestorDirsWithin('/r', '/r')).toEqual([]);
    expect(ancestorDirsWithin('/r', '/x/a')).toEqual([]);
  });

  it('filterTreeEntries：目录在前、忽略 node_modules/dist、只保留可编辑文件', () => {
    const out = filterTreeEntries(
      [
        { name: 'z.md', path: '/r/z.md', isDir: false },
        { name: 'node_modules', path: '/r/node_modules', isDir: true },
        { name: 'docs', path: '/r/docs', isDir: true },
        { name: 'dist', path: '/r/dist', isDir: true },
        { name: 'a.png', path: '/r/a.png', isDir: false },
        { name: 'a.md', path: '/r/a.md', isDir: false }
      ],
      name => name.endsWith('.md')
    );
    expect(out.map(e => e.name)).toEqual(['docs', 'a.md', 'z.md']);
  });
});

describe('ProjectWorkspace · 项目登记表', () => {
  it('upsertProject 按规范化路径去重，重复添加只更新时间', () => {
    const r1 = upsertProject([], '/work/alpha/', 100, idf);
    expect(r1.created).toBe(true);
    expect(r1.project).toMatchObject({ name: 'alpha', rootPath: '/work/alpha', lastOpenedAt: 100, pinned: false });

    const r2 = upsertProject(r1.projects, '/work/alpha', 200, idf);
    expect(r2.created).toBe(false);
    expect(r2.projects).toHaveLength(1);
    expect(r2.project.id).toBe(r1.project.id);
    expect(r2.project.lastOpenedAt).toBe(200);
  });

  it('renameProject 去空白，空名回退为文件夹名；不改 rootPath', () => {
    const { projects, project } = upsertProject([], '/work/alpha', 1, idf);
    const renamed = renameProject(projects, project.id, '  海外项目  ');
    expect(renamed[0].name).toBe('海外项目');
    expect(renamed[0].rootPath).toBe('/work/alpha');
    expect(renameProject(renamed, project.id, '   ')[0].name).toBe('alpha');
  });

  it('sortProjects：置顶在前，其余按最近打开倒序', () => {
    let list: ProjectEntry[] = [];
    list = upsertProject(list, '/w/a', 1, idf).projects;
    list = upsertProject(list, '/w/b', 3, idf).projects;
    list = upsertProject(list, '/w/c', 2, idf).projects;
    const aId = list.find(p => p.rootPath === '/w/a')!.id;
    list = togglePinProject(list, aId);
    expect(sortProjects(list).map(p => p.name)).toEqual(['a', 'b', 'c']);
    list = togglePinProject(list, aId);
    expect(sortProjects(list).map(p => p.name)).toEqual(['b', 'c', 'a']);
  });

  it('removeProject 只删除登记项', () => {
    const { projects, project } = upsertProject([], '/w/a', 1, idf);
    expect(removeProject(projects, project.id)).toEqual([]);
    expect(removeProject(projects, 'nope')).toHaveLength(1);
  });

  it('sanitizeProjects 丢弃损坏条目并按路径去重', () => {
    const out = sanitizeProjects({
      version: 1,
      projects: [
        { id: 'p1', name: 'A', rootPath: '/w/a', lastOpenedAt: 5, pinned: true },
        { id: 'p2', name: 'A2', rootPath: '/w/a/', lastOpenedAt: 6, pinned: false },
        { id: 'p3', rootPath: 42 },
        null,
        'garbage',
        { id: '', name: 'x', rootPath: '/w/x' },
        { id: 'p4', name: '', rootPath: '/w/d' }
      ]
    });
    expect(out.map(p => p.id)).toEqual(['p1', 'p4']);
    expect(out[1].name).toBe('d');
    expect(sanitizeProjects(null)).toEqual([]);
    expect(sanitizeProjects({ projects: 'x' })).toEqual([]);
  });
});

describe('ProjectWorkspace · 会话 v1→v2 迁移', () => {
  it('v1 会话整体迁入 __loose__，标签不丢', () => {
    const v1 = v1Session(['/work/a/x.md', '/work/a/y.md']);
    const v2 = migrateWorkspaceSession(v1, []);
    expect(v2.version).toBe(2);
    expect(v2.activeKey).toBe(LOOSE_KEY);
    expect(v2.sessions[LOOSE_KEY].tabs).toHaveLength(2);
    expect(v2.sessions[LOOSE_KEY].lastDirPath).toBe('/work/a');
  });

  it('空对象或损坏数据得到空 v2', () => {
    for (const raw of [undefined, null, {}, 'x', 42, { version: 1, tabs: 'bad' }]) {
      const v2 = migrateWorkspaceSession(raw, []);
      expect(v2).toEqual({ version: 2, activeKey: LOOSE_KEY, sessions: {} });
    }
  });

  it('v2 原样保留已登记项目的会话，丢弃已移除项目的会话，activeKey 失效回退', () => {
    const raw = {
      version: 2,
      activeKey: 'p_gone',
      sessions: {
        [LOOSE_KEY]: v1Session(['/l/a.md']),
        p_keep: { ...v1Session(['/k/a.md']), expandedDirs: ['/k/docs'] },
        p_gone: v1Session(['/g/a.md']),
        p_bad: { tabs: 'nope' }
      }
    };
    const v2 = migrateWorkspaceSession(raw, ['p_keep', 'p_bad']);
    expect(v2.activeKey).toBe(LOOSE_KEY);
    expect(Object.keys(v2.sessions).sort()).toEqual([LOOSE_KEY, 'p_keep']);
    expect(v2.sessions.p_keep.expandedDirs).toEqual(['/k/docs']);

    const v2b = migrateWorkspaceSession({ ...raw, activeKey: 'p_keep' }, ['p_keep']);
    expect(v2b.activeKey).toBe('p_keep');
  });
});

describe('ProjectWorkspace · WorkspaceSessionStore', () => {
  it('按 key 存取会话，toJSON 可再次迁移为等价结构', () => {
    const store = new WorkspaceSessionStore(migrateWorkspaceSession(undefined, []));
    store.setSession('p1', { ...v1Session(['/p1/a.md']), expandedDirs: ['/p1/d'] });
    store.setActive('p1');
    expect(store.activeKey).toBe('p1');
    expect(store.getSession('p1')?.tabs[0].filePath).toBe('/p1/a.md');
    expect(store.getSession('p2')).toBeNull();

    const again = migrateWorkspaceSession(JSON.parse(JSON.stringify(store.toJSON())), ['p1']);
    expect(again).toEqual(store.toJSON());

    store.removeSession('p1');
    expect(store.getSession('p1')).toBeNull();
    expect(store.activeKey).toBe(LOOSE_KEY);
  });

  it('countUnsavedDrafts 只统计未命名且有改动的草稿', () => {
    const store = new WorkspaceSessionStore(migrateWorkspaceSession(undefined, []));
    store.setSession('p1', {
      version: 1,
      activeIndex: 0,
      lastDirPath: null,
      tabs: [
        { filePath: null, dirPath: null, title: '未命名-1.md', format: 'markdown', isSourceMode: false, draftContent: 'x', isDirty: true },
        { filePath: null, dirPath: null, title: '未命名-2.md', format: 'markdown', isSourceMode: false, draftContent: '', isDirty: false },
        { filePath: '/p1/a.md', dirPath: '/p1', title: 'a.md', format: 'markdown', isSourceMode: false, draftContent: 'y', isDirty: true }
      ]
    });
    expect(store.countUnsavedDrafts('p1')).toBe(1);
    expect(store.countUnsavedDrafts('nope')).toBe(0);
  });
});

describe('ProjectWorkspace · 属性测试', () => {
  it('多个 TabManager 实例生成的标签 id 全局唯一', () => {
    fc.assert(
      fc.property(fc.array(fc.integer({ min: 1, max: 6 }), { minLength: 2, maxLength: 6 }), counts => {
        const ids = new Set<string>();
        let total = 0;
        for (const n of counts) {
          const mgr = new TabManager('');
          for (let i = 0; i < n; i++) mgr.createNewTab();
          mgr.getTabs().forEach(t => ids.add(t.id));
          total += mgr.getTabs().length;
        }
        return ids.size === total;
      }),
      { numRuns: 100 }
    );
  });

  it('随机切换项目与开关标签：每个项目的会话只包含本项目打开过的文件', () => {
    const projectKeys = [LOOSE_KEY, 'p1', 'p2', 'p3'];
    const opArb = fc.oneof(
      fc.record({ kind: fc.constant('switch' as const), key: fc.constantFrom(...projectKeys) }),
      fc.record({ kind: fc.constant('open' as const), n: fc.integer({ min: 0, max: 4 }) }),
      fc.record({ kind: fc.constant('close' as const), idx: fc.nat(5) })
    );

    fc.assert(
      fc.property(fc.array(opArb, { maxLength: 60 }), ops => {
        const store = new WorkspaceSessionStore(migrateWorkspaceSession(undefined, []));
        const hydrate = (key: string) => {
          const mgr = new TabManager('');
          const entry = store.getSession(key);
          if (entry && entry.tabs.length) {
            mgr.replaceAllWithRestoredTabs(entry.tabs.map(t => mgr.createDraftTabFromPersisted(t)), entry.activeIndex);
          }
          return mgr;
        };
        let active = LOOSE_KEY;
        let mgr = hydrate(active);
        // 模拟 main.ts 的切换流程：持久化当前 → 切换 key → 从会话重建
        const persist = () => store.setSession(active, mgr.toPersistedSession(null));

        for (const op of ops) {
          if (op.kind === 'switch') {
            persist();
            active = op.key;
            store.setActive(active);
            mgr = hydrate(active);
          } else if (op.kind === 'open') {
            const path = `/root/${active}/f${op.n}.md`;
            mgr.openOrActivateFile({ filePath: path, dirPath: `/root/${active}`, title: `f${op.n}.md`, rawContent: '# x', annotationStorage: 'inline_comment' });
          } else {
            const tabs = mgr.getTabs();
            mgr.closeTab(tabs[op.idx % tabs.length].id);
          }
        }
        persist();

        const json = store.toJSON();
        for (const [key, entry] of Object.entries(json.sessions)) {
          for (const t of entry.tabs) {
            if (t.filePath && !t.filePath.startsWith(`/root/${key}/`)) return false;
          }
          const paths = entry.tabs.map(t => t.filePath).filter(Boolean);
          if (new Set(paths).size !== paths.length) return false;
        }
        return json.activeKey === active;
      }),
      { numRuns: 300 }
    );
  });
});

describe('ProjectWorkspace · 在目录树中定位', () => {
  const proj = (id: string, rootPath: string): ProjectEntry => ({ id, name: id, rootPath, lastOpenedAt: 0, pinned: false });
  const all = [proj('alpha', '/w/alpha'), proj('beta', '/w/beta'), proj('beta-sub', '/w/beta/sub')];

  it('项目内的文件：返回要展开的祖先目录（由外向内，不含根目录）', () => {
    expect(planReveal('/w/alpha', '/w/alpha/docs/api/x.md', all)).toEqual({
      kind: 'ok',
      expand: ['/w/alpha/docs', '/w/alpha/docs/api']
    });
    expect(planReveal('/w/alpha', '/w/alpha/README.md', all)).toEqual({ kind: 'ok', expand: [] });
  });

  it('未保存的文档无法定位', () => {
    expect(planReveal('/w/alpha', null, all)).toEqual({ kind: 'untitled' });
    expect(planReveal('/w/alpha', '', all)).toEqual({ kind: 'untitled' });
  });

  it('项目外的文件：指出它归属的已登记项目（取最深的根目录），没有则为 null', () => {
    expect(planReveal('/w/alpha', '/w/beta/sub/y.md', all)).toEqual({ kind: 'outside', owner: all[2] });
    expect(planReveal('/w/alpha', '/w/beta/y.md', all)).toEqual({ kind: 'outside', owner: all[1] });
    expect(planReveal('/w/alpha', '/elsewhere/z.md', all)).toEqual({ kind: 'outside', owner: null });
    // 前缀相同但不是子路径
    expect(planReveal('/w/alpha', '/w/alpha2/z.md', [])).toEqual({ kind: 'outside', owner: null });
  });

  it('位于被隐藏目录（node_modules / dist / 点开头）中的文件：指出是哪个目录', () => {
    expect(planReveal('/w/alpha', '/w/alpha/node_modules/pkg/readme.md', all)).toEqual({ kind: 'hidden', dirName: 'node_modules' });
    expect(planReveal('/w/alpha', '/w/alpha/docs/.drafts/a.md', all)).toEqual({ kind: 'hidden', dirName: '.drafts' });
  });

  it('可定位时，展开的目录都在项目根目录之内（性质测试）', () => {
    const seg = fc.stringMatching(/^[a-z]{1,5}$/);
    fc.assert(fc.property(fc.array(seg, { minLength: 1, maxLength: 5 }), (segs) => {
      const plan = planReveal('/w/alpha', `/w/alpha/${segs.join('/')}.md`, all);
      expect(plan.kind).toBe('ok');
      if (plan.kind === 'ok') {
        expect(plan.expand).toHaveLength(segs.length - 1);
        plan.expand.forEach(d => expect(d.startsWith('/w/alpha/')).toBe(true));
      }
    }));
  });
});
