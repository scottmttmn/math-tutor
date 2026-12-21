import { registerPlugin } from '@capacitor/core';
import { ChatGPTError, createChatGPT, setRemoteFetch } from '@/lib/siwc';
import type { CallbackListener, ChatGPTClient, CredentialStore } from '@/lib/siwc';
import { nativeFetch } from '@/lib/nativeFetch';
import type { ChatGPTSignInPlugin, DeviceKeysPlugin } from '@/types';

// Sign in with ChatGPT in the Android app: OpenAI's SDK (src/lib/siwc) running in the WebView,
// with the tablet's own pieces in place of the computer's. The browser comes back to a listener
// on 127.0.0.1 (ChatGPTSignInPlugin.java), and the connection is kept encrypted by DeviceKeys,
// like the API keys and out of every backup.
const SignIn = registerPlugin<ChatGPTSignInPlugin>('ChatGPTSignIn');
const DeviceKeys = registerPlugin<DeviceKeysPlugin>('DeviceKeys');

// The same port as on the Mac: the callback is registered with ChatGPT on first sign-in.
const REDIRECT_PORT = 8791;
const AUTH_ORIGIN = 'https://auth.openai.com';
const API_ORIGIN = 'https://api.openai.com';

// Whether the WebView reached api.openai.com; on the Go 10.3 it couldn't ("Could not reach ChatGPT"
// right after signing in), so from the first failure on those requests go natively too.
let apiFromWebView = true;

/**
 * Sign-in requests (discovery, keys, tokens, revocation) go through Android's own HTTP client,
 * since a web page can't count on auth.openai.com accepting it. Requests to api.openai.com try the
 * WebView first, which streams replies; if it can't reach it they go natively, and a reply then
 * arrives whole.
 */
const deviceFetch: typeof fetch = async (input, init = {}) => {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
  const origin = new URL(url).origin;
  if (origin === API_ORIGIN && apiFromWebView) {
    try {
      return await fetch(input, init);
    } catch (error) {
      if (init.signal?.aborted) throw error;
      apiFromWebView = false;
    }
  }
  if (origin !== AUTH_ORIGIN && origin !== API_ORIGIN) return fetch(input, init);
  return nativeFetch(url, init);
};

interface SavedConnection {
  hostId: string;
  state?: Awaited<ReturnType<CredentialStore['read']>>;
}

/** The connection as one encrypted value; the lock only has to cover this page. */
function deviceStore(): CredentialStore {
  let queue: Promise<unknown> = Promise.resolve();
  const load = async (): Promise<SavedConnection> => {
    const { value } = await DeviceKeys.get({ name: 'chatgpt' });
    if (!value) return { hostId: crypto.randomUUID() };
    try {
      return JSON.parse(value) as SavedConnection;
    } catch {
      throw new ChatGPTError('storage_invalid', 'The saved ChatGPT connection could not be read. Sign in again.');
    }
  };
  const save = (saved: SavedConnection) => DeviceKeys.set({ name: 'chatgpt', value: JSON.stringify(saved) });
  return {
    withLock(operation, signal) {
      const run = queue.then(() => {
        signal?.throwIfAborted();
        return operation();
      });
      queue = run.catch(() => undefined);
      return run;
    },
    async read() { return (await load()).state; },
    async write(state) { await save({ ...(await load()), state }); },
    async getHostId() {
      const saved = await load();
      if (!saved.state) await save(saved);
      return saved.hostId;
    },
  };
}

const listenForCallback: CallbackListener = async (port, state, signal) => {
  const { redirectUri } = await SignIn.listen({ port, state }).catch(() => {
    throw new ChatGPTError('callback_port_unavailable', 'The sign-in port is unavailable. Close the app and try again.');
  });
  const close = () => { void SignIn.close().catch(() => undefined); };
  const result = new Promise<URLSearchParams>((resolve, reject) => {
    const abort = () => {
      close();
      reject(new ChatGPTError('cancelled', 'Sign-in was cancelled.'));
    };
    if (signal.aborted) return abort();
    signal.addEventListener('abort', abort, { once: true });
    SignIn.waitForCallback().then(({ query }) => {
      signal.removeEventListener('abort', abort);
      resolve(new URLSearchParams(query));
    }, () => {
      signal.removeEventListener('abort', abort);
      reject(new ChatGPTError('callback_failed', 'The sign-in listener stopped. Please try again.'));
    });
  });
  return { redirectUri, close, result };
};

let client: ChatGPTClient | undefined;

/** The tablet's one Sign in with ChatGPT client. */
export function getDeviceChatGPT(): ChatGPTClient {
  if (!client) {
    setRemoteFetch(deviceFetch);
    client = createChatGPT({
      appName: 'Math Tutor',
      appId: 'math-tutor',
      redirectPort: REDIRECT_PORT,
      store: deviceStore(),
      listenForCallback,
      openBrowser: async (url) => {
        await SignIn.openBrowser({ url }).catch(() => {
          throw new ChatGPTError('browser_unavailable', 'The browser could not be opened. Check that a browser is installed and try again.');
        });
      },
    });
  }
  return client;
}
