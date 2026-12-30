(() => {
  'use strict';

  const API = (window.__DY_IM_ANCHOR_V1__ = window.__DY_IM_ANCHOR_V1__ || {});
  if (API.v2) return;

  const PREFS_STORAGE_KEY = 'dy_companion_v2_prefs_v1';
  const PINNED_FRIENDS_STORAGE_KEY = 'dy_companion_v2_pinned_friends_v1';
  const RECENT_FRIENDS_STORAGE_KEY = 'dy_companion_v2_recent_friends_v1';
  const CLEAN_UI_SNAPSHOT_KEY = 'dy_companion_v2_clean_snapshot_v1';
  const CLEAN_UI_KEYS = ['cleanDownloadPrompt', 'cleanHotSearch', 'cleanShopPromo', 'cleanSidebarExtra'];
  const MAX_RECENT_FRIENDS = 20;
  const MAX_PINNED_FRIENDS = 12;

  // Platform & shared cross-module runtime helpers (v2.3)
  const IS_MAC = /(Mac|iPhone|iPad|iPod)/i.test(
    navigator.userAgentData?.platform || navigator.platform || navigator.userAgent || ''
  );
  const ALT_KEY_LABEL = IS_MAC ? 'Option' : 'Alt';
  const ALT_SHORT = IS_MAC ? '⌥' : 'Alt+';
  const PASTE_KEY_LABEL = IS_MAC ? '⌘V' : 'Ctrl+V';

  let cachedFiberKey = '';
  let lastTypingActivityTs = 0;

  function getUiMountRoot() {
    const fs = document.fullscreenElement || document.webkitFullscreenElement || null;
    if (fs && fs.nodeType === 1 && typeof fs.appendChild === 'function') {
      return fs;
    }
    return document.body || document.documentElement;
  }

  function notifyTypingActivity(ts) {
    const now = typeof ts === 'number' && Number.isFinite(ts) ? ts : Date.now();
    if (now > lastTypingActivityTs) lastTypingActivityTs = now;
    return lastTypingActivityTs;
  }

  function getLastTypingActivityTs() {
    return lastTypingActivityTs;
  }

  // Safe, non-sensitive per-account scope key (isolates contact caches on shared browsers;
  // inspects ONLY public DOM/fiber uid/sec_uid/short_id — never reads auth credentials or cookies).
  const SEC_UID_PATH_RE = /\/user\/(MS4w[A-Za-z0-9_-]{8,120})/i;
  const SEC_UID_VAL_RE = /^MS4w[A-Za-z0-9_-]{8,120}$/;
  const NUMERIC_UID_RE = /^\d{5,22}$/;
  const SHORT_UID_RE = /^[A-Za-z0-9._-]{3,32}$/;
  const SELF_SCOPE_CONTAINER_SELECTOR =
    'header, #douyin-header, [data-e2e="douyin-navigation"], [data-e2e="user-info"], [data-e2e="douyin-header-avatar"], [data-e2e="im-entry"]';
  const ACCOUNT_SCOPE_TTL_MS = 4000;

  let cachedAccountScopeKey = 'default';
  let accountScopeResolved = false;
  let accountScopeLastCheckTs = 0;
  let storageInitialized = false;
  const accountScopeListeners = new Set();

  function hashAccountScopeId(raw) {
    const str = String(raw || '').trim();
    if (!str) return 'default';
    let h1 = 0x811c9dc5;
    let h2 = 0x01000193;
    for (let i = 0; i < str.length; i++) {
      const ch = str.charCodeAt(i);
      h1 ^= ch;
      h1 = Math.imul(h1, 0x01000193);
      h2 ^= ch + (i & 0xff);
      h2 = Math.imul(h2, 0x85ebca6b);
    }
    const p1 = (h1 >>> 0).toString(36).padStart(7, '0');
    const p2 = (h2 >>> 0).toString(36).padStart(6, '0');
    return `u_${p1}${p2}`.slice(0, 15);
  }

  function extractSafeUserIdFromObj(obj, depth = 0) {
    if (!obj || typeof obj !== 'object' || depth > 2) return null;
    if (obj.isLogin === false || obj.is_login === false || obj.loggedIn === false) return null;
    const secCandidates = [obj.secUid, obj.sec_uid];
    for (let i = 0; i < secCandidates.length; i++) {
      const v = secCandidates[i];
      if (typeof v === 'string' && SEC_UID_VAL_RE.test(v.trim())) {
        return `sec:${v.trim()}`;
      }
    }
    const uidCandidates = [obj.uid, obj.user_id, obj.userId];
    for (let i = 0; i < uidCandidates.length; i++) {
      const v = uidCandidates[i];
      if (v !== null && v !== undefined) {
        const s = String(v).trim();
        if (NUMERIC_UID_RE.test(s) && s !== '0') return `uid:${s}`;
      }
    }
    const shortCandidates = [obj.shortId, obj.short_id];
    for (let i = 0; i < shortCandidates.length; i++) {
      const v = shortCandidates[i];
      if (v !== null && v !== undefined) {
        const s = String(v).trim();
        if (SHORT_UID_RE.test(s) && s !== '0') return `sid:${s}`;
      }
    }
    if (depth < 2) {
      const nestedKeys = ['userInfo', 'currentUser', 'selfInfo', 'loginUser', 'accountInfo', 'myInfo', 'selfUser'];
      for (let i = 0; i < nestedKeys.length; i++) {
        const sub = obj[nestedKeys[i]];
        if (sub && typeof sub === 'object') {
          const found = extractSafeUserIdFromObj(sub, depth + 1);
          if (found) return found;
        }
      }
    }
    return null;
  }

  function detectRawAccountId() {
    // 1. Safe self-profile links & attributes strictly inside header/nav/user-info containers
    try {
      const containers = document.querySelectorAll(SELF_SCOPE_CONTAINER_SELECTOR);
      for (let i = 0; i < containers.length; i++) {
        const c = containers[i];
        if (!c || !c.isConnected) continue;
        if (c.getAttribute) {
          const selfSec = c.getAttribute('data-sec-uid');
          if (selfSec && SEC_UID_VAL_RE.test(selfSec.trim())) return `sec:${selfSec.trim()}`;
          const selfUid = c.getAttribute('data-user-id') || c.getAttribute('data-uid');
          if (selfUid && NUMERIC_UID_RE.test(selfUid.trim()) && selfUid.trim() !== '0') {
            return `uid:${selfUid.trim()}`;
          }
        }
        const links = c.querySelectorAll('a[href*="/user/MS4w"]');
        for (let j = 0; j < links.length; j++) {
          const href = links[j].getAttribute('href') || '';
          const m = href.match(SEC_UID_PATH_RE);
          if (m && m[1]) return `sec:${m[1]}`;
        }
      }
    } catch (_) {}

    // 2. Safe React Fiber inspection on self-UI roots (bounded upward walk, non-sensitive IDs only)
    try {
      const fiberRoots = [];
      const selectors = [
        '[data-e2e="user-info"]',
        '[data-e2e="douyin-header-avatar"]',
        'header',
        '[data-e2e="douyin-navigation"]',
        '[data-e2e="im-entry"]',
        '[data-e2e="im-dialog"]',
      ];
      for (let i = 0; i < selectors.length; i++) {
        const el = document.querySelector(selectors[i]);
        if (el && el.isConnected) fiberRoots.push(el);
      }
      for (let r = 0; r < fiberRoots.length; r++) {
        let f = getReactFiber(fiberRoots[r]);
        for (let step = 0; step < 24 && f; step++, f = f.return) {
          const props = f.memoizedProps;
          if (!props || typeof props !== 'object') continue;
          const userContainers = [
            props.userInfo,
            props.currentUser,
            props.selfInfo,
            props.loginUser,
            props.accountInfo,
            props.myInfo,
            props.selfUser,
          ];
          for (let k = 0; k < userContainers.length; k++) {
            const found = extractSafeUserIdFromObj(userContainers[k], 0);
            if (found) return found;
          }
        }
      }
    } catch (_) {}

    // 3. IM message list self-sender fallback (e.g. chat.douyin.com without top header avatar link)
    try {
      const imList = getImListFast();
      if (imList && typeof API.getInternals === 'function') {
        const internals = API.getInternals(imList);
        const sy = internals?.syProps;
        if (sy && typeof sy === 'object') {
          const direct = sy.selfId ?? sy.selfUid ?? sy.currentUserId ?? sy.userId;
          if (direct !== null && direct !== undefined) {
            const s = String(direct).trim();
            if (NUMERIC_UID_RE.test(s) && s !== '0') return `uid:${s}`;
          }
          if (Array.isArray(sy.rows)) {
            const lim = Math.min(sy.rows.length, 24);
            for (let i = 0; i < lim; i++) {
              const row = sy.rows[i];
              if (row && row.isFromMe === true && row.sender !== undefined && row.sender !== null) {
                const s = String(row.sender).trim();
                if (NUMERIC_UID_RE.test(s) && s !== '0') return `uid:${s}`;
              }
            }
          }
        }
      }
    } catch (_) {}

    return null;
  }

  function getScopedPinnedFriendsKey(scope = cachedAccountScopeKey) {
    return `${PINNED_FRIENDS_STORAGE_KEY}:${scope || 'default'}`;
  }

  function getScopedRecentFriendsKey(scope = cachedAccountScopeKey) {
    return `${RECENT_FRIENDS_STORAGE_KEY}:${scope || 'default'}`;
  }

  function getAccountScopeKey(opts = {}) {
    const force = !!(opts && opts.force);
    const now = Date.now();
    if (!force && accountScopeResolved && now - accountScopeLastCheckTs < ACCOUNT_SCOPE_TTL_MS) {
      return cachedAccountScopeKey;
    }
    const rawId = detectRawAccountId();
    const nextKey = rawId ? hashAccountScopeId(rawId) : 'default';
    accountScopeResolved = true;
    accountScopeLastCheckTs = now;
    if (nextKey !== cachedAccountScopeKey) {
      const prevKey = cachedAccountScopeKey;
      cachedAccountScopeKey = nextKey;
      if (storageInitialized) {
        syncContactsForAccountScope(nextKey, prevKey);
      }
    }
    return cachedAccountScopeKey;
  }

  function invalidateAccountScope() {
    accountScopeLastCheckTs = 0;
  }

  function onAccountScopeChange(fn) {
    if (typeof fn !== 'function') return () => {};
    accountScopeListeners.add(fn);
    return () => accountScopeListeners.delete(fn);
  }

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

    // Feature 11: 双区快捷按钮栏布局
    showTopBar: true,
    showBottomPills: true,
    dockCollapsed: false,
  });

  const VALID_DIRECTIONS = new Set(['up', 'down']);
  const VALID_QUALITIES = new Set(['auto', '4k', '1080p', '720p', '540p']);
  const VALID_VISIBILITY_MODES = new Set(['native', 'autoPause', 'bgPlay']);
  const VALID_DOCK_ZONES = new Set(['top', 'bottom']);
  const VALID_DOCK_ACCENTS = new Set(['red', 'green', 'blue', 'amber']);
  const AWEME_ID_RE = /^\d{15,22}$/;
  const VIDEO_CLASS_ID_RE = /\bvideo_(\d{15,22})\b/;
  const CLARITY_ID_RE = /playclarity-setting-unique-(\d{15,22})-/;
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

      showTopBar: typeof src.showTopBar === 'boolean' ? src.showTopBar : DEFAULT_PREFS.showTopBar,
      showBottomPills: typeof src.showBottomPills === 'boolean' ? src.showBottomPills : DEFAULT_PREFS.showBottomPills,
      dockCollapsed: typeof src.dockCollapsed === 'boolean' ? src.dockCollapsed : DEFAULT_PREFS.dockCollapsed,
    };
  }

  function clonePrefs(p) {
    return {
      ...p,
      pinnedFriends: Array.isArray(p.pinnedFriends) ? p.pinnedFriends.map((f) => ({ ...f })) : [],
    };
  }

  function parseRecentFriendsArray(parsed) {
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
  }

  function saveGeneralPrefs(p) {
    try {
      // Never persist sensitive account contacts in the unscoped prefs key
      localStorage.setItem(PREFS_STORAGE_KEY, JSON.stringify({ ...p, pinnedFriends: [] }));
    } catch (_) {}
  }

  function savePinnedFriends(list, scope = cachedAccountScopeKey) {
    try {
      localStorage.setItem(getScopedPinnedFriendsKey(scope), JSON.stringify(sanitizePinnedList(list)));
    } catch (_) {}
  }

  function loadPinnedFriends(scope = cachedAccountScopeKey) {
    const scopedKey = getScopedPinnedFriendsKey(scope);
    try {
      const scopedRaw = localStorage.getItem(scopedKey);
      if (scopedRaw !== null) {
        return sanitizePinnedList(JSON.parse(scopedRaw));
      }
    } catch (_) {}

    // One-time safe migration from legacy v2.2 unscoped PREFS_STORAGE_KEY.pinnedFriends:
    // ONLY migrate into an authenticated account scope (never leak into anonymous 'default')
    // and scrub legacy unscoped pinnedFriends immediately after migration.
    if (scope && scope !== 'default') {
      try {
        const legacyRaw = localStorage.getItem(PREFS_STORAGE_KEY);
        if (legacyRaw) {
          const legacyParsed = JSON.parse(legacyRaw);
          if (legacyParsed && Array.isArray(legacyParsed.pinnedFriends) && legacyParsed.pinnedFriends.length > 0) {
            const migrated = sanitizePinnedList(legacyParsed.pinnedFriends);
            savePinnedFriends(migrated, scope);
            saveGeneralPrefs(sanitizePrefs({ ...legacyParsed, pinnedFriends: [] }));
            return migrated;
          }
        }
      } catch (_) {}
    }
    return [];
  }

  function loadPrefs() {
    let base = sanitizePrefs(DEFAULT_PREFS);
    try {
      const raw = localStorage.getItem(PREFS_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        base = sanitizePrefs({ ...parsed, pinnedFriends: [] });
      }
    } catch (_) {}
    base.pinnedFriends = loadPinnedFriends(cachedAccountScopeKey);
    return base;
  }

  function loadRecentFriends(scope = cachedAccountScopeKey) {
    const scopedKey = getScopedRecentFriendsKey(scope);
    try {
      const raw = localStorage.getItem(scopedKey);
      if (raw !== null) {
        return parseRecentFriendsArray(JSON.parse(raw));
      }
    } catch (_) {}

    // One-time safe migration from legacy v2.2 unscoped RECENT_FRIENDS_STORAGE_KEY:
    // ONLY migrate into an authenticated account scope and delete the legacy unscoped key.
    if (scope && scope !== 'default') {
      try {
        const legacyRaw = localStorage.getItem(RECENT_FRIENDS_STORAGE_KEY);
        if (legacyRaw) {
          const migrated = parseRecentFriendsArray(JSON.parse(legacyRaw));
          saveRecentFriends(migrated, scope);
          localStorage.removeItem(RECENT_FRIENDS_STORAGE_KEY);
          return migrated;
        }
      } catch (_) {}
    }
    return [];
  }

  function saveRecentFriends(list, scope = cachedAccountScopeKey) {
    try {
      localStorage.setItem(getScopedRecentFriendsKey(scope), JSON.stringify(list));
    } catch (_) {}
  }

  // Initialize initial account scope before loading scoped contact caches
  getAccountScopeKey({ force: true });
  let currentPrefs = loadPrefs();
  let recentFriends = loadRecentFriends(cachedAccountScopeKey);
  storageInitialized = true;
  const prefListeners = new Set();
  const friendListeners = new Set();

  function syncContactsForAccountScope(nextScope, prevScope) {
    const nextPinned = loadPinnedFriends(nextScope);
    const nextRecent = loadRecentFriends(nextScope);
    const prevRecent = recentFriends;
    recentFriends = nextRecent;

    if (!arePrefValuesEqual(currentPrefs.pinnedFriends, nextPinned)) {
      const prevPrefs = currentPrefs;
      currentPrefs = { ...currentPrefs, pinnedFriends: nextPinned };
      notifyPrefListeners(currentPrefs, ['pinnedFriends'], prevPrefs);
    }
    if (!arePrefValuesEqual(prevRecent, nextRecent)) {
      notifyFriendListeners();
    }
    for (const fn of accountScopeListeners) {
      try {
        fn(nextScope, prevScope);
      } catch (_) {}
    }
  }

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
  const SIDEBAR_CORE_LINKS_SELECTOR =
    'a[href*="/jingxuan"], a[href*="/follow"], a[href*="/friend"], a[href*="/user/self"]';
  const SIDEBAR_EXTRA_LINKS_SELECTOR =
    'a[href*="live.douyin.com"], a[href*="/vs"], a[href*="/series"], a[href*="/microgame"]';
  const DOWNLOAD_TEXT_RE = /^(下载\s*(APP|抖音精选|客户端)|客户端下载)$/i;
  let cleanScanTimer = 0;
  let lastScannedNavSig = '';
  let lastScannedHeaderSig = '';

  function isProtectedCleanNode(el) {
    if (!el || el.nodeType !== 1) return true;
    try {
      if (el.matches(PROTECTED_CLEAN_SELECTOR)) return true;
      if (el.closest(PROTECTED_CLEAN_SELECTOR)) return true;
      if (el.querySelector(PROTECTED_CLEAN_SELECTOR)) return true;
    } catch (_) {}
    return false;
  }

  function scanCleanUiTargets(opts = {}) {
    if (!document.body) return;
    const force = !!opts.force;
    const p = currentPrefs;

    // Restore or simplify searchbar placeholder only when cleanHotSearch is ON or restoring prior placeholder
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

    // 1. Top header: [data-e2e="something-button"] & downloader link wrappers (only when download or shop clean ON)
    if (p.cleanDownloadPrompt || p.cleanShopPromo) {
      try {
        const header = document.querySelector('header');
        if (header) {
          const descCount = header.querySelectorAll('a, button, [data-e2e]').length;
          const candidates = header.querySelectorAll('[data-e2e="something-button"]');
          let candTextLen = 0;
          for (let i = 0; i < candidates.length; i++) {
            candTextLen += (candidates[i].textContent || '').trim().length;
          }
          const headerSig = `${header.childElementCount}|${descCount}|${candidates.length}|${candTextLen}|${p.cleanDownloadPrompt ? 1 : 0}|${p.cleanShopPromo ? 1 : 0}`;
          if (force || headerSig !== lastScannedHeaderSig) {
            lastScannedHeaderSig = headerSig;
            for (let i = 0; i < candidates.length; i++) {
              const item = candidates[i];
              const txt = (item.textContent || '').replace(/\s+/g, '').trim();
              if (!txt || PROTECTED_HEADER_TEXTS.has(txt)) continue;
              const isDl = p.cleanDownloadPrompt && (txt === '客户端' || txt === '下载客户端');
              const isShop = p.cleanShopPromo && (txt === '充钻石' || txt === '壁纸');
              if (!isDl && !isShop) continue;
              if (isProtectedCleanNode(item)) continue;
              const targetNode =
                item.parentElement &&
                item.parentElement.tagName !== 'HEADER' &&
                item.parentElement.childElementCount === 1 &&
                !isProtectedCleanNode(item.parentElement) &&
                (item.parentElement.textContent || '').replace(/\s+/g, '').trim() === txt
                  ? item.parentElement
                  : item;
              targetNode.setAttribute('data-dy-cc-hide', isDl ? 'download' : 'shop');
            }
            // Replaces CSS header div:has(> * a[href*="douyin-downloader"]):not(:has([data-e2e="im-entry"]))
            if (p.cleanDownloadPrompt) {
              const dlLinks = header.querySelectorAll('a[href*="douyin-downloader"]');
              for (let i = 0; i < dlLinks.length; i++) {
                const a = dlLinks[i];
                if (isProtectedCleanNode(a)) continue;
                let wrap = a.parentElement;
                for (let step = 0; step < 2 && wrap && wrap !== header; step++, wrap = wrap.parentElement) {
                  if (wrap.tagName === 'DIV' && wrap.childElementCount <= 2 && !isProtectedCleanNode(wrap)) {
                    const wTxt = (wrap.textContent || '').replace(/\s+/g, '').trim();
                    if (!PROTECTED_HEADER_TEXTS.has(wTxt)) {
                      wrap.setAttribute('data-dy-cc-hide', 'download');
                    }
                  }
                }
              }
            }
          }
        }
      } catch (_) {}
    }

    // 2. Left navigation download cards & sidebar extra <li> entries (strictly pref-gated, signature-cached)
    if (p.cleanDownloadPrompt || p.cleanSidebarExtra) {
      try {
        const nav = document.querySelector('[data-e2e="douyin-navigation"]');
        if (nav) {
          const navLinks = nav.getElementsByTagName('a');
          const navSig = `${nav.childElementCount}|${navLinks.length}|${p.cleanDownloadPrompt ? 1 : 0}|${p.cleanSidebarExtra ? 1 : 0}`;
          if (force || navSig !== lastScannedNavSig) {
            lastScannedNavSig = navSig;
            if (p.cleanDownloadPrompt) {
              const navDlLinks = nav.querySelectorAll('a[href*="/downloadpage/"], a[href*="douyin-downloader"]');
              for (let i = 0; i < navDlLinks.length; i++) {
                const card = navDlLinks[i].closest('li, [class]') || navDlLinks[i];
                if (!isProtectedCleanNode(card) && !card.querySelector(SIDEBAR_CORE_LINKS_SELECTOR)) {
                  card.setAttribute('data-dy-cc-hide', 'download');
                }
              }
              const navDivs = nav.querySelectorAll('div, button, a');
              for (let i = 0; i < navDivs.length; i++) {
                const el = navDivs[i];
                if (el.childElementCount > 6 || el.getAttribute('data-dy-cc-hide')) continue;
                const txt = (el.textContent || '').replace(/\s+/g, ' ').trim();
                if (txt.length === 0 || txt.length > 24 || !DOWNLOAD_TEXT_RE.test(txt)) continue;
                if (!isProtectedCleanNode(el) && !el.querySelector(SIDEBAR_CORE_LINKS_SELECTOR)) {
                  el.setAttribute('data-dy-cc-hide', 'download');
                }
              }
            }
            // Replaces CSS [data-e2e="douyin-navigation"] li:has(> a[href*=...])
            if (p.cleanSidebarExtra) {
              const extraLinks = nav.querySelectorAll(SIDEBAR_EXTRA_LINKS_SELECTOR);
              for (let i = 0; i < extraLinks.length; i++) {
                const li = extraLinks[i].parentElement;
                if (
                  li &&
                  li.tagName === 'LI' &&
                  li.getAttribute('data-dy-cc-hide') !== 'sidebar' &&
                  !isProtectedCleanNode(li) &&
                  !li.querySelector(SIDEBAR_CORE_LINKS_SELECTOR)
                ) {
                  li.setAttribute('data-dy-cc-hide', 'sidebar');
                }
              }
            }
          }
        }
      } catch (_) {}
    }

    // 3. Shopping / ad chips inside .under-title-tag (ONLY when cleanShopPromo is ON; never hide "合集")
    if (p.cleanShopPromo) {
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
  }

  function scheduleCleanUiScan(force = false) {
    if (force) {
      lastScannedNavSig = '';
      lastScannedHeaderSig = '';
    }
    if (document.hidden || cleanScanTimer) return;
    cleanScanTimer = setTimeout(() => {
      cleanScanTimer = 0;
      if (!document.hidden) scanCleanUiTargets({ force });
    }, 350);
  }

  function applyCleanUiClasses(p = currentPrefs) {
    const root = document.documentElement;
    if (!root) return;
    root.classList.toggle('dy-cc-clean-download', !!p.cleanDownloadPrompt);
    root.classList.toggle('dy-cc-clean-hotsearch', !!p.cleanHotSearch);
    root.classList.toggle('dy-cc-clean-shop', !!p.cleanShopPromo);
    root.classList.toggle('dy-cc-clean-sidebar', !!p.cleanSidebarExtra);
    lastScannedNavSig = '';
    lastScannedHeaderSig = '';
    if (document.body) {
      scanCleanUiTargets({ force: true });
    } else {
      scheduleCleanUiScan(true);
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

  function getPrefsReadonly() {
    return currentPrefs;
  }

  function getPref(key) {
    if (!(key in currentPrefs)) return undefined;
    const val = currentPrefs[key];
    return Array.isArray(val) ? val.map((x) => (x && typeof x === 'object' ? { ...x } : x)) : val;
  }

  function saveCleanUiSnapshot(p) {
    if (!p || !CLEAN_UI_KEYS.some((k) => !!p[k])) return;
    try {
      const snap = {};
      for (let i = 0; i < CLEAN_UI_KEYS.length; i++) {
        const k = CLEAN_UI_KEYS[i];
        snap[k] = !!p[k];
      }
      localStorage.setItem(CLEAN_UI_SNAPSHOT_KEY, JSON.stringify(snap));
    } catch (_) {}
  }

  function loadCleanUiSnapshot() {
    try {
      const raw = localStorage.getItem(CLEAN_UI_SNAPSHOT_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object') return null;
      const snap = {};
      let anyOn = false;
      for (let i = 0; i < CLEAN_UI_KEYS.length; i++) {
        const k = CLEAN_UI_KEYS[i];
        snap[k] = !!parsed[k];
        if (snap[k]) anyOn = true;
      }
      return anyOn ? snap : null;
    } catch (_) {
      return null;
    }
  }

  function isAnyCleanUiEnabled(p = currentPrefs) {
    return CLEAN_UI_KEYS.some((k) => !!p[k]);
  }

  function countCleanUiEnabled(p = currentPrefs) {
    let n = 0;
    for (let i = 0; i < CLEAN_UI_KEYS.length; i++) {
      if (p[CLEAN_UI_KEYS[i]]) n++;
    }
    return n;
  }

  function toggleQuickCleanUi() {
    if (isAnyCleanUiEnabled(currentPrefs)) {
      saveCleanUiSnapshot(currentPrefs);
      updatePrefs({
        cleanDownloadPrompt: false,
        cleanHotSearch: false,
        cleanShopPromo: false,
        cleanSidebarExtra: false,
      });
      showCornerHud('界面轻净化：关', 1200);
      return false;
    }
    const saved = loadCleanUiSnapshot();
    const next = saved || {
      cleanDownloadPrompt: true,
      cleanHotSearch: true,
      cleanShopPromo: true,
      cleanSidebarExtra: false,
    };
    updatePrefs(next);
    const count = countCleanUiEnabled(next);
    showCornerHud(`界面轻净化：开（${count} 项）`, 1300);
    return true;
  }

  function updatePrefs(patch) {
    if (!patch || typeof patch !== 'object') return getPrefs();
    if ('pinnedFriends' in patch) getAccountScopeKey();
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
    const pinnedChanged = changedKeys.includes('pinnedFriends');
    const generalChanged = changedKeys.some((k) => k !== 'pinnedFriends');
    if (generalChanged) saveGeneralPrefs(currentPrefs);
    if (pinnedChanged) savePinnedFriends(currentPrefs.pinnedFriends, cachedAccountScopeKey);
    if (changedKeys.some((k) => CLEAN_UI_KEYS.includes(k)) && isAnyCleanUiEnabled(currentPrefs)) {
      saveCleanUiSnapshot(currentPrefs);
    }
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
    try {
      localStorage.removeItem(CLEAN_UI_SNAPSHOT_KEY);
    } catch (_) {}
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
    getAccountScopeKey();
    return recentFriends.map((f) => ({ ...f }));
  }

  function recordRecentFriend(entry) {
    const scope = getAccountScopeKey();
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
    saveRecentFriends(recentFriends, scope);

    // Keep pinned friend avatar/name fresh without colliding two distinct friends who share a name
    const mergedIsSynthetic = merged.convId.startsWith('name:');
    const pinnedIdx = currentPrefs.pinnedFriends.findIndex(
      (f) =>
        f.convId === merged.convId ||
        (f.name === merged.name && (f.convId.startsWith('name:') || mergedIsSynthetic))
    );
    if (pinnedIdx >= 0) {
      const pinned = currentPrefs.pinnedFriends[pinnedIdx];
      const nextConvId = pinned.convId.startsWith('name:') && !mergedIsSynthetic ? merged.convId : pinned.convId;
      if (pinned.convId !== nextConvId || pinned.name !== merged.name || (merged.avatar && pinned.avatar !== merged.avatar)) {
        const nextPinned = currentPrefs.pinnedFriends.map((f, i) =>
          i === pinnedIdx ? { convId: nextConvId, name: merged.name, avatar: merged.avatar || f.avatar } : { ...f }
        );
        updatePrefs({ pinnedFriends: nextPinned });
      }
    }

    notifyFriendListeners();
    return true;
  }

  function getPinnedFriends() {
    getAccountScopeKey();
    return currentPrefs.pinnedFriends.map((f) => ({ ...f }));
  }

  function isFriendPinned(convIdOrName) {
    if (!convIdOrName) return false;
    getAccountScopeKey();
    const key = String(convIdOrName).trim();
    return currentPrefs.pinnedFriends.some((f) => f.convId === key || f.name === key);
  }

  function togglePinFriend(entry) {
    getAccountScopeKey();
    const clean = sanitizeFriendEntry(entry);
    if (!clean) return false;
    const list = currentPrefs.pinnedFriends.map((f) => ({ ...f }));
    const cleanIsSynthetic = clean.convId.startsWith('name:');
    const idx = list.findIndex(
      (f) =>
        f.convId === clean.convId ||
        (f.name === clean.name && (f.convId.startsWith('name:') || cleanIsSynthetic))
    );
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
    getAccountScopeKey();
    const key = String(convIdOrName).trim();
    const next = currentPrefs.pinnedFriends.filter((f) => f.convId !== key && f.name !== key);
    if (next.length === currentPrefs.pinnedFriends.length) return false;
    updatePrefs({ pinnedFriends: next });
    return true;
  }

  // Cross-tab sync (general prefs + account-scoped contact caches)
  window.addEventListener('storage', (e) => {
    const scope = getAccountScopeKey();
    if (e.key === PREFS_STORAGE_KEY && e.newValue) {
      try {
        const prev = currentPrefs;
        const parsed = JSON.parse(e.newValue);
        const next = sanitizePrefs({ ...parsed, pinnedFriends: prev.pinnedFriends });
        const changedKeys = Object.keys(DEFAULT_PREFS).filter((k) => !arePrefValuesEqual(prev[k], next[k]));
        if (changedKeys.length) {
          currentPrefs = next;
          applyCleanUiClasses(currentPrefs);
          notifyPrefListeners(currentPrefs, changedKeys, prev);
        }
      } catch (_) {}
    } else if (e.key === getScopedPinnedFriendsKey(scope)) {
      const nextPinned = loadPinnedFriends(scope);
      if (!arePrefValuesEqual(currentPrefs.pinnedFriends, nextPinned)) {
        const prev = currentPrefs;
        currentPrefs = { ...currentPrefs, pinnedFriends: nextPinned };
        notifyPrefListeners(currentPrefs, ['pinnedFriends'], prev);
      }
    } else if (e.key === getScopedRecentFriendsKey(scope)) {
      recentFriends = loadRecentFriends(scope);
      notifyFriendListeners();
    }
  });

  // Apply Clean UI classes immediately on load
  applyCleanUiClasses(currentPrefs);

  // =========================================================
  // Shared Fiber, Video Discovery, Modal Detection & AwemeId Helpers
  // =========================================================

  const customAwemeExtractors = [];

  function getReactFiber(el) {
    if (!el) return null;
    if (typeof API.getReactFiber === 'function') {
      try {
        const res = API.getReactFiber(el);
        if (res) return res;
      } catch (_) {}
    }
    try {
      if (cachedFiberKey && cachedFiberKey in el) return el[cachedFiberKey];
      const key = Object.keys(el).find((k) => k.startsWith('__reactFiber$'));
      if (key) {
        cachedFiberKey = key;
        return el[key];
      }
    } catch (_) {}
    return null;
  }

  function findFiberItem(node, opts = {}) {
    if (!node) return null;
    const maxSteps = Number.isFinite(opts.steps) ? opts.steps : 24;
    const candidates = [];
    let domCur = node;
    for (let d = 0; d < 10 && domCur && domCur !== document.body; d++, domCur = domCur.parentElement) {
      const f = getReactFiber(domCur);
      if (f) {
        candidates.push(f);
        break;
      }
    }
    if (typeof node.closest === 'function') {
      const slideHost = node.closest('[data-e2e="feed-active-video"], [data-e2e="feed-item"]');
      if (slideHost) {
        const sf = getReactFiber(slideHost);
        if (sf && !candidates.includes(sf)) candidates.push(sf);
      }
    }

    for (let c = 0; c < candidates.length; c++) {
      let f = candidates[c];
      for (let step = 0; step < maxSteps && f; step++, f = f.return) {
        const p = f.memoizedProps;
        if (!p || typeof p !== 'object') continue;
        const cand = p.item || p.slideData || p.awemeInfo || p.awemeDetail || p.data;
        if (
          cand &&
          typeof cand === 'object' &&
          ('awemeId' in cand ||
            'aweme_id' in cand ||
            'awemeType' in cand ||
            'aweme_type' in cand ||
            'cellRoom' in cand ||
            'isAds' in cand ||
            'rawAdData' in cand ||
            'video' in cand)
        ) {
          return cand;
        }
      }
    }
    return null;
  }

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

  function isElementVisible(el, minSize = 10) {
    if (!el || !el.isConnected) return false;
    try {
      const r = el.getBoundingClientRect();
      if (r.width < minSize || r.height < minSize) return false;
      const cs = getComputedStyle(el);
      if (cs.display === 'none' || cs.visibility === 'hidden' || parseFloat(cs.opacity) < 0.02) {
        return false;
      }
      return true;
    } catch (_) {
      return false;
    }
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

    // Fallback scan for shadow roots (e.g., xgplayer or portal wrappers) only if needed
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
  const videoInModalCache = new WeakMap(); // videoEl -> { parent: Element|null, val: boolean }

  function isHiddenVideoTrap(videoEl) {
    if (!videoEl || !videoEl.isConnected) return true;
    try {
      if (videoEl.closest(HIDDEN_VIDEO_TRAP_SELECTOR)) return true;
      if (videoEl.closest('.dy-im-float-win, .dy-cc-settings-drawer')) return true;
    } catch (_) {}
    return false;
  }

  function isInsideModal(el) {
    if (!el || typeof el.closest !== 'function') return false;
    return !!el.closest(MODAL_CONTAINER_SELECTOR);
  }

  function getModalRootWithRect() {
    try {
      const modals = document.querySelectorAll(MODAL_CONTAINER_SELECTOR);
      for (let i = 0; i < modals.length; i++) {
        const m = modals[i];
        if (!m || !m.isConnected) continue;
        const r = m.getBoundingClientRect();
        if (r.width < 80 || r.height < 80) continue;
        const cs = getComputedStyle(m);
        if (cs.display === 'none' || cs.visibility === 'hidden' || parseFloat(cs.opacity) < 0.02) {
          continue;
        }
        return { el: m, rect: r };
      }
    } catch (_) {}
    return null;
  }

  function getModalRoot() {
    return getModalRootWithRect()?.el || null;
  }

  function isModalVideoOpen() {
    return !!getModalRoot();
  }

  function isVideoInModal(videoEl) {
    if (!videoEl || !videoEl.isConnected) return false;
    try {
      if (videoEl.closest(MODAL_CONTAINER_SELECTOR)) return true;
      if (videoEl.closest('[role="dialog"], [aria-modal="true"]')) return true;
      const parent = videoEl.parentElement;
      const cached = videoInModalCache.get(videoEl);
      if (cached && cached.parent === parent) return cached.val;
      let val = false;
      let cur = parent;
      for (let i = 0; i < 14 && cur && cur !== document.body; i++, cur = cur.parentElement) {
        const cs = getComputedStyle(cur);
        if (cs.position === 'fixed') {
          const z = parseInt(cs.zIndex, 10);
          if (!Number.isNaN(z) && z >= 50) {
            const r = cur.getBoundingClientRect();
            if (r.width >= window.innerWidth * 0.45 && r.height >= window.innerHeight * 0.45) {
              val = true;
              break;
            }
          }
        }
      }
      videoInModalCache.set(videoEl, { parent, val });
      return val;
    } catch (_) {}
    return false;
  }

  function probeCommentDrawer(scopeRoot, excludeModal = false) {
    const root = scopeRoot || document;
    const vw = window.innerWidth || 1280;
    const vh = window.innerHeight || 800;
    let commentList = null;
    let fallbackList = null;
    let open = false;

    try {
      const targets = root.querySelectorAll(
        '[data-e2e="comment-list"], #merge-all-comment-container, #videoSideCard'
      );
      for (let i = 0; i < targets.length; i++) {
        const el = targets[i];
        if (!el.isConnected) continue;
        if (scopeRoot && scopeRoot !== document && !scopeRoot.contains(el)) continue;
        if (excludeModal && isInsideModal(el)) continue;
        const r = el.getBoundingClientRect();
        // CRITICAL: collapsed comment-list stays mounted at rect.width === 23
        if (r.width <= 120 || r.height <= 120) continue;
        try {
          const cs = getComputedStyle(el);
          if (cs.display === 'none' || cs.visibility === 'hidden' || parseFloat(cs.opacity) <= 0.05) {
            continue;
          }
        } catch (_) {}
        open = true;
        if (el.getAttribute('data-e2e') === 'comment-list') {
          if (!fallbackList) fallbackList = el;
          if (!commentList && r.bottom > 0 && r.top < vh && r.right > 0 && r.left < vw) {
            commentList = el;
          }
        }
      }
    } catch (_) {}

    return { open, commentList: commentList || fallbackList };
  }

  function isCommentDrawerOpen(opts = {}) {
    if (opts && opts.nodeType === 1) {
      return probeCommentDrawer(opts, false).open;
    }
    const scope = opts && opts.scope && opts.scope.nodeType === 1 ? opts.scope : document;
    const excludeModal = !!(opts && opts.excludeModal);
    return probeCommentDrawer(scope, excludeModal).open;
  }

  function getVisibleVideoRect(v, minHeight = 100) {
    if (!v || isHiddenVideoTrap(v)) return null;
    const r = v.getBoundingClientRect();
    if (r.width < 100 || r.height < minHeight) return null;
    if (r.bottom < 0 || r.top > (window.innerHeight || 720)) return null;
    if (r.top < -200) return null;
    try {
      const cs = getComputedStyle(v);
      if (cs.display === 'none' || cs.visibility === 'hidden' || parseFloat(cs.opacity) < 0.05) {
        return null;
      }
    } catch (_) {}
    return r;
  }

  function makeVideoContext(v, isModal, score = 1000, preRect = null) {
    const r = preRect || v.getBoundingClientRect();
    const slideRoot =
      v.closest('[data-e2e="feed-active-video"]') ||
      v.closest('[data-e2e="feed-item"]') ||
      v.closest(MODAL_CONTAINER_SELECTOR) ||
      v.closest('.xgplayer, .douyin-player') ||
      v.parentElement;
    const outerRoot =
      v.closest('[data-e2e="feed-item"], [data-e2e="modal-video-container"], .modalPlayer, .basePlayerContainer') ||
      slideRoot;
    const playerRoot =
      v.closest('.xgplayer, .douyin-player, [data-e2e="feed-active-video"]') ||
      slideRoot;
    return {
      video: v,
      rect: r,
      isModal,
      isPlaying: !v.paused && !v.ended && v.readyState >= 2,
      container:
        v.closest('[data-e2e="feed-active-video"], .xgplayer, .douyin-player, [class*="player"]') ||
        v.parentElement,
      slideRoot,
      outerRoot,
      playerRoot,
      score,
    };
  }

  function computeActiveVideoContext(opts = {}) {
    const hasCustomContainer = !!(opts && opts.container && opts.container.querySelectorAll);
    const container = hasCustomContainer ? opts.container : document;
    const preferModal = opts.preferModal !== false;

    // Priority 1: IM / Detail Video Modal FIRST (background feed video stays mounted behind modal!)
    if (!hasCustomContainer && preferModal) {
      const modalRoot = getModalRoot();
      if (modalRoot) {
        const modalActive = modalRoot.querySelector('[data-e2e="feed-active-video"] video');
        const activeRect = getVisibleVideoRect(modalActive, 100);
        if (activeRect) {
          return makeVideoContext(modalActive, true, 2000, activeRect);
        }
        const modalVideos = modalRoot.querySelectorAll('video');
        for (let i = 0; i < modalVideos.length; i++) {
          const mr = getVisibleVideoRect(modalVideos[i], 100);
          if (mr) {
            return makeVideoContext(modalVideos[i], true, 1800, mr);
          }
        }
        // Photo-album modal (type 77, .hideXgVideo): do not fall through to hidden background feed video
        return null;
      }
    }

    // Priority 2: Main feed active video slide (excluding modal if preferModal === false)
    const activeSlides = container.querySelectorAll('[data-e2e="feed-active-video"] video');
    for (let i = 0; i < activeSlides.length; i++) {
      const v = activeSlides[i];
      if (!preferModal && isInsideModal(v)) continue;
      const r = getVisibleVideoRect(v, 100);
      if (r) {
        return makeVideoContext(v, preferModal ? isVideoInModal(v) : false, 1500, r);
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
      if (!preferModal && isInsideModal(v)) continue;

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
      const isModal = preferModal ? isVideoInModal(v) : false;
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
        best = makeVideoContext(v, isModal, score, r);
      }
    }

    return best;
  }

  function getActiveVideoContext(opts = {}) {
    const hasCustomContainer = !!(opts && opts.container && opts.container.querySelectorAll);
    const preferModal = opts.preferModal !== false;
    if (!hasCustomContainer && preferModal && !opts.bypassBus && busReady) {
      return bus.getSnapshot({ maxAgeMs: 120 }).videoCtx;
    }
    return computeActiveVideoContext(opts);
  }

  function getActiveVideo(opts = {}) {
    const ctx = getActiveVideoContext(opts);
    return ctx ? ctx.video : null;
  }

  // Handles MSE douyin-player videos where video.duration === Infinity
  function getVideoDuration(videoEl, opts = {}) {
    const v = videoEl || getActiveVideo();
    if (!v) return 0;
    if (Number.isFinite(v.duration) && v.duration > 0) {
      return v.duration;
    }
    // Positive match on window.player only (never leak background feed duration into modal)
    try {
      const wp = window.player;
      if (wp && (wp.video === v || wp.media === v) && Number.isFinite(wp.duration) && wp.duration > 0) {
        return wp.duration;
      }
    } catch (_) {}
    const sd = opts && opts.slideData;
    if (sd && typeof sd === 'object') {
      const sdVideoMs = sd.video?.duration;
      if (Number.isFinite(sdVideoMs) && sdVideoMs > 0) return sdVideoMs / 1000;
      const sdRaw = sd.duration;
      if (Number.isFinite(sdRaw) && sdRaw > 0) return sdRaw > 1000 ? sdRaw / 1000 : sdRaw;
    }
    try {
      const slide = v.closest('[data-e2e="feed-active-video"], [data-e2e="feed-item"]') || v;
      const item = findFiberItem(slide, { steps: 24 });
      if (item) {
        const videoDurMs = item.video?.duration;
        if (Number.isFinite(videoDurMs) && videoDurMs > 0) {
          return videoDurMs / 1000;
        }
        const rawDur = item.duration;
        if (Number.isFinite(rawDur) && rawDur > 0) {
          return rawDur > 1000 ? rawDur / 1000 : rawDur;
        }
      }
    } catch (_) {}
    try {
      if (v.seekable && v.seekable.length > 0) {
        const end = v.seekable.end(v.seekable.length - 1);
        if (Number.isFinite(end) && end > 0) return end;
      }
    } catch (_) {}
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

  function extractAwemeIdFromUrl(href = window.location.href, opts = {}) {
    if (!href) return null;
    const queryOnly = !!(opts && opts.queryOnly);
    const queryMatch = href.match(/[?&](?:modal_id|aweme_id|item_id)=(\d{15,22})/);
    if (queryMatch && isValidAwemeId(queryMatch[1])) return queryMatch[1];
    if (queryOnly) return null;
    const pathMatch = href.match(/\/(?:video|note)\/(\d{15,22})/);
    if (pathMatch && isValidAwemeId(pathMatch[1])) return pathMatch[1];
    return null;
  }

  function extractAwemeIdFromFiber(startNode, maxSteps = 28) {
    if (!startNode) return null;
    try {
      let f = getReactFiber(startNode);
      for (let step = 0; step < maxSteps && f; step++, f = f.return) {
        const fromProps = extractAwemeIdFromObject(f.memoizedProps, 0);
        if (fromProps) return fromProps;
        if (f.key && isValidAwemeId(f.key)) return String(f.key).trim();
      }
    } catch (_) {}
    try {
      const fiberItem = findFiberItem(startNode, { steps: Math.min(maxSteps, 24) });
      if (fiberItem) {
        const fromItem = extractAwemeIdFromObject(fiberItem, 0);
        if (fromItem) return fromItem;
      }
    } catch (_) {}
    return null;
  }

  function extractAwemeIdFromClassName(el) {
    if (!el || typeof el.className !== 'string') return null;
    const m = el.className.match(VIDEO_CLASS_ID_RE);
    if (m && isValidAwemeId(m[1])) return m[1];
    const u = el.className.match(CLARITY_ID_RE);
    if (u && isValidAwemeId(u[1])) return u[1];
    return null;
  }

  function extractAwemeIdFromScope(scope, opts = {}) {
    const sd = opts && opts.slideData;
    if (sd && typeof sd === 'object') {
      const direct = sd.awemeId || sd.aweme_id || sd.itemId || sd.item_id;
      if (isValidAwemeId(direct)) return String(direct).trim();
    }
    if (!scope || !scope.isConnected) return null;
    try {
      if (scope.getAttribute) {
        const selfVid = scope.getAttribute('data-e2e-vid');
        if (isValidAwemeId(selfVid)) return selfVid.trim();
      }
      const fromSelfCls = extractAwemeIdFromClassName(scope);
      if (fromSelfCls) return fromSelfCls;

      const activeVidNode = scope.querySelector('[data-e2e="feed-active-video"][data-e2e-vid], [data-e2e-vid]');
      if (activeVidNode) {
        const v = activeVidNode.getAttribute('data-e2e-vid');
        if (isValidAwemeId(v)) return v.trim();
      }
      const infoNode = scope.querySelector('[data-e2e="video-info"][data-e2e-aweme-id], [data-aweme-id]');
      if (infoNode) {
        const v = infoNode.getAttribute('data-e2e-aweme-id') || infoNode.getAttribute('data-aweme-id');
        if (isValidAwemeId(v)) return v.trim();
      }
      const vidClassHost = scope.querySelector('#sliderVideo, .basePlayerContainer, [class*="video_"]');
      const fromVidCls = extractAwemeIdFromClassName(vidClassHost);
      if (fromVidCls) return fromVidCls;

      const clarityNode = scope.querySelector('[class*="playclarity-setting-unique-"]');
      const fromClarity = extractAwemeIdFromClassName(clarityNode);
      if (fromClarity) return fromClarity;
    } catch (_) {}
    return null;
  }

  function extractAwemeId(videoEl) {
    const target = videoEl || getActiveVideo();
    const modalRoot = getModalRoot();
    const inModal = target && target.isConnected ? isVideoInModal(target) : !!modalRoot;

    // 1. Custom registered extractors
    for (let i = customAwemeExtractors.length - 1; i >= 0; i--) {
      try {
        const res = customAwemeExtractors[i](target);
        if (isValidAwemeId(res)) return String(res).trim();
      } catch (_) {}
    }

    // 2. Active slide / modal DOM verified attributes & classes (modal DOM & Fiber ALWAYS precede URL!)
    if (target && target.isConnected) {
      const slide = target.closest('[data-e2e="feed-active-video"], [data-e2e="feed-item"]');

      if (slide && (!inModal || !modalRoot || modalRoot.contains(slide))) {
        const fromScope = extractAwemeIdFromScope(slide);
        if (fromScope) return fromScope;
      }

      if (inModal && modalRoot) {
        const activeInModal = modalRoot.querySelector('[data-e2e="feed-active-video"]');
        const fromModalScope =
          (activeInModal ? extractAwemeIdFromScope(activeInModal) : null) ||
          extractAwemeIdFromScope(modalRoot);
        if (fromModalScope) return fromModalScope;
      }

      const attrNames = ['data-e2e-vid', 'data-e2e-aweme-id', 'data-aweme-id', 'data-item-id', 'data-vid', 'data-group-id'];
      const stopBoundary = inModal && modalRoot ? modalRoot.parentElement : document.body;
      let cur = target;
      for (let d = 0; d < 14 && cur && cur !== stopBoundary && cur !== document.body; d++, cur = cur.parentElement) {
        if (cur.getAttribute) {
          for (let a = 0; a < attrNames.length; a++) {
            const val = cur.getAttribute(attrNames[a]);
            if (isValidAwemeId(val)) return val.trim();
          }
        }
        const fromCls = extractAwemeIdFromClassName(cur);
        if (fromCls) return fromCls;
      }

      // 3. React Fiber walk up from active slide / video / modal (BEFORE any URL fallback)
      const fromFiber = extractAwemeIdFromFiber(slide || target, 28);
      if (fromFiber) return fromFiber;
      if (inModal && modalRoot) {
        const activeInModal = modalRoot.querySelector('[data-e2e="feed-active-video"]');
        const fromModalFiber =
          (activeInModal && activeInModal !== slide ? extractAwemeIdFromFiber(activeInModal, 24) : null) ||
          extractAwemeIdFromFiber(modalRoot, 24);
        if (fromModalFiber) return fromModalFiber;
      }

      // 4. URL fallback: during modal state ONLY match query params (?modal_id=/aweme_id=/item_id=),
      //    NEVER background pathname /video/:id or /note/:id!
      return extractAwemeIdFromUrl(window.location.href, { queryOnly: inModal });
    }

    // 5. Fallback for photo-album modal (DOM -> Fiber -> query-only URL) & non-modal URL
    if (modalRoot) {
      const activeInModal = modalRoot.querySelector('[data-e2e="feed-active-video"]');
      const fromModal =
        (activeInModal ? extractAwemeIdFromScope(activeInModal) : null) ||
        extractAwemeIdFromScope(modalRoot) ||
        (activeInModal ? extractAwemeIdFromFiber(activeInModal, 24) : null) ||
        extractAwemeIdFromFiber(modalRoot, 24);
      if (fromModal) return fromModal;
      return extractAwemeIdFromUrl(window.location.href, { queryOnly: true });
    }
    return extractAwemeIdFromUrl(window.location.href);
  }

  // =========================================================
  // Shared Runtime Bus (`v2.bus`):
  //   - Single document.hidden-aware heartbeat (1000ms, 0 Hz when hidden)
  //   - Single document.body MutationObserver (bitmask-classified, hidden-paused)
  //   - Shared cached ActiveSnapshot (deduplicates DOM/layout/fiber scans across all v2 modules)
  //   - Demand-attached capture media event hub
  // =========================================================

  const MUT_SLIDE = 1;
  const MUT_CLEAN_UI = 2;
  const MUT_IM = 4;
  const MUT_COMMENT = 8;
  const MUT_ALL = MUT_SLIDE | MUT_CLEAN_UI | MUT_IM | MUT_COMMENT;

  const awemeIdMemo = new WeakMap(); // (video|slideRoot) -> { href, src, dataVid, slideRoot, awemeId, ts }
  const durationMemo = new WeakMap(); // video -> { sig, dur }

  const BUS_IDLE_PAUSE_TICKS = 3;
  let busReady = false;
  let busSeq = 0;
  let lastSnapshot = null;
  let busHeartbeatTimer = 0;
  let busLastTickTs = performance.now();
  let busConsecutiveIdleTicks = 0;
  let busPausedForIdle = false;
  let busObserver = null;
  let busMutTimer = 0;
  let busPendingMutFlags = 0;
  let busDirtyWhileHidden = false;
  let busRefreshTimer = 0;

  let lastEmittedVideo = null;
  let lastEmittedSig = '';
  let lastEmittedIsModal = false;
  let lastEmittedModalRoot = null;
  let lastEmittedImList = null;
  let lastEmittedCommentOpen = false;
  let lastEmittedCommentList = null;

  const activeVideoListeners = new Set();
  const modalListeners = new Set();
  const commentDrawerListeners = new Set();
  const imListListeners = new Set();
  const visibilityListeners = new Set();
  const domMutationListeners = new Set(); // { fn, mask }
  const tickListeners = new Set();
  const mediaListenerSets = new Map(); // eventType -> Set<fn>
  const mediaAttachedHandlers = new Map(); // eventType -> handler

  function getImListFast() {
    const fast = document.getElementsByClassName('messageMessageListlist');
    let fallback = null;
    for (let i = 0; i < fast.length; i++) {
      const el = fast[i];
      if (!el || !el.isConnected) continue;
      if (el.offsetWidth > 0 && el.offsetHeight > 0) return el;
      if (!fallback) fallback = el;
    }
    if (typeof API.getPrimaryList === 'function') {
      const l = API.getPrimaryList();
      if (l && l.isConnected) return l;
    }
    return fallback;
  }

  function findMainSlideList() {
    const active = document.querySelector('[data-e2e="slideList"][data-active="true"]');
    if (active && !isInsideModal(active) && isElementVisible(active, 120)) return active;
    const rec = document.querySelector('#slidelist.recommend-slidelist');
    if (rec && !isInsideModal(rec) && isElementVisible(rec, 120)) return rec;
    const candidates = document.querySelectorAll('[data-e2e="slideList"]');
    for (let i = 0; i < candidates.length; i++) {
      const el = candidates[i];
      if (!isInsideModal(el) && isElementVisible(el, 120)) return el;
    }
    return null;
  }

  function findVisibleFeedItemInSlideList(slideList) {
    if (!slideList || !slideList.isConnected) return null;
    const items = slideList.querySelectorAll('[data-e2e="feed-item"]');
    const vh = window.innerHeight || 720;
    let best = null;
    let bestDiff = Infinity;
    for (let i = 0; i < items.length; i++) {
      const el = items[i];
      if (!el.isConnected || isInsideModal(el)) continue;
      const r = el.getBoundingClientRect();
      if (r.height < 120 || r.bottom <= 60 || r.top >= vh - 60) continue;
      const diff = Math.abs(r.top - 56);
      if (diff < bestDiff) {
        bestDiff = diff;
        best = el;
      }
    }
    return best;
  }

  function resolveMemoizedAwemeId(video, slideRoot, isModal, modalRoot, force = false) {
    const keyNode = video || slideRoot || modalRoot;
    const href = window.location.href;
    const src = video ? (video.currentSrc || video.src || '') : '';
    const dataVid =
      (slideRoot && slideRoot.getAttribute ? slideRoot.getAttribute('data-e2e-vid') || '' : '') ||
      (modalRoot && modalRoot.getAttribute ? modalRoot.getAttribute('data-e2e-vid') || '' : '');
    const now = performance.now();

    if (!force && keyNode) {
      const cached = awemeIdMemo.get(keyNode);
      if (
        cached &&
        cached.href === href &&
        cached.src === src &&
        cached.dataVid === dataVid &&
        cached.slideRoot === slideRoot &&
        now - cached.ts < 3000
      ) {
        return cached.awemeId;
      }
    }

    let id = null;
    if (isModal) {
      // Modal DOM & modal React Fiber ALWAYS take priority; URL fallback is strictly query-param only
      // (NEVER match background pathname /video/:id or /note/:id!).
      const activeInModal = modalRoot?.querySelector?.('[data-e2e="feed-active-video"]');
      id =
        (activeInModal ? extractAwemeIdFromScope(activeInModal) : null) ||
        (slideRoot && slideRoot !== activeInModal ? extractAwemeIdFromScope(slideRoot) : null) ||
        extractAwemeIdFromScope(modalRoot) ||
        (video ? extractAwemeId(video) : null) ||
        (activeInModal ? extractAwemeIdFromFiber(activeInModal, 24) : null) ||
        (slideRoot && slideRoot !== activeInModal ? extractAwemeIdFromFiber(slideRoot, 24) : null) ||
        extractAwemeIdFromFiber(modalRoot, 24) ||
        extractAwemeIdFromUrl(href, { queryOnly: true });
    } else if (video) {
      id = extractAwemeId(video);
    } else if (slideRoot) {
      id = extractAwemeIdFromScope(slideRoot);
    }

    const cleanId = isValidAwemeId(id) ? String(id).trim() : null;
    if (keyNode) {
      if (cleanId) {
        awemeIdMemo.set(keyNode, { href, src, dataVid, slideRoot, awemeId: cleanId, ts: now });
      } else {
        awemeIdMemo.delete(keyNode);
      }
    }
    return cleanId;
  }

  function computeSnapshot(reason = 'manual', force = false) {
    const now = performance.now();
    const hidden = !!document.hidden;
    const modalHit = getModalRootWithRect();
    const modalRoot = modalHit ? modalHit.el : null;
    const isModal = !!modalRoot;
    const modalRect = modalHit ? modalHit.rect : null;

    let videoCtx = null;
    if (isModal) {
      const modalActive = modalRoot.querySelector('[data-e2e="feed-active-video"] video');
      const activeRect = getVisibleVideoRect(modalActive, 100);
      if (activeRect) {
        videoCtx = makeVideoContext(modalActive, true, 2000, activeRect);
      } else {
        const modalVideos = modalRoot.querySelectorAll('video');
        for (let i = 0; i < modalVideos.length; i++) {
          const r = getVisibleVideoRect(modalVideos[i], 100);
          if (r) {
            videoCtx = makeVideoContext(modalVideos[i], true, 1800, r);
            break;
          }
        }
      }
    } else {
      videoCtx = computeActiveVideoContext({ preferModal: false });
    }

    const video = videoCtx ? videoCtx.video : null;
    const videoRect = videoCtx ? videoCtx.rect : null;
    const isPlaying = videoCtx ? videoCtx.isPlaying : false;
    const isPhotoAlbum =
      isModal &&
      !video &&
      !!modalRoot.querySelector('.hideXgVideo, [class*="album"], [class*="gallery"], [class*="imageSlider"]');

    const slideList = !isModal ? findMainSlideList() : null;
    let slideRoot = null;
    let outerRoot = null;
    let playerRoot = null;
    let slideEl = null;

    if (videoCtx) {
      slideRoot = videoCtx.slideRoot;
      outerRoot = videoCtx.outerRoot;
      playerRoot = videoCtx.playerRoot;
      slideEl = video.closest('[data-e2e="feed-item"]') || slideRoot;
    } else if (isModal && modalRoot) {
      slideRoot = modalRoot.querySelector('[data-e2e="feed-active-video"], #slidelist') || modalRoot;
      outerRoot = modalRoot;
      playerRoot = slideRoot;
      slideEl = slideRoot;
    } else if (slideList) {
      slideEl = findVisibleFeedItemInSlideList(slideList);
      slideRoot = slideEl;
      outerRoot = slideEl;
      playerRoot = slideEl;
    }

    const awemeId = resolveMemoizedAwemeId(video, slideRoot, isModal, modalRoot, force);
    const sig = `${isModal ? 'm:' : 'f:'}${awemeId || video?.currentSrc || video?.src || (isPhotoAlbum ? 'album' : (slideEl ? 'slide' : 'none'))}`;
    if (videoCtx) {
      videoCtx.awemeId = awemeId;
      videoCtx.sig = sig;
    }

    const imList = getImListFast();
    const seq = ++busSeq;

    let commentComputed = false;
    let cachedCommentList = null;
    let cachedCommentOpen = false;
    const ensureComment = () => {
      if (commentComputed) return;
      commentComputed = true;
      const res = probeCommentDrawer(isModal ? modalRoot : document, !isModal);
      cachedCommentList = res.commentList;
      cachedCommentOpen = res.open;
    };

    let clearComputed = false;
    let cachedClearScreen = false;
    const ensureClearScreen = () => {
      if (clearComputed) return;
      clearComputed = true;
      cachedClearScreen =
        isClearScreenActiveInScope(slideRoot) ||
        (!!outerRoot && outerRoot !== slideRoot && isClearScreenActiveInScope(outerRoot));
    };

    let durComputed = false;
    let cachedDuration = 0;
    const getTrueDuration = () => {
      if (durComputed && cachedDuration > 0) return cachedDuration;
      durComputed = true;
      if (!video) return 0;
      const cached = durationMemo.get(video);
      if (cached && cached.sig === sig && cached.dur > 0) {
        cachedDuration = cached.dur;
        return cachedDuration;
      }
      cachedDuration = getVideoDuration(video);
      if (cachedDuration > 0) {
        durationMemo.set(video, { sig, dur: cachedDuration });
      }
      return cachedDuration;
    };

    return {
      seq,
      ts: now,
      reason,
      hidden,
      isModal,
      modalRoot,
      modalRect,
      isPhotoAlbum,
      video,
      videoRect,
      videoCtx,
      isPlaying,
      slideList,
      slideEl,
      slideRoot,
      outerRoot,
      playerRoot,
      awemeId,
      sig,
      imList,
      get commentList() {
        ensureComment();
        return cachedCommentList;
      },
      get commentOpen() {
        ensureComment();
        return cachedCommentOpen;
      },
      get clearScreen() {
        ensureClearScreen();
        return cachedClearScreen;
      },
      getCommentList() {
        ensureComment();
        return cachedCommentList;
      },
      isCommentDrawerOpen() {
        ensureComment();
        return cachedCommentOpen;
      },
      getTrueDuration,
    };
  }

  function safeInvokeSet(set, ...args) {
    for (const fn of set) {
      try {
        fn(...args);
      } catch (_) {}
    }
  }

  function emitSnapshotTransitions(snap, prev) {
    if (snap.video !== lastEmittedVideo || snap.sig !== lastEmittedSig) {
      lastEmittedVideo = snap.video;
      lastEmittedSig = snap.sig;
      safeInvokeSet(activeVideoListeners, snap, prev);
    }
    if (snap.isModal !== lastEmittedIsModal || snap.modalRoot !== lastEmittedModalRoot) {
      lastEmittedIsModal = snap.isModal;
      lastEmittedModalRoot = snap.modalRoot;
      safeInvokeSet(modalListeners, snap, prev);
    }
    if (snap.imList !== lastEmittedImList) {
      lastEmittedImList = snap.imList;
      safeInvokeSet(imListListeners, snap, prev);
    }
    if (commentDrawerListeners.size > 0) {
      const cOpen = snap.commentOpen;
      const cList = snap.commentList;
      if (cOpen !== lastEmittedCommentOpen || cList !== lastEmittedCommentList) {
        lastEmittedCommentOpen = cOpen;
        lastEmittedCommentList = cList;
        safeInvokeSet(commentDrawerListeners, snap, prev);
      }
    }
  }

  function refreshSnapshot(reason = 'manual', force = false) {
    const prev = lastSnapshot;
    const snap = computeSnapshot(reason, force);
    lastSnapshot = snap;
    emitSnapshotTransitions(snap, prev);
    return snap;
  }

  function getSnapshot(opts = {}) {
    if (!opts.force && lastSnapshot) {
      const maxAge = typeof opts.maxAgeMs === 'number' ? opts.maxAgeMs : 120;
      if (performance.now() - lastSnapshot.ts <= maxAge) {
        return lastSnapshot;
      }
    }
    return refreshSnapshot(opts.reason || 'query', !!opts.force);
  }

  function isBusIdleSnapshot(snap) {
    if (!snap) return true;
    if (snap.video || snap.isModal || snap.imList) return false;
    const topVis = !!(dockTopEl && dockTopEl.isConnected && !dockTopEl.classList.contains('is-hidden'));
    const botVis = !!(dockBottomEl && dockBottomEl.isConnected && !dockBottomEl.classList.contains('is-hidden'));
    if (topVis || botVis) return false;
    return true;
  }

  function wakeBusFromIdle() {
    busConsecutiveIdleTicks = 0;
    if (document.hidden) return;
    if (busPausedForIdle) {
      busPausedForIdle = false;
      startBusHeartbeat();
    } else if (busReady && !busHeartbeatTimer) {
      startBusHeartbeat();
    }
  }

  function invalidateBus(reason = 'invalidate') {
    lastSnapshot = null;
    if (!document.hidden) {
      wakeBusFromIdle();
      scheduleBusRefresh(0, reason);
    }
  }

  function scheduleBusRefresh(delayMs = 80, reason = 'scheduled') {
    if (document.hidden) {
      busDirtyWhileHidden = true;
      return;
    }
    wakeBusFromIdle();
    if (busRefreshTimer && delayMs > 0) return;
    clearTimeout(busRefreshTimer);
    busRefreshTimer = setTimeout(() => {
      busRefreshTimer = 0;
      if (!document.hidden) refreshSnapshot(reason);
    }, Math.max(0, delayMs));
  }

  function classifyNodeForMutFlags(n) {
    let flags = 0;
    const e2e = n.getAttribute ? n.getAttribute('data-e2e') || '' : '';
    const id = n.id || '';
    const cls = typeof n.className === 'string' ? n.className : '';
    if (
      e2e === 'comment-list' ||
      id === 'videoSideCard' ||
      id === 'merge-all-comment-container'
    ) {
      flags |= MUT_COMMENT;
    }
    if (e2e === 'im-dialog' || cls.includes('messageMessageListlist')) {
      flags |= MUT_IM;
    }
    if (
      n.tagName === 'HEADER' ||
      e2e === 'douyin-navigation' ||
      e2e === 'something-button' ||
      cls.includes('under-title-tag')
    ) {
      flags |= MUT_CLEAN_UI;
    }
    if (
      n.childElementCount > 0 ||
      n.tagName === 'VIDEO' ||
      e2e === 'modal-video-container' ||
      e2e === 'feed-active-video' ||
      e2e === 'feed-item' ||
      e2e === 'slideList' ||
      cls.includes('modalPlayer')
    ) {
      flags |= MUT_SLIDE;
    }
    return flags;
  }

  function flushBusMutations() {
    busMutTimer = 0;
    const flags = busPendingMutFlags;
    busPendingMutFlags = 0;
    if (!flags || document.hidden) return;
    if ((flags & (MUT_CLEAN_UI | MUT_IM)) !== 0) {
      getAccountScopeKey({ force: true });
    }
    const snap = refreshSnapshot('mutation');
    for (const entry of domMutationListeners) {
      if ((flags & entry.mask) !== 0) {
        try {
          entry.fn(flags, snap);
        } catch (_) {}
      }
    }
  }

  function onBusMutations(mutations) {
    if (document.hidden) {
      busDirtyWhileHidden = true;
      busPendingMutFlags |= MUT_SLIDE | MUT_CLEAN_UI;
      return;
    }
    let flags = 0;
    for (let i = 0; i < mutations.length; i++) {
      const m = mutations[i];
      const t = m.target;
      const tIsEl = !!(t && t.nodeType === 1);
      if (tIsEl && isInsideCompanionUi(t)) continue;
      if (m.type === 'attributes') {
        flags |= MUT_SLIDE;
        if (tIsEl) {
          flags |= classifyNodeForMutFlags(t);
        }
        continue;
      }
      if (tIsEl) {
        if (t.tagName === 'HEADER' || t.closest('header, [data-e2e="douyin-navigation"], [data-e2e="video-info"]')) {
          flags |= MUT_CLEAN_UI;
        }
        if (t.closest('[data-e2e="comment-list"], #videoSideCard, #merge-all-comment-container')) {
          flags |= MUT_COMMENT;
        }
      }
      const added = m.addedNodes;
      for (let j = 0; j < added.length; j++) {
        const n = added[j];
        if (n.nodeType !== 1 || isInsideCompanionUi(n)) continue;
        flags |= classifyNodeForMutFlags(n);
      }
      const removed = m.removedNodes;
      for (let j = 0; j < removed.length; j++) {
        const n = removed[j];
        if (n.nodeType !== 1 || isInsideCompanionUi(n)) continue;
        flags |= classifyNodeForMutFlags(n);
      }
    }
    if (!flags) return;
    wakeBusFromIdle();
    busPendingMutFlags |= flags;
    if (!busMutTimer) {
      busMutTimer = setTimeout(flushBusMutations, 160);
    }
  }

  function runBusTick(reason = 'tick') {
    if (document.hidden) {
      stopBusHeartbeat();
      return;
    }
    const now = performance.now();
    const dtSec = Math.max(0, Math.min(2.0, (now - busLastTickTs) / 1000));
    busLastTickTs = now;
    const snap = refreshSnapshot(reason);
    safeInvokeSet(tickListeners, snap, { dtSec, reason });
    if (isBusIdleSnapshot(snap)) {
      busConsecutiveIdleTicks++;
      if (busConsecutiveIdleTicks > BUS_IDLE_PAUSE_TICKS) {
        busPausedForIdle = true;
        stopBusHeartbeat();
      }
    } else {
      busConsecutiveIdleTicks = 0;
      busPausedForIdle = false;
    }
  }

  function startBusHeartbeat() {
    if (busHeartbeatTimer || document.hidden) return;
    busLastTickTs = performance.now();
    busHeartbeatTimer = setInterval(() => runBusTick('tick'), 1000);
  }

  function stopBusHeartbeat() {
    if (busHeartbeatTimer) {
      clearInterval(busHeartbeatTimer);
      busHeartbeatTimer = 0;
    }
  }

  function ensureMediaListenerAttached(type) {
    if (mediaAttachedHandlers.has(type)) return;
    const handler = (e) => {
      const video = e.target;
      if (!(video instanceof HTMLVideoElement)) return;
      if (isHiddenVideoTrap(video)) return;
      if (type === 'timeupdate' && document.hidden) return;
      if (type === 'emptied' || type === 'loadstart' || type === 'loadedmetadata') {
        awemeIdMemo.delete(video);
        durationMemo.delete(video);
      }
      if (type === 'play' || type === 'loadedmetadata' || type === 'ended') {
        wakeBusFromIdle();
        scheduleBusRefresh(60, type);
      }
      const set = mediaListenerSets.get(type);
      if (!set || set.size === 0) return;
      const snap =
        type === 'timeupdate'
          ? (lastSnapshot || getSnapshot({ maxAgeMs: 250, reason: 'timeupdate' }))
          : getSnapshot({ maxAgeMs: 120, reason: type });
      safeInvokeSet(set, video, e, snap);
    };
    mediaAttachedHandlers.set(type, handler);
    document.addEventListener(type, handler, true);
  }

  function detachMediaListenerIfUnused(type) {
    if (type === 'play' || type === 'loadedmetadata') return;
    const set = mediaListenerSets.get(type);
    if (set && set.size > 0) return;
    const handler = mediaAttachedHandlers.get(type);
    if (handler) {
      document.removeEventListener(type, handler, true);
      mediaAttachedHandlers.delete(type);
    }
  }

  const bus = {
    MUT_SLIDE,
    MUT_CLEAN_UI,
    MUT_IM,
    MUT_COMMENT,
    MUT_ALL,
    getSnapshot,
    invalidate: invalidateBus,
    scheduleRefresh: scheduleBusRefresh,
    onActiveVideoChange(fn) {
      if (typeof fn !== 'function') return () => {};
      activeVideoListeners.add(fn);
      return () => activeVideoListeners.delete(fn);
    },
    onModalChange(fn) {
      if (typeof fn !== 'function') return () => {};
      modalListeners.add(fn);
      return () => modalListeners.delete(fn);
    },
    onCommentDrawerChange(fn) {
      if (typeof fn !== 'function') return () => {};
      commentDrawerListeners.add(fn);
      return () => commentDrawerListeners.delete(fn);
    },
    onImListChange(fn) {
      if (typeof fn !== 'function') return () => {};
      imListListeners.add(fn);
      return () => imListListeners.delete(fn);
    },
    onVisibilityChange(fn) {
      if (typeof fn !== 'function') return () => {};
      visibilityListeners.add(fn);
      return () => visibilityListeners.delete(fn);
    },
    onDomMutation(fn, mask = MUT_ALL) {
      if (typeof fn !== 'function') return () => {};
      const entry = { fn, mask: typeof mask === 'number' ? mask : MUT_ALL };
      domMutationListeners.add(entry);
      return () => domMutationListeners.delete(entry);
    },
    onTick(fn) {
      if (typeof fn !== 'function') return () => {};
      tickListeners.add(fn);
      return () => tickListeners.delete(fn);
    },
    onMedia(type, fn) {
      if (!type || typeof fn !== 'function') return () => {};
      let set = mediaListenerSets.get(type);
      if (!set) {
        set = new Set();
        mediaListenerSets.set(type, set);
      }
      set.add(fn);
      ensureMediaListenerAttached(type);
      return () => {
        set.delete(fn);
        detachMediaListenerIfUnused(type);
      };
    },
  };

  function startBus() {
    if (busReady) return;
    busReady = true;

    if (!busObserver && document.body) {
      busObserver = new MutationObserver(onBusMutations);
      busObserver.observe(document.body, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ['data-e2e', 'data-e2e-vid', 'data-active', 'data-e2e-state'],
      });
    }

    // Core play / loadedmetadata hooks keep active-video snapshot & awemeId memo fresh immediately
    // (timeupdate remains 100% demand-attached via bus.onMedia)
    ensureMediaListenerAttached('play');
    ensureMediaListenerAttached('loadedmetadata');

    window.addEventListener('popstate', () => {
      invalidateAccountScope();
      if (!document.hidden) {
        getAccountScopeKey({ force: true });
        wakeBusFromIdle();
        scheduleBusRefresh(60, 'popstate');
      }
    });

    document.addEventListener('visibilitychange', () => {
      if (document.hidden) {
        stopBusHeartbeat();
        busPausedForIdle = false;
        busConsecutiveIdleTicks = 0;
        clearTimeout(busMutTimer);
        busMutTimer = 0;
        clearTimeout(busRefreshTimer);
        busRefreshTimer = 0;
        clearTimeout(cleanScanTimer);
        cleanScanTimer = 0;
        safeInvokeSet(visibilityListeners, true, lastSnapshot);
      } else {
        busLastTickTs = performance.now();
        busPausedForIdle = false;
        busConsecutiveIdleTicks = 0;
        getAccountScopeKey({ force: true });
        const snap = refreshSnapshot('visibility');
        if (busDirtyWhileHidden) {
          busDirtyWhileHidden = false;
          const flags = busPendingMutFlags || MUT_ALL;
          busPendingMutFlags = 0;
          for (const entry of domMutationListeners) {
            if ((flags & entry.mask) !== 0) {
              try {
                entry.fn(flags, snap);
              } catch (_) {}
            }
          }
        }
        safeInvokeSet(visibilityListeners, false, snap);
        startBusHeartbeat();
      }
    });

    if (!document.hidden) {
      refreshSnapshot('init');
      startBusHeartbeat();
    }
  }

  function resolveDeepActiveElement(node) {
    let cur = node;
    let guard = 0;
    while (cur && cur.nodeType === 1 && cur.shadowRoot && cur.shadowRoot.activeElement && guard < 12) {
      const inner = cur.shadowRoot.activeElement;
      if (!inner || inner === cur) break;
      cur = inner;
      guard++;
    }
    return cur;
  }

  function isSingleTypingElement(rawEl) {
    const el = resolveDeepActiveElement(rawEl);
    if (!el || el.nodeType !== 1) return false;
    const tag = (el.tagName || '').toUpperCase();
    if (tag === 'BODY' || tag === 'HTML') return false;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
    if (el.isContentEditable) return true;
    if (typeof el.getAttribute === 'function') {
      const ce = el.getAttribute('contenteditable');
      if (ce !== null) {
        const ceLow = ce.toLowerCase();
        if (ceLow === 'false') return false;
        if (ceLow === '' || ceLow === 'true' || ceLow === 'plaintext-only') return true;
      }
      if (el.getAttribute('role') === 'textbox') return true;
    }
    if (
      typeof el.closest === 'function' &&
      el.closest(
        '.messageEditorinputArea, .dy-im-float-input, [contenteditable="true"], [contenteditable="plaintext-only"], [role="textbox"]'
      )
    ) {
      return true;
    }
    return false;
  }

  function getPipActiveElement() {
    try {
      const pipWin = window.documentPictureInPicture?.window;
      if (!pipWin || pipWin.closed) return null;
      const pipDoc = pipWin.document;
      if (!pipDoc || !pipDoc.activeElement) return null;
      const pipHasFocus = typeof pipDoc.hasFocus === 'function' ? pipDoc.hasFocus() : true;
      const mainHasFocus = typeof document.hasFocus === 'function' ? document.hasFocus() : false;
      // Avoid stale PiP activeElement disabling main-window hotkeys when main window explicitly has focus
      if (!pipHasFocus && mainHasFocus) return null;
      return pipDoc.activeElement;
    } catch (_) {
      return null;
    }
  }

  function isTypingElement(el) {
    if (el !== undefined && el !== null) {
      if (isSingleTypingElement(el)) return true;
      if (el !== document.activeElement && el !== document.body && el !== document.documentElement) {
        return false;
      }
    }
    if (isSingleTypingElement(document.activeElement)) return true;
    if (isSingleTypingElement(getPipActiveElement())) return true;
    return false;
  }

  function isInsideCompanionUi(target) {
    if (!target || typeof target.closest !== 'function') return false;
    return !!target.closest(
      '.dy-cc-settings-drawer, .dy-cc-settings-backdrop, .dy-cc-dock, .dy-cc-hud-toast-host, .dy-cc-corner-hud, .dy-cc-forward-pop, .dy-cc-queue-bar, .dy-im-float-win, .dy-im-float-ctx, .dy-im-anchor-toolbar, .dy-im-anchor-return-wrap'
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
    } else if (name === 'prev' || name === 'chevronLeft') {
      addPath('M10 3.5 5.5 8 10 12.5');
    } else if (name === 'next' || name === 'chevronRight') {
      addPath('M6 3.5 10.5 8 6 12.5');
    } else if (name === 'speed') {
      addPath('M2.5 5 7 8l-4.5 3V5ZM8.5 5 13 8l-4.5 3V5Z');
    } else if (name === 'live') {
      const dot = document.createElementNS(ns, 'circle');
      dot.setAttribute('cx', '8');
      dot.setAttribute('cy', '8');
      dot.setAttribute('r', '1.35');
      dot.setAttribute('fill', 'currentColor');
      svg.appendChild(dot);
      addPath('M5.5 5.5a3.55 3.55 0 0 0 0 5M10.5 5.5a3.55 3.55 0 0 1 0 5');
      addPath('M3.4 3.5a6.4 6.4 0 0 0 0 9M12.6 3.5a6.4 6.4 0 0 1 0 9');
    } else if (name === 'ad') {
      addPath('M2.6 6.6h2.4l5.2-2.7v8.2L5 9.4H2.6a.8.8 0 0 1-.8-.8V7.4a.8.8 0 0 1 .8-.8Z');
      addPath('M4.9 9.4l.9 3.1');
      addPath('M12.3 5.8a2.8 2.8 0 0 1 0 4.4');
    } else if (name === 'playNext') {
      addPath('M3.2 4.2 9.4 8l-6.2 3.8V4.2ZM12 4.2v7.6');
    } else if (name === 'pin') {
      addPath('M5.5 2.5h5l-.8 4.2 2.1 2.1H4.2l2.1-2.1-.8-4.2ZM8 8.8V14');
    } else if (name === 'check') {
      addPath('M3.2 8.4 6.5 11.6 12.8 4.8');
    } else if (name === 'skip') {
      addPath('M3 4.5 8.5 8 3 11.5v-7ZM10.5 4.5v7');
    } else if (name === 'clean') {
      addPath('M7.6 2.2 8.9 5.9l3.7 1.3-3.7 1.3-1.3 3.7-1.3-3.7-3.7-1.3 3.7-1.3 1.3-3.7Z');
      addPath('M12.6 2.5v2.2M11.5 3.6h2.2', { sw: '1.3' });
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
  let lastToastTopPx = -1;

  function syncToastHostOffset(targetHost = toastHost, knownTopBarBottom = null) {
    if (!targetHost) return;
    let desiredTop = 68;
    if (typeof knownTopBarBottom === 'number') {
      if (knownTopBarBottom > 0) desiredTop = Math.max(68, Math.round(knownTopBarBottom + 12));
    } else if (dockTopEl && dockTopEl.isConnected && !dockTopEl.classList.contains('is-hidden')) {
      if (lastTopDockLayout.top !== null && lastTopDockLayout.hidden === false) {
        desiredTop = Math.max(68, Math.round(lastTopDockLayout.top + (dockTopMeasuredH || 34) + 12));
      } else {
        try {
          const tr = dockTopEl.getBoundingClientRect();
          if (tr.height > 0 && tr.bottom > 0) {
            desiredTop = Math.max(68, Math.round(tr.bottom + 12));
          }
        } catch (_) {}
      }
    }
    const vh = window.innerHeight || 720;
    const clamped = Math.min(Math.max(68, vh - 120), desiredTop);
    if (targetHost === toastHost && clamped === lastToastTopPx) return;
    if (targetHost === toastHost) lastToastTopPx = clamped;
    targetHost.style.top = `${clamped}px`;
  }

  function reparentElementToMountRoot(el, root) {
    if (!el || !root) return false;
    if (el === root || (typeof el.contains === 'function' && el.contains(root))) return false;
    if (el.parentElement === root) return false;
    try {
      root.appendChild(el);
      return true;
    } catch (_) {
      return false;
    }
  }

  function syncUiMountRoots() {
    const root = getUiMountRoot();
    if (!root) return;
    reparentElementToMountRoot(dockTopEl, root);
    reparentElementToMountRoot(dockBottomEl, root);
    reparentElementToMountRoot(cornerHudEl, root);
    reparentElementToMountRoot(toastHost, root);
    reparentElementToMountRoot(drawerBackdrop, root);
    reparentElementToMountRoot(drawerEl, root);
  }

  function ensureToastHost() {
    const mountRoot = getUiMountRoot();
    if (toastHost && toastHost.isConnected) {
      reparentElementToMountRoot(toastHost, mountRoot);
      syncToastHostOffset(toastHost);
      return toastHost;
    }
    toastHost = document.createElement('div');
    toastHost.className = 'dy-cc-hud-toast-host';
    syncToastHostOffset(toastHost);
    mountRoot.appendChild(toastHost);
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
  let cornerHudCurrentId = '';
  let cornerHudPersistentState = null; // { id, text, opts }

  function ensureCornerHud() {
    const mountRoot = getUiMountRoot();
    if (cornerHudEl && cornerHudEl.isConnected) {
      reparentElementToMountRoot(cornerHudEl, mountRoot);
      return cornerHudEl;
    }
    cornerHudEl = document.createElement('div');
    cornerHudEl.className = 'dy-cc-corner-hud';
    const dot = document.createElement('span');
    dot.className = 'dy-cc-corner-hud-dot';
    const label = document.createElement('span');
    label.className = 'dy-cc-corner-hud-text';
    cornerHudEl.append(dot, label);
    mountRoot.appendChild(cornerHudEl);
    return cornerHudEl;
  }

  function renderCornerHudNow(text, opts = {}, persistent = false) {
    const el = ensureCornerHud();
    const textEl = el.querySelector('.dy-cc-corner-hud-text');
    if (textEl) textEl.textContent = String(text ?? '');

    const tone = opts.tone || 'default';
    el.dataset.tone = tone;
    el.classList.toggle('is-persistent', persistent);

    // Anchor cleanly over active video top-center when available, else viewport top-center
    const targetVideo = opts.anchorVideo instanceof HTMLVideoElement ? opts.anchorVideo : getActiveVideo();
    let topBarBottom = 0;
    if (lastTopDockLayout.hidden === false && lastTopDockLayout.top !== null) {
      topBarBottom = Math.round(lastTopDockLayout.top + (dockTopMeasuredH || 34) + 10);
    } else if (dockTopEl && dockTopEl.isConnected && !dockTopEl.classList.contains('is-hidden')) {
      try {
        const tr = dockTopEl.getBoundingClientRect();
        if (tr.height > 0 && tr.bottom > 0) topBarBottom = Math.round(tr.bottom + 10);
      } catch (_) {}
    }
    if (targetVideo && targetVideo.isConnected) {
      const r = targetVideo.getBoundingClientRect();
      if (r.width >= 160 && r.height >= 120) {
        const vw = window.innerWidth || 1280;
        const vh = window.innerHeight || 720;
        const rightPanelLeft = findRightSidePanelLeft(r, vw, vh);
        const effRight = rightPanelLeft < Infinity ? Math.min(r.right, rightPanelLeft - 8) : r.right;
        const effWidth = Math.max(160, effRight - r.left);
        const cx = Math.max(90, Math.min(vw - 90, r.left + effWidth * 0.5));
        const top = Math.max(Math.max(66, topBarBottom), Math.min(vh - 60, r.top + 56));
        el.style.left = `${Math.round(cx)}px`;
        el.style.top = `${Math.round(top)}px`;
      } else {
        el.style.left = '50%';
        el.style.top = `${Math.max(112, topBarBottom)}px`;
      }
    } else {
      el.style.left = '50%';
      el.style.top = `${Math.max(112, topBarBottom)}px`;
    }

    el.classList.add('is-visible');
  }

  function hideCornerHud(id) {
    if (id) {
      if (cornerHudPersistentState && cornerHudPersistentState.id === id) {
        cornerHudPersistentState = null;
      }
      if (cornerHudCurrentId !== id) {
        return;
      }
    } else {
      cornerHudPersistentState = null;
    }
    clearTimeout(cornerHudTimer);
    cornerHudTimer = 0;
    cornerHudCurrentId = '';
    if (cornerHudEl) {
      cornerHudEl.classList.remove('is-visible', 'is-persistent');
    }
  }

  function showCornerHud(text, durationMs = 1200, opts = {}) {
    const persistent = !!opts.persistent || durationMs === 0;
    const id = typeof opts.id === 'string' ? opts.id : '';
    if (persistent) {
      cornerHudPersistentState = { id, text, opts };
    }
    cornerHudCurrentId = id;
    renderCornerHudNow(text, opts, persistent);

    clearTimeout(cornerHudTimer);
    if (!persistent && durationMs > 0) {
      cornerHudTimer = setTimeout(() => {
        cornerHudTimer = 0;
        if (cornerHudPersistentState) {
          const p = cornerHudPersistentState;
          cornerHudCurrentId = p.id;
          renderCornerHudNow(p.text, p.opts, true);
        } else {
          hideCornerHud();
        }
      }, durationMs);
    }
  }

  // =========================================================
  // Shared Dual-Zone Video Companion Dock
  //   zone: 'top'    -> #dy-cc-dock-top (Friend queue / reply / quick-forward bar)
  //   zone: 'bottom' -> #dy-cc-dock-bottom (Player & feed quick glassmorphic pills)
  // =========================================================

  const dockItems = new Map();
  let dockTopEl = null;
  let dockBottomEl = null;
  let dockTopVisibleCount = 0;
  let dockBottomVisibleCount = 0;
  let dockTopMeasuredW = 0;
  let dockTopMeasuredH = 0;
  let dockBottomMeasuredH = 0;
  let dockResizeObserver = null;
  let dockRepoRaf = 0;
  let dockMonitorStarted = false;
  let dockExpandTimer = 0;
  let dockTopUserHidden = false;
  let dockBottomUserHidden = false;

  const lastTopDockLayout = {
    hidden: null,
    clearScreen: null,
    maxWidth: -1,
    left: null,
    top: null,
  };
  const lastBottomDockLayout = {
    hidden: null,
    collapsed: null,
    clearScreen: null,
    compactDock: null,
    bottom: -1,
    right: -1,
    maxWidth: -1,
  };

  function ensureDockResizeObserver() {
    if (dockResizeObserver || typeof ResizeObserver !== 'function') return;
    dockResizeObserver = new ResizeObserver((entries) => {
      let changed = false;
      for (let i = 0; i < entries.length; i++) {
        const entry = entries[i];
        const target = entry.target;
        const box = entry.borderBoxSize?.[0];
        const w = Math.round(box ? box.inlineSize : entry.contentRect.width);
        const h = Math.round(box ? box.blockSize : entry.contentRect.height);
        if (target === dockTopEl && w > 0) {
          if (Math.abs(w - dockTopMeasuredW) > 1 || Math.abs(h - dockTopMeasuredH) > 1) {
            dockTopMeasuredW = w;
            dockTopMeasuredH = h;
            changed = true;
          }
        } else if (target === dockBottomEl && h > 0) {
          if (Math.abs(h - dockBottomMeasuredH) > 2) {
            dockBottomMeasuredH = h;
            changed = true;
          }
        }
      }
      if (changed) scheduleDockReposition();
    });
  }

  function normalizeDockZone(zone, fallback = 'bottom') {
    if (typeof zone === 'string' && VALID_DOCK_ZONES.has(zone)) return zone;
    return fallback;
  }

  function getDockPlacement(idOrZone) {
    if (idOrZone === 'top' || idOrZone === 'bottom') return idOrZone;
    if (typeof idOrZone === 'string' && dockItems.has(idOrZone)) {
      return dockItems.get(idOrZone).zone || 'bottom';
    }
    return 'bottom';
  }

  function sanitizeAccent(val) {
    return typeof val === 'string' && VALID_DOCK_ACCENTS.has(val) ? val : '';
  }

  function syncBuiltInDockButtons() {
    if (!dockBottomEl && !dockTopEl) return;
    const cleanOn = isAnyCleanUiEnabled(currentPrefs);
    const cleanCount = countCleanUiEnabled(currentPrefs);
    const cleanTitle = cleanOn
      ? `界面轻净化已开启（${cleanCount} 项，点击一键暂停）`
      : '一键开启界面轻净化（隐藏下载提示/热点/购物挂件）';

    const cleanItem = dockItems.get('quick-clean-ui');
    if (cleanItem) {
      cleanItem.active = cleanOn;
      cleanItem.title = cleanTitle;
      if (cleanItem.el) syncDockButtonEl(cleanItem.el, cleanItem);
    }

    const collapsed = !!currentPrefs.dockCollapsed;
    const collapseItem = dockItems.get('dock-collapse');
    if (collapseItem) {
      collapseItem.icon = collapsed ? 'chevronLeft' : 'chevronRight';
      collapseItem.label = collapsed ? '伴侣' : '';
      collapseItem.title = collapsed ? '展开右下角刷片快捷按钮' : '收起右下角刷片快捷按钮';
      collapseItem.collapsedPill = collapsed;
      if (collapseItem.el) syncDockButtonEl(collapseItem.el, collapseItem);
    }

    if (dockBottomEl) {
      dockBottomEl.classList.toggle('is-collapsed', collapsed);
    }
    scheduleDockReposition();
  }

  function triggerDockExpandMotion() {
    if (!dockBottomEl) return;
    clearTimeout(dockExpandTimer);
    dockBottomEl.classList.remove('is-expanding');
    void dockBottomEl.offsetWidth;
    dockBottomEl.classList.add('is-expanding');
    dockExpandTimer = setTimeout(() => {
      dockExpandTimer = 0;
      dockBottomEl?.classList.remove('is-expanding');
    }, 340);
  }

  function createDockContainer(zone) {
    const el = document.createElement('div');
    const isTop = zone === 'top';
    el.id = isTop ? 'dy-cc-dock-top' : 'dy-cc-dock-bottom';
    el.className = `dy-cc-dock ${isTop ? 'is-placement-top' : 'is-placement-bottom'} is-hidden`;
    el.dataset.placement = zone;
    el.dataset.zone = zone;
    el.setAttribute('role', 'toolbar');
    el.setAttribute('aria-label', isTop ? '抖音聊天伴侣好友互动栏' : '抖音聊天伴侣刷片快捷栏');

    // Isolate dock interactions from Douyin player click/dblclick/key handlers
    for (const ev of ['click', 'dblclick', 'pointerdown', 'mousedown']) {
      el.addEventListener(ev, (e) => e.stopPropagation());
    }
    el.addEventListener(
      'wheel',
      (e) => {
        if (!e.ctrlKey && !e.metaKey) e.stopPropagation();
      },
      { passive: true }
    );

    if (isTop) {
      dockTopMeasuredW = 0;
      dockTopMeasuredH = 0;
      lastTopDockLayout.hidden = true;
      lastTopDockLayout.clearScreen = null;
      lastTopDockLayout.maxWidth = -1;
      lastTopDockLayout.left = null;
      lastTopDockLayout.top = null;
    } else {
      dockBottomMeasuredH = 0;
      lastBottomDockLayout.hidden = true;
      lastBottomDockLayout.collapsed = null;
      lastBottomDockLayout.clearScreen = null;
      lastBottomDockLayout.compactDock = null;
      lastBottomDockLayout.bottom = -1;
      lastBottomDockLayout.right = -1;
      lastBottomDockLayout.maxWidth = -1;
    }

    getUiMountRoot().appendChild(el);
    ensureDockResizeObserver();
    if (dockResizeObserver) dockResizeObserver.observe(el);
    return el;
  }

  function ensureDocks() {
    let created = false;
    if (!dockTopEl || !dockTopEl.isConnected) {
      if (dockTopEl && dockResizeObserver) dockResizeObserver.unobserve(dockTopEl);
      dockTopEl = createDockContainer('top');
      created = true;
    }
    if (!dockBottomEl || !dockBottomEl.isConnected) {
      if (dockBottomEl && dockResizeObserver) dockResizeObserver.unobserve(dockBottomEl);
      dockBottomEl = createDockContainer('bottom');
      created = true;
    }

    // Built-in Clean UI quick toggle pill (bottom zone)
    if (!dockItems.has('quick-clean-ui')) {
      const cleanOn = isAnyCleanUiEnabled(currentPrefs);
      const cleanCount = countCleanUiEnabled(currentPrefs);
      dockItems.set('quick-clean-ui', {
        id: 'quick-clean-ui',
        kind: 'button',
        zone: 'bottom',
        icon: 'clean',
        label: '净化',
        title: cleanOn
          ? `界面轻净化已开启（${cleanCount} 项，点击一键暂停）`
          : '一键开启界面轻净化（隐藏下载提示/热点/购物挂件）',
        order: 270,
        group: 'feed',
        accent: 'green',
        active: cleanOn,
        hidden: false,
        onClick: () => toggleQuickCleanUi(),
        el: null,
      });
    }

    // Built-in Settings gear pill (bottom zone)
    if (!dockItems.has('__settings__')) {
      dockItems.set('__settings__', {
        id: '__settings__',
        kind: 'button',
        zone: 'bottom',
        icon: 'settings',
        label: '',
        title: '抖音聊天伴侣设置',
        order: 990,
        group: 'meta',
        accent: 'red',
        active: drawerOpen,
        hidden: false,
        onClick: () => toggleSettings(),
        el: null,
      });
    }

    // Built-in Collapse / Expand pill (bottom zone)
    if (!dockItems.has('dock-collapse')) {
      const collapsed = !!currentPrefs.dockCollapsed;
      dockItems.set('dock-collapse', {
        id: 'dock-collapse',
        kind: 'button',
        zone: 'bottom',
        icon: collapsed ? 'chevronLeft' : 'chevronRight',
        label: collapsed ? '伴侣' : '',
        title: collapsed ? '展开右下角刷片快捷按钮' : '收起右下角刷片快捷按钮',
        order: 999,
        group: 'meta',
        accent: '',
        active: false,
        hidden: false,
        collapsedPill: collapsed,
        onClick: () => {
          const next = !currentPrefs.dockCollapsed;
          if (!next) triggerDockExpandMotion();
          setPref('dockCollapsed', next);
        },
        el: null,
      });
    }

    if (created) renderDock();
    return { top: dockTopEl, bottom: dockBottomEl };
  }

  function buildDockButtonEl(item) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'dy-cc-dock-btn';
    btn.dataset.dockId = item.id;
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const live = dockItems.get(btn.dataset.dockId);
      live?.onClick?.(e);
      if (e.detail > 0) btn.blur();
    });
    syncDockButtonEl(btn, item);
    return btn;
  }

  function syncDockButtonEl(btn, item) {
    btn.title = item.title || item.label || '';
    btn.setAttribute('aria-label', item.title || item.label || item.id);
    btn.classList.toggle('is-on', !!item.active);
    btn.classList.toggle('is-collapsed-pill', !!item.collapsedPill);
    btn.classList.toggle('is-icon-only', !item.label && !item.collapsedPill);
    btn.classList.toggle('has-icon', !!item.icon);
    const accent = sanitizeAccent(item.accent);
    if (accent) btn.dataset.accent = accent;
    else btn.removeAttribute('data-accent');
    btn.style.display = item.hidden ? 'none' : '';

    const children = [];
    if (item.collapsedPill) {
      const dot = document.createElement('span');
      dot.className = 'dy-cc-dock-dot';
      const txt = document.createElement('span');
      txt.className = 'dy-cc-dock-label';
      txt.textContent = item.label || '伴侣';
      children.push(dot, txt);
    } else {
      if (item.icon) {
        if (typeof item.icon === 'string' && item.icon.length <= 2 && /[^\w-]/.test(item.icon)) {
          const sp = document.createElement('span');
          sp.className = 'dy-cc-dock-emoji';
          sp.textContent = item.icon;
          children.push(sp);
        } else {
          children.push(createIcon(item.icon, 12));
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
    }
    btn.replaceChildren(...children);
  }

  function renderDockZone(container, items, includeSeparators) {
    const frag = document.createDocumentFragment();
    let prevGroup = null;
    let visibleCount = 0;

    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      if (item.hidden) continue;
      if (includeSeparators && prevGroup !== null && item.group && item.group !== prevGroup && visibleCount > 0) {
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

    container.replaceChildren(frag);
    return visibleCount;
  }

  function renderDock() {
    if (!dockTopEl && !dockBottomEl) return;
    const sorted = Array.from(dockItems.values()).sort((a, b) => (a.order ?? 100) - (b.order ?? 100));
    const topItems = [];
    const bottomItems = [];
    for (let i = 0; i < sorted.length; i++) {
      const item = sorted[i];
      if (item.zone === 'top') topItems.push(item);
      else bottomItems.push(item);
    }

    if (dockTopEl) {
      dockTopVisibleCount = renderDockZone(dockTopEl, topItems, true);
      dockTopEl.classList.toggle('is-empty', dockTopVisibleCount === 0);
      dockTopEl.classList.toggle('is-compact-only', dockTopVisibleCount === 1);
    }
    if (dockBottomEl) {
      dockBottomVisibleCount = renderDockZone(dockBottomEl, bottomItems, false);
      dockBottomEl.classList.toggle('is-empty', dockBottomVisibleCount === 0);
      dockBottomEl.classList.toggle('is-collapsed', !!currentPrefs.dockCollapsed);
      dockBottomEl.classList.toggle('is-compact-only', dockBottomVisibleCount <= 2);
    }
    repositionDock();
  }

  // Clear Screen: NEVER trust aria-checked (hardcoded "true" on Douyin!)
  function readClearScreenState(scopeEl) {
    if (!scopeEl || !scopeEl.isConnected) return null;
    try {
      const swNodes = scopeEl.querySelectorAll(
        '.immersive-switch, .xgplayer-immersive-switch-setting, .douyin-player-immersive-switch-setting'
      );
      if (swNodes.length > 0) {
        for (let i = 0; i < swNodes.length; i++) {
          const sw = swNodes[i];
          if (
            sw.classList.contains('xg-switch-checked') ||
            sw.classList.contains('douyin-player-switch-checked') ||
            !!sw.querySelector('.xg-switch-checked, .douyin-player-switch-checked')
          ) {
            return true;
          }
        }
        return false;
      }
      const hiddenArea = scopeEl.querySelector('.immersive-player-switch-on-hide-interaction-area');
      if (hiddenArea) {
        const cs = getComputedStyle(hiddenArea);
        return cs.display === 'none' || parseFloat(cs.opacity) < 0.05;
      }
    } catch (_) {}
    return null;
  }

  function isClearScreenActiveInScope(scopeEl) {
    return readClearScreenState(scopeEl) === true;
  }

  function findPlayerControlsRect(scopeEl, stageRect, vh) {
    if (!scopeEl || !scopeEl.isConnected) return null;
    try {
      const nodes = scopeEl.querySelectorAll(
        'xg-controls, .xgplayer-controls, .douyin-player-controls, .douyin-player-controls-inner'
      );
      let bestRect = null;
      const minTop = stageRect.top + stageRect.height * 0.45;
      for (let i = 0; i < nodes.length; i++) {
        const el = nodes[i];
        if (!el.isConnected) continue;
        const r = el.getBoundingClientRect();
        if (r.width < 120 || r.height < 20 || r.height > 96) continue;
        if (r.top < minTop || r.bottom > vh + 16) continue;
        try {
          const cs = getComputedStyle(el);
          if (cs.display === 'none') continue;
        } catch (_) {}
        if (!bestRect || r.top < bestRect.top) {
          bestRect = r;
        }
      }
      return bestRect;
    } catch (_) {
      return null;
    }
  }

  function findRightSidePanelLeft(stageRect, vw, vh) {
    let minLeft = Infinity;
    try {
      const panels = document.querySelectorAll(
        '[data-e2e="im-dialog"], .StackLayoutpagespageRoot, [data-e2e="comment-list"], #videoSideCard'
      );
      for (let i = 0; i < panels.length; i++) {
        const el = panels[i];
        if (!el || !el.isConnected) continue;
        if (isInsideCompanionUi(el)) continue;
        const r = el.getBoundingClientRect();
        if (r.width < 180 || r.height < 200) continue;
        if (r.left < stageRect.left + 160 || r.left >= stageRect.right || r.left >= vw) continue;
        if (r.bottom <= stageRect.top || r.top >= stageRect.bottom || r.bottom <= 0 || r.top >= vh) continue;
        try {
          if (typeof el.checkVisibility === 'function' && !el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) {
            continue;
          }
          const cs = getComputedStyle(el);
          if (cs.display === 'none' || cs.visibility === 'hidden' || parseFloat(cs.opacity) <= 0.05) {
            continue;
          }
        } catch (_) {}
        if (r.left < minLeft) minLeft = r.left;
      }
    } catch (_) {}
    return minLeft;
  }

  function findRightActionColumnLeft(scopeEl, stageRect, bottomAnchorY, bandHeight = 44) {
    if (!scopeEl || !scopeEl.isConnected) return Infinity;
    let minLeft = Infinity;
    try {
      const icons = scopeEl.querySelectorAll(
        '[data-e2e="video-player-share"], [data-e2e="feed-comment-icon"], [data-e2e="video-player-digg"], [data-e2e="video-player-collect"], [data-e2e="video-player-more"]'
      );
      const midX = stageRect.left + stageRect.width * 0.5;
      const clearance = Math.max(44, Number(bandHeight) || 44);
      for (let i = 0; i < icons.length; i++) {
        const el = icons[i];
        if (!el.isConnected) continue;
        const r = el.getBoundingClientRect();
        if (r.width < 14 || r.height < 14) continue;
        if (r.left < midX) continue;
        if (r.bottom <= bottomAnchorY - clearance || r.top >= bottomAnchorY + 20) continue;
        try {
          const cs = getComputedStyle(el);
          if (cs.display === 'none' || cs.visibility === 'hidden' || parseFloat(cs.opacity) < 0.05) {
            continue;
          }
        } catch (_) {}
        if (r.left < minLeft) minLeft = r.left;
      }
    } catch (_) {}
    return minLeft;
  }

  function findLeftCaptionRight(scopeEl, stageRect, bottomAnchorY, rightEdge, bandHeight = 44) {
    if (!scopeEl || !scopeEl.isConnected) return 0;
    try {
      const cap = scopeEl.querySelector('[data-e2e="video-info"]');
      if (!cap || !cap.isConnected) return 0;
      const r = cap.getBoundingClientRect();
      if (r.width < 40 || r.height < 18) return 0;
      if (r.width >= stageRect.width * 0.82) return 0;
      if (r.left > stageRect.left + stageRect.width * 0.35) return 0;
      const clearance = Math.max(44, Number(bandHeight) || 44);
      if (r.bottom <= bottomAnchorY - clearance || r.top >= bottomAnchorY + 8) return 0;
      if (r.right >= rightEdge - 140) return 0;
      try {
        const cs = getComputedStyle(cap);
        if (cs.display === 'none' || cs.visibility === 'hidden' || parseFloat(cs.opacity) < 0.05) {
          return 0;
        }
      } catch (_) {}
      return r.right;
    } catch (_) {
      return 0;
    }
  }

  // Strict Read-Then-Write + Diff-Guarded repositionDock (0 idle forced reflows & 0 redundant style writes)
  function repositionDock(snapArg = null) {
    if ((!dockTopEl || !dockTopEl.isConnected) && (!dockBottomEl || !dockBottomEl.isConnected)) return;

    // ===== PHASE 1: READ ONLY =====
    const vw = window.innerWidth || 1280;
    const vh = window.innerHeight || 720;
    const snap = snapArg || (busReady ? bus.getSnapshot({ maxAgeMs: 120 }) : null);
    const ctx = snap ? snap.videoCtx : getActiveVideoContext();

    let videoRect = null;
    let stageRect = null;
    let scopeEl = null;
    let outerScopeEl = null;
    let isModal = false;

    if (ctx && ctx.rect && ctx.rect.width >= 180 && ctx.rect.height >= 140) {
      videoRect = ctx.rect;
      isModal = ctx.isModal;
      const playerHost =
        ctx.playerRoot ||
        ctx.video.closest('.xgplayer, .douyin-player') ||
        ctx.video.closest('[data-e2e="feed-active-video"]') ||
        ctx.container;
      scopeEl = ctx.slideRoot || playerHost || ctx.video.parentElement;
      outerScopeEl = ctx.outerRoot || scopeEl;
      if (playerHost && playerHost.isConnected && playerHost !== ctx.video) {
        const pr = playerHost.getBoundingClientRect();
        if (pr.width >= 180 && pr.height >= 140 && pr.width >= videoRect.width - 4 && pr.width <= vw + 8) {
          stageRect = pr;
        }
      }
      if (!stageRect) stageRect = videoRect;
    } else {
      // Fallback for photo-album modals (type 77 with .hideXgVideo) so queue controls stay visible
      const modalRoot = snap ? snap.modalRoot : getModalRoot();
      if (modalRoot) {
        const anchorEl = modalRoot.querySelector('[data-e2e="feed-active-video"], #slidelist') || modalRoot;
        const mr = anchorEl === modalRoot && snap?.modalRect ? snap.modalRect : anchorEl.getBoundingClientRect();
        if (mr.width >= 180 && mr.height >= 140) {
          videoRect = mr;
          stageRect = mr;
          scopeEl = anchorEl;
          outerScopeEl = modalRoot;
          isModal = true;
        }
      }
    }

    if (!stageRect) {
      if (dockTopEl && lastTopDockLayout.hidden !== true) {
        lastTopDockLayout.hidden = true;
        dockTopEl.classList.add('is-hidden');
      }
      if (dockBottomEl && lastBottomDockLayout.hidden !== true) {
        lastBottomDockLayout.hidden = true;
        dockBottomEl.classList.add('is-hidden');
      }
      syncToastHostOffset(toastHost, 0);
      return;
    }

    const clearScreenActive = snap
      ? snap.clearScreen
      : isClearScreenActiveInScope(scopeEl) ||
        (outerScopeEl && outerScopeEl !== scopeEl && isClearScreenActiveInScope(outerScopeEl));

    // Reserve visible right-docked IM / comment sidebars overlapping the right edge of stageRect
    const rightPanelLeft = findRightSidePanelLeft(stageRect, vw, vh);
    const effectiveRight = rightPanelLeft < Infinity ? Math.min(stageRect.right, rightPanelLeft - 8) : stageRect.right;
    const effectiveWidth = Math.max(180, effectiveRight - stageRect.left);
    const visStageRect =
      rightPanelLeft < Infinity
        ? {
            left: stageRect.left,
            top: stageRect.top,
            right: effectiveRight,
            bottom: stageRect.bottom,
            width: effectiveWidth,
            height: stageRect.height,
          }
        : stageRect;

    // Pre-compute Top Bar geometry (using ResizeObserver-cached width, read before any writes)
    const showTop = !!(dockTopEl && dockTopEl.isConnected && !dockTopUserHidden && currentPrefs.showTopBar && dockTopVisibleCount > 0);
    let topMaxW = 0;
    let topLeft = 0;
    let topTop = 0;
    let topBottomForToast = 0;
    if (showTop) {
      // Inside modal, reserve >= 64px on top-left so #dy-cc-dock-top NEVER covers the modal's × close button
      const minTopLeft = isModal ? Math.max(Math.round(visStageRect.left + 64), 64) : 12;
      const stageRightLimit =
        isModal || rightPanelLeft < Infinity
          ? Math.min(vw - 12, Math.round(visStageRect.right - 12))
          : vw - 12;
      if (isModal) {
        const availW = stageRightLimit - minTopLeft;
        topMaxW = Math.max(160, Math.min(vw - minTopLeft - 12, availW > 0 ? availW : vw - minTopLeft - 12));
      } else {
        topMaxW = Math.max(220, Math.min(vw - 24, Math.round(visStageRect.width - 24)));
      }
      const rawDockW = dockTopMeasuredW || (dockTopEl.classList.contains('is-hidden') ? 160 : dockTopEl.offsetWidth) || 160;
      const effDockW = Math.min(rawDockW, topMaxW);
      const cx = visStageRect.left + visStageRect.width * 0.5;
      const maxTopLeft = Math.max(minTopLeft, Math.min(vw - effDockW - 12, stageRightLimit - effDockW));
      topLeft = Math.round(Math.max(minTopLeft, Math.min(maxTopLeft, cx - effDockW * 0.5)));
      topTop = Math.round(Math.max(isModal ? 14 : 66, Math.min(vh - 54, visStageRect.top + 12)));
      topBottomForToast = topTop + (dockTopMeasuredH || 34);
    }

    // Pre-compute Bottom-Right Pills geometry (all DOM reads done before any style writes)
    const showBottom = !!(dockBottomEl && dockBottomEl.isConnected && !dockBottomUserHidden && currentPrefs.showBottomPills && dockBottomVisibleCount > 0);
    const isCompactBottom = visStageRect.width < 560;
    let cssBottom = 0;
    let cssRight = 0;
    let bottomMaxW = 0;
    if (showBottom) {
      const controlsRect =
        findPlayerControlsRect(scopeEl, stageRect, vh) ||
        (outerScopeEl && outerScopeEl !== scopeEl ? findPlayerControlsRect(outerScopeEl, stageRect, vh) : null);
      const rawBottomY = controlsRect ? controlsRect.top - 10 : visStageRect.bottom - 58;
      const minBottomY = Math.max(52, visStageRect.top + 44);
      const bottomAnchorY = Math.max(minBottomY, Math.min(vh - 14, rawBottomY));
      const visLeft = Math.max(8, visStageRect.left);
      cssBottom = Math.max(12, Math.round(vh - bottomAnchorY));

      const bandHeight = Math.max(44, (dockBottomMeasuredH || 28) + 14);
      let rightEdge = Math.min(vw - 14, visStageRect.right - 16);
      const actionColLeft = Math.min(
        findRightActionColumnLeft(scopeEl, visStageRect, bottomAnchorY, bandHeight),
        outerScopeEl && outerScopeEl !== scopeEl
          ? findRightActionColumnLeft(outerScopeEl, visStageRect, bottomAnchorY, bandHeight)
          : Infinity
      );
      if (actionColLeft < Infinity) {
        rightEdge = Math.min(rightEdge, actionColLeft - 12);
      }
      rightEdge = Math.max(visLeft + 120, rightEdge);

      let maxWidth = Math.max(140, Math.min(visStageRect.width - 32, rightEdge - visStageRect.left - 16));
      const captionRight =
        findLeftCaptionRight(scopeEl, visStageRect, bottomAnchorY, rightEdge, bandHeight) ||
        (outerScopeEl && outerScopeEl !== scopeEl
          ? findLeftCaptionRight(outerScopeEl, visStageRect, bottomAnchorY, rightEdge, bandHeight)
          : 0);
      if (captionRight > 0) {
        maxWidth = Math.max(140, Math.min(maxWidth, rightEdge - captionRight - 14));
      }
      maxWidth = Math.max(140, Math.min(maxWidth, rightEdge - 10, vw - 24));

      cssRight = Math.max(10, Math.round(vw - rightEdge));
      bottomMaxW = Math.round(maxWidth);
    }

    // ===== PHASE 2: WRITE ONLY (DIFF-GUARDED) =====
    if (dockTopEl && dockTopEl.isConnected) {
      if (!showTop) {
        if (lastTopDockLayout.hidden !== true) {
          lastTopDockLayout.hidden = true;
          dockTopEl.classList.add('is-hidden');
        }
      } else {
        if (lastTopDockLayout.clearScreen !== clearScreenActive) {
          lastTopDockLayout.clearScreen = clearScreenActive;
          dockTopEl.classList.toggle('is-clear-screen', clearScreenActive);
        }
        if (lastTopDockLayout.hidden !== false) {
          lastTopDockLayout.hidden = false;
          dockTopEl.classList.remove('is-hidden');
          dockTopEl.style.right = 'auto';
          dockTopEl.style.bottom = 'auto';
        }
        if (lastTopDockLayout.maxWidth !== topMaxW) {
          lastTopDockLayout.maxWidth = topMaxW;
          dockTopEl.style.maxWidth = `${topMaxW}px`;
        }
        if (lastTopDockLayout.left !== topLeft) {
          lastTopDockLayout.left = topLeft;
          dockTopEl.style.left = `${topLeft}px`;
        }
        if (lastTopDockLayout.top !== topTop) {
          lastTopDockLayout.top = topTop;
          dockTopEl.style.top = `${topTop}px`;
        }
      }
    }

    if (dockBottomEl && dockBottomEl.isConnected) {
      if (!showBottom) {
        if (lastBottomDockLayout.hidden !== true) {
          lastBottomDockLayout.hidden = true;
          dockBottomEl.classList.add('is-hidden');
        }
      } else {
        const collapsed = !!currentPrefs.dockCollapsed;
        if (lastBottomDockLayout.collapsed !== collapsed) {
          lastBottomDockLayout.collapsed = collapsed;
          dockBottomEl.classList.toggle('is-collapsed', collapsed);
        }
        if (lastBottomDockLayout.clearScreen !== clearScreenActive) {
          lastBottomDockLayout.clearScreen = clearScreenActive;
          dockBottomEl.classList.toggle('is-clear-screen', clearScreenActive);
        }
        if (lastBottomDockLayout.compactDock !== isCompactBottom) {
          lastBottomDockLayout.compactDock = isCompactBottom;
          dockBottomEl.classList.toggle('is-compact-dock', isCompactBottom);
        }
        if (lastBottomDockLayout.hidden !== false) {
          lastBottomDockLayout.hidden = false;
          dockBottomEl.classList.remove('is-hidden');
          dockBottomEl.style.left = 'auto';
          dockBottomEl.style.top = 'auto';
        }
        if (lastBottomDockLayout.bottom !== cssBottom) {
          lastBottomDockLayout.bottom = cssBottom;
          dockBottomEl.style.bottom = `${cssBottom}px`;
        }
        if (lastBottomDockLayout.right !== cssRight) {
          lastBottomDockLayout.right = cssRight;
          dockBottomEl.style.right = `${cssRight}px`;
        }
        if (lastBottomDockLayout.maxWidth !== bottomMaxW) {
          lastBottomDockLayout.maxWidth = bottomMaxW;
          dockBottomEl.style.maxWidth = `${bottomMaxW}px`;
        }
      }
    }

    syncToastHostOffset(toastHost, topBottomForToast);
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
      ensureDocks();
      const prev = dockItems.get(spec.id);
      const item = {
        id: spec.id,
        kind: 'button',
        zone: normalizeDockZone(spec.zone, prev?.zone || 'bottom'),
        icon: spec.icon || '',
        label: spec.label || '',
        title: spec.title || '',
        badge: spec.badge || '',
        accent: sanitizeAccent(spec.accent),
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
      const normalizedPatch = { ...patch };
      if ('accent' in normalizedPatch) {
        normalizedPatch.accent = sanitizeAccent(normalizedPatch.accent);
      }
      if ('zone' in normalizedPatch) {
        normalizedPatch.zone = normalizeDockZone(normalizedPatch.zone, item.zone || 'bottom');
      }
      const layoutChanged =
        ('order' in normalizedPatch && normalizedPatch.order !== item.order) ||
        ('hidden' in normalizedPatch && !!normalizedPatch.hidden !== !!item.hidden) ||
        ('group' in normalizedPatch && normalizedPatch.group !== item.group) ||
        ('zone' in normalizedPatch && normalizedPatch.zone !== item.zone);
      Object.assign(item, normalizedPatch);
      if (layoutChanged || !item.el) {
        renderDock();
      } else {
        syncDockButtonEl(item.el, item);
        scheduleDockReposition();
      }
    },
    removeButton(id) {
      if (id === '__settings__' || id === 'dock-collapse') return;
      if (dockItems.delete(id)) renderDock();
    },
    setSlot(id, element, order = 50, group = 'queue', zone = 'top') {
      if (!id || !element) return;
      ensureDocks();
      const resolvedZone = normalizeDockZone(typeof zone === 'object' && zone ? zone.zone : zone, 'top');
      dockItems.set(id, {
        id,
        kind: 'slot',
        zone: resolvedZone,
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
    setVisible(visible, zone) {
      if (zone === 'top') {
        dockTopUserHidden = !visible;
      } else if (zone === 'bottom') {
        dockBottomUserHidden = !visible;
      } else {
        dockTopUserHidden = !visible;
        dockBottomUserHidden = !visible;
      }
      repositionDock();
    },
    getPlacement: getDockPlacement,
    isCollapsed: () => !!currentPrefs.dockCollapsed,
    isTopVisible: () => !!(dockTopEl && dockTopEl.isConnected && !dockTopEl.classList.contains('is-hidden')),
    isBottomVisible: () => !!(dockBottomEl && dockBottomEl.isConnected && !dockBottomEl.classList.contains('is-hidden')),
    reposition: scheduleDockReposition,
    getElement: (zone) => {
      const docks = ensureDocks();
      if (zone === 'top') return docks.top;
      return docks.bottom;
    },
    getElements: () => ensureDocks(),
    getButtonElement: (id) => dockItems.get(id)?.el || null,
  };

  function startDockMonitor() {
    if (dockMonitorStarted) return;
    dockMonitorStarted = true;
    startBus();
    ensureDocks();
    repositionDock();
    scanCleanUiTargets({ force: true });

    window.addEventListener('resize', () => {
      bus.invalidate('resize');
      scheduleDockReposition();
    }, { passive: true });
    const onFullscreenChange = () => {
      syncUiMountRoots();
      lastTopDockLayout.left = null;
      lastTopDockLayout.top = null;
      lastTopDockLayout.maxWidth = -1;
      lastBottomDockLayout.bottom = -1;
      lastBottomDockLayout.right = -1;
      lastBottomDockLayout.maxWidth = -1;
      lastToastTopPx = -1;
      bus.invalidate('fullscreenchange');
      repositionDock();
      scheduleDockReposition();
      if (cornerHudEl && cornerHudEl.classList.contains('is-visible') && cornerHudPersistentState) {
        const p = cornerHudPersistentState;
        renderCornerHudNow(p.text, p.opts, true);
      }
    };
    document.addEventListener('fullscreenchange', onFullscreenChange, { passive: true });
    document.addEventListener('webkitfullscreenchange', onFullscreenChange, { passive: true });
    document.addEventListener('click', (e) => {
      if (
        e.target &&
        e.target.nodeType === 1 &&
        e.target.closest('.immersive-switch, .xgplayer-immersive-switch-setting, .douyin-player-immersive-switch-setting')
      ) {
        setTimeout(() => {
          bus.invalidate('clear-screen-click');
          scheduleDockReposition();
        }, 80);
      }
    }, true);
    window.addEventListener('keyup', (e) => {
      if (e.isComposing || e.keyCode === 229) return;
      if ((e.key === 'j' || e.key === 'J') && !isTypingElement()) {
        setTimeout(() => {
          bus.invalidate('clear-screen-key');
          scheduleDockReposition();
        }, 100);
      }
    }, true);

    // Driven by shared v2.bus (0 extra timers, 0 work when document.hidden!)
    bus.onActiveVideoChange((snap) => {
      repositionDock(snap);
      if (currentPrefs.cleanShopPromo) scheduleCleanUiScan(false);
    });
    bus.onModalChange((snap) => {
      repositionDock(snap);
    });
    bus.onImListChange(() => {
      scheduleDockReposition();
    });
    bus.onCommentDrawerChange(() => {
      scheduleDockReposition();
    });
    bus.onDomMutation(() => {
      if (isAnyCleanUiEnabled(currentPrefs)) scheduleCleanUiScan(false);
    }, MUT_CLEAN_UI);
    bus.onTick((snap) => {
      repositionDock(snap);
    });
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

  function buildDockLayoutCard(p) {
    return buildSectionCard('快捷按钮栏', [
      buildToggleRow({
        label: '显示顶部聊天互动栏',
        desc: '在视频顶部显示好友视频队列、引用回复与快转栏（无可用项时自动隐藏）',
        checked: p.showTopBar,
        onChange: (v) => setPref('showTopBar', v),
      }),
      buildToggleRow({
        label: '显示右下角刷片小按钮',
        desc: '在视频右下角控制条上方显示截帧、倍速、连播、跳直播/广告与净化胶囊',
        checked: p.showBottomPills,
        onChange: (v) => setPref('showBottomPills', v),
      }),
      buildToggleRow({
        label: '右下角收起为迷你「伴侣」胶囊',
        desc: '仅保留角落「伴侣」小胶囊，点击可随时展开右下角刷片小按钮',
        checked: p.dockCollapsed,
        disabled: !p.showBottomPills,
        onChange: (v) => setPref('dockCollapsed', v),
      }),
    ]);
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
            desc: `在聊天里点开好友视频时连续翻看（快捷键 ${ALT_SHORT}↑ / ${ALT_SHORT}↓）`,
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
            desc: `看好友发的视频时，一键（或 ${ALT_SHORT}R）在悬浮窗引用该视频开聊`,
            checked: p.quickReplyCurrent,
            onChange: (v) => setPref('quickReplyCurrent', v),
          }),
          buildToggleRow({
            label: '一键纯净截帧',
            desc: `截取视频原画面复制剪贴板（快捷键 ${ALT_SHORT}S，可直接 ${PASTE_KEY_LABEL} 粘贴），支持下载原图`,
            checked: p.frameCaptureEnabled,
            onChange: (v) => setPref('frameCaptureEnabled', v),
          }),
          buildToggleRow({
            label: '一键快转给常用好友',
            desc: `把正在看的视频或评论快速转发给置顶或常聊好友（快捷键 ${ALT_SHORT}F）`,
            checked: p.quickForwardEnabled,
            onChange: (v) => setPref('quickForwardEnabled', v),
          }),
          p.quickForwardEnabled ? buildFriendsManagerBlock(p) : null,
        ])
      );

      frag.appendChild(buildDockLayoutCard(p));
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
            desc: `在视频左侧区域或按住 ${ALT_KEY_LABEL} 滚轮微调音量（不干扰上下刷视频）`,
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

      frag.appendChild(buildDockLayoutCard(p));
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
    const mountRoot = getUiMountRoot();
    if (drawerEl && drawerEl.isConnected) {
      reparentElementToMountRoot(drawerBackdrop, mountRoot);
      reparentElementToMountRoot(drawerEl, mountRoot);
      return;
    }

    drawerBackdrop = document.createElement('div');
    drawerBackdrop.className = 'dy-cc-settings-backdrop';
    drawerBackdrop.addEventListener('click', () => closeSettings());

    drawerEl = document.createElement('aside');
    drawerEl.className = 'dy-cc-settings-drawer';
    drawerEl.setAttribute('role', 'dialog');
    drawerEl.setAttribute('aria-modal', 'true');
    drawerEl.setAttribute('aria-label', '抖音聊天伴侣设置中心');

    // Isolate keyboard & wheel events so Douyin shortcuts/feed never react
    for (const ev of ['keydown', 'keyup', 'keypress']) {
      drawerEl.addEventListener(ev, (e) => {
        if (ev === 'keydown' && e.key === 'Escape') {
          if (e.isComposing || e.keyCode === 229) return;
          e.preventDefault();
          e.stopPropagation();
          closeSettings();
          return;
        }
        e.stopPropagation();
      });
    }
    for (const ev of ['wheel', 'touchmove']) {
      drawerEl.addEventListener(
        ev,
        (e) => {
          if (!e.ctrlKey && !e.metaKey) e.stopPropagation();
        },
        { passive: true }
      );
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
    ver.textContent = 'v2.3';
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
    mountRoot.append(drawerBackdrop, drawerEl);
  }

  function onGlobalKeyDown(e) {
    if (e.isComposing || e.keyCode === 229) return;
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

  onPrefChange((_prefs, changedKeys) => {
    scheduleDrawerRefresh();
    if (
      changedKeys.includes('showTopBar') ||
      changedKeys.includes('showBottomPills') ||
      changedKeys.includes('dockCollapsed') ||
      changedKeys.some((k) => CLEAN_UI_KEYS.includes(k))
    ) {
      syncBuiltInDockButtons();
    }
  });
  onRecentFriendsChange(() => scheduleDrawerRefresh());

  if (document.body) {
    startDockMonitor();
  } else {
    document.addEventListener('DOMContentLoaded', startDockMonitor, { once: true });
  }

  // =========================================================
  // Export Shared v2.3 Namespace
  // =========================================================

  const v2 = {
    version: '2.3.2',
    IS_MAC,
    PREFS_STORAGE_KEY,
    DEFAULT_PREFS,
    AWEME_ID_RE,
    VIDEO_CLASS_ID_RE,
    CLARITY_ID_RE,

    // Shared runtime & account scope helpers (v2.3)
    getUiMountRoot,
    notifyTypingActivity,
    getLastTypingActivityTs,
    getAccountScopeKey,
    onAccountScopeChange,

    // Preferences
    getPrefs,
    getPrefsReadonly,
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

    // Shared Runtime Bus (v2.2)
    bus,

    // Video, Fiber & DOM helpers
    getReactFiber,
    findFiberItem,
    isValidAwemeId,
    isElementVisible,
    isIgnoredVideo: isHiddenVideoTrap,
    isInsideModal,
    getModalRoot,
    isCommentDrawerOpen,
    isClearScreenActive: isClearScreenActiveInScope,
    readClearScreenState,
    extractAwemeIdFromScope,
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
