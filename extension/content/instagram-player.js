// media downloader — Instagram video controls (page world, document_start).
//
// 1) Volume / speed guard. Instagram sets volume and playbackRate on every new post/reel (and new
//    <video> elements start at 100%). We wrap the HTMLMediaElement setters before Instagram's code runs:
//    every automatic change is replaced by the user's saved volume/speed *synchronously*, so there is
//    never a moment of full-volume audio when scrolling. Changes the user makes (our bar, Instagram's
//    own volume slider, native fullscreen controls) become the new saved value.
//    Mute stays Instagram's: we never force sound on (grid previews must stay silent).
// 2) A small control bar (play/pause, time, speed, volume, fullscreen) plus a seek bar along the video's
//    bottom edge, shown on hover over posts and reels.
//
// Disabled via <html data-mdl-player="0"> (set by the isolated content script from the settings; it also
// mirrors the setting to localStorage "mdl-player-off" so it is known at document_start).
(() => {
  if (window.__mdlPlayer) return;
  window.__mdlPlayer = true;

  const KEY = 'mdl-player';
  const OFF_KEY = 'mdl-player-off'; // mirror of the setting, written by instagram.js (available before it runs)
  const RATES = [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2];
  let offCached = null;
  const on = () => {
    const d = document.documentElement?.dataset.mdlPlayer;
    if (d === '0') return false;
    if (d === '1') return true;
    if (offCached === null) { try { offCached = localStorage.getItem(OFF_KEY) === '1'; } catch { offCached = false; } }
    return !offCached;
  };
  const clampVol = (x) => Math.min(1, Math.max(0, x != null && x !== '' && Number.isFinite(+x) ? +x : 0.5));
  const clampRate = (x) => (Number.isFinite(+x) && +x >= 0.25 && +x <= 4 ? +x : 1);

  /* ------------------------------ state ------------------------------ */
  const state = { volume: 0.5, rate: 1 };
  try {
    const s = JSON.parse(localStorage.getItem(KEY) || 'null');
    if (s) { state.volume = clampVol(s.volume); state.rate = clampRate(s.rate); }
  } catch {}
  const listeners = new Set();
  let saveT = 0;
  const flush = () => { clearTimeout(saveT); saveT = 0; try { localStorage.setItem(KEY, JSON.stringify(state)); } catch {} };
  function save() {
    clearTimeout(saveT);
    saveT = setTimeout(flush, 150);
    for (const fn of listeners) { try { fn(); } catch {} }
  }
  window.addEventListener('pagehide', () => { if (saveT) flush(); });
  // other Instagram tabs
  window.addEventListener('storage', (e) => {
    if (e.key !== KEY || !e.newValue) return;
    try {
      const s = JSON.parse(e.newValue);
      state.volume = clampVol(s.volume); state.rate = clampRate(s.rate);
      applyAll();
      for (const fn of listeners) { try { fn(); } catch {} }
    } catch {}
  });

  /* ------------------------- setter guard ------------------------- */
  const P = HTMLMediaElement.prototype;
  const D = {
    volume: Object.getOwnPropertyDescriptor(P, 'volume'),
    muted: Object.getOwnPropertyDescriptor(P, 'muted'),
    rate: Object.getOwnPropertyDescriptor(P, 'playbackRate'),
    defRate: Object.getOwnPropertyDescriptor(P, 'defaultPlaybackRate'),
    duration: Object.getOwnPropertyDescriptor(P, 'duration')
  };
  const origPlay = P.play;
  const getVol = (m) => D.volume.get.call(m);
  const setVol = (m, x) => { if (Math.abs(getVol(m) - x) > 0.001) D.volume.set.call(m, x); };
  const isLive = (m) => D.duration.get.call(m) === Infinity; // live streams keep their own speed
  const setRate = (m, x) => {
    if (isLive(m)) return;
    if (D.defRate.get.call(m) !== x) D.defRate.set.call(m, x);
    if (D.rate.get.call(m) !== x) D.rate.set.call(m, x);
  };
  // every media element we have seen, including detached/pooled ones (new Audio(), preloaded videos)
  const known = new WeakSet(), refs = [];
  const track = (m) => { if (!known.has(m)) { known.add(m); refs.push(new WeakRef(m)); } };
  const apply = (m) => { if (on()) { setVol(m, state.volume); setRate(m, state.rate); } };
  function applyAll() {
    for (const m of document.querySelectorAll('video, audio')) { track(m); apply(m); }
    for (let i = refs.length - 1; i >= 0; i--) {
      const m = refs[i].deref();
      if (m) apply(m); else refs.splice(i, 1);
    }
  }

  // "The user is dragging Instagram's own volume slider right now". Only then may a page-made volume
  // change through, and only for the video that slider belongs to; next-reel / scroll / unmute changes
  // are automatic and get replaced. (Instagram keeps its own stale volume, e.g. 1.0 — adopting it by
  // mistake is exactly the "jumpscare" on the next reel.) Instagram's speaker (mute) button sits inside
  // its [role=slider] but is not a volume change: on unmute Instagram writes its stale volume.
  // (the video is resolved at pointerdown: Instagram re-renders the icon, so the target may be detached later)
  let intentUntil = 0, pointerOnSlider = false, sliderVideo = null, sliderDownAt = 0, audioBtnVideo = null, audioBtnAt = 0;
  const foreignSlider = (t) => {
    const s = t?.closest?.('[role="slider"], input[type="range"]');
    return s && !s.closest('#mdl-player, #mdl-seek') ? s : null;
  };
  const insideButton = (t, s) => { const b = t?.closest?.('[role="button"], button'); return !!b && s.contains(b) && b !== s; };
  // the <video> a control belongs to: first ancestor that contains one (the one under the control if several)
  function videoNear(el) {
    for (let n = el; n && n !== document.documentElement; n = n.parentElement) {
      const vs = n.getElementsByTagName('video');
      if (!vs.length) continue;
      if (vs.length === 1) return vs[0];
      const r = el.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2;
      for (const v of vs) { const b = v.getBoundingClientRect(); if (x >= b.left && x <= b.right && y >= b.top && y <= b.bottom) return v; }
      return vs[0];
    }
    return null;
  }
  const now = () => performance.now();
  const userIntent = (m) => !!sliderVideo && sliderVideo === m && ((pointerOnSlider && now() - sliderDownAt < 5000) || now() < intentUntil);
  window.addEventListener('pointerdown', (e) => {
    const s = foreignSlider(e.target);
    if (s && insideButton(e.target, s)) { audioBtnVideo = videoNear(s); audioBtnAt = now(); return; }
    if (s) { pointerOnSlider = true; sliderVideo = videoNear(s); sliderDownAt = now(); }
  }, true);
  const release = () => { if (pointerOnSlider) { pointerOnSlider = false; intentUntil = now() + 400; } };
  window.addEventListener('pointerup', release, true);
  window.addEventListener('pointercancel', release, true);
  window.addEventListener('blur', release);
  window.addEventListener('pointermove', (e) => { if (pointerOnSlider && e.buttons === 0) release(); }, { capture: true, passive: true });
  window.addEventListener('keydown', (e) => {
    const s = foreignSlider(e.target);
    if (s && !insideButton(e.target, s)) { sliderVideo = videoNear(s); intentUntil = now() + 400; }
  }, true);

  Object.defineProperty(P, 'volume', {
    configurable: true, enumerable: D.volume.enumerable,
    get() { return D.volume.get.call(this); },
    set(x) {
      track(this);
      if (!on()) return D.volume.set.call(this, x);
      if (userIntent(this)) { state.volume = clampVol(x); D.volume.set.call(this, state.volume); applyAll(); save(); return; }
      // volume was 0 and the user unmuted with Instagram's speaker button: give it a moderate volume
      // (never Instagram's stale value, which may be 100%)
      if (state.volume === 0 && +x > 0 && now() - audioBtnAt < 600 && audioBtnVideo === this) {
        state.volume = Math.min(clampVol(x), 0.3); D.volume.set.call(this, state.volume); applyAll(); save(); return;
      }
      D.volume.set.call(this, state.volume);
    }
  });
  Object.defineProperty(P, 'playbackRate', {
    configurable: true, enumerable: D.rate.enumerable,
    get() { return D.rate.get.call(this); },
    set(x) { track(this); if (!on() || isLive(this)) return D.rate.set.call(this, x); setRate(this, state.rate); }
  });
  Object.defineProperty(P, 'defaultPlaybackRate', {
    configurable: true, enumerable: D.defRate.enumerable,
    get() { return D.defRate.get.call(this); },
    set(x) { if (!on() || isLive(this)) return D.defRate.set.call(this, x); D.defRate.set.call(this, state.rate); }
  });
  // Unmuting can only make sound at the saved volume.
  Object.defineProperty(P, 'muted', {
    configurable: true, enumerable: D.muted.enumerable,
    get() { return D.muted.get.call(this); },
    set(x) { track(this); if (!x) apply(this); D.muted.set.call(this, x); }
  });
  P.play = function () { track(this); apply(this); return origPlay.apply(this, arguments); };

  // Safety net for changes that bypass the setters (new elements, media load resets, native controls).
  const fsEl = () => document.fullscreenElement || document.webkitFullscreenElement;
  const onMedia = (e) => { if (e.target instanceof HTMLMediaElement) { track(e.target); apply(e.target); } };
  document.addEventListener('loadstart', onMedia, true);
  document.addEventListener('loadedmetadata', onMedia, true);
  document.addEventListener('play', onMedia, true);
  document.addEventListener('volumechange', (e) => {
    const m = e.target;
    if (!on() || !(m instanceof HTMLMediaElement)) return;
    const v = getVol(m);
    if (Math.abs(v - state.volume) <= 0.001) return;
    if (fsEl() === m) { state.volume = v; applyAll(); save(); } // native fullscreen controls = the user
    else setVol(m, state.volume);
  }, true);
  document.addEventListener('ratechange', (e) => {
    const m = e.target;
    if (!on() || !(m instanceof HTMLMediaElement) || isLive(m)) return;
    const r = D.rate.get.call(m);
    if (r === state.rate) return;
    if (fsEl() === m && r > 0) { state.rate = clampRate(r); applyAll(); save(); }
    else setRate(m, state.rate);
  }, true);
  // setting turned back on (or first known) → bring every element to the saved values
  const watchSetting = () => {
    try {
      new MutationObserver(() => { if (on()) applyAll(); })
        .observe(document.documentElement, { attributes: true, attributeFilter: ['data-mdl-player'] });
    } catch {}
  };
  if (document.documentElement) watchSetting();
  else document.addEventListener('readystatechange', watchSetting, { once: true });

  /* ------------------------------ UI ------------------------------ */
  const ICON = {
    play: '<svg viewBox="0 0 24 24"><path fill="currentColor" d="M8 5.5v13a1 1 0 0 0 1.5.86l10.4-6.5a1 1 0 0 0 0-1.72L9.5 4.64A1 1 0 0 0 8 5.5Z"/></svg>',
    pause: '<svg viewBox="0 0 24 24"><rect fill="currentColor" x="6.5" y="5" width="4" height="14" rx="1.2"/><rect fill="currentColor" x="13.5" y="5" width="4" height="14" rx="1.2"/></svg>',
    vol: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path fill="currentColor" stroke="none" d="M4 9.5h3.2L12 5.6v12.8l-4.8-3.9H4z"/><path d="M15.5 9a4.2 4.2 0 0 1 0 6"/><path d="M18.3 6.4a8 8 0 0 1 0 11.2"/></svg>',
    low: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path fill="currentColor" stroke="none" d="M4 9.5h3.2L12 5.6v12.8l-4.8-3.9H4z"/><path d="M15.5 9a4.2 4.2 0 0 1 0 6"/></svg>',
    mute: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path fill="currentColor" stroke="none" d="M4 9.5h3.2L12 5.6v12.8l-4.8-3.9H4z"/><path d="M16 9.5l5 5M21 9.5l-5 5"/></svg>',
    fs: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M4 9V5.5A1.5 1.5 0 0 1 5.5 4H9M15 4h3.5A1.5 1.5 0 0 1 20 5.5V9M20 15v3.5a1.5 1.5 0 0 1-1.5 1.5H15M9 20H5.5A1.5 1.5 0 0 1 4 18.5V15"/></svg>'
  };
  const CSS = `
  #mdl-player{position:fixed;z-index:2147483646;display:flex;align-items:center;gap:2px;height:36px;padding:0 6px;
    border-radius:999px;background:rgba(12,12,12,.58);backdrop-filter:blur(14px) saturate(1.4);-webkit-backdrop-filter:blur(14px) saturate(1.4);
    color:#fff;font:600 12px/1 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;box-shadow:0 4px 18px rgba(0,0,0,.28);
    opacity:0;transform:translateY(4px);transition:opacity .16s ease,transform .16s ease;pointer-events:none;user-select:none;-webkit-user-select:none}
  #mdl-player.mdl-show{opacity:1;transform:none;pointer-events:auto}
  #mdl-player button{all:unset;box-sizing:border-box;display:inline-flex;align-items:center;justify-content:center;
    min-width:28px;height:28px;border-radius:999px;cursor:pointer;color:#fff;transition:background-color .12s}
  #mdl-player button:hover{background:rgba(255,255,255,.16)}
  #mdl-player button:focus-visible{outline:2px solid #fff;outline-offset:1px}
  #mdl-player svg{width:18px;height:18px;display:block;pointer-events:none}
  #mdl-player .mdl-rate{padding:0 8px;font-variant-numeric:tabular-nums;letter-spacing:.2px}
  #mdl-player .mdl-time{padding:0 6px 0 2px;font-variant-numeric:tabular-nums;white-space:nowrap;opacity:.92}
  #mdl-player .mdl-time:empty{display:none}
  #mdl-player .mdl-volwrap{display:flex;align-items:center}
  #mdl-player input[type=range]{-webkit-appearance:none;appearance:none;width:0;margin:0;height:28px;background:transparent;cursor:pointer;
    transition:width .18s ease,margin .18s ease;opacity:0}
  #mdl-player .mdl-volwrap:hover input[type=range],#mdl-player .mdl-volwrap:focus-within input[type=range],#mdl-player.mdl-dragging input[type=range]{width:76px;margin:0 6px 0 2px;opacity:1}
  #mdl-player input[type=range]::-webkit-slider-runnable-track{height:4px;border-radius:4px;background:linear-gradient(90deg,#fff var(--p,50%),rgba(255,255,255,.3) var(--p,50%))}
  #mdl-player input[type=range]::-webkit-slider-thumb{-webkit-appearance:none;width:12px;height:12px;margin-top:-4px;border-radius:50%;background:#fff;border:0}
  #mdl-player input[type=range]::-moz-range-track{height:4px;border-radius:4px;background:rgba(255,255,255,.3)}
  #mdl-player input[type=range]::-moz-range-progress{height:4px;border-radius:4px;background:#fff}
  #mdl-player input[type=range]::-moz-range-thumb{width:12px;height:12px;border-radius:50%;background:#fff;border:0}
  #mdl-player .mdl-sep{width:1px;height:16px;background:rgba(255,255,255,.22);margin:0 3px}
  #mdl-rates{position:fixed;z-index:2147483647;display:none;flex-direction:column;padding:4px;border-radius:12px;min-width:76px;
    background:rgba(18,18,18,.9);backdrop-filter:blur(14px);-webkit-backdrop-filter:blur(14px);box-shadow:0 8px 24px rgba(0,0,0,.35);
    font:600 12px/1 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
  #mdl-rates.mdl-open{display:flex}
  #mdl-rates button{all:unset;cursor:pointer;color:#fff;padding:8px 12px;border-radius:8px;text-align:left;font-variant-numeric:tabular-nums}
  #mdl-rates button:hover{background:rgba(255,255,255,.14)}
  #mdl-rates button[aria-checked="true"]{color:#7dd3fc}
  /* fullscreen: whole frame in its original rectangle (Instagram crops with object-fit:cover) */
  video:fullscreen{object-fit:contain!important;object-position:center!important;transform:none!important;
    width:100%!important;height:100%!important;max-width:none!important;max-height:none!important;background:#000!important}
  #mdl-scrim{position:fixed;z-index:2147483645;pointer-events:none;opacity:0;transition:opacity .16s ease;
    background:linear-gradient(to top,rgba(0,0,0,.82),rgba(0,0,0,.6) 45%,rgba(0,0,0,.25) 75%,transparent)}
  #mdl-scrim.mdl-show{opacity:1}
  #mdl-scrim.mdl-cut,#mdl-player.mdl-cut,#mdl-seek.mdl-cut,#mdl-rates.mdl-cut{transition:none!important}
  #mdl-seek{position:fixed;z-index:2147483646;height:12px;cursor:pointer;opacity:0;transition:opacity .16s ease;pointer-events:none;
    touch-action:none;user-select:none;-webkit-user-select:none;outline:none}
  #mdl-seek.mdl-show{opacity:1;pointer-events:auto}
  #mdl-seek .mdl-track{position:absolute;left:0;right:0;top:50%;height:3px;margin-top:-1.5px;border-radius:3px;background:rgba(255,255,255,.3);
    box-shadow:0 0 6px rgba(0,0,0,.35);transition:height .12s ease,margin-top .12s ease}
  #mdl-seek .mdl-played{position:absolute;left:0;top:0;bottom:0;width:0;border-radius:3px;background:#fff}
  #mdl-seek .mdl-thumb{position:absolute;top:50%;left:0;width:12px;height:12px;margin:-6px 0 0 -6px;border-radius:50%;background:#fff;
    box-shadow:0 1px 4px rgba(0,0,0,.4);transform:scale(0);transition:transform .12s ease}
  #mdl-seek:hover .mdl-track,#mdl-seek.mdl-drag .mdl-track,#mdl-seek:focus-visible .mdl-track{height:6px;margin-top:-3px}
  #mdl-seek:hover .mdl-thumb,#mdl-seek.mdl-drag .mdl-thumb,#mdl-seek:focus-visible .mdl-thumb{transform:scale(1)}
  #mdl-seek .mdl-tip{position:absolute;bottom:16px;left:0;transform:translateX(-50%);padding:4px 7px;border-radius:6px;background:rgba(12,12,12,.78);
    color:#fff;font:600 11px/1 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;font-variant-numeric:tabular-nums;white-space:nowrap;
    opacity:0;transition:opacity .12s;pointer-events:none}
  #mdl-seek:hover .mdl-tip,#mdl-seek.mdl-drag .mdl-tip{opacity:1}
  `;
  const fmt = (t) => {
    t = Math.max(0, Math.floor(t || 0));
    const h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), s = String(t % 60).padStart(2, '0');
    return h ? `${h}:${String(m).padStart(2, '0')}:${s}` : `${m}:${s}`;
  };

  function initUi() {
    if (document.getElementById('mdl-player')) return;
    const style = document.createElement('style');
    style.id = 'mdl-player-style';
    style.textContent = CSS;
    (document.head || document.documentElement).appendChild(style);

    const bar = document.createElement('div');
    bar.id = 'mdl-player';
    bar.setAttribute('role', 'toolbar');
    bar.setAttribute('aria-label', 'Controles do vídeo (media downloader)');
    bar.innerHTML = `
      <button class="mdl-pp" aria-label="Pausar"></button>
      <span class="mdl-time"></span>
      <button class="mdl-rate" aria-label="Velocidade" aria-haspopup="menu"></button>
      <span class="mdl-volwrap"><button class="mdl-mute" aria-label="Som"></button><input type="range" min="0" max="100" step="1" aria-label="Volume"></span>
      <span class="mdl-sep"></span>
      <button class="mdl-fs" aria-label="Tela cheia">${ICON.fs}</button>`;
    const menu = document.createElement('div');
    menu.id = 'mdl-rates';
    menu.setAttribute('role', 'menu');
    menu.innerHTML = RATES.map((r) => `<button role="menuitemradio" data-rate="${r}">${r === 1 ? 'Normal' : r + 'x'}</button>`).join('');
    const seek = document.createElement('div');
    seek.id = 'mdl-seek';
    seek.tabIndex = 0;
    seek.setAttribute('role', 'slider');
    seek.setAttribute('aria-label', 'Posição do vídeo');
    seek.innerHTML = '<div class="mdl-track"><div class="mdl-played"></div></div><div class="mdl-thumb"></div><div class="mdl-tip"></div>';
    const scrim = document.createElement('div');
    scrim.id = 'mdl-scrim';
    document.documentElement.append(scrim, bar, menu, seek);

    const $ = (s) => bar.querySelector(s);
    const pp = $('.mdl-pp'), timeEl = $('.mdl-time'), rateBtn = $('.mdl-rate'), muteBtn = $('.mdl-mute'), range = $('input'), fsBtn = $('.mdl-fs');
    const played = seek.querySelector('.mdl-played'), thumb = seek.querySelector('.mdl-thumb'), tip = seek.querySelector('.mdl-tip');
    let scrolling = false, scrollT = 0, placedTop = null;
    let video = null, hideT = 0, raf = 0, lastX = -1, lastY = -1, overUi = false, dragging = false, seeking = false, progRaf = 0;
    let want = null, pressX = 0, moved = false; // seek bar drag: position not applied yet
    const shown = () => bar.classList.contains('mdl-show');

    // keep the site from reacting to clicks/keys on our controls
    for (const el of [bar, menu, seek]) {
      for (const ev of ['pointerdown', 'pointerup', 'mousedown', 'mouseup', 'click', 'dblclick', 'touchstart', 'touchend', 'contextmenu']) {
        el.addEventListener(ev, (e) => e.stopPropagation());
      }
      for (const ev of ['keydown', 'keyup']) el.addEventListener(ev, (e) => { if (e.key !== 'Tab') e.stopPropagation(); });
      el.addEventListener('pointerenter', () => { overUi = true; show(); });
      el.addEventListener('pointerleave', () => { overUi = false; scheduleHide(1200); });
    }
    seek.addEventListener('wheel', (e) => e.stopPropagation(), { passive: true });

    const dur = () => { const d = video ? video.duration : NaN; return Number.isFinite(d) && d > 0 ? d : 0; };
    function renderProgress() {
      if (!video) return;
      const d = dur();
      if (!d) { timeEl.textContent = ''; seek.style.display = 'none'; return; }
      seek.style.display = '';
      const t = want ?? video.currentTime; // while dragging, follow the pointer
      timeEl.textContent = `${fmt(t)} / ${fmt(d)}`;
      const p = Math.min(100, Math.max(0, (t / d) * 100));
      played.style.width = `${p}%`;
      thumb.style.left = `${p}%`;
      seek.setAttribute('aria-valuenow', String(Math.round(t)));
      seek.setAttribute('aria-valuemax', String(Math.round(d)));
      seek.setAttribute('aria-valuetext', `${fmt(t)} de ${fmt(d)}`);
    }
    function progLoop() {
      progRaf = 0;
      if (!shown()) return;
      renderProgress();
      progRaf = requestAnimationFrame(progLoop);
    }
    const startProg = () => { if (!progRaf) progRaf = requestAnimationFrame(progLoop); };

    function render() {
      if (!video) return;
      pp.innerHTML = video.paused ? ICON.play : ICON.pause;
      pp.setAttribute('aria-label', video.paused ? 'Reproduzir' : 'Pausar');
      rateBtn.textContent = state.rate === 1 ? '1x' : `${state.rate}x`;
      const pct = Math.round(state.volume * 100);
      if (!dragging) range.value = String(pct);
      range.style.setProperty('--p', `${pct}%`);
      const muted = D.muted.get.call(video) || state.volume === 0;
      muteBtn.innerHTML = muted ? ICON.mute : state.volume < 0.5 ? ICON.low : ICON.vol;
      muteBtn.setAttribute('aria-label', muted ? 'Ativar som' : 'Silenciar');
      for (const b of menu.querySelectorAll('button')) b.setAttribute('aria-checked', String(+b.dataset.rate === state.rate));
      renderProgress();
    }
    listeners.add(render);

    function place() {
      if (!video?.isConnected) return hide(true);
      const r = video.getBoundingClientRect();
      placedTop = r.top;
      if (r.bottom < 40 || r.top > innerHeight - 40 || r.width < 160) return hide(true);
      // everything at the bottom: [seek bar] over [controls], with a margin under the controls
      const bottom = Math.min(r.bottom, innerHeight);
      const barTop = bottom - 12 - 36;
      bar.style.top = `${Math.round(barTop)}px`;
      bar.style.left = `${Math.round(r.left + 10)}px`;
      bar.style.maxWidth = `${Math.round(r.width - 20)}px`;
      seek.style.top = `${Math.round(barTop - 4 - 12)}px`;
      seek.style.left = `${Math.round(r.left + 12)}px`;
      seek.style.width = `${Math.round(r.width - 24)}px`;
      const scrimH = Math.min(r.height, 130);
      scrim.style.top = `${Math.round(bottom - scrimH)}px`;
      scrim.style.left = `${Math.round(r.left)}px`;
      scrim.style.width = `${Math.round(r.width)}px`;
      scrim.style.height = `${Math.round(scrimH)}px`;
      if (menu.classList.contains('mdl-open')) placeMenu();
    }
    function placeMenu() {
      const b = rateBtn.getBoundingClientRect();
      menu.style.left = `${Math.round(b.left)}px`;
      menu.style.top = `${Math.round(b.top - menu.offsetHeight - 6)}px`; // opens upward
    }
    function show() {
      clearTimeout(hideT);
      if (!video) return;
      place();
      if (!video?.isConnected) return;
      bar.classList.add('mdl-show');
      seek.classList.add('mdl-show');
      scrim.classList.add('mdl-show');
      startProg();
    }
    function hide(now) {
      clearTimeout(hideT);
      if (!now && (overUi || dragging || seeking || menu.classList.contains('mdl-open'))) return;
      if (now && seeking) return;
      bar.classList.remove('mdl-show');
      seek.classList.remove('mdl-show');
      scrim.classList.remove('mdl-show');
      menu.classList.remove('mdl-open');
    }
    function scheduleHide(ms) { clearTimeout(hideT); hideT = setTimeout(() => hide(false), ms); }

    const evs = ['play', 'pause', 'volumechange', 'ratechange', 'emptied', 'durationchange', 'loadedmetadata', 'timeupdate', 'seeked'];
    function bind(v) {
      if (video === v) return;
      if (video) for (const ev of evs) video.removeEventListener(ev, render);
      video = v;
      want = null;
      menu.classList.remove('mdl-open');
      if (video) { for (const ev of evs) video.addEventListener(ev, render); render(); }
    }

    // which video is under the pointer (cheap: a handful of <video> per page, once per frame)
    function videoAt(x, y) {
      if (location.pathname.startsWith('/stories/')) return null; // stories have their own controls
      let best = null, area = 0;
      for (const v of document.getElementsByTagName('video')) {
        const r = v.getBoundingClientRect();
        if (x < r.left || x > r.right || y < r.top || y > r.bottom || r.width < 160 || r.height < 120) continue;
        if (r.width * r.height > area) { area = r.width * r.height; best = v; }
      }
      // covered by one of Instagram's dialogs (login wall, share / options menus): no controls
      const hit = best && document.elementFromPoint(x, y);
      const dlg = hit && (hit.closest('[role="dialog"]') || hit.querySelector('[role="dialog"]')); // dialog or its backdrop
      if (dlg && !dlg.contains(best)) return null;
      return best;
    }
    function tick() {
      raf = 0;
      if (!on() || fsEl()) { hide(true); return; }
      if (overUi || seeking) { place(); return; }
      if (scrolling) return; // reappears once the page settles (see the scroll handler)
      const v = videoAt(lastX, lastY);
      if (!v) { scheduleHide(250); return; }
      bind(v);
      show();
      if (!video.paused) scheduleHide(2200);
    }
    window.addEventListener('pointermove', (e) => {
      if (e.pointerType === 'touch') return;
      lastX = e.clientX; lastY = e.clientY;
      if (!raf) raf = requestAnimationFrame(tick);
    }, { capture: true, passive: true });
    document.addEventListener('pointerleave', () => { if (!overUi) scheduleHide(300); });
    // the page scrolled under a still pointer (wheel / keys / next button): follow the video now under it
    // Hide at once (no fade) so nothing lags behind the moving video, and come back only after it
    // settles, for the video then under the pointer. Ignores scrolls of our own UI / other scrollers
    // that don't move the video (e.g. the comments list).
    const vidTop = () => (video?.isConnected ? video.getBoundingClientRect().top : null);
    function cut() {
      for (const el of [scrim, bar, seek, menu]) el.classList.add('mdl-cut');
      hide(true);
      void bar.offsetWidth; // apply the instant state before re-enabling transitions
      for (const el of [scrim, bar, seek, menu]) el.classList.remove('mdl-cut');
    }
    window.addEventListener('scroll', (e) => {
      if (seeking || (e.target instanceof Node && (bar.contains(e.target) || menu.contains(e.target)))) return;
      if (shown()) {
        const t = vidTop();
        if (t == null || placedTop == null || Math.abs(t - placedTop) > 0.5) { scrolling = true; cut(); }
        else if (!raf) raf = requestAnimationFrame(tick);
      } else scrolling = true;
      clearTimeout(scrollT);
      scrollT = setTimeout(() => {
        scrolling = false;
        if (lastX >= 0 && !raf) raf = requestAnimationFrame(tick);
      }, 160);
    }, { capture: true, passive: true });
    window.addEventListener('resize', () => shown() && place(), { passive: true });
    window.addEventListener('blur', () => hide(true));

    /* ---- actions ---- */
    pp.addEventListener('click', () => {
      if (!video) return;
      if (video.paused) { const p = video.play(); p?.catch?.(() => {}); } else video.pause();
      show();
    });

    rateBtn.addEventListener('click', () => {
      const open = !menu.classList.contains('mdl-open');
      menu.classList.toggle('mdl-open', open);
      if (open) placeMenu();
    });
    menu.addEventListener('click', (e) => {
      const b = e.target.closest('button[data-rate]');
      if (!b) return;
      state.rate = clampRate(+b.dataset.rate);
      applyAll();
      save();
      menu.classList.remove('mdl-open');
      if (video && !video.paused) scheduleHide(2200);
    });
    document.addEventListener('pointerdown', (e) => {
      if (menu.classList.contains('mdl-open') && !menu.contains(e.target) && e.target !== rateBtn) menu.classList.remove('mdl-open');
    }, true);

    // Mute goes through Instagram's own speaker button when we can find it, so its state stays in sync.
    // Strict labels only: "Áudio original" / "Original audio" links must never be clicked.
    const AUDIO_LABEL = /^(o áudio está|audio is (muted|playing)|toggle audio|ativar (o )?som|desativar (o )?som|silenciar|reativar som|mute|unmute)/i;
    function siteAudioButton(v) {
      const r = v.getBoundingClientRect();
      let best = null, area = Infinity;
      for (const b of document.querySelectorAll('button, [role="button"]')) {
        if (b.closest('#mdl-player, a, [role="link"]')) continue;
        const label = b.getAttribute('aria-label') || b.querySelector(':scope > svg[aria-label]')?.getAttribute('aria-label') || '';
        if (!AUDIO_LABEL.test(label.trim())) continue;
        const br = b.getBoundingClientRect();
        if (!br.width || br.left < r.left - 2 || br.right > r.right + 2 || br.top < r.top - 2 || br.bottom > r.bottom + 2) continue;
        const a = br.width * br.height;
        if (a < area) { area = a; best = b; }
      }
      return best;
    }
    let mutePending = false;
    function setMuted(v, muted) {
      if (D.muted.get.call(v) === muted || mutePending) return;
      const btn = siteAudioButton(v);
      if (btn) {
        mutePending = true;
        btn.click();
        // if the site didn't toggle (or toggled something else), do it ourselves
        setTimeout(() => { mutePending = false; if (D.muted.get.call(v) !== muted) { if (!muted) apply(v); D.muted.set.call(v, muted); } render(); }, 120);
      } else { if (!muted) apply(v); D.muted.set.call(v, muted); }
    }
    muteBtn.addEventListener('click', () => {
      if (!video) return;
      if (D.muted.get.call(video) || state.volume === 0) {
        if (state.volume === 0) { state.volume = 0.3; save(); }
        setMuted(video, false);
      } else setMuted(video, true);
      applyAll();
      render();
    });

    range.addEventListener('pointerdown', () => { dragging = true; bar.classList.add('mdl-dragging'); });
    const endDrag = () => { if (!dragging) return; dragging = false; bar.classList.remove('mdl-dragging'); if (!overUi) scheduleHide(1500); };
    window.addEventListener('pointerup', endDrag, true);
    window.addEventListener('pointercancel', endDrag, true);
    range.addEventListener('input', () => {
      state.volume = clampVol(+range.value / 100);
      applyAll();
      save();
      if (video && state.volume > 0 && D.muted.get.call(video)) setMuted(video, false);
    });
    range.addEventListener('wheel', (e) => {
      e.preventDefault();
      e.stopPropagation(); // don't let Instagram scroll to the next reel
      state.volume = clampVol(Math.round((state.volume + (e.deltaY < 0 ? 0.05 : -0.05)) * 100) / 100);
      applyAll();
      save();
    }, { passive: false });

    /* ---- seek bar ---- */
    const timeAtX = (x) => { const r = seek.getBoundingClientRect(); return Math.min(1, Math.max(0, (x - r.left) / r.width)) * dur(); };
    const showTip = (x, t) => {
      const r = seek.getBoundingClientRect();
      tip.textContent = fmt(t);
      tip.style.left = `${Math.min(r.width - 18, Math.max(18, x - r.left))}px`;
    };
    // Every currentTime change makes Instagram's player drop what it is loading and start over, so a
    // click is exactly one seek. A drag previews only what is already loaded, one seek at a time;
    // anything else waits for the release.
    const seekTo = (t) => {
      want = null;
      if (video && dur()) { jump(video, Math.min(Math.max(0, t), dur() - 0.05)); renderProgress(); }
    };
    // Forward to a part that isn't loaded, Instagram's player first finishes the chunk it was
    // downloading (up to several MB) and only then asks for the clicked part. Its own currentTime
    // override does cancel that chunk, but only when something after the target is loaded. So: seek, let
    // its "seeking" handler move the target, then repeat the assignment while reporting such a range.
    let jumpId = 0;
    function jump(v, t) {
      const id = ++jumpId;
      const ahead = () => {
        const b = v.buffered, n = b.length;
        return n > 0 && !loaded(t) && b.end(n - 1) < t && t + 1 < v.duration;
      };
      if (Object.getOwnPropertyDescriptor(v, 'currentTime')?.set && ahead()) {
        v.addEventListener('seeking', () => setTimeout(() => {
          if (id !== jumpId || v !== video || !v.seeking || !ahead() || Object.getOwnPropertyDescriptor(v, 'buffered')) return;
          const b = v.buffered, n = b.length, end = v.duration;
          const fake = { length: n + 1, start: (i) => (i === n ? t + 0.5 : b.start(i)), end: (i) => (i === n ? end : b.end(i)) };
          try {
            Object.defineProperty(v, 'buffered', { configurable: true, get: () => fake });
            v.currentTime = t;
          } catch {} finally { delete v.buffered; }
        }, 0), { once: true });
      }
      v.currentTime = t;
    }
    const loaded = (t) => {
      const b = video.buffered;
      for (let i = 0; i < b.length; i++) if (t >= b.start(i) && t <= b.end(i)) return true;
      return false;
    };
    function dragTo(t) {
      want = t;
      renderProgress();
      if (!video.seeking && video.buffered.length === 1 && loaded(t)) seekTo(t);
    }
    seek.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || !video || !dur()) return;
      e.preventDefault();
      seeking = true;
      pressX = e.clientX;
      moved = false;
      seek.classList.add('mdl-drag');
      try { seek.setPointerCapture(e.pointerId); } catch {}
      const t = timeAtX(e.clientX);
      showTip(e.clientX, t);
      if (loaded(t)) seekTo(t); else { want = t; renderProgress(); }
      show();
    });
    seek.addEventListener('pointermove', (e) => {
      if (!video || !dur()) return;
      const t = timeAtX(e.clientX);
      showTip(e.clientX, t);
      if (!seeking) return;
      if (!moved && Math.abs(e.clientX - pressX) < 8) return; // hand jitter during a click
      moved = true;
      dragTo(t);
    });
    const endSeek = (e) => {
      if (!seeking) return;
      seeking = false;
      seek.classList.remove('mdl-drag');
      if (want != null) seekTo(want);
      try { seek.releasePointerCapture(e.pointerId); } catch {}
      if (!overUi) scheduleHide(1500);
    };
    seek.addEventListener('pointerup', endSeek);
    seek.addEventListener('pointercancel', endSeek);
    seek.addEventListener('lostpointercapture', endSeek);
    seek.addEventListener('keydown', (e) => {
      if (!video || !dur()) return;
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        e.preventDefault();
        seekTo(video.currentTime + (e.key === 'ArrowLeft' ? -5 : 5));
        show();
      }
    });

    // Fullscreen: the <video> itself, with the browser's native controls while fullscreen.
    const nativeCtl = new WeakSet();
    fsBtn.addEventListener('click', async () => {
      const v = video;
      if (!v) return;
      try {
        if (!v.controls) { nativeCtl.add(v); v.controls = true; }
        await (v.requestFullscreen ? v.requestFullscreen({ navigationUI: 'hide' }) : v.webkitRequestFullscreen());
      } catch {
        if (nativeCtl.has(v)) { v.controls = false; nativeCtl.delete(v); }
      }
    });
    document.addEventListener('fullscreenchange', () => {
      if (fsEl()) { hide(true); return; }
      for (const v of document.getElementsByTagName('video')) {
        if (nativeCtl.has(v)) { v.controls = false; nativeCtl.delete(v); }
      }
    });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', initUi, { once: true });
  else initUi();
})();
