// media downloader — TikTok (feed, floating action bar, video/photo page, modal).
// The button is a copy of the native Save (favorite) action, inserted right after it, so it inherits
// TikTok's own size, spacing, hover and label style in every layout. Videos go through the helper
// (yt-dlp, which skips the watermarked "download" rendition); photo posts download every image directly.
(() => {
  const { makeButton, download, observe, pageFetch } = window.MD;

  const FAV = '[data-e2e="favorite-icon"], [data-e2e="browse-favorite-icon"], [data-e2e="undefined-icon"]';
  // data-e2e / data-testid stay (renamed): TikTok's layout CSS targets [data-e2e$="-icon"] and the tux container's data-testid
  const STRIP = ['role', 'aria-label', 'aria-pressed', 'tabindex', 'data-key-interaction', 'id'];

  /* ---------- ask the page bridge (tiktok-hook.js) for the clicked post ---------- */
  let seq = 0;
  function askPage(el) {
    return new Promise((resolve) => {
      if (!el?.isConnected) return resolve(null);
      const q = `tt${++seq}${Math.random().toString(36).slice(2, 7)}`;
      el.setAttribute('data-mdl-q', q);
      const done = (item) => { window.removeEventListener('message', on); clearTimeout(t); el.removeAttribute('data-mdl-q'); resolve(item || null); };
      // JSON copy: on Firefox e.data is a page object seen through Xrays; keep only plain data of our own
      const on = (e) => {
        if (e.source !== window || e.data?.__mdl !== 'tt-a' || e.data.q !== q) return;
        let item = null;
        try { item = e.data.item ? JSON.parse(JSON.stringify(e.data.item)) : null; } catch {}
        done(item);
      };
      const t = setTimeout(() => done(null), 1500);
      window.addEventListener('message', on);
      window.postMessage({ __mdl: 'tt-q', q }, location.origin);
    });
  }

  /* ---------- fallbacks when the bridge can't answer ---------- */
  function rehydrated(text) {
    try {
      let json;
      if (text) {
        const m = text.match(/<script[^>]+id="__UNIVERSAL_DATA_FOR_REHYDRATION__"[^>]*>([\s\S]*?)<\/script>/);
        json = m && m[1];
      } else json = document.getElementById('__UNIVERSAL_DATA_FOR_REHYDRATION__')?.textContent;
      const it = json && JSON.parse(json)?.__DEFAULT_SCOPE__?.['webapp.video-detail']?.itemInfo?.itemStruct;
      return it?.id ? it : null;
    } catch { return null; }
  }

  const fromStruct = (r) => ({
    id: r.id, author: typeof r.author === 'object' ? r.author?.uniqueId : r.author, desc: r.desc || '',
    images: (r.imagePost?.images || []).map((im) => ({ url: im.imageURL?.urlList?.[0], width: im.imageWidth, height: im.imageHeight })).filter((x) => x.url),
    variants: variantsOf(r.video), duration: r.video?.duration || 0, restricted: !!r.isContentClassified
  });

  // same fields as tiktok-hook.js slim()
  function variantsOf(v) {
    const out = [];
    for (const b of v?.bitrateInfo || []) {
      const urls = (b.PlayAddr?.UrlList || []).filter((u) => typeof u === 'string' && u);
      const h = b.PlayAddr?.Height || 0, w = b.PlayAddr?.Width || 0;
      if (urls.length) out.push({ url: urls[0], alt: urls.slice(1, 4), height: Math.min(h, w) || h, bitrate: b.Bitrate || 0, codec: typeof b.CodecType === 'string' ? b.CodecType : '' });
    }
    if (typeof v?.playAddr === 'string' && v.playAddr) out.push({ url: v.playAddr, height: Math.min(v.height || 0, v.width || 0), bitrate: v.bitrate || 0 });
    return out;
  }
  const hasMedia = (i) => !!(i?.images?.length || i?.variants?.length);

  // /photo/<id> pages don't embed the post, but /@user/video/<id> does (same id) — only used as a last resort.
  async function fetchStruct(id, author) {
    try {
      const r = await pageFetch(`https://www.tiktok.com/@${author || '_'}/video/${id}`, { credentials: 'include' });
      const it = r.ok ? rehydrated(await r.text()) : null;
      return it && it.id === id ? it : null;
    } catch { return null; }
  }

  function centeredArticle() {
    let best = null, bestD = Infinity;
    for (const a of document.querySelectorAll('article')) {
      const r = a.getBoundingClientRect();
      if (r.bottom < 0 || r.top > innerHeight) continue;
      const d = Math.abs(r.top + r.height / 2 - innerHeight / 2);
      if (d < bestD) { bestD = d; best = a; }
    }
    return best;
  }

  function fallbackId(el) {
    const fromXg = (root) => root?.querySelector('[id^="xgwrapper-"]')?.id.split('-').pop();
    const art = el.closest('article');
    if (art) return fromXg(art) || null;
    const m = location.pathname.match(/\/(?:video|photo)\/(\d+)/);
    if (m) return m[1];
    return fromXg(centeredArticle()) || null;
  }

  function authorFallback(el) {
    // video page / modal opened from a profile, search or explore: the URL names the post's author
    const fromUrl = location.pathname.match(/^\/@([^/]+)\/(?:video|photo)\//)?.[1];
    if (fromUrl && !el.closest('article')) return decodeURIComponent(fromUrl);
    const scope = el.closest('article, [data-e2e="anchoring-chrome-host"]') || document;
    const a = scope.querySelector('a[href^="/@"]');
    return a?.getAttribute('href').slice(2).split(/[/?]/)[0] || location.pathname.match(/^\/@([^/]+)/)?.[1] || null;
  }

  /* ---------- download ---------- */
  async function handle(btn, fav) {
    if (!fav) throw new Error('Não encontrei este post. Abra o vídeo e tente de novo.');
    let info = await askPage(fav);
    const id = info?.id || fallbackId(fav);
    if (!id) throw new Error('Não encontrei este post. Abra o vídeo e tente de novo.');
    if (!info) {
      const r = rehydrated();
      if (r && r.id === id) info = fromStruct(r);
    }
    // No media in the page: ask TikTok again with this browser's own session (a restricted post is
    // only a stub until the viewer is logged in).
    if (!hasMedia(info)) {
      const r = await fetchStruct(id, info?.author || authorFallback(fav));
      const fresh = r && fromStruct(r);
      if (fresh && (!info || hasMedia(fresh) || fresh.restricted)) info = { ...fresh, author: fresh.author || info?.author, desc: fresh.desc || info?.desc || '' };
    }
    // The helper has no TikTok login, so it can't get these either: say what to do instead.
    if (info?.restricted && !hasMedia(info)) {
      throw new Error('O TikTok só mostra este vídeo para quem está logado (conteúdo restrito). Entre na sua conta do TikTok neste navegador, recarregue a página e baixe de novo.');
    }
    const author = info?.author || authorFallback(fav) || 'tiktok';
    const title = (info?.desc || '').replace(/\s+/g, ' ').trim().slice(0, 120) || `${author} ${id}`;
    const base = { site: 'tiktok', id, author, title };

    // Photo post (slideshow): every image, original quality, no watermark.
    if (info?.images?.length) {
      const items = info.images.map((im, i) => ({ kind: 'image', index: i, id, variants: [{ url: im.url, width: im.width, height: im.height }] }));
      return download(btn, { ...base, items });
    }

    // Video: yt-dlp picks the best non-watermarked rendition. Without the helper, fall back to the
    // web player's (also watermark-free) stream.
    const fallbackItems = info?.variants?.length ? [{ kind: 'video', ext: 'mp4', id, variants: info.variants, duration: info.duration }] : undefined;
    return download(btn, {
      ...base,
      ytdlp: { url: `https://www.tiktok.com/@${author}/video/${id}` },
      direct: true, // the page's own no-watermark renditions, straight from the browser (helper only if that fails)
      fallbackItems,
      restricted: !!info?.restricted,
      fallbackWarning: 'Helper não instalado: salvei a versão do player (pode ser de menor qualidade). Instale o helper para a máxima qualidade.'
    });
  }

  /* ---------- placement: clone of the native Save action, right after it ---------- */
  function unitOf(fav) {
    // climb single-child wrappers up to the bar's direct child
    let unit = fav;
    for (let i = 0; i < 4 && unit.parentElement && unit.parentElement.children.length < 3; i++) unit = unit.parentElement;
    return unit.parentElement ? unit : null;
  }

  function build(fav) {
    const clone = fav.cloneNode(true);
    for (const n of [clone, ...clone.querySelectorAll('*')]) {
      for (const a of STRIP) n.removeAttribute(a);
      const e2e = n.getAttribute('data-e2e');
      if (e2e) n.setAttribute('data-e2e', e2e.replace(/^(browse-)?(favorite|undefined)/, 'mdl-download'));
      if (n.hasAttribute('aria-live')) n.removeAttribute('aria-live');
    }
    const origSvg = fav.querySelector('svg');
    const size = Math.round(origSvg?.getBoundingClientRect().width || 21) || 21;
    // colour from a neutral sibling (Save turns yellow / Like red when active)
    const bar = fav.closest('section') || fav.parentElement?.parentElement;
    const neutral = bar?.querySelector('[data-e2e$="comment-icon"] svg, [data-e2e$="share-icon"] svg') || null;
    const color = neutral ? getComputedStyle(neutral).color : '';

    // if React replaced the Save node, use the live one in this same action bar (not the page's first)
    const liveFav = () => (fav.isConnected ? fav : clone.parentElement?.parentElement?.querySelector(FAV)) || document.querySelector(FAV);
    const btn = makeButton({ cls: 'mdl-tt', onClick: (b) => handle(b, liveFav()) });
    btn.style.setProperty('--mdl-tti', `${size}px`);
    if (color) btn.style.color = color;

    const inner = clone.querySelector('button');
    const svg = clone.querySelector('svg');
    if (inner) inner.replaceWith(btn);
    else if (svg) {
      // the icon's wrapper span, unless that span is the copy itself (browse/video page: Save is a bare span)
      const holder = svg.parentElement !== clone && svg.parentElement.tagName === 'SPAN' ? svg.parentElement : svg;
      holder.replaceWith(btn);
    } else clone.prepend(btn);

    const label = clone.querySelector('strong');
    if (label) label.textContent = 'Baixar';

    // the whole cell (circle + label) is clickable, like the native one
    clone.classList.add('mdl-ttc');
    clone.addEventListener('click', (e) => {
      if (btn.contains(e.target)) return; // the button handles its own clicks
      e.preventDefault(); e.stopPropagation();
      btn.click();
    }, true);
    for (const ev of ['mousedown', 'mouseup', 'pointerdown', 'pointerup']) clone.addEventListener(ev, (e) => e.stopPropagation(), true);
    return clone;
  }

  function scan() {
    // React replaced/moved the Save unit: drop our orphaned copy so it is rebuilt next to the live one
    for (const w of document.querySelectorAll('.mdl-ttw')) {
      const prev = w.previousElementSibling;
      if (!prev || !(prev.matches(FAV) || prev.querySelector(FAV))) w.remove();
    }
    for (const fav of document.querySelectorAll(FAV)) {
      if (fav.closest('.mdl-ttw')) continue;
      const unit = unitOf(fav);
      if (!unit) continue;
      const bar = unit.parentElement;
      const mine = bar.querySelector(':scope > .mdl-ttw');
      const hasIcon = !!fav.querySelector('svg');
      if (mine) {
        // placed before TikTok loaded its icons: redo once they exist, to match their size and colour
        if (!mine.hasAttribute('data-mdl-early') || !hasIcon || mine.querySelector('[data-state="busy"]')) continue;
        mine.remove();
      }
      const wrap = document.createElement('div');
      wrap.className = 'mdl-wrap mdl-ttw';
      if (!hasIcon) wrap.setAttribute('data-mdl-early', '');
      // keep the same wrapper classes so spacing matches (e.g. DivActionItemAvailability)
      if (unit !== fav && unit.className) wrap.className += ` ${unit.className}`;
      wrap.appendChild(build(fav));
      unit.after(wrap);
    }
  }

  observe('tiktok', scan, FAV);
})();
