// media downloader — welcome wizard (opens right after the extension is added).
// One step on screen at a time. The helper step only lets you continue once the helper answers.
import { api, getSettings, setSettings, hasSitePermissions, SITE_ORIGINS, IS_FIREFOX } from '../shared/settings.js';

const $ = (s) => document.querySelector(s);
const $$ = (s) => [...document.querySelectorAll(s)];
const HELPER_EXE = 'https://github.com/luizgdsd/media-downloader/releases/latest/download/media-downloader-helper.exe';

let settings;
let isWindows = true;
let order = [];
let cur = 0;

/* ---------------- navigation ---------------- */
function go(i, dir = 1) {
  cur = Math.max(0, Math.min(order.length - 1, i));
  for (const s of $$('.step')) {
    const on = s.dataset.step === order[cur];
    s.hidden = !on;
    if (on) { s.classList.toggle('back', dir < 0); s.style.animation = 'none'; void s.offsetWidth; s.style.animation = ''; }
  }
  const dots = $('#dots');
  dots.replaceChildren(...order.map((_, k) => { const li = document.createElement('li'); li.className = k === cur ? 'on' : k < cur ? 'past' : ''; return li; }));
  for (const k of $$('[data-count]')) k.textContent = `Passo ${cur + 1} de ${order.length}`;
  history.replaceState(null, '', `#${order[cur]}`);
  onEnter(order[cur]);
}
const next = () => go(cur + 1, 1);
const back = () => go(cur - 1, -1);

function onEnter(step) {
  stopPoll();
  if (step === 'helper') enterHelper();
  if (step === 'access') renderAccess();
  if (step === 'dest') renderDest();
  if (step === 'done') setSettings({ onboarded: true }).catch(() => {});
}

/* ---------------- helper ---------------- */
let pollT = 0;
const stopPoll = () => { clearInterval(pollT); pollT = 0; };

function show(id) {
  for (const p of ['#h-start', '#h-run', '#h-done']) $(p).hidden = p !== id;
}

async function checkHelper() {
  const r = await api.runtime.sendMessage({ type: 'md:helperStatus', force: true }).catch(() => null);
  const st = r?.result;
  const live = $('#h-live');
  if (st?.ok) {
    stopPoll();
    live.querySelector('.dot').className = 'dot ok';
    live.querySelector('span:last-child').textContent = 'Helper conectado';
    $('#h-done-info').textContent = `yt-dlp ${st.ytdlp || '?'}${st.ffmpeg ? ' · ffmpeg' : ' · sem ffmpeg (YouTube até 720p)'}`;
    show('#h-done');
    const nb = $('#h-next');
    nb.disabled = false;
    nb.focus();
    return true;
  }
  live.querySelector('.dot').className = 'dot warn';
  live.querySelector('span:last-child').textContent = 'Aguardando o helper…';
  return false;
}

async function enterHelper() {
  if (!isWindows) {
    show(null); $('#h-other').hidden = false; $('#h-live').hidden = true;
    $('#h-next').disabled = false;
    return;
  }
  if (await checkHelper()) return;
  pollT = setInterval(checkHelper, 2000);
}

function setRun(title, note, { spinning = true } = {}) {
  show('#h-run');
  $('#h-title').textContent = title;
  $('#h-note').innerHTML = note || '';
  $('#h-spin').className = spinning ? 'spin' : 'spin idle';
}

const RUN_NOTE = 'Abriu uma janela preta: espere ela terminar sozinha (uns 20 segundos). ' +
  'Se aparecer <b>"O Windows protegeu o computador"</b>, clique em <b>Mais informações</b> → <b>Executar assim mesmo</b>.';

let dlId = null;
async function openInstaller() {
  try {
    await api.downloads.open(dlId);
    $('#h-open').hidden = true;
    setRun('Instalando o helper…', RUN_NOTE);
  } catch {
    // no user gesture left (slow download) or the browser refused: one more click does it
    $('#h-open').hidden = false;
    setRun('Instalador baixado', 'Clique em <b>Abrir instalador</b> para continuar.', { spinning: false });
  }
}

function waitDownload(id) {
  return new Promise((resolve) => {
    const check = async () => {
      const [d] = await api.downloads.search({ id });
      if (!d) return resolve({ state: 'interrupted' });
      if (d.state !== 'in_progress') return resolve(d);
      // Chrome holds .exe files until the user confirms ("pode ser perigoso" / "incomum")
      if (d.danger && !['safe', 'accepted'].includes(d.danger)) return resolve(d);
      setTimeout(check, 250);
    };
    check();
  });
}

async function installHelper() {
  setRun('Baixando o instalador…', '');
  $('#h-open').hidden = true; $('#h-keep').hidden = true;
  try {
    const { mdHelperExeUrl } = await api.storage.local.get('mdHelperExeUrl'); // tests only
    dlId = await api.downloads.download({ url: mdHelperExeUrl || HELPER_EXE, filename: 'media-downloader-helper.exe', conflictAction: 'overwrite', saveAs: false });
    const d = await waitDownload(dlId);
    if (d.state === 'in_progress') {
      $('#h-keep').hidden = false;
      setRun('O navegador pediu confirmação', 'Clique em <b>Manter arquivo</b> e confirme na janelinha do navegador.', { spinning: false });
      return;
    }
    if (d.state !== 'complete') throw new Error(d.error || 'download interrompido');
    await openInstaller();
  } catch (e) {
    setRun('Não consegui baixar o instalador', `(${String(e?.message || e)}) Use o comando abaixo, funciona igual.`, { spinning: false });
  }
}

// Main path: copy a PowerShell command and run it with Win+R. Unlike an unsigned .exe it triggers no
// "uncommon download" / SmartScreen prompts.
async function copyCommand() {
  const { mdHelperCmd } = await api.storage.local.get('mdHelperCmd'); // tests only
  const text = mdHelperCmd || $('#h-cmd-text').textContent.trim();
  let ok = false;
  try { await navigator.clipboard.writeText(text); ok = true; } catch {}
  if (!ok) { // clipboard API refused: old-school copy
    const ta = document.createElement('textarea'); ta.value = text; document.body.appendChild(ta); ta.select();
    try { ok = document.execCommand('copy'); } catch {} ta.remove();
  }
  const b = $('#h-copy-cmd');
  b.classList.toggle('copied', ok);
  $('#h-copy-label').textContent = ok ? 'Comando copiado ✓' : 'Não deu para copiar — tente de novo';
  $('#h-keys').classList.toggle('on', ok);
}

/* ---------------- Firefox site access ---------------- */
async function renderAccess() {
  const ok = await hasSitePermissions();
  $('#a-grant').hidden = ok;
  $('#a-ok').hidden = !ok;
  $('#a-next').disabled = !ok;
}

/* ---------------- destination ---------------- */
const DEST = [
  { v: 'downloads', title: 'Pasta Downloads', desc: 'Salva direto em Downloads, sem perguntar.',
    icon: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><path d="M12 10v6M9.5 13.5 12 16l2.5-2.5"/>' },
  { v: 'ask', title: 'Perguntar sempre', desc: 'Abre "Salvar como" a cada download.',
    icon: '<circle cx="12" cy="12" r="9"/><path d="M9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .9-1 1.6V14"/><path d="M12 17h.01"/>' },
  { v: 'custom', title: 'Outra pasta', desc: 'Qualquer pasta do PC, escolhida agora.',
    icon: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><path d="M15 13h-6M12 10v6"/>' }
];
function renderDest() {
  const box = $('#d-choices');
  if (!box.childElementCount) {
    for (const c of DEST) {
      if (c.v === 'custom' && !isWindows) continue;
      const b = document.createElement('button');
      b.className = 'choice'; b.dataset.v = c.v;
      b.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">${c.icon}</svg><b>${c.title}</b><span>${c.desc}</span>`;
      b.addEventListener('click', () => pickDest(c.v));
      box.appendChild(b);
    }
  }
  for (const b of box.children) b.setAttribute('aria-pressed', String(b.dataset.v === settings.destMode));
  const p = $('#d-path');
  p.hidden = settings.destMode !== 'custom' || !settings.customPath;
  p.textContent = settings.customPath ? `Pasta: ${settings.customPath}` : '';
}
async function pickDest(v) {
  if (v === 'custom') {
    const p = $('#d-path');
    p.hidden = false; p.textContent = 'Escolha a pasta na janela que abriu…';
    const r = await api.runtime.sendMessage({ type: 'md:pickFolder', initial: settings.customPath }).catch(() => null);
    settings = await getSettings();
    if (!r?.ok) p.textContent = 'Não deu para abrir o seletor de pasta (o helper respondeu com erro).';
    renderDest();
    return;
  }
  settings.destMode = v;
  await setSettings({ destMode: v });
  renderDest();
}

/* ---------------- start ---------------- */
async function init() {
  settings = await getSettings();
  try { isWindows = (await api.runtime.getPlatformInfo()).os === 'win'; } catch {}
  order = ['helper', ...(IS_FIREFOX ? ['access'] : []), 'dest', ...(IS_FIREFOX ? [] : ['pin']), 'done'];

  for (const b of $$('[data-next]')) b.addEventListener('click', next);
  for (const b of $$('[data-back]')) b.addEventListener('click', back);
  $('#h-copy-cmd').addEventListener('click', copyCommand);
  $('#h-exe-show').addEventListener('click', installHelper);
  $('#h-cmd-show2').addEventListener('click', () => show('#h-start'));
  $('#h-open').addEventListener('click', openInstaller);
  $('#h-keep').addEventListener('click', async () => {
    try { await api.downloads.acceptDanger(dlId); } catch {}
    const d = await waitDownload(dlId);
    if (d.state === 'complete') { $('#h-keep').hidden = true; openInstaller(); }
  });
  $('#a-grant').addEventListener('click', async () => {
    try { await api.permissions.request({ origins: [...SITE_ORIGINS, '<all_urls>'] }); } catch {}
    renderAccess();
  });
  $('#f-options').addEventListener('click', () => api.runtime.openOptionsPage());
  $('#f-close').addEventListener('click', async () => {
    await setSettings({ onboarded: true }).catch(() => {});
    const t = await api.tabs.getCurrent().catch(() => null);
    if (t?.id != null) api.tabs.remove(t.id); else window.close();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' || e.target.closest('button, input, code')) return;
    const nb = $(`.step[data-step="${order[cur]}"] [data-next]`);
    if (nb && !nb.disabled) next();
  });

  const start = order.indexOf(location.hash.slice(1));
  go(start >= 0 ? start : 0);
}
init();
