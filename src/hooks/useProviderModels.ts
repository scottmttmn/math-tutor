'use client';

import { useEffect, useState } from 'react';
import { requestModels } from '@/lib/modelCatalog';
import { isGeminiEndpoint, isOpenAIEndpoint } from '@/lib/modelConfig';
import type { ModelConfig, ProviderModelList } from '@/types';

/** The tablet's key for the provider: whether one is saved (null while unknown), and one pasted but not saved. */
interface DeviceKeyState { saved: boolean | null; pasted: string }

export interface ModelCatalog extends ProviderModelList { isLoading: boolean }

/** The models the chosen provider offers now (not the ChatGPT plan's, see useChatGPTConnection). `key` is null where the server holds the keys. */
export function useProviderModels({ provider, baseUrl }: ModelConfig, key: DeviceKeyState | null): ModelCatalog {
  const [result, setResult] = useState<{ request: string; list: ProviderModelList } | null>(null);
  const pasted = key?.pasted ?? '';
  const hosted = provider === 'anthropic' || isGeminiEndpoint(baseUrl) || isOpenAIEndpoint(baseUrl);
  // Without a key a hosted provider can only refuse; a server of one's own (Ollama) may need none.
  const enabled = provider === 'anthropic' || (provider === 'openai-compatible' && Boolean(baseUrl))
    ? !key || Boolean(pasted) || key.saved === true || (key.saved === false && !hosted)
    : false;
  const request = enabled ? JSON.stringify([provider, baseUrl, pasted]) : '';

  useEffect(() => {
    if (!request) return;
    const abort = new AbortController();
    requestModels({ provider, baseUrl, model: '' }, pasted, abort.signal)
      .catch((): ProviderModelList => ({ error: 'Check the connection and try again.' }))
      .then((list) => { if (!abort.signal.aborted) setResult({ request, list }); });
    return () => abort.abort();
  }, [request, provider, baseUrl, pasted]);

  const list = request && result?.request === request ? result.list : null;
  return { ...list, isLoading: Boolean(request) && !list };
}
