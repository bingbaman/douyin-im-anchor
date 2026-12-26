(() => {
  'use strict';

  const API = (window.__DY_IM_ANCHOR_V1__ = window.__DY_IM_ANCHOR_V1__ || {});
  if (API.v2) return;

  const PREFS_STORAGE_KEY = 'dy_companion_v2_prefs_v1';
  const RECENT_FRIENDS_STORAGE_KEY = 'dy_companion_v2_recent_friends_v1';
  const MAX_RECENT_FRIENDS = 20;
  const MAX_PINNED_FRIENDS = 12;

  const DEFAULT_PREFS = Object.freeze({
    // Feature 1: 好友视频「已看」轻标记
    watchedBadge: true,
    watchedThresholdSec: 2.5,

    // Feature 2: 好友视频一键连播 / 队列切换
    friendQueueEnabled: true,
    friendQueueAutoNext: false,
    friendQueueDirection: 'up', // 'up' (从下往上 / 新→旧) | 'down' (从上往下 / 旧→新)

    // Feature 3: 一键直接引用回复当前视频
    quickReplyCurrent: true,

    // Feature 4: 一键纯净截帧
    frameCaptureEnabled: true,

    // Feature 5: 一键快转给置顶/常聊好友
    quickForwardEnabled: true,
    pinnedFriends: [], // Array<{ convId, name, avatar }>

    // Feature 6: 推荐流自动跳过直播间 & 广告
    skipLive: false,
    skipAds: false,

    // Feature 7: 播完自动连播下一条
    autoNextFeed: false,
    autoNextMaxSec: 300,

    // Feature 8: 偏好自动记忆
    rememberSpeed: true,
    defaultSpeed: 1.0,
    rememberClearScreen: false,
    clearScreenOn: false,
    rememberDanmaku: false,
    danmakuOn: false,
    preferredQuality: 'auto', // 'auto' | '4k' | '1080p' | '720p' | '540p'
    tabVisibilityMode: 'native', // 'native' | 'autoPause' | 'bgPlay'

    // Feature 9: 播放器操作增强
    holdSpeedEnabled: true,
    holdSpeedRate: 2.0,
    wheelVolumeEnabled: false,
    frameStepEnabled: true,

    // Feature 10: 界面轻净化
    cleanDownloadPrompt: true,
    cleanHotSearch: false,
    cleanShopPromo: false,
    cleanSidebarExtra: false,
  });

  const VALID_DIRECTIONS = new Set(['up', 'down']);
  const VALID_QUALITIES = new Set(['auto', '4k', '1080p', '720p', '540p']);
  const VALID_VISIBILITY_MODES = new Set(['native', 'autoPause', 'bgPlay']);
  const AWEME_ID_RE = /^\d{15,22}$/;
  const GENERIC_FRIEND_NAMES = new Set(['', '私信', '默认', 'default', '消息', '聊天']);

  function clampNum(val, min, max, fallback) {
    const n = Number(val);
    if (!Number.isFinite(n)) return fallback;
    return Math.max(min, Math.min(max, n));
  }

  function sanitizeFriendEntry(item) {
    if (!item || typeof item !== 'object') return null;
    const convId = typeof item.convId === 'string' ? item.convId.trim() : '';
    const name = typeof item.name === 'string' ? item.name.trim() : '';
    const avatar = typeof item.avatar === 'string' ? item.avatar.trim() : '';
    if (!name || GENERIC_FRIEND_NAMES.has(name)) return null;
    const finalConvId = convId && convId !== 'default' ? convId : `name:${name}`;
    return {
      convId: finalConvId,
      name: name.slice(0, 40),
      avatar: /^https?:\/\//i.test(avatar) ? avatar : '',
    };
  }

  function sanitizePinnedList(list) {
    if (!Array.isArray(list)) return [];
    const seen = new Set();
    const out = [];
    for (let i = 0; i < list.length; i++) {
      const clean = sanitizeFriendEntry(list[i]);
      if (!clean) continue;
      const key = clean.convId || `name:${clean.name}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(clean);
      if (out.length >= MAX_PINNED_FRIENDS) break;
    }
    return out;
  }

  function sanitizePrefs(raw) {
    const src = raw && typeof raw === 'object' ? raw : {};
    return {
      watchedBadge: typeof src.watchedBadge === 'boolean' ? src.watchedBadge : DEFAULT_PREFS.watchedBadge,
      watchedThresholdSec: clampNum(src.watchedThresholdSec, 0.5, 30, DEFAULT_PREFS.watchedThresholdSec),

      friendQueueEnabled: typeof src.friendQueueEnabled === 'boolean' ? src.friendQueueEnabled : DEFAULT_PREFS.friendQueueEnabled,
      friendQueueAutoNext: typeof src.friendQueueAutoNext === 'boolean' ? src.friendQueueAutoNext : DEFAULT_PREFS.friendQueueAutoNext,
      friendQueueDirection: VALID_DIRECTIONS.has(src.friendQueueDirection) ? src.friendQueueDirection : DEFAULT_PREFS.friendQueueDirection,

      quickReplyCurrent: typeof src.quickReplyCurrent === 'boolean' ? src.quickReplyCurrent : DEFAULT_PREFS.quickReplyCurrent,
      frameCaptureEnabled: typeof src.frameCaptureEnabled === 'boolean' ? src.frameCaptureEnabled : DEFAULT_PREFS.frameCaptureEnabled,
      quickForwardEnabled: typeof src.quickForwardEnabled === 'boolean' ? src.quickForwardEnabled : DEFAULT_PREFS.quickForwardEnabled,
      pinnedFriends: sanitizePinnedList(src.pinnedFriends),

      skipLive: typeof src.skipLive === 'boolean' ? src.skipLive : DEFAULT_PREFS.skipLive,
      skipAds: typeof src.skipAds === 'boolean' ? src.skipAds : DEFAULT_PREFS.skipAds,

      autoNextFeed: typeof src.autoNextFeed === 'boolean' ? src.autoNextFeed : DEFAULT_PREFS.autoNextFeed,
      autoNextMaxSec: clampNum(src.autoNextMaxSec, 0, 3600, DEFAULT_PREFS.autoNextMaxSec),

      rememberSpeed: typeof src.rememberSpeed === 'boolean' ? src.rememberSpeed : DEFAULT_PREFS.rememberSpeed,
      defaultSpeed: clampNum(src.defaultSpeed, 0.5, 3.0, DEFAULT_PREFS.defaultSpeed),
      rememberClearScreen: typeof src.rememberClearScreen === 'boolean' ? src.rememberClearScreen : DEFAULT_PREFS.rememberClearScreen,
      clearScreenOn: typeof src.clearScreenOn === 'boolean' ? src.clearScreenOn : DEFAULT_PREFS.clearScreenOn,
      rememberDanmaku: typeof src.rememberDanmaku === 'boolean' ? src.rememberDanmaku : DEFAULT_PREFS.rememberDanmaku,
      danmakuOn: typeof src.danmakuOn === 'boolean' ? src.danmakuOn : DEFAULT_PREFS.danmakuOn,
      preferredQuality: VALID_QUALITIES.has(src.preferredQuality) ? src.preferredQuality : DEFAULT_PREFS.preferredQuality,
      tabVisibilityMode: VALID_VISIBILITY_MODES.has(src.tabVisibilityMode) ? src.tabVisibilityMode : DEFAULT_PREFS.tabVisibilityMode,

      holdSpeedEnabled: typeof src.holdSpeedEnabled === 'boolean' ? src.holdSpeedEnabled : DEFAULT_PREFS.holdSpeedEnabled,
      holdSpeedRate: clampNum(src.holdSpeedRate, 1.5, 3.0, DEFAULT_PREFS.holdSpeedRate),
      wheelVolumeEnabled: typeof src.wheelVolumeEnabled === 'boolean' ? src.wheelVolumeEnabled : DEFAULT_PREFS.wheelVolumeEnabled,
      frameStepEnabled: typeof src.frameStepEnabled === 'boolean' ? src.frameStepEnabled : DEFAULT_PREFS.frameStepEnabled,

      cleanDownloadPrompt: typeof src.cleanDownloadPrompt === 'boolean' ? src.cleanDownloadPrompt : DEFAULT_PREFS.cleanDownloadPrompt,
      cleanHotSearch: typeof src.cleanHotSearch === 'boolean' ? src.cleanHotSearch : DEFAULT_PREFS.cleanHotSearch,
      cleanShopPromo: typeof src.cleanShopPromo === 'boolean' ? src.cleanShopPromo : DEFAULT_PREFS.cleanShopPromo,
      cleanSidebarExtra: typeof src.cleanSidebarExtra === 'boolean' ? src.cleanSidebarExtra : DEFAULT_PREFS.cleanSidebarExtra,
    };
  }

  function clonePrefs(p) {
    return {
      ...p,
      pinnedFriends: Array.isArray(p.pinnedFriends) ? p.pinnedFriends.map((f) => ({ ...f })) : [],
    };
  }

  function loadPrefs() {
    try {
      const raw = localStorage.getItem(PREFS_STORAGE_KEY);
      if (raw) return sanitizePrefs(JSON.parse(raw));
    } catch (_) {}
    return sanitizePrefs(DEFAULT_PREFS);
  }

  function savePrefs(p) {
    try {
      localStorage.setItem(PREFS_STORAGE_KEY, JSON.stringify(p));
    } catch (_) {}
  }

  function loadRecentFriends() {
    try {
      const raw = localStorage.getItem(RECENT_FRIENDS_STORAGE_KEY);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) return [];
      const out = [];
      const seen = new Set();
      for (let i = 0; i < parsed.length; i++) {
        const clean = sanitizeFriendEntry(parsed[i]);
        if (!clean) continue;
        if (seen.has(clean.convId)) continue;
        seen.add(clean.convId);
        out.push({
          ...clean,
          updatedAt: Number(parsed[i].updatedAt) || Date.now(),
        });
        if (out.length >= MAX_RECENT_FRIENDS) break;
      }
      return out;
    } catch (_) {
      return [];
    }
  }

  function saveRecentFriends(list) {
    try {
      localStorage.setItem(RECENT_FRIENDS_STORAGE_KEY, JSON.stringify(list));
    } catch (_) {}
  }

  let currentPrefs = loadPrefs();
  let recentFriends = loadRecentFriends();
  const prefListeners = new Set();
  const friendListeners = new Set();

  function arePrefValuesEqual(a, b) {
    if (a === b) return true;
    if (Array.isArray(a) && Array.isArray(b)) {
      return JSON.stringify(a) === JSON.stringify(b);
    }
    return false;
  }

  // Feature 10: Clean UI root class applicator + safe JS data-attribute tagger
  const PROTECTED_CLEAN_SELECTOR = [
    '[data-e2e="im-entry"]',
    '[data-e2e="im-dialog"]',
    '.messageMessageListlist',
    'xg-controls',
    '.douyin-player-controls-inner',
    '[data-e2e="video-info"]',
    '[data-e2e="feed-video-nickname"]',
    '[data-e2e="video-desc"]',
    '.dy-im-float-win',
    '.dy-cc-dock',
    '.dy-cc-settings-drawer',
    '.dy-im-anchor-toolbar',
  ].join(', ');

  const PROTECTED_HEADER_TEXTS = new Set(['通知', '消息', '投稿', '私信', '登录']);
  let cleanScanTimer = 0;

  function isProtectedCleanNode(el) {
    if (!el || el.nodeType !== 1) return true;
    try {
      if (el.matches(PROTECTED_CLEAN_SELECTOR)) return true;
      if (el.closest(PROTECTED_CLEAN_SELECTOR)) return true;
      if (el.querySelector(PROTECTED_CLEAN_SELECTOR)) return true;
    } catch (_) {}
    return false;
  }

  function scanCleanUiTargets() {
    if (!document.body) return;
    const p = currentPrefs;
    const anyCleanOn = p.cleanDownloadPrompt || p.cleanHotSearch || p.cleanShopPromo || p.cleanSidebarExtra;

    // Restore searchbar placeholder if cleanHotSearch was turned off
    try {
      const searchInput = document.querySelector('[data-e2e="searchbar-input"]');
      if (searchInput) {
        if (p.cleanHotSearch) {
          const curPh = searchInput.getAttribute('placeholder') || '';
          if (curPh && curPh !== '搜索') {
            if (!searchInput.dataset.dyOrigPlaceholder) {
              searchInput.dataset.dyOrigPlaceholder = curPh;
            }
            searchInput.setAttribute('placeholder', '搜索');
          }
        } else if (searchInput.dataset.dyOrigPlaceholder) {
          searchInput.setAttribute('placeholder', searchInput.dataset.dyOrigPlaceholder);
          delete searchInput.dataset.dyOrigPlaceholder;
        }
      }
    } catch (_) {}

    if (!anyCleanOn) return;

    // 1. Top header buttons sharing [data-e2e="something-button"] — strictly tag by exact trimmed text
    try {
      const header = document.querySelector('header');
      if (header) {
        const candidates = header.querySelectorAll('[data-e2e="something-button"]');
        for (let i = 0; i < candidates.length; i++) {
          const item = candidates[i];
          if (isProtectedCleanNode(item)) continue;
          const txt = (item.textContent || '').replace(/\s+/g, '').trim();
          if (!txt || PROTECTED_HEADER_TEXTS.has(txt)) continue;
          const targetNode =
            item.parentElement &&
            item.parentElement.tagName !== 'HEADER' &&
            item.parentElement.childElementCount === 1 &&
            !isProtectedCleanNode(item.parentElement) &&
            (item.parentElement.textContent || '').replace(/\s+/g, '').trim() === txt
              ? item.parentElement
              : item;
          if (txt === '客户端' || txt === '下载客户端') {
            targetNode.setAttribute('data-dy-cc-hide', 'download');
          } else if (txt === '充钻石' || txt === '壁纸') {
            targetNode.setAttribute('data-dy-cc-hide', 'shop');
          }
        }
      }
    } catch (_) {}

    // 2. Left navigation download card inside [data-e2e="douyin-navigation"]
    try {
      const nav = document.querySelector('[data-e2e="douyin-navigation"]');
      if (nav) {
        const navDlLinks = nav.querySelectorAll('a[href*="/downloadpage/"], a[href*="douyin-downloader"]');
        for (let i = 0; i < navDlLinks.length; i++) {
          const card = navDlLinks[i].closest('li, [class]') || navDlLinks[i];
          if (!isProtectedCleanNode(card) && !card.querySelector('a[href*="/jingxuan"], a[href*="/follow"], a[href*="/friend"], a[href*="/user/self"]')) {
            card.setAttribute('data-dy-cc-hide', 'download');
          }
        }
        const navDivs = nav.querySelectorAll('div, button, a');
        for (let i = 0; i < navDivs.length; i++) {
          const el = navDivs[i];
          if (el.getAttribute('data-dy-cc-hide') || isProtectedCleanNode(el)) continue;
          if (el.childElementCount > 6) continue;
          const txt = (el.textContent || '').replace(/\s+/g, ' ').trim();
          if (txt.length > 0 && txt.length <= 24 && /^(下载\s*(APP|抖音精选|客户端)|客户端下载)$/i.test(txt)) {
            if (!el.querySelector('a[href*="/jingxuan"], a[href*="/follow"], a[href*="/friend"], a[href*="/user/self"]')) {
              el.setAttribute('data-dy-cc-hide', 'download');
            }
          }
        }
      }
    } catch (_) {}

    // 3. Shopping / ad chips inside .under-title-tag (lives inside [data-e2e="video-info"]; never hide normal series "合集")
    try {
      const tags = document.querySelectorAll('.under-title-tag');
      for (let i = 0; i < tags.length; i++) {
        const tag = tags[i];
        if (
          tag.closest('[data-e2e="im-dialog"], .dy-cc-dock, .dy-cc-settings-drawer, .dy-im-float-win') ||
          tag.querySelector('[data-e2e="video-desc"], [data-e2e="feed-video-nickname"], [data-e2e="im-dialog"], [data-e2e="im-entry"]')
        ) {
          continue;
        }
        const txt = (tag.textContent || '').trim();
        const isShopChip =
          !txt.includes('合集') &&
          (/购物|小黄车|商品|广告|赞助|同款|去看看/.test(txt) || !!tag.querySelector('[data-e2e*="shop"], [data-e2e*="cart"]'));
        if (isShopChip) {
          tag.setAttribute('data-dy-cc-hide', 'shop');
        } else if (tag.getAttribute('data-dy-cc-hide') === 'shop') {
          tag.removeAttribute('data-dy-cc-hide');
        }
      }
    } catch (_) {}
  }

  function scheduleCleanUiScan() {
    if (cleanScanTimer) return;
    cleanScanTimer = setTimeout(() => {
      cleanScanTimer = 0;
      scanCleanUiTargets();
    }, 350);
  }

  function applyCleanUiClasses(p = currentPrefs) {
    const root = document.documentElement;
    if (!root) return;
    root.classList.toggle('dy-cc-clean-download', !!p.cleanDownloadPrompt);
    root.classList.toggle('dy-cc-clean-hotsearch', !!p.cleanHotSearch);
    root.classList.toggle('dy-cc-clean-shop', !!p.cleanShopPromo);
    root.classList.toggle('dy-cc-clean-sidebar', !!p.cleanSidebarExtra);
    if (document.body) {
      scanCleanUiTargets();
    } else {
      scheduleCleanUiScan();
    }
  }

  function notifyPrefListeners(next, changedKeys, prev) {
    const snap = clonePrefs(next);
    const prevSnap = clonePrefs(prev);
    for (const fn of prefListeners) {
      try {
        fn(snap, changedKeys, prevSnap);
      } catch (_) {}
    }
  }

  function getPrefs() {
    return clonePrefs(currentPrefs);
  }

  function getPref(key) {
    if (!(key in currentPrefs)) return undefined;
    const val = currentPrefs[key];
    return Array.isArray(val) ? val.map((x) => (x && typeof x === 'object' ? { ...x } : x)) : val;
  }

  function updatePrefs(patch) {
    if (!patch || typeof patch !== 'object') return getPrefs();
    const prev = currentPrefs;
    const next = sanitizePrefs({ ...prev, ...patch });
    const changedKeys = [];
    for (const key of Object.keys(DEFAULT_PREFS)) {
      if (!arePrefValuesEqual(prev[key], next[key])) {
        changedKeys.push(key);
      }
    }
    if (!changedKeys.length) return getPrefs();
    currentPrefs = next;
    savePrefs(currentPrefs);
    applyCleanUiClasses(currentPrefs);
    notifyPrefListeners(currentPrefs, changedKeys, prev);
    return getPrefs();
  }

  function setPref(key, val) {
    if (!(key in DEFAULT_PREFS)) return getPrefs();
    return updatePrefs({ [key]: val });
  }

  function resetPrefs(opts = {}) {
    const keepPinned = opts.keepPinned !== false;
    const next = { ...DEFAULT_PREFS };
    if (keepPinned) {
      next.pinnedFriends = currentPrefs.pinnedFriends.map((f) => ({ ...f }));
    }
    return updatePrefs(next);
  }

  function onPrefChange(fn) {
    if (typeof fn !== 'function') return () => {};
    prefListeners.add(fn);
    return () => prefListeners.delete(fn);
  }

  function onRecentFriendsChange(fn) {
    if (typeof fn !== 'function') return () => {};
    friendListeners.add(fn);
    return () => friendListeners.delete(fn);
  }

  function notifyFriendListeners() {
    const snap = getRecentFriends();
    for (const fn of friendListeners) {
      try {
        fn(snap);
      } catch (_) {}
    }
  }

  function getRecentFriends() {
    return recentFriends.map((f) => ({ ...f }));
  }

  function recordRecentFriend(entry) {
    const clean = sanitizeFriendEntry(entry);
    if (!clean) return false;
    const now = Number(entry?.updatedAt) || Date.now();
    const idx = recentFriends.findIndex(
      (f) => f.convId === clean.convId || (f.name === clean.name && f.convId.startsWith('name:'))
    );
    const existing = idx >= 0 ? recentFriends[idx] : null;
    const merged = {
      convId: clean.convId,
      name: clean.name,
      avatar: clean.avatar || existing?.avatar || '',
      updatedAt: now,
    };
    if (
      existing &&
      idx === 0 &&
      existing.convId === merged.convId &&
      existing.name === merged.name &&
      existing.avatar === merged.avatar &&
      now - (existing.updatedAt || 0) < 30000
    ) {
      return false;
    }
    const nextList = recentFriends.filter((_, i) => i !== idx);
    nextList.unshift(merged);
    if (nextList.length > MAX_RECENT_FRIENDS) nextList.length = MAX_RECENT_FRIENDS;
    recentFriends = nextList;
    saveRecentFriends(recentFriends);

    // Keep pinned friend avatar/name fresh if already pinned
    const pinnedIdx = currentPrefs.pinnedFriends.findIndex(
      (f) => f.convId === merged.convId || f.name === merged.name
    );
    if (pinnedIdx >= 0) {
      const pinned = currentPrefs.pinnedFriends[pinnedIdx];
      if (pinned.convId !== merged.convId || pinned.name !== merged.name || (merged.avatar && pinned.avatar !== merged.avatar)) {
        const nextPinned = currentPrefs.pinnedFriends.map((f, i) =>
          i === pinnedIdx ? { convId: merged.convId, name: merged.name, avatar: merged.avatar || f.avatar } : { ...f }
        );
        updatePrefs({ pinnedFriends: nextPinned });
      }
    }

    notifyFriendListeners();
    return true;
  }

  function getPinnedFriends() {
    return currentPrefs.pinnedFriends.map((f) => ({ ...f }));
  }

  function isFriendPinned(convIdOrName) {
    if (!convIdOrName) return false;
    const key = String(convIdOrName).trim();
    return currentPrefs.pinnedFriends.some((f) => f.convId === key || f.name === key);
  }

  function togglePinFriend(entry) {
    const clean = sanitizeFriendEntry(entry);
    if (!clean) return false;
    const list = currentPrefs.pinnedFriends.map((f) => ({ ...f }));
    const idx = list.findIndex((f) => f.convId === clean.convId || f.name === clean.name);
    if (idx >= 0) {
      list.splice(idx, 1);
      updatePrefs({ pinnedFriends: list });
      return false;
    }
    list.unshift(clean);
    if (list.length > MAX_PINNED_FRIENDS) list.length = MAX_PINNED_FRIENDS;
    updatePrefs({ pinnedFriends: list });
    return true;
  }

  function removePinnedFriend(convIdOrName) {
    if (!convIdOrName) return false;
    const key = String(convIdOrName).trim();
    const next = currentPrefs.pinnedFriends.filter((f) => f.convId !== key && f.name !== key);
    if (next.length === currentPrefs.pinnedFriends.length) return false;
    updatePrefs({ pinnedFriends: next });
    return true;
  }

  // Cross-tab sync
  window.addEventListener('storage', (e) => {
    if (e.key === PREFS_STORAGE_KEY && e.newValue) {
      try {
        const prev = currentPrefs;
        const next = sanitizePrefs(JSON.parse(e.newValue));
        const changedKeys = Object.keys(DEFAULT_PREFS).filter((k) => !arePrefValuesEqual(prev[k], next[k]));
        if (changedKeys.length) {
          currentPrefs = next;
          applyCleanUiClasses(currentPrefs);
          notifyPrefListeners(currentPrefs, changedKeys, prev);
        }
      } catch (_) {}
    } else if (e.key === RECENT_FRIENDS_STORAGE_KEY) {
      recentFriends = loadRecentFriends();
      notifyFriendListeners();
    }
  });

  // Apply Clean UI classes immediately on load
  applyCleanUiClasses(currentPrefs);

  // =========================================================
  // Video Discovery, Modal Detection & AwemeId Extraction
  // =========================================================

  const customAwemeExtractors = [];

  function registerAwemeIdExtractor(fn) {
    if (typeof fn !== 'function') return () => {};
    customAwemeExtractors.push(fn);
    return () => {
      const idx = customAwemeExtractors.indexOf(fn);
      if (idx >= 0) customAwemeExtractors.splice(idx, 1);
    };
  }

  function isValidAwemeId(val) {
    if (val === null || val === undefined) return false;
    const s = String(val).trim();
    return AWEME_ID_RE.test(s);
  }

  function collectVideos(root = document) {
    const found = [];
    const seen = new Set();
    const pushFrom = (node) => {
      if (!node || typeof node.querySelectorAll !== 'function') return;
      const list = node.querySelectorAll('video');
      for (let i = 0; i < list.length; i++) {
        const v = list[i];
        if (!seen.has(v)) {
          seen.add(v);
          found.push(v);
        }
      }
    };
    pushFrom(root);

    // Fallback scan for shadow roots (e.g., xgplayer or portal wrappers) only if needed or shallow hosts
    if (found.length === 0 && root === document) {
      try {
        const hosts = document.querySelectorAll('xg-video-container, [class*="player"], [class*="video"]');
        for (let i = 0; i < hosts.length; i++) {
          if (hosts[i].shadowRoot) pushFrom(hosts[i].shadowRoot);
        }
      } catch (_) {}
    }
    return found;
  }

  const HIDDEN_VIDEO_TRAP_SELECTOR = '.__pre_create_player__, .LivePlayer_PreCreatePlayer, .hideXgVideo';
  const MODAL_CONTAINER_SELECTOR = '[data-e2e="modal-video-container"], .modalPlayer';

  function isHiddenVideoTrap(videoEl) {
    if (!videoEl || !videoEl.isConnected) return true;
    try {
      if (videoEl.closest(HIDDEN_VIDEO_TRAP_SELECTOR)) return true;
      if (videoEl.closest('.dy-im-float-win, .dy-cc-settings-drawer')) return true;
    } catch (_) {}
    return false;
  }

  function isModalVideoOpen() {
    try {
      const m = document.querySelector('[data-e2e="modal-video-container"]');
      if (!m) return false;
      const r = m.getBoundingClientRect();
      return r.width > 120 && r.height > 120;
    } catch (_) {
      return false;
    }
  }

  function isVideoInModal(videoEl) {
    if (!videoEl || !videoEl.isConnected) return false;
    try {
      if (videoEl.closest(MODAL_CONTAINER_SELECTOR)) return true;
      if (videoEl.closest('[role="dialog"], [aria-modal="true"]')) return true;
      let cur = videoEl.parentElement;
      for (let i = 0; i < 14 && cur && cur !== document.body; i++, cur = cur.parentElement) {
        const cs = getComputedStyle(cur);
        if (cs.position === 'fixed') {
          const z = parseInt(cs.zIndex, 10);
          if (!Number.isNaN(z) && z >= 50) {
            const r = cur.getBoundingClientRect();
            if (r.width >= window.innerWidth * 0.45 && r.height >= window.innerHeight * 0.45) {
              return true;
            }
          }
        }
      }
    } catch (_) {}
    return false;
  }

  function makeVideoContext(v, isModal, score = 1000) {
    const r = v.getBoundingClientRect();
    return {
      video: v,
      rect: r,
      isModal,
      isPlaying: !v.paused && !v.ended && v.readyState >= 2,
      container:
        v.closest('[data-e2e="feed-active-video"], .xgplayer, .douyin-player, [class*="player"]') ||
        v.parentElement,
      score,
    };
  }

  function isVisibleVideoEl(v, minHeight = 100) {
    if (!v || isHiddenVideoTrap(v)) return false;
    const r = v.getBoundingClientRect();
    if (r.width < 100 || r.height < minHeight) return false;
    if (r.bottom < 0 || r.top > (window.innerHeight || 720)) return false;
    if (r.top < -200) return false;
    try {
      const cs = getComputedStyle(v);
      if (cs.display === 'none' || cs.visibility === 'hidden' || parseFloat(cs.opacity) < 0.05) {
        return false;
      }
    } catch (_) {}
    return true;
  }

  function getActiveVideoContext(opts = {}) {
    const hasCustomContainer = !!(opts && opts.container && opts.container.querySelectorAll);
    const container = hasCustomContainer ? opts.container : document;
    const preferModal = opts.preferModal !== false;

    // Priority 1: IM / Detail Video Modal FIRST (background feed video stays mounted behind modal!)
    if (!hasCustomContainer && preferModal) {
      const modalRoot = document.querySelector('[data-e2e="modal-video-container"]');
      if (modalRoot) {
        const mr = modalRoot.getBoundingClientRect();
        if (mr.width > 120 && mr.height > 120) {
          const modalActive = modalRoot.querySelector('[data-e2e="feed-active-video"] video');
          if (isVisibleVideoEl(modalActive, 100)) {
            return makeVideoContext(modalActive, true, 2000);
          }
          const modalVideos = modalRoot.querySelectorAll('video');
          for (let i = 0; i < modalVideos.length; i++) {
            if (isVisibleVideoEl(modalVideos[i], 100)) {
              return makeVideoContext(modalVideos[i], true, 1800);
            }
          }
          // Photo-album modal (type 77, .hideXgVideo): do not fall through to hidden background feed video
          return null;
        }
      }
    }

    // Priority 2: Main feed active video slide (excluding modal if preferModal === false)
    const activeSlides = container.querySelectorAll('[data-e2e="feed-active-video"] video');
    for (let i = 0; i < activeSlides.length; i++) {
      const v = activeSlides[i];
      if (!preferModal && v.closest(MODAL_CONTAINER_SELECTOR)) continue;
      if (isVisibleVideoEl(v, 100)) {
        return makeVideoContext(v, isVideoInModal(v), 1500);
      }
    }

    // Priority 3: Viewport-scored fallback (/jingxuan, /video/:id, live, etc.)
    const videos = collectVideos(container);
    if (!videos.length) return null;

    const vw = window.innerWidth || 1280;
    const vh = window.innerHeight || 720;
    const vcx = vw * 0.5;
    const vcy = vh * 0.5;
    const vpArea = Math.max(1, vw * vh);

    let best = null;
    let bestScore = -Infinity;

    for (let i = 0; i < videos.length; i++) {
      const v = videos[i];
      if (isHiddenVideoTrap(v)) continue;
      if (!preferModal && v.closest(MODAL_CONTAINER_SELECTOR)) continue;

      const r = v.getBoundingClientRect();
      if (r.width < 100 || r.height <= 100) continue;
      if (r.top < -200 || r.top > vh) continue;

      const visW = Math.max(0, Math.min(r.right, vw) - Math.max(r.left, 0));
      const visH = Math.max(0, Math.min(r.bottom, vh) - Math.max(r.top, 0));
      const visArea = visW * visH;
      if (visArea <= 0) continue;

      const elemArea = Math.max(1, r.width * r.height);
      const visRatio = visArea / elemArea;
      if (visRatio < 0.15) continue;

      try {
        const cs = getComputedStyle(v);
        if (cs.display === 'none' || cs.visibility === 'hidden' || parseFloat(cs.opacity) < 0.05) {
          continue;
        }
      } catch (_) {}

      const isPlaying = !v.paused && !v.ended && v.readyState >= 2;
      const isModal = isVideoInModal(v);
      const cx = r.left + r.width * 0.5;
      const cy = r.top + r.height * 0.5;
      const distNorm = Math.hypot((cx - vcx) / vw, (cy - vcy) / vh);

      let score = 0;
      score += visRatio * 260;
      score += Math.min(1, visArea / vpArea) * 220;
      score += Math.max(0, 1 - distNorm) * 140;
      if (r.width >= 240 && r.height >= 240) score += 90;
      if (isPlaying) score += 360;
      else if (v.readyState >= 2) score += 110;
      if (v.currentSrc || v.src) score += 45;
      if (preferModal && isModal) score += 520;

      if (score > bestScore) {
        bestScore = score;
        best = makeVideoContext(v, isModal, score);
      }
    }

    return best;
  }

  function getActiveVideo(opts = {}) {
    const ctx = getActiveVideoContext(opts);
    return ctx ? ctx.video : null;
  }

  // Handles MSE douyin-player videos where video.duration === Infinity
  function getVideoDuration(videoEl) {
    const v = videoEl || getActiveVideo();
    if (!v) return 0;
    if (Number.isFinite(v.duration) && v.duration > 0) {
      return v.duration;
    }
    try {
      const wp = window.player;
      if (wp && Number.isFinite(wp.duration) && wp.duration > 0) {
        if (!wp.video || wp.video === v || wp.media === v) {
          return wp.duration;
        }
      }
    } catch (_) {}
    if (typeof API.getReactFiber === 'function') {
      try {
        const slide = v.closest('[data-e2e="feed-active-video"], [data-e2e="feed-item"]') || v;
        let f = API.getReactFiber(slide);
        for (let step = 0; step < 24 && f; step++, f = f.return) {
          const props = f.memoizedProps;
          const item = props?.item || props?.slideData || props?.awemeInfo;
          const videoDurMs = item?.video?.duration;
          if (Number.isFinite(videoDurMs) && videoDurMs > 0) {
            return videoDurMs / 1000;
          }
          const rawDur = item?.duration;
          if (Number.isFinite(rawDur) && rawDur > 0) {
            return rawDur > 1000 ? rawDur / 1000 : rawDur;
          }
        }
      } catch (_) {}
    }
    return 0;
  }

  function extractAwemeIdFromObject(obj, depth = 0) {
    if (!obj || typeof obj !== 'object' || depth > 2) return null;
    const directKeys = ['awemeId', 'aweme_id', 'itemId', 'item_id', 'groupId', 'group_id', 'vid'];
    for (let i = 0; i < directKeys.length; i++) {
      const val = obj[directKeys[i]];
      if (isValidAwemeId(val)) return String(val).trim();
    }
    const nestedKeys = ['item', 'slideData', 'awemeInfo', 'aweme', 'awemeDetail', 'videoInfo', 'data', 'info', 'curAweme', 'activeAweme'];
    for (let i = 0; i < nestedKeys.length; i++) {
      const sub = obj[nestedKeys[i]];
      if (sub && typeof sub === 'object') {
        const found = extractAwemeIdFromObject(sub, depth + 1);
        if (found) return found;
      }
    }
    return null;
  }

  function extractAwemeIdFromUrl(href = window.location.href) {
    if (!href) return null;
    const patterns = [
      /[?&](?:modal_id|aweme_id|item_id)=(\d{15,22})/,
      /\/(?:video|note)\/(\d{15,22})/,
    ];
    for (let i = 0; i < patterns.length; i++) {
      const m = href.match(patterns[i]);
      if (m && isValidAwemeId(m[1])) return m[1];
    }
    return null;
  }

  function extractAwemeIdFromClassName(el) {
    if (!el || typeof el.className !== 'string') return null;
    const m = el.className.match(/\bvideo_(\d{15,22})\b/);
    if (m && isValidAwemeId(m[1])) return m[1];
    const u = el.className.match(/playclarity-setting-unique-(\d{15,22})-/);
    if (u && isValidAwemeId(u[1])) return u[1];
    return null;
  }

  function extractAwemeId(videoEl) {
    const target = videoEl || getActiveVideo();

    // 1. Custom registered extractors
    for (let i = customAwemeExtractors.length - 1; i >= 0; i--) {
      try {
        const res = customAwemeExtractors[i](target);
        if (isValidAwemeId(res)) return String(res).trim();
      } catch (_) {}
    }

    // 2. Active slide / modal DOM verified attributes & classes
    if (target && target.isConnected) {
      const inModal = isVideoInModal(target);
      const slide = target.closest('[data-e2e="feed-active-video"], [data-e2e="feed-item"]');

      if (slide) {
        const vid = slide.getAttribute('data-e2e-vid');
        if (isValidAwemeId(vid)) return vid.trim();
        const fromSlideClass = extractAwemeIdFromClassName(slide);
        if (fromSlideClass) return fromSlideClass;
        const infoNode = slide.querySelector('[data-e2e="video-info"][data-e2e-aweme-id], [data-aweme-id]');
        if (infoNode) {
          const infoId = infoNode.getAttribute('data-e2e-aweme-id') || infoNode.getAttribute('data-aweme-id');
          if (isValidAwemeId(infoId)) return infoId.trim();
        }
        const clarityNode = slide.querySelector('[class*="playclarity-setting-unique-"]');
        const fromClarity = extractAwemeIdFromClassName(clarityNode);
        if (fromClarity) return fromClarity;
      }

      if (inModal) {
        const modalId = extractAwemeIdFromUrl(window.location.href);
        if (modalId) return modalId;
      }

      const attrNames = ['data-e2e-vid', 'data-e2e-aweme-id', 'data-aweme-id', 'data-item-id', 'data-vid', 'data-group-id'];
      let cur = target;
      for (let d = 0; d < 14 && cur && cur !== document.body; d++, cur = cur.parentElement) {
        if (cur.getAttribute) {
          for (let a = 0; a < attrNames.length; a++) {
            const val = cur.getAttribute(attrNames[a]);
            if (isValidAwemeId(val)) return val.trim();
          }
        }
        const fromCls = extractAwemeIdFromClassName(cur);
        if (fromCls) return fromCls;
      }

      // 3. React Fiber walk up from active slide / video
      if (typeof API.getReactFiber === 'function') {
        try {
          let f = API.getReactFiber(slide || target);
          for (let step = 0; step < 28 && f; step++, f = f.return) {
            const fromProps = extractAwemeIdFromObject(f.memoizedProps, 0);
            if (fromProps) return fromProps;
            if (f.key && isValidAwemeId(f.key)) return String(f.key).trim();
          }
        } catch (_) {}
      }
    }

    // 4. Fallback for photo-album modal slide attr & URL (?modal_id= / /video/<id> / /note/<id>)
    if (!target) {
      const modalSlide = document.querySelector('[data-e2e="modal-video-container"] [data-e2e="feed-active-video"][data-e2e-vid]');
      if (modalSlide) {
        const mvid = modalSlide.getAttribute('data-e2e-vid');
        if (isValidAwemeId(mvid)) return mvid.trim();
      }
    }
    return extractAwemeIdFromUrl(window.location.href);
  }

  function isTypingElement(el = document.activeElement) {
    if (!el || el === document.body || el === document.documentElement) return false;
    const tag = (el.tagName || '').toUpperCase();
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
    if (el.isContentEditable) return true;
    if (el.getAttribute && el.getAttribute('role') === 'textbox') return true;
    if (el.closest && el.closest('.messageEditorinputArea, .dy-im-float-input, [contenteditable="true"]')) {
      return true;
    }
    return false;
  }

  function isInsideCompanionUi(target) {
    if (!target || typeof target.closest !== 'function') return false;
    return !!target.closest(
      '.dy-cc-settings-drawer, .dy-cc-settings-backdrop, .dy-cc-dock, .dy-cc-hud-toast-host, .dy-cc-forward-pop, .dy-cc-queue-bar, .dy-im-float-win, .dy-im-float-ctx, .dy-im-anchor-toolbar, .dy-im-anchor-return-wrap'
    );
  }

  // =========================================================
  // SVG Icon Helper
  // =========================================================

  function createIcon(name, size = 14) {
    if (name instanceof SVGElement) return name;
    const ns = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('viewBox', '0 0 16 16');
    svg.setAttribute('width', String(size));
    svg.setAttribute('height', String(size));
    svg.setAttribute('fill', 'none');
    svg.setAttribute('aria-hidden', 'true');

    const addPath = (d, extra = {}) => {
      const p = document.createElementNS(ns, 'path');
      p.setAttribute('d', d);
      p.setAttribute('stroke', 'currentColor');
      p.setAttribute('stroke-width', extra.sw || '1.45');
      p.setAttribute('stroke-linecap', 'round');
      p.setAttribute('stroke-linejoin', 'round');
      if (extra.fill) p.setAttribute('fill', extra.fill);
      svg.appendChild(p);
    };

    if (name === 'settings') {
      addPath('M8 5.4a2.6 2.6 0 1 0 0 5.2 2.6 2.6 0 0 0 0-5.2Z');
      addPath('M8 1.8v1.3M8 12.9v1.3M1.8 8h1.3M12.9 8h1.3M3.6 3.6l.95.95M11.45 11.45l.95.95M12.4 3.6l-.95.95M4.55 11.45l-.95.95');
    } else if (name === 'reply') {
      addPath('M6.5 4.2 2.8 7.8l3.7 3.6M3.2 7.8h6.3a3.6 3.6 0 0 1 3.7 3.6v.8');
    } else if (name === 'camera') {
      addPath('M2.2 5.2h2.1l1-1.5h5.4l1 1.5h2.1a1 1 0 0 1 1 1v6a1 1 0 0 1-1 1H2.2a1 1 0 0 1-1-1v-6a1 1 0 0 1 1-1Z');
      addPath('M8 6.8a2.3 2.3 0 1 0 0 4.6 2.3 2.3 0 0 0 0-4.6Z');
    } else if (name === 'forward') {
      addPath('M13.5 3.2 2.5 7.4l4.4 1.8 1.8 4.4 4.8-10.4Z');
      addPath('M6.9 9.2 13.5 3.2');
    } else if (name === 'prev') {
      addPath('M10 3.5 5.5 8 10 12.5');
    } else if (name === 'next') {
      addPath('M6 3.5 10.5 8 6 12.5');
    } else if (name === 'speed') {
      addPath('M2.5 5 7 8l-4.5 3V5ZM8.5 5 13 8l-4.5 3V5Z');
    } else if (name === 'pin') {
      addPath('M5.5 2.5h5l-.8 4.2 2.1 2.1H4.2l2.1-2.1-.8-4.2ZM8 8.8V14');
    } else if (name === 'check') {
      addPath('M3.2 8.4 6.5 11.6 12.8 4.8');
    } else if (name === 'skip') {
      addPath('M3 4.5 8.5 8 3 11.5v-7ZM10.5 4.5v7');
    } else if (name === 'clean') {
      addPath('M8 2.2 9.4 6.1l3.9 1.4-3.9 1.4L8 12.8 6.6 8.9 2.7 7.5l3.9-1.4L8 2.2Z');
    } else if (name === 'close') {
      addPath('M4.2 4.2 11.8 11.8M11.8 4.2 4.2 11.8');
    } else if (name === 'reset') {
      addPath('M3.5 7.8a4.6 4.6 0 1 1 1.2 3.3M3.5 4.4v3.4h3.4');
    } else if (name === 'chat') {
      addPath('M3 3.5h10a1 1 0 0 1 1 1v6.2a1 1 0 0 1-1 1H6.4L3.2 13.8v-2.1H3a1 1 0 0 1-1-1V4.5a1 1 0 0 1 1-1Z');
    } else if (name === 'video') {
      addPath('M2.5 4.2h7.6a1 1 0 0 1 1 1v5.6a1 1 0 0 1-1 1H2.5a1 1 0 0 1-1-1V5.2a1 1 0 0 1 1-1ZM11.1 6.7l3.4-1.8v6.2l-3.4-1.8');
    } else if (name === 'copy') {
      addPath('M5.5 5.5h7v8h-7zM3.5 10.5h-1v-8h7v1');
    } else if (name === 'download') {
      addPath('M8 2.5v7.5m0 0-3-3m3 3 3-3M3 13h10');
    } else if (name === 'volume') {
      addPath('M3 6.2h2.4L8.6 3.5v9L5.4 9.8H3V6.2ZM11 5.6a3.2 3.2 0 0 1 0 4.8M12.8 4a5.4 5.4 0 0 1 0 8');
    } else if (name === 'eye') {
      addPath('M1.8 8s2.4-4 6.2-4 6.2 4 6.2 4-2.4 4-6.2 4-6.2-4-6.2-4Z');
      addPath('M8 6.2a1.8 1.8 0 1 0 0 3.6 1.8 1.8 0 0 0 0-3.6Z');
    } else {
      addPath('M8 3v10M3 8h10');
    }
    return svg;
  }

  // =========================================================
  // Non-Blocking HUD Toast & Corner HUD
  // =========================================================

  let toastHost = null;
  let activeToast = null;
  let activeToastTimer = 0;

  function ensureToastHost() {
    if (toastHost && toastHost.isConnected) return toastHost;
    toastHost = document.createElement('div');
    toastHost.className = 'dy-cc-hud-toast-host';
    (document.body || document.documentElement).appendChild(toastHost);
    return toastHost;
  }

  function hideHudToast(id) {
    if (!activeToast) return;
    if (id && activeToast.id !== id) return;
    clearTimeout(activeToastTimer);
    activeToastTimer = 0;
    const node = activeToast.el;
    activeToast = null;
    if (node) {
      node.classList.remove('is-visible');
      setTimeout(() => node.remove(), 240);
    }
  }

  function showHudToast(text, opts = {}) {
    const host = ensureToastHost();
    const id = opts.id || '';
    const tone = opts.tone || 'default';
    const actions = Array.isArray(opts.actions) ? [...opts.actions] : [];
    if (opts.actionLabel && typeof opts.onAction === 'function') {
      actions.unshift({ label: opts.actionLabel, primary: true, onClick: opts.onAction });
    }
    const defaultDuration = actions.length > 0 ? 4400 : 2600;
    const duration = typeof opts.duration === 'number' ? opts.duration : defaultDuration;

    if (activeToast) {
      clearTimeout(activeToastTimer);
      activeToast.el.remove();
      activeToast = null;
    }

    const card = document.createElement('div');
    card.className = `dy-cc-hud-toast is-tone-${tone}`;
    if (opts.thumbnail) card.classList.add('has-thumb');

    if (opts.thumbnail) {
      const thumb = document.createElement('img');
      thumb.className = 'dy-cc-hud-thumb';
      thumb.src = opts.thumbnail;
      thumb.alt = '';
      card.appendChild(thumb);
    }

    const body = document.createElement('div');
    body.className = 'dy-cc-hud-body';
    const titleEl = document.createElement('div');
    titleEl.className = 'dy-cc-hud-title';
    titleEl.textContent = String(text ?? '');
    body.appendChild(titleEl);
    if (opts.subtext) {
      const subEl = document.createElement('div');
      subEl.className = 'dy-cc-hud-sub';
      subEl.textContent = String(opts.subtext);
      body.appendChild(subEl);
    }
    card.appendChild(body);

    const record = { id, el: card, paused: false };

    const scheduleDismiss = () => {
      clearTimeout(activeToastTimer);
      if (duration > 0) {
        activeToastTimer = setTimeout(() => {
          if (activeToast === record && !record.paused) {
            hideHudToast();
          }
        }, duration);
      }
    };

    if (actions.length > 0) {
      const actWrap = document.createElement('div');
      actWrap.className = 'dy-cc-hud-actions';
      for (let i = 0; i < actions.length; i++) {
        const act = actions[i];
        if (!act || !act.label) continue;
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = `dy-cc-hud-btn${act.primary ? ' is-primary' : ''}`;
        btn.textContent = act.label;
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          try {
            act.onClick?.();
          } finally {
            if (act.keepOpen !== true) hideHudToast();
          }
        });
        actWrap.appendChild(btn);
      }
      card.appendChild(actWrap);
    }

    if (opts.closable || duration === 0 || actions.length > 0) {
      const closeBtn = document.createElement('button');
      closeBtn.type = 'button';
      closeBtn.className = 'dy-cc-hud-close';
      closeBtn.title = '关闭';
      closeBtn.textContent = '×';
      closeBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        hideHudToast();
      });
      card.appendChild(closeBtn);
    }

    card.addEventListener('pointerenter', () => {
      record.paused = true;
      clearTimeout(activeToastTimer);
    });
    card.addEventListener('pointerleave', () => {
      record.paused = false;
      scheduleDismiss();
    });

    host.appendChild(card);
    activeToast = record;
    requestAnimationFrame(() => card.classList.add('is-visible'));
    scheduleDismiss();

    return {
      el: card,
      close: () => {
        if (activeToast === record) hideHudToast();
      },
    };
  }

  let cornerHudEl = null;
  let cornerHudTimer = 0;

  function ensureCornerHud() {
    if (cornerHudEl && cornerHudEl.isConnected) return cornerHudEl;
    cornerHudEl = document.createElement('div');
    cornerHudEl.className = 'dy-cc-corner-hud';
    const dot = document.createElement('span');
    dot.className = 'dy-cc-corner-hud-dot';
    const label = document.createElement('span');
    label.className = 'dy-cc-corner-hud-text';
    cornerHudEl.append(dot, label);
    (document.body || document.documentElement).appendChild(cornerHudEl);
    return cornerHudEl;
  }

  function hideCornerHud() {
    clearTimeout(cornerHudTimer);
    cornerHudTimer = 0;
    if (cornerHudEl) {
      cornerHudEl.classList.remove('is-visible', 'is-persistent');
    }
  }

  function showCornerHud(text, durationMs = 1200, opts = {}) {
    const el = ensureCornerHud();
    const textEl = el.querySelector('.dy-cc-corner-hud-text');
    if (textEl) textEl.textContent = String(text ?? '');

    const tone = opts.tone || 'default';
    el.dataset.tone = tone;
    const persistent = !!opts.persistent || durationMs === 0;
    el.classList.toggle('is-persistent', persistent);

    // Anchor cleanly over active video top-center when available, else viewport top-center
    const targetVideo = opts.anchorVideo instanceof HTMLVideoElement ? opts.anchorVideo : getActiveVideo();
    if (targetVideo && targetVideo.isConnected) {
      const r = targetVideo.getBoundingClientRect();
      if (r.width >= 160 && r.height >= 120) {
        const cx = Math.max(90, Math.min(window.innerWidth - 90, r.left + r.width * 0.5));
        const top = Math.max(66, Math.min(window.innerHeight - 60, r.top + 56));
        el.style.left = `${Math.round(cx)}px`;
        el.style.top = `${Math.round(top)}px`;
      } else {
        el.style.left = '50%';
        el.style.top = '112px';
      }
    } else {
      el.style.left = '50%';
      el.style.top = '112px';
    }

    el.classList.add('is-visible');
    clearTimeout(cornerHudTimer);
    if (!persistent && durationMs > 0) {
      cornerHudTimer = setTimeout(() => {
        hideCornerHud();
      }, durationMs);
    }
  }

  // =========================================================
  // Shared Video Companion Dock (with subtle Settings entry)
  // =========================================================

  const dockItems = new Map();
  let dockEl = null;
  let dockRepoRaf = 0;
  let dockCheckTimer = 0;
  let dockUserHidden = false;

  function ensureDock() {
    if (dockEl && dockEl.isConnected) return dockEl;
    dockEl = document.createElement('div');
    dockEl.className = 'dy-cc-dock is-hidden';
    dockEl.setAttribute('role', 'toolbar');
    dockEl.setAttribute('aria-label', '抖音聊天伴侣快捷栏');

    // Isolate dock interactions from Douyin player click/dblclick/key handlers
    for (const ev of ['click', 'dblclick', 'pointerdown', 'mousedown', 'wheel']) {
      dockEl.addEventListener(ev, (e) => e.stopPropagation());
    }

    (document.body || document.documentElement).appendChild(dockEl);

    // Built-in subtle settings quick-entry button at the far right of the dock
    if (!dockItems.has('__settings__')) {
      dockItems.set('__settings__', {
        id: '__settings__',
        kind: 'button',
        icon: 'settings',
        label: '',
        title: '打开伴侣设置中心',
        order: 999,
        group: 'meta',
        active: false,
        hidden: false,
        onClick: () => toggleSettings(),
        el: null,
      });
    }
    renderDock();
    return dockEl;
  }

  function buildDockButtonEl(item) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'dy-cc-dock-btn';
    btn.dataset.dockId = item.id;
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      item.onClick?.(e);
    });
    syncDockButtonEl(btn, item);
    return btn;
  }

  function syncDockButtonEl(btn, item) {
    btn.title = item.title || item.label || '';
    btn.setAttribute('aria-label', item.title || item.label || item.id);
    btn.classList.toggle('is-on', !!item.active);
    btn.classList.toggle('is-icon-only', !item.label);
    btn.style.display = item.hidden ? 'none' : '';
    const children = [];
    if (item.icon) {
      if (typeof item.icon === 'string' && item.icon.length <= 2 && /[^\w-]/.test(item.icon)) {
        const sp = document.createElement('span');
        sp.className = 'dy-cc-dock-emoji';
        sp.textContent = item.icon;
        children.push(sp);
      } else {
        children.push(createIcon(item.icon, 13));
      }
    }
    if (item.label) {
      const txt = document.createElement('span');
      txt.className = 'dy-cc-dock-label';
      txt.textContent = item.label;
      children.push(txt);
    }
    if (item.badge) {
      const b = document.createElement('span');
      b.className = 'dy-cc-dock-badge';
      b.textContent = String(item.badge);
      children.push(b);
    }
    btn.replaceChildren(...children);
  }

  function renderDock() {
    if (!dockEl) return;
    const sorted = Array.from(dockItems.values()).sort((a, b) => (a.order ?? 100) - (b.order ?? 100));
    const frag = document.createDocumentFragment();
    let prevGroup = null;
    let visibleCount = 0;

    for (let i = 0; i < sorted.length; i++) {
      const item = sorted[i];
      if (item.hidden) continue;
      if (prevGroup !== null && item.group && item.group !== prevGroup && visibleCount > 0) {
        const sep = document.createElement('span');
        sep.className = 'dy-cc-dock-sep';
        frag.appendChild(sep);
      }
      if (item.kind === 'slot' && item.element) {
        item.element.classList.add('dy-cc-dock-slot');
        frag.appendChild(item.element);
      } else {
        if (!item.el) item.el = buildDockButtonEl(item);
        else syncDockButtonEl(item.el, item);
        frag.appendChild(item.el);
      }
      prevGroup = item.group || prevGroup;
      visibleCount++;
    }

    dockEl.replaceChildren(frag);
    dockEl.classList.toggle('is-compact-only', visibleCount <= 1);
    repositionDock();
  }

  function repositionDock() {
    if (!dockEl || !dockEl.isConnected) return;
    if (dockUserHidden) {
      dockEl.classList.add('is-hidden');
      return;
    }
    let r = null;
    let isModal = false;
    const ctx = getActiveVideoContext();
    if (ctx && ctx.rect && ctx.rect.width >= 180 && ctx.rect.height >= 140) {
      r = ctx.rect;
      isModal = ctx.isModal;
    } else {
      // Fallback for photo-album modals (type 77 with .hideXgVideo) so queue controls stay visible
      const modalRoot = document.querySelector('[data-e2e="modal-video-container"]');
      if (modalRoot) {
        const anchorEl = modalRoot.querySelector('[data-e2e="feed-active-video"], #slidelist') || modalRoot;
        const mr = anchorEl.getBoundingClientRect();
        if (mr.width >= 180 && mr.height >= 140) {
          r = mr;
          isModal = true;
        }
      }
    }
    if (!r) {
      dockEl.classList.add('is-hidden');
      return;
    }

    dockEl.classList.remove('is-hidden');
    const vw = window.innerWidth || 1280;
    const dockW = dockEl.offsetWidth || 160;
    const cx = r.left + r.width * 0.5;
    const left = Math.max(12, Math.min(vw - dockW - 12, cx - dockW * 0.5));
    const top = Math.max(isModal ? 14 : 66, Math.min(window.innerHeight - 54, r.top + 12));
    dockEl.style.left = `${Math.round(left)}px`;
    dockEl.style.top = `${Math.round(top)}px`;
  }

  function scheduleDockReposition() {
    if (dockRepoRaf) return;
    dockRepoRaf = requestAnimationFrame(() => {
      dockRepoRaf = 0;
      repositionDock();
    });
  }

  const dock = {
    registerButton(spec) {
      if (!spec || !spec.id) return;
      ensureDock();
      const prev = dockItems.get(spec.id);
      const item = {
        id: spec.id,
        kind: 'button',
        icon: spec.icon || '',
        label: spec.label || '',
        title: spec.title || '',
        badge: spec.badge || '',
        order: typeof spec.order === 'number' ? spec.order : 100,
        group: spec.group || 'main',
        active: !!spec.active,
        hidden: !!spec.hidden,
        onClick: spec.onClick || null,
        el: prev?.el || null,
      };
      dockItems.set(spec.id, item);
      renderDock();
    },
    updateButton(id, patch) {
      const item = dockItems.get(id);
      if (!item || !patch) return;
      const orderOrVisChanged =
        ('order' in patch && patch.order !== item.order) ||
        ('hidden' in patch && !!patch.hidden !== !!item.hidden) ||
        ('group' in patch && patch.group !== item.group);
      Object.assign(item, patch);
      if (orderOrVisChanged || !item.el) {
        renderDock();
      } else {
        syncDockButtonEl(item.el, item);
        scheduleDockReposition();
      }
    },
    removeButton(id) {
      if (id === '__settings__') return;
      if (dockItems.delete(id)) renderDock();
    },
    setSlot(id, element, order = 50, group = 'queue') {
      if (!id || !element) return;
      ensureDock();
      dockItems.set(id, {
        id,
        kind: 'slot',
        element,
        order,
        group,
        hidden: false,
      });
      renderDock();
    },
    removeSlot(id) {
      if (dockItems.delete(id)) renderDock();
    },
    setVisible(visible) {
      dockUserHidden = !visible;
      repositionDock();
    },
    reposition: scheduleDockReposition,
    getElement: () => ensureDock(),
  };

  function startDockMonitor() {
    if (dockCheckTimer) return;
    ensureDock();
    repositionDock();
    scanCleanUiTargets();
    window.addEventListener('resize', scheduleDockReposition, { passive: true });
    document.addEventListener('play', () => {
      scheduleDockReposition();
      scheduleCleanUiScan();
    }, true);
    dockCheckTimer = setInterval(() => {
      if (!document.hidden) {
        repositionDock();
        scanCleanUiTargets();
      }
    }, 1200);
  }

  // =========================================================
  // Settings Drawer / Control Center
  // =========================================================

  let drawerBackdrop = null;
  let drawerEl = null;
  let drawerOpen = false;
  let drawerTab = 'chat'; // 'chat' | 'feed'
  let drawerContentEl = null;
  let drawerTabBtns = {};
  let drawerRefreshTimer = 0;

  function createSettingsButton(opts = {}) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = opts.className || 'dy-cc-dock-btn';
    btn.title = opts.title || '打开伴侣设置中心';
    btn.setAttribute('aria-label', '打开伴侣设置中心');
    btn.appendChild(createIcon('settings', opts.iconSize || 13));
    if (opts.label) {
      const span = document.createElement('span');
      span.textContent = opts.label;
      btn.appendChild(span);
    }
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      toggleSettings(opts.tab);
    });
    return btn;
  }

  function buildToggleRow({ label, desc, checked, disabled, onChange }) {
    const row = document.createElement('label');
    row.className = `dy-cc-row${disabled ? ' is-disabled' : ''}`;

    const info = document.createElement('div');
    info.className = 'dy-cc-row-info';
    const l = document.createElement('div');
    l.className = 'dy-cc-row-label';
    l.textContent = label;
    info.appendChild(l);
    if (desc) {
      const d = document.createElement('div');
      d.className = 'dy-cc-row-desc';
      d.textContent = desc;
      info.appendChild(d);
    }

    const sw = document.createElement('span');
    sw.className = 'dy-cc-switch';
    const input = document.createElement('input');
    input.type = 'checkbox';
    input.checked = !!checked;
    input.disabled = !!disabled;
    input.addEventListener('change', () => onChange(input.checked));
    const track = document.createElement('span');
    track.className = 'dy-cc-switch-track';
    sw.append(input, track);

    row.append(info, sw);
    return row;
  }

  function buildSegmentRow({ label, desc, value, options, disabled, onChange }) {
    const wrap = document.createElement('div');
    wrap.className = `dy-cc-row dy-cc-row-col${disabled ? ' is-disabled' : ''}`;

    const info = document.createElement('div');
    info.className = 'dy-cc-row-info';
    const l = document.createElement('div');
    l.className = 'dy-cc-row-label';
    l.textContent = label;
    info.appendChild(l);
    if (desc) {
      const d = document.createElement('div');
      d.className = 'dy-cc-row-desc';
      d.textContent = desc;
      info.appendChild(d);
    }

    const seg = document.createElement('div');
    seg.className = 'dy-cc-seg';
    for (let i = 0; i < options.length; i++) {
      const opt = options[i];
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `dy-cc-seg-btn${opt.value === value ? ' is-active' : ''}`;
      btn.textContent = opt.label;
      btn.disabled = !!disabled;
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        if (!disabled) onChange(opt.value);
      });
      seg.appendChild(btn);
    }

    wrap.append(info, seg);
    return wrap;
  }

  function buildSectionCard(title, rows) {
    const card = document.createElement('section');
    card.className = 'dy-cc-card';
    const h = document.createElement('div');
    h.className = 'dy-cc-card-title';
    h.textContent = title;
    card.appendChild(h);
    for (let i = 0; i < rows.length; i++) {
      if (rows[i]) card.appendChild(rows[i]);
    }
    return card;
  }

  function buildFriendsManagerBlock(prefs) {
    const box = document.createElement('div');
    box.className = 'dy-cc-friends-box';

    const pinned = prefs.pinnedFriends || [];
    const recent = getRecentFriends();

    const pinnedLabel = document.createElement('div');
    pinnedLabel.className = 'dy-cc-sub-heading';
    pinnedLabel.textContent = `已置顶好友（${pinned.length}/${MAX_PINNED_FRIENDS}）`;
    box.appendChild(pinnedLabel);

    const pinnedWrap = document.createElement('div');
    pinnedWrap.className = 'dy-cc-chip-list';
    if (pinned.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'dy-cc-empty-hint';
      empty.textContent = '暂无置顶好友，打开过私信的好友会出现在下方，点击即可置顶。';
      pinnedWrap.appendChild(empty);
    } else {
      for (let i = 0; i < pinned.length; i++) {
        const f = pinned[i];
        const chip = document.createElement('button');
        chip.type = 'button';
        chip.className = 'dy-cc-friend-chip is-pinned';
        chip.title = `点击取消置顶 ${f.name}`;
        if (f.avatar) {
          const av = document.createElement('img');
          av.src = f.avatar;
          av.alt = '';
          chip.appendChild(av);
        }
        const name = document.createElement('span');
        name.textContent = f.name;
        const x = document.createElement('span');
        x.className = 'dy-cc-chip-x';
        x.textContent = '×';
        chip.append(name, x);
        chip.addEventListener('click', (e) => {
          e.stopPropagation();
          removePinnedFriend(f.convId);
        });
        pinnedWrap.appendChild(chip);
      }
    }
    box.appendChild(pinnedWrap);

    const unpinnedRecent = recent.filter((r) => !isFriendPinned(r.convId) && !isFriendPinned(r.name)).slice(0, 8);
    if (unpinnedRecent.length > 0) {
      const recentLabel = document.createElement('div');
      recentLabel.className = 'dy-cc-sub-heading';
      recentLabel.textContent = '最近聊过（点击置顶）';
      box.appendChild(recentLabel);

      const recentWrap = document.createElement('div');
      recentWrap.className = 'dy-cc-chip-list';
      for (let i = 0; i < unpinnedRecent.length; i++) {
        const f = unpinnedRecent[i];
        const chip = document.createElement('button');
        chip.type = 'button';
        chip.className = 'dy-cc-friend-chip';
        chip.title = `置顶 ${f.name} 到快转列表`;
        if (f.avatar) {
          const av = document.createElement('img');
          av.src = f.avatar;
          av.alt = '';
          chip.appendChild(av);
        }
        const name = document.createElement('span');
        name.textContent = f.name;
        const plus = document.createElement('span');
        plus.className = 'dy-cc-chip-plus';
        plus.textContent = '+';
        chip.append(name, plus);
        chip.addEventListener('click', (e) => {
          e.stopPropagation();
          togglePinFriend(f);
        });
        recentWrap.appendChild(chip);
      }
      box.appendChild(recentWrap);
    }

    return box;
  }

  function renderDrawerContent() {
    if (!drawerContentEl) return;
    const p = currentPrefs;

    Object.entries(drawerTabBtns).forEach(([key, btn]) => {
      btn.classList.toggle('is-active', key === drawerTab);
    });

    const frag = document.createDocumentFragment();

    if (drawerTab === 'chat') {
      const watchedRows = [
        buildToggleRow({
          label: '已看轻标记',
          desc: '看过的好友分享视频在聊天卡片角标显示「已看」',
          checked: p.watchedBadge,
          onChange: (v) => setPref('watchedBadge', v),
        }),
        buildSegmentRow({
          label: '计为已看时长',
          value: p.watchedThresholdSec,
          disabled: !p.watchedBadge,
          options: [
            { label: '1.5 秒', value: 1.5 },
            { label: '2.5 秒', value: 2.5 },
            { label: '5 秒', value: 5 },
            { label: '10 秒', value: 10 },
          ],
          onChange: (v) => setPref('watchedThresholdSec', v),
        }),
      ];
      if (API.v2?.chatVideo?.clearWatched || API.v2?.watched?.clearCurrentConv) {
        const actionRow = document.createElement('div');
        actionRow.className = 'dy-cc-inline-actions';
        const clearBtn = document.createElement('button');
        clearBtn.type = 'button';
        clearBtn.className = 'dy-cc-mini-btn';
        clearBtn.textContent = '清空当前会话已看标记';
        clearBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          if (typeof API.v2?.watched?.clearCurrentConv === 'function') {
            API.v2.watched.clearCurrentConv();
          } else if (typeof API.v2?.chatVideo?.clearWatched === 'function') {
            API.v2.chatVideo.clearWatched({ currentConvOnly: true });
          }
          showHudToast('已清空当前会话的「已看」标记', { duration: 2000, tone: 'success' });
        });
        actionRow.appendChild(clearBtn);
        watchedRows.push(actionRow);
      }

      frag.appendChild(buildSectionCard('好友视频「已看」标记', watchedRows));

      frag.appendChild(
        buildSectionCard('好友视频队列连播', [
          buildToggleRow({
            label: '上一条 / 下一条队列切换',
            desc: '在聊天里点开好友视频时连续翻看（快捷键 Alt+↑ / Alt+↓）',
            checked: p.friendQueueEnabled,
            onChange: (v) => setPref('friendQueueEnabled', v),
          }),
          buildToggleRow({
            label: '播完自动切下一条',
            desc: '好友队列中当前视频播完后自动续播下一条',
            checked: p.friendQueueAutoNext,
            disabled: !p.friendQueueEnabled,
            onChange: (v) => setPref('friendQueueAutoNext', v),
          }),
          buildSegmentRow({
            label: '连播顺序',
            value: p.friendQueueDirection,
            disabled: !p.friendQueueEnabled,
            options: [
              { label: '从下往上（新→旧）', value: 'up' },
              { label: '从上往下（旧→新）', value: 'down' },
            ],
            onChange: (v) => setPref('friendQueueDirection', v),
          }),
        ])
      );

      frag.appendChild(
        buildSectionCard('快捷互动与截帧', [
          buildToggleRow({
            label: '一键引用回复当前视频',
            desc: '看好友发的视频时，一键（或 Alt+R）在悬浮窗引用该视频开聊',
            checked: p.quickReplyCurrent,
            onChange: (v) => setPref('quickReplyCurrent', v),
          }),
          buildToggleRow({
            label: '一键纯净截帧',
            desc: '截取视频原画面复制剪贴板（快捷键 Alt+S），支持下载原图',
            checked: p.frameCaptureEnabled,
            onChange: (v) => setPref('frameCaptureEnabled', v),
          }),
          buildToggleRow({
            label: '一键快转给常用好友',
            desc: '把正在看的视频或评论快速转发给置顶或常聊好友',
            checked: p.quickForwardEnabled,
            onChange: (v) => setPref('quickForwardEnabled', v),
          }),
          p.quickForwardEnabled ? buildFriendsManagerBlock(p) : null,
        ])
      );
    } else {
      frag.appendChild(
        buildSectionCard('推荐流自动跳过', [
          buildToggleRow({
            label: '自动跳过直播间',
            desc: '刷到直播间卡片时自动切到下一条视频',
            checked: p.skipLive,
            onChange: (v) => setPref('skipLive', v),
          }),
          buildToggleRow({
            label: '自动跳过广告与推广',
            desc: '检测到广告/赞助标识时自动跳过，并支持一键撤回',
            checked: p.skipAds,
            onChange: (v) => setPref('skipAds', v),
          }),
        ])
      );

      frag.appendChild(
        buildSectionCard('播完自动连播', [
          buildToggleRow({
            label: '推荐流播完自动切下一条',
            desc: '翻看评论区或输入框打字时自动暂缓切换',
            checked: p.autoNextFeed,
            onChange: (v) => setPref('autoNextFeed', v),
          }),
          buildSegmentRow({
            label: '单条时长上限（超时不连播）',
            value: p.autoNextMaxSec,
            disabled: !p.autoNextFeed,
            options: [
              { label: '不限', value: 0 },
              { label: '1 分', value: 60 },
              { label: '3 分', value: 180 },
              { label: '5 分', value: 300 },
              { label: '10 分', value: 600 },
            ],
            onChange: (v) => setPref('autoNextMaxSec', v),
          }),
        ])
      );

      frag.appendChild(
        buildSectionCard('播放偏好自动记忆', [
          buildToggleRow({
            label: '记住播放倍速',
            desc: '切视频或刷新后自动恢复上次使用的倍速',
            checked: p.rememberSpeed,
            onChange: (v) => setPref('rememberSpeed', v),
          }),
          buildSegmentRow({
            label: '默认倍速',
            value: p.defaultSpeed,
            disabled: !p.rememberSpeed,
            options: [
              { label: '0.75x', value: 0.75 },
              { label: '1.0x', value: 1.0 },
              { label: '1.25x', value: 1.25 },
              { label: '1.5x', value: 1.5 },
              { label: '2.0x', value: 2.0 },
            ],
            onChange: (v) => setPref('defaultSpeed', v),
          }),
          buildToggleRow({
            label: '记住清屏状态',
            desc: '自动保持你偏好的清屏开关状态',
            checked: p.rememberClearScreen,
            onChange: (v) => setPref('rememberClearScreen', v),
          }),
          p.rememberClearScreen
            ? buildToggleRow({
                label: '默认开启清屏',
                checked: p.clearScreenOn,
                onChange: (v) => setPref('clearScreenOn', v),
              })
            : null,
          buildToggleRow({
            label: '记住弹幕开关',
            desc: '自动同步你的弹幕显示偏好',
            checked: p.rememberDanmaku,
            onChange: (v) => setPref('rememberDanmaku', v),
          }),
          p.rememberDanmaku
            ? buildToggleRow({
                label: '默认开启弹幕',
                checked: p.danmakuOn,
                onChange: (v) => setPref('danmakuOn', v),
              })
            : null,
          buildSegmentRow({
            label: '清晰度偏好',
            value: p.preferredQuality,
            options: [
              { label: '原站默认', value: 'auto' },
              { label: '4K', value: '4k' },
              { label: '1080P', value: '1080p' },
              { label: '720P', value: '720p' },
              { label: '540P', value: '540p' },
            ],
            onChange: (v) => setPref('preferredQuality', v),
          }),
          buildSegmentRow({
            label: '切换标签页行为',
            value: p.tabVisibilityMode,
            options: [
              { label: '跟随原站', value: 'native' },
              { label: '切走暂停', value: 'autoPause' },
              { label: '后台续播', value: 'bgPlay' },
            ],
            onChange: (v) => setPref('tabVisibilityMode', v),
          }),
        ])
      );

      frag.appendChild(
        buildSectionCard('快捷操控手势', [
          buildToggleRow({
            label: '长按临时倍速',
            desc: '长按视频右键或 → / ` 键临时快进，松手即恢复原速',
            checked: p.holdSpeedEnabled,
            onChange: (v) => setPref('holdSpeedEnabled', v),
          }),
          buildSegmentRow({
            label: '长按快进倍率',
            value: p.holdSpeedRate,
            disabled: !p.holdSpeedEnabled,
            options: [
              { label: '1.5x', value: 1.5 },
              { label: '2.0x', value: 2.0 },
              { label: '2.5x', value: 2.5 },
              { label: '3.0x', value: 3.0 },
            ],
            onChange: (v) => setPref('holdSpeedRate', v),
          }),
          buildToggleRow({
            label: '滚轮调节音量',
            desc: '在视频左侧区域或按住 Alt 滚轮微调音量（不干扰上下刷视频）',
            checked: p.wheelVolumeEnabled,
            onChange: (v) => setPref('wheelVolumeEnabled', v),
          }),
          buildToggleRow({
            label: '暂停逐帧与精准跳转',
            desc: '按 , / . 键逐帧微调，Shift+← / → 精准跳 5 秒，便于截帧',
            checked: p.frameStepEnabled,
            onChange: (v) => setPref('frameStepEnabled', v),
          }),
        ])
      );

      frag.appendChild(
        buildSectionCard('界面轻净化', [
          buildToggleRow({
            label: '隐藏下载客户端提示',
            desc: '移除顶部/弹窗的桌面端与 App 下载引导条',
            checked: p.cleanDownloadPrompt,
            onChange: (v) => setPref('cleanDownloadPrompt', v),
          }),
          buildToggleRow({
            label: '隐藏热点词条',
            desc: '隐藏视频下方热点词条与搜索引导挂件',
            checked: p.cleanHotSearch,
            onChange: (v) => setPref('cleanHotSearch', v),
          }),
          buildToggleRow({
            label: '隐藏购物车与促销挂件',
            desc: '隐藏商品锚点、小黄车与直播间推广浮标',
            checked: p.cleanShopPromo,
            onChange: (v) => setPref('cleanShopPromo', v),
          }),
          buildToggleRow({
            label: '精简侧边栏冗余项',
            desc: '隐藏左侧导航栏中的非核心推广与活动入口',
            checked: p.cleanSidebarExtra,
            onChange: (v) => setPref('cleanSidebarExtra', v),
          }),
        ])
      );
    }

    drawerContentEl.replaceChildren(frag);
  }

  function scheduleDrawerRefresh() {
    if (!drawerOpen) return;
    clearTimeout(drawerRefreshTimer);
    drawerRefreshTimer = setTimeout(() => {
      if (drawerOpen) renderDrawerContent();
    }, 30);
  }

  function buildSettingsDrawer() {
    if (drawerEl && drawerEl.isConnected) return;

    drawerBackdrop = document.createElement('div');
    drawerBackdrop.className = 'dy-cc-settings-backdrop';
    drawerBackdrop.addEventListener('click', () => closeSettings());

    drawerEl = document.createElement('aside');
    drawerEl.className = 'dy-cc-settings-drawer';
    drawerEl.setAttribute('role', 'dialog');
    drawerEl.setAttribute('aria-modal', 'true');
    drawerEl.setAttribute('aria-label', '抖音聊天伴侣设置中心');

    // Isolate keyboard & wheel events so Douyin shortcuts/feed never react
    for (const ev of ['keydown', 'keyup', 'keypress', 'wheel', 'touchmove']) {
      drawerEl.addEventListener(ev, (e) => {
        if (ev === 'keydown' && e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          closeSettings();
          return;
        }
        e.stopPropagation();
      });
    }

    // Header
    const header = document.createElement('div');
    header.className = 'dy-cc-drawer-header';

    const titleWrap = document.createElement('div');
    titleWrap.className = 'dy-cc-drawer-title-wrap';
    const titleRow = document.createElement('div');
    titleRow.className = 'dy-cc-drawer-title-row';
    const dot = document.createElement('span');
    dot.className = 'dy-cc-brand-dot';
    const title = document.createElement('h2');
    title.className = 'dy-cc-drawer-title';
    title.textContent = '抖音聊天伴侣';
    const ver = document.createElement('span');
    ver.className = 'dy-cc-ver-pill';
    ver.textContent = 'v2.0';
    titleRow.append(dot, title, ver);
    const sub = document.createElement('div');
    sub.className = 'dy-cc-drawer-sub';
    sub.textContent = '聊天刷视频 · 刷片增强控制中心';
    titleWrap.append(titleRow, sub);

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'dy-cc-drawer-close';
    closeBtn.title = '关闭设置（Esc）';
    closeBtn.appendChild(createIcon('close', 14));
    closeBtn.addEventListener('click', () => closeSettings());

    header.append(titleWrap, closeBtn);

    // Tabs
    const tabs = document.createElement('div');
    tabs.className = 'dy-cc-drawer-tabs';

    const makeTab = (id, icon, label) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'dy-cc-drawer-tab';
      btn.append(createIcon(icon, 13), document.createTextNode(label));
      btn.addEventListener('click', () => {
        drawerTab = id;
        renderDrawerContent();
        if (drawerContentEl) drawerContentEl.scrollTop = 0;
      });
      drawerTabBtns[id] = btn;
      return btn;
    };

    tabs.append(
      makeTab('chat', 'chat', '聊天刷视频'),
      makeTab('feed', 'video', '刷片增强')
    );

    // Body
    drawerContentEl = document.createElement('div');
    drawerContentEl.className = 'dy-cc-drawer-body';

    // Footer
    const footer = document.createElement('div');
    footer.className = 'dy-cc-drawer-footer';
    const note = document.createElement('span');
    note.className = 'dy-cc-drawer-note';
    note.textContent = '实时生效 · 仅存本机浏览器';

    const resetBtn = document.createElement('button');
    resetBtn.type = 'button';
    resetBtn.className = 'dy-cc-reset-btn';
    resetBtn.append(createIcon('reset', 12), document.createTextNode('恢复默认'));
    resetBtn.addEventListener('click', () => {
      resetPrefs({ keepPinned: true });
      showHudToast('已恢复默认设置（置顶好友已保留）', { duration: 2200, tone: 'success' });
    });

    footer.append(note, resetBtn);

    drawerEl.append(header, tabs, drawerContentEl, footer);
    (document.body || document.documentElement).append(drawerBackdrop, drawerEl);
  }

  function onGlobalKeyDown(e) {
    if (drawerOpen && e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      closeSettings();
    }
  }

  function syncSettingsTriggerStates() {
    dock.updateButton('__settings__', { active: drawerOpen });
    API.syncAllToolbars?.();
  }

  function openSettings(tab) {
    if (tab === 'chat' || tab === 'feed') drawerTab = tab;
    buildSettingsDrawer();
    renderDrawerContent();
    drawerOpen = true;
    drawerBackdrop.classList.add('is-open');
    drawerEl.classList.add('is-open');
    window.addEventListener('keydown', onGlobalKeyDown, true);
    syncSettingsTriggerStates();
  }

  function closeSettings() {
    if (!drawerOpen) return;
    drawerOpen = false;
    drawerBackdrop?.classList.remove('is-open');
    drawerEl?.classList.remove('is-open');
    window.removeEventListener('keydown', onGlobalKeyDown, true);
    syncSettingsTriggerStates();
  }

  function toggleSettings(tab) {
    if (drawerOpen) {
      if (tab && (tab === 'chat' || tab === 'feed') && tab !== drawerTab) {
        drawerTab = tab;
        renderDrawerContent();
        return;
      }
      closeSettings();
    } else {
      openSettings(tab);
    }
  }

  function isSettingsOpen() {
    return drawerOpen;
  }

  onPrefChange(() => scheduleDrawerRefresh());
  onRecentFriendsChange(() => scheduleDrawerRefresh());

  if (document.body) {
    startDockMonitor();
  } else {
    document.addEventListener('DOMContentLoaded', startDockMonitor, { once: true });
  }

  // =========================================================
  // Export Shared v2.0 Namespace
  // =========================================================

  const v2 = {
    version: '2.0.0',
    PREFS_STORAGE_KEY,
    DEFAULT_PREFS,

    // Preferences
    getPrefs,
    getPref,
    setPref,
    updatePrefs,
    resetPrefs,
    onPrefChange,

    // Friends store (Feature 5)
    recordRecentFriend,
    getRecentFriends,
    onRecentFriendsChange,
    getPinnedFriends,
    isFriendPinned,
    togglePinFriend,
    removePinnedFriend,

    // Video & DOM helpers
    getActiveVideo,
    getActiveVideoContext,
    getVideoDuration,
    isModalVideoOpen,
    isVideoInModal,
    extractAwemeId,
    extractAwemeIdFromUrl,
    registerAwemeIdExtractor,
    isTypingElement,
    isInsideCompanionUi,

    // Feedback HUD
    showHudToast,
    hideHudToast,
    showCornerHud,
    hideCornerHud,

    // Shared UI primitives & Settings Center
    createIcon,
    createSettingsButton,
    dock,
    openSettings,
    closeSettings,
    toggleSettings,
    isSettingsOpen,

    // Clean UI (Feature 10)
    applyCleanUiClasses,
    scanCleanUiTargets,
  };

  API.v2 = v2;
  window.__DY_CHAT_COMPANION_V2__ = v2;
  try {
    API.recordConversationFromList?.();
  } catch (_) {}
})();
