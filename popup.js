(() => {
  'use strict';

  const DEFAULT_SETTINGS = {
    enabled: true,
    smoothDrawEnabled: true,
    sendDelayMs: 450,
    smoothingLevel: 'medium',
    enableHighlighter: true,
    turboRender: true,
    smartLod: true,
    panZoomCache: true,
    dprCap: 'auto',
    reduceVisualEffects: false,
    showHudPill: true,
    showFpsInHud: false,
  };

  const enabledEl = document.getElementById('enabled');
  const controlsSection = document.getElementById('controlsSection');

  const turboRenderEl = document.getElementById('turboRender');
  const smartLodEl = document.getElementById('smartLod');
  const panZoomCacheEl = document.getElementById('panZoomCache');
  const dprBtns = Array.from(document.querySelectorAll('#dprGroup button'));
  const reduceEffectsEl = document.getElementById('reduceVisualEffects');

  const smoothDrawEnabledEl = document.getElementById('smoothDrawEnabled');
  const smoothDrawBody = document.getElementById('smoothDrawBody');
  const delayEl = document.getElementById('sendDelayMs');
  const delayValueEl = document.getElementById('delayValue');
  const smoothingBtns = Array.from(document.querySelectorAll('#smoothingGroup button'));
  const highlighterEl = document.getElementById('enableHighlighter');
  const showHudPillEl = document.getElementById('showHudPill');
  const showFpsInHudEl = document.getElementById('showFpsInHud');

  const statusDot = document.getElementById('statusDot');
  const statusText = document.getElementById('statusText');
  const statusMeta = document.getElementById('statusMeta');
  const metricsGrid = document.getElementById('metricsGrid');
  const mFps = document.getElementById('mFps');
  const mRender = document.getElementById('mRender');
  const mElements = document.getElementById('mElements');
  const mDpr = document.getElementById('mDpr');
  const flushBtn = document.getElementById('flushBtn');

  const updateBanner = document.getElementById('updateBanner');
  const updateText = document.getElementById('updateText');
  const updateLink = document.getElementById('updateLink');
  const dismissUpdateBtn = document.getElementById('dismissUpdateBtn');
  const versionLabel = document.getElementById('versionLabel');
  const checkUpdateBtn = document.getElementById('checkUpdateBtn');

  const manifestVersion = chrome.runtime.getManifest?.().version || '1.2.3';
  if (versionLabel) versionLabel.textContent = `v${manifestVersion}`;

  let currentSettings = { ...DEFAULT_SETTINGS };

  function renderSettings() {
    enabledEl.checked = !!currentSettings.enabled;
    controlsSection.classList.toggle('disabled', !currentSettings.enabled);

    turboRenderEl.checked = !!currentSettings.turboRender;
    smartLodEl.checked = !!currentSettings.smartLod;
    panZoomCacheEl.checked = !!currentSettings.panZoomCache;
    reduceEffectsEl.checked = !!currentSettings.reduceVisualEffects;

    smoothDrawEnabledEl.checked = !!currentSettings.smoothDrawEnabled;
    smoothDrawBody.classList.toggle('disabled', !currentSettings.smoothDrawEnabled);

    delayEl.value = String(currentSettings.sendDelayMs);
    delayValueEl.textContent =
      currentSettings.sendDelayMs === 0 ? 'Instant (0 ms)' : `${currentSettings.sendDelayMs} ms`;

    highlighterEl.checked = !!currentSettings.enableHighlighter;
    showHudPillEl.checked = !!currentSettings.showHudPill;
    showFpsInHudEl.checked = !!currentSettings.showFpsInHud;

    for (const btn of smoothingBtns) {
      btn.classList.toggle('active', btn.dataset.value === currentSettings.smoothingLevel);
    }
    for (const btn of dprBtns) {
      btn.classList.toggle('active', btn.dataset.value === currentSettings.dprCap);
    }
  }

  function saveSettings(partial) {
    currentSettings = { ...currentSettings, ...partial };
    renderSettings();
    chrome.storage.local.set(currentSettings);
  }

  enabledEl.addEventListener('change', () => saveSettings({ enabled: enabledEl.checked }));
  turboRenderEl.addEventListener('change', () =>
    saveSettings({ turboRender: turboRenderEl.checked })
  );
  smartLodEl.addEventListener('change', () => saveSettings({ smartLod: smartLodEl.checked }));
  panZoomCacheEl.addEventListener('change', () =>
    saveSettings({ panZoomCache: panZoomCacheEl.checked })
  );
  for (const btn of dprBtns) {
    btn.addEventListener('click', () => saveSettings({ dprCap: btn.dataset.value }));
  }
  reduceEffectsEl.addEventListener('change', () =>
    saveSettings({ reduceVisualEffects: reduceEffectsEl.checked })
  );

  smoothDrawEnabledEl.addEventListener('change', () =>
    saveSettings({ smoothDrawEnabled: smoothDrawEnabledEl.checked })
  );
  delayEl.addEventListener('input', () => {
    const val = Number(delayEl.value);
    delayValueEl.textContent = val === 0 ? 'Instant (0 ms)' : `${val} ms`;
  });
  delayEl.addEventListener('change', () =>
    saveSettings({ sendDelayMs: Number(delayEl.value) })
  );
  for (const btn of smoothingBtns) {
    btn.addEventListener('click', () =>
      saveSettings({ smoothingLevel: btn.dataset.value })
    );
  }
  highlighterEl.addEventListener('change', () =>
    saveSettings({ enableHighlighter: highlighterEl.checked })
  );
  showHudPillEl.addEventListener('change', () =>
    saveSettings({ showHudPill: showHudPillEl.checked })
  );
  showFpsInHudEl.addEventListener('change', () =>
    saveSettings({ showFpsInHud: showFpsInHudEl.checked })
  );

  function queryActiveTab(callback) {
    chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
      callback(tabs && tabs[0] ? tabs[0] : null);
    });
  }

  function refreshStatus() {
    queryActiveTab((tab) => {
      if (!tab || !tab.id) {
        statusDot.className = 'status-indicator';
        statusText.textContent = 'No active tab';
        metricsGrid.style.display = 'none';
        statusMeta.textContent = '';
        return;
      }

      const url = tab.url || '';
      const isBoardUrl = /^https:\/\/(demo\.)?board\.(mail|vk)\.(ru|com)\//i.test(url);

      if (!isBoardUrl) {
        statusDot.className = 'status-indicator';
        statusText.textContent = 'Open a board on board.mail.ru';
        metricsGrid.style.display = 'none';
        statusMeta.textContent = 'Extension is inactive on this page.';
        return;
      }

      chrome.tabs.sendMessage(
        tab.id,
        { source: 'bm-optimizer-popup', type: 'GET_STATUS' },
        (response) => {
          if (chrome.runtime.lastError || !response?.ok) {
            statusDot.className = 'status-indicator warn';
            statusText.textContent = 'Reload the board tab (F5)';
            metricsGrid.style.display = 'none';
            statusMeta.textContent = 'The optimizer will attach immediately after reload.';
            return;
          }

          const st = response.status || {};
          if (st.attached) {
            statusDot.className = 'status-indicator ok';
            statusText.textContent = 'Attached to board';
            metricsGrid.style.display = 'grid';
            mFps.textContent = st.fps ? String(st.fps) : '—';
            mRender.textContent = `${st.renderMs ?? 0}ms`;
            mElements.textContent = String(st.elementCount ?? 0);
            mDpr.textContent = `${st.effectiveDpr ?? 1}×`;

            const parts = [];
            if (st.skippedSubPx || st.drawnLod) {
              parts.push(`LOD: ${st.drawnLod || 0} / culled: ${st.skippedSubPx || 0}`);
            }
            if (st.stackingTotal > 0) {
              parts.push(`Layers: ${st.stackingTotal - (st.stackingHidden || 0)}/${st.stackingTotal}`);
            }
            if (st.pendingCount > 0) {
              parts.push(`Queue: ${st.pendingCount}`);
            }
            if (!parts.length) {
              parts.push(`Tool: ${st.tool || 'default'} • Strokes: ${st.smoothedCount || 0}`);
            }
            statusMeta.textContent = parts.join(' • ');
          } else {
            statusDot.className = 'status-indicator warn';
            statusText.textContent = 'Waiting for board canvas…';
            metricsGrid.style.display = 'none';
            statusMeta.textContent = 'Open a specific board (not the dashboard list).';
          }
        }
      );
    });
  }

  flushBtn.addEventListener('click', () => {
    queryActiveTab((tab) => {
      if (!tab || !tab.id) return;
      chrome.tabs.sendMessage(
        tab.id,
        { source: 'bm-optimizer-popup', type: 'FLUSH_NOW' },
        () => setTimeout(refreshStatus, 150)
      );
    });
  });

  function renderUpdateInfo(info, manualFeedback = false) {
    if (!info || !updateBanner) return;
    const shouldShow =
      info.hasUpdate && (manualFeedback || info.latestVersion !== info.dismissedVersion);

    if (shouldShow) {
      updateText.textContent = `v${info.latestVersion} available`;
      updateLink.href = info.repoUrl || 'https://github.com/Ilysha44/vk-board-optimizer';
      updateBanner.style.display = 'flex';
    } else {
      updateBanner.style.display = 'none';
    }

    if (manualFeedback && checkUpdateBtn) {
      if (info.error) {
        checkUpdateBtn.textContent = 'Check failed';
      } else if (info.hasUpdate) {
        checkUpdateBtn.textContent = `v${info.latestVersion} found!`;
      } else {
        checkUpdateBtn.textContent = 'Up to date ✓';
      }
      setTimeout(() => {
        checkUpdateBtn.textContent = 'Check for updates';
      }, 2500);
    }
  }

  function requestUpdateCheck(force = false) {
    if (force && checkUpdateBtn) checkUpdateBtn.textContent = 'Checking…';
    chrome.runtime.sendMessage(
      { source: 'bm-optimizer-popup', type: 'CHECK_UPDATE', force },
      (res) => {
        if (chrome.runtime.lastError || !res?.ok) {
          if (force && checkUpdateBtn) checkUpdateBtn.textContent = 'Check failed';
          return;
        }
        renderUpdateInfo(res.info, force);
      }
    );
  }

  if (dismissUpdateBtn) {
    dismissUpdateBtn.addEventListener('click', () => {
      chrome.runtime.sendMessage(
        { source: 'bm-optimizer-popup', type: 'DISMISS_UPDATE' },
        (res) => {
          if (res?.ok) renderUpdateInfo(res.info, false);
          else updateBanner.style.display = 'none';
        }
      );
    });
  }

  if (checkUpdateBtn) {
    checkUpdateBtn.addEventListener('click', () => requestUpdateCheck(true));
  }

  chrome.storage.local.get(DEFAULT_SETTINGS, (items) => {
    currentSettings = { ...DEFAULT_SETTINGS, ...items };
    renderSettings();
    refreshStatus();
    requestUpdateCheck(false);
    setInterval(refreshStatus, 1200);
  });
})();
