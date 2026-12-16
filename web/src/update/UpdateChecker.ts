import { escapeHtml, isSafeExternalUrl } from '../utils/security';

export interface UpdateReleaseInfo {
  currentVersion: string;
  latestVersion: string;
  tagName: string;
  hasUpdate: boolean;
  releaseName: string;
  releaseNotes: string;
  publishedAt: string;
  htmlUrl: string;
  dmgUrl: string;
  zipUrl: string;
}

export interface UpdatePreferences {
  autoCheckUpdates?: boolean;
  skippedVersion?: string;
}

export const GITHUB_REPO_URL = 'https://github.com/wolfsheep/marklite';
export const GITHUB_RELEASES_URL = `${GITHUB_REPO_URL}/releases`;

export function normalizeVersion(raw: string | undefined | null): string {
  const trimmed = (raw ?? '').trim();
  return trimmed.replace(/^[vV]/, '');
}

/**
 * Compares two semantic version strings (e.g. "0.3.2" vs "0.3.1").
 * Returns > 0 if a > b, < 0 if a < b, 0 if equal.
 */
export function compareVersions(a: string, b: string): number {
  const [aCore, aPre = ''] = normalizeVersion(a).split('-', 2);
  const [bCore, bPre = ''] = normalizeVersion(b).split('-', 2);

  const aNums = aCore.split('.').map((part) => {
    const n = Number.parseInt(part, 10);
    return Number.isFinite(n) ? n : 0;
  });
  const bNums = bCore.split('.').map((part) => {
    const n = Number.parseInt(part, 10);
    return Number.isFinite(n) ? n : 0;
  });

  const maxLen = Math.max(aNums.length, bNums.length);
  for (let i = 0; i < maxLen; i++) {
    const av = aNums[i] ?? 0;
    const bv = bNums[i] ?? 0;
    if (av !== bv) return av - bv;
  }

  if (aPre === bPre) return 0;
  if (!aPre) return 1; // stable release > pre-release
  if (!bPre) return -1;
  return aPre.localeCompare(bPre, undefined, { numeric: true });
}

/**
 * Decides whether an update dialog should be shown to the user.
 * - Manual checks always prompt whenever a newer version exists.
 * - Automatic background checks respect "不再提示" (autoCheckUpdates === false)
 *   and "跳过当前版本" (skippedVersion === latestVersion).
 */
export function shouldPromptUpdate(
  release: UpdateReleaseInfo,
  prefs: UpdatePreferences,
  manual: boolean
): boolean {
  const isNewer = release.hasUpdate || compareVersions(release.latestVersion, release.currentVersion) > 0;
  if (!isNewer) return false;
  if (manual) return true;

  if (prefs.autoCheckUpdates === false) return false;

  const skipped = normalizeVersion(prefs.skippedVersion);
  const latest = normalizeVersion(release.latestVersion);
  if (skipped && latest && skipped === latest) return false;

  return true;
}

/**
 * Selects the best safe URL to open when the user clicks "立即更新".
 * Prefers direct .dmg download, falls back to .zip, then GitHub release page.
 */
export function pickUpdateDownloadUrl(release: UpdateReleaseInfo): string {
  for (const candidate of [release.dmgUrl, release.zipUrl, release.htmlUrl]) {
    if (candidate && isSafeExternalUrl(candidate)) {
      return candidate;
    }
  }
  return GITHUB_RELEASES_URL;
}

export function formatReleaseDate(iso: string | undefined | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

function formatInlineMarkdown(escapedLine: string): string {
  return escapedLine
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
}

/**
 * Safely renders a subset of GitHub Release Markdown into clean HTML.
 * Escapes all raw HTML first to prevent XSS from remote release notes.
 */
export function formatReleaseNotesHtml(markdown: string | undefined | null): string {
  const raw = (markdown ?? '').replace(/\r\n/g, '\n').trim();
  if (!raw) {
    return '<p class="ml-upd-empty">本次更新包含功能优化与稳定性修复，点击下方链接查看完整发布说明。</p>';
  }

  const lines = raw.split('\n');
  const chunks: string[] = [];
  let inList = false;
  let inCode = false;
  let codeLines: string[] = [];

  const closeList = () => {
    if (inList) {
      chunks.push('</ul>');
      inList = false;
    }
  };

  for (const line of lines) {
    const trimmed = line.trim();

    if (trimmed.startsWith('```')) {
      closeList();
      if (inCode) {
        chunks.push(`<pre class="ml-upd-code"><code>${escapeHtml(codeLines.join('\n'))}</code></pre>`);
        codeLines = [];
        inCode = false;
      } else {
        inCode = true;
      }
      continue;
    }

    if (inCode) {
      codeLines.push(line);
      continue;
    }

    if (!trimmed) {
      closeList();
      continue;
    }

    const headingMatch = trimmed.match(/^#{1,3}\s+(.+)$/);
    if (headingMatch) {
      closeList();
      chunks.push(`<h4>${formatInlineMarkdown(escapeHtml(headingMatch[1]))}</h4>`);
      continue;
    }

    const listMatch = trimmed.match(/^[-*]\s+(.+)$/);
    if (listMatch) {
      if (!inList) {
        chunks.push('<ul>');
        inList = true;
      }
      chunks.push(`<li>${formatInlineMarkdown(escapeHtml(listMatch[1]))}</li>`);
      continue;
    }

    closeList();
    chunks.push(`<p>${formatInlineMarkdown(escapeHtml(trimmed))}</p>`);
  }

  if (inCode && codeLines.length) {
    chunks.push(`<pre class="ml-upd-code"><code>${escapeHtml(codeLines.join('\n'))}</code></pre>`);
  }
  closeList();

  return chunks.join('');
}
