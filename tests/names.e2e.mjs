// One name for a board wherever it shows, printed page numbers everywhere, and a failed save that can be retried.
import { chooseTutor } from './tutor-ui.mjs';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { chromium } from 'playwright';
import { makePdf } from './makePdf.mjs';

const origin = process.env.APP_TEST_URL || 'http://127.0.0.1:3100';
const requests = [];
const errors = [];
const filler = Array.from({ length: 6 }, () => 'A quadratic equation is solved by factoring or by the formula.');
// Two pages numbered i and 45: the exercise is on the third page of the file, printed 46.
const pdf = makePdf([['Preface', ...filler], ['4.1 Factoring', ...filler], ['', '55. Solve x^2 - 7x + 12 = 0', '', ...filler]],
  { pageLabels: [{ from: 0, style: 'r' }, { from: 1, style: 'D', start: 45 }] });

const provider = createServer(async (req, res) => {
  let raw = '';
  for await (const part of req) raw += part;
  requests.push(JSON.parse(raw));
  res.writeHead(200, { 'Content-Type': 'text/event-stream' });
  res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: 'A hint.' } }] })}\n\n`);
  res.end('data: [DONE]\n\n');
});
await new Promise((resolve) => provider.listen(0, '127.0.0.1', resolve));
const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || undefined });
const page = await (await browser.newContext({ viewport: { width: 1280, height: 900 } })).newPage();
page.setDefaultTimeout(10_000);
page.on('pageerror', (error) => errors.push(error.message));

const button = (name) => page.getByRole('button', { name, exact: true });
const heading = (name) => page.getByRole('heading', { name, exact: true });
const saved = () => page.getByRole('status').getByText('Saved', { exact: true }).waitFor();
const draw = async (y) => {
  const board = await page.getByTestId('ink-board').boundingBox();
  await page.mouse.move(board.x + 120, board.y + y);
  await page.mouse.down();
  await page.mouse.move(board.x + 260, board.y + y + 40, { steps: 6 });
  await page.mouse.up();
};
/** Runs `change` on a store's records in the page (a string: the function's source). */
const edit = (store, change) => page.evaluate(([name, source]) => new Promise((resolve, reject) => {
  const open = indexedDB.open('math-tutor');
  open.onerror = () => reject(open.error);
  open.onsuccess = () => {
    const tx = open.result.transaction(name, 'readwrite');
    const all = tx.objectStore(name).getAll();
    all.onsuccess = () => { for (const record of all.result) tx.objectStore(name).put(new Function('record', `return (${source})(record)`)(record)); };
    tx.oncomplete = () => { open.result.close(); resolve(all.result); };
    tx.onerror = () => reject(tx.error);
  };
}), [store, change]);
const records = (store) => edit(store, '(record) => record');
const renameOnHome = async (from, to) => {
  await button(`More for ${from}`).click();
  await page.getByRole('menuitem', { name: 'Rename' }).click();
  await page.getByRole('textbox', { name: 'Name', exact: true }).fill(to);
  await page.keyboard.press('Enter');
};

try {
  await page.goto(`${origin}/`);
  await page.evaluate((config) => localStorage.setItem('mathTutor_modelConfig', JSON.stringify(config)),
    { provider: 'openai-compatible', model: 'test', baseUrl: `http://127.0.0.1:${provider.address().port}/v1` });

  // A free board named on Home shows that name on the board too.
  await page.goto(`${origin}/board?new=problem`);
  await page.locator('[data-ink-board]').waitFor();
  await page.waitForTimeout(500);
  await page.locator('textarea').first().fill('Solve x^2 = 9');
  await saved();
  await page.getByRole('link', { name: 'Home', exact: true }).click();
  await renameOnHome('Solve x^2 = 9', 'Square roots');
  await button('Open Square roots').click();
  await heading('Square roots').waitFor();
  assert.equal(await page.locator('textarea').first().inputValue(), 'Solve x^2 = 9');
  console.log('PASS a name given on Home shows on the board');

  // An exercise names its page as printed: for the student, and in what the tutor is told.
  await page.goto(`${origin}/`);
  await page.locator('input[aria-label="Add a PDF"]').setInputFiles({ name: 'Algebra.pdf', mimeType: 'application/pdf', buffer: pdf });
  await page.getByRole('link', { name: 'Start reading' }).click();
  await button('Next page').click();
  await button('Next page').click();
  await button('p. 46 (3 of 3). Go to a page').waitFor();
  await button('Mark').click();
  const overlay = await page.getByTestId('page-overlay').boundingBox();
  await page.mouse.move(overlay.x + overlay.width * 0.02, overlay.y + 2);
  await page.mouse.down();
  await page.mouse.move(overlay.x + overlay.width * 0.7, overlay.y + overlay.height * 0.2, { steps: 5 });
  await page.mouse.up();
  // Its own number arrives from the page's text first.
  await page.waitForFunction(() => document.querySelector('#mark-label')?.value === 'Exercise 55');
  await page.locator('#mark-label').fill('#55');
  await button('Save and open').click();
  await heading('#55').waitFor();
  await draw(200);
  await saved();
  await chooseTutor(page);
  await page.getByText('A hint.').waitFor();
  assert.deepEqual(await page.locator('#tutor-reads option').allTextContents(), ['no pages', 'pp. i–46', 'pp. 45–46', 'p. 46']);
  const sent = JSON.stringify(requests.at(-1).messages);
  assert.match(sent, /#55 · Algebra, p\. 46/);
  assert.match(sent, /pages i–46/);
  assert.match(sent, /\[Page 45\]/);
  assert.doesNotMatch(sent, /\[Page 3\]/);
  await button('Close tutor').click();
  console.log('PASS printed page numbers for the exercise, the pages the tutor reads, and the tutor');

  // Renamed on Home, the exercise has that name on its board and page; renamed there, on Home.
  const folder = page.getByRole('navigation', { name: 'Breadcrumb' }).getByRole('link', { name: 'Algebra' });
  await page.waitForTimeout(1200);
  await folder.click();
  await renameOnHome('#55 · Algebra, p. 46', 'Factoring one');
  await button('Open Factoring one · Algebra, p. 46').click();
  await heading('Factoring one').waitFor();
  await button('Open Factoring one').waitFor();
  await heading('Factoring one').getByRole('button').click();
  await page.locator('#rename-mark').fill('4.2 #55');
  await button('Rename').click();
  await heading('4.2 #55').waitFor();
  await page.waitForTimeout(1200);
  await saved();
  await folder.click();
  await button('Open 4.2 #55 · Algebra, p. 46').waitFor();
  console.log('PASS an exercise has one name, renamed on Home or on its board');

  // Marks and boards from before: a name only Home had gives way to a new one, and the file's page number to the printed one.
  await edit('shelf', '(record) => ({ ...record, exercises: record.exercises.map(({ pageLabel, ...mark }) => mark) })');
  await edit('sessions', `(record) => (record.id.startsWith('shelf:') ? { ...record, customTitle: 'Old name', title: '4.2 #55 · Algebra, p. 3', problemStatement: '4.2 #55 · Algebra, p. 3' } : record)`);
  const before = (await records('sessions')).find((record) => record.id.startsWith('shelf:'));
  // With work still waiting in a recovery copy, which has the old page number too.
  await page.evaluate((copy) => localStorage.setItem(`${copy.id}:pendingSave`, JSON.stringify(copy)),
    { ...before, canvasImageBlob: null, updatedAt: before.updatedAt + 1, chatHistory: [...before.chatHistory, { id: 'late', role: 'user', content: 'Late question', timestamp: 1 }] });
  await page.reload();
  await button('Open Old name').click();
  await heading('4.2 #55').waitFor();
  const relabelled = (await records('sessions')).find((record) => record.id === before.id);
  assert.deepEqual([relabelled.problemStatement, relabelled.updatedAt, relabelled.chatHistory.at(-1).content], ['4.2 #55 · Algebra, p. 46', before.updatedAt + 1, 'Late question']);
  await heading('4.2 #55').getByRole('button').click();
  await page.locator('#rename-mark').fill('#55 again');
  await button('Rename').click();
  await heading('#55 again').waitFor();
  await page.waitForTimeout(1200);
  await saved();
  await folder.click();
  const open = button('Open #55 again · Algebra, p. 46');
  await open.waitFor();
  console.log('PASS older marks get printed page numbers, and an old name from Home no longer hides the new one');

  // A failed save says so and can be tried again.
  await open.click();
  await heading('#55 again').waitFor();
  await page.waitForFunction(() => Number(document.querySelector('[data-ink-board]')?.dataset.strokes) === 1);
  await page.evaluate(() => {
    window.realPut = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function put(...args) { if (this.name === 'sessions') throw new Error('Disk full'); return window.realPut.apply(this, args); };
  });
  await draw(320);
  const retry = button("Couldn't save · Retry");
  await retry.waitFor();
  await page.evaluate(() => { IDBObjectStore.prototype.put = window.realPut; });
  await retry.click();
  await saved();
  assert.equal((await records('sessions')).find((record) => record.id === before.id).ink.strokes.length, 2);
  assert.deepEqual(errors, []);
  console.log('PASS a failed save on a PDF exercise offers Retry');
} catch (error) {
  await page.screenshot({ path: '/tmp/names-failure.png' }).catch(() => {});
  throw error;
} finally {
  await browser.close();
  provider.close();
}
