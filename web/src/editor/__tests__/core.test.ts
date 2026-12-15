import { describe, expect, it } from 'vitest';
import {
  buildRevisePrompt,
  extractAnnotationsFromMarkdown,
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

describe('Frontmatter', () => {
  it('extracts and losslessly serializes YAML frontmatter', () => {
    const raw = `---\nname: marklite\nversion: 1.0.0\nauthor: yxw\n---\n\n# Title\nBody text\n`;
    const { frontmatter, body } = extractFrontmatter(raw);
    expect(frontmatter).toBe('name: marklite\nversion: 1.0.0\nauthor: yxw');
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

describe('Annotations (zero-pollution trailing comment)', () => {
  const sampleItems: AnnotationItem[] = [
    {
      id: 'ann_1',
      style: 'comment',
      quote: '核心指标下降 80%',
      note: '补充压测并发数口径',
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

  it('serializes to trailing HTML comment and extracts cleanly', () => {
    const md = '# 标题\n\n核心指标下降 80%，支持自动保存。\n';
    const serialized = serializeAnnotationsToMarkdown(md, sampleItems);
    expect(serialized).toContain('<!-- marklite-annotations:');

    const { cleanMarkdown, items } = extractAnnotationsFromMarkdown(serialized);
    expect(cleanMarkdown).toBe(md);
    expect(items).toHaveLength(2);
    expect(items[0].note).toBe('补充压测并发数口径');
    expect(items[1].tag).toBe('核心特性');
  });

  it('omits comment block when annotations are empty', () => {
    const serialized = serializeAnnotationsToMarkdown('# Clean\n', []);
    expect(serialized).not.toContain('marklite-annotations');
  });

  it('builds structured revise prompt from annotations', () => {
    const prompt = buildRevisePrompt('README.md', sampleItems);
    expect(prompt).toContain('《README.md》');
    expect(prompt).toContain('[评论]');
    expect(prompt).toContain('补充压测并发数口径');
    expect(prompt).toContain('#核心特性');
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
