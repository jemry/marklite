const FM_REGEX = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/;

export function extractFrontmatter(raw: string): {
  frontmatter: string | null;
  body: string;
} {
  const m = raw.match(FM_REGEX);
  if (!m) return { frontmatter: null, body: raw };
  return {
    frontmatter: m[1],
    body: raw.slice(m[0].length)
  };
}

export function serializeFrontmatter(frontmatter: string | null, body: string): string {
  if (frontmatter === null || !frontmatter.trim()) return body;
  const cleanFm = frontmatter.replace(/^\r?\n+|\r?\n+$/g, '');
  const cleanBody = body.replace(/^\r?\n+/, '');
  return `---\n${cleanFm}\n---\n\n${cleanBody}`;
}

export interface YamlEntry {
  key: string;
  value: string;
}

export function parseSimpleYaml(yaml: string): YamlEntry[] {
  const entries: YamlEntry[] = [];
  const lines = yaml.split(/\r?\n/);
  for (const line of lines) {
    if (!line.trim() || line.trim().startsWith('#')) continue;
    const m = line.match(/^([A-Za-z0-9_\-\u4e00-\u9fa5]+)\s*:\s*(.*)$/);
    if (m) {
      entries.push({ key: m[1].trim(), value: m[2].trim().replace(/^["']|["']$/g, '') });
    } else if (entries.length > 0) {
      // Continuation line / list item
      const prev = entries[entries.length - 1];
      prev.value = prev.value ? `${prev.value}\n${line.trim()}` : line.trim();
    }
  }
  return entries;
}

export function renderFrontmatterCard(
  host: HTMLElement,
  frontmatter: string | null,
  onUpdate: (nextFm: string | null) => void
): void {
  if (frontmatter === null) {
    host.innerHTML = '';
    host.classList.add('hidden');
    return;
  }
  host.classList.remove('hidden');

  let collapsed = false;
  let editing = false;

  const draw = () => {
    const entries = parseSimpleYaml(frontmatter || '');
    host.innerHTML = `
      <div class="ml-fm-card ${collapsed ? 'collapsed' : ''}">
        <div class="ml-fm-hd">
          <button class="ml-fm-toggle" id="ml-fm-collapse" title="折叠/展开元信息">
            <span class="ml-fm-arrow">${collapsed ? '▸' : '▾'}</span>
            <span class="ml-fm-label">YAML Frontmatter</span>
            <span class="ml-fm-count">${entries.length} 项属性</span>
          </button>
          <div class="ml-fm-actions">
            <button class="ml-mini-btn" id="ml-fm-edit-btn">${editing ? '完成预览' : '编辑源码'}</button>
          </div>
        </div>
        ${collapsed ? '' : editing ? `
          <div class="ml-fm-edit-wrap">
            <textarea class="ml-fm-textarea" id="ml-fm-textarea" rows="${Math.max(4, (frontmatter || '').split('\n').length + 1)}" spellcheck="false"></textarea>
          </div>
        ` : `
          <div class="ml-fm-grid">
            ${entries.map(e => `
              <div class="ml-fm-row">
                <span class="ml-fm-key">${escHtml(e.key)}</span>
                <span class="ml-fm-val">${escHtml(e.value)}</span>
              </div>
            `).join('')}
          </div>
        `}
      </div>
    `;

    host.querySelector('#ml-fm-collapse')?.addEventListener('click', () => {
      collapsed = !collapsed;
      draw();
    });
    host.querySelector('#ml-fm-edit-btn')?.addEventListener('click', () => {
      if (collapsed) collapsed = false;
      editing = !editing;
      draw();
    });
    const ta = host.querySelector<HTMLTextAreaElement>('#ml-fm-textarea');
    if (ta) {
      ta.value = frontmatter || '';
      ta.addEventListener('input', () => {
        frontmatter = ta.value;
        onUpdate(frontmatter);
      });
    }
  };

  draw();
}

function escHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}
