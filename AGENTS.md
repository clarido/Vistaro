# Agent manual: Vistaro CLI

This is the manual for an AI agent (Claude Code, Codex, Antigravity) or a person driving the CLI. It turns a **screen** (`index.html`) plus a **timeline** (`vistaro.config.json`) into a demo **video** (MP4 + subtitles + chapters, optional narration), a **step-by-step help guide** (`guide.json` / `guide.md` / `guide.html` + frames), and the same for **every language**, and it can do that against a **live web page** instead of a mockup. The same engine also produces **marketing reels**: short, silent, looping product clips for a homepage, shipped as video or as an embeddable page. `help.catalog.json` + `build-all` produce a whole help site's worth of guides in one command.

You are the LLM. You write the screen and the timeline yourself; the CLI needs **no API key** for anything below except the optional `extract`/`animate` commands.

## Setup

```bash
npm install --save-dev vistaro
```

**Vistaro installs no browser; it runs one the machine already has**: Playwright's matching Chromium build when present, else another Playwright Chromium, else Google Chrome, Microsoft Edge or Chromium. It says on stderr when it uses a substitute, and stops with the ways to fix it when there is none. The first video export fetches the small recorder Playwright needs (about 1 MB). Do not run `npx playwright install chromium` on a machine that has a browser.

`VISTARO_BROWSER` overrides the choice: a path runs that browser and no other; `playwright` allows only Playwright's own build. Two browser versions can draw text slightly differently, so set `playwright` where pixels are compared across machines (`build-all --diff` in CI) and install that build there.

Every command below is written `npx vistaro <command>`, the npm install. **In a clone of the repository, use `npx tsx cli.ts <command>` instead** (after `npm install` there). The generated [CLI reference](#cli-reference) and the hints the CLI prints use the npm form.

Node >= 20.6. TypeScript runs through `tsx` (no build step). ffmpeg comes with it (`ffmpeg-static`); when npm 12 or pnpm skip its download, the first `export` fetches it before recording. Narration uses `OPENAI_API_KEY` when set, else macOS `say`.

### Upgrading from 2.x

3.0 renamed everything to `vistaro`, with no fallback. In each demo directory, and in anything that embeds Vistaro output:

| 2.x | 3.0 |
|---|---|
| `anim.config.json` | `vistaro.config.json` |
| `anim.manifest.json` | `vistaro.manifest.json` |
| `<anim-tour>`, `anim-tour.js` | `<vistaro-tour>`, `vistaro-tour.js` |
| `postMessage({ source: 'anim-cli', … })` | `postMessage({ source: 'vistaro', … })` |
| `window.__anim`, `anim:ready` / `anim:step` / `anim:play` / `anim:skipped` events | `window.__vistaro`, `vistaro:*` events |
| `data-anim-rerun`, `ANIM_DEBUG` | `data-vistaro-rerun`, `VISTARO_DEBUG` |
| the `screenshot-animator` command | `vistaro` |

A directory that still has only `anim.config.json` stops with an error naming both files. Rebuild the embeds and tours you host (`build --embed`, `tour --embed`) and replace the snippets you pasted, since their element and message names changed.

## Workflow

Every command below prints what it wrote; `npx vistaro --help` and `npx vistaro <command> --help` are the reference.

1. **Write the screen.** Put a faithful mockup of the UI in `<dir>/index.html` (inline CSS, real element ids/classes; when the user pasted screenshots, reproduce each one; several screens can live in one file as sections you fade between). Media files referenced from `index.html` go next to it.
2. **Write the timeline.** `npx vistaro capabilities --json` lists the vocabulary -- every action, step and `meta` field, easing and studio preset -- from the registry the validator itself uses, so it is never behind the engine; the tables under [Timeline](#timeline-vistaroconfigjson) are the same data. `npx vistaro init-config <dir>` scaffolds `<dir>/vistaro.config.json` in object form; edit it to match your selectors. Give every step an explicit `id` (translations and guide frames attach to it) and every numbered step a `title` (its heading in the guide); keep a guide to about ten numbered steps and hide choreography with `"guide": false`.
3. **Check.** `npx vistaro check <dir>` validates the schema and timing statically, then replays the timeline in a headless browser and probes every target right before its step (missing, hidden, 0x0, clipped, off-screen), naming the first match when a selector matches several. Fix errors; read the warnings. A `camera` step also reports its framing as facts -- the window, what is in frame, what is cut by the frame edge, content coverage -- with the structured report on the step's info issue in `--json`, and warns when the zoomed window is mostly background: a zoom in the wrong place reads as text, not as something you need eyes on a video for. An `animate` step that reveals its target from `opacity 0`/`scale 0` warns when the element is not pre-hidden in CSS (it would sit visible until the step's time), and a subtitle chip that cannot dodge the target, the cursor and the content a camera push framed warns too. `--trace` writes `<dir>/trace.json`: one record per step with the cursor point, the cursor's travel into the step (from, to, distance, travel time, arc, and whether a following camera panned with it), the spotlight box, the placed subtitle chip and the active camera window in authored px, so "where did everything sit when this step ran" is a file you read (two known approximations: the chip record keeps its last text until the next cue even while it fades out, and the spotlight box carries the few-px pulse drift this manual documents; on a live page a record whose geometry is all null marks a step that ran across a navigation).
4. **Build.** `npx vistaro build <dir>` writes `<dir>/animated.html`, a self-playing page with the cursor, spotlight, ripple, camera and subtitles injected, for humans to open in a browser (run `build` again after editing `index.html`; it is a generated file, not tracked). `export` does not read it: with an `vistaro.config.json` present it always records `index.html` with the runtime injected, so the video can never disagree with `check`/`preview`.
5. **Preview and iterate.** `npx vistaro preview <dir>` writes `<dir>/preview.png`, one labelled frame per step (`--step N` writes a single full-size `preview-step-N.png`). **Read the PNG** with your image tool, fix the timeline (a badly placed camera, a subtitle that overlaps, a step that fires too early), and repeat 3 to 5 until the frames look right. The step sheet shows endpoints; when the *travel* is the question (a camera mid-pan, the cursor's glide, typing as it lands), `preview <dir> --motion` samples a real playback pass into `preview-motion.png` instead -- the same scheduler the exported video runs under, subtitles and all.
6. **Export.** `npx vistaro export <dir> -o demo.mp4 --guide --narration` records the video (length computed from the timeline plus `meta.tailMs`), writes `demo.vtt`, embeds chapters for titled steps, mixes the narration, then captures the guide into `<dir>/guide/`. `--clips mp4` also cuts one clip per step; `--clips gif` keeps the master's full size on purpose, which is about 1.9 MB per 2 seconds at 1920x1080, so pick `mp4` unless a clip has to be a GIF. A `.gif` output skips audio, chapters and subtitles. To review the exported artifact without watching it: `npx vistaro filmstrip demo.mp4` writes `demo.strip.png`, the whole clip as one labelled grid of samples (`--diff demo.motion.json` adds what-moved-when-where as JSON, per interval, with each change's bounding box in frame fractions) -- the encode-level check that page-side previews cannot give, and the only way to notice *unintended* motion, since nothing that was never authored shows up in any authored-intent check.
7. **Localize.** `npx vistaro localize <dir> fr` scaffolds `<dir>/locales/fr/` and a pre-filled `strings.fr.json`; translate the strings and the visible text of the copied `index.html`, then `check`, `build`, `export` that directory. See [Localization](#localization).
8. **Build everything.** Describe the guides once in `help.catalog.json` and run `npx vistaro build-all --changed-only --diff`. See [Catalog and build-all](#catalog-and-build-all).

For a **live app** replace steps 1 and 4 with selectors in the real page and use `record` instead of `export`. See [Live pages](#live-pages).

For a **marketing reel** set `"kind": "reel"` in `meta`. The guide chrome and the guide validations switch off, so steps need no `title` and the ten-step guideline does not apply; write the motion instead, mostly `animate` and `camera`. Step 6 loses `--guide` and `--narration` and ships an MP4, a WebM, a poster and a GIF in one command; step 4 gains `--embed` for the looping page. Steps 7 and 8 are unchanged, and one responsive mockup covers both form factors through `--device` plus per-step `mobile`/`desktop` overrides and `only`. **Read [Authoring a reel](#authoring-a-reel-four-constraints-that-are-not-guessable) before you write the screen**: all four constraints there fail silently, producing a plausible-looking clip that is wrong.

For an **interactive tour** -- a demo canvas with a rail of scenarios the visitor picks from, each playing step by step with play/pause and per-step navigation -- keep the timeline exactly as it is and replace steps 4 to 6 with `npx vistaro tour`. Nothing is captured and nothing is encoded: a scenario page is the mockup itself with the runtime and the tour scheduler injected, so it stays crisp at any size and weighs what its HTML weighs. Several scenarios normally share one screen; see [Tours](#tours). `tour --embed` also writes an `<vistaro-tour>` element so a scenario can be dropped into a marketing page.

Cinematic polish is built in: click/focus/type/highlight/hover steps get a glowing spotlight on the target and a click ripple, `camera` pushes in on an element, `scroll` brings it into view, the cursor glides with a slight drift, and subtitles are drawn as an overlay. The subtitle chip is sized to the recorded frame -- about 4% of its height (45 px at 1080p, a 20 px floor, keyed on width in portrait) -- so it stays legible when a page shows the video at a fraction of its recording size; the size is computed in authored px rather than `vw`/`vh`, because viewport units resolve against the scaled viewport and then paint multiplied by the root zoom, doubling their share of the frame on a `--scale` recording. The chip also gets out of the way on its own, with nothing to author: it sits bottom-centre unless that would cover the spotlighted target, the cursor or -- while a camera push-in (scale > 1) is showing -- the content that push framed (the camera centres its own target, so the target is safe; everything around it slides toward the frame edges, straight under the chip's home), in which case it moves to the top band or a corner, re-checked every time a highlight lands, the cursor travels or a camera move settles; it keeps its spot while that spot stays clear, and every new cue starts again from the bottom (`meta.subtitleScale` retunes the automatic size; a step's `subtitlePlace` pins its cue outright). There is nothing to paste into `index.html`. A reel turns the spotlight, ripple and subtitle bar off and carries its motion with `animate` and `camera` instead; set `"cursor": "none"` too unless the clip is demonstrating a click. A reel that switches subtitles back on gets a different chip on purpose: a flat stadium bar (near-opaque capsule, no blur, border or shadow, type at 5% of frame height on a one-line-first wrap) -- a reel's caption is the voiceover of a muted autoplay clip watched at a fraction of its width, and the translucent glass pill merges with an app's own dark cards.

## Timeline: `vistaro.config.json`

Object form (a bare array of steps is still accepted):

```json
{
  "meta": { "title": "Create your first report", "slug": "create-first-report", "app": "My App", "locale": "en", "cursor": "mac", "tailMs": 2500 },
  "steps": [
    { "id": "intro",  "time": "0s",   "action": "fadeIn", "target": "body", "title": "Overview", "subtitle": "Welcome to the dashboard.", "narration": "Start on the dashboard to review your reports." },
    { "id": "open",   "time": "2s",   "action": "click", "target": ".btn-primary", "title": "Open the report builder", "subtitle": "Click the primary button to begin.", "note": "The button is in the top-right corner." },
    { "id": "prompt", "time": "3.5s", "action": "type", "target": ".chat-input", "value": "Generate a report", "title": "Describe the report", "translatable": true },
    { "id": "zoom",   "time": "5.5s", "action": "camera", "target": ".chat-input", "scale": 1.3, "duration": 2, "guide": false },
    { "id": "notice", "time": "8s",   "action": "highlight", "target": "#status", "title": "Watch the status" },
    { "id": "result", "time": "10s",  "action": "transitionScreen", "target": "#screen2", "duration": 0.8, "title": "Review the result" }
  ]
}
```

<!-- capabilities:start -->
Generated from the capability registry in `src/engine/schema.ts` by `npm run docs`; do not edit by hand. `npx vistaro capabilities --json` prints the same data for an agent.

### `meta`

| Field | Meaning |
|---|---|
| `title` | Guide title (H1 of `guide.md`, `<title>` of `guide.html`, `meta.title` string key). |
| `slug` | Identifier used in `guide.json`; defaults to the directory name. |
| `app` | Application name shown in the guide. |
| `url` | Default page for `record` (live pages). |
| `locale` | Language of the inline text (default `en`). |
| `tailMs` | Hold after the last step, default 2500 (`--tail` overrides). |
| `subtitleScale` | Multiplier on the automatic subtitle chip size (font and wrap width), default `1`; `1.4` makes it 40% bigger. The chip is sized to the recorded frame (~4% of its height) and repositioned out of the way of the cursor and the spotlight automatically, so there is nothing to author here unless the design wants it louder or quieter. |
| `cursor` | `mac`, `windows` or `none` (default `mac`). |
| `resetFocusStyles` | Before each step, reset every `.input` and `button` in the page to fixed light colours (border `#E2E8F0`, no shadow, `#FAFAFA` background, `#3B82F6` for `.btn-primary`): a crutch for mockups built with those classes, not a general focus-outline reset. |
| `drift` | Slight page drift while the cursor glides (default on for mockups; off on live pages, where a transformed `<body>` can break a real app's fixed layout, unless `"drift": true`). |
| `voice` | `{ "openai": "alloy", "say": "Samantha" }` narration voices per engine. |
| `kind` | `guide` (default) or `reel`. A reel is a silent marketing clip: no spotlight, ripple or subtitle bar, no guide-shaped validation, and `--guide` on it is an error. |
| `reel` | Overrides of whatever `kind` implies: `spotlight`, `ripple`, `subtitles`, `loop` (booleans), `autoplay` (`immediate`, `inview`, `message`), `poster` (`last` (default), `first`, or a time such as `"3.2s"`). An explicit value always beats the profile default. |
| `motion` | Named durations and default easings, set once instead of per step: `fast`, `base`, `slow` (seconds), `ease` (default easing for `animate` and `camera`) and `cameraEase` (wins for `camera`). An action with no `duration` reads its token when this object sets it -- `animate` → `base`, `fadeIn` → `base`, `transitionScreen` → `base`, `camera` → `slow`, `overlay` → `fast` -- and keeps its built-in default otherwise, so a timeline without `motion` renders exactly as before. A step may also name a token: `"duration": "fast"` (unset tokens mean fast 0.2 s, base 0.4 s, slow 1.2 s). See the motion tokens table below. |
| `brand` | The brand kit the video wears: `accent` (spotlight, ripple, step badge), `caption` (`font`, `color`, `background`, `radius`), `cursor` (pointer fill), `logo` (an image path relative to `index.html`, or `{ src, place, height }`), `intro` / `outro` cards (`title`, `subtitle`, `duration`, `background`, `color`). Or a path, relative to the timeline, to a shared JSON brand file holding the same object. Values go into CSS verbatim; `check` warns on an unknown token and on caption or card text below 4.5:1 contrast. See the brand tokens table below. |
| `audio` | The video's sound, opt-in: `click` (`true` for a short synthesized tick under every click step, or a path to your own sound), `music` (a path to a bed you bring, looped to the length and faded out; none is bundled), `musicVolume` (dB, default -18), `duck` (default `true`: the bed dips under narration) and `loudness` (the integrated LUFS the final mix is normalised to, default -16; -14 suits most social platforms). Paths are relative to the timeline. Without it the audio is exactly what it was; a reel is silent unless it sets this. |
| `reset` | Live pages: a shell command run before each pass over the app (the recording, then the `--guide` replay), e.g. `"npm run db:seed"` or `"curl -X POST http://localhost:3000/api/test/reset"`. It runs in the shell, in the CLI's working directory, so a timeline is executable content: it runs only when you pass `--allow-reset`, and the command refuses rather than silently skipping a reset the timeline depends on. `--reset-cmd` gives your own command instead and never needs the flag. See [Live pages](#live-pages). |

### Steps

| Field | Meaning |
|---|---|
| `id` | Stable identifier. Strings files and guide frames attach to it; auto ids (`step-03`) shift when a step is inserted, so `check`/`localize` warn about them once a strings file exists. |
| `time` | **Moment of the interaction** (the click, the first typed character, the highlight pulse): `"2s"`, `"2000ms"` or a number of seconds. The cursor starts travelling up to 950 ms earlier (lead = min(950 ms, gap to the previous step, time)). Steps must be in order. |
| `action` | See the actions table below. |
| `target` | CSS selector. Required for click, focus, type, highlight, hover, scroll, fadeIn, transitionScreen, animate, overlay. A 0x0 target (an empty caret span) is spotlighted through its sized ancestor. |
| `value` | Text for `type` (typed at `cps` characters per second, default 25) or the key for `press` (`Enter`, `Tab`, `Control+K`). |
| `cps` | `type`: characters per second (default 25). |
| `title` | Step heading in the guide and the chapter name in the MP4. Every numbered guide step needs one: `check` warns, and `guide` / `export --guide` / `record --guide` refuse without it (the fallback verbs are English and would leak into a localized guide). Hide choreography steps with `"guide": false` instead. |
| `subtitle` | Shown in the video's subtitle bar from `time` until the next subtitle (held at most 4 s, at least 1 s) and written to the `.vtt`; also the narration text when `narration` is absent. `null` clears the bar. Nothing to author about placement: the bar moves itself out of the way of the target, the cursor and the content a camera push framed. |
| `subtitlePlace` | Pins this step's cue to one placement (`bottom`, `top`, `bottom-left`, `bottom-right`, `top-left`, `top-right`), taking it out of the automatic dodge for as long as the cue runs -- for a composition the author knows, like a camera push framing low content. `check` still warns when a pinned cue covers something. |
| `narration` | Text spoken at `time` with `--narration` (mixed into the MP4). |
| `note` | Extra sentence under the step in the guide. |
| `translatable` | `true` when `value` is user-visible text that must be translated (it becomes a string key). |
| `crop` | Guide crop padding in px for this step, or `false` for the full frame only. |
| `from` / `to` | `animate`: the start and end state. `x`, `y` (px), `scale`, `scaleX`, `scaleY`, `rotate` (deg) compose into one transform, applied in the order translate, scale, rotate; every other key (`opacity`, any CSS property) is passed through as-is. |
| `all` | `animate`: animate every match of `target`, not just the first. |
| `stagger` | `animate`: seconds between successive elements when `all` is set. |
| `count` | `animate`: how many elements `target` is expected to match, so the length estimate is right. `check` warns when the real count differs. |
| `ease` | Named easing for `animate`, `camera`, `overlay` and a moving `transitionScreen` (`crossfade`/`slide`/`push`): `linear`, `easeInCubic`, `easeOutCubic`, `easeInOutCubic`, `easeOutBack`, `easeOutExpo`, `spring` (see the easings table below). |
| `spotlight` / `ripple` | `false` suppresses that chrome for this step alone (no ring is shown at all, not merely left where it was). |
| `only` | `"desktop"` or `"mobile"`: the step is dropped entirely for the other device. |
| `mobile` / `desktop` | An object shallow-merged into the step when rendering for that device; the key itself is then stripped. Fields the override omits are inherited. |
| `guide` | `false` hides the step from the guide (it still runs in the video). |
| `captureAt` | Override the guide/preview frame moment: `"interaction"` or `"completion"`. On a `type` step driven from the CLI both show the full text: the driver types through the keyboard and the step's interaction is only over once the last character has landed. |
| `waitFor` | Live pages: a selector to wait for (visible) or a number of ms before the cursor moves; the delay shifts the rest of the timeline. |
| `waitForTimeoutMs` | Live pages: how long a `waitFor` selector may wait before giving up (default 15000). A timeout is reported as a warning naming the step, not as a slow load; `record --fail-fast` abandons the recording at the first one. |
| `url` | `navigate` (live pages): the page to open. |
| `scale` / `x` / `y` / `xOffset` / `yOffset` | `camera`: zoom factor (default 1, a pan without zoom; 1.3 is a typical push-in) and framing; `x`/`y` centre the camera on a point instead of a target, `xOffset`/`yOffset` nudge the framing after that centre is solved (positive moves the focus right/down, so the window travels with it -- the same sign convention as the cursor-point offsets of the same name). On cursor actions `xOffset`/`yOffset` nudge the cursor point off the target's centre. |
| `follow` | `camera`: `true` keeps the camera on the action -- every later click, focus, type, highlight or hover pans the camera (at this step's `scale` and `ease`) onto its target while the cursor travels there, until the next `camera` step. The pan is clamped so the window never leaves the page (nothing outside the content is shown). The auto-zoom look without a camera step per interaction. |
| `transition` | `transitionScreen`: how the screens swap, one of `fade`, `cut`, `crossfade`, `slide`, `push` (default `fade`; see the transitions table below). Under `prefers-reduced-motion` every transition plays as a `cut`. |
| `direction` | `transitionScreen` with `slide`/`push`, and an `overlay` drawer: the direction of travel, one of `left`, `right`, `up`, `down`. `left` (the default) moves the new screen leftwards, entering from the right; a drawer defaults to `left` too (it enters from the right edge). |
| `variant` | `overlay`: `modal`, `drawer`, `sheet` or `toast` (default `modal`). A modal scales up and fades in; a drawer slides in from a side; a sheet rises from the bottom; a toast drops in from above. |
| `scrim` | `overlay`: dim the page behind it -- `true`, `false`, or a CSS colour. Default `true` for a modal, drawer or sheet and `false` for a toast. |
| `dismiss` | `overlay`: `true` plays the variant's motion backwards and hides the element (and its scrim) again. |
| `duration` | Seconds. `camera`: length of the pan (default 2.5). `animate`: length of one element's motion (default 0.6). `fadeIn`/`transitionScreen`: length of the fade (default: the element's own CSS transition, else 0.8 s; 0.4 s for `crossfade`/`slide`/`push`, 0 for `cut`). `overlay`: length of the entrance or dismissal (default 0.3 s). |

### Actions and the guide capture rule

| Action | What happens | Guide frame taken |
|---|---|---|
| `click` | Cursor travels, spotlight, press, ripple, real `el.click()` so the page's own handlers run. | At the interaction (+300 ms settle), spotlight held; a click that hides its own target (a screen swap, a navigation) is captured just before the click instead, and records `capturedAt: "arrival"`. |
| `focus` | Cursor travels, spotlight, `el.focus()`. | Interaction. |
| `type` | Cursor travels, focuses, types `value` character by character. Under `check`/`preview`/`export`/`record`/`guide` the driver types inputs, textareas and contenteditable through the real keyboard (`page.keyboard`), so the app's own key handlers and framework value trackers (React's controlled inputs) see genuine events; plain elements with a caret, and a self-playing `animated.html`, are typed by the page itself through the native value setter. | Completion (full text visible). |
| `highlight` | Spotlight pulse without a click ("notice this"). | Interaction. |
| `hover` | Cursor moves onto the element. | Interaction. |
| `press` | Keyboard key from `value` (no target). | Interaction. |
| `camera` | Pan/zoom the page toward the target (or `x`/`y`); `scale: 1` pulls back. The cursor and the spotlight ride along, staying on the element they were on. | Completion (zoomed framing). |
| `scroll` | Smooth-scroll the target into view. | Completion. |
| `fadeIn` | Reveal the target (display/opacity) with a fade. | Completion. |
| `transitionScreen` | Swap the current screen for the target screen, the way `transition` says: `fade` (default) fades the old one out, then the new one in; `cut`, `crossfade`, `slide` and `push` are listed in the transitions table below. | Completion. |
| `overlay` | Reveal a modal, drawer, sheet or toast (`variant`) with the motion that variant implies, over an optional `scrim`; `dismiss: true` plays it backwards and hides it again. The element should be pre-hidden in CSS (usually `display: none`) and positioned the way the app positions it (usually `position: fixed`). | Completion (overlay settled). |
| `navigate` | Live pages only: open `url`. | Arrival on the new page. |
| `animate` | Animate `target` from `from` to `to` with the Web Animations API (`fill: both`, so the end state persists). With `all` it runs on every match, `stagger` seconds apart. | Completion (all elements settled). |
| `wait` | Nothing visible; a beat, or a subtitle change. | Interaction (the moment of the step). |

### Screen transitions (`transitionScreen` `transition`)

| Transition | What it does |
|---|---|
| `fade` | The old screen fades out, then the new one fades in (each half of `duration`, default 0.8 s). The default, and the historical behaviour; the beat of empty background between the halves is why it is rarely the best choice. |
| `cut` | Instant swap. The professional default between unrelated screens. |
| `crossfade` | Old and new overlap while the new one fades in: no empty beat. For related screens. Default 400 ms. |
| `slide` | The new screen slides in over the old one along `direction` (default `left`: it enters from the right). For drilling into detail. Default 400 ms. |
| `push` | The new screen pushes the old one out along `direction`. Forward and back navigation, tabs, steppers, mobile. Default 400 ms. |

### Motion tokens (`meta.motion`)

| Token | Meaning |
|---|---|
| `fast` | Seconds; a reference name a step can use (`"duration": "fast"`). Unset: 0.2 s. |
| `base` | Seconds; the default length of `animate`, `fadeIn`, `transitionScreen` when set. Unset: those actions keep their own defaults; a `"base"` reference means 0.4 s. |
| `slow` | Seconds; the default length of `camera` when set. Unset: 2.5 s for a camera; a `"slow"` reference means 1.2 s. |
| `ease` | Default easing for `animate` and `camera` steps that name none (see the easings table). |
| `cursor` | How the cursor travels: `fixed` (default) glides for the whole lead whatever the distance; `natural` scales the travel to the distance (180 ms + 110 ms x log2(1 + d/24 px), at least 200 ms, never more than the lead), waits where it was and then moves, so it still arrives at the same moment; moves longer than 300 px bend into a slight arc (at most 80 px). |
| `cameraEase` | Default easing for `camera` alone, winning over `ease` there: a camera move usually wants an in-out curve while entrances want an ease-out. |

### Brand tokens (`meta.brand`)

| Token | Meaning |
|---|---|
| `accent` | Colour of the spotlight ring (border and glow), the click ripple and the guide's numbered badge. Applied as inline styles, so any CSS colour works. |
| `caption` | Subtitle chip overrides: `font`, `color`, `background`, `radius` (`radius` in px or any CSS length). Wins over both chip styles (the guide's glass pill and the reel's stadium bar); a `background` also drops the glass blur. |
| `cursor` | Fill colour of the pointer sprite (`mac` or `windows`). |
| `logo` | A small image held in a corner during playback: a path relative to `index.html` (or a URL), or `{ src, place, height }` with `place` one of `top-left`, `top-right`, `bottom-left`, `bottom-right` (default `top-right`) and `height` in px (default 36). The subtitle chip dodges it; guide frames hide it. Also shown on the intro/outro cards. |
| `intro` | A full-frame title card the video opens on: `title` (required), `subtitle`, `duration` (seconds, default 2), `background`, `color`. It covers the page, so start the first step after it (`check` warns per step). Shown by `export`/`record` and a self-playing page; never in guide frames, previews or tours. |
| `outro` | A closing card shown for the clip's last `duration` seconds (default 2.5), appended after the tail, so the clip grows by that much. Same keys as `intro`. |

### Easings

| Name | Feel |
|---|---|
| `linear` | Constant speed. Mechanical; for progress bars and counters, rarely for UI. |
| `easeInCubic` | Starts slow, leaves fast. For exits: an element accelerating off screen. |
| `easeOutCubic` | Arrives fast, settles slow. The default for `animate`; for entrances. |
| `easeInOutCubic` | Slow, fast, slow. The camera's default; for moves between two resting states. |
| `easeOutBack` | Overshoots slightly, then settles. For a pop-in that should feel tactile. |
| `easeOutExpo` | Very fast arrival, long settle. For a confident reveal. |
| `spring` | A springy overshoot, stronger than `easeOutBack`. Use sparingly. |
<!-- capabilities:end -->

Frames of completion-type steps are taken once the CSS animations on the target and the page have finished, so an unedited re-run reproduces the same pixels.

Worked examples of everything below live in `showcase-clips/` (one reel per capability: `transitions`, `brand-kit` with the shared `showcase-clips/brand.json`, `auto-zoom`, `vertical`, `audio`), built by `npx tsx cli.ts build-all showcase.catalog.json`; `test/showcase.test.ts` keeps each of them check-clean.

### Transitions and overlays: what is not guessable

- **One end state, whatever the motion.** Every `transition` -- and an instant replay, a tour seek, `prefers-reduced-motion` (which plays every transition and overlay as a `cut`) -- leaves the page exactly as the historical `fade` does: the old screen at `display: none`, the new one shown. Guide frames, tour seeks and the next step therefore never depend on which motion ran.
- **Omitting `transition` keeps the old fade**, 0.8 s and its empty beat included, so existing timelines are unchanged. For new work, `cut` between unrelated screens and `crossfade`/`push` between related ones read as professional; `fade` rarely does.
- **Pre-hide the incoming screen and the overlay** (`display: none` in CSS). They are revealed by their step; one that is visible from page load sits on screen until then, and `check` warns (for an explicit `transition` and every overlay).
- **`slide` and `push` travel inside the screens' parent.** When that parent is a layout region (a main panel beside a sidebar), it is clipped while the motion runs so the screen never slides over the rest of the page; a screen that is a direct child of `<body>` travels across the whole frame. Under an active camera push-in they travel in from outside the zoomed frame, so most of the motion is cropped -- `check` warns.
- **Overlays move with `translate`, `scale` and `opacity`, never `transform`**, so an app that centres its modal with `transform: translate(-50%, -50%)` keeps it centred. The element should be positioned as the app positions it (usually `position: fixed`). The scrim is a page element inserted just before the overlay (it rides a camera move with the page) and `dismiss` removes it.

### Cursor travel and the following camera: what is not guessable

- **The interaction moment never moves.** `time` is still when the click lands. With `meta.motion.cursor: "natural"` a short hop rests where it was, then moves quickly, so it arrives at the same instant a fixed glide would; the lead (up to 950 ms) stays the ceiling, so a dense timeline gets no slower. Without it, every move spends the whole lead, exactly as before.
- **`follow` pans during the cursor's travel**, on the camera step's own `scale` and `ease`, and the cursor is aimed at where the target will be once the pan settles, so both arrive together. It applies to click, focus, type, highlight and hover; the next `camera` step (a `scale: 1` pull-back, say) ends it, and a new `camera` with `follow` replaces it.
- **The follow window is clamped to the page**: a target near an edge is framed off-centre rather than showing beyond the content, so two targets in the same corner can share one window. That is the no-crop bound from « Authoring a reel » applied per move, not a fixed number -- a composition with no room to push still cannot be pushed.
- **`check --trace` shows both** without a video: each record's `travel` says how far and how long the cursor moved and whether the camera followed, and `camera.window` says where the frame was.

### Audio and channel presets: what is not guessable

- **`meta.audio` is opt-in, and everything without it is unchanged**: a narrated video keeps exactly its narration track, a reel stays silent. With it, one ffmpeg pass mixes the narration, a click under each click step's measured moment, and the music bed (looped to the video's length, faded out over the last 1.5 s, ducked under the narration unless `duck: false`), then normalises the whole mix to `loudness` LUFS in two passes (true peak -1.5 dBTP).
- **Clicks alone are not normalised.** Integrated loudness gates out silence, so a few ticks would be raised to programme loudness; they keep their fixed level instead. Add a bed or narration and the mix is normalised as a whole.
- **No music is bundled.** `music` is your file, relative to the timeline; `build-all` hashes it and `localize` rebases its path, as for a brand file.
- **`--aspect` sets the frame, not the layout.** A 9:16 frame of a desktop mockup is a tall desktop page; author the screen to reflow (see « Authoring a reel ») and pick the breakpoint from the frame width times `--scale`.
- **Guide videos already burn their captions in** (the subtitle chip is drawn in the page); `--burn-subtitles` matters for a reel, whose profile turns the chip off.

### Motion tokens and the brand kit: what is not guessable

- **Unset means unchanged, to the pixel.** A timeline without `meta.motion` or `meta.brand` renders byte-identical frames to one written before either existed; both are opt-in. An empty object is the same as none.
- **Tokens resolve when the timeline is parsed**, not in the page: every consumer -- the runtime, the length estimate, `check`, the tour scheduler, the studio preview -- sees plain seconds, and a step's resolved token is kept as `durationToken` for reports. A `duration` on the step always wins; a `mobile`/`desktop` block may bring its own token reference.
- **A filled duration is an explicit one.** `fadeIn`/`transitionScreen` normally honour the element's own CSS transition when no `duration` is set; once `meta.motion.base` fills that duration, the token wins over the CSS. That is the point of a token (one tempo for the whole demo), and the reason it is opt-in.
- **The intro card covers the page.** It is up on the first frame of `export`/`record` and of a self-playing page, so start the first step after its `duration`; `check` warns, by step, about anything scheduled under it. It never appears in guide frames, previews, `check` or tours.
- **The outro lengthens the clip.** It plays after `tailMs` for its own `duration`, and the computed length includes it, so chapters and cues are unaffected and the video ends on the card.
- **A brand file is resolved against the timeline that names it**, and `localize` rewrites that path for the copy it scaffolds; `build-all --changed-only` hashes the brand file and a local logo, so editing a shared brand rebuilds every guide that uses it. A logo path is relative to `index.html`; in a tour, where scenario pages are copied elsewhere, use a URL or a `data:` URI.
- **Contrast is measured, not enforced.** `check` warns below 4.5:1 for caption and card text; a translucent background is judged over both black and white, because the chip floats over whatever the page shows.

## Outputs

`export <dir> -o demo.mp4 --guide` writes, next to the video: `demo.vtt` (subtitles), `demo.txt` (a plain-text transcript: each step's timestamp, title and narration or subtitle, for accessibility and search; not written with `--no-subtitles`), chapters inside the MP4, and `<dir>/guide/`:

```
guide/
  guide.json          the contract below
  guide.md            H1, "## N. title", note, image, subtitle quote, video link
  guide.html          the same with the video inline (chapters + cues)
  assets/
    poster.png        first frame (no subtitle bar)
    step-01.png       full frame per guide step, numbered badge + spotlight
    step-01.crop.png  the spotlighted box with `crop` padding (absent when it would be the whole frame)
    step-01.mp4       with --clips (guide --clips; export --clips writes them next to the video instead)
    step-01.mp3       with --narration: the step's spoken narration (.aiff with macOS `say`)
```

Publishing a guide means copying `guide.*` and the whole `assets/` directory: the audio files are referenced from `guide.json` and can be a third of its size.

`--no-marks` keeps the frames clean: the ring and the badge are placed, measured, then removed before the screenshot, so `rect` and `callout` are still recorded but the image is a plain shot of the app. That is what a consumer drawing its own overlay wants -- an interactive tour or a click-through prototype -- where a pre-drawn ring on the frame would fight the hotspot on top of it.

### Reel outputs

`export <reel> -o clip.mp4` on a `kind: "reel"` timeline writes, beside the video, `clip.webm` (VP9, silent), `clip.poster.png` and `clip.gif` (long edge 720px at 15fps, roughly 2.2 to 2.9 MB in either orientation across the eight rows measured, since GIF weight tracks how much of the frame moves rather than its dimensions — the cap is on the **long** edge because a phone reel is portrait, and a 720px *width* would have made the mobile GIF 3.7x heavier than the desktop one it is meant to undercut). Each artifact's dimensions and weight are printed as it is written. The MP4 carries no audio stream unless the timeline sets `meta.audio` (clicks, a music bed), and no `.vtt` or chapters are written; `--burn-subtitles` draws the subtitle chip into the clip for a channel that ignores `.vtt` files. `--narration`, `--voiceover` and `--clips` are warned about and ignored. The poster is the last step's completion by default, the composed payoff frame rather than the empty opening one; `meta.reel.poster` overrides it.

`build <reel> --embed --device <desktop|mobile>` additionally writes `embed-<device>.html`, a self-contained page with no margin or scrollbars, and `embed-<device>.snippet.html`, the parent-side snippet. **The names always carry the device** because a reel is genuinely two deliverables, and an unsuffixed pair would have the second build silently overwrite the first, leaving a desktop page inside a phone-shaped frame.

The embed plays when scrolled into view and loops by restarting in place (the runtime snapshots `<body>` at boot and restores it, rather than reloading). The restore re-executes the mockup's classic `<body>` scripts in fresh nodes, so `addEventListener` wiring survives the loop; a script that appends DOM at load will append it again on every restart (guard it, or opt it out with `data-vistaro-rerun="false"`). `prefers-reduced-motion: reduce` leaves the mockup in its authored static state and never plays.

### `guide.json` (version 1)

```jsonc
{
  "version": 1, "slug": "create-first-report", "title": "Create your first report", "app": "My App",
  "locale": "fr", "baseLocale": "en", "generatedAt": "2026-09-06T12:00:00.000Z",
  "source": { "dir": "demo", "contentHash": "sha256:…", "tool": "vistaro@2.0.0" },
  "viewport": { "width": 1920, "height": 1080, "deviceScaleFactor": 2, "theme": "light" },
  "video": { "file": "../demo.mp4", "durationMs": 14200, "poster": "assets/poster.png", "subtitles": "../demo.vtt", "narration": true,
             "chapters": [{ "startMs": 2000, "endMs": 3500, "title": "Open the report builder" }],
             "cues": [{ "startMs": 2000, "endMs": 3500, "text": "Click the primary button to begin." }] },
  "steps": [{
    "index": 2, "number": 1, "id": "open", "action": "click", "target": ".btn-primary",
    "scheduledMs": 2000, "actualMs": 2004, "capturedAt": "interaction",
    "title": "Open the report builder", "subtitle": "Click the primary button to begin.", "narration": "…", "note": "…",
    "image": "assets/step-02.png", "crop": "assets/step-02.crop.png",
    "audio": "assets/step-02.mp3", "audioDurationMs": 2400,
    "rect": { "x": 1620, "y": 24, "width": 180, "height": 40 },
    "callout": { "number": 1, "x": 1606, "y": 10 }, "clip": "assets/step-02.mp4"
  }]   // targetRect, clip, audio, error and the crop are omitted when they do not apply
}
```

`index` is the position in the timeline, `number` the guide numbering (steps with `guide: false` are skipped). `actualMs` is measured in the page; `scheduledMs` is what the timeline said. `rect` is the box the spotlight framed (the sized ancestor of a 0x0 target), clamped to the part of it that survives any ancestor hiding overflow, so it matches the ring in the frame; `rect` and `callout` are `null` only for target-less or failed steps. `clip` appears when clips were cut: `export --clips` writes `<video>-step-NN.mp4|gif` next to the video and the guide points at them (`../demo-step-02.mp4`); `guide --clips` cuts them into `assets/`. `audio`/`audioDurationMs` appear when the video was narrated: the step's synthesized narration is copied to `assets/step-NN.mp3` (OpenAI) or `.aiff` (macOS `say`). Paths are relative to the guide directory; `source.dir` is a basename, never an absolute path.

## Localization

Text lives in two places: the visible copy of `index.html`, and the timeline's `title`, `subtitle`, `narration`, `note` and translatable `value` strings. The second set is externalized into flat `strings.<locale>.json` files:

```json
{ "meta.title": "Créer votre premier rapport", "steps.open.title": "Ouvrir le générateur", "steps.open.subtitle": "Cliquez sur le bouton principal.", "steps.prompt.value": "Générer un rapport" }
```

`npx vistaro localize <dir> fr`:
- regenerates `<dir>/strings.en.json` (the base locale) from the inline text and lists keys that changed since the last run;
- creates `<dir>/locales/fr/` with `index.html`, `vistaro.config.json` and the media `index.html` references, plus `strings.fr.json` pre-filled with the source text;
- re-running keeps the translator's `index.html`, `vistaro.config.json` and translations, adding new keys and pruning keys whose step or field no longer exists (`--force` overwrites and says which files it replaced).

Then translate `strings.fr.json` and the visible text in `locales/fr/index.html`, keeping ids/classes unchanged, and run `check`, `build`, `preview`, `export` on `<dir>/locales/fr` as usual. Every command applies the strings file for the directory's locale, resolved as `--locale` > `vistaro.manifest.json` `locale` > `meta.locale`. Never edit `time`/`action`/`target` in a locale: the choreography is shared.

`--sibling` scaffolds the legacy `<dir>/../fr/` layout instead; `build-all` finds both, and an explicit `{ "fr": "path" }` map in the catalog wins over both.

**Reels localize the same way**, and steps 7 and 8 of the workflow are unchanged for them. A reel has less to translate, because it carries no `title`, `subtitle`, `narration` or `note`: its strings file is usually just `meta.title` plus any `translatable` typed `value`, and the rest of the copy lives in the locale's `index.html`. Two things to watch when you translate the screen. Localize the number and currency formats too, not only the words (`$2.4M` becomes `2,4 M$`, `31%` becomes `31 %`), since a marketing clip that shows American formatting to a French visitor reads as a translated American product. And leave room for text expansion: French runs roughly 15 to 20% longer than English, so a paragraph that fits on three lines in the base locale may take four, which changes the height of anything a `camera` step frames. `reels/ask-anything/locales/fr` is a worked example.

## Catalog and build-all

`help.catalog.json` lists the guides; `npx vistaro build-all` runs `check` → `build` → `export --guide` (or `check --live` → `record --guide`) for every guide × locale into `<outputDir>/<slug>/<locale>/` and merges `index.json` + `index.md` at the root of `outputDir`. `npx vistaro build-all --help` prints the full schema.

```json
{
  "outputDir": "help-out",
  "defaults": { "locales": ["en", "fr"], "outputs": ["guide"], "width": 1920, "height": 1080, "theme": "light", "narration": false, "crop": 120 },
  "guides": [
    { "slug": "draft-proposal-response", "dir": "demo", "title": "Draft a proposal response" },
    { "slug": "live-save", "dir": "live/save", "record": { "url": "https://app.local/save", "storageState": "auth.json" } }
  ]
}
```

- `aspect` (`"16:9"`, `"1:1"`, `"9:16"`) is a render setting like `width`/`height` and a shorthand for them (1920x1080, 1080x1080, 1080x1920 CSS px; `scale` multiplies them); setting both in one place is an error, and the most specific level wins as a whole.
- Paths are relative to the catalog file. `outputDir` may not be `/`, the home directory, the catalog directory, or overlap a guide directory. Every default is also valid per guide (the guide wins). `outputs` are the extras: `guide` (default for a guide), `gif`, `clips`, `webm`, `poster`, `embed`; the video is always produced and never listed as an output.
- A guide entry may set `kind: "reel"`, whose default outputs are `["webm", "poster", "gif"]` and which produces no guide. `devices: ["desktop", "mobile"]` expands it to one row per device, sharing `<slug>/<locale>/` with the device in every filename (`ask-anything-en-mobile.mp4`, `embed-mobile.html`). Render settings gain `device` and `scale`, both valid in `defaults` and per guide.
- The manifest key is the plain locale for a guide and `<locale>:<device>` for a device-expanded row, so manifests written before reels existed stay valid.
- `--changed-only` skips a guide × locale whose **build key** (content hash of `index.html`, `vistaro.config.json`, `strings.*.json` and referenced media + the effective render settings + the tool version + `OUTPUT_REVISION`) matches `buildKey[locale]` in its manifest and whose video still exists on disk. Changing a width in the catalog rebuilds; editing `locales/fr` rebuilds only `fr`.
- `--diff` keeps the previous step frames in `guide/.previous/`, compares them pixel by pixel with the new ones and marks the entry `stale` above `--diff-threshold` (default 2%), with `step-NN.diff.png` next to the previous frames.
- `--only <slug>` / `--locale <code>` build a subset; the other entries keep their previous index rows. `--dry-run` prints the plan and writes nothing. Failures mark the entry `failed`, exit 1, and stop unless `--continue-on-error`.

### `index.json` (version 1)

```jsonc
{ "version": 1, "generatedAt": "…", "tool": "vistaro@2.0.0", "catalog": "../help.catalog.json",
  "guides": [{ "slug": "draft-proposal-response", "locale": "fr", "title": "…", "dir": "demo", "output": "draft-proposal-response/fr",
               "status": "ok", "builtAt": "…", "contentHash": "sha256:…", "buildKey": "sha256:…",
               "video": "draft-proposal-response/fr/draft-proposal-response-fr.mp4", "vtt": "…/draft-proposal-response-fr.vtt", "gif": "…", "poster": "…/guide/assets/poster.png",
               "guide": "…/guide/guide.json", "guideMd": "…/guide/guide.md", "guideHtml": "…/guide/guide.html",
               "durationMs": 14200, "steps": 5, "ms": 41000,
               "stale": false, "diff": { "maxFraction": 0.001, "threshold": 0.02, "steps": { "step-02": 0.001 } } }] }   // stale/diff only with --diff; error only on failed entries
```

Paths are relative to `outputDir`. `status` is `ok`, `failed` (with `error`) or `skipped` (unchanged; links, `builtAt` and `stale` carried from the last build).

## Tours

`npx vistaro tour [catalog]` turns `tour.catalog.json` into a self-contained tour site: a shell that lists the scenarios and a canvas that plays the one you pick.

```json
{
  "outputDir": "tour-out",
  "product":  { "name": "Clarido", "tagline": "Proposal writing for public-sector bids", "accent": "#2f6bff" },
  "rail":     { "title": "What would you like to see?", "subtitle": "Pick a scenario and it plays on the left." },
  "groups":   [{ "id": "writing", "label": "Writing a response" }],
  "defaults": { "width": 1920, "height": 1080, "locale": "en" },
  "cta":      { "label": "Start your free trial", "url": "https://example.com/signup" },
  "scenarios": [
    { "slug": "draft-response", "dir": "demo", "label": "Draft a response", "blurb": "...", "group": "writing", "interactive": true },
    { "slug": "export-word", "dir": "demo", "config": "demo/scenarios/export-word.json", "label": "Export to Word" }
  ]
}
```

Optional keys, all off when absent (a catalog without them builds exactly as before): `"interactive": true` on a scenario (or in `defaults`) makes it **click-through**; a top-level `cta` is the call to action every scenario ends on, which a scenario can override with its own `cta` or withdraw with `"cta": false`; `analytics` (`{ "beacon": "<url>", "scripts": ["<path>"] }`) measures a self-hosted tour; `rail.progress: false` stops the rail remembering finished scenarios. See « Click-through, links, the call to action, progress and measurement » below.

Output: `<outputDir>/index.html` + `app.css` + `app.js` (the shell, generic and data-driven), `tours.json` (what it renders and drives) and `scenarios/<slug>/index.html` per scenario. Paths in the catalog are relative to the catalog file, `config` included. Every scenario appends a `tour` event to its source directory's `vistaro.manifest.json`. Each variant's `steps` array is 1-based on the authored index, like guide.json and the manifest; the bridge's own message protocol keeps its 0-based positions internally.

**One screen, many timelines.** `config` points at a timeline other than `<dir>/vistaro.config.json`, so several scenarios share one `index.html`: one product, several stories, and one place to edit the screen. Such a timeline is loaded exactly like any other -- locale resolution, device overrides, the same error messages -- and its strings live in **its own file beside it**: `scenarios/export-word.json` takes `scenarios/export-word.strings.fr.json`, while `vistaro.config.json` keeps `strings.fr.json`. They are per config rather than per directory because the keys are `steps.<id>.<field>`: one shared file would have two timelines silently translating each other's step of the same id.

A tour timeline is an ordinary `kind: "guide"` timeline -- the same file can still `export` a video and capture a guide. `kind: "reel"` is refused, because a reel carries no titles and the shell needs one per step.

### What is not guessable about a tour

- **A step without a `title` (or with `guide: false`) still plays, but is invisible to navigation**: no tick, no caption. That is how choreography rides along inside a scenario, and it is silent.
- **Seeking replays; it does not rewind.** Jumping to step N calls `__vistaro.restart()` to put the authored DOM back, re-runs every earlier step with `{instant: true}`, then plays N at full speed. That is why the page always agrees with itself -- there is no separate "state at step N" to drift -- and why a typed field really is empty again after you seek back past the step that filled it. The restore re-runs the mockup's classic `<body>` scripts (fresh nodes, per-script `data-vistaro-rerun="false"` opt-out), so click steps wired with `addEventListener` keep working across seeks; a script that appends DOM at load must guard against appending twice.
- **Play is idempotent and pause really stops.** A `play` while a step is mid-flight is a no-op (it would otherwise stack two steps); `pause` cancels the runtime's timers, so typing and the interaction stop dead; the next `play` replays the interrupted step from its beginning rather than skipping past it.
- **Media queries evaluate at the authored width, never the displayed width.** The shell renders the scenario at its authored viewport and transform-scales the whole frame, so a mockup that is right at 1920 is right in a 700px canvas. This is the opposite of the reel `--scale` rule; do not carry that intuition over.
- **Dwell between steps** is the authored gap between their `time`s minus the cursor lead, floored at 450 ms.
- **Devices are separate pages, not a stylesheet.** `devices: ["desktop", "mobile"]` builds one page per form factor (`index-desktop.html`, `index-mobile.html`), because `only` drops steps and `mobile`/`desktop` merge into them: one authored file yields two genuinely different timelines. The device is in every filename for the reason the reels learned it -- an unsuffixed pair has the second build silently overwrite the first, leaving a desktop page in a phone-shaped frame. The shell picks a variant with `matchMedia` and reloads on a rotation that crosses the breakpoint. `defaults.width`/`height` describe the **desktop** canvas; a phone page takes 390x844 unless `defaults.mobile` overrides it.
- **A mobile variant needs a responsive screen.** `--device mobile` resolves the timeline, not the layout. A fixed-width mockup renders cropped in a 390px frame. `demo` is the worked example: authored at 1280x720 with a `max-width: 900px` reflow, a mobile-only `scroll` step (`"only": "mobile"`) that brings the section chip row's target into the horizontal scroller's view, and it ships both devices in `tour.catalog.json`. Author the screen to reflow first, then add the device.
- **The legibility law.** The whole frame is scaled, so `on-screen px = authored px x (canvas width / authored width)`. A tour canvas is much smaller than a fullscreen video, which is why a mockup that reads perfectly as an exported MP4 can be unreadable in a tour: a 1920-wide screen with 13px body text lands at 7.4px in a ~1090px canvas (the old `demo` did exactly this). **Author tour screens at 1280x720**, where the same canvas gives 11px; the current `demo` is authored to it (15px body, 12px floor). The rule is `canvas >= authored width x 11 / smallest authored text size`. Measured on a screen authored to it: canvas 1190, scale 0.929, 12px landing at 11.2px and 14px at 13.0px. The same screen authored at 1920 would have put that 12px at 6.9px. The shell does its half: it stacks the rail above the canvas below a 1440px viewport, because a side rail there would push the canvas under the floor, and it never scales a scenario above its authored size -- past 1x, fullscreen is the way to authored-size type.
- **The shell speaks the catalog's language.** `defaults.locale` lands in `tours.json` as `locale`, and the shell sets `<html lang>` and `document.title` from it; a top-level `strings` map in the catalog overrides any chrome string -- the step eyebrow (`"Étape {n} sur {total}"`), the transport titles and aria-labels, the steps menu, the rest copy, the load-error and step-error messages, the next-scenario offer, the card meta. Placeholders are `{name}`, `{n}`, `{total}`, `{s}` (seconds, or the unknown-scenario slug), `{m}` (an error message), `{title}`, `{label}`; anything not provided falls back to English, so catalogs that predate the map build unchanged, and an unknown key draws a console warning instead of silently keeping the English string. The locale and strings are also **baked into the built shell page** (`window.__TOUR_CHROME__`), because first paint and the load-failure path happen before `tours.json` can arrive and must not speak the shell's English defaults. The step title sits ABOVE the canvas on purpose: a tutorial's step title is an instruction, read before the cursor moves -- not a description after it, like a video's. The end of a scenario is never a dead stop: the shell offers the next one in rail order right where the caption is, and the last one offers the replay. Fullscreen frames the whole stage column -- caption and transport included, not a mute picture.
- **The chrome wears the catalog's colours.** `product.accent` repaints the one accent; a top-level `theme` map goes further and sets any of the shell's design tokens -- `accent`, `ink`, `muted`, `line`, `paper`, `ground`, `canvas`, `radius`, `font` -- as CSS custom properties, so a caller can say "these are my colours and styling". Values go in verbatim (contrast is the caller's responsibility); unknown tokens draw a console warning. The theme is baked with the locale, so first paint is already on-brand. A top-level `brand` names the same JSON brand file a timeline's `meta.brand` can point at (relative to the catalog): its `accent` and `caption.font` seed `theme.accent` and `theme.font`, and an explicit `theme` value still wins, so the videos and the tour wear one brand from one file.
- **A shared tour link needs a way home.** `product.url` makes the shell's brand (top left) a link to it, so a visitor who lands on a tour from a shared link can reach the product's site. Only an `http(s)` or relative address is linked; anything else (a `javascript:` url) leaves the brand plain text, as does a catalog without one. Embed pages have no brand, so they are unaffected.
- **A scenario that cannot be read honestly refuses to play.** When the resolved variant would render below about a third of its authored size (scale < 0.35) -- a portrait phone runs a 1280px desktop screen at 0.28-0.33, 13px text at under 4px -- the stage shows a "better on a bigger screen" card (`smallScreenTitle` / `smallScreenBody`) instead of an illegible thumbnail: playback commands are gated off, the transport and veil hide, and the scenario rail above stays browsable. Deliberate embed sizes (0.4 and up) are untouched. The threshold keys on the resolved variant, not the device: a `devices: ["mobile"]` build resolves to a 390px page on that same phone and simply plays.

### Click-through, links, the call to action, progress and measurement

- **Click-through: the visitor performs the steps.** In an `interactive` scenario, each `click`, `focus`, `type` or `hover` step with a target stops once the spotlight lands, and a pulsing hotspot marks the target. Clicking it performs the step (the mockup's own handlers run, exactly once), and the tour moves on. Steps with no pointer target (`camera`, `fadeIn`, `transitionScreen`, `wait`, `highlight`, untitled choreography) still run by themselves. A `type` step types its authored `value` when clicked: the visitor does not type freely, because a later step may depend on that exact text and a seek must replay it. A `hover` step also fires when the mouse enters the hotspot. Under the hood this is the runtime's two-phase step (`holdBeforeAct`, the one guide capture uses); the bridge posts `waiting` and performs on `act`.
- **The visitor never clicks the mockup itself.** The frame keeps `pointer-events: none` (on a phone the canvas would otherwise swallow the scroll swipe), and the hotspot is a real button in the shell, placed over the target from the box the bridge reports times the canvas scale, and never smaller than 44x44 px. A visitor therefore cannot click the page into a state the timeline does not know, and the seek-replay rule above still holds: a seek replays earlier steps instantly, without waiting on anyone.
- **The keyboard and the transport do what the hotspot does.** The hotspot takes focus when it appears, but only when the tour's own document has focus and nothing else in it does: in an embed, a visitor typing in the host page keeps every keystroke. Enter performs the step; Next and → perform it too instead of skipping it, the last step included. A click on the canvas beside the hotspot is a miss: the beacon shakes instead of the tour pausing. Pause while parked, then play, and the same step waits again.
- **"Play it for me" hands the rest over.** It sits beside the click hint and runs the scenario to its end with no more holds, like a watched tour; a pause or a seek takes control back. The fake cursor is hidden in a click-through scenario unless the scenario sets `cursor` itself: the visitor has their own pointer, and a second one parked "pressed" on the target reads as a click that already happened.
- **A link can name a step.** `#<slug>/<step>` opens that scenario on that step; a watched scenario plays that step and waits there, a click-through one runs on to the next step the visitor performs (or to the end, when none is left). `<step>` is a step `id` (stable when a step is inserted) or its 1-based number as the ticks count them; an id wins when it looks like a number. While the tour plays, the address follows the step on screen through `history.replaceState`, so Back still leaves the tour instead of walking back through every step. The steps menu ends with "Copy link to this step". An unknown step opens the scenario at rest and names the bad id in the console.
- **Every scenario can end on a call to action.** On `end`, the caption shows the CTA as the one filled button, before the next-scenario offer. `cta.url` must be `http(s)` or relative (a `javascript:` url is a build error, not a dead link). It opens in the same tab by default (`target: "top"`), and in a new tab in an embed, where leaving the host page is the host's call (`target: "blank"`); `cta.target` overrides either default. Embeds used to end on nothing and now show the CTA too. On Vistaro Cloud, a shell with its own CTA bakes `cta: true` into `window.__TOUR_CHROME__`, so the viewer script draws no second, floating one, and it still counts the shell CTA's clicks. The flag is tour-wide: when any scenario has a CTA, Cloud's floating one is off for every scenario, including one that withdrew its CTA with `false`. Leading and trailing spaces in `label` and `url` are trimmed at build time.
- **Finished scenarios are ticked in the rail.** The shell remembers a scenario on its `end` (not on its first step), and only for a run that showed its first step: a link to a late step whose rest plays by itself is not a completion. It is kept in the visitor's `localStorage`, keyed by the tour's own path so two tours on one site keep separate lists, and the rail shows a tick (with "Completed" for screen readers) and "{n} of {total} completed". Nothing is sent anywhere. Embeds record nothing. `rail.progress: false` turns it off.
- **Measurement is one event stream.** Every event is dispatched on the shell's `window` as `vistaro:tour` (`detail`: `t` type, `sc` scenario slug, `n` step number from 0, `id`, `l` title, `d` dwell in ms, `url`, `s` session id), and posted to `analytics.beacon` as `text/plain` JSON when the catalog names one (a "simple" request, so a cross-origin collector needs no preflight). Types: `view`, `scenario`, `step`, `complete`, `cta`, `miss` (a click-through click beside the hotspot), `leave`. `view`, `scenario`, `step` and `complete` count arrivals once per page load, so seeking back and forth does not inflate a funnel; a reload counts them again, under the same session id. `complete` follows the progress rule above (the run showed the first step). The vocabulary is Vistaro Cloud's, plus `scenario` and `miss`. `analytics.scripts` are local JavaScript files inside the catalog's directory, copied under `analytics/` and loaded after the shell, in the full tour and in every embed page, so a team wires its own analytics tag to the event without editing generated files. A script may not sit inside `outputDir`. The build removes only the files it recorded copying there, from a list it keeps in that folder, so an `analytics/` folder the site already had is left alone. Privacy: no cookies, no fingerprint, the session id lives in `sessionStorage`. On Vistaro Cloud the shell sends no beacon of its own (Cloud's viewer script already measures the page), and the window event still fires. Embed pages emit the stream too; the element's `tourstep`/`tourend`/`tourcta` events stay the host page's own hook.
- **Chrome strings for all of this** are catalog-overridable like the rest: `clickHint`, `playForMe`, `hotspotAria` (`{title}`), `copyStepLink`, `linkCopied`, `completed`, `progressCount` (`{n}`, `{total}`).

### Embedding a tour in someone else's page

`tour --embed` adds, beside the shell: `embed-<slug>-<device>.html` per scenario (the canvas, the caption and the transport, no rail and no page chrome), `vistaro-tour.js`, and `embed-<slug>.snippet.html`. Serving is over **http(s), never `file://`** -- the shell reads `tours.json` with `fetch`.

The documented path is the custom element:

```html
<script type="module" src="https://host/tour/vistaro-tour.js"></script>
<vistaro-tour src="https://host/tour/" scenario="draft-response" autoplay="inview"></vistaro-tour>
```

Attributes: `src` (the tour root), `scenario`, `device` (`auto` (default), `desktop`, `mobile`), `autoplay` (`none` (default), `inview`, `immediate`), `height` (px before the page reports its own), `step` (open on this step: its id or 1-based number; changing it later seeks there). Methods: `play()`, `pause()`, `restart()`, `next()`, `prev()`, `goto(i)` (a number is a raw step index, a string a step id or number like `step`). Events on the element, for analytics: `tourready`, `tourstep` (`detail` carries `index`, `chapter`, `chapters`, `title`, `playing`, and `waiting` when a click-through step is parked on the visitor), `tourend`, `tourerror`, `tourcta` (`detail.url`, when the visitor clicks the call to action). `embed-<slug>.snippet.html` is the element's core written out as a plain script, for a CMS that strips module scripts: the device choice, the reported height and play-on-view. It has no `step`, methods or events.

An embed page is the **same shell in solo mode** -- `app.js` with `data-scenario` on the body and no rail -- so the canvas, the captions and the transport cannot drift from the full tour.

What is not guessable here:

- **Play/pause has to be decided by the host, not the embed.** An `IntersectionObserver` inside a frame measures against *that frame's* viewport, so an embed far below the fold reports itself fully visible and plays to nobody. This is why the protocol has an inbound half at all, and why the snippet ships an observer instead of leaving it to the page. The reel embed (`build --embed`) has the same shape for the same reason.
- **The device is chosen by the host, and checked against what was built.** Only the host knows the visitor's real viewport; the frame is whatever size it was given. The element also fetches `tours.json` and falls back to a variant that exists, because a desktop-only tour asked for `mobile` would otherwise frame a 404 -- a blank box, on the device where it is least likely to be noticed.
- **Auto-height must be measured from the content, never from the document.** `documentElement.scrollHeight` inside a frame can never report *less* than the frame it is already in, so a document measurement makes the height ratchet up and never come back down. The embed reports `main`'s own bottom instead.
- **Messages are same-origin except on `file://`.** The scenario page, the embed page and the shell are all served together, so `postMessage` targets `location.origin`. The exception is `file://`, where Chromium reports an origin of `"file://"` -- a string that looks usable but can never match the receiving window's opaque origin, so a message sent to it is dropped with no error anywhere. Reports to the *embedding* page default to `*` because a tour is public content; `--embed-origin` names one site instead.
- **Why an iframe and not a shadow-DOM component.** `runtime.js` owns `document.body`: the camera transforms it, and `restart()` empties it and rebuilds it from a boot snapshot -- which in a shadow-DOM component would delete the host's page. Mockups are also authored in viewport units (`100vw`, `-40vw`), which only mean the right thing when the document really is the viewport. A frame-free component would need the runtime scoped to a root element and the authoring contract moved to container-query units.

## Authoring a reel: four constraints that are not guessable

1. **The media query breakpoint must sit above the widest viewport the reel is ever recorded at.** `--scale N` multiplies the CSS viewport and shrinks the layout box back with `:root { zoom: N }`, so a media query evaluates at the *scaled* width while the layout keeps its authored proportions. The law is `breakpoint >= device width x scale`, verified with no exceptions at mobile 1x/2x/3x (390/780/1170) and desktop 1x/2x (1920/3840). So a `max-width: 768px` breakpoint does not match a phone reel recorded at `--device mobile --scale 2`, which is a 780px viewport. `ask-anything` uses `max-width: 820px`, which covers mobile at 390 and 780 but would itself break at `--scale 3`: pick the breakpoint from the largest scale you intend to record, not from a number that happens to work today.
2. **An element animated from a `from` state must already be hidden in CSS.** The first keyframe is applied when the step runs, not at boot, so the element stays visible from page load right up to the step's `time`. A reveal at `0s` costs one frame; a reveal at `1s` shows the element for a full second, and a reveal at `2s` for two. Measured on a clip whose reveal fires at 1s, a card with no pre-hidden state was still fully painted in the exported MP4 at 0.2s, 0.5s and 0.8s. The reel mockup starts its cards at `opacity: 0` and its bars at `scaleY(0)` for exactly this reason. `check` catches this as a warning (an `animate` step hiding a target that is visible right before it).
3. **A `camera` push crops, and how far you can push is a property of your composition, not a fixed number.** The camera centres the viewport on the target's centre, so at scale `S` the visible window is `W/S` by `H/S` around that point. Nothing is sliced while

   ```
   S_max = min( W / (2 * max(cx - x0, x1 - cx)),
                H / (2 * max(cy - y0, y1 - cy)) )
   ```

   where `[x0,x1]` and `[y0,y1]` are the span of the content you want kept and `cx,cy` is the target's centre. The `max` is the distance to the *further* edge, which is why an off-centre target is penalised twice: the window shrinks and it is aimed away from the far side. For a centred target this collapses to `viewport / content width`, the gutter case.

   Validated against measurement, including the boundary: a fixture bound at 1.079 was clean at 1.06 and sliced at 1.12 and 1.18. For `ask-anything` on a phone the bound is **1.077** horizontally and 1.090 vertically, which is why both of its camera steps are `only: "desktop"` — not because phones cannot take a push, but because that particular composition runs to the frame edges and leaves no room for one. A design with real gutters can push hard on a phone.

   Compute this for your own screen rather than copying the number. It is the ceiling for "nothing is cropped"; deliberately cropping into a detail is a legitimate choice that ignores it.
4. **`--scale` does not apply to `record`, and is rejected as an unknown option rather than accepted and dropped.** A live app owns its own breakpoints, and zooming it would reflow it into a layout its CSS was never written for. Live captures therefore stay at 1x, which has a consequence worth planning around: a mockup reel recorded at `--scale 2` and a live capture of the same product will not match in pixel density, so two clips placed side by side on one marketing page will look different. Pick one source per page, or accept the mismatch deliberately.

## Live pages

`record` drives a real page instead of `index.html`: the same timeline, targets as selectors in the app, real navigations.

- Prefer stable `data-help="..."` attributes in the app (`[data-help="save"]`) over generated class names.
- `waitFor` on a step waits for a selector (or ms) after a navigation or an async load before the cursor moves; the wait shifts the rest of the timeline and the recording length. **It gates the start of its own step, not the aftermath of that step.** A click that navigates therefore takes its `waitFor` on the FOLLOWING step, naming something on the page being navigated to; putting the destination's selector on the navigating click itself waits for an element the current page will never have, and times out correctly.
- `navigate` opens a URL; a click that navigates (form submit, link) is detected and the runtime is re-injected on the new page.
- Sign in once and reuse the session: `npx playwright codegen --save-storage auth.json https://app.local/login`, then `--storage-state auth.json` (never put credentials in the timeline). `--ignore-https-errors` accepts local self-signed certificates.
- `npx vistaro check <dir> --live --url <url> --storage-state auth.json` is the cheap half of the loop: it opens the page like `record` does and replays the timeline in step mode, probing every target right before its step (after that step's `waitFor`), so a typo'd selector costs seconds instead of a recording. **The interactions run for real** -- it is a pass over the app, saves included, so it needs the same reset as any other pass (`--reset-cmd`, or `meta.reset` with `--allow-reset`). That is why the probe requires an explicit `--url`: a bare `--live` is the schema-only pass it has always been, even when `meta.url` is set. Unmatched `waitFor` selectors give up after 5 s here rather than the recording's 15 s. `record` does not stop at a missing target: it records the whole timeline, lists the failed steps at the end and exits 1 (`--force` turns that into a warning), so one broken selector costs one recording, not a partial video.
- `record <dir> --url <url> --storage-state auth.json -o demo.mp4 --guide` records, then **re-navigates and replays the whole timeline a second time** in step mode to capture the guide frames. A page that already defines `window.__vistaro` is refused.
- **A timeline that writes data is not idempotent.** On the guide replay the data is already saved, so a "Save" button that only enables with unsaved changes stays disabled and every later step fails; the error names the selector (`waitFor …: not found`), but the selector is fine. `record` says so when a step succeeded in the recording and failed on the replay. Put the app back into its starting state before each pass with `--reset-cmd "<shell command>"` (a seed script, a test-only reset endpoint), or with `meta.reset` in the timeline plus `--allow-reset` -- a config file that carries a shell command is content you may not have written, so it never runs on its own. Without a reset, run `record` without `--guide`, reset the app, then `guide <dir> --url <url> --storage-state auth.json` separately.
- A `waitFor` that never appears waits `waitForTimeoutMs` (default 15 s) and is reported as a **warning naming the step**, separately from the info line about real load shifts; the steps after it probably ran against the wrong page state. Lower the timeout per step, or pass `--fail-fast` to abandon the recording (exit 1, no video) at the first timeout instead of producing a video nobody will use.

## The manifest: what was done

Every command appends an event to `<dir>/vistaro.manifest.json` (paths relative to the directory, URLs without credentials). Read it before re-doing someone else's work:

```jsonc
{ "locale": "fr", "baseLocale": "en",
  "contentHash": { "fr": "sha256:…" }, "buildKey": { "fr": "sha256:…" },
  "history": [
    { "command": "localize", "timestamp": "…", "sourceDir": "../..", "locale": "fr", "baseLocale": "en" },
    { "command": "build", "timestamp": "…", "cursor": "mac", "locale": "fr", "output": "animated.html" },
    { "command": "export", "timestamp": "…", "output": "demo-fr.mp4", "duration": 14.2, "device": "desktop", "theme": "light", "locale": "fr",
      "narration": true, "subtitles": "demo-fr.vtt", "chapters": 5, "clips": [], "guide": "guide", "contentHash": "sha256:…", "driven": true,
      "steps": [{ "index": 2, "id": "open", "actualMs": 2004, "completedMs": 2004 }] },
    { "command": "record", "timestamp": "…", "url": "https://app.local/save", "storageState": "../../auth.json", "navigations": 1, "shiftMs": 1027, "reset": true, "output": "save.mp4", "duration": 15.2,
      "steps": [{ "index": 4, "id": "items", "actualMs": 4228, "completedMs": 4228, "waitedMs": 1813 }] },
    { "command": "build-all", "timestamp": "…", "catalog": "../../help.catalog.json", "locale": "fr", "output": "../../help-out/draft-proposal-response/fr", "contentHash": "…", "buildKey": "…", "stale": false, "builtAt": "…" }
  ] }
```

Events come from `extract`, `animate`, `build`, `export`, `record`, `guide`, `localize` and `build-all` (`check` and `preview` write nothing). `export`/`record` events carry the measured `actualMs`/`completedMs` per step, `navigated`/`waitedMs` on live steps, `shiftMs` when live waits stretched the recording, and `timedOutSteps` for the steps whose `waitFor` gave up. A driven run that ends early -- a `--fail-fast` abort, or a failure during the recording, the encode or the guide capture -- still appends an event: it carries `aborted` with the reason, the steps it managed to run, and `output` only when a file was actually left behind.

## Standalone use with an LLM API key

`extract <image> <dir>` (screenshot → `index.html`, Vision LLM) and `animate <dir> "<prompt>"` (prompt → `vistaro.config.json` + `animated.html`) need `GEMINI_API_KEY` or `ANTHROPIC_API_KEY` (`.env` or environment; `--provider`, `--model`, `GEMINI_MODEL`, `CLAUDE_MODEL`). An agent skips both and writes the files itself.

## Contributor notes

- **Before changing code here, read `docs/testing-discipline.md`.** It holds the test rules every agent follows: a bug fix starts with a failing test, every rule here gets a canary, every new test gets a mutation check, and exit codes get reported. It also lists which rules below already have a canary and which don't.
- Layout: `cli.ts` (commander, `buildProgram()`), `src/engine/` (`schema.ts` parsing/validation, `runtime.js` the in-page engine, `inject.ts` builds `animated.html`, `tour-bridge.js` the message-driven scheduler a tour page runs on, `driver.ts` drives a Playwright page), `src/commands/`, `src/guide/` (capture, render, diff), `src/media/` (ffmpeg, tts, vtt, chapters, contact sheet), `src/tour/app/` (the tour shell: generic HTML/CSS/JS copied into the output verbatim; `embed.html` is the solo-mode page template and `vistaro-tour.js` the custom element, both shipped only by `--embed`), `src/catalog.ts`, `src/manifest.ts`, `src/browser.ts`.
- `runtime.js` and `tour-bridge.js` are plain browser JavaScript injected as text (no imports, must tolerate document-start injection). The bridge is the third scheduler over `runStep`: the other two are `play()` inside the runtime and `driver.ts` outside it, and neither can be seeked because both advance on a clock. The timing constants at the top of `schema.ts` are mirrored as literals there and `test/constants.test.ts` asserts they stay equal.
- The spotlight ring pulses by scaling itself, so its measured rect is a few px off wherever it was positioned. A test that asserts where the ring landed must read its inline style, not `getBoundingClientRect()`.
- `overflow: hidden` is still programmatically scrollable, and the runtime scrolls a clipped target into view before interacting, so content below such a container's fold is reachable and is not a crop. Only `overflow: clip` hides something for good. `check`'s crop warning and the spotlight clamp both draw the line there; a fixture meant to be unreachable must use `clip`.
- **Rule for `page.evaluate` callbacks:** no inner functions inside the callback. `tsx`/esbuild adds a `__name` helper that does not exist in the page, so the callback throws silently. Put helpers in `runtime.js` and call them by name (`__vistaro.markStep(...)`).
- Tests: `npm test` (`node:test` through `tsx`, serial: `--test-concurrency=1`, about 10 minutes with the browser tests; `SKIP_BROWSER=1` skips them, `SKIP_TTS=1` skips the macOS `say` narration test). `VISTARO_DEBUG=1` makes `check` print every target probe and `export` print page/context close timings and trim details on stderr. Fixtures: `test/fixtures/basic/` (a mockup with every action), `test/fixtures/controlled/` (a React-style controlled input with a value tracker; served by the live app at `/controlled`) and `test/fixtures/live-app/server.ts` (a login/dashboard app for `record`, plus `/once`, a Save that works once per process, for the reset-hook checks).
- **Nothing in a run may wait forever.** `node:test`'s own default timeout is `Infinity`, and a pending `await` that holds any live handle (a Chromium, a socket) then hangs the suite with no output and no failure -- which reads as a loop, not a hang. Bounds, innermost first, and the inner ones must always fire before the outer ones or the useful message is lost: `FFMPEG_TIMEOUT_MS` (`media/ffmpeg.ts`, 10 min) and `SAY_TIMEOUT_MS` (`media/tts.ts`, 60 s) -- these two cannot be delegated upward, because `spawnSync`/`execFileSync` block the event loop, so no timer in the process can fire while they are stuck; `CLI_TIMEOUT_MS` (300 s) with `killSignal: 'SIGKILL'` on every `spawnSync`/`spawn` of the CLI in `test/`, each helper calling `assertRan()` so a kill reports as a named failure instead of `expected null to equal 0`; `CHILD_TIMEOUT_MS` in `build-all.ts` (15 min per child, SIGTERM then SIGKILL after a grace, reported at report time so a chatty death cannot push it out of `tail()`); `exitWhenDrained()` in `cli.ts`, which force-exits 5 s after the command resolves if handles or libuv requests still hold the process, naming them -- the backstop for a browser that would not close, since Playwright exposes no public handle on its browser process from a `Browser` (its own `process.on('exit')` hook kills the browser when the watchdog exits, so no orphan is left); and last `--test-timeout` in the `test` script, 30 min. **That last number is a last resort, not the real bound, and it is sized against a sum:** the cap is per test, `CLI_TIMEOUT_MS` is per call, and the slowest `buildall.test.ts` test makes 12 calls -- at 600 s the runner cancelled the test (losing the child's message) as soon as two children wedged. Raise it, or split the test, before adding calls to a long one. Add a new spawn, add its bound.
- **The browser-driven commands are sensitive to what else is running on the machine.** A step is abandoned after `stepTimeoutMs` (30 s, `driver.ts:243`) and the suite's orphaned-process check counts Chromium and ffmpeg machine-wide, so running exports beside `npm test`, or several exports beside a `preview`, produces timeouts and process-count failures that do not reproduce on an idle machine. Run one browser-driven job at a time before concluding a step is genuinely stuck. Non-fatal `context did not close within 10000ms` / `browser did not close within 10000ms` warnings belong to the same family and appear even serially, on a long `build-all`.
- **Changing what a build emits means bumping `OUTPUT_REVISION`** (`build-all.ts`, beside `buildKeyFor`). The key's only tool-side input used to be `toolVersion()`, the *declared* package version, so a behaviour change shipped without a version bump left every cached key intact and `--changed-only` skipped exactly the rows that needed the fix -- indistinguishable from a fast, successful, up-to-date build. Bump it for an encode setting, a filter graph, an injected runtime or a guide layout change; the next `--changed-only` run is then a full rebuild, which is the point.
- Docs: `npm run docs` regenerates the CLI reference block below (and in README.md) from `cli.ts`, and the capability tables under [Timeline](#timeline-vistaroconfigjson) from the registry in `src/engine/schema.ts` (`ACTION_DOCS`, `STEP_FIELD_DOCS`, `META_FIELD_DOCS`, `EASING_DOCS`); `npm run docs:check` and `test/docs.test.ts` fail when either is stale. **A new action, step field, `meta` field or easing is described in that registry, never in the tables by hand**: `test/capabilities.test.ts` fails when the validator or `runtime.js` reads a step field the registry does not describe, and when the studio's own copies (actions, placements, easings, inspector keys) disagree with the schema. Prose that is not guessable from a table (the reel constraints, « What is not guessable ») stays hand-written.
- **Releasing is bumping the version.** A push to `main` whose `package.json` carries a version newer than npm's is published by CI once the test job passes, and CI then tags it `v<version>` (`scripts/should-publish.mjs` decides; a push that keeps the version publishes nothing). So a commit that changes what npm users get bumps the version in the same commit (`npm version <x.y.z> --no-git-tag-version` updates `package.json` and the lockfile): minor for features, patch for fixes. Main never publishes a version whose tag already exists, which leaves that version to the tag's own run, so the manual path below still publishes exactly once.
- **The manual path is one command: `npm run release -- <major.minor.patch>`** (`scripts/release.ts`, `--dry-run` to only check). From a clean `main` level with origin it runs the publish checks (tsc + docs:check), bumps `package.json` and the lockfile, commits `Vistaro <version>`, tags `v<version>`, and runs `git push --atomic origin main v<version>`: main deploys vistaro.dev, and the tag makes CI publish to npm once the test job passes. A version that is not newer, a tag that already exists, a dirty tree or a branch behind origin is refused before anything is written.
- CI: `.github/workflows/test.yml` runs `npm run docs:check`, `tsc --noEmit` and the suite on Ubuntu 24.04 (pinned: Playwright's Chromium does not support 26.04 yet) with a cached Chromium, about 12 to 15 minutes. The test job needs no secrets; the release job publishes through npm trusted publishing and may push the tag it creates.

## CLI reference

<!-- cli-reference:start -->
Generated from `cli.ts` by `npm run docs`; do not edit by hand. `npx vistaro <command> --help` prints the same, plus the usage guide (`--help`) and the catalog schema (`build-all --help`).

[`init-config`](#init-config) · [`capabilities`](#capabilities) · [`extract`](#extract) · [`animate`](#animate) · [`build`](#build) · [`check`](#check) · [`preview`](#preview) · [`export`](#export) · [`record`](#record) · [`guide`](#guide) · [`filmstrip`](#filmstrip) · [`verify`](#verify) · [`studio`](#studio) · [`demos`](#demos) · [`build-all`](#build-all) · [`tour`](#tour) · [`localize`](#localize)

### `init-config`

```bash
npx vistaro init-config <output_dir> [options]
```

Scaffold an vistaro.config.json timeline file in the target directory

| Argument | Description |
|---|---|
| `<output_dir>` | Directory to initialize the config in |

| Option | Description |
|---|---|
| `--kind <profile>` | Which profile to scaffold: guide (default) or reel (silent looping product clip) |
| `--force` | Overwrite an existing vistaro.config.json |

### `capabilities`

```bash
npx vistaro capabilities [options]
```

List everything a timeline can say -- actions (target required, when the guide frame is taken), step and meta fields, easings, studio presets, devices, subtitle placements -- from the same registry the validator and the AGENTS.md tables use

| Option | Description |
|---|---|
| `--json` | Print the registry as JSON (for agents) |

### `extract`

```bash
npx vistaro extract <image_path> <output_dir> [options]
```

Extract an HTML/CSS essence from a screenshot (needs an LLM API key)

| Argument | Description |
|---|---|
| `<image_path>` | Path to the screenshot image |
| `<output_dir>` | Directory to save the generated HTML essence |

| Option | Description |
|---|---|
| `-p, --provider <provider>` | LLM provider (gemini or claude) (default: `gemini`) |
| `-m, --model <model>` | LLM model ID (e.g. gemini-2.5-flash, claude-haiku-4-5-20251001). Defaults per provider |
| `-a, --abstraction <level>` | Abstraction distillation level: none, moderate, high (default: `none`) |
| `--device <type>` | Device viewport constraints: desktop or mobile (default: `desktop`) |
| `-f, --framework <type>` | Output framework: html or react (default: `html`) |
| `-t, --theme <mode>` | Color scheme mode: light or dark (default: `light`) |

### `animate`

```bash
npx vistaro animate <output_dir> <prompt> [options]
```

Write vistaro.config.json + animated.html from a prompt (needs an LLM API key; agents write the timeline themselves and run build)

| Argument | Description |
|---|---|
| `<output_dir>` | Directory containing the generated HTML essence |
| `<prompt>` | Prompt describing the desired animation |

| Option | Description |
|---|---|
| `-p, --provider <provider>` | LLM provider (gemini or claude) (default: `gemini`) |
| `-m, --model <model>` | LLM model ID (e.g. gemini-2.5-flash, claude-haiku-4-5-20251001). Defaults per provider |
| `-c, --cursor <style>` | Cursor style: mac, windows, none (default: `mac`) |
| `-l, --loop` | Loop the generated HTML animation endlessly |
| `--locale <code>` | Locale code for this output (e.g. en, fr) -- recorded in vistaro.manifest.json |

### `build`

```bash
npx vistaro build <output_dir> [options]
```

Build animated.html from index.html + vistaro.config.json (no LLM, no API key)

| Argument | Description |
|---|---|
| `<output_dir>` | Directory containing index.html and vistaro.config.json |

| Option | Description |
|---|---|
| `-c, --cursor <style>` | Cursor style: mac, windows, none (default: meta.cursor or mac) |
| `--device <type>` | Which device's timeline to bake in (resolves "only"/"mobile"/"desktop" steps): desktop or mobile (default: `desktop`) |
| `--embed` | Also write embed-<device>.html (a framable, self-contained clip) and embed-<device>.snippet.html (the parent-side iframe snippet) |
| `-l, --loop` | Loop the animation endlessly when opened in a browser |
| `--config <file>` | Use a timeline other than <dir>/vistaro.config.json (one screen, several scenarios); path is relative to the current directory |
| `--locale <code>` | Locale code for this output (e.g. en, fr) -- recorded in vistaro.manifest.json |
| `--force` | Build even if the timeline has validation errors |
| `-o, --output <file>` | Write the built HTML somewhere other than <output_dir>/animated.html |

### `check`

```bash
npx vistaro check <output_dir> [options]
```

Validate vistaro.config.json: schema, timing, strings, and (unless --static/--live) every target selector in a headless browser; each camera step also reports its framing as facts (window, what is in frame, what is cut)

| Argument | Description |
|---|---|
| `<output_dir>` | Directory containing vistaro.config.json (and index.html unless --live) |

| Option | Description |
|---|---|
| `--static` | Schema and timing checks only, no browser |
| `--scale <n>` | Pixel density used for the recording: the viewport is multiplied by N and the page zoomed back, so media queries see the scaled width |
| `--live` | Validate a timeline meant for `record` (live page): navigate/waitFor allowed, no index.html needed; add --url to also probe every target against the page |
| `--url <url>` | With --live: probe every target against this page. The timeline is replayed for real (clicks, keystrokes and saves happen), so reset the app first when it writes data |
| `--storage-state <file>` | Live probe: Playwright storage state (cookies/localStorage) |
| `--ignore-https-errors` | Live probe: accept self-signed certificates |
| `--reset-cmd <command>` | Live probe: shell command run before the pass |
| `--allow-reset` | Let "meta.reset" from vistaro.config.json run (a shell command out of a file; --reset-cmd never needs this) |
| `--guide` | Validate as a guide: a numbered step without a "title" is an error, not a warning |
| `--config <file>` | Use a timeline other than <dir>/vistaro.config.json (one screen, several scenarios); path is relative to the current directory |
| `--trace` | Record per-step overlay geometry (cursor, spotlight, subtitle chip, camera window) to <dir>/trace.json during the browser pass |
| `--json` | Print the issues as JSON on stdout |
| `--locale <code>` | Locale code (e.g. en, fr) |
| `-w, --width <pixels>` | Viewport width for the browser pass |
| `-H, --height <pixels>` | Viewport height for the browser pass |
| `--device <type>` | Device viewport constraints: desktop or mobile (default: `desktop`) |
| `-t, --theme <mode>` | Color scheme mode: light or dark (default: `light`) |

### `preview`

```bash
npx vistaro preview <output_dir> [options]
```

Render one labelled frame per step to <output_dir>/preview.png (or a single full-size frame with --step N)

| Argument | Description |
|---|---|
| `<output_dir>` | Directory containing index.html and vistaro.config.json |

| Option | Description |
|---|---|
| `-s, --step <n>` | Write only step N (1-based) at full resolution to preview-step-N.png |
| `--motion` | Sample a real playback pass into preview-motion.png instead: mid-travel framing, cursor glide and typing as they actually play |
| `--config <file>` | Use a timeline other than <dir>/vistaro.config.json (one screen, several scenarios); path is relative to the current directory |
| `--scale <n>` | Pixel density used for the recording: the viewport is multiplied by N and the page zoomed back, so media queries see the scaled width |
| `--at <when>` | Capture point per step: "auto" (like the guide: clicks at the interaction, typing/camera/fades at completion), "interaction", or "end" (default: `auto`) |
| `-o, --output <file>` | Output PNG path |
| `-c, --cursor <style>` | Cursor style: mac, windows, none (default: meta.cursor or mac) |
| `--locale <code>` | Locale code (e.g. en, fr) |
| `--force` | Preview even if the timeline has validation errors |
| `-w, --width <pixels>` | Viewport width in pixels |
| `-H, --height <pixels>` | Viewport height in pixels |
| `--device <type>` | Device viewport constraints: desktop or mobile (default: `desktop`) |
| `-t, --theme <mode>` | Color scheme mode: light or dark (default: `light`) |

### `export`

```bash
npx vistaro export <output_dir> [options]
```

Record the timeline to an MP4/GIF (plus .vtt subtitles, chapters, optional narration and step guide); the length comes from the timeline

| Argument | Description |
|---|---|
| `<output_dir>` | Directory containing index.html + vistaro.config.json (or a legacy animated.html) |

| Option | Description |
|---|---|
| `-d, --duration <seconds>` | Override the export length in seconds (a bare number, e.g. 12 or 12.5; default: computed from the timeline; 5 without a config) |
| `-o, --output <file>` | Output video file path (.mp4 or .gif) (default: `output.mp4`) |
| `-w, --width <pixels>` | Width of the exported video in pixels |
| `-H, --height <pixels>` | Height of the exported video in pixels |
| `--device <type>` | Device viewport constraints: desktop or mobile (default: `desktop`) |
| `--scale <n>` | Pixel density: multiply the viewport by N and zoom the page back, so the frame is N times denser (media queries then see the scaled width) |
| `-t, --theme <mode>` | Color scheme mode for Playwright: light or dark (default: `light`) |
| `--narration` | Synthesize each step's "narration" (or "subtitle") and mix it in at the step's time (OPENAI_API_KEY or macOS say) |
| `--voice <name>` | TTS voice (OpenAI voice name, or a macOS `say` voice) |
| `-v, --voiceover <path>` | Path to a text file with a whole-video voiceover script (legacy, starts at 0s) |
| `--no-subtitles` | Do not write <output>.vtt |
| `--no-chapters` | Do not embed MP4 chapters for titled steps |
| `--clips <format>` | Also cut one clip per step next to the video: mp4 or gif |
| `--aspect <ratio>` | Frame preset instead of --width/--height: 16:9 (1920x1080), 1:1 (1080x1080) or 9:16 (1080x1920); combine with --scale for density |
| `--burn-subtitles` | Draw the subtitle chip into the video even where the profile turns it off (a reel): for channels that ignore .vtt |
| `--tail <ms>` | Hold after the last step, in ms -- bare (2500) or unit-suffixed ("2.5s"); overrides meta.tailMs, default 2500 |
| `--config <file>` | Use a timeline other than <dir>/vistaro.config.json (one screen, several scenarios); path is relative to the current directory |
| `--guide` | Also write the step-by-step guide (guide.json, guide.md, guide.html, assets/) after the video |
| `--guide-dir <dir>` | Guide output directory (default: <output_dir>/guide) |
| `--crop <px>` | Guide crops: padding around each step's box in px (default 120) |
| `--no-crop` | Guide: full frames only, no crops |
| `--hide-cursor` | Guide: hide the fake cursor in the step screenshots |
| `--force` | Export even if the timeline has validation errors; step failures then do not fail the command |
| `--locale <code>` | Locale code for this output (e.g. en, fr) -- recorded in vistaro.manifest.json |

### `record`

```bash
npx vistaro record <output_dir> [options]
```

Record the timeline against a live page (URL) instead of a local mockup: real navigations, waitFor, storage state

| Argument | Description |
|---|---|
| `<output_dir>` | Directory containing vistaro.config.json (targets are selectors in the live app, e.g. [data-help="save"]) |

| Option | Description |
|---|---|
| `--url <url>` | Page to open (default: meta.url in vistaro.config.json) |
| `--storage-state <file>` | Playwright storage state (cookies/localStorage), e.g. from `npx playwright codegen --save-storage auth.json` |
| `--ignore-https-errors` | Accept self-signed certificates (mkcert-style local HTTPS) |
| `--reset-cmd <command>` | Shell command run before each pass over the app (the recording, then the --guide replay); used instead of meta.reset, and never needs --allow-reset |
| `--allow-reset` | Let "meta.reset" from vistaro.config.json run (a shell command out of a file; --reset-cmd never needs this) |
| `--fail-fast` | Abandon the recording at the first waitFor timeout instead of recording the rest against the wrong page state |
| `-o, --output <file>` | Output video file path (.mp4 or .gif) (default: `output.mp4`) |
| `-d, --duration <seconds>` | Override the recording length in seconds (a bare number, e.g. 12 or 12.5; default: computed from the timeline) |
| `-w, --width <pixels>` | Width of the recorded video in pixels |
| `-H, --height <pixels>` | Height of the recorded video in pixels |
| `--device <type>` | Device viewport constraints: desktop or mobile (default: `desktop`) |
| `-t, --theme <mode>` | Color scheme mode: light or dark (default: `light`) |
| `--narration` | Synthesize each step's narration and mix it in |
| `--voice <name>` | TTS voice |
| `--no-subtitles` | Do not write <output>.vtt |
| `--no-chapters` | Do not embed MP4 chapters |
| `--clips <format>` | Also cut one clip per step: mp4 or gif |
| `--burn-subtitles` | Draw the subtitle chip into the video even where the profile turns it off |
| `--tail <ms>` | Hold after the last step, in ms -- bare (2500) or unit-suffixed ("2.5s"); overrides meta.tailMs |
| `--config <file>` | Use a timeline other than <dir>/vistaro.config.json (one screen, several scenarios); path is relative to the current directory |
| `--guide` | Also capture the step guide against the live page (re-navigates, replays in step mode) |
| `--guide-dir <dir>` | Guide output directory (default: <output_dir>/guide) |
| `--crop <px>` | Guide crops: padding around each step's box in px (default 120) |
| `--no-crop` | Guide: full frames only |
| `--hide-cursor` | Guide: hide the fake cursor in step screenshots |
| `--force` | Record even if the timeline has validation errors; step failures then do not fail the command |
| `--locale <code>` | Locale code for this output (e.g. en, fr) |
| `--learn <file>` | (experimental) Write the interactions the recording performed as a draft vistaro.config.json to <file> (plus <file>.notes.md): steps in observed order, ids step-01..., times in ms, targets re-resolved to the stablest selector (data-help > #id > tag.class > :nth-of-type); no titles -- add them before building a guide; exits 1 when nothing was captured |

### `guide`

```bash
npx vistaro guide <output_dir> [options]
```

Write a Scribe-style step guide (guide.json, guide.md, guide.html + assets/) from index.html + vistaro.config.json; links the last exported video when present

| Argument | Description |
|---|---|
| `<output_dir>` | Directory containing index.html and vistaro.config.json |

| Option | Description |
|---|---|
| `-o, --output <dir>` | Guide output directory (default: <output_dir>/guide) |
| `--crop <px>` | Padding around each step's box for the cropped image, in px (default 120) |
| `--no-crop` | Full frames only, no crops |
| `--clips <format>` | Cut one clip per step from the last exported video: mp4 or gif |
| `--hide-cursor` | Hide the fake cursor in the step screenshots |
| `--no-marks` | Do not burn the spotlight ring and numbered badge into the frames (rect/callout are still recorded) |
| `--config <file>` | Use a timeline other than <dir>/vistaro.config.json (one screen, several scenarios); path is relative to the current directory |
| `--url <url>` | After a `record`: replay against this URL instead of the one in the manifest |
| `--storage-state <file>` | After a `record`: storage state for the live replay (default: the one the record used) |
| `--ignore-https-errors` | Accept self-signed certificates on the live replay |
| `--reset-cmd <command>` | After a `record`: shell command run before the live replay |
| `--allow-reset` | Let "meta.reset" from vistaro.config.json run (a shell command out of a file; --reset-cmd never needs this) |
| `--locale <code>` | Locale code (e.g. en, fr) |
| `--force` | Capture even if the timeline has validation errors; step failures then do not fail the command |
| `-w, --width <pixels>` | Viewport width in pixels |
| `-H, --height <pixels>` | Viewport height in pixels |
| `--device <type>` | Device viewport constraints: desktop or mobile (default: `desktop`) |
| `-t, --theme <mode>` | Color scheme mode: light or dark (default: `light`) |

### `filmstrip`

```bash
npx vistaro filmstrip <video> [options]
```

Turn an exported video into one labelled contact strip (and optional --diff motion facts): review the clip without watching it

| Argument | Description |
|---|---|
| `<video>` | Video file to sample (e.g. demo.mp4) |

| Option | Description |
|---|---|
| `-o, --output <file>` | Output strip PNG path (default: <video>.strip.png beside it) |
| `--fps <n>` | Samples per second to extract (default: 2, lowered automatically when the video is long) |
| `--columns <n>` | Tiles per row in the strip (default: 6) |
| `--cell-width <px>` | Tile width in px (default: 480) |
| `--max-tiles <n>` | Upper bound on tiles before the sample rate drops (default: 48) |
| `--diff <file>` | Also write pairwise frame-diff motion facts as JSON: what moved, when, where |

### `verify`

```bash
npx vistaro verify <output_dir> [options]
```

Build and audit a demo in one command: run the export pipeline (verify.mp4 + verify.vtt beside it), then the filmstrip pass (verify.strip.png), and write verify.json (ok, durationMs, steps, chapters, issues); exit 1 when any step failed

| Argument | Description |
|---|---|
| `<output_dir>` | Directory containing index.html and vistaro.config.json |

| Option | Description |
|---|---|
| `-w, --width <pixels>` | Viewport width in pixels |
| `-H, --height <pixels>` | Viewport height in pixels |
| `--device <type>` | Device viewport constraints: desktop or mobile (default: `desktop`) |
| `--scale <n>` | Pixel density for the recording: the viewport is multiplied by N and the page zoomed back, so media queries see the scaled width |
| `-t, --theme <mode>` | Color scheme mode for Playwright: light or dark (default: `light`) |
| `--locale <code>` | Locale code (e.g. en, fr) |
| `--config <file>` | Use a timeline other than <dir>/vistaro.config.json (one screen, several scenarios); path is relative to the current directory |

### `studio`

```bash
npx vistaro studio [output_dir] [options]
```

Open a local web editor over the timeline: with no directory it serves the project picker (every demo in the workspace, recents first); with one it opens that screen directly. Edit steps with a seekable live preview, pick targets by clicking, apply effect presets, retime steps by dragging them on the timeline ruler, run check/export, and save vistaro.config.json (the editor is a view over the file, never a second source of truth). Running the CLI with no command at all boots the same server on the hub page (/hub: the ask for your agent, the manual at /agents.md) and opens your browser

| Argument | Description |
|---|---|
| `[output_dir]` | Directory containing index.html (the screen to edit a timeline for); omit it for the project picker |

| Option | Description |
|---|---|
| `-p, --port <n>` | Port to serve the editor on (default: an ephemeral one, printed on start) |
| `-w, --width <pixels>` | Authored viewport width of the preview iframe (default: 1280) |
| `-H, --height <pixels>` | Authored viewport height of the preview iframe (default: 720) |
| `--config <file>` | Edit a timeline other than <dir>/vistaro.config.json (one screen, several scenarios); path is relative to the current directory |
| `--device <type>` | Initial preview device: desktop or mobile (mobile also frames the preview at 390x844) |

### `demos`

```bash
npx vistaro demos [options]
```

List every demo project in the workspace (screens, scenario stories, catalog entries), newest first, with the studio command that opens each -- the terminal twin of the picker

| Option | Description |
|---|---|
| `--json` | Print the scanner output as JSON (for agents and scripts) |

### `build-all`

```bash
npx vistaro build-all [catalog] [options]
```

Build every guide x locale of help.catalog.json (check, build, export|record --guide) into <outputDir>/<slug>/<locale>/ and merge index.json + index.md; exit 1 on any failure

| Argument | Description |
|---|---|
| `[catalog]` | Catalog file (default: `help.catalog.json`) |

| Option | Description |
|---|---|
| `--changed-only` | Skip a guide x locale whose build key (sources + render settings + tool version) matches what its manifest recorded |
| `--diff` | Keep the previous step frames and mark a guide stale when a frame changed beyond --diff-threshold |
| `--diff-threshold <fraction>` | Fraction of changed pixels that marks a guide stale (default: `0.02`) |
| `--only <slug>` | Build one guide |
| `--locale <code>` | Build one locale |
| `--continue-on-error` | Keep going after a failed guide (default: stop at the first failure) |
| `--dry-run` | Print the plan per guide x locale and stop: nothing is created, written or recorded |
| `--verbose` | Also stream the child commands' stdout (their stderr is always streamed, prefixed with slug/locale) |
| `--allow-reset` | Let each guide's "meta.reset" run before its passes (a shell command out of its vistaro.config.json) |

### `tour`

```bash
npx vistaro tour [catalog] [options]
```

Build an interactive tour site from tour.catalog.json: a scenario rail plus a canvas that plays any scenario step by step (no capture, no encoding)

| Argument | Description |
|---|---|
| `[catalog]` | Catalog file (default: `tour.catalog.json`) |

| Option | Description |
|---|---|
| `-o, --output <dir>` | Directory to write the tour into (default: the catalog's outputDir, else tour-out) |
| `--force` | Build scenarios that have validation errors |
| `--embed` | Also write embed-<slug>-<device>.html per scenario, the <vistaro-tour> custom element and a no-module snippet fallback |
| `--embed-origin <origin>` | targetOrigin the embed pages use to report to the page that frames them (default: any) |

### `localize`

```bash
npx vistaro localize <source_dir> <locale> [options]
```

Scaffold <source_dir>/locales/<locale>/ with index.html, vistaro.config.json, media and a pre-filled strings.<locale>.json; the choreography is reused as is

| Argument | Description |
|---|---|
| `<source_dir>` | Existing output directory to localize from (contains index.html, optionally vistaro.config.json) |
| `<locale>` | Target locale code, e.g. fr, es, pt-BR |

| Option | Description |
|---|---|
| `-o, --output-dir <dir>` | Directory to scaffold into (default: <source_dir>/locales/<locale>) |
| `--sibling` | Legacy layout: scaffold into a sibling directory named after the locale |
| `--force` | Overwrite the target's index.html, vistaro.config.json and strings.<locale>.json (translations are lost); by default they are kept and only new strings are added |
<!-- cli-reference:end -->
