// AuditShield - MAIN World Guard
// Runs at document_start directly in the page's JavaScript context BEFORE site scripts execute.

(() => {
  // Frames de otros dominios dentro de Fiverr: el manifest solo excluye los de fiverr.com
  if ([...location.ancestorOrigins].some((o) => /^https?:\/\/([^/]+\.)?fiverr\.com(:\d+)?$/.test(o))) return;
  if (window.__auditShieldMainInstalled) return;
  try {
    Object.defineProperty(window, '__auditShieldMainInstalled', {
      value: true,
      configurable: false,
      enumerable: false,
      writable: false
    });
  } catch {
    return;
  }

  const CFG_EVENT = '__auditshield_cfg_sync__';
  const LOG_EVENT = '__auditshield_block_evt__';

  // Safe-by-default until isolated content script delivers stored per-site config (~1-3ms)
  const config = {
    enabled: true,
    blockPopups: true,
    blockOverlays: true,
    blockDialogs: true,
    blockRedirects: true,
    strictMode: false
  };

  let lastTrustedAnchor = { url: '', ts: 0 };

  function emitBlock(category, reason, target) {
    try {
      document.dispatchEvent(
        new CustomEvent(LOG_EVENT, {
          detail: {
            category,
            reason,
            target: String(target || '').slice(0, 260)
          }
        })
      );
    } catch {
      // Ignore if document is unavailable
    }
  }

  document.addEventListener(CFG_EVENT, (ev) => {
    const d = ev && ev.detail;
    if (!d || typeof d !== 'object') return;
    if (typeof d.enabled === 'boolean') config.enabled = d.enabled;
    if (typeof d.blockPopups === 'boolean') config.blockPopups = d.blockPopups;
    if (typeof d.blockOverlays === 'boolean') config.blockOverlays = d.blockOverlays;
    if (typeof d.blockDialogs === 'boolean') config.blockDialogs = d.blockDialogs;
    if (typeof d.blockRedirects === 'boolean') config.blockRedirects = d.blockRedirects;
    if (typeof d.strictMode === 'boolean') config.strictMode = d.strictMode;
  });

  // Return a convincing dummy Window proxy so aggressive ad scripts
  // (PopAds, ExoClick, PopCash, etc.) think the popup succeeded and don't redirect the current tab.
  function createFakeWindow(url) {
    const resolvedUrl = String(url || 'about:blank');
    const fakeLocation = {
      href: resolvedUrl,
      assign() {},
      replace() {},
      reload() {},
      toString() {
        return resolvedUrl;
      }
    };

    const fakeDoc = {
      open() { return this; },
      write() {},
      writeln() {},
      close() {},
      createElement() {
        return {
          style: {},
          setAttribute() {},
          appendChild() {},
          addEventListener() {}
        };
      },
      body: { appendChild() {}, style: {} },
      head: { appendChild() {} }
    };

    const base = {
      closed: false,
      opener: window,
      name: '',
      location: fakeLocation,
      document: fakeDoc,
      focus() {},
      blur() {},
      close() {
        this.closed = true;
      },
      postMessage() {},
      addEventListener() {},
      removeEventListener() {},
      resizeTo() {},
      moveTo() {},
      scrollTo() {}
    };

    return new Proxy(base, {
      get(target, prop) {
        if (prop in target) return target[prop];
        return () => {};
      },
      set(target, prop, value) {
        target[prop] = value;
        return true;
      }
    });
  }

  // 1. Guard window.open (and iframe.contentWindow.open bypass)
  const nativeOpen = window.open;
  function guardedOpen(url, target, features) {
    if (config.enabled && config.blockPopups) {
      // Allow self-navigation only if target is explicitly '_self' and not strictMode
      if (target === '_self' && !config.strictMode) {
        return nativeOpen.apply(this, arguments);
      }
      emitBlock('popup', 'window.open()', url || '(vacío)');
      return createFakeWindow(url);
    }
    return nativeOpen.apply(this, arguments);
  }

  try {
    // Accessor instead of read-only: sites like LinkedIn reassign window.open and crash if that throws
    let pageOpen = guardedOpen;
    Object.defineProperty(window, 'open', {
      get() {
        return config.enabled && config.blockPopups ? guardedOpen : pageOpen;
      },
      set(fn) {
        pageOpen = fn;
      },
      configurable: false
    });
  } catch {
    try {
      window.open = guardedOpen;
    } catch {
      // Ignore
    }
  }

  // Defeat the classic `iframe = document.createElement('iframe'); iframe.contentWindow.open(...)` bypass
  try {
    const iframeDesc = Object.getOwnPropertyDescriptor(HTMLIFrameElement.prototype, 'contentWindow');
    if (iframeDesc && typeof iframeDesc.get === 'function') {
      Object.defineProperty(HTMLIFrameElement.prototype, 'contentWindow', {
        configurable: true,
        get() {
          const win = iframeDesc.get.call(this);
          if (win && config.enabled && config.blockPopups) {
            try {
              if (win.open !== guardedOpen) {
                Object.defineProperty(win, 'open', {
                  get: () => guardedOpen,
                  set() {},
                  configurable: false
                });
              }
            } catch {
              // Cross-origin iframe - cannot access, which is expected
            }
          }
          return win;
        }
      });
    }
  } catch {
    // Ignore
  }

  // 2. Neutralize window.blur() used by pop-unders to hide the active window
  const nativeBlur = window.blur;
  try {
    window.blur = function guardedBlur() {
      if (config.enabled && config.blockPopups) {
        return;
      }
      return nativeBlur.apply(this, arguments);
    };
  } catch {
    // Ignore
  }

  // Helper to check if an anchor is hidden or detached (classic synthetic pop-under trigger)
  function isSuspiciousAnchor(anchor) {
    if (!anchor) return false;
    if (!anchor.isConnected) return true;
    const target = (anchor.getAttribute('target') || anchor.target || '').toLowerCase();
    if (target === '_blank' || target === '_new') return true;
    try {
      const style = window.getComputedStyle(anchor);
      if (style.display === 'none' || style.visibility === 'hidden' || parseFloat(style.opacity) < 0.1) {
        return true;
      }
      const rect = anchor.getBoundingClientRect();
      if (rect.width <= 2 || rect.height <= 2) return true;
    } catch {
      // Ignore
    }
    return false;
  }

  // 3. Guard synthetic HTMLAnchorElement.prototype.click()
  const nativeAnchorClick = HTMLAnchorElement.prototype.click;
  try {
    HTMLAnchorElement.prototype.click = function guardedAnchorClick() {
      if (config.enabled && config.blockPopups) {
        if (config.strictMode || isSuspiciousAnchor(this)) {
          emitBlock('popup', 'a.click() sintético', this.href || this.getAttribute('href') || '(sin URL)');
          return;
        }
      }
      return nativeAnchorClick.apply(this, arguments);
    };
  } catch {
    // Ignore
  }

  // 4. Guard synthetic dispatchEvent(new MouseEvent('click')) on anchors
  const nativeDispatchEvent = EventTarget.prototype.dispatchEvent;
  try {
    EventTarget.prototype.dispatchEvent = function guardedDispatchEvent(event) {
      if (
        config.enabled &&
        config.blockPopups &&
        this instanceof HTMLAnchorElement &&
        event &&
        (event.type === 'click' || event.type === 'auxclick')
      ) {
        if (config.strictMode || isSuspiciousAnchor(this)) {
          emitBlock('popup', 'dispatchEvent(click) en <a>', this.href || this.getAttribute('href') || '(sin URL)');
          return false;
        }
      }
      return nativeDispatchEvent.apply(this, arguments);
    };
  } catch {
    // Ignore
  }

  // 5. Guard synthetic HTMLFormElement.prototype.submit() / requestSubmit() with target="_blank"
  const nativeFormSubmit = HTMLFormElement.prototype.submit;
  try {
    HTMLFormElement.prototype.submit = function guardedFormSubmit() {
      if (config.enabled && config.blockPopups) {
        const target = (this.getAttribute('target') || this.target || '').toLowerCase();
        if (target === '_blank' || target === '_new' || !this.isConnected) {
          emitBlock('popup', 'form.submit(_blank)', this.action || '(sin action)');
          return;
        }
      }
      return nativeFormSubmit.apply(this, arguments);
    };
  } catch {
    // Ignore
  }

  if (typeof HTMLFormElement.prototype.requestSubmit === 'function') {
    const nativeRequestSubmit = HTMLFormElement.prototype.requestSubmit;
    try {
      HTMLFormElement.prototype.requestSubmit = function guardedRequestSubmit() {
        if (config.enabled && config.blockPopups) {
          const target = (this.getAttribute('target') || this.target || '').toLowerCase();
          if (target === '_blank' || target === '_new' || !this.isConnected) {
            emitBlock('popup', 'form.requestSubmit(_blank)', this.action || '(sin action)');
            return;
          }
        }
        return nativeRequestSubmit.apply(this, arguments);
      };
    } catch {
      // Ignore
    }
  }

  // 6. Guard native dialogs (alert, confirm, prompt)
  const nativeAlert = window.alert;
  const nativeConfirm = window.confirm;
  const nativePrompt = window.prompt;

  try {
    window.alert = function guardedAlert(msg) {
      if (config.enabled && config.blockDialogs) {
        emitBlock('dialog', 'alert() bloqueado', msg || '(vacío)');
        return undefined;
      }
      return nativeAlert.apply(this, arguments);
    };

    window.confirm = function guardedConfirm(msg) {
      if (config.enabled && config.blockDialogs) {
        emitBlock('dialog', 'confirm() bloqueado', msg || '(vacío)');
        return false;
      }
      return nativeConfirm.apply(this, arguments);
    };

    window.prompt = function guardedPrompt(msg) {
      if (config.enabled && config.blockDialogs) {
        emitBlock('dialog', 'prompt() bloqueado', msg || '(vacío)');
        return null;
      }
      return nativePrompt.apply(this, arguments);
    };
  } catch {
    // Ignore
  }

  // 7. Block beforeunload traps ("¿Seguro que deseas salir?")
  const nativeAddEventListener = EventTarget.prototype.addEventListener;
  try {
    EventTarget.prototype.addEventListener = function guardedAddEventListener(type, listener, options) {
      if (
        config.enabled &&
        config.blockDialogs &&
        this === window &&
        typeof type === 'string' &&
        type.toLowerCase() === 'beforeunload'
      ) {
        emitBlock('dialog', 'Trampa beforeunload bloqueada', window.location.href);
        return;
      }
      return nativeAddEventListener.apply(this, arguments);
    };
  } catch {
    // Ignore
  }

  try {
    let savedBeforeUnload = null;
    Object.defineProperty(window, 'onbeforeunload', {
      configurable: true,
      get() {
        return config.enabled && config.blockDialogs ? null : savedBeforeUnload;
      },
      set(fn) {
        if (config.enabled && config.blockDialogs && fn) {
          emitBlock('dialog', 'onbeforeunload bloqueado', window.location.href);
          return;
        }
        savedBeforeUnload = fn;
      }
    });
  } catch {
    // Ignore
  }

  // 8. Block Notification permission spam
  try {
    if (typeof window.Notification === 'function' && typeof window.Notification.requestPermission === 'function') {
      const nativeReqPerm = window.Notification.requestPermission.bind(window.Notification);
      window.Notification.requestPermission = function guardedRequestPermission(cb) {
        if (config.enabled && config.blockDialogs) {
          emitBlock('dialog', 'Notificación bloqueada', window.location.hostname);
          if (typeof cb === 'function') {
            try { cb('denied'); } catch { /* ignore */ }
          }
          return Promise.resolve('denied');
        }
        return nativeReqPerm(cb);
      };
    }
  } catch {
    // Ignore
  }

  // 9. Track genuine user clicks on visible <a> elements for same-tab redirect validation
  function recordTrustedAnchor(ev) {
    if (!ev || !ev.isTrusted) return;
    const t = ev.target && ev.target.nodeType === 1 ? ev.target : null;
    if (!t || !t.closest) return;
    const a = t.closest('a[href]');
    if (!a || !a.href || a.href.startsWith('javascript:')) return;
    try {
      const cs = window.getComputedStyle(a);
      const rect = a.getBoundingClientRect();
      if (
        cs.display !== 'none' &&
        cs.visibility !== 'hidden' &&
        parseFloat(cs.opacity) >= 0.2 &&
        rect.width > 4 &&
        rect.height > 4
      ) {
        lastTrustedAnchor = { url: a.href, ts: Date.now() };
      }
    } catch {
      // Ignore
    }
  }

  document.addEventListener('mousedown', recordTrustedAnchor, true);
  document.addEventListener('click', recordTrustedAnchor, true);

  function urlsMatchLoose(aStr, bStr) {
    if (!aStr || !bStr) return false;
    if (aStr === bStr) return true;
    try {
      const a = new URL(aStr);
      const b = new URL(bStr);
      return a.origin === b.origin && a.pathname === b.pathname;
    } catch {
      return false;
    }
  }

  // 10. Block forced cross-origin redirects in the same tab via Chrome Navigation API
  try {
    if (window.navigation && typeof window.navigation.addEventListener === 'function') {
      window.navigation.addEventListener('navigate', (event) => {
        if (!config.enabled || !config.blockRedirects) return;
        if (!event.cancelable) return;
        if (event.navigationType === 'traverse' || event.navigationType === 'reload') return;

        const destUrl = event.destination && event.destination.url;
        if (!destUrl) return;

        let dest;
        try {
          dest = new URL(destUrl);
        } catch {
          return;
        }
        if (dest.protocol !== 'http:' && dest.protocol !== 'https:') return;

        // Always allow same-origin navigation on the site being audited
        if (dest.origin === window.location.origin) return;

        // Allow genuine user click on a visible <a> matching this destination (unless Strict Mode)
        const isFreshTrusted =
          !config.strictMode &&
          lastTrustedAnchor.url &&
          (Date.now() - lastTrustedAnchor.ts) <= 1200 &&
          urlsMatchLoose(lastTrustedAnchor.url, destUrl);

        if (isFreshTrusted) return;

        event.preventDefault();
        emitBlock('popup', 'Redirección externa bloqueada', destUrl);
      });
    }
  } catch {
    // Ignore if Navigation API is restricted
  }

  // 11. Expose closed Shadow DOM roots so content.js can detect & remove hidden Shadow DOM overlays
  try {
    const nativeAttachShadow = Element.prototype.attachShadow;
    if (typeof nativeAttachShadow === 'function') {
      Element.prototype.attachShadow = function guardedAttachShadow(init) {
        let nextInit = init;
        if (config.enabled && config.blockOverlays && init && init.mode === 'closed') {
          nextInit = Object.assign({}, init, { mode: 'open' });
        }
        const root = nativeAttachShadow.call(this, nextInit);
        try {
          this.setAttribute('data-auditshield-shadow', '1');
        } catch {
          // Ignore
        }
        return root;
      };
    }
  } catch {
    // Ignore
  }
})();
