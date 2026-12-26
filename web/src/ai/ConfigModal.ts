import type { AiPreset, AiProvider, AppConfig } from '../bridge';
import { GITHUB_REPO_URL } from '../update/UpdateChecker';
import { escapeHtml } from '../utils/security';
import { streamChat } from './AiService';

export type SettingsTabId = 'general' | 'providers' | 'presets' | 'shortcuts';

export interface SettingsModalCallbacks {
  onChange: (next: AppConfig) => void;
  onOpenHistory?: () => void;
  appVersion?: string;
  onCheckUpdates?: () => void;
  onOpenExternal?: (url: string) => void;
}

let selectedProviderId = '';
let selectedPresetId = '';
const revealedProviderKeyIds = new Set<string>();

const QUICK_PROVIDER_TEMPLATES: Array<{
  label: string;
  name: string;
  baseUrl: string;
  model: string;
  placeholderKey?: string;
}> = [
  {
    label: '+ DeepSeek',
    name: 'DeepSeek 官方',
    baseUrl: 'https://api.deepseek.com/v1',
    model: 'deepseek-chat'
  },
  {
    label: '+ OpenAI',
    name: 'OpenAI 官方',
    baseUrl: 'https://api.openai.com/v1',
    model: 'gpt-4o-mini'
  },
  {
    label: '+ 硅基流动',
    name: 'SiliconFlow',
    baseUrl: 'https://api.siliconflow.cn/v1',
    model: 'Qwen/Qwen2.5-72B-Instruct'
  },
  {
    label: '+ Ollama',
    name: '本地 Ollama',
    baseUrl: 'http://127.0.0.1:11434/v1',
    model: 'qwen2.5:7b',
    placeholderKey: 'ollama'
  }
];

function outputModeBadgeLabel(mode: AiPreset['outputMode']): string {
  if (mode === 'replace') return '替换选中';
  if (mode === 'preview') return '仅预览卡片';
  return '插入下方';
}

function outputModeDotColor(mode: AiPreset['outputMode']): string {
  if (mode === 'replace') return '#2680eb';
  if (mode === 'preview') return '#0891b2';
  return '#8e4ec6';
}

function stripLeadingEmoji(raw: string): string {
  return raw.replace(/^[\p{Emoji_Presentation}\p{Extended_Pictographic}\uFE0F\s]+/u, '').trim() || raw;
}

export function getSettingsStageMeta(tab: SettingsTabId): { title: string; subtitle: string } {
  switch (tab) {
    case 'general':
      return {
        title: '通用与外观',
        subtitle: '阅读主题、代码折行策略、零污染批注存储与本地目录'
      };
    case 'providers':
      return {
        title: '模型服务池',
        subtitle: '兼容所有 OpenAI /v1 接口，原生层直连免跨域 · 凭据本地 0600 权限隔离'
      };
    case 'presets':
      return {
        title: 'AI 指令模板',
        subtitle: '定制编辑器右键快捷 AI 动作、上下文范围与专属模型路由'
      };
    case 'shortcuts':
      return {
        title: '历史保护与快捷键',
        subtitle: '本地防丢多版本快照策略与 macOS 原生键盘操作速查'
      };
  }
}

export function renderSettingsModal(
  container: HTMLElement,
  config: AppConfig,
  activeTab: SettingsTabId,
  onChangeOrCallbacks: ((next: AppConfig) => void) | SettingsModalCallbacks
): void {
  const callbacks: SettingsModalCallbacks =
    typeof onChangeOrCallbacks === 'function'
      ? { onChange: onChangeOrCallbacks }
      : onChangeOrCallbacks;
  const { onChange, onOpenHistory } = callbacks;

  const titleEl = document.getElementById('settings-stage-title');
  const subEl = document.getElementById('settings-stage-sub');
  const meta = getSettingsStageMeta(activeTab);
  if (titleEl) titleEl.textContent = meta.title;
  if (subEl) subEl.textContent = meta.subtitle;

  if (activeTab === 'providers') {
    renderProvidersMasterDetail(container, config, callbacks);
    return;
  }

  if (activeTab === 'presets') {
    renderPresetsMasterDetail(container, config, callbacks);
    return;
  }

  if (activeTab === 'shortcuts') {
    renderShortcutsAndHistoryCards(container, onOpenHistory);
    return;
  }

  renderGeneralGroupedCards(container, config, onChange, callbacks);
}

// ── 1. General & Appearance (macOS Grouped White Cards) ──
function renderGeneralGroupedCards(
  container: HTMLElement,
  config: AppConfig,
  onChange: (next: AppConfig) => void,
  callbacks: SettingsModalCallbacks
): void {
  container.innerHTML = `
    <div class="ml-mac-form-scroll">
      <section class="ml-mac-group">
        <div class="ml-mac-group-title">外观与阅读主题</div>
        <div class="ml-mac-card ml-mac-theme-grid">
          <button type="button" class="ml-theme-tile ${config.theme === 'github' ? 'active' : ''}" data-pick-theme="github">
            <div class="ml-theme-preview light">
              <div class="ml-tp-bar"><span></span><span></span><span></span></div>
              <div class="ml-tp-body">
                <div class="ml-tp-line h"></div>
                <div class="ml-tp-line"></div>
                <div class="ml-tp-line short"></div>
              </div>
            </div>
            <div class="ml-theme-meta">
              <span class="ml-theme-name">GitHub 清透浅色</span>
              <span class="ml-theme-check">${config.theme === 'github' ? '✓ 已启用' : '点击切换'}</span>
            </div>
          </button>

          <button type="button" class="ml-theme-tile ${config.theme === 'night' ? 'active' : ''}" data-pick-theme="night">
            <div class="ml-theme-preview dark">
              <div class="ml-tp-bar"><span></span><span></span><span></span></div>
              <div class="ml-tp-body">
                <div class="ml-tp-line h"></div>
                <div class="ml-tp-line"></div>
                <div class="ml-tp-line short"></div>
              </div>
            </div>
            <div class="ml-theme-meta">
              <span class="ml-theme-name">Night 护眼深色</span>
              <span class="ml-theme-check">${config.theme === 'night' ? '✓ 已启用' : '点击切换'}</span>
            </div>
          </button>
        </div>
      </section>

      <section class="ml-mac-group">
        <div class="ml-mac-group-title">编辑器与批注策略</div>
        <div class="ml-mac-card">
          <div class="ml-mac-row">
            <div class="ml-mac-row-info">
              <div class="ml-mac-row-label">代码与纯文本自动换行</div>
              <div class="ml-mac-row-desc">在 JSON / TXT / 代码高亮与 Markdown 源码视图中自动折行，关闭后改为横向滚动</div>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked="${config.wordWrap ? 'true' : 'false'}"
              class="ml-mac-switch ${config.wordWrap ? 'on' : ''}"
              id="cfg-toggle-wrap"
              data-pick-wrap="${config.wordWrap ? 'false' : 'true'}"
            >
              <span class="ml-mac-switch-knob"></span>
            </button>
          </div>

          <div class="ml-mac-row">
            <div class="ml-mac-row-info">
              <div class="ml-mac-row-label">正文代码块显示行号</div>
              <div class="ml-mac-row-desc">所见即所得模式下的代码块左侧显示行号；JSON / TXT / 代码文件与 Markdown 源码模式始终显示</div>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked="${config.codeBlockLineNumbers !== false ? 'true' : 'false'}"
              class="ml-mac-switch ${config.codeBlockLineNumbers !== false ? 'on' : ''}"
              id="cfg-toggle-code-lines"
            >
              <span class="ml-mac-switch-knob"></span>
            </button>
          </div>

          <div class="ml-mac-row">
            <div class="ml-mac-row-info">
              <div class="ml-mac-row-label">显示文档时间</div>
              <div class="ml-mac-row-desc">标题栏显示当前文件的创建时间与修改时间（取自文件系统，不写入文件）；未保存的草稿不显示</div>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked="${config.showDocTimes !== false ? 'true' : 'false'}"
              class="ml-mac-switch ${config.showDocTimes !== false ? 'on' : ''}"
              id="cfg-toggle-doc-times"
            >
              <span class="ml-mac-switch-knob"></span>
            </button>
          </div>

          <div class="ml-mac-row">
            <div class="ml-mac-row-info">
              <div class="ml-mac-row-label">Markdown 划词批注落盘方式</div>
              <div class="ml-mac-row-desc">JSON / TXT / 代码文件始终强制走外部侧存，确保 100% 不污染原文件语法</div>
            </div>
            <div class="ml-mac-capsule-seg">
              <button
                type="button"
                class="ml-mac-cap-btn ${config.annotationStorage === 'inline_comment' ? 'active' : ''}"
                data-pick-ann="inline_comment"
              >尾部隐藏注释</button>
              <button
                type="button"
                class="ml-mac-cap-btn ${config.annotationStorage === 'sidecar' ? 'active' : ''}"
                data-pick-ann="sidecar"
              >外部侧存隔离</button>
            </div>
          </div>

          <div class="ml-mac-row">
            <div class="ml-mac-row-info">
              <div class="ml-mac-row-label">划词自动显示快捷工具条</div>
              <div class="ml-mac-row-desc">选中文字后自动浮现标红、高亮、评论、标签与 AI 解释按钮；关闭后仍可右键或用快捷键</div>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked="${config.selectionToolbar !== false ? 'true' : 'false'}"
              class="ml-mac-switch ${config.selectionToolbar !== false ? 'on' : ''}"
              id="cfg-toggle-selection-toolbar"
            >
              <span class="ml-mac-switch-knob"></span>
            </button>
          </div>
        </div>
      </section>

      <section class="ml-mac-group">
        <div class="ml-mac-group-title">软件更新</div>
        <div class="ml-mac-card">
          <div class="ml-mac-row">
            <div class="ml-mac-row-info">
              <div class="ml-mac-row-label">启动时自动检查更新</div>
              <div class="ml-mac-row-desc">启动后静默检查 GitHub Releases 新版本；关闭后仍可随时手动检查</div>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked="${config.autoCheckUpdates !== false ? 'true' : 'false'}"
              class="ml-mac-switch ${config.autoCheckUpdates !== false ? 'on' : ''}"
              id="cfg-toggle-auto-update"
            >
              <span class="ml-mac-switch-knob"></span>
            </button>
          </div>
          ${
            config.skippedVersion
              ? `<div class="ml-mac-row">
                  <div class="ml-mac-row-info">
                    <div class="ml-mac-row-label">已跳过版本 v${escapeHtml(config.skippedVersion.replace(/^[vV]/, ''))}</div>
                    <div class="ml-mac-row-desc">自动检查将忽略该版本，发布更高版本时仍会提醒</div>
                  </div>
                  <button type="button" class="ml-btn-secondary" id="cfg-clear-skipped-update">恢复提醒</button>
                </div>`
              : ''
          }
          <div class="ml-mac-row">
            <div class="ml-mac-row-info">
              <div class="ml-mac-row-label">当前版本 ${callbacks.appVersion ? `v${escapeHtml(callbacks.appVersion.replace(/^[vV]/, ''))}` : 'MarkLite'}</div>
              <div class="ml-mac-row-desc">自动从 GitHub Releases 检查并下载最新 macOS Universal 安装包</div>
            </div>
            <button type="button" class="ml-btn-secondary" id="cfg-check-updates-now">检查更新</button>
          </div>
          <div class="ml-mac-row">
            <div class="ml-mac-row-info">
              <div class="ml-mac-row-label">GitHub 开源仓库</div>
              <div class="ml-mac-row-desc"><code>${escapeHtml(GITHUB_REPO_URL)}</code></div>
            </div>
            <button type="button" class="ml-btn-secondary" id="cfg-open-repo">前往仓库 ↗</button>
          </div>
        </div>
      </section>

      <section class="ml-mac-group">
        <div class="ml-mac-group-title">本地存储与安全隔离</div>
        <div class="ml-mac-card">
          <div class="ml-mac-row">
            <div class="ml-mac-row-info">
              <div class="ml-mac-row-label">模型配置与凭据文件</div>
              <div class="ml-mac-row-desc">文件权限强制锁定为 <code>0600</code>（仅当前登录用户可读），不写入任何业务仓库</div>
            </div>
            <span class="ml-mac-path-pill">~/.marklite/config.json</span>
          </div>
          <div class="ml-mac-row">
            <div class="ml-mac-row-info">
              <div class="ml-mac-row-label">防丢多版本历史快照库</div>
              <div class="ml-mac-row-desc">首次编辑基线、⌘S 保存、AI 改稿前与回退前均自动落盘快照，星标版本永不清理</div>
            </div>
            <span class="ml-mac-path-pill">~/.marklite/history/</span>
          </div>
          <div class="ml-mac-row">
            <div class="ml-mac-row-info">
              <div class="ml-mac-row-label">粘贴与拖入图片资源目录</div>
              <div class="ml-mac-row-desc">已保存文档自动拷入同级 <code>./assets/</code> 并写入纯相对路径；未保存草稿首次保存时自动迁移</div>
            </div>
            <span class="ml-mac-path-pill">./assets/</span>
          </div>
        </div>
      </section>
    </div>
  `;

  container.querySelectorAll<HTMLButtonElement>('[data-pick-theme]').forEach((btn) => {
    btn.addEventListener('click', () => {
      config.theme = btn.dataset.pickTheme as 'github' | 'night';
      onChange({ ...config });
      renderSettingsModal(container, config, 'general', callbacks);
    });
  });

  container.querySelector<HTMLButtonElement>('#cfg-toggle-wrap')?.addEventListener('click', () => {
    config.wordWrap = !config.wordWrap;
    onChange({ ...config });
    renderSettingsModal(container, config, 'general', callbacks);
  });

  container.querySelector<HTMLButtonElement>('#cfg-toggle-code-lines')?.addEventListener('click', () => {
    config.codeBlockLineNumbers = config.codeBlockLineNumbers === false;
    onChange({ ...config });
    renderSettingsModal(container, config, 'general', callbacks);
  });

  container.querySelector<HTMLButtonElement>('#cfg-toggle-doc-times')?.addEventListener('click', () => {
    config.showDocTimes = config.showDocTimes === false;
    onChange({ ...config });
    renderSettingsModal(container, config, 'general', callbacks);
  });

  container.querySelector<HTMLButtonElement>('#cfg-toggle-selection-toolbar')?.addEventListener('click', () => {
    config.selectionToolbar = config.selectionToolbar === false;
    onChange({ ...config });
    renderSettingsModal(container, config, 'general', callbacks);
  });

  container.querySelector<HTMLButtonElement>('#cfg-toggle-auto-update')?.addEventListener('click', () => {
    config.autoCheckUpdates = config.autoCheckUpdates === false;
    onChange({ ...config });
    renderSettingsModal(container, config, 'general', callbacks);
  });

  container.querySelector<HTMLButtonElement>('#cfg-clear-skipped-update')?.addEventListener('click', () => {
    config.skippedVersion = '';
    onChange({ ...config });
    renderSettingsModal(container, config, 'general', callbacks);
  });

  container.querySelector<HTMLButtonElement>('#cfg-check-updates-now')?.addEventListener('click', () => {
    callbacks.onCheckUpdates?.();
  });

  container.querySelector<HTMLButtonElement>('#cfg-open-repo')?.addEventListener('click', () => {
    callbacks.onOpenExternal?.(GITHUB_REPO_URL);
  });

  container.querySelectorAll<HTMLButtonElement>('[data-pick-ann]').forEach((btn) => {
    btn.addEventListener('click', () => {
      config.annotationStorage = btn.dataset.pickAnn as 'inline_comment' | 'sidecar';
      onChange({ ...config });
      renderSettingsModal(container, config, 'general', callbacks);
    });
  });
}

// ── 2. Model Providers (macOS Master-Detail Split: Left List + Right White Card) ──
function renderProvidersMasterDetail(
  container: HTMLElement,
  config: AppConfig,
  callbacks: SettingsModalCallbacks
): void {
  const { onChange } = callbacks;
  if (!config.providers.length) {
    config.providers.push({
      id: 'prov_' + Date.now(),
      name: 'DeepSeek 官方',
      baseUrl: 'https://api.deepseek.com/v1',
      apiKey: '',
      model: 'deepseek-chat'
    });
  }

  if (!selectedProviderId || !config.providers.some((p) => p.id === selectedProviderId)) {
    selectedProviderId =
      config.providers.find((p) => p.id === config.activeModelId)?.id || config.providers[0].id;
  }

  const activeIdx = Math.max(
    0,
    config.providers.findIndex((p) => p.id === selectedProviderId)
  );
  const current: AiProvider = config.providers[activeIdx];
  const isDefault = config.activeModelId === current.id;
  const isRevealed = revealedProviderKeyIds.has(current.id);

  container.innerHTML = `
    <div class="ml-mac-split">
      <aside class="ml-mac-master">
        <div class="ml-mac-tpl-bar">
          ${QUICK_PROVIDER_TEMPLATES.map(
            (t, i) => `<button type="button" class="ml-mac-tpl-chip" data-tpl-idx="${i}">${escapeHtml(t.label)}</button>`
          ).join('')}
        </div>
        <div class="ml-mac-master-list">
          ${config.providers
            .map((p) => {
              const isSel = p.id === current.id;
              const isDef = p.id === config.activeModelId;
              const hasKey = Boolean(p.apiKey && p.apiKey.trim());
              const dotColor = isDef ? '#169460' : hasKey ? '#2680eb' : '#9ca3af';
              return `
                <button type="button" class="ml-mac-master-row ${isSel ? 'selected' : ''}" data-sel-prov="${escapeHtml(p.id)}">
                  <span class="ml-mac-dot" style="background:${dotColor}"></span>
                  <div class="ml-mac-master-txt">
                    <div class="ml-mac-master-title">${escapeHtml(p.name || '未命名模型')}</div>
                    <div class="ml-mac-master-sub">${escapeHtml(p.model || '未填 Model ID')}${hasKey ? ' · 🔒 已配凭据' : ' · 未填密钥'}</div>
                  </div>
                  ${isDef ? '<span class="ml-mac-def-tag">默认</span>' : ''}
                </button>
              `;
            })
            .join('')}
        </div>
        <div class="ml-mac-master-foot">
          <button type="button" class="ml-mac-add-btn" id="cfg-add-provider">+ 新增自定义模型服务</button>
        </div>
      </aside>

      <section class="ml-mac-detail">
        <div class="ml-mac-detail-hd">
          <div>
            <div class="ml-mac-detail-title">${escapeHtml(current.name || '未命名模型')}</div>
            <div class="ml-mac-detail-sub" id="cfg-conn-status">
              ${isDefault ? '● 当前全局默认模型（用于右键解释、总结与 Copilot）' : '○ 备用模型（可在 Copilot 或单条 AI 指令中单独指定）'}
            </div>
          </div>
          <div class="ml-mac-detail-actions">
            <button type="button" class="ml-mini-btn" id="cfg-test-conn">⚡ 测试连接</button>
            <button
              type="button"
              class="${isDefault ? 'ml-mini-btn active' : 'ml-btn-primary'}"
              data-set-default="${escapeHtml(current.id)}"
            >${isDefault ? '✓ 当前默认' : '设为默认'}</button>
          </div>
        </div>

        <div class="ml-mac-card ml-mac-form-card">
          <div class="ml-mac-field-row">
            <label class="ml-mac-field-label">服务名称</label>
            <input
              class="ml-field"
              data-p-field="name"
              data-idx="${activeIdx}"
              value="${escapeHtml(current.name)}"
              placeholder="例如：DeepSeek 生产 / 本地 Ollama"
            />
          </div>

          <div class="ml-mac-field-row">
            <label class="ml-mac-field-label">Model ID</label>
            <input
              class="ml-field ml-mono-input"
              data-p-field="model"
              data-idx="${activeIdx}"
              value="${escapeHtml(current.model)}"
              placeholder="例如：deepseek-chat / gpt-4o-mini / qwen2.5:7b"
            />
          </div>

          <div class="ml-mac-field-row">
            <label class="ml-mac-field-label">Base URL</label>
            <div class="ml-mac-field-col">
              <input
                class="ml-field ml-mono-input"
                data-p-field="baseUrl"
                data-idx="${activeIdx}"
                value="${escapeHtml(current.baseUrl)}"
                placeholder="https://api.deepseek.com/v1"
              />
              <span class="ml-mac-field-hint">自动拼接 <code>/chat/completions</code>，请求经 macOS 原生层直发无跨域限制</span>
            </div>
          </div>

          <div class="ml-mac-field-row">
            <label class="ml-mac-field-label">API Key</label>
            <div class="ml-mac-field-col">
              <div class="ml-mac-secret-wrap">
                <input
                  class="ml-field ml-mono-input"
                  type="${isRevealed ? 'text' : 'password'}"
                  data-p-field="apiKey"
                  data-idx="${activeIdx}"
                  value="${escapeHtml(current.apiKey)}"
                  placeholder="sk-...（本地免鉴权 Ollama 填 ollama 即可）"
                />
                <button type="button" class="ml-mini-btn" id="cfg-toggle-key-vis">
                  ${isRevealed ? '隐藏明文' : '👁 显示明文'}
                </button>
              </div>
              <div class="ml-mac-sec-badge">🛡️ 本地 0600 权限隔离保存 · 仅直连上方所填 Base URL</div>
            </div>
          </div>
        </div>

        <div class="ml-mac-detail-ft">
          <span class="ml-mac-ft-note">修改后自动即时保存生效</span>
          ${
            config.providers.length > 1
              ? `<button type="button" class="ml-mini-btn danger" data-del-prov="${activeIdx}">删除此模型</button>`
              : ''
          }
        </div>
      </section>
    </div>
  `;

  container.querySelectorAll<HTMLButtonElement>('[data-sel-prov]').forEach((btn) => {
    btn.addEventListener('click', () => {
      selectedProviderId = btn.dataset.selProv!;
      renderProvidersMasterDetail(container, config, callbacks);
    });
  });

  container.querySelectorAll<HTMLButtonElement>('[data-tpl-idx]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const tpl = QUICK_PROVIDER_TEMPLATES[Number(btn.dataset.tplIdx)];
      if (!tpl) return;
      const newProv: AiProvider = {
        id: `prov_${Date.now()}`,
        name: tpl.name,
        baseUrl: tpl.baseUrl,
        apiKey: tpl.placeholderKey || '',
        model: tpl.model
      };
      config.providers.push(newProv);
      selectedProviderId = newProv.id;
      onChange({ ...config });
      renderProvidersMasterDetail(container, config, callbacks);
    });
  });

  container.querySelector('#cfg-add-provider')?.addEventListener('click', () => {
    const newProv: AiProvider = {
      id: 'prov_' + Date.now(),
      name: '自定义模型',
      baseUrl: 'https://api.openai.com/v1',
      apiKey: '',
      model: 'gpt-4o-mini'
    };
    config.providers.push(newProv);
    selectedProviderId = newProv.id;
    onChange({ ...config });
    renderProvidersMasterDetail(container, config, callbacks);
  });

  container.querySelector('#cfg-toggle-key-vis')?.addEventListener('click', () => {
    if (revealedProviderKeyIds.has(current.id)) {
      revealedProviderKeyIds.delete(current.id);
    } else {
      revealedProviderKeyIds.add(current.id);
    }
    renderProvidersMasterDetail(container, config, callbacks);
  });

  container.querySelectorAll<HTMLInputElement>('[data-p-field]').forEach((inp) => {
    inp.addEventListener('input', () => {
      const idx = Number(inp.dataset.idx);
      const field = inp.dataset.pField as 'name' | 'model' | 'baseUrl' | 'apiKey';
      config.providers[idx][field] = inp.value.trim();
      onChange({ ...config });

      // Update left list live without stealing input focus!
      const activeRowTitle = container.querySelector('.ml-mac-master-row.selected .ml-mac-master-title');
      const activeRowSub = container.querySelector('.ml-mac-master-row.selected .ml-mac-master-sub');
      const detailTitle = container.querySelector('.ml-mac-detail-title');
      const p = config.providers[idx];
      const hasKey = Boolean(p.apiKey && p.apiKey.trim());
      if (activeRowTitle) activeRowTitle.textContent = p.name || '未命名模型';
      if (detailTitle) detailTitle.textContent = p.name || '未命名模型';
      if (activeRowSub) {
        activeRowSub.textContent = `${p.model || '未填 Model ID'}${hasKey ? ' · 🔒 已配凭据' : ' · 未填密钥'}`;
      }
    });
  });

  container.querySelectorAll<HTMLButtonElement>('[data-set-default]').forEach((btn) => {
    btn.addEventListener('click', () => {
      config.activeModelId = btn.dataset.setDefault!;
      onChange({ ...config });
      renderProvidersMasterDetail(container, config, callbacks);
    });
  });

  container.querySelectorAll<HTMLButtonElement>('[data-del-prov]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const delIdx = Number(btn.dataset.delProv);
      config.providers.splice(delIdx, 1);
      if (!config.providers.some((p) => p.id === config.activeModelId)) {
        config.activeModelId = config.providers[0]?.id || '';
      }
      selectedProviderId = config.providers[Math.min(delIdx, config.providers.length - 1)]?.id || '';
      onChange({ ...config });
      renderProvidersMasterDetail(container, config, callbacks);
    });
  });

  container.querySelector<HTMLButtonElement>('#cfg-test-conn')?.addEventListener('click', (e) => {
    const btn = e.currentTarget as HTMLButtonElement;
    const statusEl = container.querySelector<HTMLElement>('#cfg-conn-status');
    if (!current.apiKey.trim()) {
      if (statusEl) {
        statusEl.textContent = '⚠ 请先填写 API Key（本地 Ollama 可填 ollama）';
        statusEl.style.color = '#d97706';
      }
      return;
    }
    btn.disabled = true;
    btn.textContent = '检测中...';
    if (statusEl) {
      statusEl.textContent = '正在发起连通性握手...';
      statusEl.style.color = '';
    }
    const t0 = performance.now();
    let gotAny = false;
    streamChat(
      current,
      [{ role: 'user', content: 'ping' }],
      {
        onChunk: () => {
          gotAny = true;
        },
        onDone: () => {
          btn.disabled = false;
          btn.textContent = '⚡ 测试连接';
          const ms = Math.round(performance.now() - t0);
          if (statusEl) {
            statusEl.textContent = gotAny
              ? `✓ 连接正常 · 首包往返总耗时 ${ms} ms`
              : `✓ 请求完成 (${ms} ms)`;
            statusEl.style.color = '#169460';
          }
        },
        onError: (err) => {
          btn.disabled = false;
          btn.textContent = '⚡ 测试连接';
          if (statusEl) {
            statusEl.textContent = `✕ 连接失败：${err.slice(0, 90)}`;
            statusEl.style.color = '#e11d48';
          }
        }
      }
    );
  });
}

// ── 3. AI Presets (macOS Master-Detail Split: Left List + Right White Card) ──
function renderPresetsMasterDetail(
  container: HTMLElement,
  config: AppConfig,
  callbacks: SettingsModalCallbacks
): void {
  const { onChange } = callbacks;
  if (!config.presets.length) {
    config.presets.push({
      id: 'preset_' + Date.now(),
      name: '提炼关键结论',
      modelId: '',
      scope: 'selection',
      outputMode: 'insert_below',
      systemPrompt: '请基于选中的数据或段落，提炼 3 条核心结论与下一步建议。'
    });
  }

  if (!selectedPresetId || !config.presets.some((p) => p.id === selectedPresetId)) {
    selectedPresetId = config.presets[0].id;
  }

  const activeIdx = Math.max(
    0,
    config.presets.findIndex((p) => p.id === selectedPresetId)
  );
  const current: AiPreset = config.presets[activeIdx];

  container.innerHTML = `
    <div class="ml-mac-split">
      <aside class="ml-mac-master">
        <div class="ml-mac-master-hd-hint">右键菜单快捷 AI 动作（共 ${config.presets.length} 项）</div>
        <div class="ml-mac-master-list">
          ${config.presets
            .map((pr) => {
              const isSel = pr.id === current.id;
              return `
                <button type="button" class="ml-mac-master-row ${isSel ? 'selected' : ''}" data-sel-pr="${escapeHtml(pr.id)}">
                  <span class="ml-mac-dot" style="background:${outputModeDotColor(pr.outputMode)}"></span>
                  <div class="ml-mac-master-txt">
                    <div class="ml-mac-master-title">${escapeHtml(stripLeadingEmoji(pr.name) || '未命名指令')}</div>
                    <div class="ml-mac-master-sub">${outputModeBadgeLabel(pr.outputMode)} · ${pr.scope === 'document' ? '始终全文' : '选区优先'}</div>
                  </div>
                </button>
              `;
            })
            .join('')}
        </div>
        <div class="ml-mac-master-foot">
          <button type="button" class="ml-mac-add-btn" id="cfg-add-preset">+ 新增自定义 AI 指令</button>
        </div>
      </aside>

      <section class="ml-mac-detail">
        <div class="ml-mac-detail-hd">
          <div>
            <div class="ml-mac-detail-title">${escapeHtml(current.name || '未命名指令')}</div>
            <div class="ml-mac-detail-sub">在 Markdown / JSON / TXT 编辑器中右键「✦ AI 快捷指令」即可一键触发</div>
          </div>
        </div>

        <div class="ml-mac-card ml-mac-form-card">
          <div class="ml-mac-field-row">
            <label class="ml-mac-field-label">指令名称</label>
            <input
              class="ml-field"
              data-pr-field="name"
              data-idx="${activeIdx}"
              value="${escapeHtml(current.name)}"
              placeholder="例如：📊 总结选中数据"
            />
          </div>

          <div class="ml-mac-field-row">
            <label class="ml-mac-field-label">上下文范围</label>
            <div class="ml-mac-capsule-seg">
              <button
                type="button"
                class="ml-mac-cap-btn ${current.scope !== 'document' ? 'active' : ''}"
                data-pr-scope="selection"
              >选中文本优先（无选区读全文）</button>
              <button
                type="button"
                class="ml-mac-cap-btn ${current.scope === 'document' ? 'active' : ''}"
                data-pr-scope="document"
              >始终读取整篇文档</button>
            </div>
          </div>

          <div class="ml-mac-field-row">
            <label class="ml-mac-field-label">默认输出动作</label>
            <select class="ml-field" data-pr-field="outputMode" data-idx="${activeIdx}">
              <option value="insert_below" ${current.outputMode === 'insert_below' ? 'selected' : ''}>插入到选中段落/表格下方（推荐总结类）</option>
              <option value="replace" ${current.outputMode === 'replace' ? 'selected' : ''}>直接替换选中内容（推荐润色/改写类）</option>
              <option value="preview" ${current.outputMode === 'preview' ? 'selected' : ''}>仅在悬浮流式卡片中预览</option>
            </select>
          </div>

          <div class="ml-mac-field-row">
            <label class="ml-mac-field-label">调用模型</label>
            <select class="ml-field" data-pr-field="modelId" data-idx="${activeIdx}">
              <option value="" ${!current.modelId ? 'selected' : ''}>跟随当前全局默认模型</option>
              ${config.providers
                .map(
                  (p) =>
                    `<option value="${escapeHtml(p.id)}" ${current.modelId === p.id ? 'selected' : ''}>固定使用：${escapeHtml(p.name)} (${escapeHtml(p.model)})</option>`
                )
                .join('')}
            </select>
          </div>

          <div class="ml-mac-field-stack">
            <label class="ml-mac-field-label">System Prompt 系统提示词</label>
            <textarea
              class="ml-field ml-mac-prompt-area"
              rows="5"
              data-pr-field="systemPrompt"
              data-idx="${activeIdx}"
              placeholder="定义角色、输出格式约束（如输出 Markdown 对比表格、要点列表等）..."
            >${escapeHtml(current.systemPrompt)}</textarea>
          </div>
        </div>

        <div class="ml-mac-detail-ft">
          <span class="ml-mac-ft-note">支持输出标准 GFM 表格与标题块，写回文档前自动保存防丢快照</span>
          ${
            config.presets.length > 1
              ? `<button type="button" class="ml-mini-btn danger" data-del-pr="${activeIdx}">删除指令</button>`
              : ''
          }
        </div>
      </section>
    </div>
  `;

  container.querySelectorAll<HTMLButtonElement>('[data-sel-pr]').forEach((btn) => {
    btn.addEventListener('click', () => {
      selectedPresetId = btn.dataset.selPr!;
      renderPresetsMasterDetail(container, config, callbacks);
    });
  });

  container.querySelectorAll<HTMLButtonElement>('[data-pr-scope]').forEach((btn) => {
    btn.addEventListener('click', () => {
      config.presets[activeIdx].scope = btn.dataset.prScope as 'selection' | 'document';
      onChange({ ...config });
      renderPresetsMasterDetail(container, config, callbacks);
    });
  });

  container
    .querySelectorAll<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>('[data-pr-field]')
    .forEach((el) => {
      const evtName = el.tagName === 'SELECT' ? 'change' : 'input';
      el.addEventListener(evtName, () => {
        const idx = Number(el.dataset.idx);
        const field = el.dataset.prField as 'name' | 'outputMode' | 'modelId' | 'systemPrompt';
        (config.presets[idx] as unknown as Record<string, string>)[field] = el.value;
        onChange({ ...config });

        if (field === 'outputMode') {
          renderPresetsMasterDetail(container, config, callbacks);
          return;
        }
        if (field === 'name') {
          const rowTitle = container.querySelector('.ml-mac-master-row.selected .ml-mac-master-title');
          const detailTitle = container.querySelector('.ml-mac-detail-title');
          if (rowTitle) rowTitle.textContent = stripLeadingEmoji(el.value) || '未命名指令';
          if (detailTitle) detailTitle.textContent = el.value || '未命名指令';
        }
      });
    });

  container.querySelector('#cfg-add-preset')?.addEventListener('click', () => {
    const nextPr: AiPreset = {
      id: 'preset_' + Date.now(),
      name: '⚡ 提炼关键结论',
      modelId: '',
      scope: 'selection',
      outputMode: 'insert_below',
      systemPrompt: '请基于选中的数据或段落，提炼 3 条核心结论与下一步建议。'
    };
    config.presets.push(nextPr);
    selectedPresetId = nextPr.id;
    onChange({ ...config });
    renderPresetsMasterDetail(container, config, callbacks);
  });

  container.querySelectorAll<HTMLButtonElement>('[data-del-pr]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const delIdx = Number(btn.dataset.delPr);
      config.presets.splice(delIdx, 1);
      selectedPresetId = config.presets[Math.min(delIdx, config.presets.length - 1)]?.id || '';
      onChange({ ...config });
      renderPresetsMasterDetail(container, config, callbacks);
    });
  });
}

// ── 4. Version History Protection & macOS Native Shortcuts Reference ──
function renderShortcutsAndHistoryCards(
  container: HTMLElement,
  onOpenHistory?: () => void
): void {
  const shortcuts: Array<{ group: string; items: Array<{ label: string; keys: string[] }> }> = [
    {
      group: '多标签与文件管理',
      items: [
        { label: '新建标签页', keys: ['⌘', 'T'] },
        { label: '打开本地文件（支持多选）', keys: ['⌘', 'O'] },
        { label: '保存当前文档并记录快照', keys: ['⌘', 'S'] },
        { label: '关闭当前标签页', keys: ['⌘', 'W'] },
        { label: '顺序切换相邻标签页', keys: ['⌃', '⇥'] },
        { label: '后退 / 前进到之前访问的标签页', keys: ['⌘', '[ / ]'] },
        { label: '直达第 1 ~ 9 个标签页', keys: ['⌘', '1~9'] }
      ]
    },
    {
      group: '视图、防丢历史与检索',
      items: [
        { label: '版本历史对比与无损回退', keys: ['⌘', 'Y'] },
        { label: '切换所见即所得 / 源码模式', keys: ['⌘', '/'] },
        { label: '全文查找与替换', keys: ['⌘', 'F'] },
        { label: '专注阅读写作模式', keys: ['⌘', '⇧', 'F'] },
        { label: '折叠 / 展开左侧边栏', keys: ['⌘', '⇧', 'L'] },
        { label: '切换项目', keys: ['⌘', '⇧', 'O'] },
        { label: '项目全文搜索', keys: ['⌘', '⇧', 'K'] },
        { label: '在目录树中定位当前文件', keys: ['⌘', '⇧', 'J'] },
        { label: '唤起右侧 AI Copilot', keys: ['⌘', '⇧', 'A'] }
      ]
    },
    {
      group: '零挤压批注与剪贴板',
      items: [
        { label: '纯净文本 / 表格分列复制', keys: ['⌘', 'C'] },
        { label: '粘贴截图或访达图片文件', keys: ['⌘', 'V'] },
        { label: '选中文字标红 / 标蓝 / 高亮', keys: ['⌘', '⇧', 'R/B/H'] },
        { label: '添加行内评论 / 标签', keys: ['⌘', '⇧', 'M/T'] },
        { label: 'AI 一键解释选中术语', keys: ['⌘', '⇧', 'E'] },
        { label: '打开偏好设置窗口', keys: ['⌘', ','] }
      ]
    }
  ];

  container.innerHTML = `
    <div class="ml-mac-form-scroll">
      <section class="ml-mac-group">
        <div class="ml-mac-group-title">防丢多版本时间机器</div>
        <div class="ml-mac-card">
          <div class="ml-mac-row">
            <div class="ml-mac-row-info">
              <div class="ml-mac-row-label">五重自动快照兜底已开启</div>
              <div class="ml-mac-row-desc">覆盖「首次编辑前基线」「⌘S 手动保存」「AI 改写前自动备份」「3 分钟增量快照」与「回退前保护快照」</div>
            </div>
            <button type="button" class="ml-btn-secondary" id="cfg-open-history-now">🕘 查看当前文档历史 (⌘Y)</button>
          </div>
        </div>
      </section>

      ${shortcuts
        .map(
          (sec) => `
          <section class="ml-mac-group">
            <div class="ml-mac-group-title">${escapeHtml(sec.group)}</div>
            <div class="ml-mac-card ml-mac-kbd-grid">
              ${sec.items
                .map(
                  (it) => `
                  <div class="ml-mac-kbd-row">
                    <span class="ml-mac-kbd-label">${escapeHtml(it.label)}</span>
                    <span class="ml-mac-kbd-caps">
                      ${it.keys.map((k) => `<kbd>${escapeHtml(k)}</kbd>`).join('')}
                    </span>
                  </div>
                `
                )
                .join('')}
            </div>
          </section>
        `
        )
        .join('')}
    </div>
  `;

  container.querySelector('#cfg-open-history-now')?.addEventListener('click', () => {
    document.getElementById('btn-close-settings')?.click();
    onOpenHistory?.();
  });
}
