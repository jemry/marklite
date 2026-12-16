import { describe, expect, it } from 'vitest';
import {
  GITHUB_RELEASES_URL,
  compareVersions,
  formatReleaseDate,
  formatReleaseNotesHtml,
  normalizeVersion,
  pickUpdateDownloadUrl,
  shouldPromptUpdate,
  type UpdateReleaseInfo
} from '../UpdateChecker';

function makeRelease(overrides: Partial<UpdateReleaseInfo> = {}): UpdateReleaseInfo {
  return {
    currentVersion: '0.3.1',
    latestVersion: '0.3.2',
    tagName: 'v0.3.2',
    hasUpdate: true,
    releaseName: 'MarkLite v0.3.2',
    releaseNotes: '## 更新内容\n- 修复已知问题',
    publishedAt: '2026-12-16T08:00:00Z',
    htmlUrl: 'https://github.com/wolfsheep/marklite/releases/tag/v0.3.2',
    dmgUrl: 'https://github.com/wolfsheep/marklite/releases/download/v0.3.2/MarkLite-v0.3.2-macOS-universal.dmg',
    zipUrl: 'https://github.com/wolfsheep/marklite/releases/download/v0.3.2/MarkLite-v0.3.2-macOS-universal.zip',
    ...overrides
  };
}

describe('UpdateChecker', () => {
  it('normalizeVersion 去掉前导 v/V 和空白', () => {
    expect(normalizeVersion('v0.3.2')).toBe('0.3.2');
    expect(normalizeVersion(' V1.0.0 ')).toBe('1.0.0');
    expect(normalizeVersion('')).toBe('');
    expect(normalizeVersion(undefined)).toBe('');
  });

  it('compareVersions 正确比较语义化版本与预发布版', () => {
    expect(compareVersions('0.3.2', '0.3.1')).toBeGreaterThan(0);
    expect(compareVersions('v0.10.0', 'v0.9.9')).toBeGreaterThan(0);
    expect(compareVersions('0.3.1', 'v0.3.1')).toBe(0);
    expect(compareVersions('0.3.0', '0.3.1')).toBeLessThan(0);
    expect(compareVersions('1.0.0', '1.0.0-beta.1')).toBeGreaterThan(0);
    expect(compareVersions('1.0.0-beta.2', '1.0.0-beta.1')).toBeGreaterThan(0);
  });

  it('shouldPromptUpdate 遵守「不再提示」与「跳过当前版本」偏好', () => {
    const rel = makeRelease();
    // 默认自动检查会提示
    expect(shouldPromptUpdate(rel, { autoCheckUpdates: true, skippedVersion: '' }, false)).toBe(true);
    // 选择「不再提示」后，自动检查不提示，但手动检查仍提示
    expect(shouldPromptUpdate(rel, { autoCheckUpdates: false, skippedVersion: '' }, false)).toBe(false);
    expect(shouldPromptUpdate(rel, { autoCheckUpdates: false, skippedVersion: '' }, true)).toBe(true);
    // 选择「跳过当前版本」后，同版本不提示，但发布更高版本会重新提示
    expect(shouldPromptUpdate(rel, { autoCheckUpdates: true, skippedVersion: '0.3.2' }, false)).toBe(false);
    expect(shouldPromptUpdate(rel, { autoCheckUpdates: true, skippedVersion: 'v0.3.2' }, false)).toBe(false);
    expect(shouldPromptUpdate(rel, { autoCheckUpdates: true, skippedVersion: '0.3.2' }, true)).toBe(true);

    const newer = makeRelease({ latestVersion: '0.3.3', tagName: 'v0.3.3' });
    expect(shouldPromptUpdate(newer, { autoCheckUpdates: true, skippedVersion: '0.3.2' }, false)).toBe(true);

    // 已是最新版本时不提示（无论自动还是手动）
    const same = makeRelease({ latestVersion: '0.3.1', tagName: 'v0.3.1', hasUpdate: false });
    expect(shouldPromptUpdate(same, { autoCheckUpdates: true }, false)).toBe(false);
    expect(shouldPromptUpdate(same, { autoCheckUpdates: true }, true)).toBe(false);
  });

  it('pickUpdateDownloadUrl 优先选择安全的 dmg / zip / htmlUrl 链接', () => {
    const rel = makeRelease();
    expect(pickUpdateDownloadUrl(rel)).toBe(rel.dmgUrl);

    expect(pickUpdateDownloadUrl(makeRelease({ dmgUrl: '' }))).toBe(rel.zipUrl);
    expect(pickUpdateDownloadUrl(makeRelease({ dmgUrl: '', zipUrl: '' }))).toBe(rel.htmlUrl);
    expect(
      pickUpdateDownloadUrl(makeRelease({ dmgUrl: 'javascript:alert(1)', zipUrl: '', htmlUrl: '' }))
    ).toBe(GITHUB_RELEASES_URL);
  });

  it('formatReleaseNotesHtml 安全转义恶意脚本并正确渲染列表与代码', () => {
    const html = formatReleaseNotesHtml(
      '## 新特性\n- **支持更新**：带 `xattr -cr`\n- <script>alert(1)</script>\n```bash\necho hi\n```'
    );
    expect(html).toContain('<h4>新特性</h4>');
    expect(html).toContain('<strong>支持更新</strong>');
    expect(html).toContain('<code>xattr -cr</code>');
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(html).not.toContain('<script>');
    expect(html).toContain('<pre class="ml-upd-code"><code>echo hi</code></pre>');
  });

  it('formatReleaseDate 格式化 ISO 日期并容错非法输入', () => {
    expect(formatReleaseDate('2026-12-16T08:00:00Z')).toMatch(/^2026-12-16$/);
    expect(formatReleaseDate('')).toBe('');
    expect(formatReleaseDate('not-a-date')).toBe('');
  });
});
