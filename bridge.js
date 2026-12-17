(() => {
  'use strict';

  const DEFAULT_SETTINGS = {
    enabled: true,
    // Smooth Draw module
    smoothDrawEnabled: true,
    sendDelayMs: 450,
    smoothingLevel: 'medium', // 'off' | 'light' | 'medium' | 'strong'
    enableHighlighter: true,
    // Heavy Board Performance modules
    turboRender: true,
    smartLod: true,
    panZoomCache: true,
    dprCap: 'auto', // 'auto' | '1.5' | '1'
    reduceVisualEffects: false,
    showHudPill: true,
    showFpsInHud: false,
  };

  let latestStatus = {
    attached: false,
    tool: null,
    pendingCount: 0,
    smoothedCount: 0,
    fps: 0,
    renderMs: 0,
    elementCount: 0,
    effectiveDpr: 1,
    nativeDpr: 1,
    drawnLod: 0,
    skippedSubPx: 0,
    stackingTotal: 0,
    stackingHidden: 0,
  };

  function postSettingsToPage(settings) {
    window.postMessage(
      {
        source: 'bm-optimizer-bridge',
        type: 'SETTINGS_UPDATE',
        settings: { ...DEFAULT_SETTINGS, ...settings },
      },
      '*'
    );
  }

  function loadAndPushSettings() {
    chrome.storage.local.get(DEFAULT_SETTINGS, (items) => {
      postSettingsToPage(items);
    });
  }

  chrome.storage.onChanged.addListener((_changes, areaName) => {
    if (areaName !== 'local') return;
    loadAndPushSettings();
  });

  window.addEventListener('message', (event) => {
    if (event.source !== window || !event.data) return;
    const msg = event.data;
    if (msg.source !== 'bm-optimizer-main') return;

    if (msg.type === 'REQUEST_SETTINGS') {
      loadAndPushSettings();
    } else if (msg.type === 'STATUS_UPDATE' && msg.status) {
      latestStatus = { ...latestStatus, ...msg.status };
    }
  });

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (!message || message.source !== 'bm-optimizer-popup') return;

    if (message.type === 'GET_STATUS') {
      sendResponse({ ok: true, status: latestStatus });
      return true;
    }

    if (message.type === 'FLUSH_NOW') {
      window.postMessage(
        { source: 'bm-optimizer-bridge', type: 'FLUSH_NOW' },
        '*'
      );
      sendResponse({ ok: true });
      return true;
    }
  });

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', loadAndPushSettings, { once: true });
  } else {
    loadAndPushSettings();
  }
})();
