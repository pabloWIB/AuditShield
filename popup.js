// AuditShield - Popup UI Controller

const $ = (id) => document.getElementById(id);
const settingInputs = [...document.querySelectorAll('[data-setting]')];
const toolButtons = [$('btnSweep'), $('btnPicker'), $('btnRestore')];

let activeTab = null;
let currentHost = '';
let settings = null;
let currentLogs = [];
let shortcut = '';
let toastTimer = null;

function showToast(msg) {
  $('toast').textContent = msg;
  $('toast').classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => $('toast').classList.remove('show'), 2000);
}

function getHostname(url) {
  try {
    const u = new URL(url);
    return u.protocol === 'http:' || u.protocol === 'https:' ? u.hostname.toLowerCase() : '';
  } catch {
    return '';
  }
}

function formatTime(ts) {
  return new Date(ts).toLocaleTimeString('es-CO', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });
}

function div(className, text) {
  const el = document.createElement('div');
  el.className = className;
  if (text !== undefined) el.textContent = text;
  return el;
}

function renderLogs(logs) {
  currentLogs = logs;
  $('logActions').hidden = !logs.length;
  if (!logs.length) {
    $('logList').replaceChildren(div('log-empty', 'Nada bloqueado en esta pestaña'));
    return;
  }
  $('logList').replaceChildren(...logs.map((item) => {
    const row = div('log-item');
    const top = div('log-top');
    top.append(div('', item.reason || 'Bloqueado'), div('log-time', formatTime(item.ts)));
    const target = div('log-target', item.target || 'Sin detalle');
    target.title = item.target || '';
    row.append(top, target);
    return row;
  }));
}

function render(state) {
  settings = state.settings;
  const paused = settings.disabledDomains.includes(currentHost);

  const alwaysOff = state.alwaysOff.some((d) => currentHost === d || currentHost.endsWith(`.${d}`));

  let status = 'on';
  let title = 'Encendido';
  let hint = 'Toca para apagar en este sitio';
  if (!currentHost) {
    status = 'none';
    title = 'No disponible aquí';
    hint = 'Abre un sitio web para usarlo';
  } else if (alwaysOff) {
    status = 'off';
    title = 'Siempre apagado aquí';
    hint = 'AuditShield no actúa en este sitio';
  } else if (!settings.globalEnabled) {
    status = 'off';
    title = 'Apagado en todos los sitios';
    hint = 'Toca para encender';
  } else if (paused) {
    status = 'off';
    title = 'Apagado en este sitio';
    hint = 'Toca para encender';
  }
  document.body.dataset.state = status;
  $('currentHost').textContent = currentHost || 'Página del navegador';
  $('currentHost').title = currentHost;
  $('statusTitle').textContent = title;
  $('statusHint').textContent = shortcut && currentHost && !alwaysOff ? `${hint} · ${shortcut}` : hint;
  $('btnPower').disabled = status === 'none' || alwaysOff;
  $('btnPower').setAttribute('aria-checked', String(status === 'on'));
  toolButtons.forEach((b) => { b.disabled = status === 'none' || alwaysOff; });

  $('toggleGlobal').checked = Boolean(settings.globalEnabled);
  settingInputs.forEach((i) => { i.checked = Boolean(settings[i.dataset.setting]); });
  $('toggleStrict').checked = Boolean(settings.strictMode || settings.strictDomains.includes(currentHost));
  $('settingsSummary').textContent = `${settingInputs.filter((i) => i.checked).length} de ${settingInputs.length}`;

  $('statTotal').textContent = state.stats.total;
  $('statPopups').textContent = state.stats.popups;
  $('statOverlays').textContent = state.stats.overlays;
  $('statDialogs').textContent = state.stats.dialogs;
  renderLogs(state.logs);
}

async function refreshState() {
  const state = await chrome.runtime.sendMessage({ type: 'GET_TAB_STATE', tabId: activeTab?.id });
  if (state) render(state);
}

async function updateSettings(patch) {
  await chrome.runtime.sendMessage({ type: 'UPDATE_SETTINGS', patch });
  await refreshState();
}

async function sendToActiveTab(message) {
  try {
    return await chrome.tabs.sendMessage(activeTab.id, message);
  } catch {
    showToast('Recarga la página e inténtalo otra vez');
    $('btnReload').hidden = false;
    return null;
  }
}

function openView(id) {
  document.querySelectorAll('.view').forEach((v) => { v.hidden = v.id !== id; });
}

function bindEvents() {
  $('btnPower').addEventListener('click', async () => {
    await chrome.runtime.sendMessage({ type: 'TOGGLE_SITE', host: currentHost });
    await refreshState();
    $('btnReload').hidden = false;
  });

  $('toggleGlobal').addEventListener('change', async (ev) => {
    await updateSettings({ globalEnabled: ev.target.checked });
    $('btnReload').hidden = !currentHost;
  });

  $('btnReload').addEventListener('click', async () => {
    await chrome.tabs.reload(activeTab.id);
    window.close();
  });

  settingInputs.forEach((input) => {
    input.addEventListener('change', () => updateSettings({ [input.dataset.setting]: input.checked }));
  });

  $('toggleStrict').addEventListener('change', (ev) => updateSettings({
    strictMode: ev.target.checked,
    strictDomains: settings.strictDomains.filter((d) => d !== currentHost)
  }));

  let opener = null;
  document.querySelectorAll('[data-open]').forEach((btn) => {
    btn.addEventListener('click', () => {
      opener = btn;
      openView(btn.dataset.open);
      document.querySelector(`#${btn.dataset.open} [data-back]`).focus({ focusVisible: false });
    });
  });
  document.querySelectorAll('[data-back]').forEach((btn) => {
    btn.addEventListener('click', () => {
      openView('viewMain');
      opener?.focus({ focusVisible: false });
    });
  });

  $('btnSweep').addEventListener('click', async () => {
    const res = await sendToActiveTab({ type: 'SWEEP_NOW' });
    if (!res?.ok) return;
    showToast(res.removed ? `Capas quitadas: ${res.removed}` : 'No hay capas para quitar');
    setTimeout(refreshState, 180);
  });

  $('btnPicker').addEventListener('click', async () => {
    const res = await sendToActiveTab({ type: 'START_PICKER' });
    if (res?.ok) window.close();
  });

  $('btnRestore').addEventListener('click', async () => {
    if (settings.hiddenSelectors[currentHost]) {
      const hiddenSelectors = { ...settings.hiddenSelectors };
      delete hiddenSelectors[currentHost];
      await updateSettings({ hiddenSelectors });
    }
    const res = await sendToActiveTab({ type: 'RESTORE_HIDDEN' });
    if (res?.ok) showToast(res.restored ? `Elementos restaurados: ${res.restored}` : 'No hay nada oculto');
  });

  $('btnCopyLog').addEventListener('click', async () => {
    const text = currentLogs
      .map((l) => `[${formatTime(l.ts)}] [${l.category}] ${l.reason} -> ${l.target}`)
      .join('\n');
    try {
      await navigator.clipboard.writeText(text);
      showToast('Registro copiado');
    } catch {
      showToast('No se pudo copiar');
    }
  });

  $('btnClearLog').addEventListener('click', async () => {
    await chrome.runtime.sendMessage({ type: 'CLEAR_TAB_LOGS', tabId: activeTab?.id });
    await refreshState();
  });
}

async function init() {
  const [[tab], commands] = await Promise.all([
    chrome.tabs.query({ active: true, currentWindow: true }),
    chrome.commands.getAll()
  ]);
  activeTab = tab || null;
  currentHost = getHostname(activeTab?.url);
  shortcut = commands.find((c) => c.name === 'toggle-site')?.shortcut || '';
  bindEvents();
  await refreshState();
}

init();
