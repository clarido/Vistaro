/**
 * Tour features beyond play/seek: a link to a step, the call to action at the end, progress in the
 * rail, the measurement stream, and click-through steps the visitor performs. Each browser test
 * builds a tour in-process (tourCommand) from a copy of the basic fixture and drives the real shell
 * in Chromium over http -- the shell reads tours.json with fetch, which file:// refuses.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as http from 'http';
import { chromium, Browser, Page, Frame } from 'playwright';
import { tourCommand, readTourCatalog } from '../src/commands/tour';
import { watchOrphans } from './orphans';

const skip = process.env.SKIP_BROWSER === '1';
const fixture = path.join(__dirname, 'fixtures', 'basic');
const viewerScript = path.join(__dirname, '..', 'saas', 'public', 'v.js');

let work: string;
let screen: string;
before(() => {
    work = fs.mkdtempSync(path.join(os.tmpdir(), 'vistaro-tourfx-'));
    // `tour` records a manifest event into the source dir: never into test/fixtures.
    screen = path.join(work, 'screen');
    fs.cpSync(fixture, screen, { recursive: true });
});
after(() => { if (work) fs.rmSync(work, { recursive: true, force: true }); });

function writeCatalog(name: string, catalog: any): string {
    const file = path.join(work, `${name}.catalog.json`);
    fs.writeFileSync(file, JSON.stringify(catalog, null, 2), 'utf8');
    return file;
}

/**
 * Build quietly: the build's own console output is not what these tests are about. `tour` reports a
 * failed scenario through process.exitCode, which the test runner ALSO sets when any earlier test
 * fails -- so the code is cleared for the build and restored after, and only this build's own
 * failure fails this assert. (Read as-is, one red test anywhere above turned every later build red.)
 */
async function build(file: string, options: { embed?: boolean } = {}): Promise<void> {
    const log = console.log, err = console.error;
    const earlier = process.exitCode;
    process.exitCode = 0;
    let mine: typeof process.exitCode;
    console.log = () => {}; console.error = () => {};
    try { await tourCommand(file, options); } finally {
        console.log = log; console.error = err;
        mine = process.exitCode;
        process.exitCode = earlier;
    }
    assert.ok(!mine, `tour ${path.basename(file)} built without failures`);
}

const basic = (extra: any = {}) => ({ slug: 'basic', dir: screen, label: 'Basic', ...extra });
const second = (extra: any = {}) => ({ slug: 'second', dir: screen, label: 'Second', ...extra });

const TYPES: Record<string, string> = { '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json' };

/**
 * One server for several built tours (`/<key>/...` -> roots[key]) plus extra files, and a beacon
 * collector: every POST is parsed and kept, in arrival order.
 */
async function serve(roots: Record<string, string>, extra: Record<string, string> = {}) {
    const posts: any[] = [];
    const server = http.createServer((req, res) => {
        const url = decodeURIComponent((req.url || '/').split('?')[0]);
        if (req.method === 'POST') {
            let body = '';
            req.on('data', c => { body += c; });
            req.on('end', () => { try { posts.push({ path: url, body: JSON.parse(body) }); } catch { posts.push({ path: url, body }); } res.writeHead(204); res.end(); });
            return;
        }
        if (extra[url]) { res.writeHead(200, { 'content-type': TYPES[path.extname(extra[url])] || 'text/html' }); res.end(fs.readFileSync(extra[url])); return; }
        const [key, ...rest] = url.replace(/^\/+/, '').split('/');
        const base = roots[key];
        const full = base ? path.join(base, rest.join('/') || 'index.html') : '';
        if (!base || !full.startsWith(base) || !fs.existsSync(full) || fs.statSync(full).isDirectory()) { res.writeHead(404); res.end(); return; }
        res.writeHead(200, { 'content-type': TYPES[path.extname(full)] || 'text/html' });
        res.end(fs.readFileSync(full));
    });
    await new Promise<void>(r => server.listen(0, '127.0.0.1', r));
    const port = (server.address() as any).port;
    return { port, posts, url: (p: string) => `http://127.0.0.1:${port}${p}`, close: () => new Promise<void>(r => server.close(() => r())) };
}

/** The scenario page inside the shell, once its bridge has booted. */
async function scenarioFrame(page: Page, slug: string): Promise<Frame> {
    for (let i = 0; i < 200; i++) {
        const f = page.frames().find(fr => fr.url().includes(`/scenarios/${slug}/`));
        if (f && await f.evaluate(() => !!(window as any).__tour).catch(() => false)) return f;
        await page.waitForTimeout(50);
    }
    throw new Error(`scenario frame ${slug} never booted`);
}

const bridge = (f: Frame) => f.evaluate(() => (window as any).__tour.state());

async function waitBridge(f: Frame, what: string, ok: (s: any) => boolean, ms = 20000): Promise<any> {
    const until = Date.now() + ms;
    let s: any;
    while (Date.now() < until) {
        s = await bridge(f);
        if (ok(s)) return s;
        await new Promise(r => setTimeout(r, 50));
    }
    throw new Error(`bridge never reached: ${what} (last ${JSON.stringify(s)})`);
}

/** A fresh document load: goto to the same path with another hash would only fire hashchange. */
async function open(page: Page, url: string): Promise<void> {
    await page.goto('about:blank');
    await page.goto(url);
}

/** Reduced motion makes every step instant (the bridge honours it), so a scenario ends in seconds. */
async function newPage(browser: Browser, viewport = { width: 1400, height: 900 }): Promise<Page> {
    return (await browser.newContext({ viewport, reducedMotion: 'reduce' })).newPage();
}

// ---- catalog --------------------------------------------------------------------------------

test('the new catalog keys are validated in one run, each problem named where it sits', () => {
    fs.mkdirSync(path.join(work, 'notjs'), { recursive: true });
    fs.writeFileSync(path.join(work, 'notjs', 'track.txt'), 'x', 'utf8');
    const file = writeCatalog('badkeys', {
        cta: { label: '', url: 'javascript:alert(1)', target: 'parent' },
        analytics: { beacon: 'javascript:void 0', scripts: ['../outside.js', 'notjs/track.txt', 'missing.js'] },
        rail: { progress: 'yes' },
        defaults: { interactive: 1 },
        scenarios: [basic({ cta: 'Buy', interactive: 'true' }), second({ cta: false })],
    });
    let message = '';
    try { readTourCatalog(file); } catch (e: any) { message = e.message; }
    for (const expected of [
        'catalog: cta.label must be a non-empty string',
        'catalog: cta.url must be an http(s) or relative address (got "javascript:alert(1)")',
        'catalog: cta.target must be "top" or "blank"',
        'analytics.beacon must be an http(s) URL or an absolute path',
        "analytics.scripts: ../outside.js is outside the catalog's directory",
        'analytics.scripts: notjs/track.txt is not a .js file',
        'analytics.scripts: missing.js not found',
        'rail.progress must be true or false',
        'defaults.interactive must be true or false',
        'scenario "basic": "cta" must be { "label": "...", "url": "..." } or false',
        'scenario "basic": "interactive" must be true or false',
    ]) assert.ok(message.includes(expected), `names: ${expected}\n--- got:\n${message}`);
    // `cta: false` is the documented way to withdraw the tour-wide CTA from one scenario.
    assert.ok(!message.includes('scenario "second"'), 'cta: false on a scenario is accepted');
    // ...but it means nothing tour-wide, where it is refused.
    assert.throws(() => readTourCatalog(writeCatalog('ctafalse', { cta: false, scenarios: [basic()] })), /catalog: "cta" must be/);
});

test('a catalog without the new keys builds as before; with them, tours.json, pages and scripts carry them', async () => {
    const plainOut = path.join(work, 'plain-out');
    await build(writeCatalog('plain', { outputDir: plainOut, scenarios: [basic()] }));
    const plain = JSON.parse(fs.readFileSync(path.join(plainOut, 'tours.json'), 'utf8'));
    assert.deepEqual(Object.keys(plain), ['version', 'generatedAt', 'product', 'rail', 'groups', 'scenarios'], 'no new top-level key appears');
    assert.deepEqual(Object.keys(plain.scenarios[0]), ['slug', 'label', 'blurb', 'devices', 'variants'], 'no new scenario key appears');
    assert.ok(!fs.readFileSync(path.join(plainOut, 'index.html'), 'utf8').includes('"cta":true'));
    const plainPage = fs.readFileSync(path.join(plainOut, 'scenarios', 'basic', 'index-desktop.html'), 'utf8');
    assert.ok(!plainPage.includes('"interactive":true'), 'a watched scenario page carries no click-through flag');
    assert.ok(!fs.existsSync(path.join(plainOut, 'analytics')));

    fs.mkdirSync(path.join(work, 'track'), { recursive: true });
    fs.writeFileSync(path.join(work, 'track', 'spy.js'), 'window.__spy = true;', 'utf8');
    const out = path.join(work, 'keys-out');
    const cta = { label: 'Start', url: 'https://example.com/start' };
    const withKeys = {
        outputDir: out, cta, rail: { progress: false },
        analytics: { beacon: 'https://collect.example.com/e', scripts: ['track/spy.js'] },
        scenarios: [basic({ interactive: true }), second({ cta: false })],
    };
    await build(writeCatalog('keys', withKeys));
    const tours = JSON.parse(fs.readFileSync(path.join(out, 'tours.json'), 'utf8'));
    assert.deepEqual(tours.cta, cta);
    assert.deepEqual(tours.analytics, { beacon: 'https://collect.example.com/e' }, 'only the beacon travels; the scripts are loaded by the page');
    assert.equal(tours.rail.progress, false);
    assert.equal(tours.scenarios[0].interactive, true);
    assert.equal(tours.scenarios[1].cta, false);
    const shell = fs.readFileSync(path.join(out, 'index.html'), 'utf8');
    assert.ok(shell.includes('"cta":true'), 'the chrome island tells Cloud the shell draws its own CTA');
    assert.ok(shell.includes('<script src="app.js"></script>\n  <script src="analytics/track/spy.js"></script>'), 'the script loads after the shell');
    assert.equal(fs.readFileSync(path.join(out, 'analytics', 'track', 'spy.js'), 'utf8'), 'window.__spy = true;');
    const page = fs.readFileSync(path.join(out, 'scenarios', 'basic', 'index-desktop.html'), 'utf8');
    assert.ok(page.includes('"interactive":true'), 'the click-through flag reaches the bridge');
    assert.match(page, /"cursor":"none"/, 'click-through hides the fake cursor: the visitor has their own');

    // A script dropped from the catalog stops being served and loaded.
    await build(writeCatalog('keys', { ...withKeys, analytics: { beacon: withKeys.analytics.beacon } }));
    assert.ok(!fs.existsSync(path.join(out, 'analytics')), 'the analytics folder is rebuilt from the catalog');
    assert.ok(!fs.readFileSync(path.join(out, 'index.html'), 'utf8').includes('analytics/'));
});

// ---- the transport --------------------------------------------------------------------------

test('the transport buttons work: next, previous and start-over move the tour (they were labelled but unwired)', { skip }, async (t) => {
    watchOrphans(t);
    // Regression: 4fbce5c replaced the three onclick lines with the code that localizes their
    // titles, so restart, previous and next were drawn, enabled and did nothing on click.
    const out = path.join(work, 'transport-out');
    await build(writeCatalog('transport', { outputDir: out, scenarios: [basic()] }));
    const srv = await serve({ t: out });
    let browser: Browser | undefined;
    try {
        browser = await chromium.launch({ headless: true });
        const page = await newPage(browser);
        await page.goto(srv.url('/t/index.html#basic/name'));
        const f = await scenarioFrame(page, 'basic');
        await waitBridge(f, 'landed on "name"', x => x.index === 2 && !x.busy);
        await page.click('#btn-next');
        await waitBridge(f, 'next: chapter 4', x => x.index === 3 && !x.busy);
        await page.click('#btn-prev');
        await waitBridge(f, 'previous: back to chapter 3', x => x.index === 2 && !x.busy);
        await page.click('#btn-restart');
        await waitBridge(f, 'start over: from the first step, playing', x => x.playing && x.index <= 1);
    } finally {
        if (browser) await browser.close();
        await srv.close();
    }
});

// ---- a link to a step -----------------------------------------------------------------------

test('a link names a step: #slug/<id> and #slug/<n> land on it, the address follows the tour, and the element takes step=', { skip }, async (t) => {
    watchOrphans(t);
    const out = path.join(work, 'link-out');
    await build(writeCatalog('link', { outputDir: out, scenarios: [basic()] }), { embed: true });
    fs.writeFileSync(path.join(out, 'host.html'), `<!doctype html><meta charset="utf-8"><title>host</title>
<vistaro-tour id="t" src="./" scenario="basic" step="notice"></vistaro-tour>
<script type="module" src="vistaro-tour.js"></script>`, 'utf8');
    const srv = await serve({ t: out });
    let browser: Browser | undefined;
    try {
        browser = await chromium.launch({ headless: true });
        const page = await newPage(browser);
        const warnings: string[] = [];
        page.on('console', m => { if (m.type() === 'warning') warnings.push(m.text()); });

        // By id. The basic timeline's "name" step is index 2 (0-based in the bridge), chapter 3.
        await page.goto(srv.url('/t/index.html#basic/name'));
        let f = await scenarioFrame(page, 'basic');
        let s = await waitBridge(f, 'landed on "name"', x => x.index === 2 && !x.busy);
        assert.equal(s.playing, false, 'a link lands on the step and waits; it does not run the tour');
        await page.waitForFunction(() => document.querySelectorAll('.tick')[2]?.getAttribute('aria-current') === 'step', null, { timeout: 10000 });
        assert.equal(await page.evaluate(() => location.hash), '#basic/name');

        // By number, through a hash change on the same scenario (no reload).
        const historyBefore = await page.evaluate(() => history.length);
        await page.evaluate(() => { location.hash = '#basic/2'; });
        await waitBridge(f, 'moved to chapter 2 ("open")', x => x.index === 1 && !x.busy);
        // The address names the step by id once the shell has it, whatever form the link used.
        await page.waitForFunction(() => location.hash === '#basic/open', null, { timeout: 10000 });

        // Playing keeps the address on the step on screen, without a history entry per step.
        const lengthAtPlay = await page.evaluate(() => history.length);
        await page.click('#btn-play');
        await page.waitForFunction(() => location.hash === '#basic/name', null, { timeout: 20000 });
        await page.click('#btn-play');
        assert.equal(await page.evaluate(() => history.length), lengthAtPlay, 'replaceState, not one entry per step: Back still leaves the tour');
        assert.ok(lengthAtPlay <= historyBefore + 1);

        // Copy link: the menu's last item puts the step's address on the clipboard.
        await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
        await page.click('#btn-steps');
        await page.click('#steps-menu .menu-item.share');
        await page.waitForFunction(() => document.querySelector('#steps-menu .share')?.textContent === 'Link copied', null, { timeout: 5000 });
        assert.equal(await page.evaluate(() => navigator.clipboard.readText()), await page.evaluate(() => location.href));

        // An unknown step: the scenario still opens, at rest, and the console names the bad id.
        await open(page, srv.url('/t/index.html#basic/nope'));
        f = await scenarioFrame(page, 'basic');
        await page.waitForFunction(() => document.body.classList.contains('is-ready'), null, { timeout: 10000 });
        s = await bridge(f);
        assert.equal(s.index, -1, 'nothing was played for a step that does not exist');
        assert.ok(warnings.some(w => w.includes('no step "nope"')), `the bad id is named (${warnings.join(' | ')})`);

        // The element: step="notice" (index 5) is where the embed opens.
        await page.goto(srv.url('/t/host.html'));
        const embed = await scenarioFrame(page, 'basic');
        await waitBridge(embed, 'embed opened on "notice"', x => x.index === 5 && !x.busy);
    } finally {
        if (browser) await browser.close();
        await srv.close();
    }
});

// ---- the call to action ---------------------------------------------------------------------

test('the scenario ends on its call to action: overrides, withdrawal, embeds, and the tourcta event', { skip }, async (t) => {
    watchOrphans(t);
    const out = path.join(work, 'cta-out');
    await build(writeCatalog('cta', {
        outputDir: out,
        cta: { label: 'Start your trial', url: 'https://example.com/trial' },
        scenarios: [basic({ cta: { label: 'See pricing', url: '/pricing', target: 'blank' } }), second(), { slug: 'third', dir: screen, label: 'Third', cta: false }],
    }), { embed: true });
    fs.writeFileSync(path.join(out, 'host.html'), `<!doctype html><meta charset="utf-8"><title>host</title>
<vistaro-tour id="t" src="./" scenario="second"></vistaro-tour>
<script type="module" src="vistaro-tour.js"></script>
<script>window.__cta = []; var t = document.getElementById('t'); t.addEventListener('tourcta', e => window.__cta.push(e.detail.url)); customElements.whenDefined('vistaro-tour').then(() => t.play());</script>`, 'utf8');
    const srv = await serve({ t: out });
    let browser: Browser | undefined;
    try {
        browser = await chromium.launch({ headless: true });
        const page = await newPage(browser);
        const ctaAtEnd = async (slug: string) => {
            await open(page, srv.url(`/t/index.html#${slug}`));
            await scenarioFrame(page, slug);
            await page.waitForFunction(() => document.body.classList.contains('is-ready'), null, { timeout: 10000 });
            await page.click('#play-big');
            await page.waitForFunction(() => !!document.querySelector('#cap-next .link-next'), null, { timeout: 30000 });
            return page.evaluate(() => {
                const a = document.querySelector('#cap-next .cta');
                return a ? { text: a.textContent, href: a.getAttribute('href'), target: a.getAttribute('target'), rel: a.getAttribute('rel'), first: a === document.querySelector('#cap-next')!.firstElementChild } : null;
            });
        };
        assert.deepEqual(await ctaAtEnd('basic'), { text: 'See pricing', href: '/pricing', target: '_blank', rel: 'noopener', first: true }, 'the scenario override wins, target included');
        assert.deepEqual(await ctaAtEnd('second'), { text: 'Start your trial', href: 'https://example.com/trial', target: '_top', rel: null, first: true }, 'the tour-wide CTA, leaving the tour by default');
        assert.equal(await ctaAtEnd('third'), null, 'cta: false withdraws it; the next-scenario offer remains');

        // An embed used to end on nothing; it now offers the CTA, in a new tab, and the host hears it.
        await page.goto(srv.url('/t/host.html'));
        let frame: Frame | undefined;
        for (let i = 0; i < 200 && !frame; i++) {
            frame = page.frames().find(f => f.url().includes('embed-second-desktop.html'));
            if (!frame) await page.waitForTimeout(50);
        }
        assert.ok(frame, 'the embed page loaded');
        await frame.waitForSelector('#cap-next .cta', { timeout: 30000 });
        const embedCta = await frame.evaluate(() => {
            const a = document.querySelector('#cap-next .cta')!;
            // Keep the test page where it is: the default action is not what is under test.
            document.addEventListener('click', e => e.preventDefault(), { capture: true });
            (a as HTMLElement).click();
            return { target: a.getAttribute('target'), rel: a.getAttribute('rel') };
        });
        assert.deepEqual(embedCta, { target: '_blank', rel: 'noopener' });
        await page.waitForFunction(() => (window as any).__cta.length === 1, null, { timeout: 5000 });
        assert.deepEqual(await page.evaluate(() => (window as any).__cta), ['https://example.com/trial']);
    } finally {
        if (browser) await browser.close();
        await srv.close();
    }
});

test("Vistaro Cloud's viewer script stands down for a shell CTA, and still counts its clicks", { skip }, async (t) => {
    watchOrphans(t);
    const withCta = path.join(work, 'cloud-cta-out');
    const withoutCta = path.join(work, 'cloud-plain-out');
    await build(writeCatalog('cloudcta', { outputDir: withCta, cta: { label: 'Shell CTA', url: 'https://example.com/a' }, scenarios: [basic()] }));
    await build(writeCatalog('cloudplain', { outputDir: withoutCta, scenarios: [basic()] }));
    // What Cloud does to every page it serves (saas/lib/cloud/content.js): its config, then v.js.
    for (const dir of [withCta, withoutCta]) {
        const file = path.join(dir, 'index.html');
        const cfg = { p: 'proj1', r: 1, track: true, kind: 'tour', cta: { label: 'Cloud CTA', url: 'https://example.com/cloud' } };
        fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace('</body>', `<script>window.__vistaro=${JSON.stringify(cfg)};</script><script src="/_v/v.js" async></script>\n</body>`), 'utf8');
    }
    const srv = await serve({ a: withCta, b: withoutCta }, { '/_v/v.js': viewerScript });
    let browser: Browser | undefined;
    try {
        browser = await chromium.launch({ headless: true });
        const page = await newPage(browser);

        // Control: a shell with no CTA of its own keeps Cloud's floating one.
        await page.goto(srv.url('/b/index.html'));
        await page.waitForSelector('.vst-cta', { timeout: 10000 });

        await page.goto(srv.url('/a/index.html'));
        await scenarioFrame(page, 'basic');
        await page.waitForFunction(() => document.body.classList.contains('is-ready'), null, { timeout: 10000 });
        await page.waitForTimeout(300);   // v.js is async: give it time to (not) draw
        assert.equal(await page.evaluate(() => !!document.querySelector('.vst-cta')), false, 'one CTA on the page, not two');
        await page.click('#play-big');
        await page.waitForSelector('#cap-next .cta', { timeout: 30000 });
        await page.evaluate(() => {
            document.addEventListener('click', e => e.preventDefault(), { capture: true });
            (document.querySelector('#cap-next .cta') as HTMLElement).click();
        });
        await page.waitForFunction(() => true, null, { timeout: 100 });
        const until = Date.now() + 5000;
        while (Date.now() < until && !srv.posts.some(p => p.path === '/_v/e' && p.body.t === 'cta')) await page.waitForTimeout(50);
        assert.ok(srv.posts.some(p => p.path === '/_v/e' && p.body.t === 'cta' && p.body.p === 'proj1'), 'the shell CTA click reaches Cloud as a cta event');
    } finally {
        if (browser) await browser.close();
        await srv.close();
    }
});

// ---- progress -------------------------------------------------------------------------------

test('a finished scenario is ticked in the rail after a reload, per tour, and only when progress is on', { skip }, async (t) => {
    watchOrphans(t);
    const a = path.join(work, 'prog-a'), b = path.join(work, 'prog-b'), off = path.join(work, 'prog-off');
    await build(writeCatalog('proga', { outputDir: a, scenarios: [basic(), second()] }));
    await build(writeCatalog('progb', { outputDir: b, scenarios: [basic(), second()] }));
    await build(writeCatalog('progoff', { outputDir: off, rail: { progress: false }, scenarios: [basic(), second()] }));
    const srv = await serve({ a, b, off });
    let browser: Browser | undefined;
    try {
        browser = await chromium.launch({ headless: true });
        const page = await newPage(browser);
        const finish = async (root: string) => {
            await open(page, srv.url(`/${root}/index.html#basic`));
            await scenarioFrame(page, 'basic');
            await page.waitForFunction(() => document.body.classList.contains('is-ready'), null, { timeout: 10000 });
            await page.click('#play-big');
            await page.waitForFunction(() => !!document.querySelector('#cap-next .link-next'), null, { timeout: 30000 });
        };
        const marks = () => page.evaluate(() => ({
            done: Array.from(document.querySelectorAll('.card.done')).map(c => (c as HTMLElement).dataset.slug),
            sr: Array.from(document.querySelectorAll('.card .check .sr')).map(c => c.textContent),
            line: document.getElementById('rail-progress')?.hidden === false ? document.getElementById('rail-progress')!.textContent : null,
        }));

        // Half-way is not finished: a scenario counts on its end, not on its first step.
        await open(page, srv.url('/a/index.html#basic'));
        await scenarioFrame(page, 'basic');
        await page.waitForFunction(() => document.body.classList.contains('is-ready'), null, { timeout: 10000 });
        await page.click('#play-big');
        await page.waitForFunction(() => location.hash === '#basic/name', null, { timeout: 20000 });
        await page.click('#btn-play');
        await page.reload();
        await page.waitForSelector('.card');
        assert.deepEqual((await marks()).done, [], 'a scenario left half-way is not ticked');

        await finish('a');
        await page.reload();
        await page.waitForSelector('.card');
        await page.waitForFunction(() => !!document.querySelector('.card.done'), null, { timeout: 5000 });
        assert.deepEqual(await marks(), { done: ['basic'], sr: ['Completed'], line: '1 of 2 completed' });

        // Another tour on the same origin keeps its own list.
        await open(page, srv.url('/b/index.html'));
        await page.waitForSelector('.card');
        assert.deepEqual((await marks()).done, [], 'tour b does not inherit tour a\'s marks');

        // progress: false writes nothing and draws nothing.
        await finish('off');
        const stored = await page.evaluate(() => Object.keys(localStorage).filter(k => k.includes('/off/')));
        assert.deepEqual(stored, [], 'nothing is stored for a tour that turned progress off');
        await page.reload();
        await page.waitForSelector('.card');
        assert.deepEqual(await marks(), { done: [], sr: [], line: null });
    } finally {
        if (browser) await browser.close();
        await srv.close();
    }
});

// ---- measurement ----------------------------------------------------------------------------

test('every tour event reaches the beacon and the window event once, in order, and steps aside under Cloud', { skip }, async (t) => {
    watchOrphans(t);
    fs.mkdirSync(path.join(work, 'spy'), { recursive: true });
    fs.writeFileSync(path.join(work, 'spy', 'seen.js'),
        `window.__seen = []; addEventListener('vistaro:tour', function (e) { window.__seen.push(e.detail); });`, 'utf8');
    const out = path.join(work, 'track-out');
    await build(writeCatalog('track', {
        outputDir: out, cta: { label: 'Go', url: 'https://example.com/go' },
        analytics: { beacon: '/collect', scripts: ['spy/seen.js'] },
        scenarios: [basic()],
    }));
    const srv = await serve({ t: out });
    let browser: Browser | undefined;
    try {
        browser = await chromium.launch({ headless: true });
        const page = await newPage(browser);
        await page.goto(srv.url('/t/index.html'));
        await scenarioFrame(page, 'basic');
        await page.waitForFunction(() => document.body.classList.contains('is-ready'), null, { timeout: 10000 });
        await page.click('#play-big');
        await page.waitForSelector('#cap-next .cta', { timeout: 30000 });
        // Seeking back and replaying must not count those steps or the completion again.
        await page.click('.tick >> nth=1');
        await page.waitForTimeout(400);
        await page.click('#btn-play');
        await page.waitForSelector('#cap-next .cta', { timeout: 30000 });
        await page.evaluate(() => {
            document.addEventListener('click', e => e.preventDefault(), { capture: true });
            (document.querySelector('#cap-next .cta') as HTMLElement).click();
        });

        const chapters = 9;
        const expected = ['view', 'scenario', ...Array(chapters).fill('step'), 'complete', 'cta'];
        const seen = await page.evaluate(() => (window as any).__seen);
        assert.deepEqual(seen.map((e: any) => e.t), expected, 'the window event: each arrival once, in order');
        assert.deepEqual(seen.filter((e: any) => e.t === 'step').map((e: any) => e.n), [0, 1, 2, 3, 4, 5, 6, 7, 8]);
        assert.equal(seen.find((e: any) => e.t === 'step' && e.n === 2).id, 'name', 'a step event names its step');
        assert.ok(seen.every((e: any) => e.t === 'view' || e.sc === 'basic'), 'every scenario event carries the slug');
        assert.equal(new Set(seen.map((e: any) => e.s)).size, 1, 'one visit, one session id');
        assert.equal(seen.find((e: any) => e.t === 'cta').url, 'https://example.com/go');

        const until = Date.now() + 5000;
        while (Date.now() < until && srv.posts.length < expected.length) await page.waitForTimeout(50);
        assert.deepEqual(srv.posts.map(p => p.path), Array(expected.length).fill('/collect'));
        // Beacons may land out of order (separate requests), so the bodies are compared as a set.
        const key = (e: any) => JSON.stringify(e);
        assert.deepEqual(srv.posts.map(p => key(p.body)).sort(), seen.map(key).sort(), 'the beacon carries exactly what the window event did');

        // Leaving the page sends `leave`, with the time spent.
        await page.goto('about:blank');
        const leftBy = Date.now() + 5000;
        while (Date.now() < leftBy && !srv.posts.some(p => p.body.t === 'leave')) await new Promise(r => setTimeout(r, 50));
        const leave = srv.posts.find(p => p.body.t === 'leave');
        assert.ok(leave && leave.body.d > 0, 'leave carries the dwell');

        // Under Cloud (its config on the page) the shell sends nothing itself; the window event stays.
        const cloud = await newPage(browser);
        await cloud.addInitScript(() => { if (window === window.top) (window as any).__vistaro = { p: 'proj1' }; });
        const before = srv.posts.length;
        await cloud.goto(srv.url('/t/index.html'));
        await scenarioFrame(cloud, 'basic');
        await cloud.waitForFunction(() => (window as any).__seen?.some((e: any) => e.t === 'scenario'), null, { timeout: 10000 });
        await cloud.waitForTimeout(500);
        assert.equal(srv.posts.length, before, 'Cloud measures this page already: no second stream');
    } finally {
        if (browser) await browser.close();
        await srv.close();
    }
});

// ---- click-through --------------------------------------------------------------------------

/** The on-screen box of a selector inside the scenario, read through the scaled frame. */
async function targetBox(page: Page, selector: string) {
    return page.evaluate((sel) => {
        const f = document.querySelector('.screen iframe') as HTMLIFrameElement;
        const fr = f.getBoundingClientRect();
        const r = f.contentDocument!.querySelector(sel)!.getBoundingClientRect();
        // f.width is the attribute (a string); the authored width is the frame's own layout width.
        const k = fr.width / f.offsetWidth;
        return { cx: fr.left + (r.left + r.width / 2) * k, cy: fr.top + (r.top + r.height / 2) * k };
    }, selector);
}
const hotspotBox = (page: Page) => page.$eval('#hotspot', e => {
    const r = e.getBoundingClientRect();
    return { cx: r.left + r.width / 2, cy: r.top + r.height / 2, w: r.width, h: r.height, hidden: (e as HTMLElement).hidden, label: e.getAttribute('aria-label') };
});

test('click-through holds each step for the visitor: one real click performs it once, a miss does not, Enter does', { skip }, async (t) => {
    watchOrphans(t);
    const out = path.join(work, 'click-out');
    await build(writeCatalog('click', { outputDir: out, scenarios: [basic({ interactive: true })] }));
    const srv = await serve({ t: out });
    let browser: Browser | undefined;
    try {
        browser = await chromium.launch({ headless: true });
        const page = await newPage(browser);
        await page.goto(srv.url('/t/index.html'));
        const f = await scenarioFrame(page, 'basic');
        await page.waitForFunction(() => document.body.classList.contains('is-ready'), null, { timeout: 10000 });
        await page.click('#play-big');

        // 1. The click step parks: spotlight on, nothing clicked, the hotspot on the button.
        let s = await waitBridge(f, 'waiting at "open"', x => x.waiting && x.index === 1);
        assert.equal(s.playing, true);
        assert.equal(await f.evaluate(() => document.body.getAttribute('data-clicks')), null, 'the tour did not click for the visitor');
        let hs = await hotspotBox(page);
        let tg = await targetBox(page, '#btn');
        assert.equal(hs.hidden, false);
        assert.equal(hs.label, 'Do this step: Open the panel', 'the hotspot is named after the step');
        assert.ok(Math.abs(hs.cx - tg.cx) <= 1.5 && Math.abs(hs.cy - tg.cy) <= 1.5, `centred on the target (${JSON.stringify({ hs, tg })})`);
        assert.ok(hs.w >= 44 && hs.h >= 44, 'never smaller than a touch target');
        assert.equal(await page.evaluate(() => document.activeElement?.id), 'hotspot', 'keyboard users land on it');

        // The hotspot follows the canvas when the window changes size.
        await page.setViewportSize({ width: 1100, height: 900 });
        await page.waitForTimeout(150);
        hs = await hotspotBox(page);
        tg = await targetBox(page, '#btn');
        assert.ok(Math.abs(hs.cx - tg.cx) <= 1.5 && Math.abs(hs.cy - tg.cy) <= 1.5, `still on the target after a resize (${JSON.stringify({ hs, tg })})`);

        // A real mouse click on it performs the step once: the page's own handlers run.
        await page.mouse.click(hs.cx, hs.cy);
        s = await waitBridge(f, 'waiting at "name"', x => x.waiting && x.index === 2);
        assert.equal(await f.evaluate(() => document.body.getAttribute('data-clicks')), '1', 'exactly one click reached the page');
        assert.equal(await f.evaluate(() => document.body.getAttribute('data-listener')), 'fired', 'addEventListener handlers ran too');

        // 2. A click beside the hotspot is a miss: no step, no pause, a nudge.
        const stage = await page.$eval('#stage', e => { const r = e.getBoundingClientRect(); return { x: r.right - 20, y: r.bottom - 20 }; });
        await page.mouse.click(stage.x, stage.y);
        await page.waitForTimeout(600);
        s = await bridge(f);
        assert.deepEqual([s.index, s.waiting, s.playing], [2, true, true], 'still waiting at the same step, still running');
        assert.equal(await f.evaluate(() => (document.querySelector('#field') as HTMLInputElement).value), '');
        assert.equal(await page.$eval('#hotspot', e => e.classList.contains('nudge')), true);

        // 3. Enter on the focused hotspot performs it, like a click.
        await page.focus('#hotspot');
        await page.keyboard.press('Enter');
        await waitBridge(f, 'past "name"', x => x.index > 2);
        assert.equal(await f.evaluate(() => (document.querySelector('#field') as HTMLInputElement).value), 'Ada');
        // Choreography with no pointer target (camera, highlight, fade, screen) runs by itself.
        s = await waitBridge(f, 'waiting at the last type step', x => x.waiting && x.index === 8);
        assert.equal(await page.evaluate(() => (document.querySelector('#hotspot') as HTMLElement).hidden), false);

        // A raw `next` reaching the bridge while it is parked performs the step. The shell sends `act`
        // itself, but a `next` can land in the instant between the bridge parking and the shell hearing
        // `waiting`. On the last step a seek would clamp back onto the same step and park it again, so
        // the tour could never end.
        await page.evaluate(() => (document.querySelector('.screen iframe') as HTMLIFrameElement).contentWindow!.postMessage({ source: 'vistaro-tour', type: 'next' }, '*'));
        await page.waitForFunction(() => /Watch again/.test(document.querySelector('#cap-next')?.textContent || ''), null, { timeout: 10000 });
        assert.equal(await f.evaluate(() => document.querySelector('#caret')!.textContent), 'done', 'the last step was performed, and the scenario ended');
    } finally {
        if (browser) await browser.close();
        await srv.close();
    }
});

test('click-through: Next performs the parked step, a seek back clears it, "Play it for me" finishes, and watched tours never wait', { skip }, async (t) => {
    watchOrphans(t);
    const out = path.join(work, 'click2-out');
    await build(writeCatalog('click2', { outputDir: out, scenarios: [basic({ interactive: true }), second()] }), { embed: true });
    fs.writeFileSync(path.join(out, 'host.html'), `<!doctype html><meta charset="utf-8"><title>host</title>
<vistaro-tour id="t" src="./" scenario="basic"></vistaro-tour>
<script type="module" src="vistaro-tour.js"></script>
<script>window.__steps = []; var t = document.getElementById('t'); t.addEventListener('tourstep', e => window.__steps.push(e.detail)); customElements.whenDefined('vistaro-tour').then(() => t.play());</script>`, 'utf8');
    const srv = await serve({ t: out });
    let browser: Browser | undefined;
    try {
        browser = await chromium.launch({ headless: true });
        const page = await newPage(browser);
        await page.goto(srv.url('/t/index.html#basic'));
        let f = await scenarioFrame(page, 'basic');
        await page.waitForFunction(() => document.body.classList.contains('is-ready'), null, { timeout: 10000 });
        await page.click('#play-big');
        await waitBridge(f, 'waiting at "open"', x => x.waiting && x.index === 1);

        // Next (and the right arrow) performs the parked step instead of skipping it.
        await page.click('#btn-next');
        await waitBridge(f, 'waiting at "name"', x => x.waiting && x.index === 2);
        assert.equal(await f.evaluate(() => document.body.getAttribute('data-clicks')), '1');
        await page.keyboard.press('ArrowRight');
        await waitBridge(f, 'past "name"', x => x.index > 2);
        assert.equal(await f.evaluate(() => (document.querySelector('#field') as HTMLInputElement).value), 'Ada');

        // A seek back past the typing: the field is empty again and the step waits again.
        await page.click('.tick >> nth=2');
        await waitBridge(f, 'waiting at "name" again', x => x.waiting && x.index === 2);
        assert.equal(await f.evaluate(() => (document.querySelector('#field') as HTMLInputElement).value), '', 'the replay restored the page; nothing was typed for the visitor');

        // Pause while parked, then play: the same step waits again (it is not skipped).
        await page.click('#btn-play');
        const paused = await waitBridge(f, 'paused', x => !x.playing);
        assert.equal(paused.waiting, false, 'a paused tour shows no hotspot');
        assert.equal(await page.$eval('#hotspot', e => (e as HTMLElement).hidden), true);
        await page.click('#btn-play');
        await waitBridge(f, 'waiting at "name" after resume', x => x.waiting && x.index === 2);

        // "Play it for me" hands the rest over: no more waits, through to the end.
        await page.click('#cap-next .link-next');
        await page.waitForFunction(() => /Next scenario/.test(document.querySelector('#cap-next')?.textContent || ''), null, { timeout: 30000 });
        assert.equal(await f.evaluate(() => (document.querySelector('#field') as HTMLInputElement).value), 'Ada', 'the handed-over steps ran');

        // A watched scenario (the studio's shape: no flag) never parks.
        await page.click('#cap-next .link-next');
        f = await scenarioFrame(page, 'second');
        let parked = false;
        const until = Date.now() + 30000;
        while (Date.now() < until) {
            const st = await bridge(f);
            if (st.waiting) parked = true;
            if (await page.evaluate(() => !!document.querySelector('#cap-next .link-next'))) break;
            await page.waitForTimeout(40);
        }
        assert.equal(parked, false, 'a scenario without "interactive" plays straight through');
        assert.equal(await f.evaluate(() => document.body.getAttribute('data-clicks')), '1', 'and clicks for the visitor, as before');

        // The element's tourstep says when the embed is waiting on the visitor.
        await page.goto(srv.url('/t/host.html'));
        await page.waitForFunction(() => (window as any).__steps.some((d: any) => d.waiting === true), null, { timeout: 20000 });
    } finally {
        if (browser) await browser.close();
        await srv.close();
    }
});

// ---- review findings ------------------------------------------------------------------------

test("the build never deletes what it did not write; analytics reach embeds; a CTA url is kept as validated; scripts stay inside the catalog", async () => {
    const out = path.join(work, 'safe-out');
    // A site folder the tour is written into may already have its own analytics/ (a real site's
    // tag): an older catalog with no "analytics" key must leave it alone.
    fs.mkdirSync(path.join(out, 'analytics'), { recursive: true });
    fs.writeFileSync(path.join(out, 'analytics', 'site.js'), 'keep', 'utf8');
    await build(writeCatalog('safe', { outputDir: out, scenarios: [basic()] }));
    assert.equal(fs.readFileSync(path.join(out, 'analytics', 'site.js'), 'utf8'), 'keep', 'a folder the build never wrote survives it');

    fs.mkdirSync(path.join(work, 'track2'), { recursive: true });
    fs.writeFileSync(path.join(work, 'track2', 'tag.js'), 'window.__tag = 1;', 'utf8');
    await build(writeCatalog('safe', {
        outputDir: out, cta: { label: 'Go', url: ' https://example.com/go ' },
        analytics: { scripts: ['track2/tag.js'] }, scenarios: [basic()],
    }), { embed: true });
    const embed = fs.readFileSync(path.join(out, 'embed-basic-desktop.html'), 'utf8');
    assert.ok(embed.includes('<script src="analytics/track2/tag.js"></script>'), 'an embed page loads the analytics scripts too');
    assert.equal(JSON.parse(fs.readFileSync(path.join(out, 'tours.json'), 'utf8')).cta.url, 'https://example.com/go',
        'the url the shell renders is the url the build validated (trimmed)');
    assert.equal(fs.readFileSync(path.join(out, 'analytics', 'site.js'), 'utf8'), 'keep');

    // Dropping the script removes exactly what the build wrote.
    await build(writeCatalog('safe', { outputDir: out, scenarios: [basic()] }));
    assert.ok(!fs.existsSync(path.join(out, 'analytics', 'track2', 'tag.js')), 'a dropped script stops being served');
    assert.equal(fs.readFileSync(path.join(out, 'analytics', 'site.js'), 'utf8'), 'keep');

    // A script inside the output directory would be deleted by the very build that copies it.
    await assert.rejects(() => tourCommand(writeCatalog('inout', { outputDir: out, analytics: { scripts: ['safe-out/analytics/site.js'] }, scenarios: [basic()] })),
        /analytics\.scripts: safe-out\/analytics\/site\.js is inside the output directory/);
    // A symlink inside the catalog's directory that points outside it is outside it.
    const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'vistaro-outside-'));
    fs.writeFileSync(path.join(outside, 'secret.js'), 'x', 'utf8');
    fs.symlinkSync(path.join(outside, 'secret.js'), path.join(work, 'link.js'));
    assert.throws(() => readTourCatalog(writeCatalog('link', { analytics: { scripts: ['link.js'] }, scenarios: [basic()] })),
        /analytics\.scripts: link\.js is outside the catalog's directory/);
    fs.rmSync(outside, { recursive: true, force: true });
});

/** The basic timeline minus its last (click-through) step, and with one id that looks like a number. */
function tailTimeline(): string {
    const cfg = JSON.parse(fs.readFileSync(path.join(screen, 'vistaro.config.json'), 'utf8'));
    cfg.steps = cfg.steps.slice(0, 8);
    cfg.steps[5].id = '7';   // "notice", chapter 6: a link "#.../7" must mean this step, not chapter 7
    const file = path.join(screen, 'tail.json');
    fs.writeFileSync(file, JSON.stringify(cfg, null, 2), 'utf8');
    return file;
}

test('a link to a step that runs by itself is not a completion, and a step id that looks like a number is the id', { skip }, async (t) => {
    watchOrphans(t);
    const config = tailTimeline();
    const out = path.join(work, 'tail-out');
    fs.mkdirSync(path.join(work, 'spy3'), { recursive: true });
    fs.writeFileSync(path.join(work, 'spy3', 'seen.js'),
        `window.__seen = []; addEventListener('vistaro:tour', function (e) { window.__seen.push(e.detail.t); });`, 'utf8');
    await build(writeCatalog('tail', {
        outputDir: out, analytics: { scripts: ['spy3/seen.js'] },
        scenarios: [basic({ slug: 'tail', config, interactive: true }), basic({ slug: 'tailw', config })],
    }));
    const srv = await serve({ t: out });
    let browser: Browser | undefined;
    try {
        browser = await chromium.launch({ headless: true });
        const page = await newPage(browser);
        // Click-through, linked past every step the visitor performs: the rest runs by itself to the
        // end. The visitor did nothing, so the scenario is not ticked and no completion is counted.
        await page.goto(srv.url('/t/index.html#tail/zoom'));
        await scenarioFrame(page, 'tail');
        await page.waitForFunction(() => /Next scenario|Watch again/.test(document.querySelector('#cap-next')?.textContent || ''), null, { timeout: 30000 });
        assert.ok(!(await page.evaluate(() => (window as any).__seen)).includes('complete'), 'no completion for a run that started past the beginning');
        assert.deepEqual(await page.$$eval('.card.done', cs => cs.map(c => (c as HTMLElement).dataset.slug)), [], 'not ticked');
        // From the start it is a completion.
        await page.click('#btn-restart');
        await page.click('#cap-next .link-next').catch(() => {});
        await page.waitForFunction(() => (window as any).__seen.includes('complete'), null, { timeout: 30000 });
        assert.deepEqual(await page.$$eval('.card.done', cs => cs.map(c => (c as HTMLElement).dataset.slug)), ['tail']);

        // "7" is a step id here: the link lands on that step (index 5), and the address keeps it.
        await open(page, srv.url('/t/index.html#tailw/7'));
        const f = await scenarioFrame(page, 'tailw');
        await waitBridge(f, 'landed on the step whose id is "7"', s => s.index === 5 && !s.busy);
        await page.waitForTimeout(300);
        assert.equal(await page.evaluate(() => location.hash), '#tailw/7');
    } finally {
        if (browser) await browser.close();
        await srv.close();
    }
});

test('click-through in an embed never takes focus from the host page; a seek drops the hotspot at once; a parked stage shows no pointer', { skip }, async (t) => {
    watchOrphans(t);
    const out = path.join(work, 'focus-out');
    await build(writeCatalog('focus', { outputDir: out, scenarios: [basic({ interactive: true })] }), { embed: true });
    fs.writeFileSync(path.join(out, 'host.html'), `<!doctype html><meta charset="utf-8"><title>host</title>
<input id="q" autofocus>
<vistaro-tour id="t" src="./" scenario="basic"></vistaro-tour>
<script type="module" src="vistaro-tour.js"></script>
<script>window.__steps = []; var t = document.getElementById('t'); t.addEventListener('tourstep', e => window.__steps.push(e.detail)); customElements.whenDefined('vistaro-tour').then(() => t.play());</script>`, 'utf8');
    const srv = await serve({ t: out });
    let browser: Browser | undefined;
    try {
        browser = await chromium.launch({ headless: true });
        const page = await newPage(browser);
        await page.goto(srv.url('/t/host.html'));
        await page.focus('#q');
        await page.waitForFunction(() => (window as any).__steps.some((d: any) => d.waiting === true), null, { timeout: 20000 });
        await page.waitForTimeout(300);
        await page.keyboard.type('hello world');
        assert.equal(await page.evaluate(() => document.activeElement?.id), 'q', 'focus stays in the host page');
        assert.equal(await page.$eval('#q', e => (e as HTMLInputElement).value), 'hello world', 'every keystroke reached the host input');

        // The full shell: parked stage cursor, and a seek hides the hotspot before the replay.
        await page.goto(srv.url('/t/index.html#basic'));
        const f = await scenarioFrame(page, 'basic');
        await page.waitForFunction(() => document.body.classList.contains('is-ready'), null, { timeout: 10000 });
        await page.click('#play-big');
        await waitBridge(f, 'waiting at "open"', x => x.waiting && x.index === 1);
        await page.waitForFunction(() => !(document.querySelector('#hotspot') as HTMLElement).hidden, null, { timeout: 5000 });
        assert.equal(await page.$eval('#stage', e => getComputedStyle(e).cursor), 'default', 'the canvas is not a click target while parked');
        const hiddenAtOnce = await page.evaluate(() => {
            (document.querySelectorAll('.tick')[0] as HTMLElement).click();
            return (document.querySelector('#hotspot') as HTMLElement).hidden;
        });
        assert.equal(hiddenAtOnce, true, 'the hotspot goes the moment the seek is asked for, not after the replay');

        // The bridge drops the parked step when a seek starts, too: a `next` arriving during the seek's
        // replay moves on from the destination instead of being swallowed by the stale hold.
        await waitBridge(f, 'waiting at "open" again', x => x.waiting && x.index === 1);
        await page.evaluate(() => {
            const w = (document.querySelector('.screen iframe') as HTMLIFrameElement).contentWindow!;
            w.postMessage({ source: 'vistaro-tour', type: 'goto', index: 2 }, '*');
            w.postMessage({ source: 'vistaro-tour', type: 'next' }, '*');
        });
        const landed = await waitBridge(f, 'parked after the goto + next', x => x.waiting && !x.busy && x.index !== 1);
        assert.equal(landed.index, 8, 'next went on past "name" to the next step the visitor performs');
    } finally {
        if (browser) await browser.close();
        await srv.close();
    }
});
