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
  const blobUrl = await canvasPng(bmp, 0, 0, bmp.width, bmp.height);
  bmp.close?.();
  return { blobUrl, ext: 'png' };
}

/** Any picture (webp, avif, jpg, svg, first frame of a gif...) -> PNG, whatever the server calls it. */
export async function imageToPng({ url, credentials = 'include' }) {
  const r = await fetch(url, { credentials });
  if (!r.ok) throw new Error(`Falha ao baixar a imagem (${r.status})`);
  const blob = await r.blob();
  const head = await blob.slice(0, 1024).text();
  const isSvg = /svg/.test(blob.type) || (/^\s*(<\?xml|<!--|<svg|<!doctype svg)/i.test(head) && /<svg/i.test(head));
  const pic = isSvg ? await svgPicture(await blob.text()) : await createImageBitmap(blob);
  const canvas = document.createElement('canvas');
  try {
    // a fully transparent picture is a shield over the real one
    canvas.width = canvas.height = 32;
    const probe = canvas.getContext('2d', { willReadFrequently: true });
    probe.drawImage(pic, 0, 0, 32, 32);
    if (!probe.getImageData(0, 0, 32, 32).data.some((v, i) => i % 4 === 3 && v)) return { blank: true };
    if (blob.type === 'image/png' && head.startsWith('\ufffdPNG')) return { blobUrl: URL.createObjectURL(blob) };
    return { blobUrl: await canvasPng(pic, 0, 0, pic.width, pic.height) };
  } finally { pic.close?.(); canvas.width = 0; }
}

/** Pixels -> PNG. In a hidden document toBlob()/convertToBlob() wait a full second for idle time; toDataURL() doesn't. */
async function canvasPng(pic, x, y, w, h) {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  canvas.getContext('2d').drawImage(pic, x, y, w, h, 0, 0, w, h);
  try {
    let png;
    try { png = await (await fetch(canvas.toDataURL('image/png'))).blob(); } catch {}
    if (!png?.size || png.type !== 'image/png') png = await new Promise((res) => canvas.toBlob(res, 'image/png')); // too big for a data: address
    if (!png) throw new Error('Falha ao gerar o PNG');
    return URL.createObjectURL(png);
  } finally { canvas.width = 0; }
}

/** Vector art has no size of its own: render it sharp, at least 1024 px on the long side. */
async function svgPicture(text) {
  const svg = new DOMParser().parseFromString(text, 'image/svg+xml').documentElement;
  if (svg.localName !== 'svg') throw new Error('SVG inválido');
  const num = (v) => (/^[\d.]+(px)?$/.test(v || '') ? parseFloat(v) : 0);
  const box = (svg.getAttribute('viewBox') || '').trim().split(/[\s,]+/).map(Number);
  let w = num(svg.getAttribute('width')) || box[2] || 300, h = num(svg.getAttribute('height')) || box[3] || 150;
  if (box.length !== 4) svg.setAttribute('viewBox', `0 0 ${w} ${h}`);
  const k = Math.min(8192, Math.max(1024, w, h)) / Math.max(w, h);
  w = Math.max(1, Math.round(w * k)); h = Math.max(1, Math.round(h * k));
  svg.setAttribute('width', w);
  svg.setAttribute('height', h);
  const img = new Image(w, h);
  img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(new XMLSerializer().serializeToString(svg));
  await img.decode();
  return img;
}

/** Cut one picture out of a screenshot of the tab (`rect` in page pixels). */
export async function cropPng({ url, rect }) {
  const pic = await createImageBitmap(await (await fetch(url)).blob());
  const k = pic.width / rect.vw;
  return { blobUrl: await canvasPng(pic, Math.round(rect.x * k), Math.round(rect.y * k),
    Math.max(1, Math.round(rect.w * k)), Math.max(1, Math.round(rect.h * k))) };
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
