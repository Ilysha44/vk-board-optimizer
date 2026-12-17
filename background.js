'use strict';

const REPO_OWNER = 'Ilysha44';
const REPO_NAME = 'vk-board-optimizer';
const REMOTE_MANIFEST_URL = `https://raw.githubusercontent.com/${REPO_OWNER}/${REPO_NAME}/main/manifest.json`;
const REPO_URL = `https://github.com/${REPO_OWNER}/${REPO_NAME}`;
const ZIP_URL = `https://github.com/${REPO_OWNER}/${REPO_NAME}/archive/refs/heads/main.zip`;

const ALARM_NAME = 'bm-check-updates';
const CHECK_INTERVAL_MS = 6 * 60 * 60 * 1000; // 6 hours
const STORAGE_KEY = 'bmUpdateInfo';

function compareVersions(a, b) {
  const pa = String(a || '0').replace(/^v/i, '').split('.').map((n) => parseInt(n, 10) || 0);
  const pb = String(b || '0').replace(/^v/i, '').split('.').map((n) => parseInt(n, 10) || 0);
  const len = Math.max(pa.length, pb.length);
  for (let i = 0; i < len; i++) {
    const da = pa[i] || 0;
    const db = pb[i] || 0;
    if (da > db) return 1;
    if (da < db) return -1;
  }
  return 0;
}

function updateBadge(info) {
  const show = !!(info && info.hasUpdate && info.latestVersion !== info.dismissedVersion);
  if (show) {
    chrome.action.setBadgeText({ text: 'NEW' });
    chrome.action.setBadgeBackgroundColor({ color: '#16a34a' });
    if (chrome.action.setBadgeTextColor) {
      chrome.action.setBadgeTextColor({ color: '#ffffff' });
    }
  } else {
    chrome.action.setBadgeText({ text: '' });
  }
}

async function getStoredInfo() {
  return new Promise((resolve) => {
    chrome.storage.local.get([STORAGE_KEY], (res) => {
      resolve(res[STORAGE_KEY] || {});
    });
  });
}

async function saveStoredInfo(info) {
  return new Promise((resolve) => {
    chrome.storage.local.set({ [STORAGE_KEY]: info }, resolve);
  });
}

async function checkForUpdates(force = false) {
  const currentVersion = chrome.runtime.getManifest().version;
  const prev = await getStoredInfo();
  const now = Date.now();

  // Reuse cached check if fresh and not forced
  if (
    !force &&
    prev.checkedAt &&
    now - prev.checkedAt < CHECK_INTERVAL_MS &&
    prev.currentVersion === currentVersion
  ) {
    updateBadge(prev);
    return prev;
  }

  try {
    const resp = await fetch(REMOTE_MANIFEST_URL, { cache: 'no-store' });
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    const remote = await resp.json();
    const latestVersion = typeof remote.version === 'string' ? remote.version.trim() : currentVersion;
    const hasUpdate = compareVersions(latestVersion, currentVersion) > 0;

    const info = {
      checkedAt: now,
      currentVersion,
      latestVersion,
      hasUpdate,
      dismissedVersion: hasUpdate ? prev.dismissedVersion || null : null,
      repoUrl: REPO_URL,
      zipUrl: ZIP_URL,
      error: null,
    };

    await saveStoredInfo(info);
    updateBadge(info);
    return info;
  } catch (err) {
    const fallback = {
      ...prev,
      currentVersion,
      checkedAt: prev.checkedAt || 0,
      hasUpdate: prev.latestVersion ? compareVersions(prev.latestVersion, currentVersion) > 0 : false,
      repoUrl: REPO_URL,
      zipUrl: ZIP_URL,
      error: err?.message || 'Network error',
    };
    updateBadge(fallback);
    return fallback;
  }
}

function ensureAlarm() {
  if (!chrome.alarms) return;
  chrome.alarms.get(ALARM_NAME, (alarm) => {
    if (!alarm) {
      chrome.alarms.create(ALARM_NAME, { periodInMinutes: 360 });
    }
  });
}

chrome.runtime.onInstalled.addListener(() => {
  ensureAlarm();
  checkForUpdates(true);
});

chrome.runtime.onStartup.addListener(() => {
  ensureAlarm();
  checkForUpdates(false);
});

if (chrome.alarms) {
  chrome.alarms.onAlarm.addListener((alarm) => {
    if (alarm.name === ALARM_NAME) {
      checkForUpdates(false);
    }
  });
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (!message || message.source !== 'bm-optimizer-popup') return;

  if (message.type === 'CHECK_UPDATE') {
    checkForUpdates(!!message.force).then((info) => sendResponse({ ok: true, info }));
    return true;
  }

  if (message.type === 'DISMISS_UPDATE') {
    getStoredInfo().then(async (prev) => {
      const updated = { ...prev, dismissedVersion: prev.latestVersion || null };
      await saveStoredInfo(updated);
      updateBadge(updated);
      sendResponse({ ok: true, info: updated });
    });
    return true;
  }
});
