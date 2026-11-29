// Optional real-browser checks. Playwright is a development tool, not a skill dependency.
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { startServer } from '../skills/explore/scripts/server.mjs';

const args = process.argv.slice(2);
const option = name => args.includes(name) ? args[args.indexOf(name) + 1] : undefined;
if (!option('--playwright') || !option('--browser-executable')) {
  console.error('Usage: node scripts/browser-smoke.mjs --playwright <absolute Playwright index.mjs> --browser-executable <absolute browser executable>');
  process.exit(1);
}
const { chromium } = await import(pathToFileURL(path.resolve(option('--playwright'))).href);
const root = fileURLToPath(new URL('../', import.meta.url));
await mkdir(path.join(root, '.test-output'), { recursive: true });
const workspace = await mkdtemp(path.join(root, '.test-output', 'browser-'));
let app = await startServer({ workspace, port: 0 });
let browser;
const passed = [], errors = [];
try {
  let map = await app.store.create({ title: 'Browser review — field observations', idea: 'Illustrative browser test: capture field observations without connectivity.' });
  const packet = await app.store.claim('browser-fixture', map.id);
  map = await app.store.complete(map.id, packet.jobId, packet.claimKey, {
    summary: 'The sharing boundary needs a decision.', body: 'Fixture analysis: privacy affects backup and sharing.',
    // Two questions, so answering shows the second at once (one question at a time, B10).
    questions: ['Which observations may leave a device?', 'Who reviews an export before it leaves?'],
    suggestions: [{ title: 'Lost-device recovery', body: 'Determine acceptable loss.', kind: 'risk' }, { title: 'A small pilot', body: 'Try manual export with two volunteers.', kind: 'research' }],
  });
  const rootId = map.rootId, childId = map.nodes[1].id;
  browser = await chromium.launch({ executablePath: option('--browser-executable'), headless: true });
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, acceptDownloads: true });
  const page = await context.newPage();
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
  const check = async (name, run) => { await run(); passed.push(name); console.log(`PASS ${name}`); };
  // page.waitForFunction evaluates a string, which the app's policy refuses (no 'unsafe-eval'); this polls instead.
  const until = async (predicate, arg, { timeout = 5000 } = {}) => {
    for (const end = Date.now() + timeout; !(await page.evaluate(predicate, arg));) {
      if (Date.now() > end) throw new Error(`Timed out waiting for ${predicate}`);
      await page.waitForTimeout(50);
    }
  };
  const current = () => app.store.get(map.id);
  const waitRevision = revision => page.waitForResponse(response => response.url().endsWith(`/api/maps/${map.id}`) && response.request().method() === 'GET').then(async response => {
    assert.ok((await response.json()).revision >= revision); await page.waitForTimeout(50);
  });
  // SEC-9 (#186): without the launch link the page asks for one and calls no API; with it, the code leaves the
  // address bar at once and the tab keeps working across a reload.
  await check('the app connects only through the launch link, and the code leaves the address bar', async () => {
    const apiCalls = [];
    page.on('request', request => { if (new URL(request.url()).pathname.startsWith('/api/')) apiCalls.push(request.url()); });
    await page.goto(`${app.address}/#${map.id}`);
    await page.locator('#connection-banner').filter({ hasText: 'Open the link Explore printed' }).waitFor();
    assert.deepEqual(apiCalls, []);
    await page.goto('about:blank'); await page.goto(app.link); // Only a new document reads the launch link's code.
    await page.locator('#bridge-status span').filter({ hasText: 'Connect your agent' }).waitFor();
    assert.doesNotMatch(page.url(), /k=/);
    assert.equal(await page.locator('#connection-banner').isVisible(), false);
    await page.evaluate(id => { location.hash = id; }, map.id);
    await page.locator('#nodes .node').first().waitFor();
    await page.reload(); await page.locator('#nodes .node').first().waitFor();
  });
  await check('desktop layout, theme, and nearby navigation', async () => {
    assert.equal(await page.locator('#nodes .node').count(), 3);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    await page.screenshot({ path: path.join(workspace, 'desktop-light.png') });
    await page.locator('#theme-toggle').click(); await page.waitForTimeout(200); // Let the button color transition settle for screenshots.
    assert.equal(await page.locator('html').getAttribute('data-theme'), 'dark');
    await page.screenshot({ path: path.join(workspace, 'desktop-dark.png') });
    await page.locator('#theme-toggle').click();
    const before = await current();
    await page.locator('#find-node').fill('Lost-device');
    await page.locator('#find-node').press('Enter');
    assert.match(await page.locator('#detail h2').innerText(), /Lost-device/);
    assert.deepEqual(await current(), before, 'search and selection must not activate work');
    // Nearby ideas is folded until opened, and stays open in this browser once it is (#237).
    assert.equal(await page.locator(`#detail [data-select="${rootId}"]`).isVisible(), false);
    await page.locator('#detail [data-context-fold="nearby"] > summary').click();
    await page.locator(`#detail [data-select="${rootId}"]`).click();
    await page.locator(`#detail h2`).filter({ hasText: 'Browser review' }).waitFor();
    assert.equal(await page.locator('#detail [data-context-fold="nearby"]').getAttribute('open'), '', 'the fold stays open on the next idea');
  });
  await check('polling preserves the actual input, selection, and native undo', async () => {
    const field = page.locator('textarea[name="answer"]');
    await field.click(); await field.pressSequentially('Private field draft');
    await field.evaluate(element => { window.reviewDraft = element; element.setSelectionRange(3, 8); });
    const before = await current(), updated = await app.store.action(map.id, { type: 'position', nodeId: childId, x: 240, y: 90, expectedRevision: before.revision });
    await waitRevision(updated.revision);
    assert.equal(await field.evaluate(element => element === window.reviewDraft), true);
    assert.deepEqual(await field.evaluate(element => [element.selectionStart, element.selectionEnd]), [3, 8]);
    await field.press('Control+z');
    assert.equal(await field.inputValue(), '', 'native undo must survive polling');
    await field.fill('Only explicit exports may leave the device.');
  });
  await check('history scrubbing is read-only and returning to live preserves drafts', async () => {
    const before = await current();
    await page.locator('#show-history').click();
    await page.locator('#history-description', { hasText: 'Step' }).waitFor(); await page.locator('#history-slider').focus(); await page.locator('#history-slider').press('Home');
    assert.equal(await page.locator('#nodes .node').count(), 1);
    assert.equal(await page.locator('#detail form').count(), 0);
    await page.locator('#nodes .node').press('Alt+ArrowRight');
    assert.deepEqual(await current(), before);
    await page.screenshot({ path: path.join(workspace, 'history.png') });
    await page.locator('#return-live').click();
    assert.equal(await page.locator('textarea[name="answer"]').inputValue(), 'Only explicit exports may leave the device.');
  });
  await check('brief download and agent prompt scope', async () => {
    await page.locator('#show-brief').click();
    await page.locator('#download-brief:enabled').waitFor();
    assert.match(await page.locator('#brief-content').innerText(), /Which observations may leave a device/);
    const downloadEvent = page.waitForEvent('download'); await page.locator('#download-brief').click();
    const download = await downloadEvent;
    const downloaded = path.join(workspace, 'downloaded-brief.md'); await download.saveAs(downloaded);
    const markdown = await readFile(downloaded, 'utf8');
    assert.ok(markdown.includes(map.id)); assert.match(markdown, /Working findings/);
    await page.locator('#brief-dialog .close-dialog').click();
    await page.locator('#bridge-status').click();
    assert.ok((await page.locator('#agent-prompt').inputValue()).includes(map.id));
    await page.locator('#help-dialog .close-dialog').click();
  });
  const holdAction = async type => {
    let release, seen;
    const gate = new Promise(resolve => { release = resolve; });
    const started = new Promise(resolve => { seen = resolve; });
    const handler = async route => {
      if (route.request().method() === 'POST' && route.request().postDataJSON().type === type) { seen(); await gate; }
      await route.continue();
    };
    await page.route(`**/api/maps/${map.id}/action`, handler);
    // Let held requests finish before unrouting, so a failed check reports its own error instead of "Route is already handled".
    const remove = async () => { release(); await page.unrouteAll({ behavior: 'wait' }); };
    return { started, release, remove };
  };
  await check('a slow direction save preserves text entered for the next direction', async () => {
    await page.locator('details[data-editor="suggest"] summary').click();
    await page.locator('#branch-title').fill('First saved direction');
    await page.locator('#branch-body').fill('First context');
    const pending = await holdAction('suggest');
    try {
      await page.locator('#suggest-form button[type="submit"]').click(); await pending.started;
      await page.locator('#branch-title').fill('Next unsaved direction');
      await page.locator('#branch-body').fill('Keep this newer draft');
      const savedResponse = page.waitForResponse(response => response.url().endsWith(`/api/maps/${map.id}/action`) && response.request().postDataJSON()?.type === 'suggest');
      pending.release(); await savedResponse; await page.waitForTimeout(50);
      assert.equal(await page.locator('#branch-title').inputValue(), 'Next unsaved direction');
      assert.equal(await page.locator('#branch-body').inputValue(), 'Keep this newer draft');
      assert.equal((await current()).nodes.filter(node => node.title === 'First saved direction').length, 1);
      assert.equal((await current()).nodes.filter(node => node.title === 'Next unsaved direction').length, 0);
    } finally { await pending.remove(); }
  });
  await check('polling preserves keyboard focus on form buttons and disclosures', async () => {
    for (const selector of ['#suggest-form button', 'details[data-editor="suggest"] summary']) {
      await page.locator(selector).focus();
      const before = await current(), updated = await app.store.action(map.id, { type: 'position', nodeId: childId, x: before.view.positions[childId].x + 1, y: 90, expectedRevision: before.revision });
      await waitRevision(updated.revision);
      assert.equal(await page.locator(selector).evaluate(element => document.activeElement === element), true);
    }
  });
  await check('user answers show the next question at once and queue continuation while suggestions remain inactive', async () => {
    const [first, second] = (await current()).nodes[0].questions;
    const save = '#detail form[data-question] button[type="submit"]';
    assert.equal(await page.locator('#detail .question-counter').innerText(), 'Question 1 of 2');
    const pending = await holdAction('answer');
    try {
      await page.locator(save).click(); await pending.started;
      // While the save is held, the next question is already on screen, empty and focused.
      await page.locator(`#detail form[data-question="${second.id}"]`).waitFor();
      assert.equal(await page.locator('#detail form[data-question]').count(), 1);
      assert.equal(await page.locator('#detail .question-counter').innerText(), 'Question 2 of 2');
      assert.equal(await page.locator('textarea[name="answer"]').inputValue(), '');
      assert.equal(await page.locator('textarea[name="answer"]').evaluate(element => document.activeElement === element), true);
      await page.locator('textarea[name="answer"]').fill('The field lead reviews each export.'); // Typed before the first save returns.
      const savedResponse = page.waitForResponse(response => response.url().endsWith(`/api/maps/${map.id}/action`) && response.request().postDataJSON()?.questionId === first.id);
      pending.release(); await savedResponse; await page.waitForTimeout(50);
      assert.equal(await page.locator('textarea[name="answer"]').inputValue(), 'The field lead reviews each export.', 'the first save must not wipe the next answer');
      assert.equal(await page.locator('textarea[name="answer"]').evaluate(element => document.activeElement === element), true);
    } finally { await pending.remove(); }
    assert.equal((await current()).nodes[0].questions[0].answer, 'Only explicit exports may leave the device.');
    await page.locator(save).click();
    await page.locator('#detail .status-label').filter({ hasText: 'Queued' }).waitFor();
    await page.locator('#detail .state-note').filter({ hasText: 'all for now' }).waitFor(); // The batch is complete.
    assert.equal(await page.locator('#detail form[data-question]').count(), 0);
    const saved = await current();
    assert.deepEqual(saved.nodes[0].questions.map(q => q.answer), ['Only explicit exports may leave the device.', 'The field lead reviews each export.']);
    assert.equal(saved.nodes.find(node => node.id === childId).status, 'suggested');
  });
  await check('drag and keyboard positioning retain connections and survive reload', async () => {
    const node = page.locator(`[data-node="${rootId}"]`);
    const before = await node.evaluate(element => ({ x: parseFloat(element.style.left), y: parseFloat(element.style.top) }));
    const edges = await page.locator('#edges').innerHTML(), box = await node.boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2); await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2 + 65, box.y + box.height / 2 - 35, { steps: 8 }); await page.mouse.up();
    await page.locator('#saved-state').filter({ hasText: 'Saved locally' }).waitFor();
    const saved = (await current()).view.positions[rootId];
    assert.ok(saved.x > before.x && saved.y < before.y);
    assert.notEqual(await page.locator('#edges').innerHTML(), edges);
    await node.focus(); await node.press('Alt+ArrowRight');
    await until(({ id, x }) => parseFloat(document.querySelector(`[data-node="${id}"]`).style.left) === x, { id: rootId, x: saved.x + 24 });
    await page.reload(); await page.locator('#nodes .node').first().waitFor();
    assert.equal(await node.evaluate(element => parseFloat(element.style.left)), saved.x + 24);
  });
  // UX-6 (#235), UX-7 (#236): while the server is down a banner says how to restart it and nothing claims to be
  // saved; restarted on the same workspace and port, it accepts the tab's token and the tab carries on, no reload.
  await check('an open tab shows the stopped server, then reconnects after it restarts on the same port', async () => {
    const port = Number(new URL(app.address).port), seen = errors.length;
    await app.close();
    await page.locator('#connection-banner').filter({ hasText: 'Explore’s local server stopped' }).waitFor({ timeout: 2500 + 1000 });
    assert.match(await page.locator('#connection-banner').textContent(), new RegExp(`--port ${port}`));
    assert.equal(await page.locator('#saved-state').textContent(), 'Not connected');
    assert.equal(await page.locator('#queued-bar').isVisible(), false);
    app = await startServer({ workspace, port });
    await until(() => ['Connect your agent', 'Agent is listening'].includes(document.querySelector('#bridge-status span').textContent), null, { timeout: 2500 + 1000 });
    assert.equal(await page.locator('#connection-banner').isVisible(), false);
    const node = page.locator(`[data-node="${rootId}"]`), x = await node.evaluate(element => parseFloat(element.style.left));
    await node.focus(); await node.press('Alt+ArrowRight');
    await until(({ id, x }) => parseFloat(document.querySelector(`[data-node="${id}"]`).style.left) === x, { id: rootId, x: x + 24 });
    assert.equal((await current()).view.positions[rootId].x, x + 24, 'an action after the restart is saved');
    // The browser logs each poll made while the server was down.
    errors.splice(seen, Infinity, ...errors.slice(seen).filter(message => !/Failed to load resource|ERR_CONNECTION_REFUSED/.test(message)));
  });
  await check('completed findings remain complete and a chosen changed premise starts beside them', async () => {
    const continuation = await app.store.claim('browser-fixture', map.id);
    assert.equal(continuation.selected.id, rootId);
    const complete = await app.store.complete(map.id, continuation.jobId, continuation.claimKey, { summary: 'Test a device-only pilot with deliberate exports.', body: 'Illustrative completion based on the recorded sharing preference.' });
    await waitRevision(complete.revision);
    assert.equal(await page.locator('#detail [data-explore]').count(), 0);
    await page.locator(`#detail [data-accept="${rootId}"]`).click();
    await page.locator('#detail .status-label').filter({ hasText: 'accepted' }).waitFor();
    await page.locator("#detail .detail-kind [data-menu]").click(); await page.locator("#detail [data-open-editor=\"revise\"]").click(); // Revise is in the idea's ⋯ menu (#352).
    await page.locator('#revised-body').fill('What if field observations must be shared with a second team?');
    await page.locator('#revise-form button[type="submit"]').click();
    await page.locator('#detail .state-note.warning').waitFor();
    const saved = await current(), fork = saved.nodes.find(node => node.revises === rootId);
    assert.equal(fork.status, 'queued', 'choosing to explore a changed premise is the go-ahead (B8)');
    assert.equal(saved.nodes[0].status, 'explored'); assert.equal(saved.nodes[0].stale, true);
    assert.equal(saved.nodes[0].questions[0].answer, 'Only explicit exports may leave the device.');
    assert.equal(await page.locator('#detail [data-explore]').count(), 0);
  });
  await check('map values cannot add markup or break selectors', async () => {
    // A collaborator's map.json can carry any string where a kind, status or review state belongs, and the page
    // escapes IDs too, though the Store now refuses a map whose IDs are not Explore IDs (SEC-4). Each value below would
    // add a <b class="sec-inj"> element if it reached the page unescaped; the IDs also hold `"]`, which breaks a
    // selector built without quoting.
    const inject = where => `inj-${where}"]"><b class="sec-inj" data-where="${where}">INJ</b><i x="`;
    let hostile = await app.store.create({ title: 'Browser review — hostile values', idea: 'Illustrative browser test: values a pull could bring.' });
    const claim = await app.store.claim('browser-fixture', hostile.id);
    hostile = await app.store.complete(hostile.id, claim.jobId, claim.claimKey, {
      summary: 'Fixture findings.', body: 'Fixture analysis.', questions: ['Which answer comes first?', 'Which answer comes second?'],
      suggestions: [{ title: 'Renamed idea', body: 'Its ID is replaced.', kind: 'risk' }, { title: 'Odd kind', body: 'Its kind is replaced.', kind: 'research' }, { title: 'Odd status', body: 'Its status is replaced.', kind: 'idea' }],
    });
    const [renamed, oddKind] = hostile.nodes.slice(1).map(node => node.id), [firstQuestion, secondQuestion] = hostile.nodes[0].questions.map(q => q.id);
    const act = async input => { hostile = await app.store.action(hostile.id, { expectedRevision: hostile.revision, ...input }); };
    await act({ type: 'link', nodeId: renamed, to: oddKind, relation: 'depends_on' }); // A user link: its ends become attributes on Remove.
    await act({ type: 'answer', nodeId: hostile.rootId, questionId: firstQuestion, answer: 'This one.' });
    // The kind, status and review state are edited in map.json, as a pull would; the map still opens.
    const edited = JSON.parse(await readFile(app.store.file(hostile.id), 'utf8')), byTitle = title => edited.nodes.find(node => node.title === title);
    byTitle('Odd kind').kind = inject('kind'); byTitle('Odd status').status = inject('status'); edited.nodes[0].reviewState = inject('review-state');
    await writeFile(app.store.file(hostile.id), JSON.stringify(edited, null, 2));
    // The IDs are replaced in what the page receives. Renaming an ID everywhere keeps edges and references pointing at it.
    const renames = [[renamed, 'node-id'], [firstQuestion, 'answered-question-id'], [secondQuestion, 'open-question-id']];
    await page.route(`**/api/maps/${hostile.id}`, async route => {
      const response = await route.fetch(); let text = await response.text();
      for (const [id, where] of renames) text = text.replaceAll(JSON.stringify(id), JSON.stringify(inject(where)));
      await route.fulfill({ response, body: text });
    });
    const before = await app.store.get(hostile.id), injected = () => page.locator('.sec-inj').count();
    try {
      await page.goto('about:blank'); await page.goto(`${app.address}/#${hostile.id}`); // A new hash alone keeps the map list loaded before this map existed.
      await page.locator('#nodes .node').nth(3).waitFor();
      assert.equal(await page.locator('#nodes .node').count(), 4);
      assert.equal(await page.locator(`[data-node="${renamed}"]`).count(), 0, 'the page received the replaced ID');
      assert.equal(await injected(), 0, 'rendering the map');
      // Select each idea through search: it builds results, focuses the node and renders the inspector.
      for (const title of ['Renamed idea', 'Odd kind', 'Odd status', 'Browser review']) {
        await page.locator('#find-node').fill(title); await page.locator('#find-node').press('Enter');
        assert.match(await page.locator('#detail h2').innerText(), new RegExp(title));
        assert.equal(await injected(), 0, `selecting ${title}`);
      }
      await page.locator('#find-node').fill('Odd kind'); await page.locator('#find-node').press('Enter');
      assert.equal(await page.locator('#detail .kind-tag').textContent(), '✳Unknown', 'an unknown kind has a neutral glyph and label');
      await page.locator('#find-node').fill('Odd status'); await page.locator('#find-node').press('Enter');
      assert.equal(await page.locator('#detail .status-label').innerText(), 'unknown', 'an unknown status is labelled unknown');
      for (const filter of await page.locator('#overview-filters [data-filter]').all()) {
        await filter.click(); assert.equal(await injected(), 0, `the ${await filter.innerText()} filter`);
        const idea = page.locator('#overview-list [data-focus-node]').first();
        if (await idea.count()) { await idea.click(); assert.equal(await injected(), 0, 'an idea opened from a filter'); }
      }
      await page.locator('#more-filters').click(); assert.equal(await injected(), 0, 'More filters');
      await page.keyboard.press('Escape');
      assert.deepEqual(await app.store.get(hostile.id), before, 'looking at the map changes nothing in it');
    } finally { await page.unroute(`**/api/maps/${hostile.id}`); }
    await page.goto('about:blank'); await page.goto(`${app.address}/#${map.id}`); // A fresh page, as the next checks expect.
    await page.locator('#nodes .node').first().waitFor();
  });
  // #177: the views and dialogs added after the first smoke test, each opened and closed in the real page.
  await check('the outline view lists every idea and the map view returns', async () => {
    const ideas = (await current()).nodes.length;
    await page.locator('[data-view="outline"]').click();
    await page.locator('#outline').waitFor();
    assert.equal(await page.locator('#outline [data-outline-node]').count(), ideas);
    assert.equal(await page.locator('[data-view="outline"]').getAttribute('aria-pressed'), 'true');
    assert.equal(await page.locator('#canvas').isVisible(), false, 'the outline replaces the map');
    await page.screenshot({ path: path.join(workspace, 'outline.png') });
    await page.locator('[data-view="map"]').click();
    await page.locator('#nodes .node').first().waitFor();
    assert.equal(await page.locator('#outline').isVisible(), false);
    assert.equal(await page.locator('[data-view="map"]').getAttribute('aria-pressed'), 'true');
  });
  await check('the command palette opens with Ctrl+K, finds a command, and closes on Escape', async () => {
    await page.locator('#theme-toggle').focus(); // A known button (Ctrl+K is ignored in inputs), so the return of focus can be checked exactly.
    await page.keyboard.press('Control+k');
    await page.locator('#command-dialog[open]').waitFor();
    await page.locator('#command-input').fill('outline');
    await page.locator('#command-list [role="option"]').first().waitFor();
    assert.match(await page.locator('#command-list [role="option"]').first().innerText(), /Outline/i);
    await page.keyboard.press('Escape');
    await until(() => !document.querySelector('#command-dialog').open);
    assert.equal(await page.locator('#theme-toggle').evaluate(element => document.activeElement === element), true, 'focus returns to the element that had it');
  });
  await check('Map tools opens a tool and returns to the map', async () => {
    const before = await current();
    await page.locator('#show-tools').click();
    await page.locator('#tools-dialog[open]').waitFor();
    const row = page.locator('#tools-dialog .tool-row[data-opens]:visible').first();
    const target = await row.getAttribute('data-opens');
    await row.click();
    await page.locator(`#${target}[open]`).waitFor();
    await page.screenshot({ path: path.join(workspace, 'map-tool.png') });
    await page.locator(`#${target} .close-dialog`).first().click();
    await until(() => !document.querySelector('dialog[open]'));
    assert.deepEqual(await current(), before, 'looking at a tool changes nothing');
  });
  await check('layout geometry, modal access, and history controls hold in light and dark at desktop, tablet and phone widths', async () => {
    for (const theme of ['light', 'dark']) {
      if ((await page.locator('html').getAttribute('data-theme')) !== theme) await page.locator('#theme-toggle').click();
      for (const [width, height] of [[1280, 900], [1024, 844], [768, 900], [390, 844], [320, 844]]) {
        await page.setViewportSize({ width, height }); await page.waitForTimeout(100);
        const where = `${theme} ${width}x${height}`;
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, `horizontal overflow at ${where}`);
        assert.ok(await page.locator('#canvas').evaluate(element => element.clientHeight) >= 200, `the map canvas is tall enough at ${where}`);
        // Two visible buttons in the top bar never sit on top of each other.
        const overlaps = await page.evaluate(() => {
          const boxes = [...document.querySelectorAll('header button, header select, header input')].filter(element => element.checkVisibility()).map(element => ({ name: element.id || element.textContent.trim(), ...element.getBoundingClientRect().toJSON() }));
          const found = [];
          for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
            const a = boxes[i], b = boxes[j];
            if (a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1) found.push(`${a.name} / ${b.name}`);
          }
          return found;
        });
        assert.deepEqual(overlaps, [], `top bar controls overlap at ${where}`);
        await page.screenshot({ path: path.join(workspace, `layout-${theme}-${width}.png`), fullPage: true });
        if (theme !== 'light') continue; // The history and brief dialogs are theme-independent; once per width is enough.
        await page.locator('#show-history').click(); await page.locator('#history-description', { hasText: 'Step' }).waitFor(); await page.locator('#history-slider').press('Home');
        assert.equal(await page.locator('#nodes .node').count(), 1);
        await page.screenshot({ path: path.join(workspace, `history-${width}.png`), fullPage: true });
        await page.locator('#return-live').click();
        await page.locator('#show-brief').click(); await page.locator('#download-brief:enabled').waitFor();
        await page.locator('#brief-dialog .close-dialog').click();
      }
    }
    await page.locator('#theme-toggle').click(); // Back to light for the checks after this one.
    await page.setViewportSize({ width: 1440, height: 1000 });
  });
  await check('new-map examples create one queued root', async () => {
    await page.locator('#maps-toggle').click(); await page.locator('#new-map').click();
    await page.locator('[data-example="decision"]').click();
    assert.ok((await page.locator('#idea').inputValue()).length > 30);
    await page.locator('#create-form button[type="submit"]').click();
    await until(id => location.hash !== `#${id}`, map.id);
    await until(() => document.querySelectorAll('#nodes .node').length === 1); // The new map replaces the old one's nodes.
    assert.equal(await page.locator('#nodes .node').count(), 1);
    const created = await app.store.get(new URL(page.url()).hash.slice(1).split('/')[0]); // The address is map/node.
    assert.equal(created.jobs.filter(job => job.status === 'queued').length, 1);
  });
  await check('a listener for another map does not hide queued work or overflow a phone layout', async () => {
    // Finish the changed-premise branch queued earlier, so the listener's own map has nothing to claim.
    const forked = await app.store.claim('browser-fixture', map.id);
    assert.equal((await current()).nodes.find(node => node.id === forked.selected.id).revises, rootId);
    await app.store.complete(map.id, forked.jobId, forked.claimKey, { summary: 'Illustrative finding for the changed premise.', body: 'Fixture completion.' });
    const { token } = app;
    const response = await fetch(`${app.address}/api/next?map=${map.id}&worker=browser-scoped-fixture`, { headers: { Authorization: `Bearer ${token}` } });
    assert.equal((await response.json()).idle, true);
    await page.locator('#bridge-status').filter({ hasText: 'Agent on another map' }).waitFor();
    assert.equal(await page.locator('#bridge-status').evaluate(element => element.classList.contains('connected')), false);
    assert.equal(await page.locator('#queued-bar').isVisible(), true);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    await page.screenshot({ path: path.join(workspace, 'phone-map-scope.png'), fullPage: true });
  });
  await check('reopening creation during a slow save keeps the new draft and current map', async () => {
    const originalUrl = page.url(), beforeCount = (await app.store.list()).length;
    await page.locator('#maps-toggle').click(); await page.locator('#new-map').click();
    await page.locator('#title').fill('Delayed first exploration');
    await page.locator('#idea').fill('This illustrative idea is submitted before reopening the dialog.');
    let release, seen;
    const gate = new Promise(resolve => { release = resolve; });
    const started = new Promise(resolve => { seen = resolve; });
    const handler = async route => { if (route.request().method() === 'POST') { seen(); await gate; } await route.continue(); };
    await page.route('**/api/maps', handler);
    try {
      await page.locator('#create-form button[type="submit"]').click(); await started;
      await page.locator('#create-dialog .close-dialog').click();
      await page.locator('#new-map').click();
      await page.locator('#title').fill('New draft still being considered');
      await page.locator('#idea').fill('Preserve this different draft; it has not been submitted.');
      const response = page.waitForResponse(response => response.url().endsWith('/api/maps') && response.request().method() === 'POST');
      release(); await response;
      await until(() => !document.querySelector('#create-form button[type="submit"]').disabled);
      assert.equal(await page.locator('#create-dialog').evaluate(element => element.open), true);
      assert.equal(await page.locator('#title').inputValue(), 'New draft still being considered');
      assert.equal(await page.locator('#idea').inputValue(), 'Preserve this different draft; it has not been submitted.');
      assert.equal(page.url(), originalUrl, 'a late save must not navigate away from newer work');
      assert.equal((await app.store.list()).length, beforeCount + 1);
      await page.locator('#create-dialog .close-dialog').click();
    } finally { release(); await page.unroute('**/api/maps', handler); }
  });
  // The page's wiring in app.js, which unit tests cannot import (UICODE-9, #214).
  await check('the page reports its start, Connect your agent, a toast over a dialog and a backdrop click work, and the example asks the server nothing', async () => {
    await page.setViewportSize({ width: 1440, height: 1000 });
    assert.deepEqual(await page.evaluate(() => [document.documentElement.dataset.started, document.documentElement.dataset.ready]), ['true', 'true'], 'startup-check.js reads these');
    await page.evaluate(() => { document.querySelector('#queued-bar').hidden = false; }); // Shown whenever work waits for an agent.
    await page.locator('#queued-connect').click();
    await until(() => document.querySelector('#help-dialog').open);
    // #217: a message raised while a dialog is open shows above its backdrop, not blurred under it. The settings save
    // fails as it does with the server stopped.
    await page.route('**/api/settings', route => (route.request().method() === 'POST' ? route.abort('connectionrefused') : route.continue()));
    try {
      await until(() => !document.querySelector('#listen-minutes').disabled);
      await page.evaluate(() => { const select = document.querySelector('#listen-minutes'); select.value = select.options[select.options.length - 1].value; select.dispatchEvent(new Event('change')); });
      await until(() => document.querySelector('#toast').classList.contains('visible'));
      const onTop = await page.evaluate(() => {
        const toast = document.querySelector('#toast'); toast.style.pointerEvents = 'auto'; // Only so hit testing can find it.
        const box = toast.getBoundingClientRect(), hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
        toast.style.pointerEvents = '';
        return { inDialog: toast.parentElement.id, hit: hit === toast || toast.contains(hit) };
      });
      assert.deepEqual(onTop, { inDialog: 'help-dialog', hit: true }, 'the toast is inside the open dialog and nothing covers it');
    } finally {
      await page.unroute('**/api/settings');
      errors.splice(0, Infinity, ...errors.filter(message => !/ERR_CONNECTION_REFUSED/.test(message))); // The refused save, on purpose.
    }
    await page.mouse.click(4, 4); // The backdrop, outside the dialog.
    await until(() => !document.querySelector('#help-dialog').open);
    const asked = [], listener = request => { if (new URL(request.url()).pathname.startsWith('/api/maps/')) asked.push(request.url()); };
    page.on('request', listener);
    try {
      // The hero's link shows only in an empty workspace; this one has maps, so it is pressed from the page.
      await page.evaluate(() => document.querySelector('#open-example').click());
      await page.locator('#example-bar').waitFor();
      await page.locator('#nodes .node').first().waitFor();
      assert.deepEqual(await page.evaluate(() => ['#show-tools', '#show-history', '#show-brief'].map(selector => document.querySelector(selector).disabled)), [true, true, true],
        'Map tools, History and the brief read the saved map, and the example has none');
      await page.waitForTimeout(300);
      assert.deepEqual(asked, [], 'nothing about the example is asked of the server');
    } finally { page.off('request', listener); }
  });
  // #219: while the outline shows, a redraw leaves the hidden canvas alone; back on the map it shows what changed.
  await check('while the outline shows the canvas is not redrawn, and returning to the map draws what changed', async () => {
    await page.goto('about:blank'); await page.goto(`${app.address}/#${map.id}`);
    await page.locator('#nodes .node').first().waitFor();
    await page.locator('[data-view="outline"]').click(); await page.locator('#outline').waitFor();
    await page.evaluate(() => {
      globalThis.canvasWrites = 0;
      const seen = new MutationObserver(records => { globalThis.canvasWrites += records.length; });
      for (const selector of ['#nodes', '#edges']) seen.observe(document.querySelector(selector), { childList: true, subtree: true, attributes: true, characterData: true });
    });
    const saved = await current();
    await app.store.action(map.id, { type: 'rename', nodeId: childId, title: 'Renamed while the outline showed', expectedRevision: saved.revision });
    await until(() => document.querySelector('#outline').textContent.includes('Renamed while the outline showed'), undefined, { timeout: 10000 });
    assert.equal(await page.evaluate(() => globalThis.canvasWrites), 0, 'the hidden canvas was not touched');
    await page.locator('[data-view="map"]').click();
    await until(() => [...document.querySelectorAll('#nodes .node')].some(node => node.getAttribute('aria-label').startsWith('Renamed while the outline showed')));
  });
  assert.deepEqual(errors, [], 'browser console and page errors');
  const report = { at: new Date().toISOString(), browser: await browser.version(), executable: option('--browser-executable'), passed, errors, workspace, mode: 'headless; illustrative fixtures; no model invoked' };
  await writeFile(path.join(workspace, 'report.json'), JSON.stringify(report, null, 2));
  console.log(`Browser checks passed. Screenshots and report: ${workspace}`);
} catch (error) {
  console.error(`Browser checks failed. Evidence: ${workspace}`); throw error;
} finally { await browser?.close(); await app.close(); }
