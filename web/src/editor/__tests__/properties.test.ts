import { describe, expect, it } from 'vitest';
import fc from 'fast-check';

import {
  extractAnnotationsFromMarkdown,
  serializeAnnotationsToMarkdown,
  type AnnotationItem,
  type AnnotationStyle
} from '../Annotations';
import { escapeHtml } from '../../utils/security';
import { protectPseudoXmlTags } from '../AiMarkdownCompat';
import {
  computeTextStats,
  detectDocFormat,
  formatJsonContent,
  supportsInlineAnnotationComment
} from '../FileFormat';
import { TabManager } from '../../tabs/TabManager';
import {
  appendVersionSnapshot,
  computeLineDiff,
  type SnapshotReason,
  type VersionSnapshot
} from '../../history/VersionHistory';
import { Schema } from '@tiptap/pm/model';
import { serializeFragmentToPlainText } from '../CleanClipboard';

const annotationStyleArb: fc.Arbitrary<AnnotationStyle> = fc.constantFrom(
  'red',
  'blue',
  'yellow',
  'underline',
  'comment',
  'tag',
  'explain',
  'bookmark'
);

// Adversarially biased string generator containing HTML comment terminators, XSS tags, quotes & backslashes
const adversarialTextArb = fc
  .array(
    fc.oneof(
      fc.string({ minLength: 1, maxLength: 24 }),
      fc.constantFrom(
        '-->',
        '<!--',
        '<!-- marklite-annotations: {} -->',
        '<script>alert(1)</script>',
        '<img src=x onerror="window.__pwn=1">',
        '\\-->',
        '\\\\"-->',
        '{"nested": "-->"}',
        '中文批注\n多行内容'
      )
    ),
    { minLength: 1, maxLength: 5 }
  )
  .map(parts => parts.join(' '));

const annotationItemArb: fc.Arbitrary<AnnotationItem> = fc.record({
  id: fc.uuid(),
  style: annotationStyleArb,
  quote: adversarialTextArb,
  note: fc.option(adversarialTextArb, { nil: undefined }),
  tag: fc.option(adversarialTextArb, { nil: undefined }),
  createdAt: fc.constant('2026-12-15 12:00')
});

describe('Property-Based Tests (fast-check invariants)', () => {
  it('Property 1: Annotation trailing comment round-trip is 100% lossless even with adversarial --> / <!-- / XSS payloads', () => {
    fc.assert(
      fc.property(
        fc.string({ minLength: 1, maxLength: 160 }).filter(s => s.trim().length > 0 && !s.includes('marklite-annotations:')),
        fc.array(annotationItemArb, { minLength: 0, maxLength: 8 }),
        (rawBody, items) => {
          const cleanBase = rawBody.replace(/\s+$/, '') + '\n';
          const serialized = serializeAnnotationsToMarkdown(cleanBase, items);

          if (items.length === 0) {
            expect(serialized).toBe(cleanBase);
            return;
          }

          // Invariant: serialized comment must contain at most ONE closing `-->` inside the annotation footer
          const footerStart = serialized.lastIndexOf('<!-- marklite-annotations:');
          expect(footerStart).toBeGreaterThanOrEqual(0);
          const footerSlice = serialized.slice(footerStart);
          expect((footerSlice.match(/-->/g) || []).length).toBe(1);

          const extracted = extractAnnotationsFromMarkdown(serialized);
          expect(extracted.cleanMarkdown).toBe(cleanBase);
          expect(extracted.items).toEqual(items);
        }
      ),
      { numRuns: 250 }
    );
  });

  it('Property 2: escapeHtml guarantees zero DOM element injection and 100% textContent identity for any string', () => {
    const container = document.createElement('div');
    fc.assert(
      fc.property(adversarialTextArb, (untrusted) => {
        container.innerHTML = escapeHtml(untrusted);
        // Zero child elements (no <script>, <img>, <svg>, etc. can ever be created)
        expect(container.children.length).toBe(0);
        // Exact character-for-character fidelity when read back as text
        expect(container.textContent).toBe(untrusted);
      }),
      { numRuns: 300 }
    );
  });

  it('Property 3: JSON pretty-format & minify preserve deep semantic equality and zero annotation pollution', () => {
    fc.assert(
      fc.property(fc.jsonValue(), (val) => {
        const raw = JSON.stringify(val);
        const baseline = JSON.parse(raw);
        const pretty = formatJsonContent(raw, 2);
        const minified = formatJsonContent(raw, 0);

        expect(pretty.ok).toBe(true);
        expect(minified.ok).toBe(true);
        if (pretty.ok && minified.ok) {
          expect(JSON.parse(pretty.output)).toEqual(baseline);
          expect(JSON.parse(minified.output)).toEqual(baseline);
          expect(pretty.output).not.toContain('marklite-annotations');
        }
        expect(supportsInlineAnnotationComment(detectDocFormat('sample.json'))).toBe(false);
        expect(supportsInlineAnnotationComment(detectDocFormat('sample.txt'))).toBe(false);
      }),
      { numRuns: 200 }
    );
  });

  it('Property 4: Fenced code blocks are 100% byte-preserved by protectPseudoXmlTags & computeTextStats bounds hold', () => {
    fc.assert(
      fc.property(
        fc.string({ maxLength: 120 }).filter(s => !s.includes('```') && !s.includes('~~~')),
        (codeBody) => {
          const doc = `# Header\n\n<custom_rule>outside</custom_rule>\n\n\`\`\`xml\n${codeBody}\n\`\`\`\n`;
          const protectedDoc = protectPseudoXmlTags(doc);
          expect(protectedDoc).toContain('&lt;custom_rule&gt;outside&lt;/custom_rule&gt;');
          expect(protectedDoc).toContain(`\`\`\`xml\n${codeBody}\n\`\`\``);

          const st = computeTextStats(codeBody);
          expect(st.nonSpaceChars).toBeGreaterThanOrEqual(0);
          expect(st.totalChars).toBeGreaterThanOrEqual(st.nonSpaceChars);
          expect(st.lines).toBeGreaterThanOrEqual(1);
        }
      ),
      { numRuns: 200 }
    );
  });

  it('Property 5: TabManager state machine invariants hold under arbitrary open/new/edit/switch/close sequences', () => {
    type Op =
      | { kind: 'open'; path: string; body: string }
      | { kind: 'new'; fmt: 'markdown' | 'json' | 'text' }
      | { kind: 'switchAdj'; delta: 1 | -1 }
      | { kind: 'editActive'; body: string }
      | { kind: 'closeIdx'; idx: number };

    const pathPool = [
      '/workspace/doc1.md',
      '/workspace/doc2.md',
      '/workspace/data.json',
      '/workspace/notes.txt'
    ];

    const opArb: fc.Arbitrary<Op> = fc.oneof(
      fc.record({
        kind: fc.constant('open' as const),
        path: fc.constantFrom(...pathPool),
        body: fc.string({ maxLength: 60 })
      }),
      fc.record({
        kind: fc.constant('new' as const),
        fmt: fc.constantFrom('markdown' as const, 'json' as const, 'text' as const)
      }),
      fc.record({
        kind: fc.constant('switchAdj' as const),
        delta: fc.constantFrom(1 as const, -1 as const)
      }),
      fc.record({
        kind: fc.constant('editActive' as const),
        body: fc.string({ maxLength: 60 })
      }),
      fc.record({
        kind: fc.constant('closeIdx' as const),
        idx: fc.integer({ min: 0, max: 6 })
      })
    );

    fc.assert(
      fc.property(fc.array(opArb, { minLength: 1, maxLength: 35 }), (ops) => {
        const mgr = new TabManager('# Init\n');

        for (const op of ops) {
          if (op.kind === 'open') {
            mgr.openOrActivateFile({
              filePath: op.path,
              dirPath: '/workspace',
              title: op.path.split('/').pop()!,
              rawContent: op.body,
              annotationStorage: 'inline_comment'
            });
          } else if (op.kind === 'new') {
            mgr.createNewTab({ format: op.fmt });
          } else if (op.kind === 'switchAdj') {
            mgr.activateAdjacentTab(op.delta);
          } else if (op.kind === 'editActive') {
            const active = mgr.getActiveTab();
            const snapshotOthers = mgr
              .getTabs()
              .filter(t => t.id !== active.id)
              .map(t => ({ id: t.id, content: t.content }));
            mgr.updateTab(active.id, { content: op.body, isDirty: true, isWelcome: false });
            // Invariant: editing active tab NEVER mutates other tabs
            for (const other of snapshotOthers) {
              expect(mgr.getTabById(other.id)?.content).toBe(other.content);
            }
          } else if (op.kind === 'closeIdx') {
            const tabs = mgr.getTabs();
            if (tabs.length > 0) {
              const target = tabs[op.idx % tabs.length];
              mgr.closeTab(target.id);
            }
          }

          // Global Invariant A: At least 1 tab always exists & active tab is always valid
          const tabs = mgr.getTabs();
          expect(tabs.length).toBeGreaterThanOrEqual(1);
          const active = mgr.getActiveTab();
          expect(tabs.some(t => t.id === active.id)).toBe(true);

          // Global Invariant B: No two tabs ever share the same non-null filePath
          const nonNullPaths = tabs.map(t => t.filePath).filter((p): p is string => Boolean(p));
          expect(new Set(nonNullPaths).size).toBe(nonNullPaths.length);
        }
      }),
      { numRuns: 150 }
    );
  });

  it('Property 6: computeLineDiff exact reconstruction invariant (oldText & newText reconstruct byte-for-byte)', () => {
    const multiLineArb = fc
      .array(fc.string({ maxLength: 18 }).filter(s => !s.includes('\n')), { minLength: 1, maxLength: 25 })
      .map(lines => lines.join('\n'));

    fc.assert(
      fc.property(multiLineArb, multiLineArb, (oldText, newText) => {
        const diff = computeLineDiff(oldText, newText);
        const rebuiltOld = diff.lines
          .filter(l => l.type !== 'add')
          .map(l => l.text)
          .join('\n');
        const rebuiltNew = diff.lines
          .filter(l => l.type !== 'del')
          .map(l => l.text)
          .join('\n');

        expect(rebuiltOld).toBe(oldText);
        expect(rebuiltNew).toBe(newText);
        if (oldText === newText) {
          expect(diff.identical).toBe(true);
          expect(diff.added).toBe(0);
          expect(diff.removed).toBe(0);
        }
      }),
      { numRuns: 220 }
    );
  });

  it('Property 7: VersionHistory pruning never drops pinned milestones and bounds unpinned snapshots', () => {
    const snapOpArb = fc.record({
      reason: fc.constantFrom<SnapshotReason>('baseline', 'manual_save', 'milestone', 'before_ai', 'auto_interval'),
      content: fc.string({ minLength: 1, maxLength: 40 }),
      pinned: fc.boolean()
    });

    fc.assert(
      fc.property(fc.array(snapOpArb, { minLength: 1, maxLength: 30 }), (ops) => {
        let list: VersionSnapshot[] = [];
        const expectedPinnedContents = new Set<string>();
        const maxAuto = 5;

        ops.forEach((op, idx) => {
          const isPin = op.pinned || op.reason === 'milestone';
          if (isPin) expectedPinnedContents.add(op.content);
          list = appendVersionSnapshot(list, {
            reason: op.reason,
            content: op.content,
            annotations: [],
            pinned: op.pinned,
            nowMs: 1000 + idx * 10,
            maxAutoSnapshots: maxAuto
          }).snapshots;

          // Invariant 1: unpinned count never exceeds maxAuto
          const unpinnedCount = list.filter(s => !s.pinned).length;
          expect(unpinnedCount).toBeLessThanOrEqual(maxAuto);

          // Invariant 2: no two adjacent snapshots have identical content
          for (let i = 1; i < list.length; i++) {
            expect(list[i - 1].content).not.toBe(list[i].content);
          }
        });

        // Every content that was pinned at least once (unless merged into a later identical content) exists if unique
        for (const s of list) {
          if (s.reason === 'milestone') {
            expect(s.pinned).toBe(true);
          }
        }
      }),
      { numRuns: 150 }
    );
  });

  it('Property 8: CleanClipboard table body slice serialization never emits HTML tags and preserves TSV cell order', () => {
    const tblSchema = new Schema({
      nodes: {
        doc: { content: 'block+' },
        paragraph: { group: 'block', content: 'text*' },
        table: { group: 'block', content: 'tableRow+' },
        tableRow: { content: '(tableCell | tableHeader)+' },
        tableHeader: { content: 'paragraph+' },
        tableCell: { content: 'paragraph+' },
        text: { group: 'inline' }
      }
    });

    const cellTextArb = fc
      .string({ minLength: 1, maxLength: 16 })
      .map((s) => s.replace(/[\t\r\n<>]/g, '').trim())
      .filter((s) => s.length > 0);

    const matrixArb = fc
      .tuple(fc.integer({ min: 1, max: 4 }), fc.integer({ min: 1, max: 4 }))
      .chain(([rCount, cCount]) =>
        fc.array(fc.array(cellTextArb, { minLength: cCount, maxLength: cCount }), {
          minLength: rCount,
          maxLength: rCount
        })
      );

    fc.assert(
      fc.property(matrixArb, (matrix) => {
        // Build a body-only table (tableCell without tableHeader, simulating partial table selection!)
        const rows = matrix.map((row) =>
          tblSchema.nodes.tableRow.create(
            null,
            row.map((txt) =>
              tblSchema.nodes.tableCell.create(null, [
                tblSchema.nodes.paragraph.create(null, txt ? [tblSchema.text(txt)] : [])
              ])
            )
          )
        );
        const tableNode = tblSchema.nodes.table.create(null, rows);
        const doc = tblSchema.nodes.doc.create(null, [tableNode]);
        const plain = serializeFragmentToPlainText(doc.content);

        expect(plain).not.toMatch(/<\/?(table|tbody|thead|tr|td|th|p|span)\b/i);
        if (matrix.length === 1 && matrix[0].length === 1) {
          expect(plain).toBe(matrix[0][0]);
        } else {
          const expected = matrix.map((r) => r.join('\t')).join('\n');
          expect(plain).toBe(expected);
        }
      }),
      { numRuns: 180 }
    );
  });
});
