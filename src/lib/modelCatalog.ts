import type { ModelConfig, ProviderModelList } from '@/types';
import { TUTOR_DIRECT } from '@/lib/tutorRequest';
import { deviceKeyName, getDeviceKey } from '@/lib/deviceKeys';

/**
 * The provider's current models: from the server's /api/models, or in the Android app asked from the
 * tablet with `pastedKey` (not saved yet) or the saved key.
 */
export async function requestModels(config: ModelConfig, pastedKey: string, signal: AbortSignal): Promise<ProviderModelList> {
  if (!TUTOR_DIRECT) {
    const response = await fetch('/api/models', {
      method: 'POST', signal,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(config),
    });
    return response.json() as Promise<ProviderModelList>;
  }
  const [{ listProviderModels }, { friendlyError }, { nativeFetch }] = await Promise.all([
    import('@/lib/providerModels'), import('@/lib/tutorProviders'), import('@/lib/nativeFetch'),
  ]);
  // A provider may answer chats from a web page but not its model list, so Android's own client is the fallback.
  const deviceFetch: typeof fetch = async (input, init = {}) => {
    try {
      return await fetch(input, init);
    } catch (error) {
      if (init.signal?.aborted) throw error;
      return nativeFetch(input instanceof Request ? input.url : String(input), init);
    }
  };
  try {
    const name = deviceKeyName(config);
    const apiKey = pastedKey || (name ? await getDeviceKey(name) : undefined);
    return { models: await listProviderModels(config, { apiKey, source: 'device', fetch: deviceFetch }) };
  } catch (error) {
    return { error: friendlyError(error, 'device') };
  }
}
