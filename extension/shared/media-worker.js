// Media conversion that needs a DOM (canvas / <video>).
// Runs in the offscreen document on Chromium and directly in the background page on Firefox.
// Functions only touch `document` when called, so importing this in a service worker is safe.

import { encodeGif, buildPalette } from './gif-encoder.js';

async function fetchBlob(url) {
  // TikTok's CDN only serves the viewer's own session
  const r = await fetch(url, { credentials: /\btiktok/.test(new URL(url).hostname) ? 'include' : 'omit' });
  if (!r.ok) throw new Error(`Falha ao baixar mídia (${r.status})`);
  return r.blob();
}

/** Image (jpg/webp/heic...) -> lossless PNG at original resolution. */
export async function toPng({ url }) {
  const blob = await fetchBlob(url);
  if (blob.type === 'image/png') return { blobUrl: URL.createObjectURL(blob), ext: 'png' };
  if (blob.type === 'image/gif') return { blobUrl: URL.createObjectURL(blob), ext: 'gif' };
  const bmp = await createImageBitmap(blob, { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
  let png;
  if (typeof OffscreenCanvas !== 'undefined') {
    const oc = new OffscreenCanvas(bmp.width, bmp.height);
    oc.getContext('2d').drawImage(bmp, 0, 0);
    png = await oc.convertToBlob({ type: 'image/png' });
  } else {
    const canvas = document.createElement('canvas');
    canvas.width = bmp.width;
    canvas.height = bmp.height;
    canvas.getContext('2d').drawImage(bmp, 0, 0);
    png = await new Promise((res, rej) =>
      canvas.toBlob((b) => (b ? res(b) : rej(new Error('Falha ao gerar PNG'))), 'image/png'));
    canvas.width = 0;
  }
  bmp.close?.();
  return { blobUrl: URL.createObjectURL(png), ext: 'png' };
}

function once(el, ev) {
  return new Promise((res, rej) => {
    const ok = () => { cleanup(); res(); };
    const bad = () => { cleanup(); rej(new Error('Falha ao ler o vídeo')); };
    const cleanup = () => { el.removeEventListener(ev, ok); el.removeEventListener('error', bad); };
    el.addEventListener(ev, ok);
    el.addEventListener('error', bad);
  });
}

async function seek(video, t) {
  const p = once(video, 'seeked');
  video.currentTime = t;
  await Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error('Tempo esgotado ao ler o vídeo')), 8000))]);
}

// Same limits as Convert-Gif in helper/host.ps1: a GIF is ~10x heavier than the same video.
const GIF_MAX_S = 60, VIDEO_SIDE = 720, VIDEO_BUDGET = 45e6;

/**
 * MP4 -> real animated GIF, one global palette.
 * X / Reddit "GIFs" keep their full resolution; ordinary videos (`video: true`) are scaled down.
 */
export async function toGif({ url, video: isVideo = false }, onProgress) {
  const blob = await fetchBlob(url);
  const src = URL.createObjectURL(blob);
  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  video.preload = 'auto';
  video.src = src;
  try {
    await once(video, 'loadeddata');
    const duration = video.duration;
    if (!isFinite(duration) || duration <= 0) throw new Error('Duração inválida');
    if (duration > GIF_MAX_S + 1) throw new Error('GIF só para vídeos de até 1 minuto. Baixe como vídeo.');

    let w = video.videoWidth, h = video.videoHeight;
    // GIF timing is in 1/100 s: choose the delay first, so playback speed stays exact
    const delayCs = isVideo ? (duration <= 10 ? 6 : duration <= 20 ? 8 : 10) : Math.max(4, Math.ceil(duration / 9));
    const fps = 100 / delayCs;
    const frames = Math.max(1, Math.round(duration * fps));
    // cap total pixels: memory, and file size for ordinary videos
    const budget = isVideo ? VIDEO_BUDGET : 250e6;
    const s = Math.min(1, isVideo ? VIDEO_SIDE / Math.max(w, h) : 1, Math.sqrt(budget / (w * h * frames)));
    w = Math.max(2, Math.round(w * s));
    h = Math.max(2, Math.round(h * s));

    const canvas = document.createElement('canvas');
    canvas.width = w; canvas.height = h;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });

    // Pass 1: sample frames (downscaled — the quantizer subsamples anyway) to build a global palette.
    const samples = [];
    const sampleCount = Math.min(16, frames);
    const sw = Math.min(w, 240), sh = Math.max(1, Math.round(h * (sw / w)));
    const sc = document.createElement('canvas');
    sc.width = sw; sc.height = sh;
    const sctx = sc.getContext('2d', { willReadFrequently: true });
    for (let i = 0; i < sampleCount; i++) {
      const t = Math.min(duration - 0.001, (i + 0.5) * (duration / sampleCount));
      await seek(video, t);
      sctx.drawImage(video, 0, 0, sw, sh);
      samples.push(sctx.getImageData(0, 0, sw, sh).data);
    }
    const palette = buildPalette(samples, 255);

    // Pass 2: render + encode every frame (streamed, nothing kept in RGBA).
    const encoder = encodeGif(w, h, palette);
    for (let i = 0; i < frames; i++) {
      await seek(video, Math.min(duration - 0.001, i / fps + 0.0001));
      ctx.drawImage(video, 0, 0, w, h);
      encoder.addFrame(ctx.getImageData(0, 0, w, h).data, delayCs);
      if (i % 5 === 0) onProgress?.(Math.round((i / frames) * 100));
    }
    const gifBytes = encoder.finish();
    return { blobUrl: URL.createObjectURL(new Blob([gifBytes], { type: 'image/gif' })), ext: 'gif' };
  } finally {
    video.removeAttribute('src');
    video.load();
    URL.revokeObjectURL(src);
  }
}

export async function revoke({ url }) {
  try { URL.revokeObjectURL(url); } catch {}
  return { ok: true };
}
