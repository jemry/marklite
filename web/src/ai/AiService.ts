import { invokeNative, onNativeEvent } from '../bridge';
import type { AiProvider, AppConfig } from '../bridge';

export interface StreamHandlers {
  onChunk: (delta: string) => void;
  onDone: () => void;
  onError: (err: string) => void;
}

let streamSeq = 1;
const activeStreams = new Map<string, StreamHandlers>();

let initialized = false;
function ensureListeners() {
  if (initialized) return;
  initialized = true;
  onNativeEvent('aiChunk', (p) => {
    const { streamId, delta } = p as { streamId: string; delta: string };
    activeStreams.get(streamId)?.onChunk(delta);
  });
  onNativeEvent('aiDone', (p) => {
    const { streamId } = p as { streamId: string };
    const h = activeStreams.get(streamId);
    activeStreams.delete(streamId);
    h?.onDone();
  });
  onNativeEvent('aiError', (p) => {
    const { streamId, error } = p as { streamId: string; error: string };
    const h = activeStreams.get(streamId);
    activeStreams.delete(streamId);
    h?.onError(error);
  });
}

export function resolveProvider(config: AppConfig, preferredId?: string): AiProvider | undefined {
  const id = preferredId || config.activeModelId;
  return config.providers.find(p => p.id === id) || config.providers[0];
}

export function streamChat(
  provider: AiProvider,
  messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }>,
  handlers: StreamHandlers
): string {
  ensureListeners();
  const streamId = `st_${streamSeq++}_${Date.now()}`;
  activeStreams.set(streamId, handlers);
  invokeNative('aiStream', { streamId, provider, messages }).catch((e) => {
    const h = activeStreams.get(streamId);
    activeStreams.delete(streamId);
    h?.onError(String(e));
  });
  return streamId;
}

export function cancelStream(streamId: string): void {
  activeStreams.delete(streamId);
  invokeNative('aiCancel', { streamId }).catch(() => {});
}
