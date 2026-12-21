import type { ModelConfig } from '@/types';

const STORAGE_KEY = 'mathTutor_modelConfig';
export const DEFAULT_ANTHROPIC_MODEL = 'claude-sonnet-5-6';
export const DEFAULT_GEMINI_MODEL = 'gemini-4-hydrogen';
export const DEFAULT_OPENAI_MODEL = 'gpt-6.2-sol';
export const DEFAULT_GROQ_MODEL = 'qwen/qwen3.8-27b';
export const OPENAI_BASE_URL = 'https://api.openai.com/v1';
export const GROQ_BASE_URL = 'https://api.groq.com/openai/v1';
export const GEMINI_BASE_URL = 'https://generativelanguage.googleapis.com/v1beta/openai/';

export function isGeminiEndpoint(baseUrl: string): boolean {
  try {
    const url = new URL(baseUrl);
    return url.protocol === 'https:' && url.hostname === 'generativelanguage.googleapis.com'
      && url.pathname.replace(/\/$/, '') === '/v1beta/openai';
  } catch {
    return false;
  }
}

/** OpenAI itself, not another server with the same API. */
export function isOpenAIEndpoint(baseUrl: string): boolean {
  try {
    return !baseUrl || new URL(baseUrl).hostname === 'api.openai.com';
  } catch {
    return false;
  }
}

/**
 * Former presets their providers have shut down or are about to, and what takes their place in saved
 * settings. Models still served stay as saved, so one picked on purpose is never changed.
 */
function replacedModel({ provider, model, baseUrl }: ModelConfig): string | undefined {
  if (provider === 'anthropic') return model === 'claude-sonnet-4-5-20250929' ? DEFAULT_ANTHROPIC_MODEL : undefined;
  if (provider !== 'openai-compatible') return undefined;
  if (isGeminiEndpoint(baseUrl)) return model === 'gemini-3-flash' ? DEFAULT_GEMINI_MODEL : undefined;
  if (baseUrl === OPENAI_BASE_URL) return model === 'gpt-4o' ? DEFAULT_OPENAI_MODEL : undefined; // Shut down 2027-01-14.
  if (baseUrl === GROQ_BASE_URL) return model === 'llama-3.3-70b-versatile' ? DEFAULT_GROQ_MODEL : undefined; // Shut down 2026-08-16.
  return undefined;
}

const DEFAULT_CONFIG: ModelConfig = {
  provider: 'anthropic',
  model: DEFAULT_ANTHROPIC_MODEL,
  baseUrl: '',
};

export function getModelConfig(): ModelConfig {
  if (typeof window === 'undefined') return DEFAULT_CONFIG;
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_CONFIG;
    const config: ModelConfig = { ...DEFAULT_CONFIG, ...JSON.parse(raw) };
    config.model = replacedModel(config) ?? config.model;
    return config;
  } catch {
    return DEFAULT_CONFIG;
  }
}

export function saveModelConfig(config: ModelConfig): void {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(config));
  window.dispatchEvent(new Event('mathTutor:modelConfigChanged'));
}

export function subscribeModelConfig(onChange: () => void): () => void {
  window.addEventListener('storage', onChange);
  window.addEventListener('mathTutor:modelConfigChanged', onChange);
  return () => {
    window.removeEventListener('storage', onChange);
    window.removeEventListener('mathTutor:modelConfigChanged', onChange);
  };
}

export const getModelLabel = () => getModelConfig().model;
