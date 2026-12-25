import { describe, it, expect } from 'vitest';
import { TabManager } from '../TabManager';

describe('TabManager (back/forward navigation history & MRU close fallback)', () => {
  it('supports back and forward navigation across visited tabs and truncates forward stack on new navigation', () => {
    const mgr = new TabManager('# Welcome');
    const a = mgr.openOrActivateFile({
      filePath: '/ws/a.md',
      dirPath: '/ws',
      title: 'a.md',
      rawContent: '# A',
      annotationStorage: 'inline_comment'
    }).tab;
    const b = mgr.openOrActivateFile({
      filePath: '/ws/b.md',
      dirPath: '/ws',
      title: 'b.md',
      rawContent: '# B',
      annotationStorage: 'inline_comment'
    }).tab;
    const c = mgr.openOrActivateFile({
      filePath: '/ws/c.md',
      dirPath: '/ws',
      title: 'c.md',
      rawContent: '# C',
      annotationStorage: 'inline_comment'
    }).tab;
    const d = mgr.openOrActivateFile({
      filePath: '/ws/d.md',
      dirPath: '/ws',
      title: 'd.md',
      rawContent: '# D',
      annotationStorage: 'inline_comment'
    }).tab;

    // Visit order: A -> B -> C -> D -> A -> C
    mgr.activateTab(a.id);
    mgr.activateTab(c.id);
    expect(mgr.getActiveTab().id).toBe(c.id);
    expect(mgr.canGoBack()).toBe(true);
    expect(mgr.canGoForward()).toBe(false);
    expect(mgr.peekBackTab()?.id).toBe(a.id);

    // Back: C -> A -> D
    expect(mgr.goBack()?.id).toBe(a.id);
    expect(mgr.peekForwardTab()?.id).toBe(c.id);
    expect(mgr.goBack()?.id).toBe(d.id);
    expect(mgr.getActiveTab().id).toBe(d.id);

    // Forward: D -> A
    expect(mgr.goForward()?.id).toBe(a.id);
    expect(mgr.canGoForward()).toBe(true);

    // Navigating to B from A truncates forward branch (C)
    mgr.activateTab(b.id);
    expect(mgr.canGoForward()).toBe(false);
    expect(mgr.peekBackTab()?.id).toBe(a.id);
  });

  it('activates the most recently visited surviving tab when closing the active tab', () => {
    const mgr = new TabManager('# Welcome');
    const a = mgr.openOrActivateFile({
      filePath: '/ws/a.md',
      dirPath: '/ws',
      title: 'a.md',
      rawContent: '# A',
      annotationStorage: 'inline_comment'
    }).tab;
    const b = mgr.openOrActivateFile({
      filePath: '/ws/b.md',
      dirPath: '/ws',
      title: 'b.md',
      rawContent: '# B',
      annotationStorage: 'inline_comment'
    }).tab;
    const c = mgr.openOrActivateFile({
      filePath: '/ws/c.md',
      dirPath: '/ws',
      title: 'c.md',
      rawContent: '# C',
      annotationStorage: 'inline_comment'
    }).tab;
    const d = mgr.openOrActivateFile({
      filePath: '/ws/d.md',
      dirPath: '/ws',
      title: 'd.md',
      rawContent: '# D',
      annotationStorage: 'inline_comment'
    }).tab;

    // Jump from A to D, then close D -> should return to A (not neighbor C!)
    mgr.activateTab(a.id);
    mgr.activateTab(d.id);
    const res = mgr.closeTab(d.id);
    expect(res.active.id).toBe(a.id);

    // History should be pruned cleanly without dead tab D or duplicate adjacent entries
    expect(mgr.getActiveTab().id).toBe(a.id);
    expect(mgr.peekBackTab()?.id).toBe(c.id);
    expect(mgr.goBack()?.id).toBe(c.id);
    expect(mgr.goBack()?.id).toBe(b.id);
    expect(mgr.canGoForward()).toBe(true);
  });

  it('prunes closed tabs from navigation history without leaving broken pointers', () => {
    const mgr = new TabManager('# Welcome');
    const a = mgr.openOrActivateFile({
      filePath: '/ws/a.md',
      dirPath: '/ws',
      title: 'a.md',
      rawContent: '# A',
      annotationStorage: 'inline_comment'
    }).tab;
    const b = mgr.openOrActivateFile({
      filePath: '/ws/b.md',
      dirPath: '/ws',
      title: 'b.md',
      rawContent: '# B',
      annotationStorage: 'inline_comment'
    }).tab;
    const c = mgr.openOrActivateFile({
      filePath: '/ws/c.md',
      dirPath: '/ws',
      title: 'c.md',
      rawContent: '# C',
      annotationStorage: 'inline_comment'
    }).tab;

    // History: A -> B -> C; close middle tab B while on C
    mgr.closeTab(b.id);
    expect(mgr.getActiveTab().id).toBe(c.id);
    expect(mgr.peekBackTab()?.id).toBe(a.id);
    expect(mgr.goBack()?.id).toBe(a.id);
    expect(mgr.canGoBack()).toBe(false);
    expect(mgr.goForward()?.id).toBe(c.id);
  });
});
