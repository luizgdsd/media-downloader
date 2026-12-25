// media downloader — "Baixar imagem em PNG" (right click), on every site and frame.
// Remembers which image was under the pointer, however the page hides it, and hands its bytes to the background.
(() => {
  if (window.__mdlImageMenu) return;
  window.__mdlImageMenu = true;
  const api = globalThis.browser ?? globalThis.chrome;
  const alive = () => { try { return !!api.runtime?.id; } catch { return false; } };

  /* ---------------- what is under the pointer ---------------- */
  const shadowOf = (el) => {
    try { return el.openOrClosedShadowRoot ?? globalThis.chrome?.dom?.openOrClosedShadowRoot?.(el) ?? el.shadowRoot; } catch { return el.shadowRoot; }
  };

  // Everything at the point in paint order, through shadow roots. Images with `pointer-events: none`
  // are normally invisible to elementsFromPoint, so that is lifted during the (synchronous) lookup.
  function stackAt(x, y) {
    const out = [], styles = [], seen = new Set();
    const visit = (root) => {
      if (seen.has(root)) return;
      seen.add(root);
      const st = document.createElement('style');
      st.textContent = '*{pointer-events:auto!important}';
      (root.head || root.documentElement || root).appendChild(st);
      styles.push(st);
      for (const el of root.elementsFromPoint(x, y)) {
        if (el.getRootNode() !== root) continue; // reported again for the host's own tree
        const sr = shadowOf(el);
        if (sr) visit(sr);
        out.push(el);
      }
    };
    try { visit(document); } finally { styles.forEach((s) => s.remove()); }
    return out;
  }

  const abs = (u) => { try { return new URL(u, document.baseURI).href; } catch { return ''; } };

  /** Largest rendition the page itself offers for the picture being shown. */
  function largest(img) {
    const shown = img.currentSrc || img.src;
    const sets = [img.srcset, ...(img.parentElement?.localName === 'picture' ? [...img.parentElement.querySelectorAll('source')].map((s) => s.srcset) : [])];
    for (const set of sets) {
      const list = [...(set || '').matchAll(/(\S*[^,\s])(?:\s+([\d.]+)([wx]))?\s*(?:,|$)/g)].map((m) => ({ url: abs(m[1]), n: +m[2] || 1 }));
      if (list.some((c) => c.url === shown)) return list.sort((a, b) => b.n - a.n)[0].url;
    }
    return shown;
  }
  /** Same picture at full size, where the site's address scheme is known. */
  function original(url) {
    if (/^https:\/\/pbs\.twimg\.com\/media\//.test(url)) { const u = new URL(url); u.searchParams.set('name', 'orig'); return u.href; }
    return url;
  }

  function imgUrls(el) {
    const shown = el.currentSrc || el.src;
    return shown ? [...new Set([original(el.localName === 'img' ? largest(el) : shown), shown])] : [];
  }

  function cssImages(el) {
    const urls = [];
    for (const pseudo of [null, '::before', '::after']) {
      const cs = getComputedStyle(el, pseudo);
      if (pseudo && cs.content === 'none') continue;
      for (const v of [cs.backgroundImage, cs.content, cs.borderImageSource]) {
        for (const m of (v || '').matchAll(/url\("((?:[^"\\]|\\.)*)"\)/g)) urls.push(abs(m[1].replace(/\\(.)/g, '$1')));
      }
    }
    return urls.filter(Boolean);
  }

  const area = (r) => r.width * r.height;
  /** Images at the point, best match first: { el, urls, type, pill }. */
  function imagesAt(x, y, target) {
    const main = [], vector = [], backdrop = [];
    const screen = innerWidth * innerHeight;
    for (const el of stackAt(x, y)) {
      const r = el.getBoundingClientRect(), tag = el.localName;
      const add = (list, c) => list.push({ el, rect: r, pill: Math.min(r.width, r.height) >= 48, ...c });
      if (tag === 'img' || (tag === 'input' && el.type === 'image')) {
        if (tag === 'img' && el.complete && el.naturalWidth <= 2 && el.naturalHeight <= 2 && !/svg/.test(el.currentSrc)) continue; // spacer used as a shield
        add(main, { type: 'img', urls: [] }); // address read when the download starts: a lazy image may not have one yet
      } else if (tag === 'canvas') {
        if (el.width > 2) add(area(r) > screen * 0.6 ? backdrop : main, { type: 'canvas', urls: [] });
      } else if (tag === 'image' && el.namespaceURI.endsWith('svg')) {
        const h = el.href?.baseVal || el.getAttribute('xlink:href');
        if (h) add(main, { type: 'url', urls: [abs(h)] });
      } else if (tag === 'svg') {
        // an icon drawn over a photo isn't what was clicked; a logo is
        add(Math.min(r.width, r.height) >= 48 && el.contains(target) ? main : vector, { type: 'svg', urls: [] });
      } else if (tag === 'video') {
        if (el.poster && !el.currentTime) add(main, { type: 'url', urls: [abs(el.poster)] });
      } else if ((tag === 'object' && /^image\//.test(el.type)) || (tag === 'embed' && /^image\//.test(el.type))) {
        add(main, { type: 'url', urls: [abs(el.data || el.src)] });
      }
      const css = cssImages(el);
      if (css.length) {
        const isBackdrop = el === document.body || el === document.documentElement || area(r) > screen * 0.8;
        for (const u of css) add(isBackdrop ? backdrop : main, { type: 'url', urls: [u], pill: !isBackdrop && Math.min(r.width, r.height) >= 48 });
      }
    }
    return [...main, ...vector.map((c) => ({ ...c, pill: false })), ...backdrop.map((c) => ({ ...c, pill: false }))];
  }

  /* ---------------- reading the bytes from inside the page ---------------- */
  const toDataUrl = (blob) => new Promise((res, rej) => {
    const fr = new FileReader();
    fr.onload = () => res(fr.result);
    fr.onerror = () => rej(new Error('Falha ao ler a imagem'));
    fr.readAsDataURL(blob);
  });

  function drawn(el, w, h) {
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    c.getContext('2d').drawImage(el, 0, 0, w, h);
    return c.toDataURL('image/png'); // throws if the picture comes from another site
  }

  const SVG_PROPS = ['fill', 'fill-opacity', 'fill-rule', 'stroke', 'stroke-width', 'stroke-opacity', 'stroke-linecap', 'stroke-linejoin', 'stroke-dasharray',
    'stroke-dashoffset', 'opacity', 'color', 'display', 'visibility', 'transform', 'transform-origin', 'transform-box', 'font-family', 'font-size', 'font-weight', 'font-style',
    'letter-spacing', 'text-anchor', 'dominant-baseline', 'stop-color', 'stop-opacity', 'clip-path', 'clip-rule', 'mask', 'filter', 'mix-blend-mode'];
  /** Inline <svg> as a standalone file: page CSS written into it, shared symbols copied in. */
  function svgFile(svg) {
    const copy = svg.cloneNode(true);
    const from = [svg, ...svg.querySelectorAll('*')], to = [copy, ...copy.querySelectorAll('*')];
    from.forEach((n, i) => {
      const cs = getComputedStyle(n);
      for (const p of SVG_PROPS) { if (i || (p !== 'transform' && p !== 'opacity')) to[i].style.setProperty(p, cs.getPropertyValue(p)); }
    });
    const defs = document.createElementNS('http://www.w3.org/2000/svg', 'defs');
    const pending = [copy], have = new Set();
    while (pending.length) {
      for (const u of pending.pop().querySelectorAll('use')) {
        const id = (u.getAttribute('href') || u.getAttribute('xlink:href') || '').replace(/^#/, '');
        if (!id || have.has(id) || copy.querySelector(`#${CSS.escape(id)}`)) continue;
        have.add(id);
        const ref = svg.getRootNode().getElementById?.(id) || document.getElementById(id);
        if (ref) { const c = ref.cloneNode(true); defs.appendChild(c); pending.push(defs); }
      }
    }
    if (defs.childNodes.length) copy.prepend(defs);
    const r = svg.getBoundingClientRect();
    if (!copy.getAttribute('viewBox')) copy.setAttribute('viewBox', `0 0 ${r.width} ${r.height}`);
    copy.setAttribute('width', r.width);
    copy.setAttribute('height', r.height);
    return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(new XMLSerializer().serializeToString(copy));
  }

  async function readInPage(c) {
    if (c.type === 'svg') return svgFile(c.el);
    if (c.type === 'canvas') return c.el.toDataURL('image/png');
    for (const u of c.urls) {
      if (u.startsWith('data:')) return u;
      try {
        const r = await fetch(u, { credentials: u.startsWith('blob:') ? 'same-origin' : 'include' });
        if (r.ok) return await toDataUrl(await r.blob());
      } catch {}
    }
    // e.g. a blob: address the page already threw away — the decoded picture is still there
    if (c.type === 'img' && c.el.naturalWidth) return drawn(c.el, c.el.naturalWidth, c.el.naturalHeight);
    throw new Error('sem acesso');
  }

  /* ---------------- right click ---------------- */
  let picked = [];
  window.addEventListener('contextmenu', (e) => {
    if (!alive()) return;
    closePill();
    try { picked = imagesAt(e.clientX, e.clientY, e.composedPath()[0]); }
    catch (err) { picked = []; console.debug('[media downloader]', err); }
    // The page blocks the browser's menu: offer our own small button instead.
    if (e.isTrusted && picked[0]?.pill) setTimeout(() => { if (e.defaultPrevented) showPill(e.clientX, e.clientY); }, 0);
  }, true);

  let closePill = () => {};
  function showPill(x, y) {
    const host = document.createElement('div');
    host.style.cssText = 'all:initial;position:fixed;z-index:2147483647;left:0;top:0';
    const root = host.attachShadow({ mode: 'closed' });
    root.innerHTML = `<style>
      button{all:unset;box-sizing:border-box;display:block;padding:9px 14px;border-radius:12px;cursor:pointer;white-space:nowrap;background:#0b0b0b;color:#fafafa;
        border:1px solid #2a2a2a;box-shadow:0 10px 30px rgba(0,0,0,.45);font:600 13px/1.2 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
      button:hover,button:focus-visible{background:#262626}</style><button type="button">Baixar imagem em PNG</button>`;
    document.documentElement.appendChild(host);
    const b = root.querySelector('button'), r = b.getBoundingClientRect();
    // above the pointer: the site's own menu, if it has one, opens below it
    host.style.left = `${Math.max(8, Math.min(innerWidth - r.width - 8, x))}px`;
    host.style.top = `${y - r.height - 10 >= 8 ? y - r.height - 10 : Math.min(innerHeight - r.height - 8, y + 10)}px`;
    const close = () => {
      clearTimeout(timer);
      host.remove();
      window.removeEventListener('pointerdown', onDown, true);
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('scroll', close, true);
      closePill = () => {};
    };
    const onDown = (e) => { if (!e.composedPath().includes(host)) close(); };
    const onKey = (e) => { if (e.key === 'Escape') close(); };
    const timer = setTimeout(close, 8000);
    closePill = close;
    for (const ev of ['mousedown', 'mouseup', 'pointerdown', 'pointerup', 'touchstart', 'click']) host.addEventListener(ev, (e) => e.stopPropagation());
    b.addEventListener('click', (e) => {
      if (!e.isTrusted) return;
      close();
      api.runtime.sendMessage({ type: 'md:imagePng' }).catch(() => {});
    });
    window.addEventListener('pointerdown', onDown, true);
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('scroll', close, { capture: true, passive: true });
  }

  /* ---------------- notice (top frame) ---------------- */
  let notice;
  function toast(text, type) {
    if (window.MD) { window.MD.toast(text, type, type === 'ok' ? 3200 : 6000); return; }
    notice?.remove();
    const host = notice = document.createElement('div');
    host.style.cssText = 'all:initial;position:fixed;z-index:2147483647;right:20px;bottom:20px;pointer-events:none';
    const root = host.attachShadow({ mode: 'closed' });
    root.innerHTML = `<style>.t{font:500 13px/1.35 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;color:#fafafa;background:#0b0b0b;border:1px solid #262626;
      border-radius:12px;padding:11px 14px;max-width:340px;display:flex;gap:10px;box-shadow:0 10px 30px rgba(0,0,0,.35)}
      i{width:8px;height:8px;border-radius:50%;margin-top:5px;flex:0 0 auto;background:${{ ok: '#22c55e', warn: '#f59e0b' }[type] || '#ef4444'}}</style><div class="t"><i></i><span></span></div>`;
    root.querySelector('span').textContent = text;
    document.documentElement.appendChild(host);
    setTimeout(() => host.remove(), type === 'ok' ? 3200 : 6000);
  }

  api.runtime.onMessage.addListener((msg, _sender, reply) => {
    if (msg?.type === 'md:pickedImages') {
      for (const c of picked) if (c.type === 'img') c.urls = imgUrls(c.el);
      reply(picked.map(({ type, urls }) => ({ type, urls: urls.filter((u) => /^https?:/.test(u)) })));
    } else if (msg?.type === 'md:readImage') {
      const c = picked[msg.index];
      (c ? readInPage(c) : Promise.reject(new Error('sem imagem'))).then((data) => reply({ data }), (e) => reply({ error: String(e?.message || e) }));
      return true;
    } else if (msg?.type === 'md:imageRect') {
      // only the top frame knows where it is on screen
      const c = picked[msg.index];
      if (window !== top || !c?.el.isConnected) { reply(null); return false; }
      const r = c.el.getBoundingClientRect();
      const x = Math.max(0, r.left), y = Math.max(0, r.top);
      const rect = { x, y, w: Math.min(innerWidth, r.right) - x, h: Math.min(innerHeight, r.bottom) - y, vw: innerWidth };
      setTimeout(() => reply(rect.w > 1 && rect.h > 1 ? rect : null), 120); // let the menu disappear first
      return true;
    } else if (msg?.type === 'md:imageNotice') {
      toast(msg.text, msg.kind);
      reply(true);
    }
    return false;
  });
})();
