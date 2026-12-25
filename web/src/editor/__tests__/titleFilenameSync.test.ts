import { describe, it, expect } from 'vitest';
import {
  evaluateTitleFilenameSync,
  extractLeadingH1Title,
  isProtectedDocFilename,
  sanitizeTitleToFilename
} from '../TitleFilenameSync';

describe('TitleFilenameSync', () => {
  it('extracts leading H1 title and strips inline markdown formatting', () => {
    expect(extractLeadingH1Title('# 架构评审笔记\n\n正文')).toBe('架构评审笔记');
    expect(extractLeadingH1Title('\n\n# **核心** `API` [说明](https://example.com) ##\n')).toBe('核心 API 说明');
    expect(extractLeadingH1Title('## 二级标题\n\n正文')).toBeNull();
    expect(extractLeadingH1Title('普通段落\n# 不是首行')).toBeNull();
  });

  it('sanitizes filesystem-hostile characters and avoids duplicating extensions', () => {
    expect(sanitizeTitleToFilename('Q4 / 复盘: 计划?', '.md')).toBe('Q4 - 复盘- 计划.md');
    expect(sanitizeTitleToFilename('...隐藏名...', '.md')).toBe('隐藏名.md');
    expect(sanitizeTitleToFilename('设计稿.md', '.md')).toBe('设计稿.md');
    expect(sanitizeTitleToFilename('///:::', '.md')).toBeNull();
  });

  it('auto-syncs newly auto-created project files and unsaved drafts', () => {
    const autoNew = evaluateTitleFilenameSync({
      format: 'markdown',
      currentTitle: '2026-12-25-1320.md',
      filePath: '/repo/notes/2026-12-25-1320.md',
      autoCreated: true,
      markdownBody: '# 周会纪要\n\n讨论内容'
    });
    expect(autoNew).toEqual({ kind: 'auto', targetName: '周会纪要.md', h1: '周会纪要' });

    const draft = evaluateTitleFilenameSync({
      format: 'markdown',
      currentTitle: '未命名-1.md',
      filePath: null,
      markdownBody: '# 灵感草稿\n'
    });
    expect(draft).toEqual({ kind: 'auto', targetName: '灵感草稿.md', h1: '灵感草稿' });

    const untouchedDraft = evaluateTitleFilenameSync({
      format: 'markdown',
      currentTitle: '未命名-1.md',
      filePath: null,
      markdownBody: '# 新文档\n'
    });
    expect(untouchedDraft).toEqual({ kind: 'none' });
  });

  it('suggests rename pill for existing normal markdown files, while protecting README / AGENTS / CLAUDE', () => {
    const normal = evaluateTitleFilenameSync({
      format: 'markdown',
      currentTitle: 'old-note.md',
      filePath: '/repo/old-note.md',
      autoCreated: false,
      markdownBody: '# 新标题\n\n正文'
    });
    expect(normal).toEqual({ kind: 'suggest', targetName: '新标题.md', h1: '新标题' });

    // Dismissed for this exact H1 -> none; changed to another H1 -> suggest again
    expect(
      evaluateTitleFilenameSync({
        format: 'markdown',
        currentTitle: 'old-note.md',
        filePath: '/repo/old-note.md',
        autoCreated: false,
        markdownBody: '# 新标题\n\n正文',
        dismissedForH1: '新标题'
      })
    ).toEqual({ kind: 'none' });
    expect(
      evaluateTitleFilenameSync({
        format: 'markdown',
        currentTitle: 'old-note.md',
        filePath: '/repo/old-note.md',
        autoCreated: false,
        markdownBody: '# 更新后的标题\n\n正文',
        dismissedForH1: '新标题'
      })
    ).toEqual({ kind: 'suggest', targetName: '更新后的标题.md', h1: '更新后的标题' });

    for (const name of ['README.md', 'readme.md', 'AGENTS.md', 'CLAUDE.md', 'CHANGELOG.md', 'INDEX.md']) {
      expect(isProtectedDocFilename(name)).toBe(true);
      expect(
        evaluateTitleFilenameSync({
          format: 'markdown',
          currentTitle: name,
          filePath: `/repo/${name}`,
          autoCreated: false,
          markdownBody: '# 项目介绍\n'
        })
      ).toEqual({ kind: 'none' });
    }
  });
});
