// media downloader — Instagram (feed, post page, modal, reels, stories)
(() => {
  const { makeButton, download, observe, pageFetch, settings } = window.MD;

  // video controls (content/instagram-player.js, page world) follow the setting
  const syncPlayer = (s) => {
    const off = s.igPlayer === false;
    document.documentElement.dataset.mdlPlayer = off ? '0' : '1';
    try { if (off) localStorage.setItem('mdl-player-off', '1'); else localStorage.removeItem('mdl-player-off'); } catch {}
  };
  settings().then(syncPlayer);
  window.MD.api.storage.onChanged.addListener((c, area) => { if (area === 'sync' && c.igPlayer) syncPlayer({ igPlayer: c.igPlayer.newValue }); });
  const APP_ID = '936619743392459';
  const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

  // Icons are matched by SVG geometry (language-independent); aria-labels are only a fallback.
  const SHARE_SEL = 'path[d^="M13.973 20.046"], path[d^="M19.998 9.497"]'; // share / repost
  const ANCHOR_SEL = 'path[d^="M16.792 3.904"], path[d^="M34.6 3.1"], polygon[points^="20 21 12 13.44"]'; // like / unlike / save
  const SHARE_ARIA = 'svg[aria-label="Share"], svg[aria-label="Compartilhar"], svg[aria-label="Share Post"], svg[aria-label="Compartilhar publicação"], svg[aria-label="Compartir"], svg[aria-label="Partager"], svg[aria-label="Repost"], svg[aria-label="Republicar"]';

  function shortcodeToId(code) {
    let id = 0n;
    for (const ch of code.slice(0, 11)) id = id * 64n + BigInt(ALPHABET.indexOf(ch));
    return id.toString();
  }

  const infoCache = new Map();
  async function mediaInfo(mediaId) {
    if (infoCache.has(mediaId)) return infoCache.get(mediaId);
    const p = (async () => {
      const r = await pageFetch(`https://www.instagram.com/api/v1/media/${mediaId}/info/`, {
        credentials: 'include',
        headers: { 'X-IG-App-ID': APP_ID, 'X-Requested-With': 'XMLHttpRequest' }
      });
      if (r.status === 401 || r.status === 403) throw new Error('Faça login no Instagram para baixar.');
      if (!r.ok) throw new Error(`Instagram respondeu ${r.status}`);
      const j = await r.json();
      const item = j.items?.[0];
      if (!item) throw new Error('Post não encontrado.');
      return item;
    })();
    infoCache.set(mediaId, p);
    if (infoCache.size > 200) infoCache.delete(infoCache.keys().next().value);
    p.catch(() => infoCache.delete(mediaId));
    return p;
  }

  function toItem(m, index) {
    if (m.video_versions?.length) {
      return { kind: 'video', index, id: m.code || m.pk, duration: m.video_duration,
        variants: m.video_versions.map((v) => ({ url: v.url, width: v.width, height: v.height })) };
    }
    const c = m.image_versions2?.candidates || [];
    return { kind: 'image', index, id: m.code || m.pk,
      variants: c.map((v) => ({ url: v.url, width: v.width, height: v.height })) };
  }

  function codeFromHref(href) {
    const m = href && href.match(/\/(?:p|reel|reels|tv)\/([A-Za-z0-9_-]{5,})/);
    return m ? m[1] : null;
  }

  /** Visible carousel slide (0-based) or -1. `total` = carousel_media.length. */
  function visibleSlide(root, total) {
    // 1) ?img_index=N (1-based) on post pages / modal
    const q = new URL(location.href).searchParams.get('img_index');
    if (q && root.closest?.('[role="dialog"], main') && +q >= 1) return +q - 1;
    // 2) dots indicator: the active dot is the one whose class count differs from the rest
    for (const row of root.querySelectorAll('div')) {
      const dots = [...row.children];
      if (dots.length !== total || total < 2) continue;
      if (!dots.every((d) => d.tagName === 'DIV' && !d.children.length && d.offsetWidth > 0 && d.offsetWidth <= 10)) continue;
      const counts = dots.map((d) => d.classList.length);
      const odd = counts.findIndex((c) => counts.filter((x) => x === c).length === 1);
      if (odd >= 0) return odd;
    }
    // 3) translateX of the centered slide
    for (const ul of root.querySelectorAll('ul')) {
      const lis = [...ul.children].filter((n) => n.tagName === 'LI' && n.querySelector('img,video'));
      if (lis.length < 2) continue;
      const box = (ul.parentElement || ul).getBoundingClientRect();
      const cx = box.left + box.width / 2;
      const hit = lis.find((li) => { const r = li.getBoundingClientRect(); return r.width > 0 && r.left <= cx && r.right >= cx; });
      if (!hit) continue;
      const tx = (hit.getAttribute('style') || '').match(/translateX\((\d+(?:\.\d+)?)px\)/);
      if (tx && hit.offsetWidth) return Math.round(parseFloat(tx[1]) / hit.offsetWidth);
      // 4) ordinal position, only valid when IG rendered every slide
      if (lis.length === total) return lis.indexOf(hit);
    }
    return -1;
  }

  async function handle(btn, ctx) {
    const s = await settings();
    const code = ctx.getCode?.();
    let mediaId = ctx.mediaId || (code && shortcodeToId(code));
    if (!mediaId) throw new Error('Não consegui identificar este post.');
    const info = await mediaInfo(mediaId);
    const author = info.user?.username || info.owner?.username;
    let items;
    if (info.carousel_media?.length) {
      items = info.carousel_media.map((m, i) => toItem(m, i));
      if (s.carousel === 'current' && ctx.root) {
        const idx = visibleSlide(ctx.root, items.length);
        if (idx >= 0 && idx < items.length) items = [items[idx]];
      }
    } else {
      items = [toItem(info, 0)];
    }
    await download(btn, { site: 'instagram', author, id: info.code || code || mediaId, items });
  }

  /* ---------------- placement ---------------- */
  function postRoot(bar) {
    const art = bar.closest('article');
    if (art) return art;
    const dlg = bar.closest('div[role="dialog"]');
    if (dlg) return dlg;
    // reels: climb until we contain a <video>
    let n = bar;
    for (let i = 0; i < 12 && n; i++, n = n.parentElement) if (n.querySelector?.('video')) return n;
    return bar.closest('main') || document.body;
  }

  function codeForRoot(root) {
    if (root.tagName === 'ARTICLE' || /^\/reels?\//.test(location.pathname)) {
      const a = root.querySelector('a[href*="/p/"] time, a[href*="/reel/"] time')?.closest('a') ||
        root.querySelector('a[href*="/p/"], a[href*="/reel/"]');
      const c = codeFromHref(a?.getAttribute('href'));
      if (c && root.tagName === 'ARTICLE') return c;
    }
    return codeFromHref(location.pathname) ||
      codeFromHref(root.querySelector('a[href*="/p/"], a[href*="/reel/"]')?.getAttribute('href'));
  }

  const seen = new WeakSet();
  function cellOf(svg) {
    const cell = svg.closest('div[role="button"], button, a') || svg.parentElement;
    return cell.parentElement && cell.parentElement.children.length === 1 ? cell.parentElement : cell;
  }

  // The site menu's "Messages" uses the same paper-plane icon as a post's Share. The menu is the first
  // ancestor holding the Home/Messages links, and it never contains a post.
  function inSiteMenu(svg) {
    const LINKS = 'a[href="/"], a[href^="/direct/"], a[href="/explore/"], a[href="/reels/"]';
    for (let n = svg; n && n !== document.body; n = n.parentElement) {
      if (n.matches('nav, [role="navigation"]')) return true;
      if (n.matches('article, main, [role="main"], [role="dialog"]')) return false;
      if (n.matches(LINKS) || n.querySelector(LINKS)) return !n.querySelector('article, main, [role="main"], video');
    }
    return false;
  }

  // Place the arrow left of Save but outside Save's own box: hovering that box opens "Collections".
  function placeBeside(btn, save, share) {
    let unit = cellOf(save);
    while (unit.parentElement && !unit.parentElement.contains(share) && unit.parentElement.offsetWidth <= 60) unit = unit.parentElement;
    const row = unit.parentElement;
    if (!row || row.querySelector('.mdl-btn')) return;
    const cs = getComputedStyle(row);
    btn.style.alignSelf = 'center';
    if (cs.display.includes('grid')) {
      // share Save's grid cell, shifted left by Save's width
      btn.style.gridColumn = unit.style.gridColumn = '-2 / -1';
      btn.style.gridRow = unit.style.gridRow = '1';
      btn.style.justifySelf = 'end';
      btn.style.marginRight = `${unit.offsetWidth}px`;
      unit.style.justifySelf = 'end';
    } else {
      if (!cs.display.includes('flex')) row.style.display = 'flex';
      row.style.flexDirection = 'row';
      row.style.alignItems = 'center';
      btn.style.marginLeft = 'auto'; // keeps both at the right edge
      unit.style.marginLeft = '0';
    }
    unit.before(btn);
  }

  // Rail items are a bottom-aligned flex column where each item owns the space *below* it (margin-bottom).
  // Give the arrow the same spacing as the item it follows and centre it on the column.
  function alignRail(btn, ref, cell) {
    const run = () => {
      if (!btn.isConnected || !ref.isConnected) return;
      const icon = btn.querySelector('svg') || btn;
      btn.style.left = '0px';
      const pad = Math.max(0, icon.getBoundingClientRect().top - btn.getBoundingClientRect().top); // our 8px padding
      const gap = parseFloat(getComputedStyle(cell).marginBottom) || 20;
      btn.style.marginTop = `${-pad}px`;
      btn.style.marginBottom = `${Math.max(0, gap - pad)}px`;
      const r = ref.getBoundingClientRect(), b = icon.getBoundingClientRect();
      if (r.width && b.width) btn.style.left = `${Math.round((r.left + r.width / 2) - (b.left + b.width / 2))}px`;
    };
    btn._mdlAlign = run;
    requestAnimationFrame(run);
    setTimeout(run, 700); // after IG's late layout (counters, fonts)
  }
  let alignT = 0;
  window.addEventListener('resize', () => {
    clearTimeout(alignT);
    alignT = setTimeout(() => { for (const b of document.querySelectorAll('.mdl-btn.mdl-rail')) b._mdlAlign?.(); }, 150);
  }, { passive: true });

  function placeOnActionBars() {
    const shares = new Set();
    for (const p of document.querySelectorAll(SHARE_SEL)) { const svg = p.closest('svg'); if (svg) shares.add(svg); }
    for (const svg of document.querySelectorAll(SHARE_ARIA)) shares.add(svg);

    for (const svg of shares) {
      if (seen.has(svg) && svg.isConnected && svg.closest('[data-mdl-bar]')?.querySelector('.mdl-btn')) continue;
      seen.add(svg);
      if (inSiteMenu(svg)) continue;
      if (+(svg.getAttribute('height') || 24) < 18) continue;
      // nearest ancestor that also holds like/save = the action bar
      let bar = svg.parentElement;
      for (let i = 0; i < 6 && bar; i++, bar = bar.parentElement) {
        if (bar.children.length > 12) { bar = null; break; }
        if (bar.querySelector(ANCHOR_SEL) || bar.querySelectorAll('svg').length >= 3) break;
      }
      if (!bar || bar.querySelector('.mdl-btn')) continue;
      bar.setAttribute('data-mdl-bar', '');
      const root = postRoot(bar);
      const btn = makeButton({ cls: 'mdl-ig', onClick: (b) => handle(b, { getCode: () => codeForRoot(root), root }) });
      const vertical = bar.offsetHeight > bar.offsetWidth * 1.5;
      if (vertical) {
        // reels rail: after Save (or Share when logged out), as a rail item of its own so it gets the
        // rail's spacing, then nudged so the arrow is centred on the column and spaced like its neighbours
        const save = bar.querySelector('polygon[points^="20 21 12 13.44"]')?.closest('svg');
        const ref = save || svg;
        let unit = ref;
        while (unit.parentElement && unit.parentElement !== bar) unit = unit.parentElement;
        // the rail child must hold only that icon (not e.g. Save + "more" together)
        const anchor = unit.parentElement === bar && unit.querySelectorAll('svg').length === 1 ? unit : cellOf(ref);
        btn.classList.add('mdl-rail');
        anchor.after(btn);
        alignRail(btn, ref, anchor);
      } else {
        // feed / post / modal: right next to Save (left of the bookmark), so it never sits between
        // an icon and its counter (IG shows counts after like / comment / share).
        // the like/comment/share group and Save are often siblings: look a few levels up for Save
        const SAVE_SEL = 'polygon[points^="20 21 12 13.44"], svg[aria-label="Save"], svg[aria-label="Salvar"], svg[aria-label="Remove"], svg[aria-label="Remover"], svg[aria-label="Guardar"], svg[aria-label="Enregistrer"]';
        let scope = bar, save = null;
        for (let i = 0; i < 4 && scope && !save; i++, scope = scope.parentElement) {
          save = scope.querySelector(SAVE_SEL);
          if (scope.children.length > 12) break;
        }
        save = save?.closest('svg') || save;
        if (save && !save.closest('.mdl-btn')) {
          placeBeside(btn, save, svg);
        } else {
          // no Save button (rare): append at the end of the bar
          bar.appendChild(btn);
        }
      }
    }
  }

  function placeOnStory() {
    const m = location.pathname.match(/^\/stories\/[^/]+\/(\d+)/);
    let fab = document.getElementById('mdl-story-btn');
    if (!m) { fab?.remove(); return; }
    if (!fab) {
      fab = makeButton({
        overlay: true,
        onClick: (b) => {
          const id = location.pathname.match(/^\/stories\/[^/]+\/(\d+)/)?.[1];
          return handle(b, { mediaId: id });
        }
      });
      fab.id = 'mdl-story-btn';
      fab.style.cssText = 'position:fixed;left:50%;bottom:24px;transform:translateX(-50%);z-index:2147483646;width:42px;height:42px';
      document.body.appendChild(fab);
    }
  }

  observe('instagram', () => {
    if (!location.pathname.startsWith('/stories/')) placeOnActionBars();
    placeOnStory();
  });
})();
