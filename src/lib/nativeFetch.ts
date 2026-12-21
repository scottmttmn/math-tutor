import { CapacitorHttp } from '@capacitor/core';

/** Android app: a fetch through Android's own HTTP client, for servers that refuse a web page. The reply arrives whole. */
export async function nativeFetch(url: string, init: RequestInit): Promise<Response> {
  const signal = init.signal ?? undefined;
  signal?.throwIfAborted();
  const headers: Record<string, string> = {};
  new Headers(init.headers).forEach((value, name) => { headers[name] = value; });
  const request = CapacitorHttp.request({
    url,
    method: init.method ?? 'GET',
    headers,
    ...(init.body !== undefined && init.body !== null ? { data: String(init.body) } : {}),
    responseType: 'text',
    disableRedirects: true,
    connectTimeout: 15_000,
    // A tutor reply can think for a while before its first word.
    readTimeout: 180_000,
  });
  const aborted = new Promise<never>((_, reject) => {
    signal?.addEventListener('abort', () => reject(signal.reason ?? new DOMException('Aborted', 'AbortError')), { once: true });
  });
  const response = await Promise.race([request, aborted]);
  const body = typeof response.data === 'string' ? response.data : JSON.stringify(response.data ?? null);
  // Bytes, not a string: a string body would add Content-Type text/plain where OpenAI sent none,
  // and the SDK only takes a reply stream that is text/event-stream or unlabelled.
  const bytes = response.status === 204 || response.status === 304 ? null : new TextEncoder().encode(body);
  return new Response(bytes, { status: response.status, headers: response.headers });
}
