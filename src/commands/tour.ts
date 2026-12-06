import * as fs from 'fs';
import * as path from 'path';
import { Timeline, loadTimeline, validateTimeline, computeDurationMs, isReel, DeviceKind, DEVICE_KINDS } from '../engine/schema';
import { resolveViewport } from '../browser';
import { isLocaleCode } from '../engine/strings';
import { buildTourPage } from '../engine/inject';
import { referencedLocalFiles, relPosix, displayPath, hashGuideDir } from '../catalog';
import { recordEvent } from '../manifest';

/** One scenario in tour.catalog.json: a mockup directory plus how the rail should present it. */
export interface TourScenario {
    slug: string;
    dir: string;
    label?: string;
    blurb?: string;
    group?: string;
    /** A timeline other than <dir>/vistaro.config.json, so one screen can carry several scenarios. */
    config?: string;
    /** Click-through: the visitor performs each click/focus/type/hover step on a hotspot. */
    interactive?: boolean;
    /** The call to action shown when this scenario ends; `false` withdraws the tour-wide one. */
    cta?: TourCta | false;
    cursor?: string;
    locale?: string;
    /** Which form factors to build. Each becomes its own page, because `only`/`mobile`/`desktop`
     *  steps resolve differently and the two pages are genuinely different deliverables. */
    devices?: DeviceKind[];
    /** Absolute paths resolved by readTourCatalog; the authored values stay for messages. */
    resolvedDir?: string;
    resolvedConfig?: string;
}

/** A call to action offered at the end of a scenario. `url` is http(s) or relative, never a script. */
export interface TourCta {
    label: string;
    url: string;
    /** Where the link opens: "top" (leave the tour; the full shell's default) or "blank" (a new tab;
     *  the embed's default, since leaving the host page is the host's call). */
    target?: 'top' | 'blank';
}

export interface TourCatalog {
    outputDir?: string;
    /** The tour-wide call to action; a scenario may override it or withdraw it with `false`. */
    cta?: TourCta;
    /** Self-hosted measurement: `beacon` receives every tour event as JSON (sendBeacon), and
     *  `scripts` are local files loaded by the shell, which subscribe to the `vistaro:tour` event. */
    analytics?: { beacon?: string; scripts?: string[] };
    /** url: where the shell's brand links (a shared tour link's way home); only http(s) or relative. */
    product?: { name?: string; tagline?: string; accent?: string; url?: string };
    /** progress: false stops the shell remembering finished scenarios (default on, browser-local). */
    rail?: { title?: string; subtitle?: string; progress?: boolean };
    groups?: { id: string; label: string }[];
    /** Chrome-string overrides for the shell (step eyebrow, transport titles, rest and error copy).
     *  The shell ships English defaults; a catalog whose content is French overrides them here so
     *  the player speaks the same language as the scenarios it plays. */
    strings?: Record<string, string>;
    /** Design-token overrides so the chrome can wear the caller's colours: each key maps to one of
     *  the shell's CSS custom properties (accent, ink, muted, line, paper, ground, canvas, radius,
     *  font). Values are used verbatim; contrast is the caller's responsibility. */
    theme?: Record<string, string>;
    /** A shared brand file (the same JSON a timeline's meta.brand may name), relative to the catalog.
     *  Its accent and caption font seed `theme` where the two vocabularies overlap; `theme` wins. */
    brand?: string;
    defaults?: {
        /** The desktop canvas. A phone page uses 390x844 unless `mobile` overrides it. */
        width?: number; height?: number;
        mobile?: { width?: number; height?: number };
        cursor?: string; locale?: string; devices?: DeviceKind[];
        /** Click-through for every scenario that does not say otherwise. */
        interactive?: boolean;
    };
    scenarios: TourScenario[];
}

const APP_DIR = path.join(__dirname, '..', 'tour', 'app');
const APP_FILES = ['index.html', 'app.css', 'app.js'];
/** Copied only with --embed: without the embed pages it would advertise files that do not exist. */
const EMBED_FILES = ['vistaro-tour.js'];

/**
 * The parent-side fallback, for a CMS that strips module scripts. It is a small copy of what
 * vistaro-tour.js does, and it exists for the same reason build.ts:38 writes one for a reel: an
 * IntersectionObserver INSIDE the frame measures against the frame's own viewport, so an embed
 * below the fold reports itself fully visible and plays to nobody. Only the host can see where
 * the frame really is, so only the host can decide when it plays.
 */
function tourEmbedSnippet(slug: string, label: string, devices: DeviceKind[], height: number): string {
    const desktop = devices.includes('desktop') ? `embed-${slug}-desktop.html` : `embed-${slug}-${devices[0]}.html`;
    const mobile = devices.includes('mobile') ? `embed-${slug}-mobile.html` : desktop;
    return `<!-- Paste where the tour should appear, and serve the tour directory from the same origin or any https host.
     Prefer <vistaro-tour> (vistaro-tour.js) unless your CMS strips module scripts; this is the fallback. -->
<div class="vistaro-tour-embed" data-desktop="${desktop}" data-mobile="${mobile}" style="max-width: 100%;">
  <iframe class="vistaro-tour-frame" title="${label.replace(/"/g, '&quot;')}" scrolling="no" allowfullscreen
          style="display: block; width: 100%; height: ${height}px; border: 0;"></iframe>
</div>
<script>
  (function () {
    var boxes = document.querySelectorAll('.vistaro-tour-embed');
    var reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
    Array.prototype.forEach.call(boxes, function (box) {
      var frame = box.querySelector('.vistaro-tour-frame');
      var phone = matchMedia('(max-width: 768px)').matches;
      frame.src = box.getAttribute(phone ? 'data-mobile' : 'data-desktop');
      // The frame reports its own height; the host cannot measure across the boundary.
      addEventListener('message', function (e) {
        var d = e.data;
        if (!d || d.source !== 'vistaro-tour-embed' || e.source !== frame.contentWindow) return;
        if (d.type === 'size' && d.height > 0) frame.style.height = d.height + 'px';
        if (d.type === 'ready' && play && !reduced) send('play');
      });
      function send(type) { if (frame.contentWindow) frame.contentWindow.postMessage({ source: 'vistaro-tour-host', type: type }, '*'); }
      var play = false;
      if (!('IntersectionObserver' in window) || reduced) return;
      new IntersectionObserver(function (entries) {
        entries.forEach(function (entry) { play = entry.isIntersecting; send(play ? 'play' : 'pause'); });
      }, { threshold: 0.4 }).observe(box);
    });
  })();
</script>
`;
}

/** Shape check for the catalog's string-map blocks ("strings", "theme"): unknown keys are the
 *  shell's business (it warns), but a non-string value would break the chrome at render time. */
function checkStringMap(raw: any, field: string, problems: string[]): void {
    if (raw[field] === undefined) return;
    if (!raw[field] || typeof raw[field] !== 'object' || Array.isArray(raw[field])) {
        problems.push(`"${field}" must be an object of overrides`);
        return;
    }
    for (const [k, v] of Object.entries(raw[field])) {
        if (typeof v !== 'string') problems.push(`${field}.${k} must be a string`);
    }
}

/** What the build wrote under analytics/, so the next build removes exactly that and nothing else. */
const ANALYTICS_RECORD = '.vistaro-tour-analytics.json';

/** A web or relative address, never a script: the same rule the shell applies to product.url. */
const SAFE_URL = /^(https?:\/\/|\/|\.\.?\/)/i;

/** A CTA must be clickable and safe; a bad one is a build error naming where it sits. */
function checkCta(value: any, where: string, problems: string[], allowFalse: boolean): void {
    if (value === undefined) return;
    if (value === false && allowFalse) return;
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
        problems.push(`${where}: "cta" must be { "label": "...", "url": "..." }${allowFalse ? ' or false' : ''}`);
        return;
    }
    if (typeof value.label !== 'string' || !value.label.trim()) problems.push(`${where}: cta.label must be a non-empty string`);
    if (typeof value.url !== 'string' || !SAFE_URL.test(value.url.trim())) problems.push(`${where}: cta.url must be an http(s) or relative address (got ${JSON.stringify(value.url)})`);
    if (value.target !== undefined && value.target !== 'top' && value.target !== 'blank') problems.push(`${where}: cta.target must be "top" or "blank"`);
}

/** Analytics scripts are the author's own files: inside the catalog's directory, and JavaScript. */
function checkAnalytics(raw: any, catalogDir: string, problems: string[]): void {
    const a = raw.analytics;
    if (a === undefined) return;
    if (!a || typeof a !== 'object' || Array.isArray(a)) { problems.push('"analytics" must be an object ({ "beacon": "...", "scripts": [...] })'); return; }
    if (a.beacon !== undefined && (typeof a.beacon !== 'string' || !/^(https?:\/\/|\/)/i.test(a.beacon.trim()))) {
        problems.push(`analytics.beacon must be an http(s) URL or an absolute path on the tour's host (got ${JSON.stringify(a.beacon)})`);
    }
    if (a.scripts === undefined) return;
    if (!Array.isArray(a.scripts)) { problems.push('analytics.scripts must be an array of paths relative to the catalog'); return; }
    for (const rel of a.scripts) {
        if (typeof rel !== 'string' || !rel.trim()) { problems.push('analytics.scripts: every entry must be a path relative to the catalog'); continue; }
        const full = path.resolve(catalogDir, rel);
        // Resolved through symlinks: a link inside the catalog's directory pointing elsewhere would
        // otherwise publish whatever it points at.
        let real = full;
        try { real = path.join(fs.realpathSync(path.dirname(full)), path.basename(full)); if (fs.existsSync(full)) real = fs.realpathSync(full); } catch { /* reported as not found below */ }
        let base = catalogDir;
        try { base = fs.realpathSync(catalogDir); } catch { /* keep it */ }
        const back = path.relative(base, real);
        if (back.startsWith('..') || path.isAbsolute(back)) problems.push(`analytics.scripts: ${rel} is outside the catalog's directory`);
        else if (!/\.m?js$/i.test(full)) problems.push(`analytics.scripts: ${rel} is not a .js file`);
        else if (!fs.existsSync(full)) problems.push(`analytics.scripts: ${rel} not found`);
    }
}

export function readTourCatalog(file: string): { catalog: TourCatalog; dir: string } {
    if (!fs.existsSync(file)) throw new Error(`catalog not found: ${displayPath(file)}`);
    let raw: any;
    try { raw = JSON.parse(fs.readFileSync(file, 'utf8')); }
    catch (e: any) { throw new Error(`${displayPath(file)} is not valid JSON: ${e.message}`); }
    if (!raw || typeof raw !== 'object') throw new Error(`${displayPath(file)} must be a JSON object`);
    if (!Array.isArray(raw.scenarios) || !raw.scenarios.length) throw new Error(`${displayPath(file)} needs a non-empty "scenarios" array`);

    const catalogDir = path.dirname(path.resolve(file));
    const groups = raw.groups || [];
    const seen = new Set<string>();
    // Every problem is collected and reported together: a catalog with three broken entries should
    // cost one run, not three.
    const problems: string[] = [];

    // defaults.devices reaches the same `?? defaults ??` fallback every scenario uses, so an empty
    // array here breaks every entry at once rather than one.
    const dd = raw.defaults?.devices;
    if (dd !== undefined) {
        if (!Array.isArray(dd) || !dd.length) problems.push(`defaults.devices must be a non-empty array (${DEVICE_KINDS.join(', ')})`);
        else for (const d of dd) if (!DEVICE_KINDS.includes(d)) problems.push(`defaults.devices: unknown device "${d}" (${DEVICE_KINDS.join(', ')})`);
    }

    // Unknown keys are ignored by the shell (it warns in the console), but a non-string value would
    // break the chrome at render time, so the shape is checked here where the message can name the key.
    checkStringMap(raw, 'strings', problems);
    checkStringMap(raw, 'theme', problems);
    checkCta(raw.cta, 'catalog', problems, false);
    checkAnalytics(raw, catalogDir, problems);
    if (raw.rail?.progress !== undefined && typeof raw.rail.progress !== 'boolean') problems.push('rail.progress must be true or false');
    if (raw.defaults?.interactive !== undefined && typeof raw.defaults.interactive !== 'boolean') problems.push('defaults.interactive must be true or false');
    // One brand for the videos and the tours: where the brand kit and the shell's tokens overlap
    // (accent, font), the brand seeds the theme and an explicit theme value still wins. Absent, the
    // catalog builds exactly as before.
    if (raw.brand !== undefined) {
        if (typeof raw.brand !== 'string' || !raw.brand.trim()) problems.push('"brand" must be a path to a brand file (relative to the catalog)');
        else {
            const brandFile = path.resolve(catalogDir, raw.brand);
            let brand: any;
            try { brand = JSON.parse(fs.readFileSync(brandFile, 'utf8')); } catch (e: any) { problems.push(`"brand": cannot read ${displayPath(brandFile)} (${e.code === 'ENOENT' ? 'not found' : e.message})`); }
            if (brand !== undefined && (!brand || typeof brand !== 'object' || Array.isArray(brand))) problems.push(`"brand": ${displayPath(brandFile)} must hold one object of brand tokens`);
            else if (brand) {
                const seeded: Record<string, string> = {};
                if (typeof brand.accent === 'string' && brand.accent.trim()) seeded.accent = brand.accent;
                if (typeof brand.caption?.font === 'string' && brand.caption.font.trim()) seeded.font = brand.caption.font;
                raw.theme = { ...seeded, ...(raw.theme && typeof raw.theme === 'object' ? raw.theme : {}) };
            }
        }
    }

    raw.scenarios.forEach((s: any, i: number) => {
        if (!s || typeof s !== 'object') { problems.push(`scenarios[${i}] must be an object`); return; }
        const where = s.slug ? `scenario "${s.slug}"` : `scenarios[${i}]`;
        if (!s.slug) problems.push(`${where} needs a "slug"`);
        // Lowercase, because a slug is a directory name and a URL fragment: on a case-insensitive
        // filesystem "Export-Word" and "export-word" would pass as distinct and then share one page.
        else if (!/^[a-z0-9][a-z0-9-]*$/.test(s.slug)) problems.push(`${where}: slug must be lowercase letters, digits and dashes (it becomes a directory name and a URL fragment)`);
        else if (seen.has(s.slug)) problems.push(`duplicate scenario slug "${s.slug}"`);
        else seen.add(s.slug);

        if (s.group && !groups.some((g: any) => g.id === s.group)) {
            problems.push(`${where} is in group "${s.group}", which no entry of "groups" declares`);
        }
        checkCta(s.cta, where, problems, true);
        if (s.interactive !== undefined && typeof s.interactive !== 'boolean') problems.push(`${where}: "interactive" must be true or false`);
        if (s.locale !== undefined && !isLocaleCode(s.locale)) problems.push(`${where}: "locale" must be a locale code such as "fr" or "pt-BR"`);
        // An empty array is not "use the default": it survives the `?? defaults` fallback, builds
        // zero pages, and leaves an entry in tours.json with no variants -- which the shell then
        // dereferences into a blank canvas. Rejected here so it costs one message, not one debug.
        if (s.devices !== undefined && (!Array.isArray(s.devices) || !s.devices.length)) {
            problems.push(`${where}: "devices" must be a non-empty array (${DEVICE_KINDS.join(', ')})`);
        }
        for (const d of (s.devices || [])) {
            if (!DEVICE_KINDS.includes(d)) problems.push(`${where}: unknown device "${d}" (${DEVICE_KINDS.join(', ')})`);
        }

        // Paths in a catalog are relative to the catalog file -- `dir`, and `config` with it.
        if (!s.dir) { problems.push(`${where} needs a "dir"`); return; }
        s.resolvedDir = path.resolve(catalogDir, s.dir);
        if (!fs.existsSync(path.join(s.resolvedDir, 'index.html'))) problems.push(`${where}: no index.html in ${displayPath(s.resolvedDir)}`);
        if (s.config !== undefined) {
            if (typeof s.config !== 'string' || !s.config.trim()) { problems.push(`${where}: "config" must be a path relative to the catalog`); return; }
            s.resolvedConfig = path.resolve(catalogDir, s.config);
            if (!fs.existsSync(s.resolvedConfig)) problems.push(`${where}: timeline not found: ${displayPath(s.resolvedConfig)}`);
        }
    });

    if (problems.length) {
        throw new Error(`${displayPath(file)}:\n  ${problems.join('\n  ')}`);
    }
    // The url the shell renders must be the url that was validated: the shell tests it untrimmed,
    // so " https://..." would pass here and then draw no button at all.
    for (const c of [raw.cta, ...raw.scenarios.map((s: any) => s.cta)]) {
        if (c && typeof c === 'object') { c.url = c.url.trim(); c.label = c.label.trim(); }
    }
    return { catalog: raw as TourCatalog, dir: catalogDir };
}

/**
 * A scenario's timeline. Alternate configs go through loadTimeline like every other timeline, so a
 * scenario gets the same locale resolution, strings overlay, device resolution and error messages
 * as the directory's default one.
 */
function timelineFor(scenario: TourScenario, catalog: TourCatalog, device: DeviceKind): Timeline {
    return loadTimeline(scenario.resolvedDir!, {
        locale: scenario.locale ?? catalog.defaults?.locale,
        config: scenario.resolvedConfig,
        device,
    });
}

function escapeHtml(text: string): string {
    return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function copyMedia(srcDir: string, outDir: string, log: (m: string) => void): number {
    let n = 0;
    for (const rel of referencedLocalFiles(srcDir)) {
        const from = path.join(srcDir, rel);
        if (!fs.existsSync(from)) { log(`warning  ${displayPath(from)} is referenced by index.html but missing`); continue; }
        const to = path.join(outDir, rel);
        fs.mkdirSync(path.dirname(to), { recursive: true });
        fs.copyFileSync(from, to);
        n++;
    }
    return n;
}

export interface TourOptions {
    output?: string;
    force?: boolean;
    /** Also write the per-scenario embed pages, the <vistaro-tour> element and the snippet fallbacks. */
    embed?: boolean;
    /** targetOrigin the embed pages use when they report to their host. Public content, so '*' by default. */
    embedOrigin?: string;
}

/**
 * Build the whole tour site: one self-playing scenario page per catalog entry, plus the shell that
 * lists them and drives playback. Nothing is captured and nothing is encoded -- a scenario page is
 * the mockup itself with the runtime and the tour scheduler injected, so it stays crisp at any size
 * and weighs what the HTML weighs.
 */
export async function tourCommand(catalogFile: string, options: TourOptions = {}): Promise<void> {
    // An origin postMessage cannot use is worse than no origin at all: it throws inside the embed,
    // the throw is caught, and the page then reports no height and emits no events -- forever, with
    // nothing in any log. "example.com" (no scheme) is the natural way to get this wrong.
    if (options.embedOrigin && options.embedOrigin !== '*') {
        let ok = false;
        try { ok = new URL(options.embedOrigin).origin === options.embedOrigin; } catch { ok = false; }
        if (!ok) throw new Error(`--embed-origin must be an origin such as https://example.com, or * (got ${JSON.stringify(options.embedOrigin)})`);
    }
    const { catalog, dir: catalogDir } = readTourCatalog(catalogFile);
    const outDir = path.resolve(catalogDir, options.output || catalog.outputDir || 'tour-out');

    const home = process.env.HOME || process.env.USERPROFILE;
    if (outDir === path.parse(outDir).root || (home && outDir === path.resolve(home)) || outDir === catalogDir) {
        throw new Error(`refusing to write the tour into ${displayPath(outDir)}; pick a dedicated outputDir`);
    }
    // The shell's own index.html is copied into outDir, so an outDir that overlaps a scenario's
    // directory OVERWRITES the mockup being toured -- and the run then reads the shell back as the
    // screen and reports success. build-all forbids the same overlap for the same reason.
    const inside = (parent: string, child: string) => !path.relative(parent, child).startsWith('..') && !path.isAbsolute(path.relative(parent, child));
    for (const s of catalog.scenarios) {
        const d = s.resolvedDir!;
        if (d === outDir || inside(outDir, d) || inside(d, outDir)) {
            throw new Error(`outputDir ${displayPath(outDir)} overlaps scenario "${s.slug}" (${displayPath(d)}); the shell would overwrite its index.html`);
        }
    }

    const scenariosDir = path.join(outDir, 'scenarios');
    fs.mkdirSync(scenariosDir, { recursive: true });
    // The catalog's locale and chrome strings are baked into the shell pages: first paint and the
    // load-failure path -- everything that happens before tours.json can arrive -- must speak the
    // catalog's language, not the shell's English defaults. `<` is escaped so a string containing
    // `</script>` in the catalog cannot break out of the inline island.
    // `cta` tells Vistaro Cloud's viewer script, which reads this island at boot, that the shell draws
    // its own call to action -- so the page never shows two. Added only when true, so a catalog
    // without one keeps its pages byte-identical.
    const anyCta = !!catalog.cta || catalog.scenarios.some(s => !!s.cta);
    const chrome = JSON.stringify({ locale: catalog.defaults?.locale, strings: catalog.strings || {}, theme: catalog.theme || {}, ...(anyCta ? { cta: true } : {}) }).replace(/</g, '\\u003c');
    // Analytics scripts are copied under analytics/, keeping their catalog-relative path so two
    // files with one basename cannot collide. outputDir may sit inside a site that has an analytics/
    // folder of its own, so the build removes only the files a previous build recorded writing
    // (ANALYTICS_RECORD), never the folder: a script dropped from the catalog stops being served,
    // and nothing the build did not write is touched.
    const scripts = catalog.analytics?.scripts || [];
    for (const rel of scripts) {
        const back = path.relative(outDir, path.resolve(catalogDir, rel));
        if (!back.startsWith('..') && !path.isAbsolute(back)) {
            throw new Error(`analytics.scripts: ${rel} is inside the output directory, which the build rewrites; keep it beside the catalog instead`);
        }
    }
    const analyticsDir = path.join(outDir, 'analytics');
    const record = path.join(analyticsDir, ANALYTICS_RECORD);
    if (fs.existsSync(record)) {
        let written: string[] = [];
        try { written = JSON.parse(fs.readFileSync(record, 'utf8')); } catch { written = []; }
        for (const served of Array.isArray(written) ? written : []) {
            const file = path.resolve(outDir, String(served));
            const back = path.relative(analyticsDir, file);
            if (back.startsWith('..') || path.isAbsolute(back)) continue;   // a tampered record names nothing outside
            fs.rmSync(file, { force: true });
            // Prune the folders the copy created, up to analytics/ itself, while they are empty.
            for (let d = path.dirname(file); d.startsWith(analyticsDir); d = path.dirname(d)) {
                try { if (fs.readdirSync(d).length) break; fs.rmdirSync(d); } catch { break; }
                if (d === analyticsDir) break;
            }
        }
        fs.rmSync(record, { force: true });
        try { if (!fs.readdirSync(analyticsDir).length) fs.rmdirSync(analyticsDir); } catch { /* gone or in use */ }
    }
    const scriptTags: string[] = [];
    const served: string[] = [];
    for (const rel of scripts) {
        const at = 'analytics/' + relPosix(catalogDir, path.resolve(catalogDir, rel));
        fs.mkdirSync(path.dirname(path.join(outDir, at)), { recursive: true });
        fs.copyFileSync(path.resolve(catalogDir, rel), path.join(outDir, at));
        served.push(at);
        scriptTags.push(`\n  <script src="${escapeHtml(at)}"></script>`);
    }
    if (served.length) fs.writeFileSync(record, JSON.stringify(served), 'utf8');
    for (const f of APP_FILES) {
        const dst = path.join(outDir, f);
        if (f === 'index.html') {
            // A function replacer, not a replacement string: `$&` in a catalog string would
            // re-insert the matched <script> tag and terminate the island early (the same trap
            // the embed fill below dodges with `fill`).
            const baked = fs.readFileSync(path.join(APP_DIR, f), 'utf8').replace(
                '<script src="app.js"></script>',
                () => `<script>window.__TOUR_CHROME__ = ${chrome};</script>\n  <script src="app.js"></script>${scriptTags.join('')}`,
            );
            // The replacement keys on the template's exact markup; if the shell template changes,
            // fail loudly instead of silently shipping a page whose first paint is English.
            if (!baked.includes('window.__TOUR_CHROME__')) {
                throw new Error('tour shell template changed: the chrome bake no longer applies');
            }
            fs.writeFileSync(dst, baked, 'utf8');
        } else {
            fs.copyFileSync(path.join(APP_DIR, f), dst);
        }
    }
    if (options.embed) for (const f of EMBED_FILES) fs.copyFileSync(path.join(APP_DIR, f), path.join(outDir, f));
    const embedTemplate = options.embed ? fs.readFileSync(path.join(APP_DIR, 'embed.html'), 'utf8') : '';
    const embedFiles = new Set<string>();

    // A scenario dropped from the catalog would otherwise keep its page here forever, still served
    // and still reachable by its #slug, with nothing in the build output mentioning it.
    const wanted = new Set(catalog.scenarios.map(s => s.slug));
    for (const name of fs.readdirSync(scenariosDir)) {
        const full = path.join(scenariosDir, name);
        if (wanted.has(name) || !fs.statSync(full).isDirectory()) continue;
        fs.rmSync(full, { recursive: true, force: true });
        console.log(`  removed stale scenario page: scenarios/${name}`);
    }

    const scenarios: any[] = [];
    let failures = 0;

    for (const s of catalog.scenarios) {
        const srcDir = s.resolvedDir!;
        const indexPath = path.join(srcDir, 'index.html');
        try {
            const devices = s.devices ?? catalog.defaults?.devices ?? (['desktop'] as DeviceKind[]);
            const interactive = s.interactive ?? catalog.defaults?.interactive ?? false;
            const pageDir = path.join(outDir, 'scenarios', s.slug);
            fs.mkdirSync(pageDir, { recursive: true });
            // Media is shared by every device page of a scenario, so it is copied once per scenario
            // rather than once per variant.
            const media = copyMedia(srcDir, pageDir, m => console.error(`  ${m}`));
            const written = new Set<string>();
            const variants: Record<string, any> = {};
            let label = s.label;
            let lastTimeline: Timeline | undefined;

            for (const device of devices) {
                // Loaded per device: `only` drops steps and `mobile`/`desktop` merge into them, so one
                // authored file yields two genuinely different timelines.
                const timeline = timelineFor(s, catalog, device);
                lastTimeline = timeline;
                label = label || timeline.meta.title;

                // A reel carries no titles by design, so guide-shaped validation would bury the real
                // problem under one "needs a title" error per step. Say the actual thing instead.
                if (isReel(timeline)) {
                    throw new Error('timeline is kind: "reel": a tour needs titled steps for its captions and step navigation (a reel is a silent clip with none). Use `build --embed` for a reel, or set meta.kind to "guide"');
                }
                // Guide-shaped: the shell shows a title per step in its caption and its ticks, so an
                // untitled visible step is an error here even though it is only a warning elsewhere.
                const issues = validateTimeline(timeline, { guide: true });
                const errors = issues.filter(i => i.level === 'error');
                for (const i of issues) console.error(`  ${i.level === 'error' ? 'error  ' : 'warning'}  ${s.slug} (${device}): ${i.message}`);
                if (errors.length && !options.force) throw new Error(`${errors.length} validation error(s); fix them or pass --force`);

                // width/height in the catalog describe the DESKTOP canvas. Applied to a phone they
                // produced a 1920-wide "mobile" page, which is the bug the device split exists to avoid;
                // mobile takes the standard 390x844 unless the catalog overrides it per device.
                const vp = device === 'mobile'
                    ? resolveViewport({ device, width: catalog.defaults?.mobile?.width, height: catalog.defaults?.mobile?.height })
                    : resolveViewport({ device, width: catalog.defaults?.width, height: catalog.defaults?.height });
                // Click-through hides the fake cursor unless the scenario asks for one: the visitor has
                // their own pointer, and a second one parked "pressed" on the target reads as a click
                // that already happened.
                const html = buildTourPage(fs.readFileSync(indexPath, 'utf8'), timeline, {
                    cursor: s.cursor ?? (interactive ? 'none' : catalog.defaults?.cursor ?? timeline.meta.cursor),
                    interactive,
                });
                // The device is in the FILE name, never implied: an unsuffixed pair would have the
                // second build silently overwrite the first, leaving a desktop page in a phone frame.
                const file = `index-${device}.html`;
                fs.writeFileSync(path.join(pageDir, file), html, 'utf8');
                written.add(file);

                const shown = timeline.steps.filter(st => st.guide !== false && st.title);
                variants[device] = {
                    page: `scenarios/${s.slug}/${file}`,
                    viewport: { width: vp.width, height: vp.height },
                    durationMs: computeDurationMs(timeline),
                    stepCount: shown.length,
                    // st.index (authored, 1-based) like guide.json and the manifest -- not the array
                    // position; the message protocol's 0-based positions are a bridge-internal matter.
                    steps: timeline.steps.map(st => ({
                        index: st.index, id: st.id, action: st.action, title: st.title || '',
                        subtitle: st.subtitle || '', note: st.note || '',
                        hidden: st.guide === false || !st.title,
                    })),
                };
                console.log(`  ${s.slug.padEnd(20)} ${device.padEnd(8)} ${shown.length} steps · ${(computeDurationMs(timeline) / 1000).toFixed(1)}s · ${vp.width}x${vp.height}${media ? ` · ${media} media` : ''}`);
            }

            // A device dropped from the catalog (or an older naming scheme) leaves a page that is
            // still served and still reachable; same reason stale scenario directories are pruned.
            for (const name of fs.readdirSync(pageDir)) {
                if (!/^index(-[a-z]+)?\.html$/.test(name) || written.has(name)) continue;
                fs.rmSync(path.join(pageDir, name), { force: true });
                console.log(`  removed stale page: scenarios/${s.slug}/${name}`);
            }

            if (options.embed) {
                for (const device of devices) {
                    // Same reason the scenario page carries its device: an unsuffixed pair would have
                    // the second build overwrite the first, and the host picks the variant by name.
                    const file = `embed-${s.slug}-${device}.html`;
                    // Function replacements, not strings: `$&`, `` $` ``, `$'` and `$$` are special
                    // in a replacement string, so a label containing one would be mangled.
                    const fill = (v: string) => () => v;
                    fs.writeFileSync(path.join(outDir, file), embedTemplate
                        .replace(/__ROOT__/g, fill(''))
                        .replace(/__SCENARIO__/g, fill(s.slug))
                        .replace(/__DEVICE__/g, fill(device))
                        .replace(/__AUTOPLAY__/g, fill('none'))
                        .replace(/__ORIGIN__/g, fill(escapeHtml(options.embedOrigin || '*')))
                        .replace(/__CHROME__/g, fill(chrome))
                        .replace(/__TITLE__/g, fill(escapeHtml(label || s.slug)))
                        // The team's analytics tags subscribe to the event stream in embeds too.
                        .replace('<script src="app.js"></script>', () => '<script src="app.js"></script>' + scriptTags.join('')), 'utf8');
                    embedFiles.add(file);
                }
                // The snippet is per scenario, not per device: it picks the variant itself, because
                // the embedding page is the only place the visitor's real viewport is known.
                const snippet = `embed-${s.slug}.snippet.html`;
                const tallest = Math.max(...devices.map(d => Math.round(variants[d].viewport.height * 0.55) + 190));
                fs.writeFileSync(path.join(outDir, snippet), tourEmbedSnippet(s.slug, label || s.slug, devices, tallest), 'utf8');
                embedFiles.add(snippet);
                console.log(`  ${''.padEnd(20)} ${'embed'.padEnd(8)} ${devices.map(d => `embed-${s.slug}-${d}.html`).join(' · ')} + ${snippet}`);
            }

            scenarios.push({
                slug: s.slug, label: label || s.slug, blurb: s.blurb || '', group: s.group, devices, variants,
                // Both only when set, so a catalog without them keeps a byte-identical tours.json.
                ...(interactive ? { interactive: true } : {}),
                ...(s.cta !== undefined ? { cta: s.cta } : {}),
            });
            // Same convention as build/guide: the event lands in the source directory, paths relative
            // to it, so `tour` leaves the same kind of trail every other producing command leaves.
            const configRel = s.resolvedConfig ? relPosix(srcDir, s.resolvedConfig) : undefined;
            recordEvent(srcDir, {
                command: 'tour', scenario: s.slug, config: configRel, devices,
                output: relPosix(srcDir, outDir),
                steps: variants[devices[0]]?.stepCount,
                locale: lastTimeline?.locale ?? lastTimeline?.meta.locale,
                contentHash: hashGuideDir(srcDir, { config: s.resolvedConfig }),
            });
        } catch (e: any) {
            failures++;
            console.error(`  error   ${s.slug}: ${e.message}`);
        }
    }

    if (!scenarios.length) throw new Error('no scenario could be built');

    // A scenario dropped from the catalog (or a device dropped from it) leaves an embed page that a
    // customer's site is very likely still framing, so it must not be left silently behind.
    //
    // A scenario that FAILED this run is a different case and must be left alone. It wrote nothing,
    // so it is absent from `embedFiles`, but it is still in the catalog and its scenario page is
    // still on disk (that prune keys on the catalog, above). Deleting only its embed pages would
    // break the customer's site over a validation error the next run may well fix, while leaving
    // the orphaned scenario page behind -- the worst of both. Only a slug the catalog no longer
    // claims is stale, so failed slugs are held here exactly as the scenario prune holds them.
    if (options.embed) {
        const claimed = new Set(catalog.scenarios.map(s => s.slug));
        const built = new Set(scenarios.map(s => s.slug));
        for (const name of fs.readdirSync(outDir)) {
            const m = /^embed-(.+?)(?:-(?:desktop|mobile))?\.(?:snippet\.)?html$/.exec(name);
            if (!m || embedFiles.has(name)) continue;
            // Two ways a leftover is genuinely stale, and one way it is not:
            //   the catalog no longer claims the slug            -> gone for good, remove;
            //   the slug rebuilt fine but did not write this file -> a dropped device, remove;
            //   the slug is claimed but FAILED this run           -> keep.
            if (claimed.has(m[1]) && !built.has(m[1])) continue;
            fs.rmSync(path.join(outDir, name), { force: true });
            console.log(`  removed stale embed page: ${name}`);
        }
    }

    if (!options.embed) {
        const left = fs.readdirSync(outDir).filter(n => /^embed-.+\.(?:snippet\.)?html$/.test(n));
        if (left.length) {
            console.error(`  warning  ${left.length} embed page(s) from an earlier --embed build are still here and may be framed by another site;`);
            console.error(`           they now point at scenario pages this build may have changed. Re-run with --embed, or delete them.`);
        }
    }

    fs.writeFileSync(path.join(outDir, 'tours.json'), JSON.stringify({
        version: 1,
        generatedAt: new Date().toISOString(),
        product: catalog.product || {},
        rail: catalog.rail || {},
        groups: catalog.groups || [],
        // The shell's own words travel with the data: defaults.locale becomes <html lang> and the
        // document title, strings overrides any chrome string. Both are dropped when absent, so a
        // catalog that never heard of them builds byte-identical tours.json to before.
        locale: catalog.defaults?.locale,
        strings: catalog.strings,
        theme: catalog.theme,
        cta: catalog.cta,
        // Only the beacon travels: the scripts are already loaded by the page itself.
        analytics: catalog.analytics?.beacon ? { beacon: catalog.analytics.beacon } : undefined,
        scenarios,
    }, null, 2) + '\n', 'utf8');

    const embedCount = scenarios.reduce((n, s) => n + s.devices.length, 0);
    console.log(`\nWrote ${displayPath(outDir)}: index.html + tours.json + ${scenarios.length} scenario page(s)${options.embed ? ` + ${embedCount} embed page(s) + vistaro-tour.js` : ''}.`);
    const rel = relPosix(process.cwd(), outDir);
    console.log(`  serve it:  npx http-server ${rel.startsWith('..') ? displayPath(outDir) : rel} -p 8080   (any static host works)`);
    if (options.embed) {
        console.log(`  embed it:  <script type="module" src=".../vistaro-tour.js"></script>`);
        console.log(`             <vistaro-tour src="<tour url>/" scenario="${scenarios[0].slug}" autoplay="inview"></vistaro-tour>`);
    }
    if (failures) { console.error(`\n${failures} scenario(s) failed.`); process.exitCode = 1; }
}
