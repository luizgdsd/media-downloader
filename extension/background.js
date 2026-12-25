// media downloader — background (Chromium service worker / Firefox event page)
import { api, getSettings, setSettings, NATIVE_HOST, UPDATE_REPO, IS_FIREFOX } from './shared/settings.js';
import * as media from './shared/media-worker.js';

const HAS_DOM = typeof document !== 'undefined'; // true on Firefox event page

/* ------------------------------------------------------------------ */
/* Install / onboarding                                                */
/* ------------------------------------------------------------------ */
api.runtime.onInstalled.addListener(async (details) => {
  if (details.reason === 'install') {
    api.tabs.create({ url: api.runtime.getURL('welcome/welcome.html') });
  }
  scheduleAlarms();
  if (details.reason === 'update') {
    const v = api.runtime.getManifest().version;
    if (details.previousVersion && details.previousVersion !== v) notify('media downloader atualizado', `Agora na versão ${v}.`);
  }
  try {
    await api.contextMenus.removeAll();
    api.contextMenus.create({
      id: 'md-download',
      title: 'Baixar com media downloader',
      contexts: ['video', 'audio']
    });
    // Everywhere on the page, not just where the browser sees an image: that is the point (see image-menu.js)
    api.contextMenus.create({
      id: 'md-png',
      title: 'Baixar imagem em PNG',
      contexts: ['image', 'page', 'frame', 'link', 'selection', 'editable'],
      documentUrlPatterns: ['http://*/*', 'https://*/*', 'file://*/*']
    });
  } catch (e) { console.warn(e); }
});

/* ------------------------------------------------------------------ */
/* Tabs that were already open when the extension (re)loaded            */
/* ------------------------------------------------------------------ */
// After an update the content scripts in open tabs are cut off: new posts get no button until the page
// is refreshed. Firefox restarts them by itself; Chromium doesn't, so we do it.
// storage.session is emptied on every (re)load, so this runs once per load, not per worker start.
async function reviveOpenTabs() {
  if (!api.scripting || !api.storage.session) return;
  const { mdRevived } = await api.storage.session.get('mdRevived');
  if (mdRevived) return;
  await api.storage.session.set({ mdRevived: true });
  for (const cs of api.runtime.getManifest().content_scripts) {
    if (cs.world === 'MAIN') continue; // page hooks don't depend on the extension and are still running
    if (cs.all_frames) { // self-contained and leaves nothing on the page; guards itself against running twice
      for (const { id: tabId } of await api.tabs.query({ url: ['http://*/*', 'https://*/*'], discarded: false })) {
        api.scripting.executeScript({ target: { tabId, allFrames: true }, files: cs.js }).catch(() => {});
      }
      continue;
    }
    const tabs = await api.tabs.query({ url: cs.matches, discarded: false });
    for (const { id: tabId } of tabs) reviveTab(tabId, cs.js).catch((e) => console.debug('[media downloader] revive', e));
  }
}
async function reviveTab(tabId, files) {
  const [probe] = await api.scripting.executeScript({
    target: { tabId },
    func: () => {
      if (window.MD) return true; // running normally
      // buttons left behind by the old copy no longer work: drop them so new ones take their place
      const roots = [document, ...[...document.querySelectorAll('shreddit-post')].map((p) => p.shadowRoot).filter(Boolean)];
      for (const r of roots) r.querySelectorAll('.mdl-wrap, .mdl-bar, .mdl-btn, #mdl-style, #mdl-toast-host, #mdl-menu-host').forEach((n) => n.remove());
      return false;
    }
  });
  if (!probe?.result) await api.scripting.executeScript({ target: { tabId }, files });
}
reviveOpenTabs().catch((e) => console.warn(e));

/* ------------------------------------------------------------------ */
/* Helper (native messaging: yt-dlp + ffmpeg)                          */
/* ------------------------------------------------------------------ */
let helperCache = { at: 0, value: null };

async function helperStatus(force = false) {
  // Positive answers are cached for 15 min in storage.session (survives service-worker restarts, so
  // opening the popup doesn't launch PowerShell every time). Negative answers are never cached, so a
  // fresh install is detected immediately. "Verificar" / the setup wizard pass force=true.
  const TTL = 15 * 60 * 1000;
  if (!force && helperCache.value?.ok && Date.now() - helperCache.at < TTL) return helperCache.value;
  if (!force) {
    try {
      const { mdHelper } = await (api.storage.session || api.storage.local).get('mdHelper');
      if (mdHelper?.value?.ok && Date.now() - mdHelper.at < TTL) { helperCache = mdHelper; return mdHelper.value; }
    } catch {}
  }
  if (helperInflight) return helperInflight; // don't stack 2-second pings
  helperInflight = pingHelper().finally(() => { helperInflight = null; });
  return helperInflight;
}

let helperInflight = null;
async function pingHelper() {
  let value;
  try {
    const r = await api.runtime.sendNativeMessage(NATIVE_HOST, { type: 'ping' });
    value = { ok: !!r?.ok, ytdlp: r?.ytdlp || null, ffmpeg: !!r?.ffmpeg, js: r?.js || null, version: r?.version };
  } catch (e) {
    value = { ok: false, error: String(e?.message || e) };
  }
  helperCache = { at: Date.now(), value };
  try { await (api.storage.session || api.storage.local).set({ mdHelper: value.ok ? helperCache : null }); } catch {}
  return value;
}

function helperOnce(msg) {
  return api.runtime.sendNativeMessage(NATIVE_HOST, msg);
}

function helperJob(msg, onProgress) {
  return new Promise((resolve, reject) => {
    let port;
    try { port = api.runtime.connectNative(NATIVE_HOST); }
    catch (e) { reject(e); return; }
    let finished = false;
    port.onMessage.addListener((m) => {
      if (m.type === 'progress') onProgress?.(m);
      else if (m.type === 'done') { finished = true; resolve(m); port.disconnect(); }
      else if (m.type === 'error') { finished = true; reject(new Error(m.message || 'erro no helper')); port.disconnect(); }
    });
    port.onDisconnect.addListener(() => {
      if (!finished) reject(new Error(api.runtime.lastError?.message || 'O helper fechou a conexão.'));
    });
    port.postMessage(msg);
  });
}

/* ------------------------------------------------------------------ */
/* Media worker (PNG / GIF conversion). Firefox: runs here. Chromium:   */
/* runs in an offscreen document (service workers have no DOM).        */
/* ------------------------------------------------------------------ */
let creatingOffscreen = null;
async function ensureOffscreen() {
  const url = api.runtime.getURL('offscreen/offscreen.html');
  if (api.runtime.getContexts) {
    const ctx = await api.runtime.getContexts({ contextTypes: ['OFFSCREEN_DOCUMENT'], documentUrls: [url] });
    if (ctx.length) return;
  }
  if (!creatingOffscreen) {
    creatingOffscreen = api.offscreen.createDocument({
      url,
      reasons: ['BLOBS'],
      justification: 'Converter imagens para PNG e vídeos curtos para GIF antes de salvar.'
    }).catch((e) => { if (!String(e).includes('single offscreen')) throw e; })
      .finally(() => { creatingOffscreen = null; });
  }
  await creatingOffscreen;
}

const workerProgress = new Map(); // key -> callback
async function worker(op, data, onProgress) {
  if (HAS_DOM) return media[op](data, onProgress);
  await ensureOffscreen();
  const key = crypto.randomUUID();
  if (onProgress) workerProgress.set(key, onProgress);
  try {
    const r = await api.runtime.sendMessage({ target: 'md-offscreen', op, data, key });
    if (r?.error) throw new Error(r.error);
    return r;
  } finally { workerProgress.delete(key); }
}
api.runtime.onMessage.addListener((msg) => {
  if (msg?.type === 'md:workerProgress') workerProgress.get(msg.key)?.(msg.pct);
  return false;
});

/* ------------------------------------------------------------------ */
/* Helpers                                                             */
/* ------------------------------------------------------------------ */
const SITE_LABEL = { instagram: 'instagram', twitter: 'x', reddit: 'reddit', youtube: 'youtube', tiktok: 'tiktok', web: 'web' };

function sanitize(s, max = 120) {
  return String(s ?? '')
    .replace(/[\\/:*?"<>|\u0000-\u001f]+/g, '_')
    .replace(/\s+/g, ' ')
    .replace(/^[.\s]+|[.\s]+$/g, '')
    .slice(0, max) || 'media';
}

function buildName(settings, meta, index, total) {
  const date = new Date().toISOString().slice(0, 10);
  let name = settings.filenamePattern || '{site}_{author}_{id}';
  const map = {
    site: SITE_LABEL[meta.site] || meta.site || 'web',
    author: meta.author || 'unknown',
    id: meta.id || Date.now().toString(36),
    title: meta.title || '',
    date,
    index: String(index + 1)
  };
  name = name.replace(/\{(\w+)\}/g, (_, k) => map[k] ?? '');
  name = name.replace(/_+/g, '_').replace(/^_|_$/g, '');
  if (total > 1 && !/\{index\}/.test(settings.filenamePattern)) name += `_${index + 1}`;
  return sanitize(name);
}

function relDir(settings, site) {
  const parts = [];
  if (settings.subfolder) parts.push(sanitize(settings.subfolder, 60));
  if (settings.bySite) parts.push(SITE_LABEL[site] || site || 'web');
  return parts.join('/');
}

function qualityCap(settings) {
  return settings.videoQuality === 'max' ? Infinity : parseInt(settings.videoQuality, 10);
}

function pickVariant(variants, cap) {
  if (!variants?.length) return null;
  const score = (v) => (v.height || 0) * 1e7 + (v.width || 0) * 1e3 + (v.bitrate || 0) / 1e3;
  const sorted = [...variants].sort((a, b) => score(b) - score(a));
  if (cap === Infinity) return sorted[0];
  const within = sorted.filter((v) => !v.height || Math.min(v.height, v.width || v.height) <= cap);
  return within[0] || sorted[sorted.length - 1];
}

function extFromUrl(url, fallback) {
  try {
    const u = new URL(url);
    const fmt = u.searchParams.get('format');
    if (fmt) return fmt.toLowerCase();
    const m = u.pathname.match(/\.([a-z0-9]{2,5})$/i);
    // only real media extensions (TikTok CDN paths can end in "~tplv-...-origin.image")
    if (m && /^(jpe?g|png|gif|webp|avif|heic|bmp|mp4|m4v|mov|webm|mkv|m4a|mp3|ogg|wav)$/i.test(m[1])) return m[1].toLowerCase();
  } catch {}
  return fallback;
}

// History writes are serialized so parallel downloads never overwrite each other's entries.
let historyQueue = Promise.resolve();
function withHistory(fn) {
  historyQueue = historyQueue.then(async () => {
    const { history = [] } = await api.storage.local.get('history');
    if (fn(history) !== false) await api.storage.local.set({ history: history.slice(0, 60) });
  }).catch((e) => console.warn(e));
  return historyQueue;
}

function addHistory(entry) {
  return withHistory((h) => { h.unshift({ time: Date.now(), ...entry }); });
}

function updateHistory(match, patch) {
  return withHistory((history) => {
    const h = history.find(match);
    if (!h) return false;
    Object.assign(h, patch);
  });
}

function notify(title, message) {
  getSettings().then((s) => {
    if (!s.notify) return;
    api.notifications.create({
      type: 'basic',
      iconUrl: api.runtime.getURL('icons/icon128.png'),
      title, message
    });
  });
}

function sendProgress(tabId, jobId, pct, text) {
  if (tabId == null) return;
  api.tabs.sendMessage(tabId, { type: 'md:progress', jobId, pct, text }).catch(() => {});
}

/* ------------------------------------------------------------------ */
/* Auto-update (GitHub Releases) + yt-dlp updates                      */
/* ------------------------------------------------------------------ */
function scheduleAlarms() {
  try {
    api.alarms.create('md-update', { delayInMinutes: 2, periodInMinutes: 360 });      // every 6 h
    api.alarms.create('md-ytdlp', { delayInMinutes: 10, periodInMinutes: 60 * 24 * 7 }); // weekly
  } catch (e) { console.warn(e); }
}
api.runtime.onStartup?.addListener(scheduleAlarms);

// After a self-update + reload: if we're still on the old version, the browser loaded the extension
// from a folder the helper couldn't update — say so instead of failing silently.
api.storage.local.get('mdExpectVersion').then(async ({ mdExpectVersion: want }) => {
  if (!want) return;
  await api.storage.local.remove('mdExpectVersion');
  const now = api.runtime.getManifest().version;
  if (isNewer(want, now)) {
    notify('media downloader não atualizou', `Continua na ${now}. Baixe a versão ${want} no GitHub (media-downloader-extensao.zip) e troque a pasta da extensão.`);
  }
}).catch(() => {});

function isNewer(a, b) {
  const pa = String(a).split('.').map(Number), pb = String(b).split('.').map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const x = pa[i] || 0, y = pb[i] || 0;
    if (x !== y) return x > y;
  }
  return false;
}

async function checkForUpdate({ manual = false } = {}) {
  const current = api.runtime.getManifest().version;
  const r = await fetch(`https://api.github.com/repos/${UPDATE_REPO}/releases/latest`, {
    headers: { Accept: 'application/vnd.github+json' }, cache: 'no-store'
  });
  if (r.status === 404) {
    const info = { current, latest: current, available: false, checkedAt: Date.now() };
    await api.storage.local.set({ mdUpdate: info });
    return info;
  }
  if (!r.ok) throw new Error(`GitHub respondeu ${r.status}`);
  const j = await r.json();
  const latest = String(j.tag_name || '').replace(/^v/i, '');
  const asset = (j.assets || []).find((a) => /^media-downloader-v?[\d.]+\.zip$/i.test(a.name));
  const info = {
    current, latest, available: isNewer(latest, current) && !!asset,
    url: asset?.browser_download_url || null, page: j.html_url, notes: (j.body || '').slice(0, 600),
    checkedAt: Date.now()
  };
  await api.storage.local.set({ mdUpdate: info });
  if (info.available && !manual) {
    const s = await getSettings();
    if (s.autoUpdate && !IS_FIREFOX) applyUpdate(info).catch((e) => console.warn('auto-update', e));
    else notify('Nova versão do media downloader', `Versão ${latest} disponível. Abra a extensão para atualizar.`);
  }
  return info;
}

let updating = false;
async function applyUpdate(info) {
  if (updating) return { ok: false, busy: true };
  if (!info?.url) throw new Error('Nenhuma atualização disponível.');
  // don't reload in the middle of a download
  if (Object.keys(await getActiveJobs()).length || blobForDownload.size) {
    setTimeout(() => applyUpdate(info).catch(() => {}), 5 * 60 * 1000);
    return { ok: false, postponed: true };
  }
  updating = true;
  try {
    const r = await helperOnce({ type: 'update', url: info.url, version: info.latest });
    if (!r?.ok) throw new Error(r?.message || 'O helper não conseguiu atualizar.');
    await api.storage.local.set({ mdUpdate: { ...info, available: false, current: info.latest }, mdExpectVersion: info.latest });
    // reload from disk with the new files (keeps settings and history)
    setTimeout(() => api.runtime.reload(), 400);
    return { ok: true, version: info.latest };
  } catch (e) {
    const hs = await helperStatus().catch(() => ({ ok: false }));
    if (!hs.ok) throw new Error('Para atualizar sozinho, a extensão precisa do helper instalado.');
    throw e;
  } finally {
    updating = false;
  }
}

api.alarms?.onAlarm.addListener(async (a) => {
  if (a.name === 'md-update') checkForUpdate().catch((e) => console.warn('update check', e));
  if (a.name === 'md-ytdlp') {
    const hs = await helperStatus().catch(() => ({ ok: false }));
    if (hs.ok) helperOnce({ type: 'update-ytdlp' }).then(() => { helperCache = { at: 0, value: null }; }).catch(() => {});
  }
});

/* ------------------------------------------------------------------ */
/* Detached helper jobs (YouTube / Reddit with audio)                  */
/* ------------------------------------------------------------------ */
const sessionStore = api.storage.session || api.storage.local;
let polling = false;

async function getActiveJobs() {
  const { mdActiveJobs = {} } = await sessionStore.get('mdActiveJobs');
  return mdActiveJobs;
}
async function setActiveJobs(jobs) { await sessionStore.set({ mdActiveJobs: jobs }); }

async function trackHelperJob(job) {
  const jobs = await getActiveJobs();
  jobs[job.helperId] = job;
  await setActiveJobs(jobs);
  watchJob(job);
}

// One native port per download: a single helper process tails the job's status and pushes changes.
// If the port drops (service worker restart, helper crash) we fall back to light polling.
const watching = new Set();
function watchJob(job) {
  if (watching.has(job.helperId)) return;
  watching.add(job.helperId);
  let port, ended = false;
  const end = async (ok, info) => {
    if (ended) return;
    ended = true;
    watching.delete(job.helperId);
    const jobs = await getActiveJobs();
    delete jobs[job.helperId];
    await setActiveJobs(jobs);
    finishJob(job, ok, info);
    try { port?.disconnect(); } catch {}
  };
  try { port = api.runtime.connectNative(NATIVE_HOST); }
  catch { watching.delete(job.helperId); pollJobs(); return; }
  port.onMessage.addListener((m) => {
    if (m.type === 'progress') sendProgress(job.tabId, job.jobId, m.pct ?? null);
    else if (m.type === 'done') end(true, { file: m.file });
    else if (m.type === 'error') end(false, { error: m.message });
  });
  port.onDisconnect.addListener(() => {
    if (ended) return;
    watching.delete(job.helperId);
    setTimeout(pollJobs, 3000); // job keeps running in its own process; check on it gently
  });
  port.postMessage({ type: 'watch', jobId: job.helperId });
}

// yt-dlp's login errors are long, in English and suggest command-line flags
function friendlyError(msg) {
  const m = String(msg || '');
  if (/^\[TikTok\]/i.test(m) && /log ?in|logged[- ]in|--cookies/i.test(m)) {
    return 'O TikTok só mostra este vídeo para quem está logado. Entre na sua conta neste navegador, recarregue a página e baixe de novo.';
  }
  return m;
}

function finishJob(job, ok, info) {
  if (!ok) info = { ...info, error: friendlyError(info.error) };
  if (job.tabId != null) {
    api.tabs.sendMessage(job.tabId, { type: 'md:jobDone', jobId: job.jobId, ok, error: info.error, file: info.file }).catch(() => {});
  }
  if (ok) {
    updateHistory((h) => h.jobId === job.jobId, { status: 'concluído', name: info.file?.split(/[\\/]/).pop() || job.title, path: info.file });
  } else {
    updateHistory((h) => h.jobId === job.jobId, { status: 'erro', error: info.error });
    notify('media downloader', `Falha no download: ${info.error}`);
  }
}

async function pollJobs() {
  if (polling) return;
  polling = true;
  try {
    for (;;) {
      const jobs = await getActiveJobs();
      const ids = Object.keys(jobs);
      if (!ids.length) break;
      for (const id of ids) {
        const job = jobs[id];
        if (watching.has(id)) continue; // a live watcher handles it
        let st;
        try { st = await helperOnce({ type: 'status', jobId: id }); }
        catch (e) { st = { state: 'running' }; }
        if (st.state === 'running') {
          sendProgress(job.tabId, job.jobId, st.pct ?? null);
          // never got a heartbeat from the runner -> it didn't start
          if (!st.pct && Date.now() - job.startedAt > 120000 && !job.seenProgress) {
            st = { state: 'error', message: 'O download não começou (verifique sua conexão ou atualize o helper).' };
          } else if (st.pct) job.seenProgress = true;
        }
        if (st.state === 'done' || st.state === 'error') {
          delete jobs[id];
          finishJob(job, st.state === 'done', { file: st.file, error: st.message });
        }
      }
      await setActiveJobs(jobs);
      // try to re-attach a watcher (cheap) instead of polling forever
      for (const id of Object.keys(jobs)) if (!watching.has(id)) { watchJob(jobs[id]); }
      if (Object.keys(jobs).every((id) => watching.has(id))) break;
      await new Promise((r) => setTimeout(r, 5000));
    }
  } finally {
    polling = false;
  }
}
// Resume tracking if the service worker was restarted mid-download.
getActiveJobs().then((jobs) => { for (const j of Object.values(jobs)) watchJob(j); }).catch(() => {});

/* ------------------------------------------------------------------ */
/* Download pipeline                                                   */
/* ------------------------------------------------------------------ */
const blobForDownload = new Map(); // downloadId -> blobUrl (to revoke)

async function browserDownload(settings, url, filename, meta) {
  const downloadId = await api.downloads.download({
    url,
    filename,
    saveAs: settings.destMode === 'ask',
    conflictAction: 'uniquify'
  });
  ourDownloads.add(downloadId);
  await addHistory({ site: meta.site, name: filename.split('/').pop(), status: 'baixando', downloadId, pageUrl: meta.pageUrl });
  return downloadId;
}

// For a GIF there is no point in decoding 4K: smallest H.264 rendition with at least 540 px on its short side.
function gifSource(variants) {
  const avc = variants.filter((v) => /264|avc/i.test(v.codec || ''));
  const list = avc.length ? avc : variants;
  const side = (v) => Math.min(v.height || 0, v.width || v.height || 0);
  const enough = list.filter((v) => side(v) >= 540).sort((a, b) => side(a) - side(b) || (b.bitrate || 0) - (a.bitrate || 0));
  return enough[0] || pickVariant(list, Infinity);
}

/** Decide output format for an item. `format` ('video' | 'gif') is what the user chose on the page. */
function plan(settings, item, format) {
  const cap = qualityCap(settings);
  if (item.kind === 'image') {
    const v = pickVariant(item.variants, Infinity); // images: always the original/maximum
    const ext = item.ext || extFromUrl(v.url, 'jpg');
    if (ext === 'gif') return { url: v.url, ext: 'gif', convert: null };
    if (settings.imageFormat === 'png' && ext !== 'png') return { url: v.url, ext: 'png', convert: 'png' };
    return { url: v.url, ext, convert: null };
  }
  if (item.kind === 'gif-file') {
    if (format === 'video' && item.altMp4) return { url: item.altMp4, ext: 'mp4', convert: null };
    const v = pickVariant(item.variants, Infinity);
    return { url: v.url, ext: 'gif', convert: null };
  }
  if (item.kind === 'gif') {
    const v = pickVariant(item.variants, Infinity); // GIFs: always maximum
    if (format === 'gif') return { url: v.url, ext: 'gif', convert: 'gif' };
    return { url: v.url, ext: 'mp4', convert: null };
  }
  // video
  if (format === 'gif') return { url: gifSource(item.variants).url, ext: 'gif', convert: 'gif', video: true };
  const v = pickVariant(item.variants, cap);
  return { url: v.url, ext: item.ext || 'mp4', convert: null, height: v.height };
}

async function downloadPayload(payload, sender) {
  const settings = await getSettings();
  const tabId = sender?.tab?.id;
  const meta = { site: payload.site, author: payload.author, id: payload.id, title: payload.title, pageUrl: payload.pageUrl || sender?.tab?.url };
  const jobId = payload.jobId;

  if (payload.format === 'gif' && payload.ytdlp) return downloadGif(settings, payload, meta, tabId);

  // 0) TikTok: the page already holds every no-watermark rendition (same set yt-dlp chooses from).
  //    Downloading it directly takes ~1-2 s instead of starting the helper + yt-dlp.
  if (payload.ytdlp && payload.direct && payload.fallbackItems?.length) {
    try {
      const items = await directItems(settings, payload.fallbackItems);
      if (items) return await downloadItems(settings, { ...payload, items }, meta, tabId);
    } catch (e) { console.warn('direct download failed, using the helper', e); }
    // restricted post: yt-dlp isn't logged in and would only answer "Log in for access"
    if (payload.restricted) throw new Error('O TikTok recusou o download deste vídeo restrito. Confira se você está logado no TikTok, recarregue a página e tente de novo.');
  }

  // 1) Jobs that require yt-dlp (YouTube, Reddit videos with audio, ...)
  if (payload.ytdlp) {
    const outDir = settings.destMode === 'custom' && settings.customPath ? settings.customPath : null;
    // Start straight away (one helper launch instead of ping + start); fall back only if it fails.
    let r = null;
    try {
      r = await helperOnce({
        type: 'ytdlp', url: payload.ytdlp.url, quality: settings.videoQuality, codec: settings.codec,
        outDir, subDir: relDir(settings, meta.site)
      });
    } catch { r = null; }
    if (r?.ok && r.jobId) {
      helperCache = { at: Date.now(), value: { ok: true } };
      await addHistory({ site: meta.site, name: payload.title || payload.ytdlp.url, status: 'baixando', jobId, pageUrl: meta.pageUrl });
      await trackHelperJob({ helperId: r.jobId, jobId, tabId, title: payload.title, startedAt: Date.now() });
      return { ok: true, started: true };
    }
    if (r && r.message) throw new Error(r.message);
    // helper not installed / not reachable
    if (payload.fallbackItems?.length) {
      // degrade gracefully (e.g. Reddit video without audio)
      const res = await downloadItems(settings, { ...payload, items: payload.fallbackItems }, meta, tabId);
      return { ...res, warning: payload.fallbackWarning || 'Helper não instalado: vídeo salvo sem áudio. Instale o helper para áudio + máxima qualidade.' };
    }
    api.tabs.create({ url: api.runtime.getURL('welcome/welcome.html#helper') });
    throw new Error('Para baixar vídeos do YouTube/TikTok falta instalar o helper — abri o passo a passo numa nova aba.');
  }

  return downloadItems(settings, payload, meta, tabId);
}

const GIF_HELPER = '1.1.0'; // first helper version that makes GIFs from videos
async function requireGifHelper() {
  let hs = await helperStatus();
  if (!hs.ok || !hs.ffmpeg || isNewer(GIF_HELPER, hs.version || '0')) hs = await helperStatus(true); // may have just been updated
  if (!hs.ok) {
    api.tabs.create({ url: api.runtime.getURL('welcome/welcome.html#helper') });
    throw new Error('Para fazer este GIF falta instalar o helper — abri o passo a passo numa nova aba.');
  }
  if (isNewer(GIF_HELPER, hs.version || '0')) throw new Error('Para fazer este GIF é preciso atualizar o helper: rode de novo o comando de instalação dele.');
  if (!hs.ffmpeg) throw new Error('Para fazer este GIF falta o ffmpeg: rode de novo o comando de instalação do helper.');
}

/** GIF of a post that normally goes through yt-dlp: convert the page's own stream if there is one, else use the helper. */
async function downloadGif(settings, payload, meta, tabId) {
  if (payload.fallbackItems?.length) {
    try {
      const items = payload.direct
        ? await directItems({ ...settings, codec: 'h264', videoQuality: '720' }, payload.fallbackItems)
        : payload.fallbackItems;
      if (items) return await downloadItems(settings, { ...payload, items }, meta, tabId);
    } catch (e) {
      if (payload.restricted || /1 minuto/.test(e.message)) throw e;
      console.warn('GIF in the browser failed, using the helper', e);
    }
  }
  await requireGifHelper();
  const r = await helperOnce({
    type: 'ytdlp', format: 'gif', url: payload.ytdlp.url,
    outDir: settings.destMode === 'custom' && settings.customPath ? settings.customPath : null, subDir: relDir(settings, meta.site)
  });
  if (!r?.ok || !r.jobId) throw new Error(r?.message || 'O helper não respondeu.');
  await addHistory({ site: meta.site, name: payload.title || payload.ytdlp.url, status: 'baixando', jobId: payload.jobId, pageUrl: meta.pageUrl });
  await trackHelperJob({ helperId: r.jobId, jobId: payload.jobId, tabId, title: payload.title, startedAt: Date.now() });
  return { ok: true, started: true };
}

// Pick the rendition for the user's quality/codec settings and make sure the CDN serves it
// (links expire; a mirror may refuse): returns items with a working URL, or null.
async function directItems(settings, items) {
  const out = [];
  for (const item of items) {
    let variants = item.variants || [];
    if (settings.codec === 'h264') {
      const avc = variants.filter((v) => /264|avc/i.test(v.codec || ''));
      if (avc.length) variants = avc;
    }
    const best = pickVariant(variants, qualityCap(settings));
    if (!best) return null;
    let url = null;
    for (const u of [best.url, ...(best.alt || [])]) {
      try {
        const r = await fetch(u, { headers: { Range: 'bytes=0-1' }, credentials: 'include', signal: AbortSignal.timeout(6000) });
        const type = r.headers.get('content-type') || '';
        r.body?.cancel().catch(() => {});
        if ((r.status === 200 || r.status === 206) && /video|octet-stream|mp4/i.test(type)) { url = u; break; }
      } catch {}
    }
    if (!url) return null;
    out.push({ ...item, variants: [{ ...best, url }] });
  }
  return out;
}

async function downloadItems(settings, payload, meta, tabId) {
  const items = payload.items || [];
  if (!items.length) throw new Error('Nenhuma mídia encontrada neste post.');
  const useHelperForFiles = settings.destMode === 'custom' && settings.customPath;
  let helperOk = false;
  if (useHelperForFiles) helperOk = (await helperStatus()).ok;
  if (useHelperForFiles && !helperOk) {
    notify('media downloader', 'Pasta personalizada requer o helper. Salvando em Downloads.');
  }

  const dir = relDir(settings, meta.site);
  const results = [];
  const errors = [];
  let finished = 0;

  const one = async (item, i) => {
    const p = plan(settings, item, payload.format);
    const base = buildName(settings, { ...meta, id: item.id || meta.id }, item.index ?? i, items.length);
    const filename = `${base}.${p.ext}`;

    if (useHelperForFiles && helperOk) {
      if (p.convert === 'gif') await requireGifHelper();
      const done = await helperJob({
        type: 'url', url: p.url, outDir: settings.customPath,
        subDir: settings.bySite ? (SITE_LABEL[meta.site] || meta.site) : '',
        filename, convert: p.convert, gifVideo: !!p.video, referer: meta.pageUrl
      });
      await addHistory({ site: meta.site, name: filename, status: 'concluído', path: done.file, pageUrl: meta.pageUrl });
      return done.file;
    }

    let url = p.url;
    let finalName = filename;
    if (p.convert) {
      try {
        const r = await worker(p.convert === 'png' ? 'toPng' : 'toGif', { url: p.url, video: !!p.video },
          (pct) => sendProgress(tabId, payload.jobId, Math.round((finished * 100 + pct) / items.length)));
        url = r.blobUrl;
        if (r.ext) finalName = `${base}.${r.ext}`;
      } catch (e) {
        if (p.convert === 'gif') throw new Error(`Não consegui fazer o GIF: ${e.message}`); // chosen on purpose: don't hand over an MP4 instead
        console.warn('conversion failed, saving original', e);
        finalName = `${base}.${extFromUrl(p.url, 'jpg')}`;
      }
    }
    let id;
    try {
      id = await browserDownload(settings, url, dir ? `${dir}/${finalName}` : finalName, meta);
    } catch (e) {
      if (url.startsWith('blob:')) worker('revoke', { url }).catch(() => {});
      throw e;
    }
    if (url.startsWith('blob:')) blobForDownload.set(id, url);
    return finalName;
  };

  // Concurrency-limited pool: galleries download several items at once without freezing anything.
  // "Ask every time" would open several save dialogs at once, so it stays sequential.
  const CONCURRENCY = settings.destMode === 'ask' ? 1 : Math.min(4, items.length);
  let next = 0;
  const workerLoop = async () => {
    while (next < items.length) {
      const i = next++;
      try { results[i] = await one(items[i], i); }
      catch (e) { errors.push(String(e?.message || e)); }
      finished++;
      sendProgress(tabId, payload.jobId, Math.round((finished / items.length) * 100), `${finished}/${items.length}`);
    }
  };
  await Promise.all(Array.from({ length: CONCURRENCY }, workerLoop));

  const files = results.filter(Boolean);
  if (!files.length) throw new Error(errors[0] || 'Falha ao baixar.');
  return {
    ok: true, files,
    warning: errors.length ? `${errors.length} de ${items.length} itens falharam: ${errors[0]}` : undefined
  };
}

const ourDownloads = new Set();
api.downloads.onChanged.addListener(async (delta) => {
  if (!delta.state || !ourDownloads.has(delta.id)) return;
  const state = delta.state.current;
  if (state === 'complete' || state === 'interrupted') {
    await updateHistory((h) => h.downloadId === delta.id, {
      status: state === 'complete' ? 'concluído' : 'erro'
    });
    const blobUrl = blobForDownload.get(delta.id);
    if (blobUrl) {
      blobForDownload.delete(delta.id);
      worker('revoke', { url: blobUrl }).catch(() => {});
    }
  }
});

/* ------------------------------------------------------------------ */
/* Site-specific fetches that need host permissions (CORS-free)         */
/* ------------------------------------------------------------------ */
function twitterToken(id) {
  return ((Number(id) / 1e15) * Math.PI).toString(36).replace(/(0+|\.)/g, '');
}

async function twitterSyndication(id) {
  const url = `https://cdn.syndication.twimg.com/tweet-result?id=${id}&lang=en&token=${twitterToken(id)}`;
  const r = await fetch(url);
  if (!r.ok) throw new Error(`X respondeu ${r.status}`);
  return r.json();
}

async function redditDash(dashUrl) {
  const r = await fetch(dashUrl);
  if (!r.ok) throw new Error(`Reddit DASH ${r.status}`);
  const xml = await r.text();
  const baseRoot = dashUrl.split('?')[0].replace(/[^/]*$/, '');
  const video = [];
  let audio = null;
  const reps = xml.match(/<Representation[\s\S]*?<\/Representation>/g) || [];
  for (const rep of reps) {
    const base = (rep.match(/<BaseURL>([^<]+)<\/BaseURL>/) || [])[1];
    if (!base) continue;
    const url = /^https?:/.test(base) ? base : baseRoot + base;
    const h = parseInt((rep.match(/height="(\d+)"/) || [])[1] || '0', 10);
    const w = parseInt((rep.match(/width="(\d+)"/) || [])[1] || '0', 10);
    const bw = parseInt((rep.match(/bandwidth="(\d+)"/) || [])[1] || '0', 10);
    if (/audio/i.test(rep) || /AUDIO/i.test(base)) {
      if (!audio || bw > audio.bitrate) audio = { url, bitrate: bw };
    } else video.push({ url, width: w, height: h, bitrate: bw });
  }
  return { video, audio };
}

/* ------------------------------------------------------------------ */
/* Messaging                                                           */
/* ------------------------------------------------------------------ */
const MESSAGE_TYPES = new Set(['md:download', 'md:twitterSyndication', 'md:redditDash', 'md:fetchJson',
  'md:helperStatus', 'md:pickFolder', 'md:openFolder', 'md:getSettings', 'md:checkUpdate', 'md:applyUpdate', 'md:imagePng']);

api.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || msg.target === 'md-offscreen' || !MESSAGE_TYPES.has(msg.type)) return false;
  const handle = async () => {
    switch (msg.type) {
      case 'md:download': return downloadPayload(msg.payload, sender);
      case 'md:twitterSyndication': return twitterSyndication(msg.id);
      case 'md:redditDash': return redditDash(msg.url);
      case 'md:fetchJson': {
        const r = await fetch(msg.url, { credentials: 'include', headers: msg.headers || {} });
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return r.json();
      }
      case 'md:imagePng': return downloadImagePng(sender.tab, sender.frameId);
      case 'md:helperStatus': return helperStatus(!!msg.force);
      case 'md:pickFolder': {
        const r = await helperOnce({ type: 'pick', initial: msg.initial || '' });
        if (r?.path) await setSettings({ customPath: r.path, destMode: 'custom' });
        return r;
      }
      case 'md:openFolder': {
        const s = await getSettings();
        if (msg.downloadId != null) { api.downloads.show(msg.downloadId); return { ok: true }; }
        if (msg.path) return helperOnce({ type: 'open', path: msg.path });
        if (s.destMode === 'custom' && s.customPath) return helperOnce({ type: 'open', path: s.customPath });
        api.downloads.showDefaultFolder();
        return { ok: true };
      }
      case 'md:getSettings': return getSettings();
      case 'md:checkUpdate': return checkForUpdate({ manual: true });
      case 'md:applyUpdate': {
        const { mdUpdate } = await api.storage.local.get('mdUpdate');
        return applyUpdate(mdUpdate);
      }
      default: return undefined;
    }
  };
  handle().then(
    (result) => sendResponse({ ok: true, result }),
    (err) => sendResponse({ ok: false, error: String(err?.message || err) })
  );
  return true;
});

/* ------------------------------------------------------------------ */
/* Context menu: any image/video on any site                            */
/* ------------------------------------------------------------------ */
const siteOf = (host) => (/instagram/.test(host) ? 'instagram' : /(^|\.)(x|twitter)\.com$/.test(host) ? 'twitter'
  : /reddit/.test(host) ? 'reddit' : /youtube/.test(host) ? 'youtube' : /tiktok/.test(host) ? 'tiktok' : 'web');

/** Some hosts only serve a picture to their own pages: repeat the request saying which page it is on. */
async function withReferer(url, pageUrl, fn) {
  const dnr = api.declarativeNetRequest;
  if (!dnr || !/^https?:/.test(pageUrl || '')) throw new Error('sem referer');
  const id = 1 + Math.floor(Math.random() * 1e6);
  await dnr.updateSessionRules({ addRules: [{
    id,
    action: { type: 'modifyHeaders', requestHeaders: [{ header: 'referer', operation: 'set', value: new URL(pageUrl).origin + '/' }] },
    condition: { requestDomains: [new URL(url).hostname], tabIds: [-1], resourceTypes: ['xmlhttprequest', 'other'] } // our own requests, never the page's
  }] });
  try { return await fn(); } finally { await dnr.updateSessionRules({ removeRuleIds: [id] }); }
}

/** PNG of the image that was under the pointer. Tries the original file first; a screenshot is the last resort. */
async function imagePngFrom(tab, frameId, srcUrl) {
  const ask = (msg) => api.tabs.sendMessage(tab.id, msg, { frameId }).catch(() => null);
  let list = await ask({ type: 'md:pickedImages' });
  // the page has no copy of our script (e.g. a protected page): all we have is what the browser says
  if (!list?.length && srcUrl) list = [{ type: 'url', urls: [srcUrl] }];
  if (!list?.length) throw new Error('Não achei nenhuma imagem nesse ponto.');

  for (const [index, c] of list.entries()) {
    let blank = false;
    const attempt = async (fn) => {
      try {
        const r = await fn();
        if (r?.blank) blank = true;
        return r?.blobUrl ? r : null;
      } catch (e) { console.debug('[media downloader] png', e); return null; }
    };
    for (const url of c.urls) {
      const r = await attempt(() => worker('imageToPng', { url }))
        || (!blank && /^https?:/.test(url) && await attempt(() => withReferer(url, tab.url, () => worker('imageToPng', { url }))));
      if (r) return { ...r, url };
      if (blank) break;
    }
    if (!blank) {
      const page = await ask({ type: 'md:readImage', index });
      const r = page?.data && await attempt(() => worker('imageToPng', { url: page.data, credentials: 'omit' }));
      if (r) return { ...r, url: c.urls[0] };
    }
    if (blank && c.type !== 'canvas') continue; // see-through shield: the real one is below
    const rect = await ask({ type: 'md:imageRect', index });
    const r = rect && await attempt(async () => worker('cropPng', { url: await api.tabs.captureVisibleTab(tab.windowId, { format: 'png' }), rect }));
    if (r) return { ...r, url: c.urls[0], screenshot: true };
    throw new Error('O site não deixou ler essa imagem.');
  }
  throw new Error('Não achei nenhuma imagem nesse ponto.');
}

const MOVE_HELPER = '1.2.0'; // first helper version that can move a finished download
/** Custom folder: only the helper can write there, and only the browser has the picture. Download, then move. */
async function moveToCustom(settings, downloadId, site, filename) {
  const item = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('tempo esgotado')), 60000);
    const check = async () => {
      const [d] = await api.downloads.search({ id: downloadId });
      if (d?.state === 'in_progress') return;
      clearTimeout(timer);
      api.downloads.onChanged.removeListener(onChange);
      if (d?.state === 'complete') resolve(d); else reject(new Error('download interrompido'));
    };
    const onChange = (delta) => { if (delta.id === downloadId) check(); };
    api.downloads.onChanged.addListener(onChange);
    check();
  });
  const r = await helperOnce({ type: 'move', path: item.filename, outDir: settings.customPath, subDir: settings.bySite ? (SITE_LABEL[site] || site) : '', filename });
  if (!r?.ok) throw new Error(r?.message || 'o helper não respondeu');
  await updateHistory((h) => h.downloadId === downloadId, { status: 'concluído', path: r.file, downloadId: undefined });
}

async function downloadImagePng(tab, frameId = 0, srcUrl) {
  const say = async (text, kind) => {
    const ok = await api.tabs.sendMessage(tab.id, { type: 'md:imageNotice', text, kind }, { frameId: 0 }).catch(() => false);
    if (!ok) notify('media downloader', text);
  };
  try {
    const settings = await getSettings();
    const png = await imagePngFrom(tab, frameId, srcUrl);
    let host = 'web', name = '';
    try { host = new URL(tab.url).hostname.replace(/^www\./, '') || 'web'; } catch {}
    try { name = decodeURIComponent(new URL(png.url).pathname.split('/').pop()).replace(/\.\w{2,5}$/, ''); } catch {}
    const site = siteOf(host);
    const filename = `${buildName(settings, { site, author: host, id: name.length > 2 ? sanitize(name, 60) : Date.now().toString(36) }, 0, 1)}.png`;
    const dir = relDir(settings, site);
    let id;
    try { id = await browserDownload(settings, png.blobUrl, dir ? `${dir}/${filename}` : filename, { site, pageUrl: tab.url }); }
    catch (e) { worker('revoke', { url: png.blobUrl }).catch(() => {}); throw e; }
    blobForDownload.set(id, png.blobUrl);

    let warning = png.screenshot ? 'O site protege essa imagem: salvei um PNG do jeito que ela aparece na tela.' : '';
    if (settings.destMode === 'custom' && settings.customPath) {
      try {
        let hs = await helperStatus();
        if (hs.ok && isNewer(MOVE_HELPER, hs.version || '0')) hs = await helperStatus(true);
        if (!hs.ok || isNewer(MOVE_HELPER, hs.version || '0')) throw new Error('helper ausente ou antigo');
        await moveToCustom(settings, id, site, filename);
      } catch (e) {
        console.warn(e);
        warning = `${warning} Ficou em Downloads: para usar a sua pasta é preciso o helper atualizado.`.trim();
      }
    }
    await say(warning || 'Imagem baixada em PNG', warning ? 'warn' : 'ok');
  } catch (e) {
    if (/cancel/i.test(e?.message)) return; // closed the "save as" window
    await say(String(e?.message || e), 'err');
  }
}

api.contextMenus.onClicked.addListener(async (info, tab) => {
  if (info.menuItemId === 'md-png') { await downloadImagePng(tab, info.frameId, info.srcUrl); return; }
  if (info.menuItemId !== 'md-download') return;
  const src = info.srcUrl;
  if (!src || src.startsWith('blob:')) {
    notify('media downloader', 'Essa mídia é transmitida em streaming. Use o botão de seta do site.');
    return;
  }
  let host = 'web';
  try { host = new URL(info.pageUrl || src).hostname.replace(/^www\./, ''); } catch {}
  const site = siteOf(host);
  try {
    await downloadPayload({
      site, author: host, id: Date.now().toString(36), pageUrl: info.pageUrl,
      items: [{ kind: 'video', variants: [{ url: src }] }]
    }, { tab });
  } catch (e) {
    notify('media downloader', String(e.message || e));
  }
});
