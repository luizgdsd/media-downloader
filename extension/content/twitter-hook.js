// media downloader — X/Twitter page-world hook.
// Reads media info from the API responses the site already loads (no extra requests).
// Cheap: only timeline/detail GraphQL operations, text pre-check before parsing, pruned walk off the hot path.
(() => {
  if (window.__mdlHooked) return;
  window.__mdlHooked = true;

  const OPS = /\/graphql\/[^/]+\/(HomeTimeline|HomeLatestTimeline|TweetDetail|UserTweets|UserTweetsAndReplies|UserMedia|UserHighlightsTweets|SearchTimeline|Likes|Bookmarks|ListLatestTweetsTimeline|TweetResultByRestId|TweetResultsByRestIds|CommunityTweetsTimeline|ConversationTimeline)\b/;
  const idle = window.requestIdleCallback || ((fn) => setTimeout(fn, 1));

  const pending = {};
  let timer = null;
  const flush = () => {
    timer = null;
    const data = Object.assign({}, pending);
    for (const k in pending) delete pending[k];
    window.postMessage({ __mdl: 'tw-media', data }, location.origin);
  };

  function record(tweet) {
    const legacy = tweet.legacy;
    const media = tweet.media_entities2 || legacy?.extended_entities?.media || legacy?.entities?.media;
    if (!media?.length) return false;
    const user = tweet.core?.user_results?.result;
    const screen = user?.core?.screen_name || user?.legacy?.screen_name;
    pending[tweet.rest_id] = {
      author: screen,
      media: media.map((m) => ({ type: m.type, media_url_https: m.media_url_https, variants: m.video_info?.variants, duration: m.video_info?.duration_millis }))
    };
    if (!timer) timer = setTimeout(flush, 50);
    return true;
  }

  function walk(root) {
    const stack = [root];
    let n = 0;
    while (stack.length && n++ < 200000) {
      const o = stack.pop();
      if (!o || typeof o !== 'object') continue;
      if (Array.isArray(o)) { for (let i = o.length - 1; i >= 0; i--) if (o[i] && typeof o[i] === 'object') stack.push(o[i]); continue; }
      if (o.rest_id && o.legacy && typeof o.legacy === 'object') {
        record(o);
        // tweet subtree: only quoted / retweeted tweets can hold more media
        const q = o.quoted_status_result?.result;
        const rt = o.legacy.retweeted_status_result?.result;
        if (q) stack.push(q.tweet || q);
        if (rt) stack.push(rt.tweet || rt);
        continue;
      }
      for (const k in o) { const v = o[k]; if (v && typeof v === 'object') stack.push(v); }
    }
  }

  function handleText(text) {
    if (!text || text.indexOf('"media_url_https"') === -1) return;
    idle(() => { try { walk(JSON.parse(text)); } catch {} });
  }

  const XO = XMLHttpRequest.prototype.open;
  XMLHttpRequest.prototype.open = function (method, url) {
    this.__mdlUrl = String(url);
    return XO.apply(this, arguments);
  };
  const XS = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.send = function () {
    if (OPS.test(this.__mdlUrl || '')) {
      this.addEventListener('load', () => {
        try {
          if (this.responseType === '' || this.responseType === 'text') handleText(this.responseText);
          else if (this.responseType === 'json' && this.response) idle(() => walk(this.response));
        } catch {}
      });
    }
    return XS.apply(this, arguments);
  };

  const F = window.fetch;
  window.fetch = function (input) {
    const p = F.apply(this, arguments);
    try {
      const url = input instanceof Request ? input.url : String(input);
      if (OPS.test(url)) p.then((r) => r.clone().text()).then(handleText).catch(() => {});
    } catch {}
    return p;
  };
})();
