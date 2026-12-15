import type { AppConfig } from '../bridge';

export function renderSettingsModal(
  container: HTMLElement,
  config: AppConfig,
  activeTab: 'providers' | 'presets' | 'general',
  onChange: (next: AppConfig) => void
): void {
  if (activeTab === 'providers') {
    container.innerHTML = `
      <div style="font-size:12px;color:var(--ink-2)">支持所有 OpenAI 协议接口（DeepSeek / 智谱 / Qwen / 本地 Ollama / 企业网关），请求走原生层直连无跨域限制。</div>
      ${config.providers.map((p, idx) => `
        <div class="ml-cfg-box">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:8px">
            <b>${p.name}</b>
            <div style="display:flex;gap:6px">
              <button class="ml-mini-btn" data-set-default="${p.id}">${config.activeModelId === p.id ? '✓ 当前默认' : '设为默认'}</button>
              ${config.providers.length > 1 ? `<button class="ml-mini-btn danger" data-del-prov="${idx}">删除</button>` : ''}
            </div>
          </div>
          <div class="ml-cfg-grid">
            <input class="ml-field" data-p-field="name" data-idx="${idx}" value="${esc(p.name)}" placeholder="显示名称" />
            <input class="ml-field" data-p-field="model" data-idx="${idx}" value="${esc(p.model)}" placeholder="Model ID (如 deepseek-chat)" />
            <input class="ml-field" data-p-field="baseUrl" data-idx="${idx}" value="${esc(p.baseUrl)}" placeholder="Base URL (如 https://api.deepseek.com/v1)" />
            <input class="ml-field" type="password" data-p-field="apiKey" data-idx="${idx}" value="${esc(p.apiKey)}" placeholder="API Key（本地 Ollama 可填 ollama）" />
          </div>
        </div>
      `).join('')}
      <button class="ml-btn-secondary" id="cfg-add-provider">+ 新增模型配置</button>
    `;

    container.querySelectorAll<HTMLInputElement>('[data-p-field]').forEach(inp => {
      inp.addEventListener('change', () => {
        const idx = Number(inp.dataset.idx);
        const field = inp.dataset.pField as 'name' | 'model' | 'baseUrl' | 'apiKey';
        config.providers[idx][field] = inp.value.trim();
        onChange({ ...config });
      });
    });
    container.querySelectorAll<HTMLButtonElement>('[data-set-default]').forEach(btn => {
      btn.addEventListener('click', () => {
        config.activeModelId = btn.dataset.setDefault!;
        onChange({ ...config });
        renderSettingsModal(container, config, activeTab, onChange);
      });
    });
    container.querySelectorAll<HTMLButtonElement>('[data-del-prov]').forEach(btn => {
      btn.addEventListener('click', () => {
        config.providers.splice(Number(btn.dataset.delProv), 1);
        if (!config.providers.some(p => p.id === config.activeModelId)) {
          config.activeModelId = config.providers[0]?.id || '';
        }
        onChange({ ...config });
        renderSettingsModal(container, config, activeTab, onChange);
      });
    });
    container.querySelector('#cfg-add-provider')?.addEventListener('click', () => {
      config.providers.push({
        id: 'prov_' + Date.now(),
        name: '自定义模型',
        baseUrl: 'https://api.openai.com/v1',
        apiKey: '',
        model: 'gpt-4o-mini'
      });
      onChange({ ...config });
      renderSettingsModal(container, config, activeTab, onChange);
    });
    return;
  }

  if (activeTab === 'presets') {
    container.innerHTML = `
      <div style="font-size:12px;color:var(--ink-2)">自定义 AI 指令会直接出现在编辑器右键菜单与 <code>/ai</code> 快捷指令中，可按不同数据总结场景绑定专属提示词。</div>
      ${config.presets.map((pr, idx) => `
        <div class="ml-cfg-box">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:6px">
            <input class="ml-field" style="max-width:220px;font-weight:600" data-pr-field="name" data-idx="${idx}" value="${esc(pr.name)}" placeholder="指令名称" />
            <div style="display:flex;gap:6px;align-items:center">
              <select class="ml-select-xs" data-pr-field="outputMode" data-idx="${idx}">
                <option value="insert_below" ${pr.outputMode === 'insert_below' ? 'selected' : ''}>插入下方</option>
                <option value="replace" ${pr.outputMode === 'replace' ? 'selected' : ''}>替换选中</option>
                <option value="preview" ${pr.outputMode === 'preview' ? 'selected' : ''}>仅预览</option>
              </select>
              <button class="ml-mini-btn danger" data-del-pr="${idx}">删除</button>
            </div>
          </div>
          <textarea class="ml-field" rows="2" data-pr-field="systemPrompt" data-idx="${idx}" placeholder="System Prompt...">${esc(pr.systemPrompt)}</textarea>
        </div>
      `).join('')}
      <button class="ml-btn-secondary" id="cfg-add-preset">+ 新增自定义 AI 指令</button>
    `;

    container.querySelectorAll<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>('[data-pr-field]').forEach(el => {
      el.addEventListener('change', () => {
        const idx = Number(el.dataset.idx);
        const field = el.dataset.prField as 'name' | 'outputMode' | 'systemPrompt';
        (config.presets[idx] as unknown as Record<string, string>)[field] = el.value;
        onChange({ ...config });
      });
    });
    container.querySelectorAll<HTMLButtonElement>('[data-del-pr]').forEach(btn => {
      btn.addEventListener('click', () => {
        config.presets.splice(Number(btn.dataset.delPr), 1);
        onChange({ ...config });
        renderSettingsModal(container, config, activeTab, onChange);
      });
    });
    container.querySelector('#cfg-add-preset')?.addEventListener('click', () => {
      config.presets.push({
        id: 'preset_' + Date.now(),
        name: '⚡ 提炼关键结论',
        modelId: '',
        scope: 'selection',
        outputMode: 'insert_below',
        systemPrompt: '请基于选中的数据或段落，提炼 3 条核心结论与下一步建议。'
      });
      onChange({ ...config });
      renderSettingsModal(container, config, activeTab, onChange);
    });
    return;
  }

  // General & Annotation tab
  container.innerHTML = `
    <div class="ml-cfg-box">
      <div style="font-weight:600;margin-bottom:6px">外观主题（Typora 风格）</div>
      <div style="display:flex;gap:8px">
        <button class="${config.theme === 'github' ? 'ml-btn-primary' : 'ml-btn-secondary'}" data-pick-theme="github">☀️ GitHub 浅色</button>
        <button class="${config.theme === 'night' ? 'ml-btn-primary' : 'ml-btn-secondary'}" data-pick-theme="night">🌙 Night 深色</button>
      </div>
    </div>
    <div class="ml-cfg-box">
      <div style="font-weight:600;margin-bottom:6px">划词批注存储模式</div>
      <div style="font-size:12px;color:var(--ink-2);margin-bottom:8px">
        「单文件尾部隐藏注释」会在 <code>.md</code> 最底部写入 <code>&lt;!-- marklite-annotations --&gt;</code>，在 GitHub/Typora 中自动不可见且拷走单文件不丢批注；「外部侧存」则完全不改动原文件。
      </div>
      <div style="display:flex;gap:8px">
        <button class="${config.annotationStorage === 'inline_comment' ? 'ml-btn-primary' : 'ml-btn-secondary'}" data-pick-ann="inline_comment">单文件尾部注释（推荐）</button>
        <button class="${config.annotationStorage === 'sidecar' ? 'ml-btn-primary' : 'ml-btn-secondary'}" data-pick-ann="sidecar">外部侧存（原文件 0 改动）</button>
      </div>
    </div>
  `;

  container.querySelectorAll<HTMLButtonElement>('[data-pick-theme]').forEach(btn => {
    btn.addEventListener('click', () => {
      config.theme = btn.dataset.pickTheme as 'github' | 'night';
      onChange({ ...config });
      renderSettingsModal(container, config, activeTab, onChange);
    });
  });
  container.querySelectorAll<HTMLButtonElement>('[data-pick-ann]').forEach(btn => {
    btn.addEventListener('click', () => {
      config.annotationStorage = btn.dataset.pickAnn as 'inline_comment' | 'sidecar';
      onChange({ ...config });
      renderSettingsModal(container, config, activeTab, onChange);
    });
  });
}

function esc(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}
