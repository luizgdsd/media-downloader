import { api, getSettings, setSettings, hasSitePermissions, SITE_ORIGINS, IS_FIREFOX } from '../shared/settings.js';

const $ = (s) => document.querySelector(s);
const $$ = (s) => [...document.querySelectorAll(s)];

const DEST_CHOICES = [
  { v: 'downloads', title: 'Pasta Downloads', desc: 'Salva direto em Downloads / subpasta, sem perguntar.',
    icon: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><path d="M12 10v6M9.5 13.5 12 16l2.5-2.5"/>' },
  { v: 'ask', title: 'Perguntar sempre', desc: 'Abre a janela "Salvar como" a cada download.',
    icon: '<circle cx="12" cy="12" r="9"/><path d="M9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .9-1 1.6V14"/><path d="M12 17h.01"/>' },
  { v: 'custom', title: 'Pasta personalizada', desc: 'Qualquer pasta do PC, escolhida por você.', tag: 'requer helper',
    icon: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><path d="M15 13h-6M12 10v6"/>' }
];

let settings;
let savedTimer;
function flashSaved() {
  const el = $('#saved');
  el.classList.add('show');
  clearTimeout(savedTimer);
  savedTimer = setTimeout(() => el.classList.remove('show'), 1200);
}
async function save(patch) {
  Object.assign(settings, patch);
  await setSettings(patch);
  flashSaved();
  render();
}

function buildChoices() {
  for (const box of $$('.choices[data-group="destMode"]')) {
    box.replaceChildren();
    for (const c of DEST_CHOICES) {
      const b = document.createElement('button');
      b.className = 'choice';
      b.dataset.v = c.v;
      b.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">${c.icon}</svg>
        <b>${c.title}</b><span>${c.desc}</span>${c.tag ? `<em class="tag">${c.tag}</em>` : ''}`;
      b.addEventListener('click', async () => {
        await save({ destMode: c.v });
        if (c.v === 'custom' && !settings.customPath) pickFolder();
      });
      box.appendChild(b);
    }
  }
}

function previewName() {
  const map = { site: 'instagram', author: 'nasa', id: 'C9xY2abQ', title: 'Por do sol', date: new Date().toISOString().slice(0, 10), index: '1' };
  return (settings.filenamePattern || '').replace(/\{(\w+)\}/g, (_, k) => map[k] ?? '') + (settings.imageFormat === 'png' ? '.png' : '.jpg');
}

function render() {
  for (const b of $$('.choice')) b.setAttribute('aria-pressed', String(b.dataset.v === settings.destMode));
  for (const el of $$('[data-show]')) el.hidden = el.dataset.show !== settings.destMode;
  for (const seg of $$('.seg[data-key]')) {
    for (const b of seg.querySelectorAll('button')) b.setAttribute('aria-pressed', String(b.dataset.v === settings[seg.dataset.key]));
  }
  if (document.activeElement !== $('#subfolder')) $('#subfolder').value = settings.subfolder;
  if (document.activeElement !== $('#filenamePattern')) $('#filenamePattern').value = settings.filenamePattern;
  $('#bySite').checked = settings.bySite;
  $('#notify').checked = settings.notify;
  for (const cb of $$('input[data-site]')) cb.checked = settings.buttons[cb.dataset.site] !== false;
  const cp = $('#custom-path');
  cp.textContent = settings.customPath || 'Nenhuma pasta escolhida';
  cp.classList.toggle('set', !!settings.customPath);
  $('#preview').textContent = previewName();
}

async function pickFolder() {
  const btn = $('#pick');
  btn.disabled = true;
  btn.textContent = 'Abrindo…';
  try {
    const r = await api.runtime.sendMessage({ type: 'md:pickFolder', initial: settings.customPath });
    if (!r?.ok) throw new Error(r?.error || 'helper indisponível');
    if (r.result?.path) { settings = await getSettings(); render(); flashSaved(); }
  } catch (e) {
    $('#custom-hint').innerHTML = '<span style="color:var(--err)">Não foi possível abrir o seletor: o helper não está instalado.</span> Veja a seção Helper abaixo.';
    location.hash = '#helper';
  } finally {
    btn.disabled = false;
    btn.textContent = 'Escolher pasta…';
  }
}

let helperOk = false;
async function renderHelper(force) {
  const chip = $('#helper-chip');
  const r = await api.runtime.sendMessage({ type: 'md:helperStatus', force }).catch(() => null);
  const st = r?.result;
  helperOk = !!st?.ok;
  const dot = chip.querySelector('.dot');
  if (st?.ok) {
    dot.className = 'dot ok';
    chip.querySelector('span:last-child').textContent = `instalado · yt-dlp ${st.ytdlp || '?'}${st.ffmpeg ? ' · ffmpeg' : ' · sem ffmpeg'}`;
  } else {
    dot.className = 'dot warn';
    chip.querySelector('span:last-child').textContent = 'não instalado';
  }
  // wizard live status
  const live = $('#helper-live');
  live.querySelector('.dot').className = 'dot ' + (st?.ok ? 'ok' : 'warn');
  live.querySelector('span:last-child').textContent = st?.ok
    ? `Helper detectado ✓  (yt-dlp ${st.ytdlp}${st.js ? ' · ' + st.js : ''})`
    : 'Aguardando o helper… (esta página verifica a cada 2 segundos)';
  $('#helper-next').disabled = !st?.ok;
  $('#skip-helper').hidden = !!st?.ok;
  return helperOk;
}

/* ---------------- onboarding wizard ---------------- */
let step = 1;
let pollTimer = null;
const steps = () => (IS_FIREFOX ? [1, 2, 3, 4] : [1, 3, 4]); // Chromium grants site access at install

async function renderPermission() {
  const ok = await hasSitePermissions();
  const line = $('#perm-status');
  line.querySelector('.dot').className = 'dot ' + (ok ? 'ok' : 'warn');
  line.querySelector('span:last-child').textContent = ok ? 'Acesso concedido ✓' : 'Acesso ainda não concedido';
  $('#grant').hidden = ok;
  return ok;
}

function goStep(n) {
  step = n;
  const list = steps();
  for (const li of $$('#stepper li')) {
    const s = +li.dataset.step;
    li.hidden = !list.includes(s);
    li.querySelector('span').textContent = list.indexOf(s) + 1;
    li.classList.toggle('active', s === n);
    li.classList.toggle('done', list.indexOf(s) < list.indexOf(n));
  }
  for (const p of $$('.pane')) p.classList.toggle('active', +p.dataset.pane === n);
  clearInterval(pollTimer);
  if (n === 2) renderPermission();
  if (n === 3) {
    renderHelper(true);
    pollTimer = setInterval(async () => { if (await renderHelper(true)) clearInterval(pollTimer); }, 2000);
  }
}

function wizard() {
  for (const b of $$('[data-next]')) b.addEventListener('click', () => {
    const list = steps();
    goStep(list[Math.min(list.length - 1, list.indexOf(step) + 1)]);
  });
  for (const b of $$('[data-back]')) b.addEventListener('click', () => {
    const list = steps();
    goStep(list[Math.max(0, list.indexOf(step) - 1)]);
  });
  $('#copy').addEventListener('click', async () => {
    await navigator.clipboard.writeText($('#cmd').textContent);
    $('#copy').textContent = 'Copiado ✓';
    setTimeout(() => { $('#copy').textContent = 'Copiar'; }, 1500);
  });
  goStep(1);
}

async function init() {
  settings = await getSettings();
  buildChoices();
  render();

  if (location.hash === '#welcome' || location.hash === '#helper-setup') {
    location.replace(api.runtime.getURL(`welcome/welcome.html${location.hash === '#helper-setup' ? '#helper' : ''}`));
    return;
  }
  $('#welcome').hidden = true; // the welcome wizard lives in welcome/welcome.html now
  wizard();
  $('#ext-id').textContent = api.runtime.id;

  for (const seg of $$('.seg[data-key]')) {
    seg.addEventListener('click', (e) => {
      const b = e.target.closest('button');
      if (b) save({ [seg.dataset.key]: b.dataset.v });
    });
  }
  $('#subfolder').addEventListener('change', (e) => save({ subfolder: e.target.value.trim().replace(/[\\/:*?"<>|]+/g, '_') }));
  $('#filenamePattern').addEventListener('input', (e) => { settings.filenamePattern = e.target.value; $('#preview').textContent = previewName(); });
  $('#filenamePattern').addEventListener('change', (e) => save({ filenamePattern: e.target.value.trim() || '{site}_{author}_{id}' }));
  $('#tokens').addEventListener('click', (e) => {
    const t = e.target.closest('button')?.dataset.t;
    if (!t) return;
    const inp = $('#filenamePattern');
    const pos = inp.selectionStart ?? inp.value.length;
    const v = inp.value.slice(0, pos) + (pos && inp.value[pos - 1] !== '_' ? '_' : '') + t + inp.value.slice(pos);
    save({ filenamePattern: v });
  });
  $('#bySite').addEventListener('change', (e) => save({ bySite: e.target.checked }));
  $('#notify').addEventListener('change', (e) => save({ notify: e.target.checked }));
  for (const cb of $$('input[data-site]')) {
    cb.addEventListener('change', () => save({ buttons: { ...settings.buttons, [cb.dataset.site]: cb.checked } }));
  }
  $('#pick').addEventListener('click', pickFolder);
  $('#recheck').addEventListener('click', () => renderHelper(true));
  $('#browser-dl').addEventListener('click', (e) => {
    e.preventDefault();
    api.tabs.create({ url: IS_FIREFOX ? 'about:preferences#general' : 'chrome://settings/downloads' }).catch(() => {});
  });
  $('#grant').addEventListener('click', async () => {
    try { await api.permissions.request({ origins: [...SITE_ORIGINS, '<all_urls>'] }); } catch {}
    renderPermission();
  });
  $('#finish').addEventListener('click', async () => {
    clearInterval(pollTimer);
    await save({ onboarded: true });
    $('#welcome').hidden = true;
    history.replaceState(null, '', location.pathname);
  });

  $('#autoUpdate').addEventListener('change', (e) => save({ autoUpdate: e.target.checked }));
  $('#igPlayer').addEventListener('change', (e) => save({ igPlayer: e.target.checked }));
  $('#upd-check').addEventListener('click', async () => {
    $('#upd-check').disabled = true; $('#upd-check').textContent = 'Verificando…';
    const r = await api.runtime.sendMessage({ type: 'md:checkUpdate' }).catch((e) => ({ ok: false, error: String(e) }));
    $('#upd-check').disabled = false; $('#upd-check').textContent = 'Verificar agora';
    if (!r?.ok) $('#upd-text').textContent = `Não foi possível verificar: ${r?.error || 'erro'}`;
    renderUpdates();
  });
  $('#upd-apply').addEventListener('click', async () => {
    $('#upd-apply').disabled = true; $('#upd-apply').textContent = 'Atualizando…';
    const r = await api.runtime.sendMessage({ type: 'md:applyUpdate' }).catch((e) => ({ ok: false, error: String(e) }));
    if (r?.ok && r.result?.ok) { $('#upd-apply').textContent = 'Reiniciando…'; return; }
    $('#upd-apply').disabled = false; $('#upd-apply').textContent = 'Atualizar';
    $('#upd-text').textContent = r?.error || (r?.result?.postponed ? 'Será aplicada quando o download atual terminar.' : 'Falha ao atualizar.');
  });
  renderUpdates();

  renderHelper(false);
}

async function renderUpdates() {
  const current = api.runtime.getManifest().version;
  const { mdUpdate } = await api.storage.local.get('mdUpdate');
  $('#autoUpdate').checked = settings.autoUpdate !== false;
  $('#igPlayer').checked = settings.igPlayer !== false;
  $('#upd-dot').className = 'dot ' + (mdUpdate?.available ? 'warn' : 'ok');
  $('#upd-chip').textContent = `versão ${current}`;
  $('#upd-apply').hidden = !mdUpdate?.available;
  if (mdUpdate?.available) $('#upd-text').textContent = `Nova versão ${mdUpdate.latest} disponível.`;
  else if (mdUpdate?.checkedAt) $('#upd-text').textContent = `Você está na versão mais recente · verificado ${new Date(mdUpdate.checkedAt).toLocaleString()}`;
  else $('#upd-text').textContent = 'Ainda não verificado.';
}

init();
