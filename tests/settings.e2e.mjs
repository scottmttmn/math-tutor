import assert from 'node:assert/strict';
import { chromium } from 'playwright';

// Settings → Tutor lists the models each provider offers now.
const origin = process.env.APP_TEST_URL || 'http://127.0.0.1:3100';
const browser = await chromium.launch({ headless: true, executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || undefined });
try {
  const page = await browser.newPage();
  await page.addInitScript(() => localStorage.setItem('mathTutor_modelConfig', JSON.stringify({ provider: 'chatgpt', model: 'gpt-5.6-sol', baseUrl: '' })));
  await page.route('**/api/chatgpt', (route) => route.fulfill({ json: {
    status: 'connected', sharing: true, email: 'learner@example.com',
    models: [{ slug: 'gpt-6.3-astra', displayName: 'GPT-6.3 Astra' }, { slug: 'gpt-6.2-sol', displayName: 'GPT-6.2 Sol' }],
  } }));
  const asked = [];
  let answer = { models: [{ id: 'claude-opus-5-6', name: 'Claude Opus 5.6' }, { id: 'claude-sonnet-5-6', name: 'Claude Sonnet 5.6' }] };
  await page.route('**/api/models', (route) => { asked.push(route.request().postDataJSON().baseUrl); return route.fulfill({ json: answer }); });
  await page.goto(origin);
  await page.getByRole('button', { name: 'Settings' }).click();
  const model = page.getByLabel('Model', { exact: true });
  const provider = page.getByLabel('Provider', { exact: true });

  await page.getByText('Your plan no longer lists gpt-5.6-sol.').waitFor();
  assert.equal(await model.inputValue(), 'gpt-6.2-sol');
  console.log('PASS a saved ChatGPT model the plan has dropped is named, with the current Sol in its place');

  await provider.selectOption({ label: 'Anthropic (Claude)' });
  await page.locator('select#tutor-model').waitFor();
  assert.equal(await model.inputValue(), 'claude-sonnet-5-6');
  await model.selectOption({ label: 'Type a name…' });
  await model.fill('claude-new');
  await page.getByRole('button', { name: 'Choose from the list' }).click();
  await page.getByRole('option', { name: 'claude-new (not listed by the provider)' }).waitFor({ state: 'attached' });
  await model.selectOption({ label: 'Claude Opus 5.6' });
  console.log('PASS the provider\'s own models are listed, and any other name can be typed');

  answer = { error: 'Connection error.' };
  await provider.selectOption({ label: 'Custom' });
  const before = asked.length;
  await page.getByPlaceholder('http://192.168.x.x:11434/v1').pressSequentially('http://mine/v1');
  assert.equal(asked.length, before);
  await model.focus();
  await page.getByText('Couldn\'t list the models. Connection error.').waitFor();
  assert.deepEqual(asked.slice(before), ['http://mine/v1']);
  await model.fill('my-model');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  assert.deepEqual(await page.evaluate(() => JSON.parse(localStorage.getItem('mathTutor_modelConfig'))), { provider: 'openai-compatible', model: 'my-model', baseUrl: 'http://mine/v1' });
  console.log('PASS a custom address is only asked once it is whole, and without a list the name is typed');
} finally {
  await browser.close();
}
