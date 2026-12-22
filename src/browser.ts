import { chromium, Browser, BrowserContext, Page } from 'playwright';
import { spawnSync } from 'child_process';
import * as fs from 'fs';
import * as http from 'http';
import * as https from 'https';
import * as os from 'os';
import * as path from 'path';
import { pathToFileURL } from 'url';
import { runtimeSource } from './engine/inject';

export interface ViewportOptions {
    device?: string;
    width?: string | number;
    height?: string | number;
    theme?: string;
    /**
     * Pixel density for the recording. Playwright paints one CSS pixel per video pixel and pads the
     * rest with grey, so more pixels means a bigger CSS viewport, not a bigger `recordVideo.size`:
     * `--scale 2` doubles the viewport and shrinks the layout box back with `:root { zoom: 2 }`.
     * Media queries then evaluate at the scaled width, which is an authoring constraint.
     */
    scale?: string | number;
}

/** A recent Android Chrome UA, so a page that sniffs the agent renders its mobile form. */
const MOBILE_USER_AGENT = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Mobile Safari/537.36';

export interface ContextOptions extends ViewportOptions {
    deviceScaleFactor?: number;
    /** Playwright storage state file (cookies + localStorage), e.g. from `npx playwright codegen --save-storage auth.json`. */
    storageState?: string;
    /** Inject src/engine/runtime.js at document start on every navigation (live pages). */
    runtime?: boolean;
    /** Set `window.__VISTARO_DRIVEN = true` before every document loads so built pages never self-play. Default true. */
    driven?: boolean;
    /** Accept self-signed / mkcert certificates (local HTTPS). */
    ignoreHttpsErrors?: boolean;
    /**
     * Turn on Chromium's mobile emulation (isMobile/hasTouch/mobile UA) alongside the mobile
     * viewport. Off by default on purpose: emulation also enables viewport-meta handling, and a
     * mockup without a `<meta name="viewport">` then lays out at 980px instead of the viewport
     * width. Existing guide mockups (demo/, test/fixtures/basic/) have no such meta, so switching
     * this on for every `--device mobile` would silently reflow them. Reels declare the meta and
     * want the emulation, so `export` enables it for a `kind: "reel"` timeline.
     */
    emulateMobile?: boolean;
}

export interface LaunchOptions extends ContextOptions {
    recordVideoDir?: string;
}

export interface LaunchedPage {
    browser: Browser;
    context: BrowserContext;
    page: Page;
    width: number;
    height: number;
    close: () => Promise<void>;
}

export function resolveViewport(opts: ViewportOptions): { width: number; height: number; isMobile: boolean; scale: number } {
    const isMobile = opts.device === 'mobile';
    const scale = opts.scale === undefined ? 1 : parseFloat(String(opts.scale));
    if (!Number.isFinite(scale) || scale <= 0) throw new Error(`invalid scale ${JSON.stringify(opts.scale)} (a positive multiplier, e.g. 2)`);
    const baseWidth = opts.width ? parseInt(String(opts.width), 10) : (isMobile ? 390 : 1920);
    const baseHeight = opts.height ? parseInt(String(opts.height), 10) : (isMobile ? 844 : 1080);
    if (!Number.isFinite(baseWidth) || baseWidth <= 0 || !Number.isFinite(baseHeight) || baseHeight <= 0) {
        throw new Error(`invalid viewport ${opts.width}x${opts.height}`);
    }
    // The viewport is also the encode size, and libx264 with yuv420p rejects an odd dimension.
    const even = (n: number) => (n % 2 === 0 ? n : n + 1);
    return { width: even(Math.round(baseWidth * scale)), height: even(Math.round(baseHeight * scale)), isMobile, scale };
}

async function newContext(browser: Browser, opts: LaunchOptions): Promise<{ context: BrowserContext; width: number; height: number }> {
    const { width, height, isMobile } = resolveViewport(opts);
    if (opts.storageState && !fs.existsSync(opts.storageState)) throw new Error(`storage state file not found: ${opts.storageState}`);
    const context = await browser.newContext({
        viewport: { width, height },
        deviceScaleFactor: opts.deviceScaleFactor ?? 2,
        colorScheme: opts.theme === 'dark' ? 'dark' : 'light',
        ignoreHTTPSErrors: !!opts.ignoreHttpsErrors,
        // `--device mobile` was only a viewport size before: isMobile was computed and thrown away, so
        // `@media (pointer: coarse)` never matched and a UA-sniffing page served its desktop form.
        ...(isMobile && opts.emulateMobile ? { isMobile: true, hasTouch: true, userAgent: MOBILE_USER_AGENT } : {}),
        ...(opts.storageState ? { storageState: path.resolve(opts.storageState) } : {}),
        ...(opts.recordVideoDir ? { recordVideo: { dir: opts.recordVideoDir, size: { width, height } } } : {}),
    });
    if (opts.driven !== false) {
        await context.addInitScript(() => { (window as any).__VISTARO_DRIVEN = true; });
    }
    if (opts.runtime) {
        // Same runtime file as `build` inlines; delivered at document start so it survives real navigations.
        await context.addInitScript({ content: runtimeSource() });
    }
    return { context, width, height };
}

/**
 * Which browser to run, from `VISTARO_BROWSER`:
 *   unset         Playwright's own build when it is installed, else a browser already on the machine;
 *   `playwright`  Playwright's own build or nothing: the reproducible choice for CI and pixel diffs;
 *   a path        that browser and no other.
 */
const browserChoice = () => (process.env.VISTARO_BROWSER ?? '').trim();

/** `npx playwright@<installed version> install`: an unversioned one can resolve another release,
 *  whose browser revision would not match. */
function playwrightInstall(): string {
    let pinned = 'playwright';
    try {
        const version = JSON.parse(fs.readFileSync(require.resolve('playwright/package.json'), 'utf8')).version;
        if (typeof version === 'string' && version) pinned = `playwright@${version}`;
    } catch { /* unreadable: fall back to the unversioned command rather than a broken pin */ }
    return `npx ${pinned} install`;
}

function missingEngineMessage(): string {
    if (browserChoice() === 'playwright') return `Playwright's own Chromium is not installed, and VISTARO_BROWSER=playwright allows no other; run this once: ${playwrightInstall()} chromium`;
    return `No browser to work with: install Google Chrome, Microsoft Edge or Chromium, point VISTARO_BROWSER at one, or run this once: ${playwrightInstall()} chromium`;
}

export interface FoundBrowser { name: string; path: string }

/** Chromium builds other Playwright versions left in the shared folder, newest first. */
function otherPlaywrightBuilds(): FoundBrowser[] {
    let own = '';
    try { own = chromium.executablePath(); } catch { return []; }
    const m = /^(.*?)[\\/]chromium-(\d+)[\\/](.*)$/.exec(own);
    if (!m || !fs.existsSync(m[1])) return [];
    const [, folder, ownRevision, inside] = m;
    const found: Array<FoundBrowser & { revision: number; shell: boolean }> = [];
    for (const dir of fs.readdirSync(folder)) {
        const build = /^chromium(_headless_shell)?-(\d+)$/.exec(dir);
        if (!build) continue;
        const revision = Number(build[2]), shell = !!build[1];
        if (!shell) {
            const at = path.join(folder, dir, inside);
            if (fs.existsSync(at)) found.push({ name: `Playwright's Chromium build ${revision}`, path: at, revision, shell });
        } else if (build[2] !== ownRevision) {
            // The shell's folder and file were renamed over the years, so look for either.
            for (const sub of fs.readdirSync(path.join(folder, dir), { withFileTypes: true })) {
                if (!sub.isDirectory()) continue;
                const file = fs.readdirSync(path.join(folder, dir, sub.name)).find((f) => /^(chrome-headless-shell|headless_shell)(\.exe)?$/.test(f));
                if (file) found.push({ name: `Playwright's Chromium build ${revision}`, path: path.join(folder, dir, sub.name, file), revision, shell });
            }
        }
    }
    return found.sort((a, b) => b.revision - a.revision || Number(b.shell) - Number(a.shell)).map(({ name, path: at }) => ({ name, path: at }));
}

/** Chrome, Edge or Chromium installed as an application. */
function installedBrowsers(): FoundBrowser[] {
    const list: Array<[string, string]> = [];
    if (process.platform === 'darwin') {
        for (const base of ['/Applications', path.join(os.homedir(), 'Applications')]) {
            for (const app of ['Google Chrome', 'Microsoft Edge', 'Chromium']) list.push([app, path.join(base, `${app}.app`, 'Contents', 'MacOS', app)]);
        }
    } else if (process.platform === 'win32') {
        for (const base of [process.env.PROGRAMFILES, process.env['PROGRAMFILES(X86)'], process.env.LOCALAPPDATA]) {
            if (!base) continue;
            list.push(['Google Chrome', path.join(base, 'Google', 'Chrome', 'Application', 'chrome.exe')]);
            list.push(['Microsoft Edge', path.join(base, 'Microsoft', 'Edge', 'Application', 'msedge.exe')]);
        }
    } else {
        list.push(['Google Chrome', '/opt/google/chrome/chrome'], ['Google Chrome', '/usr/bin/google-chrome'], ['Chromium', '/usr/bin/chromium'],
            ['Chromium', '/usr/bin/chromium-browser'], ['Chromium', '/snap/bin/chromium'], ['Microsoft Edge', '/opt/microsoft/msedge/msedge']);
    }
    return list.filter(([, at]) => fs.existsSync(at)).map(([name, at]) => ({ name, path: at }));
}

/** What a launch falls back to, in order, when Playwright's own build is not installed. */
export function fallbackBrowsers(): FoundBrowser[] {
    return browserChoice() ? [] : [...otherPlaywrightBuilds(), ...installedBrowsers()];
}

/** The fallback this process settled on, so one command looks once and says so once. */
let settled: FoundBrowser | undefined;
/** A fallback that cannot start must not hold the command for Playwright's three minutes. */
const FALLBACK_LAUNCH_TIMEOUT_MS = 30000;

const isMissingExecutable = (e: unknown) => /Executable doesn't exist/i.test(e instanceof Error ? e.message : String(e));

/**
 * The one Chromium launch seam in the CLI. Every browser-driven entry point -- check, preview,
 * export, record, guide, filmstrip/verify, and the studio's in-process jobs -- reaches the engine
 * through here. Vistaro downloads no browser: it runs Playwright's matching build when that is
 * already installed, else the first browser on the machine that starts.
 *
 * Whether the matching build is there is decided by the launch itself, not by a probe: the binary a
 * launch resolves depends on the options (full Chrome or the headless shell), so any single-path
 * probe is wrong for a partial install. Playwright throws before spawning anything when the binary
 * is absent; any other failure of its own build is real and rethrown untouched.
 */
export async function launchChromium(options: Parameters<typeof chromium.launch>[0] = {}): Promise<Browser> {
    const base = { headless: true, ...options };
    const choice = browserChoice();
    if (choice && choice !== 'playwright') {
        if (!fs.existsSync(choice)) throw new Error(`VISTARO_BROWSER points at ${choice}, which does not exist`);
        return chromium.launch({ ...base, executablePath: choice });
    }
    if (settled) return chromium.launch({ ...base, executablePath: settled.path });
    try {
        return await chromium.launch(base);
    } catch (e) {
        if (!isMissingExecutable(e)) throw e;
    }
    const failures: string[] = [];
    for (const found of fallbackBrowsers()) {
        try {
            const browser = await chromium.launch({ timeout: FALLBACK_LAUNCH_TIMEOUT_MS, ...base, executablePath: found.path });
            settled = found;
            // On stderr: `check --json` and friends keep stdout for data.
            console.error(`Using ${found.name} (${browser.version()}), already on this machine.`);
            return browser;
        } catch (e) {
            failures.push(`${found.name}: ${(e instanceof Error ? e.message : String(e)).split('\n')[0]}`);
        }
    }
    throw new Error(missingEngineMessage() + (failures.length ? `\nTried and failed to start:\n  ${failures.join('\n  ')}` : ''));
}

/** How long fetching the recording helper may take: one download of about 1 MB. */
const RECORDER_FETCH_TIMEOUT_MS = 2 * 60 * 1000;

/**
 * Playwright records video through a small ffmpeg of its own, a separate file from the browser. A
 * machine that has Chrome but never installed a Playwright browser lacks it, so the first recording
 * fetches it, the way ensureFfmpeg fetches the encoder. The cleanup Playwright runs after an
 * install is off: it deletes browsers other projects on the machine may still be using.
 */
function fetchRecorder(): void {
    console.error('Fetching the small video recorder Playwright needs (about 1 MB, once)...');
    const cli = path.join(path.dirname(require.resolve('playwright/package.json')), 'cli.js');
    const env = { ...process.env, PLAYWRIGHT_SKIP_BROWSER_GC: '1' };
    const r = spawnSync(process.execPath, [cli, 'install', 'ffmpeg'], { encoding: 'utf8', env, timeout: RECORDER_FETCH_TIMEOUT_MS });
    if (r.status === 0) return;
    const why = r.error ? r.error.message : r.signal ? `stopped by ${r.signal}` : (r.stderr || '').trim().split('\n').pop();
    throw new Error(`the video recorder could not be downloaded (${why}): run this once, then retry: ${playwrightInstall()} ffmpeg`);
}

export async function launchPage(opts: LaunchOptions = {}): Promise<LaunchedPage> {
    const browser = await launchChromium({ headless: true });
    let context: BrowserContext;
    let page: Page;
    let width = 0, height = 0;
    try {
        ({ context, width, height } = await newContext(browser, opts));
        try {
            page = await context.newPage();
        } catch (e) {
            if (!opts.recordVideoDir || !isMissingExecutable(e)) throw e;
            await context.close().catch(() => {});
            fetchRecorder();
            ({ context, width, height } = await newContext(browser, opts));
            page = await context.newPage();
        }
    } catch (e) {
        await browser.close().catch(() => {});
        throw e;
    }
    const close = async () => {
        await closeWithWatchdog(() => page.close(), 'page');
        await closeWithWatchdog(() => context.close(), 'context');
        await closeBrowser(browser);
    };
    return { browser, context, page, width, height, close };
}

/** A second driven page in an existing browser (no video), e.g. the guide capture pass after an export. */
export async function newDrivenPage(browser: Browser, opts: ContextOptions = {}): Promise<{ context: BrowserContext; page: Page; close: () => Promise<void> }> {
    const { context } = await newContext(browser, opts);
    const page = await context.newPage();
    return { context, page, close: async () => { await closeWithWatchdog(() => page.close(), 'page'); await closeWithWatchdog(() => context.close(), 'context'); } };
}

/**
 * Give up on a browser that would not close, and say so loudly. What is left behind is not merely
 * an orphaned Chromium: it is a live Playwright connection, which keeps THIS process alive with
 * all its work already done and printed, so a caller waiting on the CLI (build-all's runCli, the
 * test suite's spawnSync) waits for a child that will never exit. Playwright exposes no handle on
 * the browser process to kill from here, so the backstop is exitWhenDrained() in cli.ts: it forces
 * the exit, and Playwright's own `process.on('exit')` hook kills the browser on the way out.
 */
export async function closeBrowser(browser: Browser, timeoutMs = 10000): Promise<void> {
    await closeWithWatchdog(() => browser.close(), 'browser', timeoutMs);
    if (browser.isConnected()) console.error('warning  the browser is still connected after close(); the exit watchdog will force it down');
}

/** Close calls can hang on a page stuck mid-navigation; never let that keep the CLI alive. */
export async function closeWithWatchdog(fn: () => Promise<void>, what: string, timeoutMs = 10000): Promise<void> {
    let timer: NodeJS.Timeout | undefined;
    const watchdog = new Promise<void>((resolve) => { timer = setTimeout(() => { console.error(`warning  ${what} did not close within ${timeoutMs}ms; continuing`); resolve(); }, timeoutMs); });
    try { await Promise.race([fn().catch(() => {}), watchdog]); }
    finally { if (timer) clearTimeout(timer); }
}

/** file:// URL for a local path (properly percent-encoded). */
export function fileUrl(p: string): string {
    return pathToFileURL(path.resolve(p)).href;
}

const SECRET_PARAM = /token|key|secret|password|passwd|auth|session|sig|signature|credential|apikey|api_key|access|bearer/i;

/** URL safe to print and record: userinfo stripped, token-like query values redacted. */
export function sanitizeUrl(url: string): string {
    let u: URL;
    try { u = new URL(url); } catch { return url.replace(/\/\/[^@/]+@/, '//'); }
    u.username = '';
    u.password = '';
    for (const [k, v] of [...u.searchParams.entries()]) {
        if (SECRET_PARAM.test(k) && v) u.searchParams.set(k, '***');
    }
    u.hash = sanitizeFragment(u.hash);
    return u.toString();
}

/**
 * The OAuth implicit flow returns credentials in the fragment (`#access_token=...&token_type=...`),
 * which reaches the manifest and the guide like any other URL. Key/value fragments are redacted per
 * key, exactly like the query; a fragment that is not key/value but looks like a bare token is
 * redacted whole. An ordinary anchor (`#section-2`) is left alone.
 */
function sanitizeFragment(hash: string): string {
    const raw = hash.replace(/^#/, '');
    if (!raw) return hash;
    if (/[=&]/.test(raw)) {
        const parts = raw.split('&').map(pair => {
            const eq = pair.indexOf('=');
            if (eq < 0) return pair;
            const k = pair.slice(0, eq);
            const v = pair.slice(eq + 1);
            return SECRET_PARAM.test(decodeURIComponent(k)) && v ? `${k}=***` : pair;
        });
        return '#' + parts.join('&');
    }
    // A bare fragment that looks like a secret rather than an anchor: long and not word-like.
    return /^[A-Za-z0-9._~+/-]{24,}$/.test(raw) && /\d/.test(raw) ? '#***' : hash;
}

/**
 * Fail fast: any HTTP response (even 4xx/5xx) means the server is there; a connection error does
 * not. Uses http/https directly so `ignoreHttpsErrors` can accept a local certificate.
 */
export function assertReachable(url: string, opts: { timeoutMs?: number; ignoreHttpsErrors?: boolean } = {}): Promise<void> {
    const timeoutMs = opts.timeoutMs ?? 5000;
    let u: URL;
    try { u = new URL(url); } catch { return Promise.reject(new Error(`invalid URL: ${sanitizeUrl(url)}`)); }
    if (u.username || u.password) return Promise.reject(new Error(`URLs with embedded credentials are not supported (${sanitizeUrl(url)}); log in once and pass --storage-state auth.json`));
    if (u.protocol === 'file:') {
        let local = u.pathname;
        try { local = decodeURIComponent(u.pathname); } catch { /* keep the raw path */ }
        if (!fs.existsSync(local)) return Promise.reject(new Error(`file not found: ${u.pathname}`));
        return Promise.resolve();
    }
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return Promise.reject(new Error(`unsupported URL scheme: ${u.protocol}`));
    const mod = u.protocol === 'https:' ? https : http;
    return new Promise<void>((resolve, reject) => {
        const req = mod.request(u, { method: 'GET', timeout: timeoutMs, ...(u.protocol === 'https:' ? { rejectUnauthorized: !opts.ignoreHttpsErrors } : {}) }, (res) => {
            res.resume();
            resolve();
        });
        req.on('timeout', () => { req.destroy(new Error(`no response within ${timeoutMs}ms`)); });
        req.on('error', (e: any) => {
            const detail = e && e.code ? e.code : (e && e.message ? e.message : String(e));
            const hint = /CERT|certificate|self.signed|unable to verify/i.test(detail) ? ' (self-signed certificate? pass --ignore-https-errors)' : '';
            reject(new Error(`URL unreachable: ${sanitizeUrl(url)} (${detail})${hint}`));
        });
        req.end();
    });
}
