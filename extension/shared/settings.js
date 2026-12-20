// Shared between background, popup and options (ES module).
export const api = globalThis.browser ?? globalThis.chrome;

export const IS_FIREFOX = typeof globalThis.browser !== 'undefined' &&
  (navigator.userAgent || '').includes('Firefox');

export const NATIVE_HOST = 'com.mediadownloader.helper';

// GitHub repository used for auto-updates (Releases).
export const UPDATE_REPO = 'luizgdsd/media-downloader';

export const DEFAULTS = {
  onboarded: false,
  // 'downloads' = Downloads/<subfolder>, 'ask' = always ask, 'custom' = any folder (needs helper)
  destMode: 'downloads',
  subfolder: 'media downloader',
  bySite: true,
  customPath: '',
  videoQuality: 'max',      // max | 2160 | 1440 | 1080 | 720 | 480 | 360
  codec: 'best',            // best | h264
  imageFormat: 'png',       // png | original
  gifMode: 'gif',           // gif | mp4
  carousel: 'current',      // current | all
  filenamePattern: '{site}_{author}_{id}',
  notify: true,
  autoUpdate: true,
  igPlayer: true,           // video controls + volume guard on Instagram
  buttons: { instagram: true, twitter: true, reddit: true, youtube: true, tiktok: true }
};

export async function getSettings() {
  const s = await api.storage.sync.get(DEFAULTS);
  return { ...DEFAULTS, ...s, buttons: { ...DEFAULTS.buttons, ...(s.buttons || {}) } };
}

export async function setSettings(patch) {
  await api.storage.sync.set(patch);
}

export const SITE_ORIGINS = [
  '*://*.instagram.com/*', '*://*.cdninstagram.com/*', '*://*.fbcdn.net/*',
  '*://*.x.com/*', '*://*.twitter.com/*', '*://*.twimg.com/*',
  '*://*.reddit.com/*', '*://*.redd.it/*', '*://*.redditmedia.com/*', '*://*.imgur.com/*',
  '*://*.youtube.com/*',
  '*://*.tiktok.com/*', '*://*.tiktokcdn.com/*', '*://*.tiktokcdn-us.com/*', '*://*.tiktokcdn-eu.com/*'
];

export async function hasSitePermissions() {
  try { return await api.permissions.contains({ origins: SITE_ORIGINS }); }
  catch { return true; }
}
