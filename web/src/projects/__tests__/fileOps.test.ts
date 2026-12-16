import { describe, expect, it } from 'vitest';
import fc from 'fast-check';

import {
  initialContentForNewFile,
  joinPath,
  parentDir,
  planCreate,
  planRename,
  planTrash,
  remapPath,
  remapSessionEntry,
  resolveCreateDir,
  timestampFileName,
  uniqueEntryName,
  validateEntryName
} from '../FileOps';
import type { ProjectSessionEntry } from '../ProjectWorkspace';

const ROOT = '/w/proj';

describe('FileOps · 名称校验', () => {
  it('合法名称去掉首尾空白后通过', () => {
    expect(validateEntryName('  笔记 2026.md ')).toEqual({ ok: true, name: '笔记 2026.md' });
  });

  it.each([
    ['', '名称不能为空'],
    ['   ', '名称不能为空'],
    ['a/b.md', '不能包含'],
    ['a\u0000b', '不能包含'],
    ['.', '不能'],
    ['..', '不能'],
    ['.env', '以 . 开头'],
    ['a'.repeat(256), '过长']
  ])('非法名称 %j 被拒绝', (name, msg) => {
    const r = validateEntryName(name);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toContain(msg);
  });

  it('按 UTF-8 字节计算长度（中文 3 字节）', () => {
    expect(validateEntryName('中'.repeat(85)).ok).toBe(true); // 255 bytes
    expect(validateEntryName('中'.repeat(86)).ok).toBe(false); // 258 bytes
  });
});

describe('FileOps · 路径工具', () => {
  it('joinPath / parentDir', () => {
    expect(joinPath('/w/proj/', 'a.md')).toBe('/w/proj/a.md');
    expect(joinPath('/', 'a.md')).toBe('/a.md');
    expect(parentDir('/w/proj/a.md')).toBe('/w/proj');
    expect(parentDir('/a.md')).toBe('/');
  });

  it('remapPath：自身与子路径重映射，同前缀兄弟不受影响', () => {
    expect(remapPath('/w/p/docs', '/w/p/docs', '/w/p/guide')).toBe('/w/p/guide');
    expect(remapPath('/w/p/docs/a.md', '/w/p/docs', '/w/p/guide')).toBe('/w/p/guide/a.md');
    expect(remapPath('/w/p/docs2/a.md', '/w/p/docs', '/w/p/guide')).toBe('/w/p/docs2/a.md');
    expect(remapPath('/x/y', '/w/p/docs', '/w/p/guide')).toBe('/x/y');
  });

  it('属性：remapPath 再反向映射可还原（对受影响路径）', () => {
    const seg = fc.stringMatching(/^[a-z0-9]{1,6}$/);
    fc.assert(
      fc.property(fc.array(seg, { minLength: 1, maxLength: 4 }), fc.array(seg, { maxLength: 3 }), seg, (base, rest, newName) => {
        const from = '/' + base.join('/');
        const to = joinPath(parentDir(from), newName + '_n');
        const p = [from, ...rest].join('/');
        return remapPath(remapPath(p, from, to), to, from) === p;
      }),
      { numRuns: 300 }
    );
  });
});

describe('FileOps · planCreate', () => {
  it('新建文件无扩展名时补 .md', () => {
    expect(planCreate(ROOT, ROOT, '需求说明', 'file')).toEqual({ ok: true, path: '/w/proj/需求说明.md', name: '需求说明.md' });
  });

  it('新建文件保留可编辑扩展名，拒绝不支持的扩展名', () => {
    expect(planCreate(ROOT, `${ROOT}/docs`, 'a.json', 'file')).toMatchObject({ ok: true, path: '/w/proj/docs/a.json' });
    const bad = planCreate(ROOT, ROOT, 'a.png', 'file');
    expect(bad.ok).toBe(false);
    if (!bad.ok) expect(bad.error).toContain('不支持');
  });

  it('文件夹不补扩展名', () => {
    expect(planCreate(ROOT, ROOT, 'assets.v2', 'dir')).toMatchObject({ ok: true, path: '/w/proj/assets.v2' });
  });

  it('父目录在项目之外时拒绝', () => {
    const r = planCreate(ROOT, '/w/other', 'a.md', 'file');
    expect(r.ok).toBe(false);
  });

  it('非法名称透传错误', () => {
    expect(planCreate(ROOT, ROOT, '../escape', 'file').ok).toBe(false);
  });
});

describe('FileOps · planRename', () => {
  it('同级改名', () => {
    expect(planRename(ROOT, `${ROOT}/docs/a.md`, 'b.md')).toEqual({ ok: true, path: '/w/proj/docs/b.md', name: 'b.md' });
  });

  it('名称未变化时拒绝', () => {
    const r = planRename(ROOT, `${ROOT}/a.md`, ' a.md ');
    expect(r.ok).toBe(false);
  });

  it('不能重命名项目根目录或项目外路径', () => {
    expect(planRename(ROOT, ROOT, 'x').ok).toBe(false);
    expect(planRename(ROOT, '/w/other/a.md', 'b.md').ok).toBe(false);
  });

  it('文件改成不支持的扩展名时拒绝，目录不受扩展名限制', () => {
    expect(planRename(ROOT, `${ROOT}/a.md`, 'a.png', false).ok).toBe(false);
    expect(planRename(ROOT, `${ROOT}/docs`, 'docs.old', true).ok).toBe(true);
  });
});

describe('FileOps · planTrash', () => {
  it('只允许项目内且非根目录', () => {
    expect(planTrash(ROOT, `${ROOT}/a.md`)).toEqual({ ok: true, path: '/w/proj/a.md' });
    expect(planTrash(ROOT, ROOT).ok).toBe(false);
    expect(planTrash(ROOT, '/w/projX/a.md').ok).toBe(false);
  });
});

describe('FileOps · 初始内容', () => {
  it('按格式给出初始内容', () => {
    expect(initialContentForNewFile('周报.md')).toBe('# 周报\n\n');
    expect(initialContentForNewFile('a.json')).toBe('{\n  \n}\n');
    expect(initialContentForNewFile('a.txt')).toBe('');
  });
});

describe('FileOps · 会话路径重映射', () => {
  it('重映射标签的 filePath/dirPath/title、lastDirPath 与 expandedDirs', () => {
    const entry: ProjectSessionEntry = {
      version: 1,
      activeIndex: 0,
      lastDirPath: '/w/p/docs',
      expandedDirs: ['/w/p/docs', '/w/p/docs/api', '/w/p/docs2'],
      tabs: [
        { filePath: '/w/p/docs/a.md', dirPath: '/w/p/docs', title: 'a.md', format: 'markdown', isSourceMode: false },
        { filePath: '/w/p/docs2/b.md', dirPath: '/w/p/docs2', title: 'b.md', format: 'markdown', isSourceMode: false },
        { filePath: null, dirPath: '/w/p/docs', title: '未命名-1.md', format: 'markdown', isSourceMode: false, draftContent: 'x' }
      ]
    };
    const out = remapSessionEntry(entry, '/w/p/docs', '/w/p/guide');
    expect(out.lastDirPath).toBe('/w/p/guide');
    expect(out.expandedDirs).toEqual(['/w/p/guide', '/w/p/guide/api', '/w/p/docs2']);
    expect(out.tabs[0]).toMatchObject({ filePath: '/w/p/guide/a.md', dirPath: '/w/p/guide', title: 'a.md' });
    expect(out.tabs[1]).toMatchObject({ filePath: '/w/p/docs2/b.md' });
    expect(out.tabs[2]).toMatchObject({ filePath: null, dirPath: '/w/p/guide' });
  });

  it('重命名文件本身时标题跟随新文件名', () => {
    const entry: ProjectSessionEntry = {
      version: 1,
      activeIndex: 0,
      lastDirPath: null,
      tabs: [{ filePath: '/w/p/a.md', dirPath: '/w/p', title: 'a.md', format: 'markdown', isSourceMode: false }]
    };
    expect(remapSessionEntry(entry, '/w/p/a.md', '/w/p/b.json').tabs[0]).toMatchObject({
      filePath: '/w/p/b.json',
      title: 'b.json',
      format: 'json'
    });
  });
});


describe('FileOps · 默认文件名', () => {
  it('时间戳格式 YYYY-MM-DD-HHmm.md，按本地时间补零', () => {
    expect(timestampFileName(new Date(2026, 0, 5, 9, 7))).toBe('2026-01-05-0907.md');
    expect(timestampFileName(new Date(2026, 11, 15, 23, 30))).toBe('2026-12-15-2330.md');
  });

  it('文件重名时追加 -2、-3，保留扩展名；比较不区分大小写（APFS）', () => {
    expect(uniqueEntryName('a.md', ['b.md'], 'file')).toBe('a.md');
    expect(uniqueEntryName('a.md', ['A.md'], 'file')).toBe('a-2.md');
    expect(uniqueEntryName('a.md', ['a.md', 'a-2.md'], 'file')).toBe('a-3.md');
    expect(uniqueEntryName('README', ['README'], 'file')).toBe('README-2');
  });

  it('文件夹重名时按 Finder 习惯追加「 2」', () => {
    expect(uniqueEntryName('新建文件夹', [], 'dir')).toBe('新建文件夹');
    expect(uniqueEntryName('新建文件夹', ['新建文件夹', '新建文件夹 2'], 'dir')).toBe('新建文件夹 3');
  });
});

describe('FileOps · 工具栏新建的目标目录', () => {
  const root = '/w/p';

  it('选中了文件夹：建在该文件夹里', () => {
    expect(resolveCreateDir(root, '/w/p/notes', '/w/p/a.md')).toBe('/w/p/notes');
  });

  it('没有选中文件夹：建在当前文件所在的文件夹', () => {
    expect(resolveCreateDir(root, null, '/w/p/notes/sub/x.md')).toBe('/w/p/notes/sub');
    expect(resolveCreateDir(root, null, '/w/p/a.md')).toBe('/w/p');
  });

  it('选中的文件夹或当前文件不在项目内时，退回项目根目录', () => {
    expect(resolveCreateDir(root, '/w/other', null)).toBe('/w/p');
    expect(resolveCreateDir(root, null, '/w/other/x.md')).toBe('/w/p');
    expect(resolveCreateDir(root, null, null)).toBe('/w/p');
    // 前缀相同但不是子目录
    expect(resolveCreateDir(root, '/w/p2', '/w/p2/x.md')).toBe('/w/p');
  });

  it('结果总在项目根目录之内（性质测试）', () => {
    const seg = fc.stringMatching(/^[a-z0-9]{1,6}$/);
    fc.assert(fc.property(
      fc.option(fc.array(seg, { maxLength: 3 }).map(a => '/' + ['w', ...a].join('/'))),
      fc.option(fc.array(seg, { minLength: 1, maxLength: 4 }).map(a => '/' + ['w', ...a].join('/'))),
      (dir, file) => {
        const out = resolveCreateDir(root, dir, file);
        expect(out === root || out.startsWith(root + '/')).toBe(true);
      }
    ));
  });
});
