import { describe, expect, it } from 'vitest';
import fc from 'fast-check';

import {
  clearProjectNewFileDirUnder,
  pinNewFileDirFirst,
  isPathInside,
  normalizeNewFileDir,
  remapProjectNewFileDir,
  resolveNewFileDir,
  sanitizeProjects,
  setProjectNewFileDir,
  toRegistryFile,
  type ProjectEntry
} from '../ProjectWorkspace';
import { initialContentForNewFile, isUntouchedNewFile, timestampFileName } from '../FileOps';
import { TabManager } from '../../tabs/TabManager';

const proj = (over: Partial<ProjectEntry> = {}): ProjectEntry => ({
  id: 'p1', name: 'proj', rootPath: '/w/proj', lastOpenedAt: 1, pinned: false, ...over
});

describe('默认新建目录 · 规范化', () => {
  it.each([
    [undefined, ''],
    [null, ''],
    [42, ''],
    ['', ''],
    ['.', ''],
    ['  ', ''],
    ['inbox', 'inbox'],
    ['inbox/', 'inbox'],
    [' notes/inbox ', 'notes/inbox'],
    ['notes//inbox', 'notes/inbox'],
    ['./notes/./inbox', 'notes/inbox'],
    ['/abs/inbox', ''],
    ['../escape', ''],
    ['a/../../b', ''],
    ['a\u0000b', '']
  ])('%j → %j', (raw, want) => {
    expect(normalizeNewFileDir(raw)).toBe(want);
  });

  it('resolveNewFileDir：未设置为根目录，设置后拼成绝对路径', () => {
    expect(resolveNewFileDir(proj())).toBe('/w/proj');
    expect(resolveNewFileDir(proj({ newFileDir: 'inbox' }))).toBe('/w/proj/inbox');
    expect(resolveNewFileDir(proj({ rootPath: '/w/proj/', newFileDir: 'a/b' }))).toBe('/w/proj/a/b');
    // Hand-edited illegal value falls back to root
    expect(resolveNewFileDir(proj({ newFileDir: '../x' }))).toBe('/w/proj');
  });

  it('属性：任意输入解析结果都在项目根目录之内', () => {
    fc.assert(
      fc.property(fc.string(), (raw) => {
        const dir = resolveNewFileDir(proj({ newFileDir: raw }));
        expect(isPathInside('/w/proj', dir)).toBe(true);
      })
    );
  });
});

describe('默认新建目录 · 登记表读写', () => {
  it('sanitizeProjects 透传并规范化 newFileDir；空值不写出字段', () => {
    const out = sanitizeProjects({
      version: 1,
      projects: [
        { id: 'p1', name: 'A', rootPath: '/w/a', lastOpenedAt: 1, pinned: false, newFileDir: 'inbox/' },
        { id: 'p2', name: 'B', rootPath: '/w/b', lastOpenedAt: 1, pinned: false, newFileDir: '../x' },
        { id: 'p3', name: 'C', rootPath: '/w/c', lastOpenedAt: 1, pinned: false }
      ]
    });
    expect(out[0].newFileDir).toBe('inbox');
    expect('newFileDir' in out[1]).toBe(false);
    expect('newFileDir' in out[2]).toBe(false);
  });

  it('保存再读取后 newFileDir 不丢', () => {
    const saved = JSON.parse(JSON.stringify(toRegistryFile([proj({ newFileDir: 'inbox' })])));
    expect(sanitizeProjects(saved)[0].newFileDir).toBe('inbox');
  });

  it('setProjectNewFileDir：项目内目录存相对路径，根目录清除字段，项目外不变', () => {
    const list = [proj(), proj({ id: 'p2', rootPath: '/w/other' })];
    const set = setProjectNewFileDir(list, 'p1', '/w/proj/notes/inbox');
    expect(set[0].newFileDir).toBe('notes/inbox');
    expect(set[1]).toEqual(list[1]);

    const reset = setProjectNewFileDir(set, 'p1', '/w/proj');
    expect('newFileDir' in reset[0]).toBe(false);

    expect(setProjectNewFileDir(set, 'p1', '/w/projX/inbox')[0].newFileDir).toBe('notes/inbox');
  });
});

describe('默认新建目录 · 重命名与移到废纸篓', () => {
  const p = proj({ newFileDir: 'notes/inbox' });

  it('重命名默认目录自身、上级目录时随之更新', () => {
    expect(remapProjectNewFileDir(p, '/w/proj/notes/inbox', '/w/proj/notes/收件箱').newFileDir).toBe('notes/收件箱');
    expect(remapProjectNewFileDir(p, '/w/proj/notes', '/w/proj/n2').newFileDir).toBe('n2/inbox');
  });

  it('同前缀兄弟目录、无关目录、未设置的项目都不受影响', () => {
    expect(remapProjectNewFileDir(p, '/w/proj/note', '/w/proj/x')).toBe(p);
    expect(remapProjectNewFileDir(p, '/w/proj/notes/inbox2', '/w/proj/x')).toBe(p);
    const bare = proj();
    expect(remapProjectNewFileDir(bare, '/w/proj/notes', '/w/proj/x')).toBe(bare);
  });

  it('默认目录或其上级被移到废纸篓时清除设置，其他情况不变', () => {
    expect('newFileDir' in clearProjectNewFileDirUnder(p, '/w/proj/notes')).toBe(false);
    expect('newFileDir' in clearProjectNewFileDirUnder(p, '/w/proj/notes/inbox')).toBe(false);
    expect(clearProjectNewFileDirUnder(p, '/w/proj/notes/inbox2')).toBe(p);
    expect(clearProjectNewFileDirUnder(p, '/w/proj/notes/inbox/a.md')).toBe(p);
  });
});

describe('新建文件 · 文件名与空文件判断', () => {
  it('timestampFileName 支持指定扩展名，默认 md', () => {
    const d = new Date(2026, 11, 6, 9, 5);
    expect(timestampFileName(d)).toBe('2026-12-06-0905.md');
    expect(timestampFileName(d, 'json')).toBe('2026-12-06-0905.json');
    expect(timestampFileName(d, 'txt')).toBe('2026-12-06-0905.txt');
  });

  it('isUntouchedNewFile：空白或只有初始内容视为未动过', () => {
    const name = '2026-12-06-0905.md';
    expect(isUntouchedNewFile(name, '')).toBe(true);
    expect(isUntouchedNewFile(name, '  \n\n')).toBe(true);
    expect(isUntouchedNewFile(name, initialContentForNewFile(name))).toBe(true);
    expect(isUntouchedNewFile(name, '# 2026-12-06-0905\n')).toBe(true);
    expect(isUntouchedNewFile('a.json', '{\n  \n}\n')).toBe(true);
    expect(isUntouchedNewFile('a.json', '{}')).toBe(true);
    expect(isUntouchedNewFile('a.txt', '')).toBe(true);
  });

  it('isUntouchedNewFile：多写一个字符、改了标题都算动过', () => {
    const name = '2026-12-06-0905.md';
    expect(isUntouchedNewFile(name, '# 2026-12-06-0905\n\nx')).toBe(false);
    expect(isUntouchedNewFile(name, '# 周会纪要\n')).toBe(false);
    expect(isUntouchedNewFile('a.json', '{"a":1}')).toBe(false);
    expect(isUntouchedNewFile('a.txt', 'x')).toBe(false);
  });
});

describe('新建文件 · autoCreated 标记随会话持久化', () => {
  it('已落盘的自动新建文件在会话里保留标记，普通文件不带', () => {
    const mgr = new TabManager('');
    mgr.openOrActivateFile({
      filePath: '/w/proj/a.md', dirPath: '/w/proj', title: 'a.md', rawContent: '# a\n', annotationStorage: 'sidecar'
    });
    const auto = mgr.openOrActivateFile({
      filePath: '/w/proj/b.md', dirPath: '/w/proj', title: 'b.md', rawContent: '# b\n', annotationStorage: 'sidecar'
    }).tab;
    mgr.updateTab(auto.id, { autoCreated: true });

    const tabs = mgr.toPersistedSession(null).tabs;
    const a = tabs.find(t => t.filePath === '/w/proj/a.md')!;
    const b = tabs.find(t => t.filePath === '/w/proj/b.md')!;
    expect('autoCreated' in a).toBe(false);
    expect(b.autoCreated).toBe(true);
    // Saved files still don't carry a draft copy
    expect(b.draftContent).toBeUndefined();
  });

  it('从会话恢复草稿时带回 autoCreated', () => {
    const mgr = new TabManager('');
    const t = mgr.createDraftTabFromPersisted({
      filePath: '/w/proj/b.md', dirPath: '/w/proj', title: 'b.md', format: 'markdown', isSourceMode: false,
      draftContent: '# b', isDirty: true, autoCreated: true
    });
    expect(t.autoCreated).toBe(true);
  });
});

describe('关闭最后一个标签后的占位', () => {
  const openOne = (mgr: TabManager) =>
    mgr.openOrActivateFile({
      filePath: '/w/proj/a.md', dirPath: '/w/proj', title: 'a.md', rawContent: '# a\n', annotationStorage: 'sidecar'
    }).tab;

  it('默认（未归属模式）补一个未命名草稿，行为不变', () => {
    const mgr = new TabManager('# 欢迎');
    const t = openOne(mgr);
    const r = mgr.closeTab(t.id);
    expect(r.wasLastTab).toBe(true);
    expect(r.active.isWelcome).toBe(false);
    expect(r.active.filePath).toBeNull();
    expect(r.active.title).toMatch(/^未命名-\d+\.md$/);
  });

  it('项目模式补欢迎页：不产生只存在会话里的草稿', () => {
    const mgr = new TabManager('# 欢迎');
    const t = openOne(mgr);
    const r = mgr.closeTab(t.id, { whenEmpty: 'welcome' });
    expect(r.wasLastTab).toBe(true);
    expect(r.active.isWelcome).toBe(true);
    expect(r.active.content).toContain('欢迎');
    // An untouched welcome tab is not persisted, so nothing lives only in session.json
    expect(mgr.toPersistedSession(null).tabs).toEqual([]);
  });
});

describe('默认新建目录 · 在目录树中置顶', () => {
  const e = (name: string, isDir = true) => ({ name, path: `/w/proj/${name}`, isDir });
  const names = (list: { name: string }[]) => list.map(x => x.name);

  it('未设置时顺序不变', () => {
    const list = [e('archive'), e('docs'), e('a.md', false)];
    expect(pinNewFileDirFirst(list, proj())).toBe(list);
  });

  it('默认目录排到同级第一，其余保持原顺序', () => {
    const list = [e('archive'), e('docs'), e('inbox'), e('zeta'), e('a.md', false)];
    expect(names(pinNewFileDirFirst(list, proj({ newFileDir: 'inbox' })))).toEqual(['inbox', 'archive', 'docs', 'zeta', 'a.md']);
  });

  it('嵌套的默认目录：沿途各级上级目录也在各自层级置顶', () => {
    const p = proj({ newFileDir: 'notes/inbox' });
    expect(names(pinNewFileDirFirst([e('archive'), e('notes'), e('zeta')], p))).toEqual(['notes', 'archive', 'zeta']);
    const sub = [
      { name: 'a-sub', path: '/w/proj/notes/a-sub', isDir: true },
      { name: 'inbox', path: '/w/proj/notes/inbox', isDir: true }
    ];
    expect(names(pinNewFileDirFirst(sub, p))).toEqual(['inbox', 'a-sub']);
  });

  it('同名文件、同前缀目录不受影响', () => {
    const list = [e('archive'), e('inbox2'), e('inbox', false)];
    expect(names(pinNewFileDirFirst(list, proj({ newFileDir: 'inbox' })))).toEqual(['archive', 'inbox2', 'inbox']);
  });
});
