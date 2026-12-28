// AuditShield - Background Service Worker (Manifest V3)
// Tracks per-tab protection state, kills unauthorized popups/pop-unders, and logs audit events.

const DEFAULT_SETTINGS = {
  globalEnabled: true,
  blockPopups: true,
  blockOverlays: true,
  blockDialogs: true,
  blockNetworkAds: true,
  blockRedirects: true,
  strictMode: false,
  disabledDomains: [],
  strictDomains: [],
  hiddenSelectors: {}
};

// Always off here. Keep in sync with exclude_matches in manifest.json and the frame check in the content scripts
const ALWAYS_OFF = ['fiverr.com'];
const isAlwaysOff = (host) => ALWAYS_OFF.some((d) => host === d || host.endsWith(`.${d}`));

const DNR_RULESET_ID = 'popunder_rules';
const DNR_ALLOW_RULE_ID = 10001;

const MAX_LOGS_PER_TAB = 60;
const USER_INTENT_TTL_MS = 1500;

let cachedSettings = { ...DEFAULT_SETTINGS };
let settingsLoaded = false;

// Per-tab state. Logs, stats and the last active tab are mirrored in storage.session
// because Chrome stops the service worker when idle.
const tabLogs = new Map();       // tabId -> Array<LogEntry>
const tabStats = new Map();      // tabId -> { popups: 0, overlays: 0, dialogs: 0, total: 0 }
const userIntents = new Map();   // tabId -> { url, sameOrigin, modifier, ts }
let lastActiveTabId = null;

const tabKey = (tabId) => `tab:${tabId}`;

const tabStateReady = chrome.storage.session.get(null).then((data) => {
  for (const [key, value] of Object.entries(data)) {
    if (!key.startsWith('tab:')) continue;
    const tabId = Number(key.slice(4));
    tabLogs.set(tabId, value.logs);
    tabStats.set(tabId, value.stats);
  }
  lastActiveTabId ??= data.lastActiveTabId ?? null;
}).catch((err) => console.warn('[AuditShield] Error loading tab state:', err));

async function syncDeclarativeRules() {
  if (!chrome.declarativeNetRequest) return;
  try {
    const enableRuleset = Boolean(cachedSettings.globalEnabled && cachedSettings.blockNetworkAds);
    await chrome.declarativeNetRequest.updateEnabledRulesets({
      enableRulesetIds: enableRuleset ? [DNR_RULESET_ID] : [],
      disableRulesetIds: enableRuleset ? [] : [DNR_RULESET_ID]
    });

    const existing = await chrome.declarativeNetRequest.getDynamicRules();
    const removeRuleIds = existing.map((r) => r.id);

    const userDomains = Array.isArray(cachedSettings.disabledDomains)
      ? cachedSettings.disabledDomains.filter((d) => typeof d === 'string' && d.trim().length > 0)
      : [];
    const disabledDomains = [...new Set([...ALWAYS_OFF, ...userDomains])];

    const addRules = [];
    if (enableRuleset && disabledDomains.length > 0) {
      addRules.push({
        id: DNR_ALLOW_RULE_ID,
        priority: 100,
        action: { type: 'allow' },
        condition: {
          initiatorDomains: disabledDomains,
          resourceTypes: ['script', 'sub_frame', 'xmlhttprequest', 'ping', 'other']
        }
      });
    }

    await chrome.declarativeNetRequest.updateDynamicRules({
      removeRuleIds,
      addRules
    });
  } catch (err) {
    console.warn('[AuditShield] DNR sync error:', err);
  }
}

async function ensureSettings() {
  if (settingsLoaded) return cachedSettings;
  try {
    const data = await chrome.storage.local.get('settings');
    if (data && data.settings) {
      cachedSettings = { ...DEFAULT_SETTINGS, ...data.settings };
    } else {
      await chrome.storage.local.set({ settings: cachedSettings });
    }
    settingsLoaded = true;
    await syncDeclarativeRules();
  } catch (err) {
    console.warn('[AuditShield] Error loading settings:', err);
  }
  return cachedSettings;
}

function getHostname(url) {
  if (!url) return '';
  try {
    const u = new URL(url);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return '';
    return u.hostname.toLowerCase();
  } catch {
    return '';
  }
}

function getOrigin(url) {
  if (!url) return '';
  try {
    return new URL(url).origin;
  } catch {
    return '';
  }
}

function getEffectiveConfigForUrl(url, settings = cachedSettings) {
  const host = getHostname(url);
  const isDisabledDomain = host && Array.isArray(settings.disabledDomains) && settings.disabledDomains.includes(host);
  const alwaysOff = isAlwaysOff(host);
  const enabled = Boolean(settings.globalEnabled && !isDisabledDomain && !alwaysOff);
  const domainStrict = host && Array.isArray(settings.strictDomains) && settings.strictDomains.includes(host);

  return {
    enabled,
    host,
    blockPopups: enabled && Boolean(settings.blockPopups),
    blockOverlays: enabled && Boolean(settings.blockOverlays),
    blockDialogs: enabled && Boolean(settings.blockDialogs),
    strictMode: enabled && Boolean(settings.strictMode || domainStrict)
  };
}

function updateBadge(tabId) {
  if (typeof tabId !== 'number' || tabId < 0) return;
  const stats = tabStats.get(tabId);
  const count = stats ? stats.total : 0;
  const text = count > 99 ? '99+' : (count > 0 ? String(count) : '');
  chrome.action.setBadgeText({ tabId, text }).catch(() => {});
  chrome.action.setBadgeBackgroundColor({ tabId, color: '#dc2626' }).catch(() => {});
  chrome.action.setBadgeTextColor?.({ tabId, color: '#ffffff' }).catch(() => {});
}

// Gray icon wherever protection is off
function updateIcon(tab) {
  if (!tab || typeof tab.id !== 'number') return;
  const host = getHostname(tab.url);
  const on = host ? getEffectiveConfigForUrl(tab.url).enabled : Boolean(cachedSettings.globalEnabled);
  const name = on ? 'icon' : 'off';
  chrome.action.setIcon({
    tabId: tab.id,
    path: { 16: `icons/${name}16.png`, 48: `icons/${name}48.png`, 128: `icons/${name}128.png` }
  }).catch(() => {});
  const where = !cachedSettings.globalEnabled ? 'Apagado en todos los sitios' : (on ? 'Encendido' : 'Apagado en este sitio');
  chrome.action.setTitle({ tabId: tab.id, title: `AuditShield · ${where}` }).catch(() => {});
}

async function updateAllIcons() {
  await ensureSettings();
  (await chrome.tabs.query({})).forEach(updateIcon);
}

async function saveSettings(patch) {
  await ensureSettings();
  cachedSettings = { ...DEFAULT_SETTINGS, ...cachedSettings, ...patch };
  await chrome.storage.local.set({ settings: cachedSettings });
}

// Turning a site on also turns the extension on if it was globally off
async function toggleSite(host) {
  if (!host || isAlwaysOff(host)) return;
  await ensureSettings();
  const others = cachedSettings.disabledDomains.filter((d) => d !== host);
  const isOn = cachedSettings.globalEnabled && others.length === cachedSettings.disabledDomains.length;
  await saveSettings(isOn
    ? { disabledDomains: [...others, host] }
    : { globalEnabled: true, disabledDomains: others });
}

async function recordBlock(tabId, entry) {
  if (typeof tabId !== 'number' || tabId < 0) return;
  await tabStateReady;

  const stats = tabStats.get(tabId) || { popups: 0, overlays: 0, dialogs: 0, total: 0 };
  const category = entry.category || 'popup';
  if (category === 'overlay') stats.overlays += 1;
  else if (category === 'dialog') stats.dialogs += 1;
  else stats.popups += 1;
  stats.total += 1;
  tabStats.set(tabId, stats);

  const logs = tabLogs.get(tabId) || [];
  logs.unshift({
    ts: Date.now(),
    category,
    reason: entry.reason || 'Bloqueado',
    target: String(entry.target || entry.url || entry.detail || '').slice(0, 260)
  });
  if (logs.length > MAX_LOGS_PER_TAB) logs.length = MAX_LOGS_PER_TAB;
  tabLogs.set(tabId, logs);

  updateBadge(tabId);
  await chrome.storage.session.set({ [tabKey(tabId)]: { logs, stats } });
}

async function forgetTab(tabId) {
  userIntents.delete(tabId);
  await tabStateReady;
  tabLogs.delete(tabId);
  tabStats.delete(tabId);
  await chrome.storage.session.remove(tabKey(tabId));
}

async function clearTabState(tabId) {
  await forgetTab(tabId);
  updateBadge(tabId);
}

function isUrlMatchingIntent(intentUrl, targetUrl) {
  if (!intentUrl || !targetUrl) return false;
  if (intentUrl === targetUrl) return true;
  try {
    const a = new URL(intentUrl);
    const b = new URL(targetUrl);
    // Allow same origin + same pathname (ignoring tracking params or hash)
    return a.origin === b.origin && a.pathname === b.pathname;
  } catch {
    return false;
  }
}

// Keep cached settings in sync
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && changes.settings && changes.settings.newValue) {
    cachedSettings = { ...DEFAULT_SETTINGS, ...changes.settings.newValue };
    settingsLoaded = true;
    syncDeclarativeRules();
    updateAllIcons();
  }
});

chrome.runtime.onInstalled.addListener(updateAllIcons);
chrome.runtime.onStartup.addListener(updateAllIcons);

chrome.commands.onCommand.addListener(async (command, tab) => {
  if (command === 'toggle-site') await toggleSite(getHostname(tab?.url));
});

chrome.tabs.onActivated.addListener((activeInfo) => {
  lastActiveTabId = activeInfo.tabId;
  chrome.storage.session.set({ lastActiveTabId });
});

chrome.tabs.onRemoved.addListener(forgetTab);

chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  if (changeInfo.status === 'loading' && changeInfo.url) {
    // Reset stats on full top-level navigation to a new URL
    clearTabState(tabId);
  }
  // Chrome resets the per-tab icon on navigation
  if (changeInfo.status) ensureSettings().then(() => updateIcon(tab));
});

// Intercept new tabs / windows created from an existing page (pop-ups & pop-unders)
chrome.webNavigation.onCreatedNavigationTarget.addListener(async (details) => {
  await ensureSettings();
  const { sourceTabId, tabId, url } = details;
  if (!sourceTabId || sourceTabId < 0 || !tabId) return;

  let sourceTab;
  try {
    sourceTab = await chrome.tabs.get(sourceTabId);
  } catch {
    return;
  }

  const cfg = getEffectiveConfigForUrl(sourceTab.url);
  if (!cfg.blockPopups) return;

  let newTab = null;
  let newWin = null;
  try {
    newTab = await chrome.tabs.get(tabId);
    if (newTab && newTab.windowId) {
      newWin = await chrome.windows.get(newTab.windowId);
    }
  } catch {
    // Tab may already be gone
    return;
  }

  const isPopupWindow = newWin && newWin.type === 'popup';
  const isBackgroundTab = newTab && newTab.active === false;

  const intent = userIntents.get(sourceTabId);
  const intentFresh = intent && (Date.now() - intent.ts) <= USER_INTENT_TTL_MS;

  let shouldBlock = false;
  let blockReason = 'Pestaña emergente';

  if (cfg.strictMode) {
    shouldBlock = true;
    blockReason = isPopupWindow ? 'Ventana pop-up (Estricto)' : 'Nueva pestaña bloqueada (Estricto)';
  } else if (isPopupWindow) {
    shouldBlock = true;
    blockReason = 'Ventana pop-up';
  } else if (isBackgroundTab && !(intentFresh && intent.modifier)) {
    shouldBlock = true;
    blockReason = 'Pop-under en segundo plano';
  } else if (!intentFresh) {
    // No trusted user click on a visible <a> preceded this navigation target
    shouldBlock = true;
    blockReason = 'Pop-up sin clic legítimo';
  } else if (intent.url && url && url !== 'about:blank' && !isUrlMatchingIntent(intent.url, url)) {
    // User clicked link A, site hijacked it to open URL B
    shouldBlock = true;
    blockReason = 'Secuestro de clic (URL alterada)';
  }

  if (shouldBlock) {
    try {
      await chrome.tabs.remove(tabId);
    } catch {
      // Already closed
    }
    // Restore focus back to the auditor's tab
    try {
      await chrome.tabs.update(sourceTabId, { active: true });
      if (sourceTab.windowId) {
        await chrome.windows.update(sourceTab.windowId, { focused: true });
      }
    } catch {
      // Ignore focus errors
    }

    recordBlock(sourceTabId, {
      category: 'popup',
      reason: blockReason,
      target: url || newTab.pendingUrl || newTab.url || 'about:blank'
    });
  }
});

// Fallback catcher for standalone popup windows created outside webNavigation events
chrome.windows.onCreated.addListener(async (win) => {
  if (!win || win.type !== 'popup' || !win.id) return;
  await ensureSettings();
  await tabStateReady;

  if (!lastActiveTabId) return;
  let sourceTab;
  try {
    sourceTab = await chrome.tabs.get(lastActiveTabId);
  } catch {
    return;
  }

  const cfg = getEffectiveConfigForUrl(sourceTab.url);
  if (!cfg.blockPopups) return;

  // Never close chrome-extension:// windows
  let popupUrl = '';
  try {
    const tabs = await chrome.tabs.query({ windowId: win.id });
    popupUrl = tabs[0]?.pendingUrl || tabs[0]?.url || '';
    if (popupUrl.startsWith('chrome-extension://') || popupUrl.startsWith('chrome://') || popupUrl.startsWith('edge://')) {
      return;
    }
  } catch {
    // Continue
  }

  try {
    await chrome.windows.remove(win.id);
    recordBlock(lastActiveTabId, {
      category: 'popup',
      reason: 'Ventana emergente (popup)',
      target: popupUrl || 'Ventana sin URL'
    });
  } catch {
    // Already closed
  }
});

// Message hub between content scripts & popup UI
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!message || !message.type) return false;

  if (message.type === 'LOG_BLOCK') {
    const tabId = sender.tab?.id;
    if (typeof tabId === 'number') {
      recordBlock(tabId, message.entry || {});
    }
    sendResponse({ ok: true });
    return false;
  }

  if (message.type === 'USER_INTENT_NAV') {
    const tabId = sender.tab?.id;
    if (typeof tabId === 'number') {
      userIntents.set(tabId, {
        url: message.url || '',
        sameOrigin: Boolean(message.sameOrigin),
        modifier: Boolean(message.modifier),
        ts: Date.now()
      });
    }
    sendResponse({ ok: true });
    return false;
  }

  if (message.type === 'GET_TAB_STATE') {
    (async () => {
      await ensureSettings();
      await tabStateReady;
      const tabId = message.tabId;
      const stats = tabStats.get(tabId) || { popups: 0, overlays: 0, dialogs: 0, total: 0 };
      const logs = tabLogs.get(tabId) || [];
      sendResponse({
        settings: cachedSettings,
        alwaysOff: ALWAYS_OFF,
        stats,
        logs
      });
    })();
    return true;
  }

  if (message.type === 'UPDATE_SETTINGS') {
    (async () => {
      await saveSettings(message.patch || {});
      sendResponse({ ok: true, settings: cachedSettings });
    })();
    return true;
  }

  if (message.type === 'TOGGLE_SITE') {
    (async () => {
      await toggleSite(message.host);
      sendResponse({ ok: true, settings: cachedSettings });
    })();
    return true;
  }

  if (message.type === 'CLEAR_TAB_LOGS') {
    (async () => {
      if (typeof message.tabId === 'number') await clearTabState(message.tabId);
      sendResponse({ ok: true });
    })();
    return true;
  }

  return false;
});

ensureSettings();
