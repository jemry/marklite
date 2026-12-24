import { describe, expect, it } from 'vitest';
import { TabManager } from '../TabManager';

describe('TabManager.openOrActivateViewOnlyFile', () => {
  const book = { filePath: '/docs/ICD.chm', dirPath: '/docs', title: 'ICD.chm', format: 'chm' as const };

  it('opens the book as a read-only tab that carries no text and is not dirty', () => {
    const mgr = new TabManager('# 欢迎使用 MarkLite');
    const { tab, existed } = mgr.openOrActivateViewOnlyFile(book);
    expect(existed).toBe(false);
    expect(tab.format).toBe('chm');
    expect(tab.filePath).toBe('/docs/ICD.chm');
    expect(tab.title).toBe('ICD.chm');
    expect(tab.content).toBe('');
    expect(tab.frontmatter).toBeNull();
    expect(tab.annotations).toEqual([]);
    expect(tab.isDirty).toBe(false);
    expect(tab.isSourceMode).toBe(false);
    expect(mgr.getActiveTab()).toBe(tab);
  });

  it('takes the place of an untouched welcome tab instead of leaving it behind', () => {
    const mgr = new TabManager('# 欢迎使用 MarkLite');
    const welcomeId = mgr.getActiveTab().id;
    mgr.openOrActivateViewOnlyFile(book);
    expect(mgr.getTabs()).toHaveLength(1);
    expect(mgr.getTabs()[0].id).toBe(welcomeId);
    expect(mgr.getTabs()[0].isWelcome).toBe(false);
  });

  it('keeps a welcome tab that already has text, and any other tab', () => {
    const mgr = new TabManager('# 欢迎使用 MarkLite');
    const welcome = mgr.getActiveTab();
    welcome.isDirty = true;
    welcome.content = '# 我写了东西';
    mgr.openOrActivateViewOnlyFile(book);
    expect(mgr.getTabs()).toHaveLength(2);
    expect(mgr.getTabs()[0]).toBe(welcome);
  });

  it('activates the tab that already has the file instead of opening a second one', () => {
    const mgr = new TabManager('');
    const first = mgr.openOrActivateViewOnlyFile(book).tab;
    mgr.createNewTab({ format: 'markdown', title: '未命名.md' });
    expect(mgr.getActiveTab()).not.toBe(first);
    const again = mgr.openOrActivateViewOnlyFile(book);
    expect(again.existed).toBe(true);
    expect(again.tab).toBe(first);
    expect(mgr.getTabs()).toHaveLength(2);
    expect(mgr.getActiveTab()).toBe(first);
  });
});
