// media downloader — Reddit (new "shreddit" UI and old.reddit.com)
(() => {
  const { makeButton, download, observe, send, pageFetch, styleShadow } = window.MD;

  async function postData(permalink) {
    const url = new URL(permalink.replace(/\/?$/, '/') + '.json', location.origin);
    url.searchParams.set('raw_json', '1');
    const r = await pageFetch(url.href, { credentials: 'include' });
    if (!r.ok) throw new Error(`Reddit respondeu ${r.status}`);
    const j = await r.json();
    const d = j?.[0]?.data?.children?.[0]?.data;
    if (!d) throw new Error('Post não encontrado.');
    return d.crosspost_parent_list?.[0] || d;
  }

  function galleryItems(d) {
    const mm = d.media_metadata || {};
    const order = d.gallery_data?.items || Object.keys(mm).map((k) => ({ media_id: k }));
    return order.map((g, i) => {
      const m = mm[g.media_id];
      if (!m || m.status !== 'valid' || !m.s) return null;
      if (m.e === 'AnimatedImage') {
        if (m.s.mp4) return { kind: 'gif', index: i, variants: [{ url: m.s.mp4, width: m.s.x, height: m.s.y }] };
        return { kind: 'gif-file', index: i, variants: [{ url: m.s.gif }] };
      }
      if (!m.m && m.s.u) return { kind: 'image', index: i, variants: [{ url: m.s.u, width: m.s.x, height: m.s.y }] };
      const ext = ((m.m || 'image/jpg').split('/')[1] || 'jpg').replace('jpeg', 'jpg');
      // i.redd.it original first; preview URL kept as fallback variant info
      return { kind: 'image', index: i, ext, variants: [{ url: `https://i.redd.it/${g.media_id}.${ext}`, width: m.s.x, height: m.s.y }] };
    }).filter(Boolean);
  }

  async function buildPayload(d) {
    const base = { site: 'reddit', author: d.author, id: d.id, title: d.title };
    if (d.is_gallery && d.media_metadata) return { ...base, items: galleryItems(d) };

    const rv = d.secure_media?.reddit_video || d.media?.reddit_video || d.preview?.reddit_video_preview;
    if (rv) {
      let variants = [];
      let hasAudio = !!rv.has_audio && !rv.is_gif;
      if (rv.dash_url) {
        try {
          const dash = await send('md:redditDash', { url: rv.dash_url });
          variants = dash.video;
          hasAudio = hasAudio && !!dash.audio;
        } catch {}
      }
      if (!variants.length && rv.fallback_url) variants = [{ url: rv.fallback_url, height: rv.height, width: rv.width }];
      const isGif = !!rv.is_gif || (!hasAudio && d.preview?.reddit_video_preview === rv);
      const item = { kind: isGif ? 'gif' : 'video', variants, duration: rv.duration };
      if (hasAudio && d.permalink) {
        return { ...base, ytdlp: { url: `https://www.reddit.com${d.permalink}` }, fallbackItems: [item] };
      }
      return { ...base, items: [item] };
    }

    const url = d.url_overridden_by_dest || d.url || '';
    if (/\.gifv$/i.test(url)) return { ...base, items: [{ kind: 'gif', variants: [{ url: url.replace(/\.gifv$/i, '.mp4') }] }] };
    if (/\.gif(\?|$)/i.test(url)) {
      const mp4 = d.preview?.images?.[0]?.variants?.mp4?.source?.url;
      return { ...base, items: [{ kind: 'gif-file', variants: [{ url }] , altMp4: mp4 }] };
    }
    if (/\.(jpe?g|png|webp)(\?|$)/i.test(url) || d.post_hint === 'image') {
      const src = d.preview?.images?.[0]?.source;
      return { ...base, items: [{ kind: 'image', variants: [{ url, width: src?.width, height: src?.height }] }] };
    }
    const mp4 = d.preview?.images?.[0]?.variants?.mp4?.source?.url;
    if (mp4) return { ...base, items: [{ kind: 'gif', variants: [{ url: mp4 }] }] };
    const img = d.preview?.images?.[0]?.source?.url;
    if (img) return { ...base, items: [{ kind: 'image', variants: [{ url: img }] }] };
    throw new Error('Este post não tem mídia do Reddit para baixar.');
  }

  async function handle(btn, permalink) {
    if (!permalink) throw new Error('Não consegui identificar o post.');
    const d = await postData(permalink);
    const payload = await buildPayload(d);
    await download(btn, payload);
  }

  const permalinkOf = (post) => post.getAttribute('permalink') ||
    (post.id?.startsWith('t3_') ? `/comments/${post.id.slice(3)}/` : null);

  function isMediaPost(post) {
    const type = post.getAttribute('post-type') || '';
    return /image|video|gallery|gif/i.test(type) || !!post.querySelector(':scope > [slot="post-media-container"]');
  }

  function placeNew() {
    for (const post of document.querySelectorAll('shreddit-post')) {
      if (!isMediaPost(post)) continue;
      const sr = post.shadowRoot;
      // Preferred: the action row (votes / comments / share) inside the open shadow root.
      const row = sr && (sr.querySelector('.shreddit-post-container') ||
        sr.querySelector('div.flex.flex-row.items-center.flex-nowrap'));
      if (row) {
        post.querySelector(':scope > .mdl-bar')?.remove();
        if (row.querySelector('.mdl-btn')) continue;
        styleShadow(sr);
        const btn = makeButton({ cls: 'mdl-rd', label: 'Baixar', onClick: (b) => handle(b, permalinkOf(post)) });
        // right edge of the action row (row is a flex row: auto margin pushes it to the end)
        btn.style.marginLeft = 'auto';
        row.appendChild(btn);
        // if the row only hugs its content, let it span the post so the button reaches the right edge
        requestAnimationFrame(() => {
          const pr = post.getBoundingClientRect(), br = btn.getBoundingClientRect();
          if (br.width && pr.right - br.right > 48) { row.style.flex = '1 1 auto'; row.style.width = '100%'; }
        });
        continue;
      }
      // Fallback: under the media, above Reddit's full-card link overlay.
      if (post.querySelector(':scope > .mdl-bar')) continue;
      const media = post.querySelector(':scope > [slot="post-media-container"]');
      const bar = document.createElement('div');
      bar.className = 'mdl-bar';
      bar.style.cssText = 'position:relative;z-index:5';
      bar.setAttribute('slot', media ? 'post-media-container' : 'credit-bar');
      bar.appendChild(makeButton({ cls: 'mdl-rd', label: 'Baixar', onClick: (b) => handle(b, permalinkOf(post)) }));
      if (media) media.after(bar); else post.appendChild(bar);
    }
  }

  const OLD_MEDIA = /(^|\.)(i\.redd\.it|v\.redd\.it|imgur\.com|reddit\.com|redgifs\.com)$/i;
  function placeOld() {
    for (const thing of document.querySelectorAll('.thing.link[data-permalink]')) {
      const ul = thing.querySelector(':scope > .entry .flat-list.buttons') || thing.querySelector('.flat-list.buttons');
      if (!ul || ul.querySelector('.mdl-btn')) continue;
      const domain = thing.dataset.domain || '';
      if (!OLD_MEDIA.test(domain) && !thing.dataset.isGallery) continue;
      const li = document.createElement('li');
      li.appendChild(makeButton({ cls: 'mdl-old', label: 'baixar', onClick: (b) => handle(b, thing.dataset.permalink) }));
      ul.appendChild(li);
    }
  }

  observe('reddit', () => {
    placeNew();
    placeOld();
  });
})();
