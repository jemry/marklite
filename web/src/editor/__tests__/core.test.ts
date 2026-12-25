import { describe, expect, it } from 'vitest';
import { Editor } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import Table from '@tiptap/extension-table';
import TableRow from '@tiptap/extension-table-row';
import TableCell from '@tiptap/extension-table-cell';
import TableHeader from '@tiptap/extension-table-header';
import { Markdown } from 'tiptap-markdown';
import {
  CleanClipboardExtension,
  serializeSliceToCleanMarkdown,
  serializeSliceToPlainText
} from '../CleanClipboard';

import {
  AnnotationMark,
  buildRevisePrompt,
  clearAnnotationsInSelection,
  extractAnnotationsFromMarkdown,
  removeAnnotationMarkById,
  restoreAnnotationsInEditor,
  serializeAnnotationsToMarkdown,
  type AnnotationItem
} from '../Annotations';
import {
  extractFrontmatter,
  parseSimpleYaml,
  serializeFrontmatter
} from '../Frontmatter';
import {
  formatShortDirPath,
  protectPseudoXmlTags
} from '../AiMarkdownCompat';
import {
  computeTextStats,
  detectCodeLanguage,
  detectDocFormat,
  editableExtensions,
  formatBadgeMeta,
  formatJsonContent,
  isEditableFileEntry,
  isOpenableFileEntry,
  isViewOnlyFormat,
  supportsInlineAnnotationComment,
  validateJsonContent,
  type DocFormat
} from '../FileFormat';
import {
  escapeHtml,
  isSafeExternalUrl,
  isSafeLocalImagePath
} from '../../utils/security';
import { TabManager } from '../../tabs/TabManager';
import {
  appendVersionSnapshot,
  computeLineDiff,
  toggleSnapshotPin,
  type VersionSnapshot
} from '../../history/VersionHistory';
import {
  extractAndRewriteDraftImages,
  resolveImageDisplaySrc
} from '../LocalImageExtension';

describe('Frontmatter', () => {
  it('extracts and losslessly serializes YAML frontmatter', () => {
    const raw = `---\nname: marklite\nversion: 0.2.0\nauthor: yxw\n---\n\n# Title\nBody text\n`;
    const { frontmatter, body } = extractFrontmatter(raw);
    expect(frontmatter).toBe('name: marklite\nversion: 0.2.0\nauthor: yxw');
    expect(body.trim()).toBe('# Title\nBody text');

    const rebuilt = serializeFrontmatter(frontmatter, body);
    expect(rebuilt).toContain('---\nname: marklite');
    expect(rebuilt).toContain('# Title');
  });

  it('passes through documents without frontmatter untouched', () => {
    const raw = '# Plain Document\n\nHello world\n';
    const { frontmatter, body } = extractFrontmatter(raw);
    expect(frontmatter).toBeNull();
    expect(body).toBe(raw);
    expect(serializeFrontmatter(frontmatter, body)).toBe(raw);
  });

  it('parses simple YAML key-value entries including multiline descriptions', () => {
    const entries = parseSimpleYaml('name: demo\ndescription: 第一行\n  第二行\nversion: "2.0"');
    expect(entries).toEqual([
      { key: 'name', value: 'demo' },
      { key: 'description', value: '第一行\n第二行' },
      { key: 'version', value: '2.0' }
    ]);
  });
});

describe('Annotations (zero-pollution, comment-safe & cross-node restore)', () => {
  const sampleItems: AnnotationItem[] = [
    {
      id: 'ann_1',
      style: 'comment',
      quote: '核心指标下降 80%',
      note: '补充压测并发数口径（链路 A --> B <!-- C -->）',
      createdAt: '2026-12-15 10:00'
    },
    {
      id: 'ann_2',
      style: 'tag',
      quote: '自动保存',
      tag: '核心特性',
      createdAt: '2026-12-15 10:01'
    }
  ];

  it('safely escapes --> and <!-- inside trailing HTML comment and extracts losslessly', () => {
    const md = '# 标题\n\n核心指标下降 80%，支持自动保存。\n';
    const serialized = serializeAnnotationsToMarkdown(md, sampleItems);
    expect(serialized).toContain('<!-- marklite-annotations:');
    // Only the single outer closing --> should appear at the very end
    const commentClosingCount = (serialized.match(/-->/g) || []).length;
    expect(commentClosingCount).toBe(1);

    const { cleanMarkdown, items } = extractAnnotationsFromMarkdown(serialized);
    expect(cleanMarkdown).toBe(md);
    expect(items).toHaveLength(2);
    expect(items[0].note).toBe('补充压测并发数口径（链路 A --> B <!-- C -->）');
    expect(items[1].tag).toBe('核心特性');
  });

  it('omits comment block when annotations are empty', () => {
    const serialized = serializeAnnotationsToMarkdown('# Clean\n', []);
    expect(serialized).not.toContain('marklite-annotations');
  });

  it('restores and removes annotations accurately across bold / inline-code ProseMirror nodes', () => {
    const host = document.createElement('div');
    const ed = new Editor({
      element: host,
      extensions: [StarterKit, AnnotationMark, Markdown.configure({ html: true })],
      content: '系统支持 **毫秒级** 响应与 `0 污染` 批注落盘。'
    });

    const crossNodeItems: AnnotationItem[] = [
      {
        id: 'ann_cross_1',
        style: 'explain',
        quote: '支持 毫秒级 响应与 0 污染 批注',
        note: '跨加粗与行内代码节点测试',
        createdAt: '2026-12-15 12:00'
      }
    ];

    restoreAnnotationsInEditor(ed, crossNodeItems);
    const marksBefore = host.querySelectorAll('mark.ml-ann[data-ann-id="ann_cross_1"]');
    expect(marksBefore.length).toBeGreaterThanOrEqual(2);

    // Zero-pollution iron rule: getMarkdown() MUST NEVER serialize <mark class="ml-ann"> into Markdown body!
    const serializedBody = (ed.storage as unknown as { markdown: { getMarkdown: () => string } }).markdown.getMarkdown();
    expect(serializedBody).not.toContain('<mark');
    expect(serializedBody).toContain('**毫秒级**');

    removeAnnotationMarkById(ed, 'ann_cross_1');
    expect(host.querySelectorAll('mark.ml-ann').length).toBe(0);

    // Re-apply and test clearAnnotationsInSelection
    restoreAnnotationsInEditor(ed, crossNodeItems);
    ed.commands.setTextSelection({ from: 4, to: 10 });
    const cleared = clearAnnotationsInSelection(ed);
    expect(cleared).toEqual(['ann_cross_1']);
    expect(host.querySelectorAll('mark.ml-ann').length).toBe(0);

    ed.destroy();
  });

  it('builds structured revise prompt from annotations', () => {
    const prompt = buildRevisePrompt('README.md', sampleItems);
    expect(prompt).toContain('《README.md》');
    expect(prompt).toContain('[评论]');
    expect(prompt).toContain('#核心特性');
  });
});

describe('FileFormat & JSON Tooling (HTML rejected, TXT/JSON zero-pollution)', () => {
  it('detects markdown, json, code (js/ts/yaml), text, html and rejects binary formats', () => {
    expect(detectDocFormat('README.md')).toBe('markdown');
    expect(detectDocFormat('SKILL.MD')).toBe('markdown');
    expect(detectDocFormat('/workspace/notes.mdx')).toBe('markdown');
    expect(detectDocFormat('/workspace/package.json')).toBe('json');
    expect(detectDocFormat('/workspace/tsconfig.jsonc')).toBe('json');
    expect(detectDocFormat('/workspace/index.js')).toBe('code');
    expect(detectDocFormat('/workspace/app.ts')).toBe('code');
    expect(detectDocFormat('/workspace/config.yaml')).toBe('code');
    expect(detectCodeLanguage('/workspace/index.js')).toEqual({ lang: 'javascript', badge: 'JS' });
    expect(detectDocFormat('/workspace/server.txt')).toBe('text');
    expect(detectDocFormat('/workspace/app.log')).toBe('text');
    expect(detectDocFormat('/workspace/report.html')).toBe('html');
    expect(detectDocFormat('/workspace/index.htm')).toBe('html');
    expect(detectDocFormat('/workspace/archive.zip')).toBe('unsupported');

    expect(isEditableFileEntry('SKILL.md')).toBe(true);
    expect(isEditableFileEntry('data.json')).toBe(true);
    expect(isEditableFileEntry('helper.js')).toBe(true);
    expect(isEditableFileEntry('memo.txt')).toBe(true);
    expect(isEditableFileEntry('page.html')).toBe(true);
    expect(isEditableFileEntry('binary.dmg')).toBe(false);
  });

  it('treats a CHM help book as a file that opens in a viewer but is never edited', () => {
    expect(detectDocFormat('/docs/ICD.chm')).toBe('chm');
    expect(detectDocFormat('/docs/ICD.CHM')).toBe('chm');
    expect(isOpenableFileEntry('ICD.chm')).toBe(true);
    // Not editable: left out of text search, and never a target for creating or renaming files.
    expect(isEditableFileEntry('ICD.chm')).toBe(false);
    expect(editableExtensions()).not.toContain('chm');
    expect(isViewOnlyFormat('chm')).toBe(true);
    const editable: DocFormat[] = ['markdown', 'json', 'code', 'text', 'html', 'unsupported'];
    expect(editable.some(isViewOnlyFormat)).toBe(false);
    expect(formatBadgeMeta('chm', '/docs/ICD.chm').badge).toBe('CHM');
  });

  it('computes accurate selection word, total character (emoji-safe) and line counts', () => {
    expect(computeTextStats('你好 MarkLite 🚀\n第二行')).toEqual({
      nonSpaceChars: 14,
      totalChars: 17,
      lines: 2
    });
    expect(computeTextStats('')).toEqual({
      nonSpaceChars: 0,
      totalChars: 0,
      lines: 1
    });
  });

  it('enforces external sidecar annotations for JSON, Code, TXT and HTML', () => {
    expect(supportsInlineAnnotationComment('markdown')).toBe(true);
    expect(supportsInlineAnnotationComment('json')).toBe(false);
    expect(supportsInlineAnnotationComment('code')).toBe(false);
    expect(supportsInlineAnnotationComment('text')).toBe(false);
    expect(supportsInlineAnnotationComment('html')).toBe(false);
  });

  it('validates, formats and minifies JSON accurately', () => {
    const valid = validateJsonContent('{"service":"marklite","tabs":[1,2,3]}');
    expect(valid.valid).toBe(true);
    expect(valid.summary).toContain('2 个键');

    const invalid = validateJsonContent('{\n  "name": "ok",\n  "bad": \n}');
    expect(invalid.valid).toBe(false);
    expect(invalid.error).toContain('语法错误');

    const pretty = formatJsonContent('{"a":1,"b":[true,false]}', 2);
    expect(pretty.ok).toBe(true);
    if (pretty.ok) {
      expect(pretty.output).toBe('{\n  "a": 1,\n  "b": [\n    true,\n    false\n  ]\n}\n');
    }

    const minified = formatJsonContent('{\n  "a": 1\n}', 0);
    expect(minified.ok).toBe(true);
    if (minified.ok) {
      expect(minified.output).toBe('{"a":1}');
    }
  });
});

describe('Security Utilities (XSS & URL boundary)', () => {
  it('escapes HTML injection payloads completely', () => {
    const payload = `<img src=x onerror="alert('xss')"><script>fetch('http://evil')</script>`;
    const escaped = escapeHtml(payload);
    const box = document.createElement('div');
    box.innerHTML = escaped;
    expect(box.children.length).toBe(0);
    expect(box.textContent).toBe(payload);
  });

  it('blocks non-HTTP(S) external URLs and non-image local asset paths', () => {
    expect(isSafeExternalUrl('https://github.com/example')).toBe(true);
    expect(isSafeExternalUrl('http://127.0.0.1:11434')).toBe(true);
    expect(isSafeExternalUrl('javascript:alert(1)')).toBe(false);
    expect(isSafeExternalUrl('file:///etc/passwd')).toBe(false);
    expect(isSafeExternalUrl('custom-scheme://run')).toBe(false);

    expect(isSafeLocalImagePath('/workspace/docs/assets/diagram.png')).toBe(true);
    expect(isSafeLocalImagePath('/workspace/docs/assets/photo.webp')).toBe(true);
    expect(isSafeLocalImagePath('/etc/passwd')).toBe(false);
    expect(isSafeLocalImagePath('/workspace/.marklite/config.json')).toBe(false);
  });
});

describe('TabManager (Multi-Tab Notepad++ Lifecycle & Session Persistence)', () => {
  it('replaces clean welcome tab on first file open, deduplicates paths, and isolates tab edits', () => {
    const mgr = new TabManager('# Welcome\n');
    expect(mgr.getTabs()).toHaveLength(1);
    expect(mgr.getActiveTab().isWelcome).toBe(true);

    // First file open reuses clean welcome tab
    const first = mgr.openOrActivateFile({
      filePath: '/workspace/a.md',
      dirPath: '/workspace',
      title: 'a.md',
      rawContent: '---\ntitle: Doc A\n---\n\n# Content A\n',
      annotationStorage: 'inline_comment'
    });
    expect(first.existed).toBe(false);
    expect(mgr.getTabs()).toHaveLength(1);
    expect(mgr.getActiveTab().frontmatter).toBe('title: Doc A');

    // Second file opens as a second tab (JSON)
    const second = mgr.openOrActivateFile({
      filePath: '/workspace/config.json',
      dirPath: '/workspace',
      title: 'config.json',
      rawContent: '{"port": 8080}',
      annotationStorage: 'inline_comment',
      sidecarItems: [{ id: 's1', style: 'comment', quote: '8080', note: '默认端口', createdAt: 'now' }]
    });
    expect(second.existed).toBe(false);
    expect(mgr.getTabs()).toHaveLength(2);
    expect(mgr.getActiveTab().format).toBe('json');
    expect(mgr.getActiveTab().annotations).toHaveLength(1);

    // Re-opening /workspace/a.md activates existing tab instead of duplicating
    const again = mgr.openOrActivateFile({
      filePath: '/workspace/a.md',
      dirPath: '/workspace',
      title: 'a.md',
      rawContent: 'ignored',
      annotationStorage: 'inline_comment'
    });
    expect(again.existed).toBe(true);
    expect(mgr.getTabs()).toHaveLength(2);
    expect(mgr.getActiveTab().filePath).toBe('/workspace/a.md');

    // Editing tab A never mutates tab B
    mgr.updateTab(first.tab.id, { content: '# Updated A\n', isDirty: true });
    expect(mgr.getTabById(second.tab.id)?.content).toBe('{"port": 8080}');
    expect(mgr.getTabById(second.tab.id)?.isDirty).toBe(false);

    // Rejects unsupported binary files while allowing HTML in sandbox mode
    const htmlTab = mgr.openOrActivateFile({
      filePath: '/workspace/index.html',
      dirPath: '/workspace',
      title: 'index.html',
      rawContent: '<h1>hi</h1>',
      annotationStorage: 'inline_comment'
    });
    expect(htmlTab.tab.format).toBe('html');

    expect(() =>
      mgr.openOrActivateFile({
        filePath: '/workspace/archive.dmg',
        dirPath: '/workspace',
        title: 'archive.dmg',
        rawContent: '',
        annotationStorage: 'inline_comment'
      })
    ).toThrow();
  });

  it('persists and restores multi-tab sessions including unsaved untitled drafts', () => {
    const mgr = new TabManager('# Welcome');
    mgr.openOrActivateFile({
      filePath: '/workspace/readme.md',
      dirPath: '/workspace',
      title: 'readme.md',
      rawContent: '# Readme\n',
      annotationStorage: 'inline_comment'
    });
    const draft = mgr.createNewTab({ format: 'json', rawContent: '{"draft": true}' });
    mgr.updateTab(draft.id, { isDirty: true });

    const session = mgr.toPersistedSession('/workspace');
    expect(session.tabs).toHaveLength(2);
    expect(session.activeIndex).toBe(1);
    expect(session.tabs[1].draftContent).toBe('{"draft": true}');

    const restoredDraft = mgr.createDraftTabFromPersisted(session.tabs[1]);
    expect(restoredDraft.format).toBe('json');
    expect(restoredDraft.content).toBe('{"draft": true}');
    expect(restoredDraft.isDirty).toBe(true);
  });

  it('supports browser-style tab operations: insertAfterTabId, close left, close right, close others, close all', () => {
    const mgr = new TabManager('# Welcome');
    const tA = mgr.openOrActivateFile({
      filePath: '/workspace/a.md',
      dirPath: '/workspace',
      title: 'a.md',
      rawContent: '# A\n',
      annotationStorage: 'inline_comment'
    }).tab;
    const tB = mgr.openOrActivateFile({
      filePath: '/workspace/b.md',
      dirPath: '/workspace',
      title: 'b.md',
      rawContent: '# B\n',
      annotationStorage: 'inline_comment'
    }).tab;
    const tC = mgr.openOrActivateFile({
      filePath: '/workspace/c.md',
      dirPath: '/workspace',
      title: 'c.md',
      rawContent: '# C\n',
      annotationStorage: 'inline_comment'
    }).tab;

    // Insert new tab directly to the right of tA: [tA, tMid, tB, tC]
    const tMid = mgr.createNewTab({ title: 'mid.md', insertAfterTabId: tA.id });
    expect(mgr.getTabs().map(t => t.title)).toEqual(['a.md', 'mid.md', 'b.md', 'c.md']);
    expect(mgr.getActiveTab().id).toBe(tMid.id);

    // Check candidate scoping around tB (index 2)
    expect(mgr.getTabsToClose(tB.id, 'left').map(t => t.id)).toEqual([tA.id, tMid.id]);
    expect(mgr.getTabsToClose(tB.id, 'right').map(t => t.id)).toEqual([tC.id]);
    expect(mgr.getTabsToClose(tB.id, 'others').map(t => t.id)).toEqual([tA.id, tMid.id, tC.id]);

    // Close left of tMid while tA is active -> tA closes, preferred tMid becomes active: [tMid, tB, tC]
    mgr.activateTab(tA.id);
    const leftRes = mgr.closeTabs(
      mgr.getTabsToClose(tMid.id, 'left').map(t => t.id),
      tMid.id
    );
    expect(leftRes.wasLastTab).toBe(false);
    expect(mgr.getTabs().map(t => t.title)).toEqual(['mid.md', 'b.md', 'c.md']);
    expect(mgr.getActiveTab().id).toBe(tMid.id);

    // Close right of tB while tMid is active -> tC closes, tMid stays active: [tMid, tB]
    mgr.closeTabs(
      mgr.getTabsToClose(tB.id, 'right').map(t => t.id),
      tB.id
    );
    expect(mgr.getTabs().map(t => t.title)).toEqual(['mid.md', 'b.md']);
    expect(mgr.getActiveTab().id).toBe(tMid.id);

    // Close others on tB -> only tB remains and becomes active
    mgr.closeTabs(
      mgr.getTabsToClose(tB.id, 'others').map(t => t.id),
      tB.id
    );
    expect(mgr.getTabs().map(t => t.id)).toEqual([tB.id]);
    expect(mgr.getActiveTab().id).toBe(tB.id);

    // Close all -> creates a fresh untitled tab
    const allRes = mgr.closeTabs(mgr.getTabsToClose(tB.id, 'all').map(t => t.id));
    expect(allRes.wasLastTab).toBe(true);
    expect(mgr.getTabs()).toHaveLength(1);
    expect(mgr.getActiveTab().filePath).toBeNull();
  });
});

describe('AiMarkdownCompat', () => {
  it('protects non-standard XML tags while preserving standard HTML and code blocks', () => {
    const input = [
      '规则：<rule>必须执行</rule> 和 <example>示例</example>',
      '<details><summary>展开</summary>内容</details>',
      '行内代码 `<custom_tag>` 不应被转义',
      '```xml',
      '<rule>代码块内保持原样</rule>',
      '```'
    ].join('\n');

    const out = protectPseudoXmlTags(input);
    expect(out).toContain('&lt;rule&gt;必须执行&lt;/rule&gt;');
    expect(out).toContain('&lt;example&gt;示例&lt;/example&gt;');
    expect(out).toContain('<details><summary>展开</summary>内容</details>');
    expect(out).toContain('`<custom_tag>`');
    expect(out).toContain('```xml\n<rule>代码块内保持原样</rule>\n```');
  });

  it('formats short directory breadcrumbs cleanly', () => {
    expect(formatShortDirPath('/a/b/c/d')).toBe('…/c/d');
    expect(formatShortDirPath('/short')).toBe('/short');
  });
});

describe('VersionHistory & LocalImageExtension', () => {
  it('deduplicates identical snapshots, prunes old auto-snapshots, and preserves pinned milestones', () => {
    let list: VersionSnapshot[] = [];
    // Add 1st baseline
    const r1 = appendVersionSnapshot(list, {
      reason: 'baseline',
      content: '# V1\nHello',
      annotations: [],
      nowMs: 1000,
      maxAutoSnapshots: 3
    });
    expect(r1.added).toBe(true);
    list = r1.snapshots;

    // Duplicate content with auto reason -> skipped
    const rDup = appendVersionSnapshot(list, {
      reason: 'manual_save',
      content: '# V1\nHello',
      annotations: [],
      nowMs: 2000,
      maxAutoSnapshots: 3
    });
    expect(rDup.added).toBe(false);
    expect(rDup.snapshots).toHaveLength(1);

    // Pin V1 so it survives pruning
    list = toggleSnapshotPin(list, list[0].id);
    expect(list[0].pinned).toBe(true);

    // Push 4 more unpinned auto versions (exceeding maxAutoSnapshots = 3)
    for (let i = 2; i <= 5; i++) {
      list = appendVersionSnapshot(list, {
        reason: 'auto_interval',
        content: `# V${i}\nLine ${i}`,
        annotations: [],
        nowMs: i * 1000,
        maxAutoSnapshots: 3
      }).snapshots;
    }

    // 3 latest auto snapshots + 1 pinned baseline = 4 total, and V1 is still preserved!
    expect(list).toHaveLength(4);
    expect(list.some(s => s.content === '# V1\nHello' && s.pinned)).toBe(true);
  });

  it('computes accurate line-level LCS diff counts', () => {
    const diff = computeLineDiff('a\nb\nc\nd', 'a\nb_mod\nc\ne\nd');
    expect(diff.identical).toBe(false);
    expect(diff.removed).toBe(1); // 'b'
    expect(diff.added).toBe(2);   // 'b_mod' and 'e'
  });

  it('rewrites temporary draft image paths cleanly on first save without polluting pure Markdown', () => {
    const md = '# Draft\n\n![shot](./.draft-assets/img-101.png)\n\n![](.draft-assets/img-202.webp)\n';
    const res = extractAndRewriteDraftImages(md);
    expect(res.draftFilenames).toEqual(['img-101.png', 'img-202.webp']);
    expect(res.rewrittenMarkdown).toContain('![shot](./assets/img-101.png)');
    expect(res.rewrittenMarkdown).toContain('![](./assets/img-202.webp)');
    expect(res.rewrittenMarkdown).not.toContain('.draft-assets');
    expect(resolveImageDisplaySrc('https://example.com/a.png', '/workspace')).toBe('https://example.com/a.png');
  });
});

describe('CleanClipboard (⌘C Table & Rich Text Plain-Text Serialization)', () => {
  it('never leaks <table> HTML tags when copying body rows or single cells from a Markdown table', () => {
    const ed = new Editor({
      extensions: [
        StarterKit,
        Table,
        TableRow,
        TableHeader,
        TableCell,
        CleanClipboardExtension,
        Markdown.configure({ html: true, transformCopiedText: false })
      ],
      content: [
        '| 指标模块 | 优化前 | 优化后 |',
        '| --- | --- | --- |',
        '| 内存占用 | 320 MB | 54 MB |',
        '| 启动耗时 | 1100 ms | 160 ms |'
      ].join('\n')
    });

    // Find document positions of "内存占用" and "160 ms" (body rows ONLY, excluding <th> header row!)
    let bodyStart = -1;
    let bodyEnd = -1;
    let singleCellStart = -1;
    let singleCellEnd = -1;
    ed.state.doc.descendants((node, pos) => {
      if (node.isText && node.text === '内存占用') bodyStart = pos;
      if (node.isText && node.text === '160 ms') bodyEnd = pos + node.text.length;
      if (node.isText && node.text === '54 MB') {
        singleCellStart = pos;
        singleCellEnd = pos + node.text.length;
      }
    });

    // 1. Single cell copy -> pure cell text, zero <table>, zero tabs
    ed.commands.setTextSelection({ from: singleCellStart, to: singleCellEnd });
    const singleSlice = ed.state.selection.content();
    expect(serializeSliceToPlainText(singleSlice)).toBe('54 MB');

    // 2. Multi-row body selection (no <th> in slice!) -> clean TSV, NEVER `<table>` HTML!
    ed.commands.setTextSelection({ from: bodyStart, to: bodyEnd });
    const bodySlice = ed.state.selection.content();
    const plain = serializeSliceToPlainText(bodySlice);
    expect(plain).not.toContain('<table');
    expect(plain).not.toContain('<td');
    expect(plain).toBe('内存占用\t320 MB\t54 MB\n启动耗时\t1100 ms\t160 ms');

    // 3. Copy as Markdown on partial body rows -> clean GFM pipe table, NEVER `<table>` HTML!
    const cleanMd = serializeSliceToCleanMarkdown(bodySlice);
    expect(cleanMd).not.toContain('<table');
    expect(cleanMd).toContain('| 内存占用 | 320 MB | 54 MB |');
    expect(cleanMd).toContain('| 启动耗时 | 1100 ms | 160 ms |');

    ed.destroy();
  });
});
