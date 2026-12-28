// AuditShield - ISOLATED World Content Script
// Syncs configuration to MAIN world, defeats click-jacking overlays, removes invasive modals,
// unlocks scroll, and provides an interactive manual element zapper.

(() => {
  // Frames de otros dominios dentro de Fiverr: el manifest solo excluye los de fiverr.com
  if ([...location.ancestorOrigins].some((o) => /^https?:\/\/([^/]+\.)?fiverr\.com(:\d+)?$/.test(o))) return;
  if (window.__auditShieldContentInstalled) return;
  window.__auditShieldContentInstalled = true;

  const CFG_EVENT = '__auditshield_cfg_sync__';
  const LOG_EVENT = '__auditshield_block_evt__';
  const HIDDEN_ATTR = 'data-auditshield-hidden';
  const CUSTOM_STYLE_ID = 'auditshield-custom-rules';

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

  const HOST = (() => {
    try {
      return window.location.hostname.toLowerCase();
    } catch {
      return '';
    }
  })();

  let settings = { ...DEFAULT_SETTINGS };
  let effective = {
    enabled: true,
    blockPopups: true,
    blockOverlays: true,
    blockDialogs: true,
    blockRedirects: true,
    strictMode: false
  };

  let sweepTimer = null;
  let observer = null;
  const observedShadowRoots = new WeakSet();
  let pickerActive = false;
  let pickerOverlay = null;
  let pickerTooltip = null;
  let pickerCurrentTarget = null;

  const OVERLAY_KEYWORD_RE =
    /\b(pop[-_]?up|pop[-_]?under|modal|overlay|interstitial|backdrop|lightbox|age[-_]?gate|age[-_]?verify|disclaimer|push[-_]?notif|notif[-_]?bar|floating[-_]?ad|sticky[-_]?ad|corner[-_]?ad|ad[-_]?overlay|ad[-_]?modal|ad[-_]?popup|promo[-_]?pop|splash[-_]?screen|exit[-_]?intent|subscribe[-_]?modal|newsletter[-_]?modal|cam[-_]?pop|live[-_]?cam[-_]?ad)\b/i;

  const SAFE_TAGS = new Set([
    'HTML', 'BODY', 'HEAD', 'SCRIPT', 'STYLE', 'LINK', 'META', 'TITLE',
    'VIDEO', 'AUDIO', 'SOURCE', 'TRACK', 'HEADER', 'NAV', 'MAIN', 'ARTICLE'
  ]);

  function computeEffective() {
    const isDisabled = HOST && Array.isArray(settings.disabledDomains) && settings.disabledDomains.includes(HOST);
    const enabled = Boolean(settings.globalEnabled && !isDisabled);
    const domainStrict = HOST && Array.isArray(settings.strictDomains) && settings.strictDomains.includes(HOST);
    effective = {
      enabled,
      blockPopups: enabled && Boolean(settings.blockPopups),
      blockOverlays: enabled && Boolean(settings.blockOverlays),
      blockDialogs: enabled && Boolean(settings.blockDialogs),
      blockRedirects: enabled && Boolean(settings.blockRedirects),
      strictMode: enabled && Boolean(settings.strictMode || domainStrict)
    };
  }

  function syncToMainWorld() {
    try {
      document.dispatchEvent(new CustomEvent(CFG_EVENT, { detail: { ...effective } }));
    } catch {
      // Ignore
    }
  }

  function reportBlock(category, reason, target) {
    try {
      chrome.runtime.sendMessage({
        type: 'LOG_BLOCK',
        entry: {
          category,
          reason,
          target: String(target || '').slice(0, 260)
        }
      }).catch(() => {});
    } catch {
      // Extension context may have been reloaded
    }
  }

  // Forward MAIN world block events to background
  document.addEventListener(LOG_EVENT, (ev) => {
    const d = ev && ev.detail;
    if (!d) return;
    reportBlock(d.category || 'popup', d.reason || 'Bloqueado', d.target || '');
  });

  function describeElement(el) {
    if (!el || !el.tagName) return 'elemento';
    const tag = el.tagName.toLowerCase();
    const id = el.id ? `#${el.id}` : '';
    let cls = '';
    if (typeof el.className === 'string' && el.className.trim()) {
      cls = '.' + el.className.trim().split(/\s+/).slice(0, 2).join('.');
    }
    return `${tag}${id}${cls}`.slice(0, 120);
  }

  function applyCustomSelectors() {
    const existing = document.getElementById(CUSTOM_STYLE_ID);
    const selectors = (effective.enabled && HOST && settings.hiddenSelectors && settings.hiddenSelectors[HOST]) || [];
    if (!selectors.length) {
      if (existing) existing.remove();
      return;
    }

    const css = selectors
      .map((s) => `${s} { display: none !important; visibility: hidden !important; pointer-events: none !important; }`)
      .join('\n');

    let styleEl = existing;
    if (!styleEl) {
      styleEl = document.createElement('style');
      styleEl.id = CUSTOM_STYLE_ID;
      (document.head || document.documentElement).appendChild(styleEl);
    }
    styleEl.textContent = css;
  }

  function hideElement(el, reason) {
    if (!el || el.nodeType !== 1) return false;
    if (el.getAttribute(HIDDEN_ATTR) === '1') return false;

    el.setAttribute(HIDDEN_ATTR, '1');
    el.style.setProperty('display', 'none', 'important');
    el.style.setProperty('visibility', 'hidden', 'important');
    el.style.setProperty('pointer-events', 'none', 'important');

    reportBlock('overlay', reason, describeElement(el));
    return true;
  }

  function unlockScroll() {
    if (!effective.blockOverlays) return;
    if (document.fullscreenElement) return;

    const targets = [document.documentElement, document.body].filter(Boolean);
    for (const el of targets) {
      try {
        const cs = window.getComputedStyle(el);
        if (cs.overflow === 'hidden' || cs.overflowY === 'hidden' || cs.overflow === 'clip' || cs.overflowY === 'clip') {
          el.style.setProperty('overflow', 'auto', 'important');
          el.style.setProperty('overflow-y', 'auto', 'important');
        }
        if (el === document.body && cs.position === 'fixed') {
          el.style.setProperty('position', 'static', 'important');
        }
      } catch {
        // Ignore
      }
    }
  }

  function containsPrimaryContent(el) {
    if (!el || el.nodeType !== 1) return false;
    if (el.querySelector('main, article')) return true;

    // Protect real video players (large visible <video>)
    const videos = el.querySelectorAll('video');
    for (const v of videos) {
      const r = v.getBoundingClientRect();
      if (r.width >= 280 && r.height >= 160) {
        return true;
      }
    }
    return false;
  }

  function isTransparentClickJacker(el, cs, rect, vw, vh) {
    if (rect.width < 180 || rect.height < 120) return false;
    const areaRatio = (rect.width * rect.height) / Math.max(1, vw * vh);
    if (areaRatio < 0.2) return false;

    const opacity = parseFloat(cs.opacity);
    const isTransparentBg =
      (cs.backgroundColor === 'rgba(0, 0, 0, 0)' || cs.backgroundColor === 'transparent') &&
      cs.backgroundImage === 'none';

    const hasNoVisibleMedia = !el.querySelector('img, video, canvas, svg, picture');
    const textLen = (el.innerText || '').trim().length;
    const zIndex = parseInt(cs.zIndex, 10) || 0;

    // Case 1: Invisible / near-invisible overlay capturing clicks
    if (opacity < 0.15 && (zIndex >= 10 || el.tagName === 'A' || cs.cursor === 'pointer')) {
      return true;
    }

    // Case 2: Completely empty transparent layer on top of page/player
    if (isTransparentBg && hasNoVisibleMedia && textLen === 0 && (zIndex >= 50 || el.tagName === 'A' || cs.cursor === 'pointer')) {
      return true;
    }

    return false;
  }

  function getElementDescriptorText(el) {
    const id = el.id || '';
    const cls = typeof el.className === 'string' ? el.className : '';
    const role = el.getAttribute('role') || '';
    const ariaModal = el.getAttribute('aria-modal') || '';
    return `${id} ${cls} ${role} ${ariaModal}`;
  }

  function isCrossOriginIframe(iframe) {
    try {
      const src = iframe.getAttribute('src') || '';
      if (!src || src.startsWith('about:') || src.startsWith('javascript:')) return false;
      const u = new URL(src, window.location.href);
      return u.origin !== window.location.origin;
    } catch {
      return false;
    }
  }

  function isInvasiveOverlay(el) {
    if (!el || el.nodeType !== 1) return false;
    if (SAFE_TAGS.has(el.tagName)) return false;
    if (el.getAttribute(HIDDEN_ATTR) === '1') return false;
    if (el.id && el.id.startsWith('auditshield-')) return false;

    let cs;
    try {
      cs = window.getComputedStyle(el);
    } catch {
      return false;
    }

    if (cs.display === 'none' || cs.visibility === 'hidden') return false;
    if (cs.pointerEvents === 'none' && parseFloat(cs.opacity) === 0) return false;

    const pos = cs.position;
    if (pos !== 'fixed' && pos !== 'absolute' && pos !== 'sticky') return false;

    const rect = el.getBoundingClientRect();
    if (rect.width < 40 || rect.height < 40) return false;

    const vw = window.innerWidth || document.documentElement.clientWidth || 1280;
    const vh = window.innerHeight || document.documentElement.clientHeight || 720;

    // Never hide top navigation bars or slim footers
    if (pos === 'fixed' || pos === 'sticky') {
      if (rect.top <= 12 && rect.height <= 115 && rect.width >= vw * 0.5) {
        return false;
      }
    }

    // Never wipe out containers holding the main content/player unless explicitly a click-jacker
    if (containsPrimaryContent(el)) {
      return false;
    }

    // 1. Transparent click-jacking traps (very common on adult/streaming sites)
    if (isTransparentClickJacker(el, cs, rect, vw, vh)) {
      return 'Click-jacker transparente';
    }

    const zIndex = parseInt(cs.zIndex, 10) || 0;
    const desc = getElementDescriptorText(el);
    const matchesKeyword = OVERLAY_KEYWORD_RE.test(desc);
    const isAriaModal = el.getAttribute('aria-modal') === 'true' || el.getAttribute('role') === 'dialog';
    const areaRatio = (rect.width * rect.height) / Math.max(1, vw * vh);

    // 2. Fixed full-screen / backdrop / modal overlays
    if (pos === 'fixed') {
      if (isAriaModal && (zIndex >= 100 || areaRatio >= 0.15)) {
        return 'Modal / diálogo emergente';
      }
      if (matchesKeyword && (zIndex >= 50 || areaRatio >= 0.12)) {
        return 'Overlay / popup detectado';
      }
      if (zIndex >= 999 && areaRatio >= 0.35) {
        return 'Capa fija invasiva (z-index alto)';
      }
      // Corner floating ad iframe widget
      if (zIndex >= 100 && rect.width <= 600 && rect.height <= 500) {
        if (el.tagName === 'IFRAME' && isCrossOriginIframe(el)) {
          return 'Iframe flotante externo';
        }
        const ifr = el.querySelector('iframe');
        if (ifr && isCrossOriginIframe(ifr) && (matchesKeyword || zIndex >= 999)) {
          return 'Widget flotante externo';
        }
      }
    }

    // 3. Absolute full-screen backdrops covering almost entire viewport at very high z-index
    if (pos === 'absolute' && zIndex >= 9999 && areaRatio >= 0.6) {
      if (matchesKeyword || isAriaModal) {
        return 'Intersticial / backdrop absoluto';
      }
    }

    return false;
  }

  function removeMetaRefreshes() {
    if (!effective.blockRedirects) return;
    const metas = document.querySelectorAll('meta[http-equiv="refresh" i]');
    for (const meta of metas) {
      const content = meta.getAttribute('content') || '';
      const match = content.match(/url\s*=\s*['"]?([^'";\s]+)/i);
      if (!match) continue;
      try {
        const targetUrl = new URL(match[1], window.location.href);
        if (targetUrl.origin !== window.location.origin || effective.strictMode) {
          meta.remove();
          reportBlock('popup', 'Meta-refresh externo eliminado', targetUrl.href);
        }
      } catch {
        meta.remove();
        reportBlock('popup', 'Meta-refresh eliminado', content);
      }
    }
  }

  function sweepShadowRoot(root, depth = 0) {
    if (!root || depth > 3) return 0;
    if (observer && !observedShadowRoots.has(root)) {
      observedShadowRoots.add(root);
      try {
        observer.observe(root, {
          childList: true,
          subtree: true,
          attributes: true,
          attributeFilter: ['style', 'class']
        });
      } catch {
        // Ignore
      }
    }

    let removed = 0;
    const nodes = root.querySelectorAll('*');
    for (let i = 0; i < nodes.length && i < 250; i++) {
      const el = nodes[i];
      if (el.shadowRoot) {
        removed += sweepShadowRoot(el.shadowRoot, depth + 1);
      }
      const reason = isInvasiveOverlay(el);
      if (reason) {
        if (hideElement(el, `${reason} (Shadow DOM)`)) {
          removed += 1;
        }
      }
    }
    return removed;
  }

  function sweepOverlays() {
    removeMetaRefreshes();
    if (!effective.blockOverlays || !document.body) return 0;

    let removedCount = 0;
    // Check direct children of body and high-likelihood elements for speed
    const candidates = new Set();
    for (const child of document.body.children) {
      candidates.add(child);
    }

    const extra = document.querySelectorAll(
      '[role="dialog"], [aria-modal="true"], [data-auditshield-shadow="1"], iframe, div[style*="fixed"], div[style*="z-index"], a[style*="fixed"], a[style*="z-index"], section[style*="fixed"]'
    );
    for (let i = 0; i < extra.length && i < 400; i++) {
      candidates.add(extra[i]);
    }

    for (const el of candidates) {
      if (el.shadowRoot) {
        removedCount += sweepShadowRoot(el.shadowRoot, 0);
      }
      const reason = isInvasiveOverlay(el);
      if (reason) {
        if (hideElement(el, reason)) {
          removedCount += 1;
        }
      }
    }

    if (removedCount > 0) {
      unlockScroll();
    } else {
      // Still check if body/html is scroll-locked without an active modal
      unlockScroll();
    }

    return removedCount;
  }

  function scheduleSweep() {
    if (!effective.blockOverlays) return;
    if (sweepTimer) return;
    sweepTimer = setTimeout(() => {
      sweepTimer = null;
      sweepOverlays();
    }, 220);
  }

  function startObserver() {
    if (observer || !document.documentElement) return;
    observer = new MutationObserver((mutations) => {
      if (!effective.blockOverlays) return;
      for (const m of mutations) {
        if (m.type === 'childList' && m.addedNodes.length > 0) {
          scheduleSweep();
          return;
        }
        if (m.type === 'attributes' && (m.target === document.body || m.target === document.documentElement)) {
          scheduleSweep();
          return;
        }
      }
    });
    observer.observe(document.documentElement, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['style', 'class']
    });
  }

  // Capture-phase click & pointer guard:
  // 1) Defeats transparent click-jackers BEFORE the site's click handler runs.
  // 2) Records legitimate user intent on visible <a> elements so background.js knows
  //    whether a newly spawned tab was intentional or hijacked.
  function handleUserPointer(ev) {
    if (!effective.enabled || pickerActive) return;

    const target = ev.target && ev.target.nodeType === 1 ? ev.target : null;
    if (!target) return;

    // Check if user clicked an undetected transparent click-jacking overlay
    if (effective.blockOverlays) {
      let cur = target;
      for (let depth = 0; depth < 4 && cur && cur !== document.body && cur !== document.documentElement; depth++) {
        const cs = window.getComputedStyle(cur);
        if (cs.position === 'fixed' || cs.position === 'absolute') {
          const rect = cur.getBoundingClientRect();
          const vw = window.innerWidth || 1280;
          const vh = window.innerHeight || 720;
          if (isTransparentClickJacker(cur, cs, rect, vw, vh)) {
            ev.preventDefault();
            ev.stopImmediatePropagation();
            hideElement(cur, 'Click-jacker interceptado al clic');
            unlockScroll();
            return;
          }
        }
        cur = cur.parentElement;
      }
    }

    // Track legitimate clicks on visible anchors
    const anchor = target.closest ? target.closest('a[href]') : null;
    if (anchor) {
      const href = anchor.href || '';
      const anchorTarget = (anchor.getAttribute('target') || '').toLowerCase();
      const isModifier = Boolean(ev.ctrlKey || ev.metaKey || ev.shiftKey || ev.button === 1);

      // In Strict Mode, prevent target="_blank" from spawning a new tab
      if (effective.strictMode && ev.type === 'click' && (anchorTarget === '_blank' || anchorTarget === '_new')) {
        if (!isModifier) {
          ev.preventDefault();
          ev.stopImmediatePropagation();
          reportBlock('popup', 'Enlace _blank bloqueado (Estricto)', href);
          return;
        }
      }

      if (ev.isTrusted && href && !href.startsWith('javascript:')) {
        try {
          const cs = window.getComputedStyle(anchor);
          const rect = anchor.getBoundingClientRect();
          const isVisible =
            cs.display !== 'none' &&
            cs.visibility !== 'hidden' &&
            parseFloat(cs.opacity) >= 0.2 &&
            rect.width > 4 &&
            rect.height > 4;

          if (isVisible) {
            let sameOrigin = false;
            try {
              sameOrigin = new URL(href, window.location.href).origin === window.location.origin;
            } catch {
              sameOrigin = false;
            }
            chrome.runtime.sendMessage({
              type: 'USER_INTENT_NAV',
              url: href,
              sameOrigin,
              modifier: isModifier
            }).catch(() => {});
          }
        } catch {
          // Ignore
        }
      }
    }
  }

  document.addEventListener('mousedown', handleUserPointer, true);
  document.addEventListener('click', handleUserPointer, true);
  document.addEventListener('auxclick', handleUserPointer, true);

  // ---------------- Interactive Element Zapper (Manual Picker) ----------------
  function buildCssSelector(el) {
    if (!el || el.nodeType !== 1) return '';
    if (el.id && /^[a-zA-Z][\w-]*$/.test(el.id)) {
      return `#${CSS.escape(el.id)}`;
    }
    const parts = [];
    let cur = el;
    for (let depth = 0; depth < 4 && cur && cur !== document.body && cur !== document.documentElement; depth++) {
      let part = cur.tagName.toLowerCase();
      if (cur.id && /^[a-zA-Z][\w-]*$/.test(cur.id)) {
        parts.unshift(`#${CSS.escape(cur.id)}`);
        break;
      }
      if (typeof cur.className === 'string' && cur.className.trim()) {
        const classes = cur.className
          .trim()
          .split(/\s+/)
          .filter((c) => c.length > 1 && c.length < 40 && !/^\d/.test(c))
          .slice(0, 2);
        if (classes.length) {
          part += '.' + classes.map((c) => CSS.escape(c)).join('.');
        }
      }
      parts.unshift(part);
      cur = cur.parentElement;
    }
    return parts.join(' > ');
  }

  function stopPicker() {
    pickerActive = false;
    pickerCurrentTarget = null;
    if (pickerOverlay) pickerOverlay.remove();
    if (pickerTooltip) pickerTooltip.remove();
    pickerOverlay = null;
    pickerTooltip = null;
    document.removeEventListener('mousemove', onPickerMove, true);
    document.removeEventListener('click', onPickerClick, true);
    document.removeEventListener('keydown', onPickerKey, true);
  }

  function onPickerMove(ev) {
    if (!pickerActive || !pickerOverlay) return;
    const el = document.elementFromPoint(ev.clientX, ev.clientY);
    if (!el || el === pickerOverlay || el === pickerTooltip || el === document.body || el === document.documentElement) {
      return;
    }
    pickerCurrentTarget = el;
    const rect = el.getBoundingClientRect();
    pickerOverlay.style.left = `${rect.left}px`;
    pickerOverlay.style.top = `${rect.top}px`;
    pickerOverlay.style.width = `${rect.width}px`;
    pickerOverlay.style.height = `${rect.height}px`;
    pickerOverlay.style.display = 'block';

    if (pickerTooltip) {
      pickerTooltip.textContent = `AuditShield Zapper: Clic para ocultar <${describeElement(el)}>  •  ESC para cancelar`;
    }
  }

  async function onPickerClick(ev) {
    if (!pickerActive) return;
    ev.preventDefault();
    ev.stopImmediatePropagation();

    const target = pickerCurrentTarget;
    stopPicker();

    if (target && target !== document.body && target !== document.documentElement) {
      const selector = buildCssSelector(target);
      hideElement(target, 'Ocultado manualmente (Zapper)');
      unlockScroll();

      if (selector && HOST) {
        const nextHidden = { ...(settings.hiddenSelectors || {}) };
        const list = Array.isArray(nextHidden[HOST]) ? [...nextHidden[HOST]] : [];
        if (!list.includes(selector)) {
          list.push(selector);
          nextHidden[HOST] = list;
          settings.hiddenSelectors = nextHidden;
          try {
            await chrome.runtime.sendMessage({
              type: 'UPDATE_SETTINGS',
              patch: { hiddenSelectors: nextHidden }
            });
          } catch {
            // Ignore
          }
          applyCustomSelectors();
        }
      }
    }
  }

  function onPickerKey(ev) {
    if (ev.key === 'Escape') {
      ev.preventDefault();
      stopPicker();
    }
  }

  function startPicker() {
    if (window !== window.top) return; // Run picker only in top frame
    if (pickerActive) stopPicker();
    pickerActive = true;

    pickerOverlay = document.createElement('div');
    pickerOverlay.id = 'auditshield-picker-box';
    Object.assign(pickerOverlay.style, {
      position: 'fixed',
      zIndex: '2147483646',
      pointerEvents: 'none',
      border: '2px solid #ef4444',
      background: 'rgba(239, 68, 68, 0.22)',
      borderRadius: '4px',
      display: 'none',
      boxSizing: 'border-box'
    });

    pickerTooltip = document.createElement('div');
    pickerTooltip.id = 'auditshield-picker-tip';
    pickerTooltip.textContent = 'AuditShield Zapper: Pasa el cursor y haz clic para ocultar un elemento  •  ESC para cancelar';
    Object.assign(pickerTooltip.style, {
      position: 'fixed',
      top: '12px',
      left: '50%',
      transform: 'translateX(-50%)',
      zIndex: '2147483647',
      background: '#0f172a',
      color: '#f8fafc',
      border: '1px solid #ef4444',
      padding: '8px 14px',
      borderRadius: '8px',
      fontFamily: 'system-ui, -apple-system, sans-serif',
      fontSize: '13px',
      fontWeight: '600',
      boxShadow: '0 8px 24px rgba(0,0,0,0.45)',
      pointerEvents: 'none'
    });

    document.documentElement.appendChild(pickerOverlay);
    document.documentElement.appendChild(pickerTooltip);

    document.addEventListener('mousemove', onPickerMove, true);
    document.addEventListener('click', onPickerClick, true);
    document.addEventListener('keydown', onPickerKey, true);
  }

  function restoreHiddenElements() {
    let count = 0;
    const unhideIn = (root) => {
      if (!root) return;
      const hidden = root.querySelectorAll(`[${HIDDEN_ATTR}="1"]`);
      for (const el of hidden) {
        el.removeAttribute(HIDDEN_ATTR);
        el.style.removeProperty('display');
        el.style.removeProperty('visibility');
        el.style.removeProperty('pointer-events');
        count += 1;
      }
      const shadows = root.querySelectorAll('[data-auditshield-shadow="1"]');
      for (const host of shadows) {
        if (host.shadowRoot) unhideIn(host.shadowRoot);
      }
    };
    unhideIn(document);
    const styleEl = document.getElementById(CUSTOM_STYLE_ID);
    if (styleEl) styleEl.remove();
    return count;
  }

  // Listen to messages from popup UI
  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (!msg || !msg.type) return false;

    if (msg.type === 'SWEEP_NOW') {
      const removed = sweepOverlays();
      unlockScroll();
      sendResponse({ ok: true, removed });
      return false;
    }

    if (msg.type === 'START_PICKER') {
      startPicker();
      sendResponse({ ok: true });
      return false;
    }

    if (msg.type === 'RESTORE_HIDDEN') {
      const restored = restoreHiddenElements();
      sendResponse({ ok: true, restored });
      return false;
    }

    return false;
  });

  // React to live settings updates
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes.settings && changes.settings.newValue) {
      settings = { ...DEFAULT_SETTINGS, ...changes.settings.newValue };
      computeEffective();
      syncToMainWorld();
      applyCustomSelectors();
      if (effective.blockOverlays) {
        scheduleSweep();
      }
    }
  });

  // Initial load
  chrome.storage.local.get('settings', (data) => {
    if (data && data.settings) {
      settings = { ...DEFAULT_SETTINGS, ...data.settings };
    }
    computeEffective();
    syncToMainWorld();
    applyCustomSelectors();

    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', () => {
        applyCustomSelectors();
        startObserver();
        sweepOverlays();
      }, { once: true });
    } else {
      startObserver();
      sweepOverlays();
    }
    window.addEventListener('load', () => {
      scheduleSweep();
    }, { once: true });
  });
})();
