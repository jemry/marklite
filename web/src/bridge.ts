// Clean Promise-based Bridge between WKWebView (JS) and Native macOS Swift Shell

export interface FileEntry {
  name: string;
  path: string;
  isDir: boolean;
}

export interface AiProvider {
  id: string;
  name: string;
  baseUrl: string;
  apiKey: string;
  model: string;
}

export interface AiPreset {
  id: string;
  name: string;
  modelId: string;
  scope: 'selection' | 'document';
  outputMode: 'insert_below' | 'replace' | 'preview';
  systemPrompt: string;
}

export interface AppConfig {
  theme: 'github' | 'night';
  annotationStorage: 'inline_comment' | 'sidecar';
  activeModelId: string;
  providers: AiProvider[];
  presets: AiPreset[];
}

export const DEFAULT_CONFIG: AppConfig = {
  theme: 'github',
  annotationStorage: 'inline_comment',
  activeModelId: 'deepseek',
  providers: [
    {
      id: 'deepseek',
      name: 'DeepSeek-V3',
      baseUrl: 'https://api.deepseek.com/v1',
      apiKey: '',
      model: 'deepseek-chat'
    },
    {
      id: 'ollama',
      name: '本地 Ollama (Qwen2.5)',
      baseUrl: 'http://127.0.0.1:11434/v1',
      apiKey: 'ollama',
      model: 'qwen2.5:14b'
    },
    {
      id: 'openai',
      name: 'OpenAI 兼容接口',
      baseUrl: 'https://api.openai.com/v1',
      apiKey: '',
      model: 'gpt-4o-mini'
    }
  ],
  presets: [
    {
      id: 'data-summary',
      name: '📊 总结选中数据',
      modelId: '',
      scope: 'selection',
      outputMode: 'insert_below',
      systemPrompt: '你是资深数据分析师。请基于用户选中的 Markdown 文本或表格，提炼 3 条量化核心结论与 1 条风险提示，输出紧凑规范的 Markdown 列表。'
    },
    {
      id: 'to-table',
      name: '📋 整理为 Markdown 表格',
      modelId: '',
      scope: 'selection',
      outputMode: 'replace',
      systemPrompt: '请将用户提供的文本整理为结构清晰、字段对齐的标准 Markdown 表格，不要多余解释。'
    },
    {
      id: 'polish',
      name: '✨ 润色精简',
      modelId: '',
      scope: 'selection',
      outputMode: 'replace',
      systemPrompt: '保持原意与专业术语，精简冗余表述，使语句更干练清晰，直接输出改写后的 Markdown。'
    },
    {
      id: 'translate',
      name: '🌐 中英互译',
      modelId: '',
      scope: 'selection',
      outputMode: 'insert_below',
      systemPrompt: '若输入为中文则翻译为地道英文，若为英文则翻译为自然流畅的中文，保留 Markdown 格式。'
    }
  ]
};

declare global {
  interface Window {
    webkit?: {
      messageHandlers?: {
        marklite?: { postMessage: (msg: unknown) => void };
      };
    };
    __mlResolve?: (id: string, ok: boolean, data: unknown) => void;
    __mlEvent?: (event: string, payload: unknown) => void;
  }
}

type Pending = { resolve: (v: unknown) => void; reject: (e: Error) => void };
const pendingMap = new Map<string, Pending>();
const eventListeners = new Map<string, Set<(payload: unknown) => void>>();
let reqSeq = 1;

window.__mlResolve = (id: string, ok: boolean, data: unknown) => {
  const p = pendingMap.get(id);
  if (!p) return;
  pendingMap.delete(id);
  if (ok) p.resolve(data);
  else p.reject(new Error(typeof data === 'string' ? data : JSON.stringify(data)));
};

window.__mlEvent = (event: string, payload: unknown) => {
  const set = eventListeners.get(event);
  if (set) set.forEach(fn => fn(payload));
};

export function isNative(): boolean {
  return Boolean(window.webkit?.messageHandlers?.marklite);
}

export function onNativeEvent(event: string, fn: (payload: unknown) => void): () => void {
  if (!eventListeners.has(event)) eventListeners.set(event, new Set());
  eventListeners.get(event)!.add(fn);
  return () => eventListeners.get(event)?.delete(fn);
}

export function invokeNative<T = unknown>(action: string, payload: Record<string, unknown> = {}): Promise<T> {
  if (!isNative()) {
    return browserFallback<T>(action, payload);
  }
  const id = `req_${reqSeq++}_${Date.now()}`;
  return new Promise<T>((resolve, reject) => {
    pendingMap.set(id, { resolve: resolve as (v: unknown) => void, reject });
    window.webkit!.messageHandlers!.marklite!.postMessage({ id, action, payload });
  });
}

// Browser dev fallback so web/ can also be tested in Chrome via Vite
async function browserFallback<T>(action: string, payload: Record<string, unknown>): Promise<T> {
  if (action === 'loadConfig') {
    const raw = localStorage.getItem('marklite_config');
    return (raw ? { ...DEFAULT_CONFIG, ...JSON.parse(raw) } : DEFAULT_CONFIG) as T;
  }
  if (action === 'saveConfig') {
    localStorage.setItem('marklite_config', JSON.stringify(payload.config));
    return { ok: true } as T;
  }
  if (action === 'listDir') return [] as T;
  if (action === 'writeFile') return { ok: true } as T;
  if (action === 'startDrag') return { ok: true } as T;
  if (action === 'aiStream') {
    const streamId = String(payload.streamId || '');
    const provider = payload.provider as AiProvider;
    const messages = payload.messages as Array<{ role: string; content: string }>;
    if (!provider?.apiKey) {
      setTimeout(() => {
        window.__mlEvent?.('aiChunk', { streamId, delta: '（当前未填写 API Key，请在右上角「⚙ 设置 → 模型池」配置 DeepSeek / OpenAI / 本地 Ollama 后即可真实流式输出。）' });
        window.__mlEvent?.('aiDone', { streamId });
      }, 150);
      return { ok: true } as T;
    }
    try {
      const resp = await fetch(`${provider.baseUrl.replace(/\/$/, '')}/chat/completions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${provider.apiKey}` },
        body: JSON.stringify({ model: provider.model, messages, stream: true })
      });
      const reader = resp.body?.getReader();
      const dec = new TextDecoder();
      if (reader) {
        let buf = '';
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          buf += dec.decode(value, { stream: true });
          const lines = buf.split('\n');
          buf = lines.pop() || '';
          for (const line of lines) {
            const trimmed = line.trim();
            if (!trimmed.startsWith('data:')) continue;
            const dataStr = trimmed.slice(5).trim();
            if (dataStr === '[DONE]') continue;
            try {
              const j = JSON.parse(dataStr);
              const delta = j.choices?.[0]?.delta?.content;
              if (delta) window.__mlEvent?.('aiChunk', { streamId, delta });
            } catch { /* ignore partial */ }
          }
        }
      }
      window.__mlEvent?.('aiDone', { streamId });
    } catch (e) {
      window.__mlEvent?.('aiError', { streamId, error: String(e) });
    }
    return { ok: true } as T;
  }
  return { ok: true } as T;
}
