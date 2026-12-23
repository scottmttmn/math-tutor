import { chooseTutor } from './tutor-ui.mjs';
// The Android app's bundle (out/, from `npm run build:android`) served the way the app serves it:
// Capacitor answers every path without an extension with index.html (Home), other paths with the file.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { exportJWK, generateKeyPair, SignJWT } from 'jose';
import { chromium } from 'playwright';

const root = join(import.meta.dirname, '..', 'out');
const types = {
  '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.txt': 'text/plain',
  '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.wasm': 'application/wasm',
};
const server = createServer(async (req, res) => {
  const path = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
  const last = path.split('/').pop();
  const file = path === '/' || !last.includes('.') ? '/index.html' : normalize(path);
  try {
    const body = await readFile(join(root, file));
    res.writeHead(200, { 'Content-Type': types[extname(file)] ?? 'application/octet-stream' });
    res.end(body);
  } catch {
    res.writeHead(404);
    res.end();
  }
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const origin = `http://localhost:${server.address().port}`;

const browser = await chromium.launch({ headless: true, executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || undefined });
try {
  const page = await browser.newPage({ viewport: { width: 1024, height: 1366 } });
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));

  await page.goto(`${origin}/`);
  await page.getByRole('heading', { name: 'Library', exact: true }).waitFor();
  await page.getByRole('link', { name: /Tell the tutor what you know/ }).click();
  await page.getByRole('heading', { name: 'Tutor memory', exact: true }).waitFor();
  assert.equal(new URL(page.url()).pathname, '/memory');
  console.log('PASS Home opens and links work inside the bundle');

  // A full load of a page other than Home (a reload) shows that page, under its own address.
  await page.reload();
  await page.getByRole('heading', { name: 'Tutor memory', exact: true }).waitFor();
  assert.equal(new URL(page.url()).pathname, '/memory');
  await page.goto(`${origin}/board?new=note`);
  await page.getByTestId('ink-board').waitFor();
  assert.equal(new URL(page.url()).pathname, '/board');
  await page.reload();
  await page.getByTestId('ink-board').waitFor();
  assert.equal(new URL(page.url()).pathname, '/board');
  // The app has no address bar: the pen test is reached from the Board menu.
  await page.getByRole('button', { name: 'Board menu', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Pen test…', exact: true }).click();
  await page.getByTestId('pen-test-canvas').waitFor();
  assert.equal(new URL(page.url()).pathname, '/pen-test');
  // ← Board goes back to the board it came from.
  await page.getByRole('button', { name: '← Board', exact: true }).click();
  await page.getByTestId('ink-board').waitFor();
  assert.equal(new URL(page.url()).pathname, '/board');
  await page.goto(`${origin}/pen-test`);
  await page.getByTestId('pen-test-canvas').waitFor();
  assert.equal(new URL(page.url()).pathname, '/pen-test');
  // A book's page keeps its query through the redirect to book.html.
  await page.goto(`${origin}/book?doc=missing`);
  await page.getByText('This text isn’t in your library.', { exact: false }).waitFor();
  assert.equal(new URL(page.url()).pathname + new URL(page.url()).search, '/book?doc=missing');
  console.log('PASS reloading or opening a page directly shows that page');

  // Stand in for the native side: Capacitor sees an Android bridge and the app's plugins' headers.
  // Files go through Android's Save dialog (SaveFilePlugin), not a blob: download; API keys and
  // the ChatGPT connection are kept by DeviceKeysPlugin; Sign in with ChatGPT's callback comes to
  // ChatGPTSignInPlugin's listener, and its requests to auth.openai.com go through CapacitorHttp.
  const app = await browser.newPage({ viewport: { width: 1024, height: 1366 } });
  app.on('pageerror', (error) => errors.push(error.message));
  const issuer = 'https://auth.openai.com';
  const { privateKey, publicKey } = await generateKeyPair('RS256');
  const jwk = { ...(await exportJWK(publicKey)), kid: 'k1', alg: 'RS256', use: 'sig' };
  const auth = { requests: [], nonce: undefined };
  let openaiCalls = [];
  let catalogUnavailable = false;
  let openaiReply = () => ({ contentType: 'text/plain', body: '' });
  await app.exposeFunction('openedForSignIn', (url) => { auth.authorization = new URL(url); auth.nonce = auth.authorization.searchParams.get('nonce'); });
  await app.exposeFunction('authServer', async ({ url, method, headers, data }) => {
    auth.requests.push({ url, method, headers, data });
    const json = (body) => ({ status: 200, headers: { 'Content-Type': 'application/json' }, data: JSON.stringify(body) });
    if (url === `${issuer}/.well-known/openid-configuration`) {
      return json({ issuer, authorization_endpoint: `${issuer}/authorize`, token_endpoint: `${issuer}/oauth/token`, revocation_endpoint: `${issuer}/oauth/revoke`, jwks_uri: `${issuer}/jwks` });
    }
    if (url === `${issuer}/jwks`) return json({ keys: [jwk] });
    // api.openai.com goes natively too once the WebView couldn't reach it (chatgptDevice.ts).
    if (url.startsWith('https://api.openai.com/')) {
      openaiCalls.push({ url, headers, body: data ? JSON.parse(data) : undefined });
      if (catalogUnavailable) throw new Error('internet disconnected');
      const { contentType, body } = openaiReply(url);
      return { status: 200, headers: { 'Content-Type': contentType }, data: body };
    }
    if (url === `${issuer}/oauth/token`) {
      const idToken = await new SignJWT({ email: 'learner@example.com', nonce: auth.nonce }).setProtectedHeader({ alg: 'RS256', kid: 'k1' })
        .setIssuer(issuer).setAudience('client-123').setSubject('user-1').setIssuedAt().setExpirationTime('1h').sign(privateKey);
      return json({ access_token: 'chatgpt-access-1', refresh_token: 'chatgpt-refresh-1', token_type: 'Bearer', expires_in: 3600,
        scope: 'openid profile email offline_access resource.invoke chatgpt.tokens.use.direct', id_token: idToken });
    }
    return { status: 404, headers: {}, data: '' };
  });
  await app.addInitScript(() => {
    window.saves = [];
    window.saveAnswers = [];
    window.deviceKeys = {};
    // The student picked the ChatGPT plan but hasn't signed in on the tablet yet.
    if (!localStorage.getItem('mathTutor_modelConfig')) localStorage.setItem('mathTutor_modelConfig', JSON.stringify({ provider: 'chatgpt', model: 'gpt-6.1-sol', baseUrl: '' }));
    // The folder the student picks with Android's folder picker: folders hold folders and files
    // (base64). A file is only there once closed, as the provider shows it. Kept over reloads.
    const kept = JSON.parse(sessionStorage.getItem('fakeFolder') ?? 'null');
    window.folderTree = kept?.tree ?? { folders: {}, files: {} };
    window.folderAllowed = kept?.allowed ?? true;
    window.folderPicks = kept?.picks ?? [];
    addEventListener('pagehide', () => sessionStorage.setItem('fakeFolder', JSON.stringify({ tree: window.folderTree, allowed: window.folderAllowed, picks: window.folderPicks })));
    const writing = {};
    const at = (path, create) => {
      let folder = window.folderTree;
      for (const name of path) {
        if (!folder.folders[name]) { if (!create) return null; folder.folders[name] = { folders: {}, files: {} }; }
        folder = folder.folders[name];
      }
      return folder;
    };
    window.backupFolder = (method, options) => {
      if (method === 'pick') { window.folderPicks.push(options); window.folderAllowed = true; return { tree: 'content://tree/primary%3ADocuments', name: 'Documents' }; }
      if (method === 'check') return { granted: window.folderAllowed };
      if (method === 'release') return {};
      if (!window.folderAllowed && ['list', 'openWrite', 'read', 'remove'].includes(method)) throw Object.assign(new Error('Not allowed'), { code: 'NOT_ALLOWED' });
      if (method === 'list') {
        const folder = at(options.path, options.create);
        return { entries: folder ? [
          ...Object.keys(folder.folders).map((name) => ({ name, directory: true, size: 0 })),
          ...Object.entries(folder.files).map(([name, data]) => ({ name, directory: false, size: atob(data).length })),
        ] : [] };
      }
      if (method === 'openWrite') {
        const id = String(Object.keys(writing).length + 1);
        writing[id] = { folder: at(options.path, true), name: options.name, data: '' };
        return { id };
      }
      if (method === 'write') { writing[options.id].data += options.data; return {}; }
      if (method === 'close') { const file = writing[options.id]; file.folder.files[file.name] = file.data; return {}; }
      if (method === 'abort') return {};
      if (method === 'read') return { data: btoa(atob(at(options.path, false).files[options.name]).slice(options.offset, options.offset + options.length)) };
      if (method === 'remove') { const folder = at(options.path, false); if (folder) { delete folder.files[options.name]; delete folder.folders[options.name]; } return {}; }
      throw new Error(`BackupFolder.${method} is not stood in for`);
    };
    let callback;
    window.androidBridge = { postMessage() {} };
    window.Capacitor = {
      PluginHeaders: [
        { name: 'SaveFile', methods: ['open', 'write', 'close', 'abort'].map((name) => ({ name, rtype: 'promise' })) },
        { name: 'BackupFolder', methods: ['pick', 'check', 'release', 'list', 'openWrite', 'write', 'close', 'abort', 'read', 'remove'].map((name) => ({ name, rtype: 'promise' })) },
        { name: 'DeviceKeys', methods: ['get', 'set', 'remove'].map((name) => ({ name, rtype: 'promise' })) },
        { name: 'ChatGPTSignIn', methods: ['listen', 'waitForCallback', 'close', 'openBrowser'].map((name) => ({ name, rtype: 'promise' })) },
        { name: 'CapacitorHttp', methods: [{ name: 'request', rtype: 'promise' }] },
        { name: 'AppUpdate', methods: [{ name: 'install', rtype: 'promise' }] },
      ],
      nativePromise: async (plugin, method, options) => {
        if (plugin === 'CapacitorHttp') return window.authServer(options);
        if (plugin === 'AppUpdate') {
          window.updates = [...(window.updates ?? []), options.url];
          return { permission: window.updates.length > 1 };
        }
        if (plugin === 'ChatGPTSignIn') {
          if (method === 'listen') {
            callback = { state: options.state };
            callback.done = new Promise((resolve) => { callback.resolve = resolve; });
            return { redirectUri: `http://127.0.0.1:${options.port}/auth/callback` };
          }
          if (method === 'waitForCallback') return callback.done;
          if (method === 'openBrowser') {
            // The student signs in, and the browser comes back to the listener with the code.
            await window.openedForSignIn(options.url);
            callback.resolve({ query: new URLSearchParams({ code: 'code-1', state: callback.state, client_id: 'client-123' }).toString() });
          }
          return {};
        }
        if (plugin === 'DeviceKeys') {
          if (method === 'set') window.deviceKeys[options.name] = options.value;
          if (method === 'remove') delete window.deviceKeys[options.name];
          return method === 'get' && window.deviceKeys[options.name] ? { value: window.deviceKeys[options.name] } : {};
        }
        if (plugin === 'BackupFolder') return window.backupFolder(method, options);
        // SaveFile: the Save dialog, then the file in pieces.
        if (method === 'open') {
          window.saves.push({ plugin, ...options, data: '', pieces: 0 });
          return window.saveAnswers.shift() === false ? {} : { id: String(window.saves.length - 1) };
        }
        const save = window.saves[Number(options.id)];
        if (method === 'write') { save.data += options.data; save.pieces += 1; }
        if (method === 'close') save.closed = true;
        return {};
      },
    };
  });
  await app.goto(`${origin}/board`);
  await app.getByPlaceholder("Type the math problem you're working on...").fill('Find x when 2x + 3 = 7');
  await app.getByTestId('ink-board').waitFor();
  const board = await app.getByTestId('ink-board').boundingBox();
  await app.mouse.move(board.x + 120, board.y + 120);
  await app.mouse.down();
  await app.mouse.move(board.x + 300, board.y + 200, { steps: 8 });
  await app.mouse.up();
  await app.getByText('Saved', { exact: true }).waitFor();

  // The tutor: with no server, the app calls the provider itself with the key pasted into Settings.
  const providerCalls = [];
  const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': 'POST, OPTIONS' };
  const sseFrames = (events) => events.map(([event, data]) => `${event ? `event: ${event}\n` : ''}data: ${typeof data === 'string' ? data : JSON.stringify(data)}\n\n`).join('');
  await app.route('https://api.anthropic.com/**', async (route) => {
    const request = route.request();
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
    if (request.url().includes('/v1/models')) {
      return route.fulfill({ status: 200, headers: { ...cors, 'Content-Type': 'application/json' }, body: JSON.stringify({ has_more: false, first_id: null, last_id: null, data: [
        { type: 'model', id: 'claude-opus-5-6', display_name: 'Claude Opus 5.6', created_at: '2026-12-01T00:00:00Z' },
        { type: 'model', id: 'claude-sonnet-5-6', display_name: 'Claude Sonnet 5.6', created_at: '2026-12-01T00:00:00Z' },
      ] }) });
    }
    providerCalls.push({ url: request.url(), headers: request.headers(), body: request.postDataJSON() });
    await route.fulfill({ status: 200, headers: { ...cors, 'Content-Type': 'text/event-stream' }, body: sseFrames([
      ['message_start', { type: 'message_start', message: { id: 'msg_1', type: 'message', role: 'assistant', model: 'claude-sonnet-5-5', content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 10, output_tokens: 0 } } }],
      ['content_block_start', { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } }],
      ['content_block_delta', { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'What could you subtract ' } }],
      ['content_block_delta', { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'from both sides?' } }],
      ['content_block_stop', { type: 'content_block_stop', index: 0 }],
      ['message_delta', { type: 'message_delta', delta: { stop_reason: 'end_turn', stop_sequence: null }, usage: { output_tokens: 8 } }],
      ['message_stop', { type: 'message_stop' }],
    ]) });
  });
  await app.route('https://generativelanguage.googleapis.com/**', async (route) => {
    const request = route.request();
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
    if (request.url().endsWith('/models')) return route.fulfill({ status: 200, headers: { ...cors, 'Content-Type': 'application/json' }, body: JSON.stringify({ object: 'list', data: [{ id: 'models/gemini-4-hydrogen', object: 'model' }] }) });
    providerCalls.push({ url: request.url(), headers: request.headers(), body: request.postDataJSON() });
    await route.fulfill({ status: 200, headers: { ...cors, 'Content-Type': 'text/event-stream' }, body: sseFrames([
      ['', { id: 'c1', object: 'chat.completion.chunk', created: 1, model: 'gemini-3.8-flash', choices: [{ index: 0, delta: { role: 'assistant', content: 'Look at the constant term.' }, finish_reason: null }] }],
      ['', { id: 'c1', object: 'chat.completion.chunk', created: 1, model: 'gemini-3.8-flash', choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] }],
      ['', { choices: [], usage: { prompt_tokens: 200, completion_tokens: 30, completion_tokens_details: { reasoning_tokens: 10 } } }],
      ['', '[DONE]'],
    ]) });
  });
  const askTutor = async () => {
    await app.waitForTimeout(5100); // The five-second spacing between tutor requests.
    await chooseTutor(app);
  };
  // The catalog is out of reach at first, from the WebView and natively alike.
  openaiCalls = [];
  catalogUnavailable = true;
  openaiReply = (url) => url.endsWith('/v1/models')
    ? { contentType: 'application/json', body: JSON.stringify({ models: [{ slug: 'gpt-6.1-sol', display_name: 'Sol', visibility: 'list' }] }) }
    : { contentType: 'text/event-stream', body: sseFrames([
      ['', { type: 'response.output_text.delta', delta: 'What is 2x on its own?' }],
      ['', { type: 'response.completed', response: { usage: { input_tokens: 120, output_tokens: 9, input_tokens_details: { cached_tokens: 80 } } } }],
    ]) };
  await app.route('https://api.openai.com/**', async (route) => {
    const request = route.request();
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: { ...cors, 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS' } });
    openaiCalls.push({ url: request.url(), headers: request.headers(), body: request.postDataJSON() });
    if (catalogUnavailable) return route.abort('internetdisconnected');
    const { contentType, body } = openaiReply(request.url());
    await route.fulfill({ status: 200, headers: { ...cors, 'Content-Type': contentType }, body });
  });
  await askTutor();
  await app.getByText('Sign in with ChatGPT to continue.').waitFor();
  const openTutorSettings = async () => {
    await app.getByRole('button', { name: 'Settings' }).click();
    await app.getByRole('tab', { name: 'Tutor' }).click();
  };
  const settings = app.getByRole('dialog', { name: 'Settings' });
  await openTutorSettings();
  // A failed catalog must not offer the previous provider's model or save it as ChatGPT.
  await settings.getByLabel('Provider', { exact: true }).selectOption({ label: 'Anthropic (Claude)' });
  assert.equal(await settings.getByLabel('Model', { exact: true }).inputValue(), 'claude-sonnet-5-6');
  await settings.getByLabel('Provider', { exact: true }).selectOption({ label: 'ChatGPT plan (Sign in with ChatGPT)' });
  assert.equal(await settings.getByRole('button', { name: 'Save', exact: true }).isDisabled(), true);
  await settings.getByRole('button', { name: 'Sign in with ChatGPT' }).click();
  await settings.getByText('Signed in as learner@example.com.').waitFor();
  await settings.getByText('Could not reach ChatGPT. Check your connection and try again.').waitFor();
  assert.equal(await settings.getByLabel('Model', { exact: true }).inputValue(), '');
  assert.equal(await settings.getByLabel('Model', { exact: true }).isDisabled(), true);
  assert.equal(await settings.getByRole('button', { name: 'Save', exact: true }).isDisabled(), true);
  catalogUnavailable = false;
  await settings.getByRole('button', { name: 'Try again', exact: true }).click();
  await app.waitForFunction(() => document.querySelector('#tutor-model')?.value === 'gpt-6.1-sol');
  assert.equal(await settings.getByRole('button', { name: 'Save', exact: true }).isEnabled(), true);
  assert.equal(await settings.getByText('Could not reach ChatGPT. Check your connection and try again.').count(), 0);
  assert.equal(auth.requests.filter((request) => request.url.endsWith('/oauth/token')).length, 1, 'retrying the catalog keeps the existing sign-in');
  const authorization = auth.authorization.searchParams;
  assert.equal(authorization.get('redirect_uri'), 'http://127.0.0.1:8791/auth/callback');
  assert.equal(authorization.get('code_challenge_method'), 'S256');
  const exchange = new URLSearchParams(auth.requests.find((request) => request.url.endsWith('/oauth/token')).data);
  assert.equal(exchange.get('code'), 'code-1');
  assert.equal(exchange.get('client_id'), 'client-123');
  // The connection is kept by DeviceKeys (encrypted there), never in the page's own storage.
  assert.match(await app.evaluate(() => window.deviceKeys.chatgpt), /chatgpt-access-1/);
  assert.ok(!(await app.evaluate(() => JSON.stringify({ ...localStorage }))).includes('chatgpt-access-1'));
  await settings.getByRole('button', { name: 'Save', exact: true }).click();
  await askTutor();
  await app.getByText('What is 2x on its own?').waitFor();
  await app.getByText('120 input · 9 output', { exact: true }).waitFor();
  await app.getByText('Input includes 80 cached tokens', { exact: true }).waitFor();
  await app.getByRole('link', { name: 'Manage ChatGPT usage' }).waitFor();
  const reply = openaiCalls.find((call) => call.url.endsWith('/v1/responses'));
  assert.equal(reply.headers.authorization, 'Bearer chatgpt-access-1');
  assert.equal(reply.body.model, 'gpt-6.1-sol');
  assert.match(reply.body.instructions, /The answer is theirs to find/);
  assert.ok(reply.body.input[0].content.some((part) => part.type === 'input_image'));
  assert.equal(reply.body.prompt_cache_options, undefined);
  assert.doesNotMatch(JSON.stringify(reply.body.input), /prompt_cache_breakpoint/);
  await askTutor();
  await app.getByText('What is 2x on its own?').nth(1).waitFor();
  const repeated = openaiCalls.filter((call) => call.url.endsWith('/v1/responses'))[1];
  assert.deepEqual(repeated.body.input[0], reply.body.input[0], 'the same board remains a reusable prefix before the growing history');
  assert.ok(repeated.body.input.length > reply.body.input.length);
  console.log('PASS in the app, Sign in with ChatGPT comes back to the tablet and the tutor answers on the plan');

  await openTutorSettings();
  await settings.getByRole('combobox').first().selectOption({ label: 'Anthropic (Claude)' });
  await settings.getByRole('button', { name: 'Save', exact: true }).click();
  await askTutor();
  await app.getByText('Add your Anthropic API key in Settings → Tutor.').waitFor();
  assert.equal(providerCalls.length, 0);

  await openTutorSettings();
  await app.getByLabel('Anthropic API key').fill('sk-ant-test-key');
  // Leaving the key's field lists what the provider offers, before anything is saved.
  await app.getByLabel('Anthropic API key').blur();
  await settings.locator('select#tutor-model').waitFor();
  await settings.getByLabel('Model', { exact: true }).selectOption({ label: 'Claude Opus 5.6' });
  await app.getByRole('dialog', { name: 'Settings' }).getByRole('button', { name: 'Save', exact: true }).click();
  assert.equal(await app.evaluate(() => window.deviceKeys.anthropic), 'sk-ant-test-key');
  assert.ok(!(await app.evaluate(() => JSON.stringify({ ...localStorage }))).includes('sk-ant-test-key'));
  await askTutor();
  await app.getByText('What could you subtract from both sides?').waitFor();
  await app.getByText('10 input · 8 output', { exact: true }).waitFor();
  assert.equal(providerCalls.length, 1);
  assert.equal(providerCalls[0].headers['x-api-key'], 'sk-ant-test-key');
  assert.equal(providerCalls[0].body.model, 'claude-opus-5-6');
  assert.match(providerCalls[0].body.system, /The answer is theirs to find/);
  assert.equal(providerCalls[0].body.stream, true);
  assert.ok(providerCalls[0].body.messages.at(-1).content.some((part) => part.type === 'image'));

  // Another provider has its own key; the saved Anthropic one stays, shown as saved, never as text.
  await openTutorSettings();
  assert.equal(await app.getByLabel('Anthropic API key').inputValue(), '');
  assert.match(await app.getByLabel('Anthropic API key').getAttribute('placeholder'), /^Saved/);
  await app.getByRole('dialog', { name: 'Settings' }).getByRole('combobox').first().selectOption({ label: 'Google Gemini' });
  await app.getByLabel('Gemini API key').fill('gemini-test-key');
  await app.getByRole('dialog', { name: 'Settings' }).getByRole('button', { name: 'Save', exact: true }).click();
  await askTutor();
  await app.getByText('Look at the constant term.').waitFor();
  await app.getByText('200 input · 30 output (including 10 reasoning)', { exact: true }).waitFor();
  assert.equal(providerCalls[1].headers.authorization, 'Bearer gemini-test-key');
  assert.match(providerCalls[1].url, /\/v1beta\/openai\/chat\/completions$/);
  assert.deepEqual(await app.evaluate(() => Object.keys(window.deviceKeys).sort()), ['anthropic', 'chatgpt', 'gemini']);
  console.log('PASS in the app, the tutor calls the provider directly with the key saved on the device');
  await app.getByRole('button', { name: 'Board menu' }).click();
  await app.getByRole('menuitem', { name: 'Save as PNG' }).click();
  await app.waitForFunction(() => window.saves.length === 1);
  const png = await app.evaluate(() => window.saves[0]);
  assert.equal(png.plugin, 'SaveFile');
  assert.equal(png.name, 'Find x when 2x + 3 = 7.png');
  assert.equal(png.mimeType, 'image/png');
  assert.deepEqual([...Buffer.from(png.data, 'base64').subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10]);

  // A cancelled Save dialog is not a backup: the reminder stays until one is saved.
  await app.evaluate(() => window.saveAnswers.push(false));
  await app.getByRole('button', { name: 'Back up', exact: true }).click();
  await app.getByRole('button', { name: 'Download backup' }).click();
  await app.waitForFunction(() => window.saves.length === 2);
  assert.match((await app.evaluate(() => window.saves[1])).name, /^math-tutor-backup-\d{4}-\d{2}-\d{2}\.zip$/);
  assert.equal((await app.evaluate(() => window.saves[1])).pieces, 0);
  await app.waitForTimeout(300);
  assert.equal(await app.getByText(/Last downloaded/).count(), 0);
  await app.getByRole('button', { name: 'Download backup' }).click();
  await app.getByText(/Last downloaded just now/).waitFor();
  const zip = Buffer.from((await app.evaluate(() => window.saves[2])).data, 'base64');
  assert.equal(zip.subarray(0, 4).toString('latin1'), 'PK\x03\x04');
  assert.ok(zip.includes('backup.json') && zip.includes('"app":"math-tutor"'));
  assert.ok(await app.evaluate(() => window.saves[2].closed));
  await app.getByRole('button', { name: 'Done' }).click();
  assert.equal(await app.getByRole('button', { name: 'Back up', exact: true }).count(), 0);
  console.log('PASS in the app, Save as and the backup go through the Save dialog; a cancelled one keeps the reminder');

  // Folder backup in the app: the folder comes from Android's folder picker and is kept; the
  // backup is written into it as into a browser's folder.
  await app.getByRole('button', { name: 'Settings' }).click();
  await app.getByRole('tab', { name: 'Backup' }).click();
  await app.getByText(/Pick a folder on this tablet/).waitFor();
  await app.getByRole('button', { name: 'Choose folder…' }).click();
  await app.getByText('Documents/Math Tutor backup', { exact: true }).waitFor();
  await app.getByText(/Last backup just now/).waitFor();
  const written = await app.evaluate(() => {
    const backup = window.folderTree.folders['Math Tutor backup'];
    return { top: Object.keys(backup.files).sort(), boards: Object.keys(backup.folders.boards.files), days: Object.keys(backup.folders.history.folders), manifest: JSON.parse(atob(backup.files['backup.json'])) };
  });
  assert.equal(written.top.length, 2);
  assert.ok(written.top.includes('backup.json'));
  assert.equal(written.boards.length, 1);
  assert.equal(written.days.length, 1);
  assert.equal(written.manifest.boards.length, 1);
  assert.deepEqual(await app.evaluate(() => window.folderPicks), [{ keep: true }]);
  await app.getByRole('button', { name: 'Done' }).click();

  // Android took the folder back: the backup pauses until it is picked again.
  await app.evaluate(() => { window.folderAllowed = false; });
  await app.reload();
  await app.getByRole('button', { name: 'Settings' }).click();
  await app.getByRole('tab', { name: 'Backup' }).click();
  await app.getByText(/Paused: Android no longer lets the app write to that folder/).waitFor();
  await app.getByRole('button', { name: 'Pick folder and back up' }).click();
  await app.getByRole('button', { name: 'Back up now' }).waitFor();

  // Restore from folder reads the picked folder through Android (just this once) and offers its
  // days; the folder holding the backup works too, whatever else is in it.
  await app.evaluate(() => { window.folderTree.files['settings.json'] = btoa('{}'); });
  await app.getByRole('button', { name: 'Restore from folder…' }).click();
  await app.getByText('Restore this folder as it was').waitFor();
  assert.deepEqual((await app.evaluate(() => window.folderPicks)).at(-1), { keep: false });
  await app.getByRole('button', { name: 'Restore', exact: true }).click();
  await app.getByText('Nothing to restore: this device already has everything in the backup.').waitFor();
  await app.getByRole('button', { name: 'Done' }).click();
  console.log('PASS in the app, folder backup writes to a folder picked through Android, pauses when it is taken back, and restores from it');

  // A build from CI offers a newer published one: Update opens Settings, the first tap opens
  // Android's install permission, the next downloads and opens the installer.
  const build = Number(process.env.APP_BUILD);
  if (build) {
    await app.route('https://api.github.com/repos/scottmttmn/math-tutor/releases/tags/tablet', (route) => route.fulfill({
      status: 200, contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*' },
      body: JSON.stringify({ body: `Build: ${build + 1}\r\nFrom: main at 1a2b3c4` }),
    }));
    await app.goto(`${origin}/`);
    await app.getByRole('button', { name: 'Update', exact: true }).click();
    await app.getByText(`Build ${build}. Build ${build + 1} is ready.`).waitFor();
    await app.getByRole('dialog').getByRole('button', { name: 'Update', exact: true }).click();
    await app.getByText(/Allow from this source/).waitFor();
    await app.getByRole('dialog').getByRole('button', { name: 'Update', exact: true }).click();
    await app.getByText(/Tap Update in Android/).waitFor();
    assert.deepEqual(await app.evaluate(() => window.updates), Array(2).fill('https://github.com/scottmttmn/math-tutor/releases/download/tablet/math-tutor.apk'));
    console.log('PASS a newer published build is offered and installed through the app');
  } else {
    console.log('SKIP updates: this bundle has no build number (APP_BUILD)');
  }

  assert.deepEqual(errors, []);
  console.log('PASS no browser exceptions');
} finally {
  await browser.close();
  server.close();
}
