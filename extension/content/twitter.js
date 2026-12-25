// media downloader — X / Twitter
// Supports the rebuilt Tailwind front-end (no data-testid; data-engagement-action buttons) and the legacy one.
(() => {
  const { makeButton, download, observe, send, settings, pageFetch } = window.MD;
  const cache = new Map(); // tweetId -> { author, media }  (LRU, max 1500)

  window.addEventListener('message', (e) => {
    if (e.source !== window || e.data?.__mdl !== 'tw-media') return;
    for (const [id, v] of Object.entries(e.data.data || {})) {
      cache.delete(id);
      cache.set(id, v);
    }
    while (cache.size > 1500) cache.delete(cache.keys().next().value);
  });

  function variantsFromVideo(variants) {
    return (variants || [])
      .filter((v) => (v.content_type || v.type) === 'video/mp4' && (v.url || v.src))
      .map((v) => {
        const url = v.url || v.src;
        const m = url.match(/\/(\d+)x(\d+)\//);
        return { url, bitrate: v.bitrate || 0, width: m ? +m[1] : 0, height: m ? +m[2] : 0 };
      });
  }

  function toItems(media) {
    return media.map((m, i) => {
      if (m.type === 'photo') {
        const u = m.media_url_https;
        const ext = (u.match(/\.(\w+)$/) || [])[1] || 'jpg';
        const base = u.replace(/\.\w+$/, '');
        return { kind: 'image', index: i, ext, variants: [{ url: `${base}?format=${ext}&name=orig` }] };
      }
      const variants = variantsFromVideo(m.variants || m.video_info?.variants);
      return { kind: m.type === 'animated_gif' ? 'gif' : 'video', index: i, variants, duration: (m.duration || m.video_info?.duration_millis || 0) / 1000 };
    }).filter((it) => it.variants.length);
  }

  /* ---------- X's own API (Relay): tweetMediaQuery ---------- */
  // Public web-client bearer (the same one x.com ships in its bundle); auth comes from the user's cookies + ct0.
  const BEARER = 'AAAAAAAAAAAAAAAAAAAAANRILgAAAAAAnNwIzUejRCOuH5E6I8xnZz4puTs%3D1Zv7ttfk8LF81IUq16cHjhLTvJu4FA33AGWWjCpTnA';
  const FALLBACK_QID = 'rthvcL0BvHV1FNg2mgddYg';
  let qidPromise = null;

  /** Find tweetMediaQuery's persisted id in x.com's loaded bundles (ids change on deploys). */
  function discoverQueryId(force) {
    if (qidPromise && !force) return qidPromise;
    qidPromise = (async () => {
      try {
        const cached = JSON.parse(sessionStorage.getItem('mdl_tmq') || 'null');
        if (cached?.id && !force) return cached.id;
      } catch {}
      const urls = [...new Set(performance.getEntriesByType('resource').map((e) => e.name)
        .filter((n) => /abs\.twimg\.com\/.*\.js(\?|$)/.test(n)))];
      const re = /id:`([A-Za-z0-9_-]{18,26})`,metadata:\{[^}]*\},name:`tweetMediaQuery`/;
      for (const u of urls) {
        try {
          const t = await (await fetch(u)).text(); // served from the browser cache
          const m = t.match(re);
          if (m) { sessionStorage.setItem('mdl_tmq', JSON.stringify({ id: m[1] })); return m[1]; }
        } catch {}
      }
      return FALLBACK_QID;
    })();
    return qidPromise;
  }

  function mediaOf(t) {
    if (!t) return null;
    if (t.__typename === 'TweetWithVisibilityResults' && t.tweet) t = t.tweet;
    const media = t.media_entities2 || t.legacy?.extended_entities?.media || t.legacy?.entities?.media;
    const user = t.core?.user_results?.result;
    return {
      author: user?.core?.screen_name || user?.legacy?.screen_name,
      media: (media || []).map((m) => ({ type: m.type, media_url_https: m.media_url_https, variants: m.video_info?.variants, duration: m.video_info?.duration_millis }))
    };
  }

  async function apiMedia(id, retry = true) {
    const ct0 = (document.cookie.match(/(?:^|;\s*)ct0=([^;]+)/) || [])[1];
    if (!ct0) throw new Error('Faça login no X para baixar.');
    const qid = await discoverQueryId(!retry);
    const u = new URL(`https://${location.hostname.endsWith('twitter.com') ? 'api.twitter.com' : 'api.x.com'}/graphql/${qid}/tweetMediaQuery`);
    u.searchParams.set('variables', JSON.stringify({
      restId: id,
      __relay_internal__pv__xclientsfeaturesappviewerisloggedinrelayprovider: true
    }));
    const r = await pageFetch(u.href, {
      credentials: 'include',
      headers: { authorization: `Bearer ${BEARER}`, 'x-csrf-token': ct0, 'x-twitter-active-user': 'yes', 'x-twitter-auth-type': 'OAuth2Session' }
    });
    if ((r.status === 404 || r.status === 422 || r.status === 400) && retry) {
      sessionStorage.removeItem('mdl_tmq');
      return apiMedia(id, false); // query id rotated: rediscover once
    }
    if (!r.ok) throw new Error(`X respondeu ${r.status}`);
    const j = await r.json();
    const res = mediaOf(j?.data?.tweet_result_by_rest_id?.result);
    if (res?.media?.length) return res;
    // quoted post with media
    const q = j?.data?.tweet_result_by_rest_id?.result?.quoted_status_result?.result;
    return mediaOf(q);
  }

  async function resolve(id) {
    const c = cache.get(id);
    if (c?.media?.length) return c;
    try {
      const a = await apiMedia(id);
      if (a?.media?.length) { cache.set(id, a); return a; }
    } catch (e) {
      if (/login/i.test(e.message)) throw e;
      console.debug('[media downloader] X api', e);
    }
    const j = await send('md:twitterSyndication', { id }).catch(() => null);
    let src = j;
    if (!j?.mediaDetails?.length && j?.quoted_tweet?.mediaDetails?.length) src = j.quoted_tweet;
    if (!src?.mediaDetails?.length) throw new Error('Não encontrei mídia neste post (pode ser privado ou sensível — abra o post e tente de novo).');
    return {
      author: src.user?.screen_name,
      media: src.mediaDetails.map((m) => ({ type: m.type, media_url_https: m.media_url_https, variants: m.video_info?.variants, duration: m.video_info?.duration_millis }))
    };
  }

  function tweetIdOf(article) {
    const a = article.querySelector('a[id$="-time"]') ||
      article.querySelector('a[href*="/status/"] time')?.closest('a');
    const href = a?.getAttribute('href') || '';
    const id = (href.match(/\/status\/(\d+)/) || [])[1];
    if (id) return id;
    return (location.pathname.match(/\/status\/(\d+)/) || [])[1];
  }

  function photoIndexFromUrl() {
    const m = location.pathname.match(/\/photo\/(\d+)/);
    return m ? +m[1] - 1 : -1;
  }

  async function handle(btn, article) {
    const id = tweetIdOf(article);
    if (!id) throw new Error('Não consegui identificar o post.');
    const info = await resolve(id);
    let items = toItems(info.media);
    if (!items.length) throw new Error('Este post não tem mídia baixável.');
    const s = await settings();
    const pi = photoIndexFromUrl();
    if (s.carousel === 'current' && pi >= 0 && items[pi]) items = [items[pi]];
    await download(btn, { site: 'twitter', author: info.author, id, items });
  }

  const MEDIA_SEL = 'video, [data-press-control], img[src*="pbs.twimg.com/media/"], img[src*="tweet_video_thumb"], img[src*="ext_tw_video_thumb"], img[src*="amplify_video_thumb"], [data-testid="tweetPhoto"], [data-testid="videoPlayer"]';

  // Found through its reply button: X leaves role="group" out while every counter is zero (fresh comments).
  function actionBar(article) {
    for (const r of article.querySelectorAll('[data-engagement-action="reply"], [data-testid="reply"]')) {
      if (r.closest('[data-slot="embedded-tweet-frame"]')) continue;
      const bar = r.matches('[data-engagement-action]') ? r.parentElement : r.closest('[role="group"]');
      if (bar) return bar;
    }
    return null;
  }

  function scan() {
    for (const article of document.querySelectorAll('article')) {
      if (article.parentElement?.closest('article')) continue; // nested / quoted
      const bar = actionBar(article);
      if (!bar || bar.querySelector('.mdl-btn')) continue;
      if (!article.querySelector(MEDIA_SEL)) continue;

      const big = !!bar.querySelector('.x-engagement-pill.h-10') || /\/status\/\d+\/?$/.test(location.pathname) && !article.closest('[role="article"]');
      const btn = makeButton({ cls: 'mdl-x' + (big ? ' mdl-big' : ''), tip: 'Baixar mídia', onClick: (b) => handle(b, article) });
      const wrap = document.createElement('div');
      wrap.className = 'mdl-wrap @max-[290px]:hidden';
      wrap.appendChild(btn);

      // New UI: the fixed-width cluster (bookmark + share) is the last child -> put it first in that cluster.
      const cluster = bar.lastElementChild;
      if (cluster && !cluster.matches('[data-engagement-action]') && cluster.querySelector('[data-engagement-action="share"], [data-engagement-action="bookmark"]')) {
        cluster.prepend(wrap);
      } else {
        // Legacy UI: before the share/bookmark group at the end of the row
        const share = bar.querySelector('[data-testid="bookmark"]')?.closest('[role="group"] > div') || bar.lastElementChild;
        if (share) share.before(wrap); else bar.appendChild(wrap);
      }
    }
  }

  observe('twitter', scan);
})();
