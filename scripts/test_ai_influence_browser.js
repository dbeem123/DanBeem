// Browser checks for /ai-influence/. Run against a repository-root static server:
//   python3 -m http.server 8765 &  node scripts/test_ai_influence_browser.js http://127.0.0.1:8765
// Uses Playwright (PLAYWRIGHT_CHANNEL=chrome|msedge, default bundled chromium). Screenshots go to SHOTS or the OS temp dir.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { chromium } = require('playwright');
const base = process.argv[2] || 'http://127.0.0.1:8765';
const shots = process.env.SHOTS || path.join(os.tmpdir(), 'ai-influence-qa');
const root = path.resolve(__dirname, '..');
const data = JSON.parse(fs.readFileSync(path.join(root, 'ai-influence/data/ai_influence.json')));
let passed = 0;
const ok = (msg) => { passed++; console.log('PASS ' + msg); };

(async () => {
  fs.mkdirSync(shots, { recursive: true });
  const browser = await chromium.launch({ headless: true, ...(process.env.PLAYWRIGHT_CHANNEL ? { channel: process.env.PLAYWRIGHT_CHANNEL } : {}) });
  const errors = [], missing = [];
  try {
    for (const [label, viewport] of [['desktop', { width: 1280, height: 900 }], ['phone', { width: 390, height: 844 }]]) {
      const ctx = await browser.newContext({ viewport, reducedMotion: 'reduce' });
      const page = await ctx.newPage();
      page.setDefaultTimeout(10000);
      page.on('pageerror', e => errors.push(`${label}: ${e.message}`));
      page.on('response', r => { if (r.url().startsWith(base) && r.status() >= 400 && !r.url().endsWith('favicon.ico')) missing.push(r.url()); });
      const go = async (hash) => { await page.goto(`${base}/ai-influence/${hash}`); await page.waitForSelector('#app h1', { state: 'attached' }); };
      const noOverflow = async (where) => {
        const w = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
        assert.ok(w <= 1, `${label} ${where}: horizontal overflow ${w}px`);
      };

      await go('');
      assert.match(await page.locator('h1').first().innerText(), /AI Money & Influence/);
      assert.equal(await page.locator('.grid4 .q').count(), 4);
      await noOverflow('overview');
      await page.screenshot({ path: path.join(shots, `${label}-overview.png`), fullPage: true });
      ok(`${label}: overview renders the four questions`);

      const views = { sources: 'sources', money: 'money', lobbying: 'lobbying', evaluators: 'evaluator_disclosures', harms: 'harms', changes: 'changes' };
      for (const [view, coll] of Object.entries(views)) {
        await go(`#/${view}`);
        assert.equal(await page.locator(`.views a[data-view="${view}"]`).getAttribute('aria-current'), 'page', view);
        if (view !== 'changes') {
          const cards = await page.locator('.list > .card').count();
          assert.ok(cards >= data[coll].length, `${view}: ${cards} cards for ${data[coll].length} records`);
          // every rendered record that is cited shows at least one source link
          if (view !== 'sources') {
            const uncited = await page.locator('.list > .card').evaluateAll(cs => cs.filter(c => !c.querySelector('.cites a[href^="https://"]')).length);
            assert.equal(uncited, 0, `${view}: cards without a citation link`);
          }
        }
        await noOverflow(view);
        await page.screenshot({ path: path.join(shots, `${label}-${view}.png`), fullPage: true });
      }
      ok(`${label}: all list views render every record with citations, no overflow`);

      const caseId = data.cases[0].id;
      await go(`#/cases/${caseId}`);
      assert.match(await page.locator('h1').innerText(), /SB 53/);
      assert.ok(await page.locator('text=Attribution not established').count() >= 1);
      assert.ok(await page.locator('table.tbl tbody tr').count() >= 3);
      await noOverflow('case');
      await page.screenshot({ path: path.join(shots, `${label}-case-sb53.png`), fullPage: true });
      ok(`${label}: SB 53 case study shows versions, timeline and attribution labels`);

      // deep links to every substantive record
      for (const coll of ['money', 'positions', 'evaluator_disclosures', 'harms', 'events', 'sources', 'entities']) {
        for (const r of data[coll]) {
          await go(`#/record/${r.id}`);
          assert.ok(await page.locator(`#${r.id}`).count() === 1, `deep link ${r.id}`);
        }
      }
      await go('#/record/mon-does-not-exist');
      assert.match(await page.locator('h1').innerText(), /Record not found/);
      ok(`${label}: every record has a working deep link; unknown IDs show a not-found page`);

      // filters, URL state, no-results state
      await go('#/money');
      const total = data.money.length;
      const fli = data.money.filter(r => JSON.stringify(r).includes('"ent-fli"')).length;
      await page.selectOption('select[data-k="entity"]', 'ent-fli');
      await page.waitForFunction(n => document.querySelectorAll('.list > .card').length === n, fli);
      assert.match(page.url(), /entity=ent-fli/);
      await page.reload(); await page.waitForSelector('.list');
      assert.equal(await page.locator('.list > .card').count(), fli, 'filter survives reload (shareable URL)');
      await page.locator('[data-k="q"]').fill('zzzz-no-such-thing');
      await page.waitForSelector('.empty');
      assert.match(await page.locator('.empty').innerText(), /No records match/);
      assert.equal(await page.evaluate(() => document.activeElement.dataset.k), 'q', 'focus stays in search while typing');
      await page.screenshot({ path: path.join(shots, `${label}-no-results.png`), fullPage: false });
      await page.locator('.empty [data-clear]').click();
      await page.waitForFunction(n => document.querySelectorAll('.list > .card').length === n, total);
      for (const [k, v, coll] of [['status', 'recommended', 'money'], ['flow_type', 'in_kind', 'money']]) {
        await go(`#/money?${k}=${v}`);
        const want = data[coll].filter(r => r[k] === v).length;
        assert.equal(await page.locator('.list > .card').count(), want || 0, `${k}=${v}`);
        if (!want) assert.equal(await page.locator('.empty').count(), 1);
      }
      await go('#/money?from=2099-01-01');
      assert.equal(await page.locator('.empty').count(), 1, 'date filter excludes everything after today');
      ok(`${label}: filters update the URL, survive reload, and show a clear no-results state`);

      // keyboard: skip link, then tab into the view nav and activate a view with Enter
      await go('');
      await page.keyboard.press('Tab');
      assert.equal(await page.evaluate(() => document.activeElement.className), 'skip');
      await page.keyboard.press('Tab'); await page.keyboard.press('Tab'); await page.keyboard.press('Tab');
      assert.equal(await page.evaluate(() => document.activeElement.dataset.view), 'sources');
      await page.keyboard.press('Enter');
      await page.waitForFunction(() => location.hash === '#/sources');
      await page.waitForFunction(() => document.activeElement && document.activeElement.id === 'main', null, { timeout: 3000 });
      const outline = await page.evaluate(() => { const a = document.querySelector('.views a'); a.focus(); return getComputedStyle(a).outlineStyle; });
      assert.notEqual(outline, 'none', 'visible focus ring');
      ok(`${label}: keyboard reaches the views, navigation moves focus, focus is visible`);

      // downloads exist
      for (const f of ['data/ai_influence.json', 'data/README.md', ...Object.keys(data).filter(k => ['entities', 'sources', 'money', 'lobbying', 'positions', 'evaluator_disclosures', 'harms', 'events', 'changes', 'gaps'].includes(k)).map(k => `data/csv/${k}.csv`)]) {
        const r = await page.request.get(`${base}/ai-influence/${f}`);
        assert.equal(r.status(), 200, f);
      }
      ok(`${label}: JSON, CSV and field-guide downloads are served`);
      await ctx.close();
    }

    // The rest of the site still loads and this section changed none of it.
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const page = await ctx.newPage();
    page.on('pageerror', e => errors.push(`site: ${e.message}`));
    for (const url of ['/', '/legislation/', '/legislation/2027/', '/staffing/']) {
      const r = await page.goto(base + url); assert.equal(r.status(), 200, url);
      await page.waitForLoadState('networkidle');
      assert.equal(await page.locator('a[href^="/ai-influence"]').count(), 0, `${url} has no link into the new section (homepage link is a separate change)`);
    }
    ok('existing site pages load and do not link to /ai-influence/ in this change');
    await ctx.close();
  } finally {
    await browser.close();
  }
  assert.deepEqual(errors, [], 'page errors');
  assert.deepEqual([...new Set(missing)], [], 'missing resources');
  console.log(`\n${passed} browser checks passed. Screenshots: ${shots}`);
})().catch(e => { console.error('FAIL', e); process.exit(1); });
