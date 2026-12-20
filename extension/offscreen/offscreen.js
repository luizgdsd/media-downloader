import * as media from '../shared/media-worker.js';

const api = globalThis.browser ?? globalThis.chrome;

api.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg?.target !== 'md-offscreen') return false;
  const fn = media[msg.op];
  if (!fn) { sendResponse({ error: `op desconhecida: ${msg.op}` }); return false; }
  fn(msg.data).then(sendResponse, (e) => sendResponse({ error: String(e?.message || e) }));
  return true;
});
