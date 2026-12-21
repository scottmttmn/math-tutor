import type { ModelConfig, ProviderModelList } from '@/types';
import { isGeminiEndpoint } from '@/lib/modelConfig';
import { listProviderModels } from '@/lib/providerModels';
import { friendlyError, missingGeminiKey } from '@/lib/tutorProviders';

/** Body: the ModelConfig picked in Settings. Answers with the models its provider offers now. */
export async function POST(request: Request) {
  try {
    const config = (await request.json()) as ModelConfig;
    const gemini = config.provider !== 'anthropic' && isGeminiEndpoint(config.baseUrl);
    const apiKey = config.provider === 'anthropic' ? process.env.ANTHROPIC_API_KEY
      : gemini ? process.env.GOOGLE_API_KEY || process.env.GEMINI_API_KEY
        : process.env.OPENAI_API_KEY;
    if (gemini && !apiKey) throw new Error(missingGeminiKey('server'));
    return Response.json({ models: await listProviderModels(config, { apiKey, source: 'server' }) } satisfies ProviderModelList);
  } catch (error) {
    return Response.json({ error: friendlyError(error, 'server') } satisfies ProviderModelList);
  }
}
