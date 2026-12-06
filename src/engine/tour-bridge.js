/**
 * In-page scheduler for the tour shell (plain browser JS, injected as text next to runtime.js).
 *
 * runtime.js ships two schedulers already: the timed one inside `play()` (a page that plays itself)
 * and the Node-side one in driver.ts (Playwright). Neither can be seeked, because both advance on a
 * clock. A tour needs a third: one step at a time, driven by messages from the parent frame, so the
 * shell can offer play/pause and per-step navigation.
 *
 * Seeking works by replaying rather than rewinding: __vistaro.restart() puts the authored DOM back,
 * every earlier step is re-run with {instant: true} (which every duration-bearing action honours),
 * and the requested step then plays at full speed. That is why the page always agrees with itself --
 * there is no separate "state at step N" to drift out of sync.
 *
 * Protocol, both ways, on window.postMessage with source 'vistaro-tour':
 *   in : {type:'play'|'pause'|'next'|'prev'|'restart'|'act'|'auto'} | {type:'goto', index:n}
 *   out: {type:'ready', total, steps} | {type:'state', index, playing, waiting, ...}
 *        | {type:'waiting', index, rect} | {type:'end'} | {type:'error', index, message}
 * `play` while already playing is a no-op (it would otherwise start the NEXT step on top of the one
 * still running); `pause` cancels the in-flight step, runtime timers and all, and a following `play`
 * replays that step from its beginning instead of skipping past it; an `error` REPLACES the state
 * message for its turn -- a state right after it overwrote the caption before anyone could read it.
 *
 * Click-through (boot payload meta.interactive): a click, focus, type or hover step stops once the
 * cursor has arrived and the spotlight is on (runStep's holdBeforeAct, the same two-phase step the
 * guide capture uses) and posts `waiting` with the target's box in the page's own px. The visitor
 * performs the step from the shell -- `act`, or `next` while waiting -- and only then does the tour
 * move on. Everything else (camera, fades, screens, untitled choreography) still runs by itself.
 * `auto` hands the rest of the scenario over: no more holds until a pause or a seek. A seek replays
 * earlier steps instantly WITHOUT holding, so the page still always agrees with itself.
 */
(function () {
  var steps = [], meta = {}, playing = false, index = -1;
  var seq = 0;            // bumped by every seek; an in-flight run whose token is stale gives up
  var inFlight = false;   // a runStep is animating right now (pause must stop it, resume must replay it)
  var seeking = false;    // a seek's instant replay is between steps (inFlight is false in the gaps)
  // Pause struck while a step was in flight (or a seek half-done). inFlight alone is not enough to
  // resume by replay: camera/fade/transitionScreen/animate steps complete through timers and
  // animations that __vistaro.stop() cannot cancel (a CSS transition keeps painting), so their
  // completion resolves after the pause and clears inFlight -- the step is still the one to replay.
  var pausedMidStep = false;
  var timer = null;
  var reduced = false;
  // Click-through state. `held` is the runtime's hold token for the step waiting on the visitor;
  // `handsFree` is set by `auto` and cleared by anything that re-takes control (pause, a seek).
  var interactive = false, handsFree = false, held = null;
  // A click-through step that holds: one the visitor can perform with a pointer, on a real target.
  var WAITS = { click: 1, focus: 1, type: 1, hover: 1 };

  // The shell (or an embed page) that frames this scenario is served from the same origin, so the
  // wildcard is not needed there. It stays as the fallback for file://, where Chromium reports an
  // origin of "file://" -- a string that LOOKS usable but can never match the receiving window's
  // opaque origin, so a message sent to it is dropped with no error anywhere.
  var UP = (location.protocol !== 'file:' && location.origin && location.origin !== 'null') ? location.origin : '*';

  function post(type, extra) {
    var msg = { source: 'vistaro-tour', type: type };
    if (extra) for (var k in extra) if (Object.prototype.hasOwnProperty.call(extra, k)) msg[k] = extra[k];
    try { parent.postMessage(msg, UP); } catch (e) { /* not framed */ }
  }

  function timeMs(s) {
    if (!s) return 0;
    if (typeof s.timeMs === 'number') return s.timeMs;
    var t = s.time;
    if (typeof t === 'number') return t * 1000;
    if (typeof t !== 'string') return 0;
    var m = /^([\d.]+)\s*(ms|s)?$/.exec(t.trim());
    if (!m) return 0;
    return m[2] === 'ms' ? parseFloat(m[1]) : parseFloat(m[1]) * 1000;
  }

  /**
   * Dwell after step i. The authored distance to the next step already contains that step's cursor
   * lead (runtime.js re-runs it), so the lead is subtracted rather than paid twice; the floor keeps
   * a tightly-authored timeline readable when a viewer is reading captions instead of watching.
   */
  function gapAfter(i) {
    if (i + 1 >= steps.length) return meta.tailMs != null ? meta.tailMs : 2500;
    var span = timeMs(steps[i + 1]) - timeMs(steps[i]);
    return Math.max(450, span - Math.min(950, span));
  }

  function clearTimer() { if (timer) { clearTimeout(timer); timer = null; } }

  function emit() {
    var s = steps[index] || {};
    post('state', {
      index: index, total: steps.length, playing: playing, waiting: !!held,
      id: s.id, action: s.action, title: s.title || '', subtitle: s.subtitle || '', note: s.note || '',
    });
  }

  function waits(i) {
    var s = steps[i];
    return interactive && !handsFree && !!s && !!WAITS[s.action] && typeof s.target === 'string' && !!s.target.trim();
  }

  /** Forget the step waiting on the visitor. A seek's restart() empties the runtime's holds too. */
  function dropHold() { held = null; }

  function settle() {
    // runStep resolves at the interaction; a fade/camera/typing is only over at its completion.
    return window.__vistaro.whenIdle();
  }

  function runOne(i, instant) {
    // inFlight spans the WHOLE step (runStep resolves at the interaction; typing/camera/fades keep
    // animating until settle()/whenIdle), because pause must stop an animating step and a resume
    // must replay it -- not merely one whose first keystroke has landed.
    inFlight = true;
    var done = window.__vistaro.runStep(steps[i], { instant: !!instant || reduced }).then(settle);
    done.then(function () { inFlight = false; }, function () { inFlight = false; });
    return done;
  }

  /** Play step i in place (no rewind), then queue the next one while still playing. */
  function advance(token, i) {
    if (token !== seq || i >= steps.length) return;
    seeking = false; // the replay that led here is over; only the step itself is (or soon is) in flight
    pausedMidStep = false; // this step starts clean from an authored state; a pause in it re-arms the flag
    index = i;
    dropHold();
    emit();
    if (waits(i)) { hold(token, i); return; }
    runOne(i, false).then(function () { finish(token, i, gapAfter(i)); }, function (e) { fail(token, i, e); });
  }

  /** Step i is over: dwell, then the next one -- or stop, when a pause or the end says so. */
  function finish(token, i, dwell) {
    if (token !== seq) return;
    if (!playing) { emit(); return; }
    clearTimer();
    timer = setTimeout(function () {
      if (token !== seq) return;
      if (i + 1 < steps.length) advance(token, i + 1);
      else { playing = false; emit(); post('end'); }
    }, dwell);
  }

  function fail(token, i, e) {
    // A step can reject (a selector that no longer matches). Leaving `playing` true freezes the
    // shell showing a tour that is not playing, so stop and say so. No state follows an error:
    // the shell's error handler is the whole message for this turn.
    if (token !== seq) return;
    inFlight = false;
    dropHold();
    playing = false;
    post('error', { index: i, message: String(e && e.message || e) });
  }

  /**
   * Click-through: travel and spotlight, then wait for the visitor. inFlight covers the travel only;
   * once the step is parked nothing is animating, so a pause there has nothing to cancel -- but the
   * step still has to be replayed on resume, which is what pausedMidStep is for.
   */
  function hold(token, i) {
    inFlight = true;
    window.__vistaro.runStep(steps[i], { instant: reduced, holdBeforeAct: true }).then(function (arrival) {
      inFlight = false;
      if (token !== seq) return;
      // handsFree may have been switched on during the travel: perform at once instead of parking.
      held = { token: arrival.token, index: i, seq: token };
      if (handsFree) { act(); return; }
      emit();
      post('waiting', { index: i, rect: arrival.rect || null });
    }, function (e) { fail(token, i, e); });
  }

  /** The visitor performed the held step: run its interaction, let it settle, then move on. */
  function act() {
    if (!held || held.seq !== seq) return;
    var h = held;
    held = null;
    inFlight = true;
    emit();
    window.__vistaro.act(h.token).then(settle).then(function () {
      inFlight = false;
      // A short beat after the visitor's own action rather than the authored gap: the authored gap
      // was paced for watching, and here the visitor has just told us they are ready.
      finish(h.seq, h.index, Math.min(gapAfter(h.index), 600));
    }, function (e) { fail(h.seq, h.index, e); });
  }

  /** Rewind and replay up to `n` instantly, then play `n` itself. */
  function seek(n) {
    n = Math.max(0, Math.min(steps.length - 1, n));
    // The destination is known now; advance() re-asserts it. Without this, a command arriving
    // during the instant replay (a play queued behind the goto that started it) read the index of
    // the step BEFORE the seek and re-seeked to the wrong place.
    index = n;
    seq++;
    seeking = true;
    // The parked step belongs to the old run: until advance() lands, nothing is waiting.
    dropHold();
    var token = seq;
    clearTimer();
    window.__vistaro.restart();
    var chain = Promise.resolve();
    for (var i = 0; i < n; i++) (function (k) {
      chain = chain.then(function () { if (token === seq) return runOne(k, true); });
    })(i);
    chain.then(function () { if (token === seq) advance(token, n); }, function (e) {
      // Without this handler a rejection anywhere in the instant replay swallows the whole seek:
      // advance() is never reached and nothing is posted, so the shell waits forever.
      if (token !== seq) return;
      seeking = false;
      playing = false;
      post('error', { index: n, message: String(e && e.message || e) });
    });
  }

  function handle(d) {
    if (!d || d.source !== 'vistaro-tour') return;
    // An empty timeline still answers every command: without this the bridge posted nothing at
    // all, and the shell's controls sat enabled but dead forever (no state, no end).
    if (!steps.length) {
      if (d.type === 'play' || d.type === 'pause' || d.type === 'next' || d.type === 'prev' || d.type === 'goto' || d.type === 'restart' || d.type === 'act' || d.type === 'auto') {
        playing = false;
        post('end');
      }
      return;
    }
    switch (d.type) {
      case 'play':
        // Already playing: a second play would orphan the running step and start the next one on
        // top of it (two interactions, the cursor fought over by two moves).
        if (playing) return;
        playing = true;
        // Mid-step, between the steps of a seek's instant replay, or paused mid-step (the step's
        // completion may have resolved after the pause -- see pausedMidStep): resume by replaying
        // the destination. Taking the advance(index + 1) branch inside that window would abandon
        // the seek half-done and skip past the step the viewer asked for.
        if (inFlight || seeking || pausedMidStep) { pausedMidStep = false; seek(index); break; }
        if (index < 0) seek(0);
        else if (index + 1 < steps.length) { seq++; advance(seq, index + 1); }
        else seek(0);
        break;
      case 'pause':
        playing = false; seq++; clearTimer();
        // Pausing takes control back from `auto`: the next play is click-through again.
        handsFree = false;
        // Whether or not the interrupted step's completion resolves later, the next play must
        // replay THIS step: arm the replay flag for in-flight steps and half-done seeks alike. A
        // step parked on the visitor counts too -- resuming re-travels to it and waits again.
        if (inFlight || seeking || held) pausedMidStep = true;
        dropHold();
        seeking = false;
        // clearTimer() only stops the bridge's own dwell timer. The runtime's timers (cursor
        // travel, typing, the interaction itself) must be cancelled too, or a paused tour keeps
        // typing and still clicks. The stalled runStep promise is abandoned on purpose: resume
        // goes through seek(), and restart() resets the completions it would ever resolve into.
        // (A camera/fade transition itself cannot be frozen by stop(); its completion resolves
        // harmlessly into a stale token, and pausedMidStep is what makes the resume replay.)
        if (inFlight) { try { window.__vistaro.stop(); } catch (e) { /* not booted */ } }
        emit();
        break;
      case 'next':
        // Waiting on the visitor, "next" IS the step: the keyboard and the transport perform it.
        if (held) { act(); break; }
        // A click-through tour runs until it parks on the visitor, so a seek leaves it running; a
        // watched one plays the step it lands on and stops there, as it always has.
        handsFree = false; playing = interactive; clearTimer(); seek(index + 1);
        break;
      case 'prev':
        handsFree = false; playing = interactive; clearTimer(); seek(index - 1);
        break;
      case 'goto':
        handsFree = false; if (interactive) playing = true;
        clearTimer(); seek(typeof d.index === 'number' ? d.index : 0);
        break;
      case 'restart':
        handsFree = false; playing = true; seek(0);
        break;
      case 'act':
        act();
        break;
      case 'auto':
        // "Play it for me": the rest of the scenario runs without holds until a pause or a seek.
        if (!interactive) break;
        handsFree = true;
        if (held) { playing = true; act(); }
        else if (!playing) handle({ source: 'vistaro-tour', type: 'play' });
        break;
    }
  }

  // Only the frame that embeds this page may drive it. Without this, any script on the top-level
  // customer page can reach the scenario window (frames[0].frames[0]) and step it directly, behind
  // the shell's back -- harmless to a mockup, but the inbound half should match the outbound one.
  window.addEventListener('message', function (e) {
    if (e.source !== parent) return;
    handle(e && e.data);
  });

  window.__tour = {
    version: 1,
    boot: function (payload) {
      // Boot is also the studio's hot-reload entry: a fresh timeline must not inherit the old
      // one's playback state (playing, an armed dwell timer, a half-finished step), or the next
      // play is a no-op and a stale timer fires into the new steps.
      seq++;
      playing = false;
      index = -1;
      inFlight = false;
      seeking = false;
      pausedMidStep = false;
      clearTimer();
      steps = (payload && payload.steps) || [];
      meta = (payload && payload.meta) || {};
      interactive = meta.interactive === true;
      handsFree = false;
      held = null;
      try { reduced = !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches); } catch (e) { reduced = false; }
      window.__vistaro.start(0);
      // The shell decides what to show and when to start; the page only announces it is ready.
      post('ready', {
        total: steps.length,
        steps: steps.map(function (s, i) {
          return { index: i, id: s.id, action: s.action, title: s.title || '', subtitle: s.subtitle || '',
                   note: s.note || '', hidden: s.guide === false || !s.title, timeMs: timeMs(s) };
        }),
      });
      // A scenario with no steps would otherwise leave the protocol silent: enabled buttons that
      // do nothing, and an autoplaying embed whose veil never lifts.
      if (!steps.length) post('end');
    },
    /** busy: a step is animating or a seek's instant replay is still running (a test waits it out). */
    state: function () { return { index: index, playing: playing, total: steps.length, busy: inFlight || seeking, waiting: !!held, handsFree: handsFree }; },
  };
})();
