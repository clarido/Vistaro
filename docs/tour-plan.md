# Tour plan: click-through steps, step links, call to action, analytics, progress

Status: **built, 2026-12-05, not yet committed.** All five features are implemented with the
recommended answers to the four decisions (one click types the authored text; click-through is opt-in
per scenario; the CTA leaves the tour in the full shell and opens a new tab in an embed; the `v.js`
change rides with the CTA work). Tests: `test/tour-features.test.ts`. User docs: AGENTS.md, « Tours »
→ « Click-through, links, the call to action, progress and measurement ».

Where the build departs from the plan below, and why:

- **"Play it for me" is a link beside the click hint, not the Play button.** While a step waits on
  the visitor the tour is still running, so the transport's button stays a pause button; a second
  meaning on one control was confusing. The bridge command is `auto`.
- **A seek in a click-through scenario leaves it running**, so a link or a tick lands on the
  hotspot instead of on a paused tour that needs Play first. Watched scenarios behave as before.
- **An unknown step in a link opens the scenario at rest**, not playing from the start: a broken
  link should not start an animation the visitor did not ask for.
- **Embed pages emit the measurement stream too** (the window event, and the beacon when the
  catalog names one): a tour owner embedding on a marketing site wants those visits counted.
- **Found and fixed on the way:** the transport's restart, previous and next buttons had had no
  click handlers since `4fbce5c` (the French Clarido tour replaced them with the code that labels
  them); only the keyboard arrows worked. And → now moves the tour when a button has focus (only
  Space is left to the button), which is what lets a keyboard user continue from the hotspot.
- **Independent review, same day, and what it changed** (each with a failing test first, each
  mutation-checked):
  - An embedded click-through tour took keyboard focus from the host page at every parked step.
    The hotspot now takes focus only when the tour's own document has it.
  - A link to a late step of a click-through scenario could play to the end and count as finished.
    Progress and `complete` now count only a run that showed the first step.
  - The build deleted `<outputDir>/analytics/` on every run, catalog key or not. It now removes
    only the files it recorded copying, and refuses a script inside `outputDir`.
  - Smaller items:
    - an id that looks like a number now wins over the chapter number;
    - a seek drops the parked step at once, in the bridge and in the shell;
    - analytics scripts load in embed pages;
    - CTA strings are trimmed at build time;
    - a symlinked script is checked where it points;
    - the parked canvas shows no pointer.
  - Docs now state that the Cloud `cta` flag is tour-wide, that dedupe is per page load, and that
    the fallback snippet has no `step`.

The original plan follows, unchanged.

## What the code already gives us

- **Two-phase steps exist.** `runStep(step, { holdBeforeAct: true })` (`src/engine/runtime.js:1824`)
  moves the cursor, lights the spotlight, then *stops before the interaction* and resolves
  `{ phase: 'arrival', token, rect, point }`. `__vistaro.act(token)` (`runtime.js:1968`) performs it.
  `driver.ts:343` uses this for guide capture. Click-through mode (lot E) is built on this, so the
  runtime needs no new step machinery.
- **The tour frame takes no pointer events** (`src/tour/app/app.css:65`), deliberately: on a phone the
  canvas is most of the screen and would swallow the scroll swipe. Lot E keeps that rule. The visitor
  clicks a **hotspot drawn by the shell** over the target, not the mockup itself.
- **Vistaro Cloud already measures tours and draws a CTA.** `saas/public/v.js` listens to the
  scenario frame's `vistaro-tour` messages (`state` → `step`, `end` → `complete`), posts beacons to
  `/_v/e` and draws a floating `.vst-cta` from workspace settings. Lots C and D are the **self-hosted**
  equivalents. They must use the same event vocabulary and must not double up when Cloud is present.
- **The hash holds only the scenario slug** (`app.js:157`). Nothing marks a scenario as finished.

## Order and why

| Lot | Feature | Size | Touches |
|---|---|---|---|
| A | #2 link to a step | S | `app.js`, `vistaro-tour.js`, `embed.html` |
| B | #3 call to action | S | `tour.ts` (catalog), `app.js`, `app.css`, `vistaro-tour.js` |
| C | #5 progress in the rail | S | `app.js`, `app.css` |
| D | #4 analytics hook | M | `tour.ts`, `app.js`, new `track` module in the shell |
| E | #1 click-through mode | L | `tour-bridge.js`, `app.js`, `app.css`, `tour.ts`, `vistaro-tour.js` |

All five touch `src/tour/app/app.js`, so they land **one after another, not in parallel**. The small
lots go first: they are quick, and D sets up the event stream that E then feeds (`hotspot`,
`miss`). E could go first if its value outweighs that. The only cost would be adding its events to D
after the fact.

---

## Lot A: link to a step (#2)

**Behaviour**
- The hash accepts `#<slug>/<step>`. `<step>` is a step **id** (`#draft-response/open`) or a
  1-based **chapter number** (`#draft-response/3`), counting titled steps the way the ticks do. Ids
  are preferred because they survive an inserted step, and the shell writes the id form.
- On load or `hashchange`, the shell selects the scenario. When the frame reports `ready`, it sends
  `goto` with that step's index. **The step plays once and then the tour waits paused**, which is
  what `goto` already does (`tour-bridge.js` `case 'goto'` does not set `playing`).
- While playing, the shell keeps the hash current with `history.replaceState` (no history entry
  per step, so Back still leaves the tour; `replaceState` fires no `hashchange`, so there is no
  loop).
- A **"Copy link to this step"** item in the steps menu (new string `copyStepLink`, with an English
  default and catalog-overridable like every chrome string).
- Unknown step: the shell plays from the start and logs a `console.warn` naming the id. A bad link
  degrades to the scenario; it is never a blank canvas.
- Embeds: `<vistaro-tour step="open">` attribute, added to `observedAttributes`, passed to the
  embed page as `data-step`, and a `goto(id|n)` that accepts an id too.

**Tests** (`test/tour.test.ts`, real Chromium, shell served over http)
1. Open `…/#<slug>/<id of step 3>`. Assert the bridge's `state().index` is that step's index and
   `playing` is false once it settles. Assert the active tick is chapter 3.
2. Play through a step. Assert `location.hash` ends with the next step's id, and
   `history.length` is unchanged.
3. Chapter-number form and unknown-id form (the latter plays from 0 and the warning names the id).
4. Embed `step` attribute lands on the same step.

Mutations: drop the `ready` → `goto` hand-off (test 1 red). Use `pushState` (test 2 red on
`history.length`).

---

## Lot B: call to action at the end (#3)

**Catalog**
```json
"cta": { "label": "Start your free trial", "url": "https://example.com/signup" },
"scenarios": [{ "slug": "export-word", "cta": { "label": "See pricing", "url": "/pricing" } }]
```
- Tour-wide `cta`, with a per-scenario override, or `"cta": false` to switch it off for one
  scenario. `url` is checked like `product.url`: http(s) or relative only, otherwise
  `readTourCatalog` fails with a message naming the scenario. Nothing is silently dropped.
- Written into `tours.json`. Omitted when absent, so existing catalogs build byte-identical
  `tours.json` (the same promise `strings`/`theme` make, `tour.ts:479`).

**Behaviour**
- On `end`, `showNext()` adds a primary button (accent colour) **before** the existing
  next-scenario or replay link. It also renders in **solo/embed mode**, which today shows nothing
  at the end (`showNext` returns early on `solo`).
- Link target: `_top` in the full shell (it is the visitor's page), `_blank` with `rel="noopener"` in
  an embed (leaving the host page is the host's call). `cta.target` overrides.
- The click posts `toHost('cta', { url })`, and `vistaro-tour.js` raises a `tourcta` DOM event. Lot D
  turns it into a `cta` beacon.
- **Cloud coexistence:** the shell sets `document.documentElement.dataset.vistaroCta = "1"` when it
  shows its own CTA, and `v.js` skips drawing `.vst-cta` when that flag is present. This is a
  one-line change in `saas/public/v.js`, part of this lot, guarded by a unit test in the existing
  saas test style.

**Tests**
1. Catalog validation: bad scheme, empty label, `cta: false`. Each fails or passes with the
   scenario named (static, no browser).
2. Browser: play a short scenario to `end`. Assert the CTA's `href`/`target`/text, the per-scenario
   override, and that an embed shows it with `_blank`.
3. `tourcta` fires with the url.
4. Byte-identical `tours.json` for a catalog without `cta`.

Mutations: remove the scheme check (test 1 red). Keep the `solo` early return (embed half of test 2
red).

---

## Lot C: progress in the rail (#5)

**Behaviour**
- On `end`, the shell records the scenario as finished in `localStorage`, under a key scoped to the
  tour: `vistaro-tour:<pathname of the shell>:done` → array of slugs. The path scopes two tours
  hosted on one domain apart.
- Rail cards of finished scenarios get a check mark and a visually hidden "Completed" label (new
  string `completed`, for screen readers). The header shows "2 of 5 completed" (`progressCount`,
  with `{n}`/`{total}` placeholders) once at least one is done.
- `rail.progress: false` in the catalog turns it off. Storage blocked or full is a silent no-op,
  wrapped in try/catch the way `v.js` handles `sessionStorage`.
- Embeds record nothing: they have no rail, and a host page's storage is not ours to fill.
- Local only. Nothing leaves the browser, so the privacy notes in `v.js` stay true.

**Tests**
1. Browser: finish scenario A, reload the shell. A's card carries the mark, B's does not, and the
   count reads "1 of N".
2. `rail.progress: false`: nothing written to storage after `end`.
3. Two tour roots on one origin do not share marks.

Mutations: write on `state` instead of `end` (test 1 marks an unfinished scenario, red). Drop the
pathname from the key (test 3 red).

---

## Lot D: analytics hook (#4)

Self-hosted tours get the same signal Cloud tours already have, with two ways in and no vendor
code in the repo.

**Catalog**
```json
"analytics": { "beacon": "https://collect.example.com/vistaro", "scripts": ["analytics/posthog-bridge.js"] }
```

**Behaviour**
- One event stream in the shell. Every event is dispatched on `window` as
  `new CustomEvent('vistaro:tour', { detail })`, so any analytics tag can subscribe.
  - `detail` fields: `t` (type), `sc` (scenario slug), `n` (step index), `id`, `l` (step title),
    `d` (dwell in ms on `leave`), `s` (session id).
  - Types use **the same names `v.js` sends**: `view`, `step`, `complete`, `cta`, `leave`. Two new
    ones: `scenario` (a scenario selected) and, from lot E, `miss` (a click-through visitor clicked
    off target).
  - Session id: random, in `sessionStorage`. No cookies, no fingerprinting, nothing personal, the
    same rules `v.js` states in its header.
- `beacon`: when set, the shell also `sendBeacon`s each event as JSON (falling back to
  `fetch(..., { keepalive: true })`). This is the zero-code path for a team with its own collector.
- `scripts`: local files, relative to the catalog, copied into the output and loaded by the shell
  page after `app.js`. This is how a team wires GA, PostHog or Plausible to the `vistaro:tour` event
  without editing generated files. Paths outside the catalog directory are refused, as `brand` is.
- Steps are counted once per scenario per session (the `seen` map `v.js` keeps), so a seek back and
  forth does not inflate the funnel.
- **Cloud coexistence:** when `window.__vistaro` (Cloud's injected config) is present, the shell
  skips its own `beacon`, because `v.js` already measures. The `CustomEvent` still fires, so
  scripts keep working on Cloud.
- Embeds: unchanged. `vistaro-tour.js` already raises `tourstep`/`tourend`/`tourcta` on the
  element, and the host page owns measurement there.

**Tests**
1. Browser plus a real local HTTP collector (a `node:http` server in the test, bounded like every
   other helper): play a scenario to the end and click the CTA. Assert the exact sequence
   `view, scenario, step×k, complete, cta`, once each, with the slug on every event and no
   duplicates after a seek back.
2. `scripts`: a fixture script records `vistaro:tour` events onto `window.__seen`. Assert it ran and
   saw the same sequence.
3. A path escaping the catalog directory is refused, with the path named.
4. With a stub `window.__vistaro` present, the collector receives nothing and the CustomEvents still
   fire.

Mutations: remove the per-session dedupe (test 1 red on duplicates). Remove the Cloud check
(test 4 red).

Any new spawn or server in tests follows the « Nothing in a run may wait forever » bounds. Run
`test/spawn-bounds.test.ts` if a CLI spawn is added.

---

## Lot E: click-through mode (#1)

**What the visitor sees**
- In a click-through scenario, each step with a target the visitor can act on (`click`, `focus`,
  `type`, `hover`) **stops after the spotlight lands**: a pulsing hotspot sits on the target, and the
  caption above the canvas reads the step title with a "Click to continue" hint (new string
  `clickHint`).
- Clicking the hotspot performs the step: the mockup's own handlers run, then the tour moves on.
  Steps without a target (`camera`, `fadeIn`, `transitionScreen`, `wait`, `highlight`, choreography)
  run by themselves with their normal dwell, so a click-through tour still has its camera moves and
  screen changes.
- Clicking anywhere else on the canvas nudges instead of acting: the hotspot pulses harder and the
  hint is emphasised. In click-through mode, clicking the canvas no longer toggles play/pause
  (`app.js:547`).
- The fake cursor is hidden (the visitor has their own pointer), but the spotlight stays.

**Opting in**: `"interactive": true` on a scenario in `tour.catalog.json`, or in `defaults`.
This is catalog-level, not a timeline field, so the same timeline still exports a video. It also
means no `schema.ts` registry change, and the capabilities canary is untouched. A per-step opt-out
can come later if someone needs one.

**How it works**
1. **Bridge** (`tour-bridge.js`). The scenario's `boot` payload carries `interactive`. In `advance()`,
   for a waitable step, call `runStep(step, { holdBeforeAct: true })`. On arrival, post
   `{ type: 'waiting', index, rect }`, where `rect` is the arrival result's spotlight rect in
   authored viewport px (`spotRectOf`, which is after any camera move, because `position: fixed`
   matches what is painted). Keep the hold token.
   - New inbound message `act`: `__vistaro.act(token)`, then `settle()`, then on to the next step as
     today.
   - `next` while waiting means `act` (so the keyboard and transport still work).
   - `pause`/`prev`/`goto` while waiting drop the token. `seek()` already calls `restart()`, which
     resets `state.holds`, so this needs checking, not new code.
   - The `seq` token guards every async continuation, as it does today.
   - **Seeking replays earlier steps instantly without holding**, so the invariant « the page
     always agrees with itself » is unchanged.
2. **Shell** (`app.js`). On `waiting`, position a real `<button class="hotspot">` over the stage at
   `rect × scale` (the same scale `fit()` computes). Recompute on `resize`/`fit()`.
   - Its accessible name is the step title. It takes focus, so Enter/Space act.
   - Its click sends `act`.
   - The iframe **keeps `pointer-events: none`**. Only the hotspot catches the click, so phone
     scrolling keeps working and the visitor can never click the mockup into a state the timeline
     does not know.
   - A click on the stage outside the hotspot gives the nudge and a `miss` event (lot D).
   - On `state`/`end`, remove the hotspot.
3. **`type` steps.** One click on the field types the authored `value` (the runtime's
   `typeInto`). This keeps the timeline deterministic and the seek replay exact. *Decision for JF,
   see below.*
4. **`hover` steps.** The hotspot acts on `pointerenter` as well as on click, so touch devices can
   still advance.
5. **Play button semantics.** In click-through mode, Play means "play the rest for me": every
   later step runs without holding, as in a normal tour. Pause or a seek returns to
   click-through. This gives an impatient visitor a way out.
6. **Studio shares the bridge.** `src/studio/app/studio-bridge.js` drives previews through the
   same `tour-bridge.js` (`__tour.boot` is its hot-reload entry). Studio boots without
   `interactive`, so it must keep playing exactly as today. A test pins that: boot with no flag,
   then `play` never posts `waiting`.
7. **Touch targets.** The hotspot is at least 44×44 CSS px on screen, centred on the target, even
   when the scaled target is smaller. Without this, a 12px checkbox on a 0.5-scale phone canvas
   becomes a 6px tap.
8. **Protocol and Cloud.**
   - `waiting` is a new outbound message type. `v.js`'s listener only acts on `state`/`end` and
     ignores other types, so it needs no change; a test pins that.
   - `vistaro-tour.js`'s `tourstep` detail gains `waiting: true`.
   - The "Protocol" comment block at the top of `tour-bridge.js` is updated with `act`/`waiting`.
9. **Docs.**
   - AGENTS.md *Tours*: a « click-through mode » paragraph and two « not guessable » bullets: the
     visitor never clicks the mockup itself (the shell hotspot is why phone scrolling still works),
     and Play hands back control.
   - The `tour.catalog.json` example gains `interactive`.
   - `npm run docs` if any `cli.ts` text changes.

**Tests** (`test/tour.test.ts`, real Chromium, shell over http, `watchOrphans` like the other
browser tests there)
1. **Holds, then acts once.** The fixture mockup counts clicks on its button in `window.__clicks`.
   Press Play, and the bridge reports `waiting` at the click step with `__clicks === 0`. Do a real
   `page.mouse.click` at the hotspot's centre in the shell (through the transform-scaled canvas):
   `__clicks === 1`, and the bridge has moved past the step.
2. **Off-target does nothing.** Click on the stage away from the hotspot: no advance,
   `__clicks === 0`, and the nudge class is present.
3. **Keyboard.** Tab to the hotspot, press Enter: same result as test 1.
4. **Seek back clears.** After a `type` step acted, `prev` back past it: the field is empty and the
   bridge is waiting again.
5. **Play hands over.** While waiting, Play runs to `end` with no further holds.
6. **Hotspot follows the canvas size.** Resize the shell: the hotspot's box still covers the
   target's box, read from the target's on-screen rect through the frame, not from the spotlight
   ring (contributor note on ring pulse).
7. **Watch mode unchanged.** The existing tour tests pass untouched; that is the regression net.

Mutations:
- Skip the hold (`holdBeforeAct: false`) → test 1 red (`__clicks` is 1 before any click).
- Make stage clicks send `act` → test 2 red.
- Drop the scale multiply → test 6 red.
- Leave the token live across a seek → test 4 red.

Canaries before READY: `test/plain-browser-js.test.ts` (bridge stays plain JS),
`test/page-callback-purity.test.ts` (new `page.evaluate` callbacks in tests),
`test/spotlight-rect.test.ts` (test 6 must not read the ring's rect).

---

## Beyond the tests, for every lot

- **Rebuild the real catalogs**, not just the fixture: `tour.catalog.json`, `tour.website.json`,
  `tour.website-fr.json`, `tour.clarido.json`. Without the new keys they must produce byte-identical
  `tours.json`, and the shell must behave as before. Then switch one website scenario to
  `interactive` and try it by hand in a browser, on desktop and on a phone-width window.
- **Release:** these are new features, so a minor version (`npm run release -- 3.2.0`) once the set
  lands, or one minor per lot if they ship separately. Tours are not cached by `build-all`, so
  `OUTPUT_REVISION` is not involved.

## Open decisions for JF

1. **`type` steps in click-through mode:** one click types the authored text (recommended:
   deterministic, seek-safe), or let the visitor type freely (more engaging, but the page no longer
   matches the timeline, and a later step may depend on the exact text).
2. **Click-through default:** opt-in per scenario (recommended for now), or the default for new
   catalogs.
3. **CTA in the full shell:** `_top` (leave the tour, recommended) or `_blank`.
4. **The `v.js` one-liner in lot B** touches `saas/`. Fine inside lot B, or should it be its own
   lot on the SaaS side?

## Out of scope

Guided overlays on the live app (the earlier #6), lead-capture forms (Cloud's gate already does
this), a per-step opt-out of click-through, and branching tours.
