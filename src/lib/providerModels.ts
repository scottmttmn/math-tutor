import Anthropic from '@anthropic-ai/sdk';
import OpenAI from 'openai';
import type { ApiKeySource, ModelConfig, ProviderModel } from '@/types';
import { isGeminiEndpoint, isOpenAIEndpoint } from '@/lib/modelConfig';

// The models a provider offers now, asked of the provider itself so Settings never goes out of date.
// The server route runs this with keys from .env.local, the Android app with the key on the tablet.

const OTHER_KINDS = /audio|realtime|image|transcribe|tts|speech|whisper|orpheus|embed|moderation|guard|live|search|robotics|computer-use|codex|instruct$/i;

/** Whether a listed model could be the tutor: OpenAI and Gemini also list speech, image and older text-only models. */
export function isTutorModel(id: string, baseUrl: string): boolean {
  if (isGeminiEndpoint(baseUrl)) return /^gemini-\d/.test(id) && !OTHER_KINDS.test(id);
  if (isOpenAIEndpoint(baseUrl)) {
    // Dated copies repeat a model, and -pro models don't take chat requests.
    return /^(gpt-(4o|4\.1|[5-9]|\d{2})|o\d)/.test(id) && !OTHER_KINDS.test(id) && !/-\d{4}-\d{2}-\d{2}$|-pro$/.test(id);
  }
  return !/whisper|orpheus|tts|embed|guard/i.test(id);
}

interface ListOptions {
  apiKey: string | undefined;
  source: ApiKeySource;
  fetch?: typeof fetch;
}

/** Newest first where the provider says when, else by name with the highest version first. */
export async function listProviderModels(config: ModelConfig, { apiKey, source, fetch: customFetch }: ListOptions): Promise<ProviderModel[]> {
  const options = {
    maxRetries: 1,
    timeout: 15_000,
    ...(customFetch ? { fetch: customFetch } : {}),
    ...(source === 'device' ? { dangerouslyAllowBrowser: true } : {}),
  };
  if (config.provider === 'anthropic') {
    const models: ProviderModel[] = [];
    for await (const model of new Anthropic({ apiKey, ...options }).models.list({ limit: 100 })) {
      models.push({ id: model.id, name: model.display_name });
    }
    return models;
  }
  const openai = new OpenAI({ apiKey: apiKey || 'ollama', baseURL: config.baseUrl || 'https://api.openai.com/v1', ...options });
  const listed: { id: string; created: number }[] = [];
  for await (const model of openai.models.list()) {
    const id = model.id.replace(/^models\//, ''); // Gemini's form.
    if (isTutorModel(id, config.baseUrl)) listed.push({ id, created: model.created || 0 });
  }
  return listed
    .sort((a, b) => b.created - a.created || b.id.localeCompare(a.id, 'en', { numeric: true }))
    .map(({ id }) => ({ id, name: id }));
}
