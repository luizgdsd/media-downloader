import { api, getSettings, setSettings } from '../shared/settings.js';

const $ = (s) => document.querySelector(s);
const SITE = { instagram: 'IG', twitter: 'X', reddit: 'Reddit', youtube: 'YT', tiktok: 'TikTok', web: 'Web' };

function destLabel(s) {
  if (s.destMode === 'ask') return 'Perguntar sempre';
  if (s.destMode === 'custom' && s.customPath) return s.customPath;
  return ['Downloads', s.subfolder].filter(Boolean).join(' / ');
}

function ago(t) {
  const s = Math.round((Date.now() - t) / 1000);
  if (s < 60) return 'agora';
  if (s < 3600) return `${Math.floor(s / 60)} min`;
  if (s < 86400) return `${Math.floor(s / 3600)} h`;
  return `${Math.floor(s / 86400)} d`;
}

async function renderSettings() {
  const s = await getSettings();
  $('#dest-path').textContent = destLabel(s);
  for (const seg of document.querySelectorAll('.seg[data-key]')) {
    const val = s[seg.dataset.key];
    for (const b of seg.querySelectorAll('button')) b.setAttribute('aria-pressed', String(b.dataset.v === val));
    if (seg.id === 'q-video' && !seg.querySelector('[aria-pressed="true"]')) {
      // value not among quick options (e.g. 2160) -> show as extra pill
      const b = document.createElement('button');
      b.dataset.v = val; b.textContent = `${val}p`; b.setAttribute('aria-pressed', 'true');
      seg.appendChild(b);
    }
  }
}

async function renderHistory() {
  const { history = [] } = await api.storage.local.get('history');
  const list = $('#list');
  list.replaceChildren();
  $('#empty').hidden = history.length > 0;
  $('#clear').hidden = history.length === 0;
  for (const h of history) {
    const li = document.createElement('li');
    const dotCls = h.status === 'concluído' ? 'ok' : h.status === 'erro' ? 'err' : 'warn';
    li.innerHTML = `<span class="dot ${dotCls}"></span>
      <div class="item-main"><div class="item-name"></div><div class="item-meta"></div></div>
      <span class="badge"></span>`;
    li.querySelector('.item-name').textContent = h.name || 'arquivo';
    li.querySelector('.item-meta').textContent = `${h.status} · ${ago(h.time)}${h.error ? ' · ' + h.error : ''}`;
    li.querySelector('.badge').textContent = SITE[h.site] || h.site || '';
    li.title = h.path || h.name || '';
    li.addEventListener('click', () => {
      api.runtime.sendMessage({ type: 'md:openFolder', downloadId: h.downloadId, path: h.path });
    });
    list.appendChild(li);
  }
}

async function renderHelper() {
  const r = await api.runtime.sendMessage({ type: 'md:helperStatus' });
  const st = r?.result;
  const dot = $('#helper .dot');
  const text = $('#helper-text');
  if (st?.ok) {
    dot.className = 'dot ok';
    text.textContent = `Helper ativo · YouTube e Reddit com áudio liberados${st.ffmpeg ? '' : ' (ffmpeg ausente)'}`;
  } else {
    dot.className = 'dot warn';
    text.innerHTML = 'Helper não instalado — YouTube indisponível. <a href="#" id="how">Como instalar</a>';
    $('#how').addEventListener('click', (e) => { e.preventDefault(); api.tabs.create({ url: api.runtime.getURL('options/options.html#helper-setup') }); window.close(); });
  }
}

for (const seg of document.querySelectorAll('.seg[data-key]')) {
  seg.addEventListener('click', async (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    await setSettings({ [seg.dataset.key]: b.dataset.v });
    renderSettings();
  });
}

async function renderUpdate() {
  const { mdUpdate } = await api.storage.local.get('mdUpdate');
  const box = $('#update');
  box.hidden = !mdUpdate?.available;
  if (!mdUpdate?.available) return;
  $('#update-title').textContent = `Nova versão ${mdUpdate.latest}`;
  $('#update-btn').onclick = async () => {
    const b = $('#update-btn');
    b.disabled = true; b.textContent = 'Atualizando…';
    const r = await api.runtime.sendMessage({ type: 'md:applyUpdate' }).catch((e) => ({ ok: false, error: String(e) }));
    if (r?.ok && r.result?.ok) { b.textContent = 'Reiniciando…'; return; }
    if (r?.result?.postponed) { b.textContent = 'Após o download atual'; return; }
    b.disabled = false; b.textContent = 'Baixar';
    $('#update-sub').textContent = r?.error || 'Não foi possível atualizar sozinho.';
    b.onclick = () => api.tabs.create({ url: mdUpdate.page });
  };
}

$('#open-options').addEventListener('click', () => { api.runtime.openOptionsPage(); window.close(); });
$('#dest').addEventListener('click', () => api.runtime.sendMessage({ type: 'md:openFolder' }));
$('#clear').addEventListener('click', async () => { await api.storage.local.set({ history: [] }); renderHistory(); });
api.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && changes.history) renderHistory();
  if (area === 'sync') renderSettings();
});

renderSettings();
renderHistory();
renderHelper();
renderUpdate();
