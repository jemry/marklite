import { expect, test, type Locator, type Page } from '@playwright/test';

async function seedVirtualWorkspace(page: Page) {
  await page.addInitScript(() => {
    // Skip sandboxed preview iframes (which intentionally lack allow-same-origin)
    if (window !== window.top) return;
    // Only seed once per test session unless already seeded
    if (sessionStorage.getItem('__e2e_seeded')) return;
    sessionStorage.setItem('__e2e_seeded', '1');

    const vfs: Record<string, string> = {
      '/workspace/alpha.md': [
        '---',
        'title: Alpha 架构说明',
        'owner: yxw',
        '---',
        '',
        '# Alpha 核心设计',
        '',
        '本模块实现了 **零污染** 批注与 `毫秒级` 多标签切换。',
        ''
      ].join('\n'),
      '/workspace/metrics.json': '{"service":"marklite","qps":12800,"ok":true}',
      '/workspace/helper.js': 'export function sum(a, b) {\n  return a + b;\n}\n',
      '/workspace/server.txt': '2026-12-15 12:00:00 INFO Server started on port 8080\n2026-12-15 12:01:00 WARN High latency spike\n',
      '/workspace/report.html': '<!doctype html><html><body><h1>Interactive HTML Report</h1><script>try { window.parent.__bridge_leaked = 1; } catch (e) {}</script></body></html>',
      '/projects/alpha/README.md': '# Alpha README\n',
      '/projects/alpha/docs/guide.md': '# Alpha Guide\n',
      '/projects/alpha/node_modules/pkg/readme.md': '# should be hidden\n',
      '/projects/beta/notes.md': '# Beta Notes\n'
    };
    localStorage.setItem('marklite_vfs', JSON.stringify(vfs));

    const cfg = {
      theme: 'github',
      annotationStorage: 'inline_comment',
      activeModelId: 'mock',
      wordWrap: true,
      providers: [
        {
          id: 'mock',
          name: 'Mock-AI-Engine',
          baseUrl: 'http://127.0.0.1:11434/v1',
          apiKey: 'mock-test-key',
          model: 'mock-v1'
        }
      ],
      presets: [
        {
          id: 'data-summary',
          name: '📊 总结选中数据',
          modelId: 'mock',
          scope: 'selection',
          outputMode: 'insert_below',
          systemPrompt: '总结选中数据并输出 Markdown 表格'
        }
      ]
    };
    localStorage.setItem('marklite_config', JSON.stringify(cfg));
  });
}

test.describe('MarkLite End-to-End UI Suite', () => {
  test('1. Multi-tab lifecycle (MD + JSON + TXT), deduplication, HTML rejection & session restore on reload', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));

    await seedVirtualWorkspace(page);
    await page.goto('/');

    // Initial welcome tab is present
    await expect(page.locator('.ml-tab-item')).toHaveCount(1);

    // Open alpha.md -> replaces untouched welcome tab cleanly
    await page.evaluate(() => window.__mlEvent?.('openFile', { path: '/workspace/alpha.md' }));
    await expect(page.locator('.ml-tab-item')).toHaveCount(1);
    await expect(page.locator('#doc-title')).toHaveText('alpha.md');
    await expect(page.locator('.ml-fm-card')).toBeVisible();

    // Open metrics.json & server.txt -> opens 2nd and 3rd tabs
    await page.evaluate(() => window.__mlEvent?.('openFile', { path: '/workspace/metrics.json' }));
    await page.evaluate(() => window.__mlEvent?.('openFile', { path: '/workspace/server.txt' }));
    await expect(page.locator('.ml-tab-item')).toHaveCount(3);
    await expect(page.locator('#sb-tabs-count')).toHaveText('3 个标签');
    await expect(page.locator('#doc-title')).toHaveText('server.txt');

    // Re-opening alpha.md activates existing tab instead of opening a duplicate 4th tab
    await page.evaluate(() => window.__mlEvent?.('openFile', { path: '/workspace/alpha.md' }));
    await expect(page.locator('.ml-tab-item')).toHaveCount(3);
    await expect(page.locator('#doc-title')).toHaveText('alpha.md');

    // Opening report.html opens a sandboxed HTML preview tab (isolated from parent window!)
    await page.evaluate(() => window.__mlEvent?.('openFile', { path: '/workspace/report.html' }));
    await expect(page.locator('.ml-tab-item')).toHaveCount(4);
    await expect(page.locator('#ml-html-workspace')).toBeVisible();
    await expect(page.locator('#ml-format-pill')).toHaveText('HTML');
    const leaked = await page.evaluate(() => (window as unknown as { __bridge_leaked?: number }).__bridge_leaked);
    expect(leaked).toBeUndefined();

    // Toggle HTML source view and back
    await page.click('#btn-html-preview-toggle');
    await expect(page.locator('#ml-code-workspace')).toBeVisible();
    await page.click('#btn-html-preview-toggle');
    await expect(page.locator('#ml-html-workspace')).toBeVisible();
    await page.waitForTimeout(160);

    // Create a 5th unsaved draft tab via dropdown menu (+ ▾ -> TXT)
    await page.click('#btn-tab-add-menu');
    await expect(page.locator('#ml-new-tab-pop')).toBeVisible();
    await page.click('#ml-new-tab-pop [data-new-fmt="text"]');
    await expect(page.locator('.ml-tab-item')).toHaveCount(5);
    await page.fill('#ml-code-editor', '临时未保存草稿笔记内容 12345');

    // Wait for 450ms session auto-persist debounce, then reload page
    await page.waitForTimeout(550);
    await page.reload();

    // Verify full session & unsaved draft survived reload!
    await expect(page.locator('.ml-tab-item')).toHaveCount(5);
    await expect(page.locator('#ml-code-editor')).toHaveValue('临时未保存草稿笔记内容 12345');

    expect(errors).toEqual([]);
  });

  test('2. Right-click comment with XSS + HTML comment terminator (-->) is immune to XSS and saves losslessly', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));

    await seedVirtualWorkspace(page);
    await page.goto('/');
    await page.evaluate(() => window.__mlEvent?.('openFile', { path: '/workspace/alpha.md' }));

    // Select text spanning bold & inline code inside TipTap editor
    await page.evaluate(() => {
      const pm = document.querySelector('.ProseMirror') as HTMLElement;
      pm.focus();
      const range = document.createRange();
      const p = pm.querySelector('p')!;
      range.selectNodeContents(p);
      const sel = window.getSelection()!;
      sel.removeAllRanges();
      sel.addRange(range);
    });
    await page.waitForTimeout(80);

    // Right-click on editor -> click "💬 添加评论"
    await page.locator('#ml-editor-mount').click({ button: 'right' });
    await expect(page.locator('#ml-ctx-menu')).toBeVisible();
    await page.click('#ml-ctx-menu [data-ann="comment"]');
    await expect(page.locator('#ml-ann-composer')).toBeVisible();

    const maliciousComment = `链路 A --> B <!-- C --> <img src=x onerror="window.__xss=1"><script>window.__xss=2</script>`;
    await page.fill('#ml-comp-input', maliciousComment);
    await page.click('#ml-comp-save');

    // Switch sidebar to Marks tab and verify card renders literal text with zero XSS execution
    await page.click('[data-side-tab="marks"]');
    await expect(page.locator('#marks-count')).toHaveText('1');
    await expect(page.locator('#marks-list .ml-mark-note')).toHaveText(maliciousComment);

    // Hover over inline mark to trigger popover and verify zero XSS execution there too
    await page.locator('#ml-editor-mount mark.ml-ann').first().hover();
    await expect(page.locator('#ml-ann-pop')).toBeVisible();
    await expect(page.locator('#ml-ann-pop')).toContainText('链路 A --> B');

    const xssFlag = await page.evaluate(() => (window as unknown as { __xss?: number }).__xss);
    expect(xssFlag).toBeUndefined();

    // Trigger Cmd+S save and verify disk Markdown has safely escaped `\u003e` inside trailing comment
    await page.keyboard.press('Meta+s');
    const savedMd = await page.evaluate(() => {
      const vfs = JSON.parse(localStorage.getItem('marklite_vfs') || '{}');
      return vfs['/workspace/alpha.md'] as string;
    });
    expect(savedMd).toContain('<!-- marklite-annotations:');
    const footer = savedMd.slice(savedMd.lastIndexOf('<!-- marklite-annotations:'));
    expect((footer.match(/-->/g) || []).length).toBe(1);

    expect(errors).toEqual([]);
  });

  test('3. Right-click AI Explain & AI Summary render real rich Markdown tables below selection', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));

    await seedVirtualWorkspace(page);
    await page.goto('/');
    await page.evaluate(() => window.__mlEvent?.('openFile', { path: '/workspace/alpha.md' }));

    // Select paragraph in editor
    await page.evaluate(() => {
      const p = document.querySelector('.ProseMirror p')!;
      const range = document.createRange();
      range.selectNodeContents(p);
      const sel = window.getSelection()!;
      sel.removeAllRanges();
      sel.addRange(range);
    });
    await page.waitForTimeout(60);

    // 1) Trigger AI Explain via right-click
    await page.locator('#ml-editor-mount').click({ button: 'right' });
    await page.click('#ml-ctx-menu [data-ann="explain"]');
    await page.click('[data-side-tab="marks"]');
    await expect(page.locator('#marks-list .ml-mark-note')).toContainText('【AI 解释】', { timeout: 5000 });

    // 2) Re-select and trigger AI Summary preset ("📊 总结选中数据")
    await page.evaluate(() => {
      const p = document.querySelector('.ProseMirror p')!;
      const range = document.createRange();
      range.selectNodeContents(p);
      const sel = window.getSelection()!;
      sel.removeAllRanges();
      sel.addRange(range);
    });
    await page.waitForTimeout(60);
    await page.locator('#ml-editor-mount').click({ button: 'right' });
    await page.click('#ctx-ai-presets [data-run-preset="data-summary"]');

    await expect(page.locator('#ml-diff-card')).toBeVisible();
    await expect(page.locator('#diff-title')).toContainText('已完成', { timeout: 5000 });

    // Click "插入下方" and verify TipTap rendered an actual HTML <table> and <h3>!
    await page.click('#btn-diff-insert');
    await expect(page.locator('#ml-editor-mount h3')).toContainText('核心总结结论');
    await expect(page.locator('#ml-editor-mount table')).toBeVisible();
    await expect(page.locator('#ml-editor-mount table')).toContainText('85%');

    expect(errors).toEqual([]);
  });

  test('4. JSON & TXT editable mode: live syntax validation, formatting, highlight preview & zero-pollution sidecar annotations', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));

    await seedVirtualWorkspace(page);
    await page.goto('/');
    await page.evaluate(() => window.__mlEvent?.('openFile', { path: '/workspace/metrics.json' }));

    await expect(page.locator('#ml-code-workspace')).toBeVisible();
    await expect(page.locator('#ml-format-pill')).toHaveText('JSON');
    await expect(page.locator('#ml-json-status')).toContainText('JSON 有效');
    await expect(page.locator('#sb-ann-mode')).toContainText('外部侧存（零污染锁定）');

    // Break JSON syntax intentionally -> status bar immediately warns with error
    await page.fill('#ml-code-editor', '{"service": "marklite", "qps": }');
    await expect(page.locator('#ml-json-status')).toContainText('语法错误');

    // Fix JSON and click "✨ 格式化"
    await page.fill('#ml-code-editor', '{"service":"marklite","qps":12800,"ok":true}');
    await expect(page.locator('#ml-json-status')).toContainText('JSON 有效');
    await page.click('#btn-json-format');
    const formattedVal = await page.inputValue('#ml-code-editor');
    expect(formattedVal).toContain('\n  "qps": 12800,\n');

    // Toggle syntax highlight preview and back
    await page.click('#btn-code-highlight-toggle');
    await expect(page.locator('#ml-code-preview')).toBeVisible();
    await page.click('#btn-code-highlight-toggle');
    await expect(page.locator('#ml-code-editor')).toBeVisible();

    // Select `"qps": 12800` inside JSON codeEditor -> verify live selection word counter & copy buttons!
    await expect(page.locator('#btn-code-copy')).toBeVisible();
    await page.evaluate(() => {
      const ta = document.getElementById('ml-code-editor') as HTMLTextAreaElement;
      const idx = ta.value.indexOf('"qps": 12800');
      ta.focus();
      ta.setSelectionRange(idx, idx + 12);
      ta.dispatchEvent(new Event('select'));
    });
    await expect(page.locator('#sb-words')).toBeVisible();
    await expect(page.locator('#sb-words')).toContainText('已选 11 /');

    await page.locator('#ml-code-workspace').click({ button: 'right' });
    // Context menu shows live selection copy item + hides rich color swatches in JSON mode
    await expect(page.locator('#ctx-copy-selection')).toContainText('复制选中（11 字）');
    await expect(page.locator('#ctx-rich-swatch-group')).toBeHidden();
    await page.click('#ml-ctx-menu [data-ann="comment"]');
    await page.fill('#ml-comp-input', '压测峰值 QPS 达标');
    await page.click('#ml-comp-save');

    // Save JSON file and verify raw disk file is 100% pure valid JSON without HTML comments!
    await page.keyboard.press('Meta+s');
    const savedJson = await page.evaluate(() => {
      const vfs = JSON.parse(localStorage.getItem('marklite_vfs') || '{}');
      return vfs['/workspace/metrics.json'] as string;
    });
    expect(savedJson).not.toContain('marklite-annotations');
    expect(JSON.parse(savedJson)).toEqual({ service: 'marklite', qps: 12800, ok: true });

    // Sidecar holds the annotation cleanly
    const sidecarCount = await page.evaluate(() => {
      const raw = localStorage.getItem('marklite_sidecar_/workspace/metrics.json');
      return raw ? JSON.parse(raw).items.length : 0;
    });
    expect(sidecarCount).toBe(1);

    expect(errors).toEqual([]);
  });

  test('5. Source mode round-trip preserves YAML Frontmatter + Find & Replace works cleanly', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));

    await seedVirtualWorkspace(page);
    await page.goto('/');
    await page.evaluate(() => window.__mlEvent?.('openFile', { path: '/workspace/alpha.md' }));

    await expect(page.locator('.ml-fm-card')).toContainText('Alpha 架构说明');

    // Switch to Markdown Source mode, append a section, and switch back
    await page.click('#btn-source');
    await expect(page.locator('#ml-source-editor')).toBeVisible();
    const curSrc = await page.inputValue('#ml-source-editor');
    expect(curSrc).toContain('title: Alpha 架构说明');
    await page.fill('#ml-source-editor', `${curSrc}\n## 新增章节\n\n支持快速检索关键词 target_word。\n`);
    await page.click('#btn-source');

    await expect(page.locator('.ml-fm-card')).toContainText('Alpha 架构说明');
    await expect(page.locator('#ml-editor-mount h2')).toContainText('新增章节');

    // Open Find & Replace bar and replace `target_word` -> `已替换关键词`
    await page.click('#btn-search');
    await expect(page.locator('#ml-find-bar')).toBeVisible();
    await page.fill('#find-input', 'target_word');
    await expect(page.locator('#find-stat')).toHaveText('1/1');
    await page.fill('#replace-input', '已替换关键词');
    await page.click('#btn-replace-all');

    await expect(page.locator('#ml-editor-mount')).toContainText('已替换关键词');
    // Frontmatter is still intact after replace!
    await expect(page.locator('.ml-fm-card')).toContainText('Alpha 架构说明');

    expect(errors).toEqual([]);
  });

  test('6. Bottom-left live selection count, Version History LCS diff & lossless rollback, and zero-pollution image drop/paste', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));

    await seedVirtualWorkspace(page);
    await page.goto('/');
    await page.evaluate(() => window.__mlEvent?.('openFile', { path: '/workspace/alpha.md' }));

    await expect(page.locator('#ml-editor-mount h1')).toContainText('Alpha 核心设计');

    // 1. Select text in Markdown WYSIWYG -> verify unified bottom-left #sb-words displays "已选 X / Y 字"
    await page.evaluate(() => {
      const h1 = document.querySelector('#ml-editor-mount h1')!;
      const range = document.createRange();
      range.selectNodeContents(h1);
      const sel = window.getSelection()!;
      sel.removeAllRanges();
      sel.addRange(range);
      document.dispatchEvent(new Event('selectionchange'));
    });
    await expect(page.locator('#sb-words')).toContainText('已选 9 /');

    // Clear selection & edit content -> triggers automatic `打开时基线` baseline snapshot!
    await page.click('#ml-editor-mount p');
    await page.keyboard.type(' 追加第一版补充说明。');
    await expect(page.locator('#history-count-badge')).toHaveText('1');

    // 2. Open Version History modal -> save a pinned milestone -> verify badge & list
    await page.click('#btn-history');
    await expect(page.locator('#ml-history-modal')).toBeVisible();
    await expect(page.locator('#history-list')).toContainText('打开时基线');

    await page.fill('#history-note-input', '定稿里程碑 v1');
    await page.click('#btn-save-milestone');
    await expect(page.locator('#history-list')).toContainText('定稿里程碑 v1');
    await expect(page.locator('#history-count-badge')).toHaveText('2');
    await page.click('#btn-close-history');

    // Overwrite document via Source mode with accidental deletion
    await page.click('#btn-source');
    await page.fill('#ml-source-editor', '# 误删后的残缺内容\n\n不小心删掉了核心段落。\n');
    await page.click('#btn-source');
    await expect(page.locator('#ml-editor-mount h1')).toContainText('误删后的残缺内容');

    // Reopen Version History -> click milestone -> verify red/green Diff rows -> lossless restore
    await page.click('#btn-history');
    const milestoneItem = page.locator('#history-list .ml-hist-item', { hasText: '定稿里程碑 v1' });
    await milestoneItem.click();
    await expect(page.locator('#history-diff-view .ml-diff-row.add').first()).toBeVisible();
    await expect(page.locator('#history-diff-view .ml-diff-row.del').first()).toBeVisible();

    await page.click('#btn-history-restore');
    await expect(page.locator('#ml-history-modal')).toBeHidden();
    await expect(page.locator('.ml-fm-card')).toContainText('Alpha 架构说明');
    await expect(page.locator('#ml-editor-mount h1')).toContainText('Alpha 核心设计');
    await expect(page.locator('#ml-editor-mount')).toContainText('追加第一版补充说明');
    // Rollback automatically created a `回退前备份` snapshot (total 3 snapshots)
    await expect(page.locator('#history-count-badge')).toHaveText('3');

    // 3. Simulate image drag-drop (`dropImage`) and clipboard paste -> verify pure `./assets/...` relative path in saved Markdown
    await page.evaluate(() => window.__mlEvent?.('dropImage', { path: '/workspace/architecture-diagram.png' }));
    const droppedImg = page.locator('#ml-editor-mount img[data-raw-src="./assets/architecture-diagram.png"]');
    await expect(droppedImg).toBeVisible();

    // Also simulate pasting a 1x1 PNG image directly into `.ProseMirror`
    await page.evaluate(() => {
      const pm = document.querySelector('#ml-editor-mount .ProseMirror') as HTMLElement;
      pm.focus();
      const pngBytes = Uint8Array.from(
        atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='),
        (c) => c.charCodeAt(0)
      );
      const file = new File([pngBytes], 'screenshot.png', { type: 'image/png' });
      const dt = new DataTransfer();
      dt.items.add(file);
      const pasteEvt = new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true });
      pm.dispatchEvent(pasteEvt);
    });
    await expect(page.locator('#ml-editor-mount img')).toHaveCount(2);

    await page.keyboard.press('Meta+s');
    const savedMd = await page.evaluate(() => {
      const vfs = JSON.parse(localStorage.getItem('marklite_vfs') || '{}');
      return vfs['/workspace/alpha.md'] as string;
    });
    expect(savedMd).toContain('./assets/architecture-diagram.png');
    expect(savedMd).toMatch(/\.\/assets\/img-\d+\.png/);
    expect(savedMd).not.toContain('marklite://');
    expect(savedMd).not.toContain('/workspace/assets/');

    expect(errors).toEqual([]);
  });

  test('7. ⌘C on Markdown table copies pure TSV text (zero <table> HTML tags) + macOS Frosted Glass Settings Window', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));

    await seedVirtualWorkspace(page);
    await page.goto('/');

    // 1. Select across body cells ("内存占用" -> "-83.1%") in the Welcome Markdown table and trigger a real DOM copy event
    await expect(page.locator('#ml-editor-mount table')).toBeVisible();
    const copiedPlain = await page.evaluate(() => {
      const rows = Array.from(document.querySelectorAll('#ml-editor-mount table tr'));
      const firstBodyRow = rows.find((tr) => tr.querySelectorAll('td').length > 0)!;
      const cells = Array.from(firstBodyRow.querySelectorAll('td'));
      const range = document.createRange();
      range.setStartBefore(cells[0]);
      range.setEndAfter(cells[cells.length - 1]);
      const sel = window.getSelection()!;
      sel.removeAllRanges();
      sel.addRange(range);
      document.dispatchEvent(new Event('selectionchange'));

      const pm = document.querySelector('#ml-editor-mount .ProseMirror') as HTMLElement;
      const dt = new DataTransfer();
      const copyEvt = new ClipboardEvent('copy', { clipboardData: dt, bubbles: true, cancelable: true });
      pm.dispatchEvent(copyEvt);
      return dt.getData('text/plain');
    });

    expect(copiedPlain).not.toContain('<table');
    expect(copiedPlain).not.toContain('<td');
    expect(copiedPlain).toContain('内存占用\t320 MB\t54 MB\t-83.1%');

    // Double-clicking titlebar blank area / doc title zooms window, while double-clicking a button does not
    await page.dblclick('#doc-title');
    const zoomCountAfterTitle = await page.evaluate(
      () => (window as unknown as { __mlZoomToggles?: number }).__mlZoomToggles || 0
    );
    expect(zoomCountAfterTitle).toBe(1);

    // 2. Open macOS Frosted Glass Settings Window (⌘,) and verify Top Toolbar Tabs, Master-Detail & Grouped White Cards
    await page.click('#btn-settings');
    await expect(page.locator('#ml-settings-modal .ml-settings-dialog')).toBeVisible();
    await expect(page.locator('.ml-cfg-topbar .ml-cfg-tabbar')).toBeVisible();
    await expect(page.locator('[data-cfg-tab="providers"]')).toHaveAttribute('aria-selected', 'true');
    await expect(page.locator('#settings-stage-title')).toHaveText('模型服务池');

    // Test live connectivity check on Mock-AI-Engine
    await page.click('#cfg-test-conn');
    await expect(page.locator('#cfg-conn-status')).toContainText('✓ 连接正常');

    // Test API Key visibility toggle
    const apiKeyInput = page.locator('input[data-p-field="apiKey"]');
    await expect(apiKeyInput).toHaveAttribute('type', 'password');
    await page.click('#cfg-toggle-key-vis');
    await expect(apiKeyInput).toHaveAttribute('type', 'text');

    // Add a quick DeepSeek template provider via one-click capsule chip
    await page.click('[data-tpl-idx="0"]');
    await expect(page.locator('.ml-mac-master-list')).toContainText('DeepSeek 官方');

    // Switch to AI Presets Master-Detail pane
    await page.click('[data-cfg-tab="presets"]');
    await expect(page.locator('#settings-stage-title')).toHaveText('AI 指令模板');
    await expect(page.locator('.ml-mac-master-list')).toContainText('总结选中数据');

    // Switch to General & Appearance Grouped White Cards -> toggle Night theme & Sliding Switch
    await page.click('[data-cfg-tab="general"]');
    await expect(page.locator('#settings-stage-title')).toHaveText('通用与外观');
    await page.click('[data-pick-theme="night"]');
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'night');
    await page.click('[data-pick-theme="github"]');
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'github');
    await page.click('#cfg-toggle-wrap');
    await expect(page.locator('#cfg-toggle-wrap')).toHaveAttribute('aria-checked', 'false');

    // Switch to Shortcuts & History Protection pane -> close via Escape
    await page.click('[data-cfg-tab="shortcuts"]');
    await expect(page.locator('#settings-stage-title')).toHaveText('历史保护与快捷键');
    await expect(page.locator('#settings-body')).toContainText('纯净文本 / 表格分列复制');
    await page.keyboard.press('Escape');
    await expect(page.locator('#ml-settings-modal')).toBeHidden();

    expect(errors).toEqual([]);
  });

  test('8. Project workspace: folder becomes project, expandable tree, per-project tab sets & restore after reload', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));

    await seedVirtualWorkspace(page);
    await page.goto('/');
    await expect(page.locator('#project-name')).toHaveText('未归属文件');

    // A loose file opened before any project exists stays in the "loose" workspace
    await page.evaluate(() => window.__mlEvent?.('openFile', { path: '/workspace/alpha.md' }));
    await expect(page.locator('#doc-title')).toHaveText('alpha.md');

    // Dropping a folder registers it as a project and switches to it with a fresh tab set
    await page.evaluate(() => window.__mlEvent?.('openFolder', { path: '/projects/alpha' }));
    await expect(page.locator('#project-name')).toHaveText('alpha');
    await expect(page.locator('#pane-files')).toBeVisible();
    await expect(page.locator('.ml-tab-item')).toHaveCount(1);
    await expect(page.locator('#doc-title')).toHaveText('欢迎使用.md');

    // Tree rooted at project: dirs first, node_modules hidden, lazy expand
    const docsRow = page.locator('#files-list [data-dir-path="/projects/alpha/docs"]');
    await expect(docsRow).toBeVisible();
    await expect(page.locator('#files-list [data-dir-path="/projects/alpha/node_modules"]')).toHaveCount(0);
    await expect(page.locator('#files-list [data-file-path="/projects/alpha/docs/guide.md"]')).toHaveCount(0);
    await docsRow.click();
    await page.locator('#files-list [data-file-path="/projects/alpha/docs/guide.md"]').click();
    await expect(page.locator('#doc-title')).toHaveText('guide.md');
    await expect(page.locator('#doc-dir-crumb')).toHaveText('alpha / docs /');
    await page.locator('#files-list [data-file-path="/projects/alpha/README.md"]').click();
    await expect(page.locator('.ml-tab-item')).toHaveCount(2);

    // Second project gets its own tab set
    await page.evaluate(() => window.__mlEvent?.('openFolder', { path: '/projects/beta/' }));
    await expect(page.locator('#project-name')).toHaveText('beta');
    await expect(page.locator('.ml-tab-item')).toHaveCount(1);
    await page.locator('#files-list [data-file-path="/projects/beta/notes.md"]').click();
    await expect(page.locator('#doc-title')).toHaveText('notes.md');

    // Switch back via the popover: alpha's tabs and tree expansion are restored
    await page.click('#btn-project-switch');
    await expect(page.locator('#ml-project-pop')).toBeVisible();
    await expect(page.locator('#ml-project-pop .ml-project-row')).toHaveCount(2);
    await page.locator('#ml-project-pop .ml-project-row', { hasText: 'alpha' }).click();
    await expect(page.locator('#project-name')).toHaveText('alpha');
    await expect(page.locator('.ml-tab-item')).toHaveCount(2);
    await expect(page.locator('#doc-title')).toHaveText('README.md');
    await expect(page.locator('#files-list [data-file-path="/projects/alpha/docs/guide.md"]')).toBeVisible();

    // Loose workspace still holds the original file
    await page.click('#btn-project-switch');
    await page.locator('#ml-project-pop [data-project-id="__loose__"]').click();
    await expect(page.locator('#project-name')).toHaveText('未归属文件');
    await expect(page.locator('.ml-tab-item')).toHaveCount(1);
    await expect(page.locator('#doc-title')).toHaveText('alpha.md');

    // Rename (display only) via ⌘⇧O popover
    await page.keyboard.press('Meta+Shift+O');
    await expect(page.locator('#ml-project-pop')).toBeVisible();
    const betaRow = page.locator('#ml-project-pop .ml-project-row', { hasText: 'beta' });
    await betaRow.hover();
    await betaRow.locator('.ml-project-act[title^="改名"]').click();
    await page.locator('.ml-project-rename').fill('Beta 知识库');
    await page.keyboard.press('Enter');
    await expect(page.locator('#ml-project-pop .ml-project-row', { hasText: 'Beta 知识库' })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.locator('#ml-project-pop')).toBeHidden();

    // Reload: registry + every project's session survive
    await page.waitForTimeout(600);
    await page.reload();
    await expect(page.locator('#project-name')).toHaveText('未归属文件');
    await expect(page.locator('#doc-title')).toHaveText('alpha.md');
    await page.click('#btn-project-switch');
    await page.locator('#ml-project-pop .ml-project-row', { hasText: 'Beta 知识库' }).click();
    await expect(page.locator('#project-name')).toHaveText('Beta 知识库');
    await expect(page.locator('#doc-title')).toHaveText('notes.md');
    await expect(page.locator('#doc-dir-crumb')).toHaveText('Beta 知识库 /');

    // Remove project: only unregisters, falls back to loose workspace
    await page.click('#btn-project-switch');
    const activeRow = page.locator('#ml-project-pop .ml-project-row.active');
    await activeRow.hover();
    await activeRow.locator('.ml-project-act.danger').click();
    await expect(page.locator('#project-name')).toHaveText('未归属文件');
    await page.click('#btn-project-switch');
    await expect(page.locator('#ml-project-pop .ml-project-row')).toHaveCount(1);

    expect(errors).toEqual([]);
  });

  test('9. Project tree file ops: create folder & file, name validation, rename dir remaps open tabs, trash closes tabs', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    const vfsKeys = () => page.evaluate(() => Object.keys(JSON.parse(localStorage.getItem('marklite_vfs') || '{}')));
    const menuItem = (text: string) => page.locator('#ml-tree-menu .ml-ctx-item', { hasText: new RegExp(`${text}$`) });
    const toast = page.locator('#ml-toast');

    await seedVirtualWorkspace(page);
    await page.goto('/');

    // Loose mode: no file-op entry point
    await page.click('[data-side-tab="files"]');
    await expect(page.locator('#btn-tree-new')).toBeHidden();

    await page.evaluate(() => window.__mlEvent?.('openFolder', { path: '/projects/alpha' }));
    await expect(page.locator('#project-name')).toHaveText('alpha');
    await expect(page.locator('#btn-tree-new')).toBeVisible();
    await page.locator('[data-dir-path="/projects/alpha/docs"]').click();
    await page.locator('[data-file-path="/projects/alpha/docs/guide.md"]').click();
    await expect(page.locator('#doc-title')).toHaveText('guide.md');

    // New folder at project root via the tree's blank area ("＋" would now target docs/, next to the open file)
    const listBox = (await page.locator('#files-list').boundingBox())!;
    await page.locator('#files-list').click({ button: 'right', position: { x: 20, y: listBox.height - 10 } });
    await expect(menuItem('重命名')).toHaveCount(0);
    await menuItem('新建文件夹').click();
    await page.locator('.ml-tree-input').fill('specs');
    await page.keyboard.press('Enter');
    const specsRow = page.locator('[data-dir-path="/projects/alpha/specs"]');
    await expect(specsRow).toBeVisible();
    expect(await vfsKeys()).toContain('/projects/alpha/specs/.keep');

    // New file inside folder via right-click: default .md extension, auto-opened with a heading
    await specsRow.click({ button: 'right' });
    await expect(menuItem('重命名')).toBeVisible();
    await menuItem('新建文件').click();
    await page.locator('.ml-tree-input').fill('需求说明');
    await page.keyboard.press('Enter');
    await expect(page.locator('#doc-title')).toHaveText('需求说明.md');
    await expect(page.locator('[data-file-path="/projects/alpha/specs/需求说明.md"]')).toBeVisible();
    await expect(page.locator('.ProseMirror h1')).toHaveText('需求说明');
    await expect(page.locator('.ml-tab-item')).toHaveCount(2);

    // Invalid & duplicate names: toast, editor stays open with the typed text
    await specsRow.click({ button: 'right' });
    await menuItem('新建文件').click();
    await page.locator('.ml-tree-input').fill('.hidden');
    await page.keyboard.press('Enter');
    await expect(toast).toContainText('不能以 . 开头');
    await expect(page.locator('.ml-tree-input')).toHaveValue('.hidden');
    await page.locator('.ml-tree-input').fill('需求说明.md');
    await page.keyboard.press('Enter');
    await expect(toast).toContainText('已存在');
    await page.keyboard.press('Escape');
    await expect(page.locator('.ml-tree-input')).toHaveCount(0);

    // Rename folder: open tab inside it follows the new path
    await page.locator('[data-dir-path="/projects/alpha/docs"]').click({ button: 'right' });
    await menuItem('重命名').click();
    await expect(page.locator('.ml-tree-input')).toHaveValue('docs');
    await page.locator('.ml-tree-input').fill('guide-docs');
    await page.keyboard.press('Enter');
    await expect(page.locator('[data-dir-path="/projects/alpha/guide-docs"]')).toBeVisible();
    await expect(page.locator('[data-file-path="/projects/alpha/guide-docs/guide.md"]')).toBeVisible();
    await page.locator('.ml-tab-item', { hasText: 'guide.md' }).click();
    await expect(page.locator('#doc-dir-crumb')).toHaveText('alpha / guide-docs /');
    const keys = await vfsKeys();
    expect(keys).toContain('/projects/alpha/guide-docs/guide.md');
    expect(keys).not.toContain('/projects/alpha/docs/guide.md');

    // Rename file in place
    await page.locator('[data-file-path="/projects/alpha/guide-docs/guide.md"]').click({ button: 'right' });
    await menuItem('重命名').click();
    await page.locator('.ml-tree-input').fill('handbook.md');
    await page.keyboard.press('Enter');
    await expect(page.locator('#doc-title')).toHaveText('handbook.md');
    await expect(page.locator('.ml-tab-item', { hasText: 'handbook.md' })).toHaveCount(1);

    // Trash cancelled -> nothing happens
    await page.locator('[data-file-path="/projects/alpha/README.md"]').click({ button: 'right' });
    const cancelDialog = page.waitForEvent('dialog');
    await menuItem('移到废纸篓').click();
    await (await cancelDialog).dismiss();
    await expect(page.locator('#ml-tree-menu')).toBeHidden();
    await expect(page.locator('[data-file-path="/projects/alpha/README.md"]')).toBeVisible();

    // Trash confirmed on folder -> its open tab closes, keys removed
    await specsRow.click({ button: 'right' });
    const confirmDialog = page.waitForEvent('dialog');
    await menuItem('移到废纸篓').click();
    const dlg = await confirmDialog;
    const dialogText = dlg.message();
    await dlg.accept();
    await expect(specsRow).toHaveCount(0);
    expect(dialogText).toContain('将关闭 1 个已打开的标签');
    await expect(page.locator('.ml-tab-item')).toHaveCount(1);
    expect((await vfsKeys()).some(k => k.startsWith('/projects/alpha/specs'))).toBe(false);

    // Persisted session reflects renamed path after reload
    await page.waitForTimeout(600);
    await page.reload();
    await expect(page.locator('#doc-title')).toHaveText('handbook.md');

    expect(errors).toEqual([]);
  });

  test('10. Project full-text search (grouping, XSS-safe preview, case toggle, jump) & FS auto-refresh', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    const status = page.locator('#project-search-status');
    const writeVfs = (path: string, content: string) =>
      page.evaluate(([p, c]) => {
        const v = JSON.parse(localStorage.getItem('marklite_vfs') || '{}');
        v[p] = c;
        localStorage.setItem('marklite_vfs', JSON.stringify(v));
      }, [path, content]);

    await seedVirtualWorkspace(page);
    await page.goto('/');

    // Loose mode: ⌘⇧K opens the search pane with a hint
    await page.keyboard.press('Meta+Shift+K');
    await expect(page.locator('#pane-search')).toBeVisible();
    await expect(status).toContainText('请先打开项目');

    await page.evaluate(() => window.__mlEvent?.('openFolder', { path: '/projects/alpha' }));
    await expect(page.locator('#project-name')).toHaveText('alpha');
    await page.locator('[data-dir-path="/projects/alpha/docs"]').click();

    // An external app writes files: changes under ignored dirs do not refresh, project changes do
    await writeVfs('/projects/alpha/docs/notes.md', '第一行\n  需求：<img src=x onerror="window.__xss=1"> 需求\n');
    await writeVfs('/projects/alpha/data.json', '{\n  "service": "marklite",\n  "qps": 12800\n}\n');
    await page.evaluate(() => window.__mlEvent?.('fsChanged', { root: '/projects/alpha', paths: ['node_modules/pkg'] }));
    await page.evaluate(() => window.__mlEvent?.('fsChanged', { root: '/projects/other', paths: ['docs'] }));
    await page.waitForTimeout(500);
    await expect(page.locator('[data-file-path="/projects/alpha/docs/notes.md"]')).toHaveCount(0);
    await page.evaluate(() => window.__mlEvent?.('fsChanged', { root: '/projects/alpha', paths: ['docs', ''] }));
    await expect(page.locator('[data-file-path="/projects/alpha/docs/notes.md"]')).toBeVisible();
    await expect(page.locator('[data-file-path="/projects/alpha/data.json"]')).toBeVisible();

    // Search: grouped by file, highlighted, rendered as text (no XSS)
    await page.keyboard.press('Meta+Shift+K');
    await page.locator('#project-search-input').fill('需求');
    await expect(status).toHaveText('1 个文件中共 2 处匹配');
    await expect(page.locator('.ml-search-file')).toHaveCount(1);
    await expect(page.locator('.ml-search-file')).toContainText('docs/notes.md');
    await expect(page.locator('#project-search-results mark')).toHaveCount(2);
    await expect(page.locator('#project-search-results img')).toHaveCount(0);
    await expect(page.locator('.ml-search-hit').first()).toContainText('<img src=x');
    expect(await page.evaluate(() => (window as unknown as { __xss?: number }).__xss)).toBeUndefined();

    // Case toggle & ignored directories
    await page.locator('#project-search-input').fill('alpha');
    await expect(status).toHaveText('2 个文件中共 2 处匹配');
    await page.click('#btn-search-case');
    await expect(status).toHaveText('没有找到匹配内容');
    await page.click('#btn-search-case');
    await expect(status).toHaveText('2 个文件中共 2 处匹配');
    await page.locator('#project-search-input').fill('should be hidden');
    await expect(status).toHaveText('没有找到匹配内容');

    // Jump: JSON is located precisely by line/column; Markdown opens with the find bar pre-filled
    await page.locator('#project-search-input').fill('qps');
    await page.locator('.ml-search-hit').first().click();
    await expect(page.locator('#doc-title')).toHaveText('data.json');
    const selected = await page.evaluate(() => {
      const ta = document.getElementById('ml-code-editor') as HTMLTextAreaElement;
      return ta.value.slice(ta.selectionStart, ta.selectionEnd);
    });
    expect(selected).toBe('qps');

    await page.locator('#project-search-input').fill('需求');
    await page.locator('.ml-search-hit').nth(1).click();
    await expect(page.locator('#doc-title')).toHaveText('notes.md');
    await expect(page.locator('#ml-find-bar')).toBeVisible();
    await expect(page.locator('#find-input')).toHaveValue('需求');
    // Counter follows the jumped-to (2nd) occurrence instead of resetting to 1
    await expect(page.locator('#ml-find-bar')).toContainText('2/2');

    expect(errors).toEqual([]);
  });

  test('11. Editor polish: wrap-aware gutters, source-mode & code-block line numbers, timestamp names, click below heading enters body', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.clock.setFixedTime(new Date(2026, 11, 15, 23, 30));
    const vfs = () => page.evaluate(() => JSON.parse(localStorage.getItem('marklite_vfs') || '{}') as Record<string, string>);
    const writeVfs = (path: string, content: string) =>
      page.evaluate(([p, c]) => {
        const v = JSON.parse(localStorage.getItem('marklite_vfs') || '{}');
        v[p] = c;
        localStorage.setItem('marklite_vfs', JSON.stringify(v));
      }, [path, content]);

    await seedVirtualWorkspace(page);
    await page.goto('/');

    // 1a. Code workspace gutter follows soft-wrapped rows; textarea never scrolls internally
    await writeVfs('/workspace/long.txt', 'short line 1\n' + 'x'.repeat(400) + '\nline 3\n');
    await page.evaluate(() => window.__mlEvent?.('openFile', { path: '/workspace/long.txt' }));
    await expect(page.locator('#ml-code-gutter .ml-gutter-row')).toHaveCount(4);
    const layout = async () => page.evaluate(() => {
      const ta = document.getElementById('ml-code-editor') as HTMLTextAreaElement;
      const rows = [...document.querySelectorAll<HTMLElement>('#ml-code-gutter .ml-gutter-row')].map(r => r.getBoundingClientRect().height);
      const lh = parseFloat(getComputedStyle(ta).lineHeight);
      const pad = parseFloat(getComputedStyle(ta).paddingTop) + parseFloat(getComputedStyle(ta).paddingBottom);
      // True text height: temporarily drop min-height/height so scrollHeight reflects the content only
      const saved = [ta.style.minHeight, ta.style.height];
      ta.style.minHeight = '0';
      ta.style.height = '0';
      const content = ta.scrollHeight - pad;
      [ta.style.minHeight, ta.style.height] = saved;
      return { rows, lh, sum: rows.reduce((a, b) => a + b, 0), content, internalScroll: ta.scrollHeight - ta.clientHeight };
    });
    const wrapped = await layout();
    expect(wrapped.rows[1]).toBeGreaterThan(wrapped.lh * 1.5);
    expect(Math.abs(wrapped.sum - wrapped.content)).toBeLessThanOrEqual(2);
    expect(wrapped.internalScroll).toBeLessThanOrEqual(1);
    await page.click('#btn-code-wrap');
    await expect.poll(async () => (await layout()).rows[1]).toBeLessThan(wrapped.lh * 1.2);

    // 1b. Markdown source mode shows a gutter
    await page.evaluate(() => window.__mlEvent?.('openFile', { path: '/workspace/alpha.md' }));
    await expect(page.locator('#doc-title')).toHaveText('alpha.md');
    await page.keyboard.press('Meta+/');
    await expect(page.locator('#ml-source-editor')).toBeVisible();
    const srcLines = await page.locator('#ml-source-editor').evaluate((ta: HTMLTextAreaElement) => ta.value.split('\n').length);
    await expect(page.locator('#ml-source-gutter .ml-gutter-row')).toHaveCount(srcLines);
    await page.keyboard.press('Meta+/');

    // 1c. Rich-mode code blocks get line numbers, hideable in settings
    await writeVfs('/workspace/code.md', '# Code\n\n```js\nconst a = 1;\nconst b = 2;\nconst c = 3;\n```\n');
    await page.evaluate(() => window.__mlEvent?.('openFile', { path: '/workspace/code.md' }));
    const pre = page.locator('.ProseMirror pre.ml-has-lines');
    await expect(pre).toHaveAttribute('data-line-numbers', '1\n2\n3');
    const before = () => pre.evaluate(el => getComputedStyle(el, '::before').display);
    expect(await before()).not.toBe('none');
    await page.click('#btn-settings');
    await page.click('[data-cfg-tab="general"]');
    await page.click('#cfg-toggle-code-lines');
    await expect(page.locator('#cfg-toggle-code-lines')).toHaveAttribute('aria-checked', 'false');
    await page.keyboard.press('Escape');
    expect(await before()).toBe('none');
    expect((await page.evaluate(() => JSON.parse(localStorage.getItem('marklite_config')!))).codeBlockLineNumbers).toBe(false);

    // 2. Tree "new file" pre-fills a timestamp name; Enter accepts; same minute -> "-2"; untouched + blur cancels
    await page.evaluate(() => window.__mlEvent?.('openFolder', { path: '/projects/alpha' }));
    await expect(page.locator('#project-name')).toHaveText('alpha');
    const newFile = async () => {
      await page.click('#btn-tree-new');
      await page.locator('#ml-tree-menu .ml-ctx-item', { hasText: /新建文件$/ }).click();
      return page.locator('.ml-tree-input');
    };
    let input = await newFile();
    await expect(input).toHaveValue('2026-12-15-2330.md');
    expect(await input.evaluate((el: HTMLInputElement) => el.value.slice(el.selectionStart!, el.selectionEnd!))).toBe('2026-12-15-2330');
    await page.keyboard.press('Enter');
    await expect(page.locator('#doc-title')).toHaveText('2026-12-15-2330.md');
    input = await newFile();
    await expect(input).toHaveValue('2026-12-15-2330-2.md');
    await page.locator('.ml-editor-scroller').click({ position: { x: 600, y: 600 } });
    await expect(page.locator('.ml-tree-input')).toHaveCount(0);
    expect(Object.keys(await vfs())).not.toContain('/projects/alpha/2026-12-15-2330-2.md');
    await page.click('#btn-tree-new');
    await page.locator('#ml-tree-menu .ml-ctx-item', { hasText: /新建文件夹$/ }).click();
    await expect(page.locator('.ml-tree-input')).toHaveValue('新建文件夹');
    await page.keyboard.press('Escape');

    // 2b. "+" creates where the user is: the selected folder, else the open file's folder, else the root
    const docsDir = page.locator('[data-dir-path="/projects/alpha/docs"]');
    const menuItem = (re: RegExp) => page.locator('#ml-tree-menu .ml-ctx-item', { hasText: re });
    await docsDir.click();
    await expect(docsDir).toHaveClass(/selected/);
    await page.click('#btn-tree-new');
    await expect(menuItem(/重命名|废纸篓/)).toHaveCount(0); // the toolbar menu only creates
    await menuItem(/新建文件$/).click();
    await expect(page.locator('.ml-tree-input')).toHaveValue('2026-12-15-2330.md'); // free inside docs/
    await page.keyboard.press('Enter');
    await expect.poll(async () => Object.keys(await vfs())).toContain('/projects/alpha/docs/2026-12-15-2330.md');
    // Opening a root file drops the folder selection: back to the root
    await page.locator('[data-file-path="/projects/alpha/README.md"]').click();
    await expect(docsDir).not.toHaveClass(/selected/);
    await page.click('#btn-tree-new');
    await menuItem(/新建文件$/).click();
    await expect(page.locator('.ml-tree-input')).toHaveValue('2026-12-15-2330-2.md');
    await page.keyboard.press('Enter');
    await expect.poll(async () => Object.keys(await vfs())).toContain('/projects/alpha/2026-12-15-2330-2.md');
    // No folder selected, file open inside docs/: creates next to it
    await page.locator('[data-file-path="/projects/alpha/docs/guide.md"]').click();
    await page.click('#btn-tree-new');
    await menuItem(/新建文件$/).click();
    await expect(page.locator('.ml-tree-input')).toHaveValue('2026-12-15-2330-2.md');
    await page.keyboard.press('Enter');
    await expect.poll(async () => Object.keys(await vfs())).toContain('/projects/alpha/docs/2026-12-15-2330-2.md');

    // 3. Heading-only file: click below the heading -> caret lands in a new paragraph, not the heading
    await page.locator('[data-file-path="/projects/alpha/2026-12-15-2330.md"]').click();
    const h1 = await page.locator('.ProseMirror h1').boundingBox();
    await page.mouse.click(h1!.x + 40, h1!.y + h1!.height + 80);
    await page.waitForTimeout(1800);
    // Clicking alone is not an edit: the file is untouched
    expect((await vfs())['/projects/alpha/2026-12-15-2330.md']).toBe('# 2026-12-15-2330\n\n');
    await page.keyboard.type('正文');
    await expect(page.locator('.ProseMirror h1')).toHaveText('2026-12-15-2330');
    await expect(page.locator('.ProseMirror p').first()).toHaveText('正文');
    await expect.poll(async () => (await vfs())['/projects/alpha/2026-12-15-2330.md'], { timeout: 4000 }).toBe('# 2026-12-15-2330\n\n正文\n');

    expect(errors).toEqual([]);
  });

  test('12. Reveal the open file in the tree (⌘⇧J / 定位): expands, scrolls, highlights; explains when it cannot', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await seedVirtualWorkspace(page);
    await page.goto('/');
    // 40 sibling folders sort before docs/, so its file sits below the fold once revealed
    await page.evaluate(() => {
      const v = JSON.parse(localStorage.getItem('marklite_vfs') || '{}');
      for (let i = 1; i <= 40; i++) v[`/projects/alpha/d${String(i).padStart(2, '0')}/x.md`] = '# x\n';
      v['/projects/alpha/docs/api/deep.md'] = '# Deep\n';
      localStorage.setItem('marklite_vfs', JSON.stringify(v));
    });
    const toast = page.locator('#ml-toast');
    const deepRow = page.locator('#files-list [data-file-path="/projects/alpha/docs/api/deep.md"]');

    // Loose mode (no project): the tree is re-rooted at the file's folder
    await page.evaluate(() => window.__mlEvent?.('openFile', { path: '/workspace/metrics.json' }));
    await expect(page.locator('#doc-title')).toHaveText('metrics.json');
    await page.keyboard.press('Meta+Shift+J');
    await expect(page.locator('#pane-files')).toBeVisible();
    await expect(page.locator('#files-list [data-file-path="/workspace/metrics.json"]')).toBeInViewport();
    // An unsaved draft cannot be revealed (inside a project ⌘N now creates a real file, so check it here)
    await page.click('#btn-new');
    await page.keyboard.press('Meta+Shift+J');
    await expect(toast).toContainText('文档尚未保存');

    await page.evaluate(() => window.__mlEvent?.('openFolder', { path: '/projects/beta' }));
    await expect(page.locator('#project-name')).toHaveText('beta');
    await page.evaluate(() => window.__mlEvent?.('openFolder', { path: '/projects/alpha' }));
    await expect(page.locator('#project-name')).toHaveText('alpha');

    // Open docs/api/deep.md, then collapse docs/, hide the sidebar and leave it on the outline pane
    await page.click('[data-side-tab="files"]');
    const docsDir = page.locator('[data-dir-path="/projects/alpha/docs"]');
    await docsDir.click();
    await page.locator('[data-dir-path="/projects/alpha/docs/api"]').click();
    await deepRow.click();
    await expect(page.locator('#doc-title')).toHaveText('deep.md');
    await docsDir.click();
    await expect(deepRow).toHaveCount(0);
    await page.locator('#files-list').evaluate((el) => { el.scrollTop = 0; });
    await page.click('[data-side-tab="outline"]');
    await page.click('#btn-sidebar');
    await expect(page.locator('#ml-sidebar')).toHaveClass(/collapsed/);

    // ⌘⇧J: sidebar back, files pane, ancestors expanded, row scrolled into view and flashed
    await page.locator('.ProseMirror').click();
    await page.keyboard.press('Meta+Shift+J');
    await expect(page.locator('#ml-sidebar')).not.toHaveClass(/collapsed/);
    await expect(page.locator('#pane-files')).toBeVisible();
    await expect(deepRow).toBeInViewport();
    await expect(deepRow).toHaveClass(/active/);
    await expect(deepRow).toHaveClass(/ml-reveal-flash/);
    await expect(deepRow).not.toHaveClass(/ml-reveal-flash/, { timeout: 3000 });

    // The header button does the same; afterwards "+" creates next to the revealed file
    await page.locator('[data-dir-path="/projects/alpha/d01"]').click();
    await expect(page.locator('[data-dir-path="/projects/alpha/d01"]')).toHaveClass(/selected/);
    await docsDir.click();
    await page.click('#btn-tree-reveal');
    await expect(deepRow).toBeInViewport();
    await expect(page.locator('[data-dir-path="/projects/alpha/d01"]')).not.toHaveClass(/selected/);

    // A file that appeared after the tree was first listed (opened from outside) is found too
    await page.evaluate(() => {
      const v = JSON.parse(localStorage.getItem('marklite_vfs') || '{}');
      v['/projects/alpha/docs/api/late.md'] = '# Late\n';
      localStorage.setItem('marklite_vfs', JSON.stringify(v));
    });
    await page.evaluate(() => window.__mlEvent?.('openFile', { path: '/projects/alpha/docs/api/late.md' }));
    await expect(page.locator('#doc-title')).toHaveText('late.md');
    await page.click('#btn-tree-reveal');
    await expect(page.locator('#files-list [data-file-path="/projects/alpha/docs/api/late.md"]')).toBeInViewport();

    // Cannot reveal: other project's file, hidden folder, unsaved document
    await page.evaluate(() => window.__mlEvent?.('openFile', { path: '/projects/beta/notes.md' }));
    await expect(page.locator('#doc-title')).toHaveText('notes.md');
    await page.keyboard.press('Meta+Shift+J');
    await expect(toast).toContainText('不在项目「alpha」中，它属于项目「beta」');
    await page.evaluate(() => window.__mlEvent?.('openFile', { path: '/projects/alpha/node_modules/pkg/readme.md' }));
    await expect(page.locator('#doc-title')).toHaveText('readme.md');
    await page.keyboard.press('Meta+Shift+J');
    await expect(toast).toContainText('「node_modules」目录在目录树中被隐藏');

    expect(errors).toEqual([]);
  });
  test('13. New file in a project lands on disk: default directory per project, blank files trashed on close, survives a wiped session', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.clock.setFixedTime(new Date(2026, 11, 16, 11, 30));
    const vfs = () => page.evaluate(() => JSON.parse(localStorage.getItem('marklite_vfs') || '{}') as Record<string, string>);
    const registry = () => page.evaluate(() => JSON.parse(localStorage.getItem('marklite_projects') || '{}') as { projects: { rootPath: string; newFileDir?: string }[] });
    const alphaDir = async () => (await registry()).projects.find(p => p.rootPath === '/projects/alpha')?.newFileDir;
    const menuItem = (text: string | RegExp) => page.locator('#ml-tree-menu .ml-ctx-item', { hasText: text });
    const toast = page.locator('#ml-toast');

    await seedVirtualWorkspace(page);
    await page.goto('/');

    // Loose mode keeps the untitled-draft behaviour: nothing written to disk
    const before = Object.keys(await vfs()).length;
    await page.click('#btn-tab-add');
    await expect(page.locator('#doc-title')).toHaveText('未命名-1.md');
    expect(Object.keys(await vfs()).length).toBe(before);

    await page.evaluate(() => window.__mlEvent?.('openFolder', { path: '/projects/alpha' }));
    await expect(page.locator('#project-name')).toHaveText('alpha');

    // 1. No default set: ⌘N creates a real file at the project root and opens it
    await page.click('#btn-tab-add');
    await expect(page.locator('#doc-title')).toHaveText('2026-12-16-1130.md');
    await expect(toast).toContainText('已新建 2026-12-16-1130.md');
    expect((await vfs())['/projects/alpha/2026-12-16-1130.md']).toBe('# 2026-12-16-1130\n\n');

    // 2. Closing it untouched moves the blank file to the Trash
    await page.locator('.ml-tab-item.active .ml-tab-close').click();
    await expect(toast).toContainText('空白文件 2026-12-16-1130.md 已移到废纸篓');
    expect((await vfs())['/projects/alpha/2026-12-16-1130.md']).toBeUndefined();
    // It was the last tab: the project falls back to the welcome page, not to a session-only draft
    await expect(page.locator('#doc-title')).toHaveText('欢迎使用.md');
    await expect(page.locator('.ml-tab-item')).toHaveCount(1);

    // 3. Set docs/ as the default: badge in the tree, menu shows it is current, root offers reset
    const docsRow = page.locator('#files-list [data-dir-path="/projects/alpha/docs"]');
    await docsRow.click({ button: 'right' });
    await menuItem('设为新建文件默认目录').click();
    await expect(docsRow.locator('.ml-tree-badge')).toBeVisible();
    await expect.poll(alphaDir).toBe('docs');
    await docsRow.click({ button: 'right' });
    await expect(menuItem('✓ 新建文件默认目录')).toBeDisabled();
    await expect(menuItem('设为新建文件默认目录')).toHaveCount(0);
    await page.keyboard.press('Escape');

    // 4. ⌘N now lands in docs/; typing is auto-saved; a second file in the same minute gets "-2"
    await page.keyboard.press('Meta+n');
    await expect(page.locator('#doc-title')).toHaveText('2026-12-16-1130.md');
    await expect(toast).toContainText('已新建 docs/2026-12-16-1130.md');
    // The caret is placed in the body (tiptap focuses on the next frame)
    await expect(page.locator('.ProseMirror')).toBeFocused();
    await page.keyboard.type('x');
    await expect.poll(async () => (await vfs())['/projects/alpha/docs/2026-12-16-1130.md'], { timeout: 4000 }).toContain('x');
    await page.click('#btn-tab-add');
    await expect(page.locator('#doc-title')).toHaveText('2026-12-16-1130-2.md');

    // 4b. Blank in the editor but written by another program: closing keeps the file on disk
    await page.evaluate(() => {
      const v = JSON.parse(localStorage.getItem('marklite_vfs') || '{}');
      v['/projects/alpha/docs/2026-12-16-1130-2.md'] = '# 2026-12-16-1130-2\n\n外部写入\n';
      localStorage.setItem('marklite_vfs', JSON.stringify(v));
    });
    await page.locator('.ml-tab-item.active .ml-tab-close').click();
    await expect(page.locator('.ml-tab-item', { hasText: '2026-12-16-1130-2.md' })).toHaveCount(0);
    expect((await vfs())['/projects/alpha/docs/2026-12-16-1130-2.md']).toContain('外部写入');

    // 5. A written file is kept on close (no trash)
    await page.locator('.ml-tab-item', { hasText: '2026-12-16-1130.md' }).click();
    await page.locator('.ml-tab-item.active .ml-tab-close').click();
    expect((await vfs())['/projects/alpha/docs/2026-12-16-1130.md']).toContain('x');

    // 6. Wiping session.json loses nothing: the file and the setting are on disk / in the registry
    await page.waitForTimeout(600);
    await page.evaluate(() => localStorage.removeItem('marklite_session'));
    await page.reload();
    expect((await vfs())['/projects/alpha/docs/2026-12-16-1130.md']).toContain('x');
    await expect.poll(alphaDir).toBe('docs');

    // 7. Renaming the default folder follows it; trashing it resets to the root
    await page.evaluate(() => window.__mlEvent?.('openFolder', { path: '/projects/alpha' }));
    await page.click('[data-side-tab="files"]');
    await docsRow.click({ button: 'right' });
    await menuItem(/重命名$/).click();
    await page.locator('.ml-tree-input').fill('inbox');
    await page.keyboard.press('Enter');
    const inboxRow = page.locator('#files-list [data-dir-path="/projects/alpha/inbox"]');
    await expect(inboxRow.locator('.ml-tree-badge')).toBeVisible();
    await expect.poll(alphaDir).toBe('inbox');

    await inboxRow.click({ button: 'right' });
    const dlg = page.waitForEvent('dialog');
    await menuItem('移到废纸篓').click();
    await (await dlg).accept();
    await expect(toast).toContainText('⌘N 新建的文件改回项目根目录');
    await expect.poll(alphaDir).toBeUndefined();

    // 8. A default folder that no longer exists is re-created, level by level
    await page.evaluate(() => {
      const r = JSON.parse(localStorage.getItem('marklite_projects') || '{}');
      r.projects.find((p: { rootPath: string }) => p.rootPath === '/projects/alpha').newFileDir = 'notes/inbox';
      localStorage.setItem('marklite_projects', JSON.stringify(r));
    });
    await page.reload();
    await page.evaluate(() => window.__mlEvent?.('openFolder', { path: '/projects/alpha' }));
    await page.click('#btn-tab-add');
    await expect(toast).toContainText('已新建 notes/inbox/2026-12-16-1130.md');
    expect((await vfs())['/projects/alpha/notes/inbox/2026-12-16-1130.md']).toBe('# 2026-12-16-1130\n\n');

    // 9. Other formats from the "＋" menu use their own extension
    await page.click('#btn-tab-add-menu');
    await page.locator('[data-new-fmt="json"]').click();
    await expect(page.locator('#doc-title')).toHaveText('2026-12-16-1130.json');
    expect((await vfs())['/projects/alpha/notes/inbox/2026-12-16-1130.json']).toBe('{\n  \n}\n');

    expect(errors).toEqual([]);
  });
  test('14. Title bar shows file creation & modification time: lazy lookup, live after save and external change, toggle, hidden for drafts', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.clock.setFixedTime(new Date(2026, 11, 16, 11, 30));
    const times = page.locator('#doc-times');
    const setTimes = (path: string, createdAt: number, modifiedAt: number) =>
      page.evaluate(([p, c, m]) => {
        const t = JSON.parse(localStorage.getItem('marklite_vfs_times') || '{}');
        t[p as string] = { createdAt: c, modifiedAt: m };
        localStorage.setItem('marklite_vfs_times', JSON.stringify(t));
      }, [path, createdAt, modifiedAt] as const);
    const ms = (y: number, mo: number, d: number, h: number, mi: number, sec = 0) => new Date(y, mo - 1, d, h, mi, sec).getTime();

    await seedVirtualWorkspace(page);
    await page.goto('/');

    // Unsaved draft and a file whose times cannot be read: nothing shown
    await page.click('#btn-new');
    await expect(times).toBeHidden();
    await page.evaluate(() => window.__mlEvent?.('openFile', { path: '/workspace/alpha.md' }));
    await expect(page.locator('#doc-title')).toHaveText('alpha.md');
    await expect(times).toBeHidden();

    // A file with times: short label, full time on hover
    await setTimes('/projects/alpha/README.md', ms(2020, 5, 4, 20, 28, 31), ms(2026, 12, 15, 9, 0));
    await page.evaluate(() => window.__mlEvent?.('openFolder', { path: '/projects/alpha' }));
    await page.locator('[data-file-path="/projects/alpha/README.md"]').click();
    await expect(page.locator('#doc-title')).toHaveText('README.md');
    await expect(times).toHaveText('创建 2020-05-04 · 修改 昨天 09:00');
    await expect(times).toHaveAttribute('title', '创建时间：2020-05-04 20:28:31\n修改时间：2026-12-15 09:00:00');

    // Editing auto-saves: modification time moves to now, creation time is kept
    await page.locator('.ProseMirror h1').click();
    await page.keyboard.press('End');
    await page.keyboard.type('!');
    await expect(times).toHaveText('创建 2020-05-04 · 修改 今天 11:30', { timeout: 4000 });

    // Another program changes the file: the FS event refreshes the label
    await setTimes('/projects/alpha/README.md', ms(2020, 5, 4, 20, 28, 31), ms(2026, 3, 1, 8, 15));
    await page.evaluate(() => window.__mlEvent?.('fsChanged', { root: '/projects/alpha', paths: [''] }));
    await expect(times).toHaveText('创建 2020-05-04 · 修改 03-01 08:15');

    // ⌘N file: created and modified now
    await page.click('#btn-tab-add');
    await expect(page.locator('#doc-title')).toHaveText('2026-12-16-1130.md');
    await expect(times).toHaveText('创建 今天 11:30 · 修改 今天 11:30');

    // Switching tabs shows each file's own times
    await page.locator('.ml-tab-item', { hasText: 'README.md' }).click();
    await expect(times).toHaveText('创建 2020-05-04 · 修改 03-01 08:15');

    // Preference off hides it; back on shows it again
    await page.click('#btn-settings');
    await page.click('[data-cfg-tab="general"]');
    await page.click('#cfg-toggle-doc-times');
    await expect(page.locator('#cfg-toggle-doc-times')).toHaveAttribute('aria-checked', 'false');
    await page.keyboard.press('Escape');
    await expect(times).toBeHidden();
    expect((await page.evaluate(() => JSON.parse(localStorage.getItem('marklite_config')!))).showDocTimes).toBe(false);
    await page.click('#btn-settings');
    await page.click('[data-cfg-tab="general"]');
    await page.click('#cfg-toggle-doc-times');
    await page.keyboard.press('Escape');
    await expect(times).toHaveText('创建 2020-05-04 · 修改 03-01 08:15');

    // Times are never written into the session
    await page.waitForTimeout(600);
    const session = await page.evaluate(() => localStorage.getItem('marklite_session') || '');
    expect(session).not.toContain('createdAt');
    expect(session).not.toContain('modifiedAt');

    expect(errors).toEqual([]);
  });
  test('15. The default new-file folder (and folders leading to it) is pinned to the top of the project tree', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    const menuItem = (text: string) => page.locator('#ml-tree-menu .ml-ctx-item', { hasText: text });
    const dirOrder = () => page.locator('#files-list [data-dir-path]').evaluateAll(els => els.map(e => (e as HTMLElement).dataset.dirPath!.replace('/projects/alpha/', '')));

    await seedVirtualWorkspace(page);
    await page.goto('/');
    await page.evaluate(() => {
      const v = JSON.parse(localStorage.getItem('marklite_vfs') || '{}');
      Object.assign(v, {
        '/projects/alpha/archive/a.md': '# a\n',
        '/projects/alpha/notes/a-sub/x.md': '# x\n',
        '/projects/alpha/notes/inbox/y.md': '# y\n',
        '/projects/alpha/zeta/z.md': '# z\n'
      });
      localStorage.setItem('marklite_vfs', JSON.stringify(v));
    });
    await page.evaluate(() => window.__mlEvent?.('openFolder', { path: '/projects/alpha' }));
    await expect(page.locator('#project-name')).toHaveText('alpha');
    expect(await dirOrder()).toEqual(['archive', 'docs', 'notes', 'zeta']);

    // Nested default: notes/ rises to the top of the root, inbox/ to the top of notes/
    await page.locator('[data-dir-path="/projects/alpha/notes"]').click();
    await page.locator('[data-dir-path="/projects/alpha/notes/inbox"]').click({ button: 'right' });
    await menuItem('设为新建文件默认目录').click();
    await expect.poll(dirOrder).toEqual(['notes', 'notes/inbox', 'notes/a-sub', 'archive', 'docs', 'zeta']);

    // Moving the default elsewhere re-sorts immediately; the old folders return to name order
    await page.locator('[data-dir-path="/projects/alpha/zeta"]').click({ button: 'right' });
    await menuItem('设为新建文件默认目录').click();
    await expect.poll(dirOrder).toEqual(['zeta', 'archive', 'docs', 'notes', 'notes/a-sub', 'notes/inbox']);

    // Back to the root: plain name order
    const listBox = (await page.locator('#files-list').boundingBox())!;
    await page.locator('#files-list').click({ button: 'right', position: { x: 20, y: listBox.height - 10 } });
    await menuItem('恢复为根目录新建').click();
    await expect.poll(dirOrder).toEqual(['archive', 'docs', 'notes', 'notes/a-sub', 'notes/inbox', 'zeta']);

    expect(errors).toEqual([]);
  });

  test('13. Browser-style tab right-click context menu (close current / others / right / left & new tab to the right)', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));

    await seedVirtualWorkspace(page);
    await page.goto('/');

    // Open 1st file (replaces welcome tab) -> boundary disabled states
    await page.evaluate(() => window.__mlEvent?.('openFile', { path: '/workspace/alpha.md' }));
    await expect(page.locator('#doc-title')).toHaveText('alpha.md');

    await page.locator('.ml-tab-item').first().click({ button: 'right' });
    const tabMenu = page.locator('#ml-tab-menu');
    await expect(tabMenu).toBeVisible();
    await expect(tabMenu.locator('[data-tab-action="close-self"]')).toBeEnabled();
    await expect(tabMenu.locator('[data-tab-action="close-others"]')).toBeDisabled();
    await expect(tabMenu.locator('[data-tab-action="close-right"]')).toBeDisabled();
    await expect(tabMenu.locator('[data-tab-action="close-left"]')).toBeDisabled();
    await page.keyboard.press('Escape');
    await expect(tabMenu).toBeHidden();

    // Serially open 3 more tabs: [alpha.md, metrics.json, helper.js, server.txt]
    await page.evaluate(() => window.__mlEvent?.('openFile', { path: '/workspace/metrics.json' }));
    await expect(page.locator('#doc-title')).toHaveText('metrics.json');
    await page.evaluate(() => window.__mlEvent?.('openFile', { path: '/workspace/helper.js' }));
    await expect(page.locator('#doc-title')).toHaveText('helper.js');
    await page.evaluate(() => window.__mlEvent?.('openFile', { path: '/workspace/server.txt' }));
    await expect(page.locator('#doc-title')).toHaveText('server.txt');
    await expect(page.locator('.ml-tab-item')).toHaveCount(4);

    // Right-click alpha.md (index 0) -> close-left disabled, new-right inserts at index 1
    await page.locator('.ml-tab-item').nth(0).click({ button: 'right' });
    await expect(tabMenu.locator('[data-tab-action="close-left"]')).toBeDisabled();
    await expect(tabMenu.locator('[data-tab-action="close-right"]')).toBeEnabled();
    await tabMenu.locator('[data-tab-action="new-right"]').click();
    await expect(page.locator('.ml-tab-item')).toHaveCount(5);
    await expect(page.locator('.ml-tab-item').nth(1).locator('.ml-tab-title')).toContainText('未命名-');

    // Right-click metrics.json (now index 2) -> close tabs to the left ([alpha.md, 未命名-1.md])
    await page.locator('.ml-tab-item').nth(2).click({ button: 'right' });
    await tabMenu.locator('[data-tab-action="close-left"]').click();
    await expect(page.locator('.ml-tab-item')).toHaveCount(3);
    await expect(page.locator('.ml-tab-item').nth(0).locator('.ml-tab-title')).toHaveText('metrics.json');

    // Now tabs are [metrics.json, helper.js, server.txt]; right-click helper.js (index 1) -> close right
    await page.locator('.ml-tab-item').nth(1).click({ button: 'right' });
    await tabMenu.locator('[data-tab-action="close-right"]').click();
    await expect(page.locator('.ml-tab-item')).toHaveCount(2);
    await expect(page.locator('.ml-tab-item').nth(1).locator('.ml-tab-title')).toHaveText('helper.js');

    // Add one more tab so we have [metrics.json, helper.js, alpha.md], then close others on helper.js
    await page.evaluate(() => window.__mlEvent?.('openFile', { path: '/workspace/alpha.md' }));
    await expect(page.locator('.ml-tab-item')).toHaveCount(3);
    await page.locator('.ml-tab-item').nth(1).click({ button: 'right' });
    await tabMenu.locator('[data-tab-action="close-others"]').click();
    await expect(page.locator('.ml-tab-item')).toHaveCount(1);
    await expect(page.locator('#doc-title')).toHaveText('helper.js');

    // Close current tab -> falls back to a fresh untitled tab
    await page.locator('.ml-tab-item').first().click({ button: 'right' });
    await tabMenu.locator('[data-tab-action="close-self"]').click();
    await expect(page.locator('.ml-tab-item')).toHaveCount(1);
    await expect(page.locator('#doc-title')).toContainText('未命名-');

    expect(errors).toEqual([]);
  });

  test('17. Tab menu inside a project: "new tab to the right" lands on disk next to the tab; batch close trashes blank new files and leaves the welcome page', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.clock.setFixedTime(new Date(2026, 11, 16, 11, 30));
    const vfs = () => page.evaluate(() => JSON.parse(localStorage.getItem('marklite_vfs') || '{}') as Record<string, string>);
    const tabTitles = () => page.locator('.ml-tab-item .ml-tab-title').allTextContents();
    const tabMenu = page.locator('#ml-tab-menu');
    const toast = page.locator('#ml-toast');

    await seedVirtualWorkspace(page);
    await page.goto('/');
    await page.evaluate(() => window.__mlEvent?.('openFolder', { path: '/projects/alpha' }));
    await expect(page.locator('#project-name')).toHaveText('alpha');
    await page.evaluate(() => window.__mlEvent?.('openFile', { path: '/projects/alpha/README.md' }));
    await expect(page.locator('#doc-title')).toHaveText('README.md');
    await page.evaluate(() => window.__mlEvent?.('openFile', { path: '/projects/alpha/docs/guide.md' }));
    await expect(page.locator('#doc-title')).toHaveText('guide.md');

    // "在右侧新建标签" on README creates a real file and places its tab right after README
    const readmeTab = page.locator('.ml-tab-item', { hasText: 'README.md' });
    await readmeTab.click({ button: 'right' });
    await tabMenu.locator('[data-tab-action="new-right"]').click();
    await expect(page.locator('#doc-title')).toHaveText('2026-12-16-1130.md');
    expect((await vfs())['/projects/alpha/2026-12-16-1130.md']).toBe('# 2026-12-16-1130\n\n');
    await expect.poll(async () => (await tabTitles()).filter(t => t.endsWith('.md')).map(t => t.trim()))
      .toEqual(['README.md', '2026-12-16-1130.md', 'guide.md']);

    // A second blank ⌘N file, then "关闭其他标签" on README: both blank files go to the Trash with one toast
    await page.keyboard.press('Meta+n');
    await expect(page.locator('#doc-title')).toHaveText('2026-12-16-1130-2.md');
    await readmeTab.click({ button: 'right' });
    await tabMenu.locator('[data-tab-action="close-others"]').click();
    await expect(toast).toContainText('2 个空白文件已移到废纸篓');
    const after = await vfs();
    expect(after['/projects/alpha/2026-12-16-1130.md']).toBeUndefined();
    expect(after['/projects/alpha/2026-12-16-1130-2.md']).toBeUndefined();
    expect(after['/projects/alpha/docs/guide.md']).toBe('# Alpha Guide\n');
    await expect(page.locator('.ml-tab-item')).toHaveCount(1);
    await expect(page.locator('#doc-title')).toHaveText('README.md');

    // "关闭全部标签" in a project falls back to the welcome page, never to a session-only draft
    await readmeTab.click({ button: 'right' });
    await tabMenu.locator('[data-tab-action="close-all"]').click();
    await expect(page.locator('.ml-tab-item')).toHaveCount(1);
    await expect(page.locator('#doc-title')).toHaveText('欢迎使用.md');
    expect((await vfs())['/projects/alpha/README.md']).toBe('# Alpha README\n');

    expect(errors).toEqual([]);
  });

  test('18. Smart Select All: distinguishes leading H1 title and body in two stages; source mode selects all raw text', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    const modA = process.platform === 'darwin' ? 'Meta+a' : 'Control+a';
    const writeVfs = (path: string, content: string) =>
      page.evaluate(([p, c]) => {
        const v = JSON.parse(localStorage.getItem('marklite_vfs') || '{}');
        v[p] = c;
        localStorage.setItem('marklite_vfs', JSON.stringify(v));
      }, [path, content]);

    await seedVirtualWorkspace(page);
    await page.goto('/');

    const docWithTitle = '# 文档标题\n\n## 小节\n\n第一段正文\n\n第二段正文\n';
    await writeVfs('/workspace/smart-select.md', docWithTitle);
    await page.evaluate(() => window.__mlEvent?.('openFile', { path: '/workspace/smart-select.md' }));
    await expect(page.locator('#doc-title')).toHaveText('smart-select.md');

    const getSelectionText = () => page.evaluate(() => (window.getSelection()?.toString() || '').trim());

    // 1. Cursor inside leading H1 -> 1st press selects only title; 2nd press selects whole document
    await page.locator('.ProseMirror h1').click();
    await page.keyboard.press(modA);
    expect(await getSelectionText()).toBe('文档标题');
    await page.keyboard.press(modA);
    const fullFromTitle = await getSelectionText();
    expect(fullFromTitle).toContain('文档标题');
    expect(fullFromTitle).toContain('第二段正文');

    // 2. Cursor inside body -> 1st press selects only body (no H1); 2nd press selects whole document
    await page.locator('.ProseMirror p', { hasText: '第一段正文' }).click();
    await page.keyboard.press(modA);
    const bodyOnly = await getSelectionText();
    expect(bodyOnly).not.toContain('文档标题');
    expect(bodyOnly).toContain('小节');
    expect(bodyOnly).toContain('第一段正文');
    expect(bodyOnly).toContain('第二段正文');
    await page.keyboard.press(modA);
    const fullFromBody = await getSelectionText();
    expect(fullFromBody).toContain('文档标题');
    expect(fullFromBody).toContain('第二段正文');

    // 3. Native menuAction('selectAll') follows the exact same two-stage behavior
    await page.locator('.ProseMirror p', { hasText: '第一段正文' }).click();
    await page.evaluate(() => window.__mlEvent?.('menuAction', { action: 'selectAll' }));
    const menuBodyOnly = await getSelectionText();
    expect(menuBodyOnly).not.toContain('文档标题');
    expect(menuBodyOnly).toContain('第一段正文');
    await page.evaluate(() => window.__mlEvent?.('menuAction', { action: 'selectAll' }));
    const menuFull = await getSelectionText();
    expect(menuFull).toContain('文档标题');
    expect(menuFull).toContain('第二段正文');

    // 4. Markdown source mode keeps standard full-text Select All
    await page.keyboard.press('Meta+/');
    await expect(page.locator('#ml-source-editor')).toBeVisible();
    await page.locator('#ml-source-editor').focus();
    await page.evaluate(() => window.__mlEvent?.('menuAction', { action: 'selectAll' }));
    const sourceSelected = await page.locator('#ml-source-editor').evaluate((ta: HTMLTextAreaElement) =>
      ta.value.slice(ta.selectionStart, ta.selectionEnd)
    );
    expect(sourceSelected).toContain('# 文档标题');
    expect(sourceSelected).toContain('第二段正文');
    await page.keyboard.press('Meta+/');
    await expect(page.locator('.ProseMirror')).toBeVisible();

    // 5. Document without leading H1 selects everything on 1st press
    await writeVfs('/workspace/no-h1.md', '无主标题第一段\n\n无主标题第二段\n');
    await page.evaluate(() => window.__mlEvent?.('openFile', { path: '/workspace/no-h1.md' }));
    await expect(page.locator('#doc-title')).toHaveText('no-h1.md');
    await page.locator('.ProseMirror p', { hasText: '无主标题第一段' }).click();
    await page.keyboard.press(modA);
    const noH1Selected = await getSelectionText();
    expect(noH1Selected).toContain('无主标题第一段');
    expect(noH1Selected).toContain('无主标题第二段');

    // 6. macOS physical Control+A keeps moving caret to line start instead of selecting all
    if (process.platform === 'darwin') {
      await page.locator('.ProseMirror p', { hasText: '无主标题第一段' }).click();
      await page.keyboard.press('Control+a');
      expect(await getSelectionText()).toBe('');
    }

    expect(errors).toEqual([]);
  });

  test('19. Overflowing tab bar auto-scrolls newly opened & activated tabs into view and preserves scroll on edits', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));

    const mod1 = process.platform === 'darwin' ? 'Meta+1' : 'Control+1';
    const getTabBarMetrics = () =>
      page.evaluate(() => {
        const list = document.getElementById('ml-tabs-list')!;
        const active = list.querySelector('.ml-tab-item.active') as HTMLElement | null;
        const listRect = list.getBoundingClientRect();
        const activeRect = active ? active.getBoundingClientRect() : null;
        return {
          scrollLeft: list.scrollLeft,
          clientWidth: list.clientWidth,
          scrollWidth: list.scrollWidth,
          listLeft: listRect.left,
          listRight: listRect.right,
          activeLeft: activeRect ? activeRect.left : NaN,
          activeRight: activeRect ? activeRect.right : NaN,
          count: list.querySelectorAll('.ml-tab-item').length
        };
      });

    await seedVirtualWorkspace(page);
    await page.goto('/');

    // Create enough tabs to overflow #ml-tabs-list horizontally at 1280px viewport
    for (let i = 0; i < 14; i++) {
      await page.click('#btn-tab-add');
    }

    const afterOverflow = await getTabBarMetrics();
    expect(afterOverflow.count).toBe(15);
    expect(afterOverflow.scrollWidth).toBeGreaterThan(afterOverflow.clientWidth);
    expect(afterOverflow.scrollLeft).toBeGreaterThan(0);
    expect(afterOverflow.activeLeft).toBeGreaterThanOrEqual(afterOverflow.listLeft - 1);
    expect(afterOverflow.activeRight).toBeLessThanOrEqual(afterOverflow.listRight + 1);

    // Switch back to first tab via shortcut -> scrolls left to reveal tab 1
    await page.keyboard.press(mod1);
    const onFirstTab = await getTabBarMetrics();
    expect(onFirstTab.scrollLeft).toBe(0);
    expect(onFirstTab.activeLeft).toBeGreaterThanOrEqual(onFirstTab.listLeft - 1);
    expect(onFirstTab.activeRight).toBeLessThanOrEqual(onFirstTab.listRight + 1);

    // Create a new tab while scrolled to the far left -> auto-scrolls right to reveal new tab
    await page.click('#btn-tab-add');
    const afterNewTab = await getTabBarMetrics();
    expect(afterNewTab.count).toBe(16);
    expect(afterNewTab.scrollLeft).toBeGreaterThan(0);
    expect(afterNewTab.activeLeft).toBeGreaterThanOrEqual(afterNewTab.listLeft - 1);
    expect(afterNewTab.activeRight).toBeLessThanOrEqual(afterNewTab.listRight + 1);

    // Editing the active tab triggers markTabDirty -> renderTabBar(); scrollLeft must not reset to 0
    await page.locator('.ProseMirror h1').click();
    await expect(page.locator('.ProseMirror')).toBeFocused();
    await page.keyboard.type('保持标签栏滚动位置');
    await expect(page.locator('.ml-tab-item.active .ml-tab-dirty')).toBeVisible();
    const afterEdit = await getTabBarMetrics();
    expect(afterEdit.scrollLeft).toBeGreaterThan(0);
    expect(afterEdit.activeLeft).toBeGreaterThanOrEqual(afterEdit.listLeft - 1);
    expect(afterEdit.activeRight).toBeLessThanOrEqual(afterEdit.listRight + 1);

    // Open a file as the rightmost tab, manually scroll tab strip to 0, then re-open the active file
    await page.evaluate(() => window.__mlEvent?.('openFile', { path: '/workspace/alpha.md' }));
    await expect(page.locator('#doc-title')).toHaveText('alpha.md');
    const afterOpenFile = await getTabBarMetrics();
    expect(afterOpenFile.scrollLeft).toBeGreaterThan(0);
    expect(afterOpenFile.activeRight).toBeLessThanOrEqual(afterOpenFile.listRight + 1);

    await page.evaluate(() => {
      document.getElementById('ml-tabs-list')!.scrollLeft = 0;
    });
    const scrolledAway = await getTabBarMetrics();
    expect(scrolledAway.scrollLeft).toBe(0);

    await page.evaluate(() => window.__mlEvent?.('openFile', { path: '/workspace/alpha.md' }));
    const afterReopenActive = await getTabBarMetrics();
    expect(afterReopenActive.scrollLeft).toBeGreaterThan(0);
    expect(afterReopenActive.activeLeft).toBeGreaterThanOrEqual(afterReopenActive.listLeft - 1);
    expect(afterReopenActive.activeRight).toBeLessThanOrEqual(afterReopenActive.listRight + 1);

    expect(errors).toEqual([]);
  });

  test('20. Long outline with many headings scrolls vertically without squashing or overlapping items', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));

    await seedVirtualWorkspace(page);
    await page.goto('/');

    const lines = ['# 总览'];
    for (let i = 1; i <= 59; i++) {
      const month = String(Math.floor((i - 1) / 28) + 10).padStart(2, '0');
      const day = String(((i - 1) % 28) + 1).padStart(2, '0');
      const prefix = i % 10 === 0 ? '##' : '###';
      lines.push(`${prefix} 2026-${month}-${day}`);
    }
    const content = lines.join('\n\n') + '\n';

    await page.evaluate(([p, c]) => {
      const v = JSON.parse(localStorage.getItem('marklite_vfs') || '{}');
      v[p] = c;
      localStorage.setItem('marklite_vfs', JSON.stringify(v));
    }, ['/workspace/many-headings.md', content]);

    await page.evaluate(() => window.__mlEvent?.('openFile', { path: '/workspace/many-headings.md' }));
    await expect(page.locator('#doc-title')).toHaveText('many-headings.md');
    await expect(page.locator('#pane-outline .ml-outline-item')).toHaveCount(60);

    const metrics = await page.evaluate(() => {
      const pane = document.getElementById('pane-outline')!;
      const items = Array.from(pane.querySelectorAll<HTMLElement>('.ml-outline-item'));
      const rects = items.map(el => {
        const r = el.getBoundingClientRect();
        return { top: r.top, bottom: r.bottom, height: r.height };
      });
      return {
        scrollHeight: pane.scrollHeight,
        clientHeight: pane.clientHeight,
        rects
      };
    });

    expect(metrics.scrollHeight).toBeGreaterThan(metrics.clientHeight);
    for (let i = 0; i < metrics.rects.length; i++) {
      expect(metrics.rects[i].height).toBeGreaterThanOrEqual(24);
      if (i > 0) {
        expect(metrics.rects[i].top).toBeGreaterThanOrEqual(metrics.rects[i - 1].bottom - 0.5);
      }
    }

    const scrolled = await page.evaluate(() => {
      const pane = document.getElementById('pane-outline')!;
      pane.scrollTop = pane.scrollHeight;
      const paneRect = pane.getBoundingClientRect();
      const items = pane.querySelectorAll<HTMLElement>('.ml-outline-item');
      const lastRect = items[items.length - 1].getBoundingClientRect();
      return {
        scrollTop: pane.scrollTop,
        paneTop: paneRect.top,
        paneBottom: paneRect.bottom,
        lastTop: lastRect.top,
        lastBottom: lastRect.bottom
      };
    });

    expect(scrolled.scrollTop).toBeGreaterThan(0);
    expect(scrolled.lastTop).toBeGreaterThanOrEqual(scrolled.paneTop - 1);
    expect(scrolled.lastBottom).toBeLessThanOrEqual(scrolled.paneBottom + 1);

    expect(errors).toEqual([]);
  });

  test('21. HTML sandbox preview: select text, right-click comment, inline highlight, jump, relative link & zero-pollution sidecar', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));

    await seedVirtualWorkspace(page);
    await page.goto('/');

    const htmlBody = [
      '<!doctype html><html><head><title>API Doc</title></head><body>',
      '<h1>华为接口说明</h1>',
      '<p id="p1">接口超时默认值为 <b>3000 毫秒</b>，请按需配置重试策略。</p>',
      '<p><a id="next-link" href="errors.html">查看错误码</a></p>',
      '</body></html>'
    ].join('');
    const errorsHtml = '<!doctype html><html><body><h1>错误码参考</h1><p>ERR_TIMEOUT = 504</p></body></html>';

    await page.evaluate(([p1, c1, p2, c2]) => {
      const vfs = JSON.parse(localStorage.getItem('marklite_vfs') || '{}');
      vfs[p1] = c1;
      vfs[p2] = c2;
      localStorage.setItem('marklite_vfs', JSON.stringify(vfs));
    }, ['/workspace/api-doc.html', htmlBody, '/workspace/errors.html', errorsHtml]);

    await page.evaluate(() => window.__mlEvent?.('openFile', { path: '/workspace/api-doc.html' }));
    await expect(page.locator('#doc-title')).toHaveText('api-doc.html');
    await expect(page.locator('#ml-html-workspace')).toBeVisible();

    const frame = page.frameLocator('#ml-html-frame');
    await expect(frame.locator('#p1')).toBeVisible();

    // Select text inside the sandboxed preview iframe (spans across <b> tag)
    await frame.locator('#p1').evaluate((el) => {
      const range = document.createRange();
      range.selectNodeContents(el);
      const sel = window.getSelection();
      sel?.removeAllRanges();
      sel?.addRange(range);
      document.dispatchEvent(new Event('selectionchange'));
    });

    // Wait for status bar to reflect iframe selection
    await expect(page.locator('#sb-words')).toContainText('已选');

    // Right-click inside preview iframe -> MarkLite context menu opens with swatches visible
    await frame.locator('#p1').click({ button: 'right' });
    await expect(page.locator('#ml-ctx-menu')).toBeVisible();
    await expect(page.locator('#ctx-rich-swatch-group')).toBeVisible();

    // Click "添加评论" and save a comment
    await page.locator('#ml-ctx-menu [data-ann="comment"]').click();
    await expect(page.locator('#ml-ann-composer')).toBeVisible();
    await page.locator('#ml-comp-input').fill('这里需要确认生产环境超时配置');
    await page.locator('#ml-comp-save').click();

    // Sidebar shows annotation, preview renders <mark.ml-html-ann>, and source file stays clean (not dirty)
    await expect(page.locator('#marks-count')).toHaveText('1');
    await page.locator('[data-side-tab="marks"]').click();
    await expect(page.locator('#marks-list .ml-mark-note')).toHaveText('这里需要确认生产环境超时配置');
    await expect(frame.locator('mark.ml-html-ann[data-ann-style="comment"]').first()).toBeVisible();
    await expect(page.locator('#doc-dirty-dot')).not.toHaveClass(/dirty/);

    // Original HTML in VFS is untouched (zero pollution)
    const savedHtml = await page.evaluate(() => {
      const vfs = JSON.parse(localStorage.getItem('marklite_vfs') || '{}');
      return vfs['/workspace/api-doc.html'];
    });
    expect(savedHtml).toBe(htmlBody);

    // Click sidebar annotation card -> preview mark gets focus pulse class
    await page.locator('#marks-list .ml-mark-card').first().click();
    await expect(frame.locator('mark.ml-html-ann.ml-html-ann-focus').first()).toBeVisible();

    // Toggle to source mode and back to preview -> highlight restores automatically
    await page.locator('#btn-html-preview-toggle').click();
    await expect(page.locator('#ml-code-workspace')).toBeVisible();
    await page.locator('#btn-html-preview-toggle').click();
    await expect(frame.locator('mark.ml-html-ann[data-ann-style="comment"]').first()).toBeVisible();

    // Delete annotation from sidebar -> highlight removed cleanly
    await page.locator('#marks-list [data-del-ann]').first().click();
    await expect(page.locator('#marks-count')).toHaveText('0');
    await expect(frame.locator('mark.ml-html-ann')).toHaveCount(0);

    // Clicking a relative .html link inside preview opens target HTML file in MarkLite
    await frame.locator('#next-link').click();
    await expect(page.locator('#doc-title')).toHaveText('errors.html');
    await expect(frame.locator('h1')).toHaveText('错误码参考');

    expect(errors).toEqual([]);
  });

  test('22. Selection toolbar: appears above a drag-selected range with zero editor DOM pollution, acts in one click, dismisses cleanly, honours its setting, works in source mode & HTML sandbox', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));

    await seedVirtualWorkspace(page);
    await page.goto('/');
    await page.evaluate(() => window.__mlEvent?.('openFile', { path: '/workspace/alpha.md' }));
    await expect(page.locator('#doc-title')).toHaveText('alpha.md');

    const bar = page.locator('#ml-sel-bar');
    const paragraph = page.locator('#ml-editor-mount p').first();

    /** Real mouse drag across part of a line, the way a user selects text */
    async function dragSelect(target: Locator, y: number, fromX: number, toX: number) {
      const box = (await target.boundingBox())!;
      await page.mouse.move(box.x + fromX, box.y + y);
      await page.mouse.down();
      await page.mouse.move(box.x + toX, box.y + y, { steps: 8 });
      await page.mouse.up();
    }

    await expect(bar).toBeHidden();

    // 1) Drag-select in WYSIWYG -> toolbar appears ABOVE the selection, selection & focus intact
    await dragSelect(paragraph, 12, 4, 150);
    await expect(bar).toBeVisible();
    await expect(bar).toHaveAttribute('role', 'toolbar');
    const geometry = await page.evaluate(() => {
      const barBox = document.getElementById('ml-sel-bar')!.getBoundingClientRect();
      const selBox = window.getSelection()!.getRangeAt(0).getBoundingClientRect();
      const pm = document.querySelector('.ProseMirror') as HTMLElement;
      return {
        barBottom: barBox.bottom,
        barLeft: barBox.left,
        selTop: selBox.top,
        selRight: selBox.right,
        selText: window.getSelection()!.toString(),
        focused: document.activeElement === pm,
        polluted: Boolean(pm.querySelector('#ml-sel-bar')) || pm.innerHTML.includes('ml-sel-')
      };
    });
    expect(geometry.selText.trim().length).toBeGreaterThan(3);
    expect(geometry.barBottom).toBeLessThanOrEqual(geometry.selTop);
    // Horizontally centred on the selection end
    expect(Math.abs(geometry.barLeft + (await bar.boundingBox())!.width / 2 - geometry.selRight)).toBeLessThan(2);
    expect(geometry.focused).toBe(true);
    expect(geometry.polluted).toBe(false);

    // 2) One click on "荧光高亮" -> inline mark applied, toolbar closes itself; clear button stays hidden before marking
    await expect(bar.locator('[data-sel-ann="clear"]')).toBeHidden();
    await bar.locator('[data-sel-ann="yellow"]').click();
    await expect(bar).toBeHidden();
    // The range spans bold + inline-code nodes, so one annotation is rendered as several <mark> spans sharing one id
    await expect(page.locator('#ml-editor-mount mark.ml-ann[data-ann-style="yellow"]').first()).toBeVisible();
    const yellowIds = await page.evaluate(
      () => new Set(Array.from(document.querySelectorAll('#ml-editor-mount mark.ml-ann[data-ann-style="yellow"]')).map(el => el.getAttribute('data-ann-id'))).size
    );
    expect(yellowIds).toBe(1);
    await expect(page.locator('#marks-count')).toHaveText('1');

    // 2b) Re-select marked text -> dynamic "✕" clear button shows up and clears it in one click
    await dragSelect(paragraph, 12, 4, 150);
    await expect(bar.locator('[data-sel-ann="clear"]')).toBeVisible();
    await bar.locator('[data-sel-ann="clear"]').click();
    await expect(bar).toBeHidden();
    await expect(page.locator('#marks-count')).toHaveText('0');

    // Re-apply yellow mark so subsequent assertions verify non-destructive dismiss
    await dragSelect(paragraph, 12, 4, 150);
    await expect(bar.locator('[data-sel-ann="clear"]')).toBeHidden();
    await bar.locator('[data-sel-ann="yellow"]').click();
    await expect(page.locator('#marks-count')).toHaveText('1');

    // 2c) Backward drag released outside the left boundary of #ml-editor-mount still opens near the left head
    await dragSelect(paragraph, 12, 180, -30);
    await expect(bar).toBeVisible();
    const backwardGeom = await page.evaluate(() => {
      const barBox = document.getElementById('ml-sel-bar')!.getBoundingClientRect();
      const selBox = window.getSelection()!.getRangeAt(0).getBoundingClientRect();
      return {
        barCenterX: barBox.left + barBox.width / 2,
        selLeft: selBox.left,
        selRight: selBox.right
      };
    });
    expect(Math.abs(backwardGeom.barCenterX - backwardGeom.selLeft)).toBeLessThan(
      Math.abs(backwardGeom.barCenterX - backwardGeom.selRight)
    );
    await page.keyboard.press('Escape');
    await expect(bar).toBeHidden();

    // 3) Escape dismisses without annotating
    await dragSelect(paragraph, 12, 4, 150);
    await expect(bar).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(bar).toBeHidden();
    await expect(page.locator('#marks-count')).toHaveText('1');

    // 4) Clicking back into the text dismisses without annotating and places the caret normally
    await dragSelect(paragraph, 12, 4, 150);
    await expect(bar).toBeVisible();
    const pBox = (await paragraph.boundingBox())!;
    await page.mouse.click(pBox.x + pBox.width - 6, pBox.y + 12);
    await expect(bar).toBeHidden();
    await expect(page.locator('#marks-count')).toHaveText('1');

    // 5) Comment via the toolbar hands over to the composer with the selected quote
    await dragSelect(paragraph, 12, 4, 150);
    await bar.locator('[data-sel-ann="comment"]').click();
    await expect(page.locator('#ml-ann-composer')).toBeVisible();
    await expect(page.locator('#ml-comp-quote')).toContainText('本模块');
    await page.locator('#ml-comp-input').fill('划词工具条一键评论');
    await page.locator('#ml-comp-save').click();
    await expect(page.locator('#marks-count')).toHaveText('2');

    // 6) "More" opens the full right-click menu
    await dragSelect(paragraph, 12, 4, 150);
    await bar.locator('[data-sel-ann="more"]').click();
    await expect(page.locator('#ml-ctx-menu')).toBeVisible();
    await page.keyboard.press('Escape');

    // 7) Toggling source mode via Meta+/ hides an active toolbar immediately; source mode hides swatches
    await dragSelect(paragraph, 12, 4, 150);
    await expect(bar).toBeVisible();
    await page.keyboard.press('Meta+/');
    await expect(page.locator('#ml-source-editor')).toBeVisible();
    await expect(bar).toBeHidden();
    // Line 1 of the raw text is `---` (3 chars wide): target the body line by its measured row height instead
    const srcLine = await page.locator('#ml-source-editor').evaluate((ta: HTMLTextAreaElement) => {
      const cs = getComputedStyle(ta);
      const lineIdx = ta.value.split('\n').findIndex(l => l.includes('本模块实现了'));
      return { x: parseFloat(cs.paddingLeft) + 2, y: parseFloat(cs.paddingTop) + (lineIdx + 0.5) * parseFloat(cs.lineHeight) };
    });
    await dragSelect(page.locator('#ml-source-editor'), srcLine.y, srcLine.x, srcLine.x + 120);
    await expect(bar).toBeVisible();
    await expect(bar.locator('[data-sel-ann="red"]')).toBeHidden();
    await expect(bar.locator('[data-sel-ann="yellow"]')).toBeHidden();
    await expect(bar.locator('[data-sel-ann="comment"]')).toBeVisible();
    await expect(bar.locator('[data-sel-ann="explain"]')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(bar).toBeHidden();
    await page.click('#btn-source');

    // 7b) JSON syntax-highlight preview mode: toolbar comment reads #ml-code-preview selection instead of hidden textarea
    const jsonBody = JSON.stringify({ service: 'marklite', timeoutMs: 3000 }, null, 2);
    await page.evaluate(([p, c]) => {
      const vfs = JSON.parse(localStorage.getItem('marklite_vfs') || '{}');
      vfs[p] = c;
      localStorage.setItem('marklite_vfs', JSON.stringify(vfs));
    }, ['/workspace/sample-toolbar.json', jsonBody]);
    await page.evaluate(() => window.__mlEvent?.('openFile', { path: '/workspace/sample-toolbar.json' }));
    await expect(page.locator('#doc-title')).toHaveText('sample-toolbar.json');
    await page.click('#btn-code-highlight-toggle');
    await expect(page.locator('#ml-code-preview')).toBeVisible();
    await dragSelect(page.locator('#ml-code-preview'), 36, 12, 160);
    await expect(bar).toBeVisible();
    await expect(bar.locator('[data-sel-ann="red"]')).toBeHidden();
    await bar.locator('[data-sel-ann="comment"]').click();
    await expect(page.locator('#ml-ann-composer')).toBeVisible();
    await expect(page.locator('#ml-comp-quote')).toContainText('service');
    await page.locator('#ml-comp-input').fill('高亮预览划词评论');
    await page.locator('#ml-comp-save').click();
    await expect(page.locator('#marks-count')).toHaveText('1');

    // 8) HTML sandbox preview: iframe reports the selection end, toolbar overlays the frame and stays clickable
    const htmlBody = '<!doctype html><html><body><h1>Sandbox Report</h1><p id="p1">接口超时默认值为 3000 毫秒，请按需配置重试策略。</p></body></html>';
    await page.evaluate(([p, c]) => {
      const vfs = JSON.parse(localStorage.getItem('marklite_vfs') || '{}');
      vfs[p] = c;
      localStorage.setItem('marklite_vfs', JSON.stringify(vfs));
    }, ['/workspace/report.html', htmlBody]);
    await page.evaluate(() => window.__mlEvent?.('openFile', { path: '/workspace/report.html' }));
    await expect(page.locator('#doc-title')).toHaveText('report.html');
    const frame = page.frameLocator('#ml-html-frame');
    await expect(frame.locator('#p1')).toBeVisible();
    await dragSelect(frame.locator('#p1'), 14, 10, 170);
    await expect(bar).toBeVisible();
    // The preview is NOT torn down while the toolbar is up (unlike full popovers)
    await expect(page.locator('#ml-html-workspace')).toBeVisible();
    await expect(page.locator('.ml-app')).not.toHaveClass(/pop-open/);
    await bar.locator('[data-sel-ann="comment"]').click();
    await expect(page.locator('#ml-ann-composer')).toBeVisible();
    await page.locator('#ml-comp-input').fill('沙箱预览划词评论');
    await page.locator('#ml-comp-save').click();
    await expect(page.locator('#marks-count')).toHaveText('1');
    await expect(frame.locator('mark.ml-html-ann[data-ann-style="comment"]')).toHaveCount(1);
    const untouched = await page.evaluate(() => {
      const vfs = JSON.parse(localStorage.getItem('marklite_vfs') || '{}');
      return vfs['/workspace/report.html'] as string;
    });
    expect(untouched).toBe(htmlBody);

    // 9) Setting switch turns the toolbar off and persists
    await page.click('#btn-settings');
    await page.click('[data-cfg-tab="general"]');
    const toggle = page.locator('#cfg-toggle-selection-toolbar');
    await expect(toggle).toHaveAttribute('aria-checked', 'true');
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-checked', 'false');
    expect(await page.evaluate(() => JSON.parse(localStorage.getItem('marklite_config') || '{}').selectionToolbar)).toBe(false);
    await page.keyboard.press('Escape');
    await expect(page.locator('#ml-settings-modal')).toBeHidden();

    await page.evaluate(() => window.__mlEvent?.('openFile', { path: '/workspace/alpha.md' }));
    await dragSelect(paragraph, 12, 4, 150);
    await page.waitForTimeout(250);
    await expect(bar).toBeHidden();
    // Right-click menu still works with the toolbar switched off
    await page.locator('#ml-editor-mount').click({ button: 'right' });
    await expect(page.locator('#ml-ctx-menu')).toBeVisible();

    expect(errors).toEqual([]);
  });
});
