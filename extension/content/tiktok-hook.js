// media downloader — TikTok page-world bridge.
// Zero background cost: does nothing until the content script asks (on click). Then it reads the post
// object React already holds for the clicked action bar (works in every layout: feed, floating bar,
// video page, modal) and answers with the few fields we need.
(() => {
  if (window.__mdlTT) return;
  window.__mdlTT = true;

  const isItem = (it) => it && typeof it === 'object' && typeof it.id === 'string' && /^\d{6,}$/.test(it.id) && (it.video || it.imagePost);
  // Restricted posts ("log in for access") first arrive as a stub with an empty video: {}
  const hasMedia = (it) => !!(it.imagePost?.images?.length || it.video?.bitrateInfo?.length || it.video?.playAddr);

  function itemFrom(el) {
    let stub = null;
    for (let n = el, up = 0; n && up < 8; n = n.parentElement, up++) {
      let key = null;
      for (const k in n) if (k.startsWith('__reactFiber$')) { key = k; break; }
      if (!key) continue;
      let f = n[key];
      for (let d = 0; f && d < 80; d++, f = f.return) {
        const p = f.memoizedProps;
        if (!p || typeof p !== 'object') continue;
        for (const c of [p.item, p.itemStruct, p.itemInfo?.itemStruct, p.data, p.video && p.video.id && p]) {
          if (!isItem(c) || (stub && c.id !== stub.id)) continue;
          if (hasMedia(c)) return c;
          stub = stub || c;
        }
      }
      return stub;
    }
    return stub;
  }

  function pickUrl(list, prefer) {
    const l = (list || []).filter((u) => typeof u === 'string' && u);
    return l.find((u) => prefer.test(u)) || l[0] || null;
  }

  function slim(it) {
    if (!it) return null;
    const author = typeof it.author === 'object' ? it.author?.uniqueId : it.author;
    const images = (it.imagePost?.images || []).map((im) => ({
      url: pickUrl(im.imageURL?.urlList || im.displayImage?.urlList, /\.jpe?g|jpeg/i),
      width: im.imageWidth || 0, height: im.imageHeight || 0
    })).filter((x) => x.url);
    const v = it.video || {};
    const variants = [];
    for (const b of v.bitrateInfo || []) {
      const u = pickUrl(b.PlayAddr?.UrlList, /./);
      const alt = (b.PlayAddr?.UrlList || []).filter((x) => typeof x === 'string' && x && x !== u).slice(0, 3);
      if (u) variants.push({ url: u, alt, height: Math.min(b.PlayAddr?.Height || 0, b.PlayAddr?.Width || 0) || b.PlayAddr?.Height || 0, bitrate: b.Bitrate || 0, codec: typeof b.CodecType === 'string' ? b.CodecType : '' });
    }
    if (typeof v.playAddr === 'string' && v.playAddr) variants.push({ url: v.playAddr, height: Math.min(v.height || 0, v.width || 0), bitrate: v.bitrate || 0 });
    return { id: it.id, author, desc: (it.desc || '').slice(0, 300), images, variants, duration: v.duration || 0, restricted: !!it.isContentClassified };
  }

  window.addEventListener('message', (e) => {
    if (e.source !== window || e.data?.__mdl !== 'tt-q' || typeof e.data.q !== 'string') return;
    const el = document.querySelector(`[data-mdl-q="${CSS.escape(e.data.q)}"]`);
    let item = null;
    try { item = el ? slim(itemFrom(el)) : null; } catch { item = null; }
    el?.removeAttribute('data-mdl-q');
    window.postMessage({ __mdl: 'tt-a', q: e.data.q, item }, location.origin);
  });
})();
