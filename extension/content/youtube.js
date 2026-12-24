// media downloader — YouTube (watch page + Shorts). Downloads go through the local helper (yt-dlp).
(() => {
  const { makeButton, download, observe } = window.MD;

  function currentVideo() {
    const u = new URL(location.href);
    if (u.pathname === '/watch' && u.searchParams.get('v')) {
      return { id: u.searchParams.get('v'), url: `https://www.youtube.com/watch?v=${u.searchParams.get('v')}` };
    }
    const s = u.pathname.match(/^\/shorts\/([\w-]{6,})/);
    if (s) return { id: s[1], url: `https://www.youtube.com/shorts/${s[1]}` };
    return null;
  }

  const title = () =>
    document.querySelector('ytd-watch-metadata h1 yt-formatted-string, h1.ytd-watch-metadata')?.textContent?.trim()
    || document.title.replace(/ - YouTube$/, '');
  const author = () =>
    document.querySelector('ytd-watch-metadata #owner #channel-name a, ytd-channel-name a')?.textContent?.trim();

  // length of the video itself (an ad playing in the same element has its own)
  function duration() {
    const p = document.querySelector(location.pathname.startsWith('/shorts/') ? '#shorts-player' : '#movie_player');
    const d = p && !p.classList.contains('ad-showing') ? p.querySelector('video')?.duration : 0;
    return Number.isFinite(d) ? d : 0;
  }

  async function handle(btn) {
    const v = currentVideo();
    if (!v) throw new Error('Abra um vídeo para baixar.');
    await download(btn, { site: 'youtube', id: v.id, title: title(), author: author(), duration: duration(), ytdlp: { url: v.url } });
  }

  let ro;
  function placeWatch() {
    if (location.pathname !== '/watch') return;
    const meta = document.querySelector('ytd-watch-flexy:not([hidden]) ytd-watch-metadata, ytd-watch-grid ytd-watch-metadata, ytd-watch-metadata');
    // First item of the horizontal button row (ytd-menu-renderer), before Like. Polymer only
    // re-stamps the children of #top-level-buttons-computed / #flexible-item-buttons, not our sibling.
    // (#actions-inner itself is a flex *column* on some layouts, which would stretch the pill.)
    const row = meta?.querySelector('#actions-inner #menu ytd-menu-renderer');
    if (!row || row.querySelector(':scope > .mdl-yt')) return;
    const btn = makeButton({ cls: 'mdl-yt', label: 'Baixar', onClick: handle });
    btn.style.flex = '0 0 auto';
    row.prepend(btn);
    // drop the label when the row gets tight
    ro?.disconnect();
    ro = new ResizeObserver(([e]) => btn.classList.toggle('mdl-compact', e.contentRect.width < 560));
    ro.observe(row);
  }

  function placeShorts() {
    if (!location.pathname.startsWith('/shorts/')) return;
    for (const bar of document.querySelectorAll('reel-action-bar-view-model')) {
      if (bar.querySelector('.mdl-short')) continue;
      const wrap = document.createElement('div');
      wrap.className = 'mdl-short mdl-wrap';
      wrap.appendChild(makeButton({ cls: 'mdl-yts', onClick: handle }));
      const label = document.createElement('span');
      label.textContent = 'Baixar';
      wrap.appendChild(label);
      // before Share (or before the last item: the sound/pivot thumbnail)
      const items = [...bar.children];
      const share = items.find((n) => /share|compartilhar/i.test(n.textContent || '') || n.querySelector('[aria-label*="hare"], [aria-label*="ompartilhar"]'));
      (share || items[items.length - 1] || null) ? bar.insertBefore(wrap, share || items[items.length - 1]) : bar.appendChild(wrap);
    }
  }

  const watcher = observe('youtube', () => { placeWatch(); placeShorts(); });
  document.addEventListener('yt-navigate-finish', () => watcher.kick(true));
})();
