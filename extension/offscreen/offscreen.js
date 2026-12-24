import * as media from '../shared/media-worker.js';

const api = globalThis.browser ?? globalThis.chrome;

api.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg?.target !== 'md-offscreen') return false;
  const fn = media[msg.op];
  if (!fn) { sendResponse({ error: `op desconhecida: ${msg.op}` }); return false; }
  // progress also keeps the service worker awake during a long conversion
  const onProgress = (pct) => { api.runtime.sendMessage({ type: 'md:workerProgress', key: msg.key, pct }).catch(() => {}); };
  fn(msg.data, onProgress).then(sendResponse, (e) => sendResponse({ error: String(e?.message || e) }));
  return true;
});
