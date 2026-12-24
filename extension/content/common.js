// media downloader — shared content-script helpers (window.MD)
(() => {
  if (window.MD) return;
  const api = globalThis.browser ?? globalThis.chrome;

  const ICON_ARROW = '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 4v13"/><path d="M6 12l6 6 6-6"/><path d="M5 21h14" opacity=".0"/></svg>';
  const ICON_CHECK = '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>';
  const ICON_X = '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18"/></svg>';
  const ring = (pct) => {
    const c = 2 * Math.PI * 9;
    const dash = pct == null ? c * 0.28 : (c * Math.max(0.04, pct / 100));
    return `<svg viewBox="0 0 24 24" width="20" height="20" class="${pct == null ? 'mdl-spin' : ''}">
      <circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" stroke-opacity=".2" stroke-width="2.4"/>
      <circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"
        stroke-dasharray="${dash} ${c}" transform="rotate(-90 12 12)"/></svg>`;
  };

  const CSS = `
  .mdl-btn{all:unset;box-sizing:border-box;display:inline-flex;align-items:center;justify-content:center;
    width:34px;height:34px;border-radius:999px;cursor:pointer;color:inherit;flex:0 0 auto;
    transition:background-color .15s ease, transform .15s ease, color .15s ease;position:relative;z-index:2}
  .mdl-btn:hover{background:rgba(127,127,127,.18)}
  .mdl-btn:active{transform:scale(.92)}
  .mdl-btn:focus-visible{outline:2px solid currentColor;outline-offset:2px}
  .mdl-btn svg{display:block;pointer-events:none}
  /* Instagram: same 40px cell / 24px icon as like-comment-share */
  .mdl-btn.mdl-ig{width:40px;height:40px;padding:8px;color:inherit}
  .mdl-btn.mdl-ig:hover{background:transparent;opacity:.6}
  .mdl-btn.mdl-ig svg{width:24px;height:24px}
  .mdl-btn.mdl-ig.mdl-rail{position:relative;align-self:center;margin-left:auto;margin-right:auto}
  /* X: 36px pill / 18.75px icon (40/20 on the post page), theme vars from x.com */
  .mdl-wrap{display:flex;flex:0 0 auto;align-items:center}
  .mdl-btn.mdl-x{width:36px;height:36px;color:var(--x-fg-secondary,#71767b)}
  .mdl-btn.mdl-x svg{width:18.75px;height:18.75px}
  .mdl-btn.mdl-x.mdl-big{width:40px;height:40px}
  .mdl-btn.mdl-x.mdl-big svg{width:20px;height:20px}
  .mdl-btn.mdl-x:hover{color:var(--x-fg-brand,#1d9bf0);background:color-mix(in srgb,var(--x-fg-brand,#1d9bf0) 10%,transparent)}
  /* YouTube tonal pill (Like / Share style) */
  .mdl-btn.mdl-yt{width:auto;height:40px;border-radius:20px;padding:0 16px 0 12px;gap:6px;margin-right:8px;align-self:flex-start;
    font:500 14px/40px "Roboto","Arial",sans-serif;white-space:nowrap;
    color:var(--yt-spec-text-primary,#f1f1f1);background:var(--yt-spec-badge-chip-background,rgba(255,255,255,.1))}
  .mdl-btn.mdl-yt:hover{background:var(--yt-spec-button-chip-background-hover,rgba(255,255,255,.2))}
  html:not([dark]) .mdl-btn.mdl-yt{color:var(--yt-spec-text-primary,#0f0f0f);background:var(--yt-spec-badge-chip-background,rgba(0,0,0,.05))}
  html:not([dark]) .mdl-btn.mdl-yt:hover{background:var(--yt-spec-button-chip-background-hover,rgba(0,0,0,.1))}
  .mdl-btn.mdl-yt svg{width:24px;height:24px}
  .mdl-btn.mdl-yt:active{transform:none}
  .mdl-yt.mdl-compact span{display:none}
  .mdl-yt.mdl-compact{padding:0;width:40px}
  /* YouTube Shorts: 48px round + label below */
  .mdl-short{display:flex;flex-direction:column;align-items:center;gap:4px;font:400 12px/18px "Roboto","Arial",sans-serif;color:var(--yt-spec-text-primary,#f1f1f1)}
  .mdl-btn.mdl-yts{width:48px;height:48px;background:var(--yt-spec-badge-chip-background,rgba(255,255,255,.1));color:var(--yt-spec-text-primary,#f1f1f1)}
  .mdl-btn.mdl-yts svg{width:24px;height:24px}
  /* TikTok: fills the cloned native Save circle (48px feed / 20px floating bar) */
  .mdl-btn.mdl-tt{width:100%;height:100%;border-radius:inherit;background:transparent}
  .mdl-btn.mdl-tt:hover{background:transparent}
  .mdl-btn.mdl-tt:active{transform:scale(.9)}
  .mdl-btn.mdl-tt svg{width:var(--mdl-tti,21px);height:var(--mdl-tti,21px);stroke-width:2.8}
  .mdl-wrap.mdl-ttw{display:block}
  .mdl-ttc{cursor:pointer}
  /* Reddit action row pill (inside shreddit-post shadow root) */
  .mdl-btn.mdl-rd{width:auto;height:var(--size-button-sm-h,32px);padding:0 12px 0 10px;gap:6px;
    font:var(--font-button-sm,600 12px/16px system-ui,sans-serif);white-space:nowrap;
    color:var(--color-secondary-plain,inherit);background:var(--color-secondary-background,rgba(127,127,127,.12))}
  .mdl-btn.mdl-rd:hover{background:var(--color-secondary-background-hover,rgba(127,127,127,.22))}
  .mdl-btn.mdl-rd svg{width:16px;height:16px}
  /* old.reddit text link */
  .mdl-btn.mdl-old{width:auto;height:auto;border-radius:0;padding:0 4px;font:bold 10px verdana,arial,sans-serif;color:#888}
  .mdl-btn.mdl-old:hover{background:none;text-decoration:underline}
  .mdl-btn.mdl-old svg{width:11px;height:11px}
  .mdl-btn.mdl-done{color:#22c55e!important}
  .mdl-btn.mdl-err{color:#ef4444!important}
  .mdl-btn.mdl-overlay{background:rgba(10,10,10,.62);color:#fff;backdrop-filter:blur(8px);-webkit-backdrop-filter:blur(8px);
    box-shadow:0 2px 10px rgba(0,0,0,.25)}
  .mdl-btn.mdl-overlay:hover{background:rgba(10,10,10,.82)}
  .mdl-btn.mdl-pill{width:auto;padding:0 14px 0 10px;gap:6px;height:36px;font:500 14px/1 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;
    background:rgba(127,127,127,.14)}
  .mdl-btn.mdl-pill:hover{background:rgba(127,127,127,.26)}
  .mdl-btn[data-tip]:hover::after{content:attr(data-tip);position:absolute;bottom:calc(100% + 6px);left:50%;transform:translateX(-50%);
    background:#111;color:#fff;font:500 11px/1 system-ui,-apple-system,"Segoe UI",sans-serif;padding:6px 8px;border-radius:6px;white-space:nowrap;pointer-events:none}
  .mdl-spin{animation:mdl-rot .8s linear infinite}
  @keyframes mdl-rot{to{transform:rotate(360deg)}}
  .mdl-bar{display:flex;justify-content:flex-end;align-items:center;padding:4px 6px;gap:6px}
  `;

  function injectCss() {
    if (document.getElementById('mdl-style')) return;
    const st = document.createElement('style');
    st.id = 'mdl-style';
    st.textContent = CSS;
    (document.head || document.documentElement).appendChild(st);
  }

  /* ---------------- toast (shadow DOM, isolated from site CSS) ---------------- */
  let toastRoot;
  function toast(text, type = 'info', ms = 3200) {
    if (!toastRoot) {
      const host = document.createElement('div');
      host.id = 'mdl-toast-host';
      host.style.cssText = 'position:fixed;z-index:2147483647;right:20px;bottom:20px;pointer-events:none';
      document.documentElement.appendChild(host);
      toastRoot = host.attachShadow({ mode: 'open' });
      toastRoot.innerHTML = `<style>
        .t{font:500 13px/1.35 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;color:#fafafa;background:#0b0b0b;
          border:1px solid #262626;border-radius:12px;padding:11px 14px;margin-top:8px;max-width:340px;display:flex;gap:10px;align-items:flex-start;
          box-shadow:0 10px 30px rgba(0,0,0,.35);opacity:0;transform:translateY(8px);transition:all .2s ease}
        .t.show{opacity:1;transform:none}
        .d{width:8px;height:8px;border-radius:50%;margin-top:5px;flex:0 0 auto;background:#a3a3a3}
        .ok .d{background:#22c55e}.err .d{background:#ef4444}.warn .d{background:#f59e0b}
        b{font-weight:600}
      </style><div id="c"></div>`;
    }
    const el = document.createElement('div');
    el.className = `t ${type}`;
    el.innerHTML = '<span class="d"></span><span></span>';
    el.lastChild.textContent = text;
    toastRoot.getElementById('c').appendChild(el);
    requestAnimationFrame(() => el.classList.add('show'));
    setTimeout(() => { el.classList.remove('show'); setTimeout(() => el.remove(), 250); }, ms);
  }

  /* ---------------- buttons ---------------- */
  const jobs = new Map(); // jobId -> button

  function setState(btn, state, pct) {
    btn.classList.remove('mdl-done', 'mdl-err');
    btn.dataset.state = state;
    if (state === 'idle') btn.innerHTML = ICON_ARROW + (btn._label ? `<span>${btn._label}</span>` : '');
    else if (state === 'busy') btn.innerHTML = ring(pct) + (btn._label ? `<span>${pct != null ? Math.round(pct) + '%' : 'Baixando'}</span>` : '');
    else if (state === 'done') { btn.classList.add('mdl-done'); btn.innerHTML = ICON_CHECK + (btn._label ? '<span>Pronto</span>' : ''); }
    else if (state === 'err') { btn.classList.add('mdl-err'); btn.innerHTML = ICON_X + (btn._label ? '<span>Erro</span>' : ''); }
  }

  function makeButton({ onClick, overlay = false, label = '', tip = 'Baixar com media downloader', cls = '' } = {}) {
    injectCss();
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'mdl-btn' + (cls ? ` ${cls}` : (overlay ? ' mdl-overlay' : '') + (label ? ' mdl-pill' : ''));
    btn.setAttribute('aria-label', tip);
    btn.title = tip;
    if (!label && !cls) btn.dataset.tip = tip;
    btn._label = label;
    setState(btn, 'idle');
    btn.addEventListener('click', async (e) => {
      e.preventDefault();
      e.stopPropagation();
      e.stopImmediatePropagation();
      if (btn.dataset.state === 'busy') return;
      if (menuClosed.btn === btn && Date.now() - menuClosed.at < 500) { menuClosed.btn = null; return; }
      setState(btn, 'busy');
      try {
        await onClick(btn, e);
      } catch (err) {
        fail(btn, err);
      }
    }, true);
    // keep sites from treating our clicks as "open post"
    for (const ev of ['mousedown', 'mouseup', 'pointerdown', 'pointerup', 'touchstart']) {
      btn.addEventListener(ev, (e) => e.stopPropagation(), true);
    }
    return btn;
  }

  function fail(btn, err) {
    const msg = String(err?.message || err || 'Erro desconhecido');
    setState(btn, 'err');
    toast(msg, 'err', 5000);
    setTimeout(() => setState(btn, 'idle'), 2500);
  }

  async function send(type, data = {}) {
    const r = await api.runtime.sendMessage({ type, ...data });
    if (!r) throw new Error('A extensão não respondeu. Recarregue a página.');
    if (!r.ok) throw new Error(r.error);
    return r.result;
  }

  /* ---------------- "Vídeo / GIF" chooser (shadow DOM, isolated from site CSS) ---------------- */
  const GIF_MAX_S = 60; // same limit as shared/media-worker.js and helper/host.ps1
  let closeMenu = null, menuClosed = { btn: null, at: 0 };

  const isVideo = (it) => it.kind === 'video' || it.kind === 'gif' || (it.kind === 'gif-file' && it.altMp4);

  /** Resolves to 'video' | 'gif', or null if dismissed. */
  function chooseFormat(btn, duration) {
    closeMenu?.();
    return new Promise((resolve) => {
      const host = document.createElement('div');
      host.id = 'mdl-menu-host';
      host.style.cssText = 'position:fixed;z-index:2147483647;left:0;top:0';
      const root = host.attachShadow({ mode: 'open' });
      const tooLong = duration > GIF_MAX_S + 1;
      root.innerHTML = `<style>
        .m{display:flex;gap:4px;padding:5px;background:#0b0b0b;border:1px solid #2a2a2a;border-radius:14px;box-shadow:0 10px 30px rgba(0,0,0,.45);
          font:600 13px/1.2 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;color:#fafafa}
        button{all:unset;box-sizing:border-box;display:flex;flex-direction:column;align-items:center;gap:3px;min-width:84px;padding:9px 14px;border-radius:10px;cursor:pointer}
        button:hover,button:focus-visible{background:#262626}
        button[disabled]{opacity:.45;cursor:default;background:none}
        small{font-weight:500;font-size:11px;color:#a3a3a3;white-space:nowrap}
      </style><div class="m" role="menu" aria-label="Baixar como">
        <button role="menuitem" data-f="video">Vídeo<small>MP4</small></button>
        <button role="menuitem" data-f="gif" ${tooLong ? 'disabled aria-disabled="true"' : ''}>GIF<small>${tooLong ? 'só até 1 min' : 'sem som'}</small></button>
      </div>`;
      document.documentElement.appendChild(host);

      // above the button when there is room, otherwise below; always inside the window
      const b = btn.getBoundingClientRect(), m = root.querySelector('.m').getBoundingClientRect();
      const left = Math.min(innerWidth - m.width - 8, Math.max(8, b.left + b.width / 2 - m.width / 2));
      const top = b.top - m.height - 8 >= 8 ? b.top - m.height - 8 : Math.min(innerHeight - m.height - 8, b.bottom + 8);
      host.style.left = `${Math.round(left)}px`;
      host.style.top = `${Math.round(top)}px`;

      const inside = (e) => e.composedPath().includes(host);
      const done = (v) => {
        if (closeMenu !== dismiss) return;
        closeMenu = null;
        window.removeEventListener('pointerdown', onDown, true);
        window.removeEventListener('keydown', onKey, true);
        window.removeEventListener('scroll', onScroll, true);
        window.removeEventListener('resize', dismiss);
        host.remove();
        resolve(v);
      };
      const dismiss = () => done(null);
      // sites scroll inner parts (players, tickers) on their own: only close if the button really moved
      const onScroll = () => {
        if (btn.isConnected && Math.abs(btn.getBoundingClientRect().top - b.top) > 24) dismiss();
      };
      const onDown = (e) => {
        if (inside(e)) return;
        if (e.composedPath().includes(btn)) menuClosed = { btn, at: Date.now() }; // second click on the arrow only closes
        dismiss();
      };
      const onKey = (e) => {
        if (e.key === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); dismiss(); return; }
        if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
        e.preventDefault(); e.stopImmediatePropagation();
        const all = [...root.querySelectorAll('button:not([disabled])')];
        all[(all.indexOf(root.activeElement) + 1) % all.length].focus();
      };
      closeMenu = dismiss;
      root.addEventListener('click', (e) => {
        const o = e.target.closest('button');
        if (o && !o.disabled) done(o.dataset.f);
      });
      // the site must not take clicks on the menu as clicks on the post or outside its dialog
      for (const ev of ['click', 'mousedown', 'mouseup', 'pointerdown', 'pointerup', 'touchstart']) host.addEventListener(ev, (e) => e.stopPropagation());
      window.addEventListener('pointerdown', onDown, true);
      window.addEventListener('keydown', onKey, true);
      window.addEventListener('scroll', onScroll, { capture: true, passive: true });
      window.addEventListener('resize', dismiss);
      root.querySelector('button').focus({ preventScroll: true });
    });
  }

  /** Ask for the format when there is video, send the payload to the background and drive the button state. */
  async function download(btn, payload) {
    const videos = (payload.items || payload.fallbackItems || []).filter(isVideo);
    if (videos.length || payload.ytdlp) {
      setState(btn, 'idle');
      const lengths = videos.map((v) => v.duration).filter((d) => d > 0);
      const format = await chooseFormat(btn, payload.duration || (lengths.length ? Math.min(...lengths) : 0));
      if (!format) return;
      payload = { ...payload, format };
      setState(btn, 'busy');
    }
    const jobId = Math.random().toString(36).slice(2);
    jobs.set(jobId, btn);
    try {
      const r = await send('md:download', { payload: { ...payload, jobId, pageUrl: payload.pageUrl || location.href } });
      if (r?.started) {
        // long helper download: the result arrives later as md:jobDone
        toast('Download iniciado — pode continuar navegando.', 'info');
        return;
      }
      setState(btn, 'done');
      if (r?.warning) toast(r.warning, 'warn', 6000);
      else {
        const n = r?.files?.length || 1;
        toast(n > 1 ? `${n} arquivos enviados para download` : 'Download iniciado', 'ok');
      }
      setTimeout(() => setState(btn, 'idle'), 2500);
    } catch (e) {
      fail(btn, e);
    }
    jobs.delete(jobId);
  }

  api.runtime.onMessage.addListener((msg) => {
    if (msg?.type === 'md:progress') {
      const btn = jobs.get(msg.jobId);
      if (btn && btn.dataset.state === 'busy') setState(btn, 'busy', msg.pct);
    } else if (msg?.type === 'md:jobDone') {
      const btn = jobs.get(msg.jobId);
      jobs.delete(msg.jobId);
      if (msg.ok) {
        toast(`Pronto: ${(msg.file || '').split(/[\\/]/).pop() || 'download concluído'}`, 'ok', 4500);
        if (btn) { setState(btn, 'done'); setTimeout(() => setState(btn, 'idle'), 2500); }
      } else if (btn) fail(btn, msg.error);
      else toast(msg.error || 'Falha no download', 'err', 5000);
    }
  });

  /* ---------------- settings: synchronous snapshot read straight from storage ---------------- */
  const DEFAULT_S = { buttons: { instagram: true, twitter: true, reddit: true, youtube: true, tiktok: true }, carousel: 'current' };
  let S = DEFAULT_S;
  const ready = api.storage.sync.get(null).then((s) => {
    S = { ...DEFAULT_S, ...s, buttons: { ...DEFAULT_S.buttons, ...(s.buttons || {}) } };
  }).catch(() => {});
  api.storage.onChanged.addListener((changes, area) => {
    if (area !== 'sync') return;
    const next = { ...S };
    for (const [k, v] of Object.entries(changes)) next[k] = v.newValue;
    next.buttons = { ...DEFAULT_S.buttons, ...(next.buttons || {}) };
    S = next;
    for (const fn of scanners) fn.kick(true);
  });
  const settings = async () => { await ready; return S; };
  const enabled = (site) => S.buttons?.[site] !== false;

  /* ---------------- cheap DOM watcher ---------------- */
  // Coalesces mutation bursts (trailing 120 ms, max wait 400 ms), ignores our own nodes,
  // pauses in background tabs and stops if the extension was reloaded.
  const scanners = new Set();
  // `instant` (selector): when nodes matching it are added, scan right away. Observer callbacks run
  // before the browser paints, so the button shows up in the same frame as the site's own icons.
  function observe(site, scan, instant = null) {
    let timer = null, first = 0;
    const alive = () => { try { return !!api.runtime?.id; } catch { return false; } };
    const run = () => {
      timer = null; first = 0;
      if (!alive()) { mo.disconnect(); return; }
      if (document.hidden || !enabled(site)) return;
      try { scan(); } catch (e) { console.debug('[media downloader]', e); }
    };
    const kick = (now) => {
      if (now) { clearTimeout(timer); run(); return; }
      const t = performance.now();
      if (!first) first = t;
      clearTimeout(timer);
      timer = setTimeout(run, t - first > 400 ? 0 : 120);
    };
    const mo = new MutationObserver((muts) => {
      if (instant && !document.hidden) {
        for (const m of muts) {
          for (const n of m.addedNodes) {
            if (n.nodeType === 1 && !n.classList.contains('mdl-wrap') && (n.matches(instant) || n.querySelector(instant))) { kick(true); return; }
          }
        }
      }
      for (const m of muts) {
        for (const n of m.addedNodes) {
          if (n.nodeType === 1 && !(n.classList?.contains('mdl-btn') || n.classList?.contains('mdl-wrap'))) { kick(); return; }
        }
      }
    });
    run.kick = kick;
    scanners.add(run);
    const start = async () => {
      await ready;
      mo.observe(document.documentElement, { childList: true, subtree: true });
      run();
    };
    document.addEventListener('visibilitychange', () => { if (!document.hidden) kick(); });
    if (document.documentElement) start(); else document.addEventListener('DOMContentLoaded', start);
    return { kick };
  }

  /** Inject our stylesheet into a shadow root (Reddit renders its action row in one). */
  function styleShadow(root, extra = '') {
    if (root.getElementById?.('mdl-style')) return;
    const st = document.createElement('style');
    st.id = 'mdl-style';
    st.textContent = CSS + extra;
    root.appendChild(st);
  }

  // Firefox: content-script fetch() uses the extension principal; content.fetch uses the page's (cookies, origin).
  const pageFetch = (typeof content !== 'undefined' && content?.fetch) ? content.fetch.bind(content) : fetch.bind(window);

  const ARROW_SVG = ICON_ARROW;
  window.MD = { api, makeButton, setState, download, send, toast, observe, pageFetch, settings, enabled, fail, styleShadow, ARROW_SVG };
})();
