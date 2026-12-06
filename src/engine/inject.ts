import * as fs from 'fs';
import * as path from 'path';
import { Timeline, computeDurationMs, reelOptions, isReel, AutoplayMode, DEFAULT_CPS, brandOf, introMs, outroMs, LOGO_PLACES } from './schema';

/** Absolute path of the plain-JS browser runtime, read from disk and injected as text. */
export const RUNTIME_PATH = path.join(__dirname, 'runtime.js');
/** Absolute path of the tour scheduler injected beside the runtime for a tour scenario page. */
export const TOUR_BRIDGE_PATH = path.join(__dirname, 'tour-bridge.js');

let cachedRuntime: string | undefined;
let cachedBridge: string | undefined;

/** Source of src/engine/runtime.js (cached after first read). */
export function runtimeSource(): string {
    if (cachedRuntime === undefined) cachedRuntime = fs.readFileSync(RUNTIME_PATH, 'utf8');
    return cachedRuntime;
}

/** Source of src/engine/tour-bridge.js (cached after first read). */
export function tourBridgeSource(): string {
    if (cachedBridge === undefined) cachedBridge = fs.readFileSync(TOUR_BRIDGE_PATH, 'utf8');
    return cachedBridge;
}

export type CursorStyle = 'mac' | 'windows' | 'none';

export interface InjectOptions {
    /** CLI cursor override; falls back to meta.cursor, then 'mac'. */
    cursor?: CursorStyle | string;
    loop?: boolean;
    drift?: boolean;
    resetFocusStyles?: boolean;
    /** Root zoom for a scaled recording (see ViewportOptions.scale); 1 leaves the page alone. */
    zoom?: number;
    /** Profile chrome overrides; each falls back to what meta.kind / meta.reel resolve to. */
    spotlight?: boolean;
    ripple?: boolean;
    subtitles?: boolean;
    autoplay?: AutoplayMode;
    /** Override the computed playback length (used for the loop reload). */
    durationMs?: number;
}

/** How the burned-in subtitle chip is drawn: the guide's translucent glass pill or the reel's
 *  flat stadium bar (bigger type, wider wrap, nothing decorative). Resolved from meta.kind. */
export type SubtitleStyle = 'glass' | 'stadium';

export interface BootOptions {
    cursor: CursorStyle;
    loop: boolean;
    drift: boolean;
    resetFocusStyles: boolean;
    /** Chrome: the runtime's own primitives early-return when these are off. */
    spotlight: boolean;
    ripple: boolean;
    subtitles: boolean;
    /** Multiplies the automatic subtitle chip size (meta.subtitleScale, default 1). */
    subtitleScale: number;
    subtitleStyle: SubtitleStyle;
    /** Carried for a later phase; the runtime stores it without acting on it yet. */
    autoplay: AutoplayMode;
    /**
     * `:root { zoom: N }`, emitted with the rest of the runtime CSS so it is in place before first
     * paint. Pairs with an N-times-larger viewport to record at N pixels per CSS pixel.
     */
    zoom: number;
    durationMs: number;
    /** Typing speed used when a `type` step has no `cps` (schema DEFAULT_CPS). */
    defaultCps: number;
    /** meta.motion.cursor === 'natural': distance-scaled travel with an arc. Absent for the default, so the boot object is unchanged. */
    cursorMotion?: 'natural';
    timeline?: { meta: Record<string, any>; steps: any[] };
    cursorPoint?: { x: number; y: number } | null;
    /** meta.brand, normalized for the runtime (cards carry their resolved length in ms). Absent for an unbranded timeline, so its boot object is unchanged. */
    brand?: BrandBoot;
}

export interface BrandCardBoot { title: string; subtitle?: string; ms: number; background?: string; color?: string }
export interface BrandBoot {
    accent?: string;
    caption?: { font?: string; color?: string; background?: string; radius?: string | number };
    cursor?: string;
    logo?: { src: string; place: string; height?: number };
    intro?: BrandCardBoot;
    outro?: BrandCardBoot;
}

/** The runtime's view of meta.brand: only well-formed tokens, string logo expanded, card lengths in ms. */
export function brandBoot(timeline: Timeline): BrandBoot | undefined {
    const b = brandOf(timeline);
    if (!b) return undefined;
    const s = (v: unknown) => (typeof v === 'string' && v.trim() ? v : undefined);
    const out: BrandBoot = {};
    if (s(b.accent)) out.accent = b.accent;
    if (s(b.cursor)) out.cursor = b.cursor;
    if (b.caption && typeof b.caption === 'object') {
        const c = b.caption;
        const cap: BrandBoot['caption'] = {};
        if (s(c.font)) cap.font = c.font;
        if (s(c.color)) cap.color = c.color;
        if (s(c.background)) cap.background = c.background;
        if (s(c.radius) || (typeof c.radius === 'number' && c.radius >= 0)) cap.radius = c.radius;
        if (Object.keys(cap).length) out.caption = cap;
    }
    const logo = typeof b.logo === 'string' ? { src: b.logo } : b.logo;
    if (logo && typeof logo === 'object' && s(logo.src)) {
        out.logo = { src: logo.src!, place: LOGO_PLACES.includes(logo.place as string) ? logo.place! : 'top-right' };
        if (typeof logo.height === 'number' && logo.height > 0) out.logo.height = logo.height;
    }
    for (const [key, ms] of [['intro', introMs(timeline)], ['outro', outroMs(timeline)]] as const) {
        const card = b[key];
        if (!card || !ms || !s(card.title)) continue;
        out[key] = { title: card.title!, ms, ...(s(card.subtitle) ? { subtitle: card.subtitle } : {}), ...(s(card.background) ? { background: card.background } : {}), ...(s(card.color) ? { color: card.color } : {}) };
    }
    return out;
}

function normalizeCursor(c: unknown): CursorStyle {
    return c === 'windows' || c === 'none' ? c : 'mac';
}

/** Resolve the options handed to `__vistaro.boot` from timeline meta + CLI overrides. */
export function bootOptions(timeline: Timeline, opts: InjectOptions = {}, withTimeline = true): BootOptions {
    const meta = timeline.meta || {};
    // The profile resolves the chrome; a CLI override still wins over it.
    const reel = reelOptions(timeline);
    const boot: BootOptions = {
        cursor: normalizeCursor(opts.cursor ?? meta.cursor ?? 'mac'),
        loop: opts.loop ?? reel.loop,
        drift: opts.drift ?? (meta.drift !== undefined ? !!meta.drift : true),
        resetFocusStyles: opts.resetFocusStyles ?? !!meta.resetFocusStyles,
        spotlight: opts.spotlight ?? reel.spotlight,
        ripple: opts.ripple ?? reel.ripple,
        subtitles: opts.subtitles ?? reel.subtitles,
        // isFinite matches the schema validation: an Infinity here would become "Infinitypx" in the
        // chip's var() and silently fall back to the inherited font size.
        subtitleScale: typeof meta.subtitleScale === 'number' && Number.isFinite(meta.subtitleScale) && meta.subtitleScale > 0 ? meta.subtitleScale : 1,
        // A reel's caption is the voiceover: the flat stadium bar. Guides keep the glass chip.
        subtitleStyle: isReel(timeline) ? 'stadium' : 'glass',
        autoplay: opts.autoplay ?? reel.autoplay,
        zoom: opts.zoom && opts.zoom > 0 ? opts.zoom : 1,
        durationMs: opts.durationMs ?? computeDurationMs(timeline),
        defaultCps: DEFAULT_CPS,
    };
    if (meta.motion && typeof meta.motion === 'object' && (meta.motion as any).cursor === 'natural') boot.cursorMotion = 'natural';
    const brand = brandBoot(timeline);
    if (brand) boot.brand = brand;
    if (withTimeline) boot.timeline = { meta: { title: meta.title, slug: meta.slug, locale: meta.locale }, steps: timeline.steps };
    return boot;
}

/** JSON safe to embed inside a <script> element. */
export function scriptJson(value: unknown): string {
    return JSON.stringify(value).replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
}

const START = '<!-- vistaro-runtime:start -->';
const END = '<!-- vistaro-runtime:end -->';

/** Remove a previously injected runtime block so build is idempotent on its own output. */
export function stripRuntime(html: string): string {
    const s = html.indexOf(START);
    const e = html.indexOf(END);
    if (s === -1 || e === -1 || e < s) return html;
    return html.slice(0, s) + html.slice(e + END.length);
}

/**
 * Inline the runtime plus a `__vistaro.boot({...})` call before </body>.
 * The page self-plays when opened directly; a Playwright driver sets
 * `window.__VISTARO_DRIVEN = true` before load to keep the in-page scheduler off.
 */
export function buildAnimatedHtml(html: string, timeline: Timeline, opts: InjectOptions = {}): string {
    const boot = bootOptions(timeline, opts, true);
    // data-vistaro-rerun="false": restart() re-executes classic body scripts (so a mockup's listeners
    // survive a replay), and this block must never re-run -- a second boot would re-create the
    // scheduler and re-snapshot the already-played state.
    const block = `\n${START}\n<script data-vistaro-rerun="false">\n${runtimeSource()}\nwindow.__vistaro.boot(${scriptJson(boot)});\n</script>\n${END}\n`;
    let out = stripRuntime(html);
    if (/<\/body>/i.test(out)) out = out.replace(/<\/body>/i, `${block}</body>`);
    else out += block;
    return out;
}

/**
 * A scenario page for the tour shell: the same mockup, the same runtime, plus the message-driven
 * scheduler. Three things differ from `build`:
 *   - `autoplay: 'message'` so the page never starts on its own (the shell owns playback);
 *   - `subtitles: false` because the shell draws the caption in its own chrome, where it can be
 *     selected, translated by the browser, and read by a screen reader;
 *   - `loop: false` -- looping is the shell's call, made after the last step reports in.
 * The timeline travels with the page so the scheduler can replay any prefix of it instantly.
 */
export interface TourPageOptions extends InjectOptions {
    /** Click-through: the bridge parks on click/focus/type/hover steps until the visitor acts. */
    interactive?: boolean;
}

export function buildTourPage(html: string, timeline: Timeline, opts: TourPageOptions = {}): string {
    const boot = bootOptions(timeline, {
        ...opts,
        subtitles: false,
        autoplay: 'message',
        loop: false,
        // Drift scales <body> to 1.025 from a centred origin, which overhangs the viewport by 1.25%
        // per edge (16px at 1280). In a fullscreen video that overhang is merely off-screen; inside a
        // tour canvas it is CROPPED by the frame, so a full-bleed panel loses 16px of itself and its
        // spotlight ring with it. Same reason live pages default it off. An author still opts in.
        drift: opts.drift ?? (timeline.meta.drift !== undefined ? !!timeline.meta.drift : false),
    }, true);
    // `interactive` is added only when set, so a watched scenario's page stays byte-identical.
    const payload = { meta: { tailMs: timeline.meta?.tailMs, ...(opts.interactive ? { interactive: true } : {}) }, steps: timeline.steps };
    // data-vistaro-rerun="false" for the same reason as buildAnimatedHtml: a restart() must not
    // re-create the tour scheduler.
    const block = `\n${START}\n<script data-vistaro-rerun="false">\n${runtimeSource()}\n${tourBridgeSource()}\n`
        + `window.__vistaro.boot(${scriptJson(boot)});\nwindow.__tour.boot(${scriptJson(payload)});\n</script>\n${END}\n`;
    let out = stripRuntime(html);
    if (/<\/body>/i.test(out)) out = out.replace(/<\/body>/i, `${block}</body>`);
    else out += block;
    return out;
}
