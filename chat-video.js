(() => {
  'use strict';

  const API = window.__DY_IM_ANCHOR_V1__;
  const v2 = API?.v2 || window.__DY_CHAT_COMPANION_V2__;
  if (!API || !v2 || !v2.bus || v2.__chatVideoInit) return;
  v2.__chatVideoInit = true;

  // =========================================================
  // Constants & Storage Keys
  // =========================================================

  const IS_MAC = typeof v2.IS_MAC === 'boolean' ? v2.IS_MAC : /Mac/i.test(navigator.platform || '');
  const ALT_KEY_LABEL = IS_MAC ? '⌥' : 'Alt+';

  const WATCHED_STORAGE_KEY = 'dy_companion_v2_watched_v1';
  const MAX_WATCHED_ENTRIES = 1500;
  const MEDIA_MSG_TYPES = new Set([8, 77, 105, 110]);
  const GENERIC_NAMES = new Set(['', '私信', '默认', 'default', '消息', '聊天', '对方']);
  const FORWARD_STALE_TOAST = '内容已刷新或切换，已取消转发，请重新点「快转」';

  const CARD_BADGE_HOST_SELECTORS = [
    '.BulletBulletVideocontainer',
    '.MessageItemShareAwemecontainer',
    '.MessageItemCommentSharecard',
    '.MessageBoxContentactiveClickArea',
  ];
  const CARD_CLICK_SELECTORS = [
    '.MessageBoxContentactiveClickArea',
    '.BulletBulletVideocontainer',
    '.MessageItemShareAwemecontainer',
    '.MessageItemCommentSharecard',
  ];

  // =========================================================
  // Generic Helpers & Message Extraction
  // =========================================================

  function waitMs(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  function normalizeText(s) {
    return String(s || '').replace(/\s+/g, ' ').trim();
  }

  function truncateText(s, maxLen = 14) {
    const str = normalizeText(s);
    if (!str) return '';
    return str.length > maxLen ? `${str.slice(0, maxLen)}…` : str;
  }

  const isValidAwemeId = (val) => v2.isValidAwemeId(val);

  // Mouse clicks must not leave focus on our buttons (Douyin's Space/Enter would re-click them)
  function preventFocusSteal(e) {
    e.preventDefault();
  }

  // True when a mutation only added/removed our own injected nodes (badges / chips)
  function isOwnNodesOnlyMutation(m, ownClass) {
    const added = m.addedNodes;
    const removed = m.removedNodes;
    if (added.length + removed.length === 0) return false;
    for (let j = 0; j < added.length; j++) {
      const n = added[j];
      if (!(n instanceof Element) || !n.classList.contains(ownClass)) return false;
    }
    for (let j = 0; j < removed.length; j++) {
      const n = removed[j];
      if (!(n instanceof Element) || !n.classList.contains(ownClass)) return false;
    }
    return true;
  }

  function getFirstUrl(obj) {
    if (!obj) return '';
    if (typeof obj === 'string') return /^https?:\/\//i.test(obj) ? obj : '';
    const arr = Array.isArray(obj.url_list) ? obj.url_list : (Array.isArray(obj.urlList) ? obj.urlList : null);
    if (arr && typeof arr[0] === 'string' && /^https?:\/\//i.test(arr[0])) return arr[0];
    return '';
  }

  function getParsedContent(msg) {
    if (!msg) return null;
    if (msg.parsedContent && typeof msg.parsedContent === 'object') return msg.parsedContent;
    if (typeof msg.content === 'string' && msg.content.startsWith('{')) {
      try {
        const parsed = JSON.parse(msg.content);
        if (parsed && typeof parsed === 'object') return parsed;
      } catch (_) {}
    }
    return null;
  }

  function extractMessageAwemeId(msg) {
    const pc = getParsedContent(msg);
    if (!pc) return null;
    const candidates = [
      pc.itemId,
      pc.item_id,
      pc.awemeId,
      pc.aweme_id,
      pc.aweme_info?.aweme_id,
      pc.aweme_info?.awemeId,
      pc.aweme_info?.item_id,
      pc.aweme_info?.itemId,
      pc.group_id,
      pc.groupId,
    ];
    for (let i = 0; i < candidates.length; i++) {
      if (isValidAwemeId(candidates[i])) {
        return String(candidates[i]).trim();
      }
    }
    return null;
  }

  function isShareableMediaMessage(msg) {
    if (!msg || msg.visible === false || msg.isRecalled) return false;
    const typeNum = Number(msg.type);
    if (MEDIA_MSG_TYPES.has(typeNum)) return true;
    const pc = getParsedContent(msg);
    if (!pc) return false;
    const awemeId = extractMessageAwemeId(msg);
    return !!(awemeId && (pc.cover_url || pc.content_title || pc.description || pc.comment));
  }

  function buildMediaItem(row, rawIndex) {
    const msg = row?.message;
    if (!msg || row.timeOnly || !isShareableMediaMessage(msg)) return null;
    const pc = getParsedContent(msg) || {};
    const typeNum = Number(msg.type) || 0;
    const awemeId = extractMessageAwemeId(msg);
    const clientId = String(row.clientId || msg.clientId || '');
    if (!clientId && !awemeId) return null;
    const serverId = msg.serverId ? String(msg.serverId) : null;
    const kind = typeNum === 77 ? '图集' : (typeNum === 105 ? '评论' : '视频');
    const title = normalizeText(
      pc.content_title || pc.description || pc.aweme_title || pc.comment || pc.content_name || ''
    );
    const author = normalizeText(pc.content_name || pc.comment_user_name || '');
    return {
      rawIndex,
      clientId,
      serverId,
      awemeId,
      type: typeNum,
      kind,
      title,
      author,
      isFromMe: !!msg.isFromMe,
      message: msg,
      row,
    };
  }

  function getPrimaryListSafe() {
    if (typeof API.getPrimaryList === 'function') {
      const l = API.getPrimaryList();
      if (l && l.isConnected) return l;
    }
    const fast = document.getElementsByClassName('messageMessageListlist');
    return fast.length > 0 ? fast[0] : null;
  }

  // Row index cache keyed on live `rows` array identity + length + version + short TTL (catches in-place recalls)
  const rowCache = {
    rowsRef: null,
    length: -1,
    version: null,
    convId: '',
    opponentName: '',
    builtAt: 0,
    mediaChronological: [], // oldest -> newest (rows order)
    byClientId: new Map(),
    byAwemeId: new Map(), // awemeId -> Array<MediaItem> (chronological)
  };

  let lastKnownConvSnapshot = null;

  function getActiveConversationMedia() {
    const list = getPrimaryListSafe();
    // Per-tick memo: heartbeat, reconcile and queue sync all ask within the same task
    if (list && lastKnownConvSnapshot && lastKnownConvSnapshot.list === list && Date.now() - lastKnownConvSnapshot.ts < 40) {
      return lastKnownConvSnapshot;
    }
    if (!list) {
      if (lastKnownConvSnapshot) {
        const now = Date.now();
        if (isModalOpen()) {
          lastKnownConvSnapshot.ts = now;
          return lastKnownConvSnapshot;
        }
        if (now - lastKnownConvSnapshot.ts < 8000) {
          return lastKnownConvSnapshot;
        }
        lastKnownConvSnapshot = null;
      }
      return {
        list: null,
        convId: '',
        opponentName: '',
        mediaChronological: [],
        byClientId: new Map(),
        byAwemeId: new Map(),
      };
    }

    const internals = API.getInternals ? API.getInternals(list) : null;
    const syProps = internals?.syProps;
    const rows = Array.isArray(syProps?.rows) ? syProps.rows : [];
    const convId = internals?.convId || '';
    const version = syProps?.version ?? null;
    const now = Date.now();

    if (
      rowCache.rowsRef === rows &&
      rowCache.length === rows.length &&
      rowCache.version === version &&
      rowCache.convId === convId &&
      now - rowCache.builtAt < 1500
    ) {
      const snap = {
        list,
        convId: rowCache.convId,
        opponentName: rowCache.opponentName,
        mediaChronological: rowCache.mediaChronological,
        byClientId: rowCache.byClientId,
        byAwemeId: rowCache.byAwemeId,
        ts: now,
      };
      lastKnownConvSnapshot = snap;
      return snap;
    }

    const mediaChronological = [];
    const byClientId = new Map();
    const byAwemeId = new Map();

    for (let i = 0; i < rows.length; i++) {
      const item = buildMediaItem(rows[i], i);
      if (!item) continue;
      mediaChronological.push(item);
      if (item.clientId) byClientId.set(item.clientId, item);
      if (item.awemeId) {
        let arr = byAwemeId.get(item.awemeId);
        if (!arr) {
          arr = [];
          byAwemeId.set(item.awemeId, arr);
        }
        arr.push(item);
      }
    }

    const opMeta = API.getOpponentMeta ? API.getOpponentMeta(list) : null;
    const opponentName = opMeta?.name && !GENERIC_NAMES.has(opMeta.name) ? opMeta.name : '';

    rowCache.rowsRef = rows;
    rowCache.length = rows.length;
    rowCache.version = version;
    rowCache.convId = convId;
    rowCache.opponentName = opponentName;
    rowCache.builtAt = now;
    rowCache.mediaChronological = mediaChronological;
    rowCache.byClientId = byClientId;
    rowCache.byAwemeId = byAwemeId;

    const snap = {
      list,
      convId,
      opponentName,
      mediaChronological,
      byClientId,
      byAwemeId,
      ts: now,
    };
    lastKnownConvSnapshot = snap;
    return snap;
  }

  // =========================================================
  // Active Modal, Video, Duration & Comment State Helpers
  // =========================================================

  // All modal / active-video / awemeId / duration / comment-drawer detection is delegated to the
  // shared v2 runtime (video-prefs.js) so every module agrees on the same active video.

  function getModalContainer() {
    return v2.bus.getSnapshot().modalRoot || null;
  }

  function isModalOpen() {
    return !!getModalContainer();
  }

  function getActivePlaybackContext(snapOrOpts) {
    const snap =
      snapOrOpts && typeof snapOrOpts === 'object' && 'seq' in snapOrOpts
        ? snapOrOpts
        : v2.bus.getSnapshot(snapOrOpts || undefined);
    const awemeId = isValidAwemeId(snap.awemeId) ? String(snap.awemeId) : null;
    return {
      isModal: !!snap.isModal,
      modalRoot: snap.modalRoot || null,
      video: snap.video || null,
      awemeId,
      isPhotoAlbum: !!snap.isPhotoAlbum,
    };
  }

  function getTrueVideoDuration(videoEl) {
    if (!videoEl) return 0;
    const d = v2.getVideoDuration(videoEl);
    return Number.isFinite(d) && d > 0 ? d : 0;
  }

  function isCommentDrawerOpen(scopeRoot) {
    return v2.isCommentDrawerOpen(scopeRoot instanceof Element ? scopeRoot : {});
  }

  // =========================================================
  // Feature 1: Watched Store (Bounded LRU) & IM Card Badges
  // =========================================================

  function createEmptyWatchedStore() {
    return { v: 1, byAweme: {}, byClient: {} };
  }

  function pruneMapLru(mapObj, maxCount) {
    const keys = Object.keys(mapObj);
    if (keys.length <= maxCount) return;
    keys.sort((a, b) => (mapObj[a]?.ts || 0) - (mapObj[b]?.ts || 0));
    const excess = keys.length - maxCount;
    for (let i = 0; i < excess; i++) {
      delete mapObj[keys[i]];
    }
  }

  function getAccountScopeSuffix() {
    try {
      const raw = typeof v2.getAccountScopeKey === 'function' ? v2.getAccountScopeKey() : '';
      const s = typeof raw === 'string' ? raw.trim() : '';
      if (!s || s === 'default' || s === 'anon' || s === 'guest') return '';
      return s;
    } catch (_) {
      return '';
    }
  }

  function getWatchedStorageKey() {
    const scope = getAccountScopeSuffix();
    return scope ? `${WATCHED_STORAGE_KEY}:${scope}` : WATCHED_STORAGE_KEY;
  }

  function loadWatchedStore(storageKey = getWatchedStorageKey()) {
    try {
      const raw = localStorage.getItem(storageKey);
      if (!raw) return createEmptyWatchedStore();
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object') return createEmptyWatchedStore();
      const store = createEmptyWatchedStore();
      if (parsed.byAweme && typeof parsed.byAweme === 'object') {
        for (const [k, v] of Object.entries(parsed.byAweme)) {
          if (k && v && typeof v === 'object') {
            store.byAweme[k] = {
              ts: Number(v.ts) || Date.now(),
              convId: typeof v.convId === 'string' ? v.convId : '',
              clientId: typeof v.clientId === 'string' ? v.clientId : '',
            };
          }
        }
      }
      if (parsed.byClient && typeof parsed.byClient === 'object') {
        for (const [k, v] of Object.entries(parsed.byClient)) {
          if (k && v && typeof v === 'object') {
            store.byClient[k] = {
              ts: Number(v.ts) || Date.now(),
              convId: typeof v.convId === 'string' ? v.convId : '',
              awemeId: typeof v.awemeId === 'string' ? v.awemeId : '',
            };
          }
        }
      }
      pruneMapLru(store.byAweme, MAX_WATCHED_ENTRIES);
      pruneMapLru(store.byClient, MAX_WATCHED_ENTRIES);
      return store;
    } catch (_) {
      return createEmptyWatchedStore();
    }
  }

  let activeWatchedStorageKey = getWatchedStorageKey();
  let watchedStore = loadWatchedStore(activeWatchedStorageKey);

  function syncWatchedAccountScope(opts = {}) {
    const nextKey = getWatchedStorageKey();
    if (nextKey === activeWatchedStorageKey) return false;
    activeWatchedStorageKey = nextKey;
    watchedStore = loadWatchedStore(nextKey);
    if (!opts.silent) {
      scheduleBadgeSync(40);
      syncDockAndQueueUi();
    }
    return true;
  }

  function saveWatchedStore() {
    pruneMapLru(watchedStore.byAweme, MAX_WATCHED_ENTRIES);
    pruneMapLru(watchedStore.byClient, MAX_WATCHED_ENTRIES);
    try {
      localStorage.setItem(activeWatchedStorageKey, JSON.stringify(watchedStore));
    } catch (_) {}
  }

  function normalizeWatchedArgs(awemeIdOrOpts, maybeClientOrOpts) {
    if (awemeIdOrOpts && typeof awemeIdOrOpts === 'object') {
      return {
        awemeId: awemeIdOrOpts.awemeId ? String(awemeIdOrOpts.awemeId).trim() : '',
        clientId: awemeIdOrOpts.clientId ? String(awemeIdOrOpts.clientId).trim() : '',
        convId: awemeIdOrOpts.convId ? String(awemeIdOrOpts.convId).trim() : '',
      };
    }
    const first = awemeIdOrOpts ? String(awemeIdOrOpts).trim() : '';
    let clientId = '';
    let convId = '';
    if (typeof maybeClientOrOpts === 'string') {
      clientId = maybeClientOrOpts.trim();
    } else if (maybeClientOrOpts && typeof maybeClientOrOpts === 'object') {
      clientId = maybeClientOrOpts.clientId ? String(maybeClientOrOpts.clientId).trim() : '';
      convId = maybeClientOrOpts.convId ? String(maybeClientOrOpts.convId).trim() : '';
    }
    if (first && !isValidAwemeId(first) && !clientId) {
      return { awemeId: '', clientId: first, convId };
    }
    return { awemeId: first, clientId, convId };
  }

  function isWatched(awemeIdOrOpts, maybeClientId) {
    syncWatchedAccountScope({ silent: true });
    const { awemeId, clientId } = normalizeWatchedArgs(awemeIdOrOpts, maybeClientId);
    if (awemeId && Object.prototype.hasOwnProperty.call(watchedStore.byAweme, awemeId)) {
      return true;
    }
    if (clientId && Object.prototype.hasOwnProperty.call(watchedStore.byClient, clientId)) {
      return true;
    }
    return false;
  }

  function markWatched(awemeIdOrOpts, maybeOpts) {
    syncWatchedAccountScope({ silent: true });
    const { awemeId, clientId, convId } = normalizeWatchedArgs(awemeIdOrOpts, maybeOpts);
    if (!awemeId && !clientId) return false;
    const now = Date.now();
    const conv = convId || getActiveConversationMedia().convId || '';
    const already = isWatched(awemeId, clientId);

    if (awemeId) {
      watchedStore.byAweme[awemeId] = {
        ts: now,
        convId: conv || watchedStore.byAweme[awemeId]?.convId || '',
        clientId: clientId || watchedStore.byAweme[awemeId]?.clientId || '',
      };
    }
    if (clientId) {
      watchedStore.byClient[clientId] = {
        ts: now,
        convId: conv || watchedStore.byClient[clientId]?.convId || '',
        awemeId: awemeId || watchedStore.byClient[clientId]?.awemeId || '',
      };
    }

    saveWatchedStore();
    scheduleBadgeSync();
    syncDockAndQueueUi();
    return !already;
  }

  function unmarkWatched(awemeIdOrOpts, maybeClientId) {
    syncWatchedAccountScope({ silent: true });
    const { awemeId, clientId } = normalizeWatchedArgs(awemeIdOrOpts, maybeClientId);
    if (!awemeId && !clientId) return false;
    let removed = false;

    if (awemeId && Object.prototype.hasOwnProperty.call(watchedStore.byAweme, awemeId)) {
      const linkedClient = watchedStore.byAweme[awemeId]?.clientId;
      delete watchedStore.byAweme[awemeId];
      removed = true;
      if (linkedClient && watchedStore.byClient[linkedClient]) {
        delete watchedStore.byClient[linkedClient];
      }
    }
    if (clientId && Object.prototype.hasOwnProperty.call(watchedStore.byClient, clientId)) {
      const linkedAweme = watchedStore.byClient[clientId]?.awemeId;
      delete watchedStore.byClient[clientId];
      removed = true;
      if (linkedAweme && watchedStore.byAweme[linkedAweme]) {
        delete watchedStore.byAweme[linkedAweme];
      }
    }
    if (awemeId) {
      for (const [cid, entry] of Object.entries(watchedStore.byClient)) {
        if (entry?.awemeId === awemeId) {
          delete watchedStore.byClient[cid];
          removed = true;
        }
      }
    }

    if (removed) {
      // Un-marking the video that is playing right now: restart its watch time and keep it
      // from being re-marked on the very next timeupdate.
      if (
        activeTrack.key &&
        ((awemeId && activeTrack.awemeId === awemeId) || (clientId && activeTrack.clientId === clientId))
      ) {
        suppressActiveTrackAutoMark();
      }
      saveWatchedStore();
      scheduleBadgeSync();
      syncDockAndQueueUi();
    }
    return removed;
  }

  function suppressActiveTrackAutoMark() {
    activeTrack.marked = false;
    activeTrack.accumulatedSec = 0;
    watchedSuppressKey = activeTrack.key;
  }

  function toggleWatched(awemeIdOrOpts, maybeClientId) {
    if (isWatched(awemeIdOrOpts, maybeClientId)) {
      unmarkWatched(awemeIdOrOpts, maybeClientId);
      return false;
    }
    markWatched(awemeIdOrOpts, maybeClientId);
    return true;
  }

  function clearWatchedForCurrentConv(targetConvId) {
    syncWatchedAccountScope({ silent: true });
    const conv = getActiveConversationMedia();
    const convId = targetConvId || conv.convId;
    const convAwemeIds = new Set();
    const convClientIds = new Set();

    if (!targetConvId || targetConvId === conv.convId) {
      for (let i = 0; i < conv.mediaChronological.length; i++) {
        const it = conv.mediaChronological[i];
        if (it.awemeId) convAwemeIds.add(it.awemeId);
        if (it.clientId) convClientIds.add(it.clientId);
      }
    }

    let removed = 0;
    for (const [aid, entry] of Object.entries(watchedStore.byAweme)) {
      if ((convId && entry?.convId === convId) || convAwemeIds.has(aid)) {
        delete watchedStore.byAweme[aid];
        removed++;
      }
    }
    for (const [cid, entry] of Object.entries(watchedStore.byClient)) {
      if ((convId && entry?.convId === convId) || convClientIds.has(cid) || (entry?.awemeId && convAwemeIds.has(entry.awemeId))) {
        delete watchedStore.byClient[cid];
        if (!entry?.awemeId || !convAwemeIds.has(entry.awemeId)) removed++;
      }
    }

    if (removed > 0) {
      saveWatchedStore();
      if (activeTrack.marked && ((activeTrack.awemeId && convAwemeIds.has(activeTrack.awemeId)) || (activeTrack.clientId && convClientIds.has(activeTrack.clientId)))) {
        suppressActiveTrackAutoMark();
      }
      scheduleBadgeSync();
      syncDockAndQueueUi();
    }
    return removed;
  }

  function clearWatched(opts = {}) {
    syncWatchedAccountScope({ silent: true });
    if (opts && opts.all === true) {
      const count = Object.keys(watchedStore.byAweme).length + Object.keys(watchedStore.byClient).length;
      watchedStore = createEmptyWatchedStore();
      saveWatchedStore();
      suppressActiveTrackAutoMark();
      scheduleBadgeSync();
      syncDockAndQueueUi();
      return count;
    }
    return clearWatchedForCurrentConv(opts?.convId);
  }

  function getWatchedCount() {
    syncWatchedAccountScope({ silent: true });
    const awemeCount = Object.keys(watchedStore.byAweme).length;
    let clientOnlyCount = 0;
    for (const entry of Object.values(watchedStore.byClient)) {
      if (!entry?.awemeId || !Object.prototype.hasOwnProperty.call(watchedStore.byAweme, entry.awemeId)) {
        clientOnlyCount++;
      }
    }
    return awemeCount + clientOnlyCount;
  }

  // Badge DOM sync on virtualized .messageMessageListlist
  const checkedBadgeHosts = new WeakSet();
  let badgeSyncTimer = 0;
  let pendingImBadgeRefresh = false;
  let observedImList = null;
  let imListObserver = null;
  let imListScrollHandler = null;
  let imListClickHandler = null;

  function findBadgeHost(msgEl) {
    for (let i = 0; i < CARD_BADGE_HOST_SELECTORS.length; i++) {
      const host = msgEl.querySelector(CARD_BADGE_HOST_SELECTORS[i]);
      if (host) return host;
    }
    return null;
  }

  function removeBadgesInContainer(container) {
    const badges = container.querySelectorAll('.dy-cc-watched-badge');
    for (let i = 0; i < badges.length; i++) {
      badges[i].remove();
    }
  }

  function refreshBadges() {
    clearTimeout(badgeSyncTimer);
    badgeSyncTimer = 0;
    pendingImBadgeRefresh = false;
    syncWatchedAccountScope({ silent: true });

    const list = getPrimaryListSafe();
    if (!list) return;

    const enabled = !!v2.getPref('watchedBadge');
    if (!enabled) {
      removeBadgesInContainer(list);
      return;
    }

    const conv = getActiveConversationMedia();
    const nodes = list.querySelectorAll('[data-message-id]');

    for (let i = 0; i < nodes.length; i++) {
      const msgEl = nodes[i];
      const clientId = msgEl.dataset?.messageId || '';
      const item = clientId ? conv.byClientId.get(clientId) : null;

      if (!item || !isWatched(item.awemeId, item.clientId)) {
        const stale = msgEl.querySelectorAll('.dy-cc-watched-badge');
        for (let j = 0; j < stale.length; j++) stale[j].remove();
        continue;
      }

      const host = findBadgeHost(msgEl);
      if (!host) continue;

      if (!checkedBadgeHosts.has(host)) {
        checkedBadgeHosts.add(host);
        try {
          if (getComputedStyle(host).position === 'static') {
            host.classList.add('dy-cc-watched-host');
          }
        } catch (_) {}
      }

      const expectedKey = `${item.awemeId || ''}|${item.clientId}`;
      const existingInMsg = msgEl.querySelectorAll('.dy-cc-watched-badge');
      let kept = null;

      for (let j = 0; j < existingInMsg.length; j++) {
        const b = existingInMsg[j];
        if (!kept && b.parentElement === host && b.dataset.dyWatchedKey === expectedKey) {
          kept = b;
        } else {
          b.remove();
        }
      }

      if (!kept) {
        const badge = document.createElement('span');
        badge.className = 'dy-cc-watched-badge';
        badge.dataset.dyWatchedKey = expectedKey;
        const hostW = host.offsetWidth;
        if (hostW > 0 && hostW < 105) {
          badge.classList.add('is-compact');
          badge.textContent = '✓';
        } else {
          badge.textContent = '✓ 已看';
        }
        host.appendChild(badge);
      }
    }
  }

  function scheduleBadgeSync(delayMs = 80) {
    if (document.hidden) {
      pendingImBadgeRefresh = true;
      return;
    }
    if (badgeSyncTimer) return;
    badgeSyncTimer = setTimeout(() => {
      badgeSyncTimer = 0;
      if (document.hidden) {
        pendingImBadgeRefresh = true;
        return;
      }
      refreshBadges();
    }, delayMs);
  }

  // Track last clicked IM card so queue & reply & photo-album tracking stay exact
  let lastClickedCard = null; // { clientId, awemeId, convId, ts }
  let activeQueueClientId = '';
  let pendingTargetSwitch = null; // { clientId, awemeId, ts }
  let lastUserSeekInputTs = 0;

  function detachImListObservers() {
    if (imListObserver) {
      imListObserver.disconnect();
      imListObserver = null;
    }
    if (observedImList && imListScrollHandler) {
      observedImList.removeEventListener('scroll', imListScrollHandler);
    }
    if (observedImList && imListClickHandler) {
      observedImList.removeEventListener('pointerdown', imListClickHandler, true);
    }
    observedImList = null;
    imListScrollHandler = null;
    imListClickHandler = null;
    pendingImBadgeRefresh = false;
  }

  function ensureImListAttached(listArg) {
    const list = listArg && listArg.isConnected ? listArg : getPrimaryListSafe();
    // Badge observer + scroll handler only while the watched badge is enabled
    const wantBadges = !!v2.getPref('watchedBadge');
    if (list === observedImList && !!imListObserver === (wantBadges && !!list)) return;

    detachImListObservers();
    if (!list) return;

    observedImList = list;
    attachImListClickHandler(list);
    if (!wantBadges) {
      removeBadgesInContainer(list);
      return;
    }
    imListObserver = new MutationObserver((mutations) => {
      if (document.hidden) {
        pendingImBadgeRefresh = true;
        return;
      }
      let relevant = false;
      for (let i = 0; i < mutations.length; i++) {
        const m = mutations[i];
        if (m.type === 'attributes') {
          relevant = true;
          break;
        }
        const t = m.target;
        if (t instanceof Element && t.classList.contains('dy-cc-watched-badge')) continue;
        if (!isOwnNodesOnlyMutation(m, 'dy-cc-watched-badge')) {
          relevant = true;
          break;
        }
      }
      if (relevant) {
        scheduleBadgeSync(90);
      }
    });
    imListObserver.observe(list, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['data-message-id'],
    });

    imListScrollHandler = () => {
      if (document.hidden) {
        pendingImBadgeRefresh = true;
        return;
      }
      scheduleBadgeSync(110);
    };
    list.addEventListener('scroll', imListScrollHandler, { passive: true });
    scheduleBadgeSync(40);
  }

  // Card click tracking feeds the queue / reply features regardless of the badge pref
  function attachImListClickHandler(list) {
    imListClickHandler = (e) => {
      // Primary button only: right-click (context menu), middle-click, or macOS Ctrl+Click must not retarget the queue
      if (e.button !== 0 || e.ctrlKey) return;
      const target = e.target;
      if (!(target instanceof Element)) return;
      if (v2.isInsideCompanionUi && v2.isInsideCompanionUi(target)) return;
      const msgEl = target.closest('[data-message-id]');
      if (!msgEl || !list.contains(msgEl)) return;
      const clientId = msgEl.dataset?.messageId || '';
      if (!clientId) return;
      const conv = getActiveConversationMedia();
      const item = conv.byClientId.get(clientId);
      if (!item) return;
      const clickedCard = target.closest(CARD_CLICK_SELECTORS.join(', '));
      if (!clickedCard) return;

      lastClickedCard = {
        clientId: item.clientId,
        awemeId: item.awemeId || '',
        convId: conv.convId,
        ts: Date.now(),
      };
      activeQueueClientId = item.clientId;
      pendingTargetSwitch = {
        clientId: item.clientId,
        awemeId: item.awemeId || '',
        ts: Date.now(),
      };
      cancelPendingAutoNext();
      setTimeout(() => {
        reconcilePlaybackTracking();
        syncDockAndQueueUi();
      }, 220);
    };
    list.addEventListener('pointerdown', imListClickHandler, true);
  }

  // =========================================================
  // Playback Tracking (Watched Detection + Auto-Next Trigger)
  // =========================================================

  const activeTrack = {
    video: null,
    key: '',
    awemeId: '',
    clientId: '',
    convId: '',
    msgType: 0,
    isModal: false,
    trueDuration: 0,
    accumulatedSec: 0,
    albumDwellSec: 0,
    lastMediaTime: 0,
    lastWallTs: 0,
    marked: false,
    resolvedAt: 0,
  };

  let autoAdvancedForKey = '';
  let autoNextTimer = 0;
  let autoNextTargetKey = '';
  let isSwitchingQueue = false;
  let watchedSuppressKey = ''; // track key the user explicitly un-marked (no auto re-mark)
  let lastDurProbeTs = 0;

  function resolveMatchedMediaItem(playbackCtx, conv) {
    if (!conv || !conv.mediaChronological.length) return null;

    const awemeId = playbackCtx.awemeId;
    // Without a playback awemeId, a remembered card only counts while an IM modal / album is open
    // (otherwise a stale click would "match" a video nobody is watching).
    const clientOnlyOk = !!(playbackCtx.isModal || playbackCtx.isPhotoAlbum);

    // 1. Exact clientId match from recent click or queue navigation
    if (activeQueueClientId) {
      const byActive = conv.byClientId.get(activeQueueClientId);
      if (byActive) {
        if (byActive.awemeId ? (!!awemeId && byActive.awemeId === awemeId) : clientOnlyOk) {
          return byActive;
        }
      }
    }

    if (
      lastClickedCard &&
      lastClickedCard.convId === conv.convId &&
      Date.now() - lastClickedCard.ts < 10 * 60 * 1000
    ) {
      const byClicked = conv.byClientId.get(lastClickedCard.clientId);
      if (byClicked) {
        if (byClicked.awemeId ? (!!awemeId && byClicked.awemeId === awemeId) : clientOnlyOk) {
          return byClicked;
        }
      }
    }

    // 2. Match by awemeId (prefer newest occurrence in conversation)
    if (awemeId) {
      const matches = conv.byAwemeId.get(awemeId);
      if (matches && matches.length > 0) {
        return matches[matches.length - 1];
      }
    }

    return null;
  }

  function resetActiveTrack(next) {
    if ((next.key || '') !== watchedSuppressKey) watchedSuppressKey = '';
    activeTrack.video = next.video || null;
    activeTrack.key = next.key || '';
    activeTrack.awemeId = next.awemeId || '';
    activeTrack.clientId = next.clientId || '';
    activeTrack.convId = next.convId || '';
    activeTrack.msgType = next.msgType || 0;
    activeTrack.isModal = !!next.isModal;
    activeTrack.trueDuration = next.trueDuration || 0;
    activeTrack.accumulatedSec = 0;
    activeTrack.albumDwellSec = 0;
    activeTrack.lastMediaTime = next.video ? (next.video.currentTime || 0) : 0;
    activeTrack.lastWallTs = performance.now();
    activeTrack.marked = !!(next.awemeId || next.clientId) && isWatched(next.awemeId, next.clientId);
    activeTrack.resolvedAt = performance.now();
  }

  function reconcilePlaybackTracking(snap) {
    const ctx = getActivePlaybackContext(snap);
    const conv = getActiveConversationMedia();
    const matched = resolveMatchedMediaItem(ctx, conv);

    if (!matched) {
      if (activeTrack.key) {
        resetActiveTrack({});
      }
      syncMediaSubscriptions();
      return null;
    }

    if (matched.clientId) {
      if (pendingTargetSwitch && Date.now() - pendingTargetSwitch.ts < 1500) {
        if (
          matched.clientId === pendingTargetSwitch.clientId ||
          (pendingTargetSwitch.awemeId && matched.awemeId === pendingTargetSwitch.awemeId)
        ) {
          activeQueueClientId = matched.clientId;
          pendingTargetSwitch = null;
        }
      } else {
        pendingTargetSwitch = null;
        activeQueueClientId = matched.clientId;
      }
    }

    const nextKey = `${conv.convId}|${matched.clientId}|${matched.awemeId || ''}|${ctx.isModal ? 1 : 0}`;
    const trueDur = ctx.video ? getTrueVideoDuration(ctx.video) : 0;

    if (nextKey !== activeTrack.key || ctx.video !== activeTrack.video) {
      cancelPendingAutoNext();
      resetActiveTrack({
        video: ctx.video,
        key: nextKey,
        awemeId: matched.awemeId || ctx.awemeId || '',
        clientId: matched.clientId,
        convId: conv.convId,
        msgType: matched.type,
        isModal: ctx.isModal,
        trueDuration: trueDur,
      });
    } else {
      if (trueDur > 0 && activeTrack.trueDuration <= 0) {
        activeTrack.trueDuration = trueDur;
      }
      activeTrack.resolvedAt = performance.now();
      activeTrack.marked = isWatched(activeTrack.awemeId, activeTrack.clientId);
    }

    syncMediaSubscriptions();
    return matched;
  }

  function getEffectiveWatchedThreshold(durationSec) {
    const prefSec = Math.max(0.5, Number(v2.getPref('watchedThresholdSec')) || 2.5);
    if (durationSec > 0 && durationSec < 4) {
      return Math.max(0.4, Math.min(prefSec, durationSec * 0.6));
    }
    if (durationSec > 0 && prefSec > durationSec * 0.85) {
      return Math.max(0.5, durationSec * 0.85);
    }
    return prefSec;
  }

  function maybeMarkActiveWatched(forceFromEnd = false) {
    if (!v2.getPref('watchedBadge')) return;
    if (activeTrack.marked) return;
    if (activeTrack.key && activeTrack.key === watchedSuppressKey) return;
    if (!activeTrack.awemeId && !activeTrack.clientId) return;

    const threshold = getEffectiveWatchedThreshold(activeTrack.trueDuration);
    if (activeTrack.accumulatedSec >= threshold || (forceFromEnd && activeTrack.accumulatedSec >= 0.4)) {
      activeTrack.marked = true;
      markWatched({
        awemeId: activeTrack.awemeId,
        clientId: activeTrack.clientId,
        convId: activeTrack.convId,
      });
    }
  }

  // Zero-layout-thrash media event listeners (capture phase)
  function onDocumentMediaPlay(e) {
    const v = e.target;
    if (!(v instanceof HTMLVideoElement)) return;
    const snap = v2.bus.getSnapshot({ force: true, reason: 'chat-video-play' });
    reconcilePlaybackTracking(snap);
    syncDockAndQueueUi(snap);
  }

  function onDocumentMediaTimeUpdate(e) {
    const v = e.target;
    if (!(v instanceof HTMLVideoElement)) return;

    const now = performance.now();
    if (v !== activeTrack.video) {
      if (now - activeTrack.resolvedAt > 650) {
        reconcilePlaybackTracking();
      }
      if (v !== activeTrack.video) return;
    }

    if (document.hidden) {
      activeTrack.lastWallTs = now;
      activeTrack.lastMediaTime = v.currentTime || 0;
      return;
    }

    const curTime = v.currentTime || 0;
    const prevTime = activeTrack.lastMediaTime;
    const wallDt = Math.max(0, Math.min(1.0, (now - activeTrack.lastWallTs) / 1000));
    activeTrack.lastWallTs = now;

    if (activeTrack.trueDuration <= 0) {
      if (Number.isFinite(v.duration) && v.duration > 0) {
        activeTrack.trueDuration = v.duration;
      } else if (now - lastDurProbeTs > 1000) {
        lastDurProbeTs = now;
        activeTrack.trueDuration = getTrueVideoDuration(v);
      }
    }

    const mediaDt = curTime - prevTime;
    const maxMediaDt = Math.max(1.5, (v.playbackRate || 1) * 1.2);
    if (!v.paused && !v.ended && v.readyState >= 2) {
      if (mediaDt > 0 && mediaDt <= maxMediaDt) {
        activeTrack.accumulatedSec += wallDt > 0 ? wallDt : mediaDt;
      } else if (mediaDt < -0.5 && prevTime > 0.5) {
        // Video looped back to start
        activeTrack.accumulatedSec += wallDt;
      }
    }

    activeTrack.lastMediaTime = curTime;
    maybeMarkActiveWatched(false);

    // Feature 2: Auto-next detection for looping / near-end modal videos
    if (
      activeTrack.isModal &&
      !v.paused &&
      v2.getPref('friendQueueEnabled') &&
      v2.getPref('friendQueueAutoNext') &&
      activeTrack.key &&
      autoAdvancedForKey !== activeTrack.key &&
      !autoNextTimer &&
      !isSwitchingQueue
    ) {
      const dur = activeTrack.trueDuration;
      const recentManualScrub = performance.now() - lastUserSeekInputTs < 1100;
      const rate = Number.isFinite(v.playbackRate) && v.playbackRate > 0 ? v.playbackRate : 1;
      const nearEndWindow = Math.max(0.35, Math.min(1.5, rate * 0.42));
      const nearEnd = dur >= 1.2 && curTime >= dur - nearEndWindow && activeTrack.accumulatedSec >= 0.6;
      const wrappedBack =
        !recentManualScrub &&
        dur >= 1.2 &&
        prevTime >= Math.max(0.8, dur * 0.8) &&
        curTime < 1.5 &&
        activeTrack.accumulatedSec >= 0.8;
      if (nearEnd || wrappedBack) {
        scheduleFriendAutoNext(activeTrack.key);
      }
    }
  }

  function onDocumentMediaEnded(e) {
    const v = e.target;
    if (!(v instanceof HTMLVideoElement)) return;
    if (v !== activeTrack.video) {
      reconcilePlaybackTracking();
      if (v !== activeTrack.video) return;
    }

    maybeMarkActiveWatched(true);

    if (
      activeTrack.isModal &&
      v2.getPref('friendQueueEnabled') &&
      v2.getPref('friendQueueAutoNext') &&
      activeTrack.key &&
      autoAdvancedForKey !== activeTrack.key &&
      !autoNextTimer &&
      !isSwitchingQueue &&
      (v.currentTime || 0) > 0.3
    ) {
      scheduleFriendAutoNext(activeTrack.key);
    }
  }

  // Photo album (type 77) dwell timer (runs on the shared bus tick when modal is open)
  function tickPhotoAlbumDwell(dtSec) {
    if (document.hidden || dtSec <= 0) return;
    if (!activeTrack.isModal) return;
    if (!activeTrack.awemeId && !activeTrack.clientId) return;

    const isPhotoAlbum = activeTrack.msgType === 77 || !activeTrack.video;
    if (!isPhotoAlbum) return;

    const hasActivelyPlayingVideo = !!(
      activeTrack.video &&
      !activeTrack.video.paused &&
      !activeTrack.video.ended &&
      activeTrack.video.readyState >= 2
    );

    // 1. Watched tracking dwell (avoid double-counting when playing BGM video already ticks timeupdate)
    if (!activeTrack.marked && !hasActivelyPlayingVideo) {
      activeTrack.accumulatedSec += dtSec;
      maybeMarkActiveWatched(false);
    }

    // 2. Friend-queue auto-next for type: 77 photo albums (dwell >= Math.max(5, watchedThresholdSec + 3) sec)
    if (
      activeTrack.msgType === 77 &&
      activeTrack.key &&
      autoAdvancedForKey !== activeTrack.key &&
      !autoNextTimer &&
      !isSwitchingQueue &&
      canAutoAdvanceInModal()
    ) {
      const isPaused = !!(activeTrack.video && activeTrack.video.paused && !activeTrack.video.ended);
      if (!isPaused) {
        activeTrack.albumDwellSec += dtSec;
        const prefThreshold = Math.max(0.5, Number(v2.getPref('watchedThresholdSec')) || 2.5);
        const autoNextDwellSec = Math.max(5, prefThreshold + 3);
        if (activeTrack.albumDwellSec >= autoNextDwellSec) {
          scheduleFriendAutoNext(activeTrack.key);
        }
      }
    }
  }

  // =========================================================
  // Feature 2: Friend Video Queue & Auto-Next
  // =========================================================

  function getQueue(playbackCtxArg) {
    const conv = getActiveConversationMedia();
    const direction = v2.getPref('friendQueueDirection') === 'down' ? 'down' : 'up';
    const items =
      direction === 'up'
        ? conv.mediaChronological.slice().reverse()
        : conv.mediaChronological.slice();

    const playbackCtx = playbackCtxArg || getActivePlaybackContext();
    const matched = resolveMatchedMediaItem(playbackCtx, conv);
    let currentIndex = -1;
    if (matched) {
      currentIndex = items.findIndex((it) => it.clientId === matched.clientId);
      if (currentIndex < 0 && matched.awemeId) {
        currentIndex = items.findIndex((it) => it.awemeId === matched.awemeId);
      }
    }

    let watchedCount = 0;
    for (let i = 0; i < items.length; i++) {
      if (isWatched(items[i].awemeId, items[i].clientId)) watchedCount++;
    }

    return {
      convId: conv.convId,
      opponentName: conv.opponentName,
      direction,
      items,
      currentIndex,
      currentItem: currentIndex >= 0 ? items[currentIndex] : null,
      watchedCount,
      unwatchedCount: Math.max(0, items.length - watchedCount),
      total: items.length,
      isModal: playbackCtx.isModal,
      activeAwemeId: playbackCtx.awemeId,
    };
  }

  function cancelPendingAutoNext() {
    if (autoNextTimer) {
      clearTimeout(autoNextTimer);
      autoNextTimer = 0;
      autoNextTargetKey = '';
      v2.hideHudToast?.('dy-cc-friend-autonext');
    }
  }

  function canAutoAdvanceInModal() {
    const modalRoot = getModalContainer();
    if (!modalRoot) return false;
    if (!v2.getPref('friendQueueEnabled') || !v2.getPref('friendQueueAutoNext')) return false;
    if (document.hidden) return false;
    if (v2.isTypingElement && v2.isTypingElement()) return false;
    const sharedTypingTs =
      typeof v2.getLastTypingActivityTs === 'function' ? Number(v2.getLastTypingActivityTs()) || 0 : 0;
    if (sharedTypingTs > 0 && Date.now() - sharedTypingTs < 3500) return false;
    if (v2.isSettingsOpen && v2.isSettingsOpen()) return false;
    if (isForwardPopoverOpen() || isForwarding) return false;
    if (isCommentDrawerOpen(modalRoot)) return false;
    return true;
  }

  function scheduleFriendAutoNext(trackKey) {
    if (!canAutoAdvanceInModal()) return;

    const q = getQueue();
    if (!q.items.length || q.currentIndex < 0) return;

    const nextIdx = q.currentIndex + 1;
    if (nextIdx >= q.items.length) {
      autoAdvancedForKey = trackKey;
      v2.showHudToast('已看完该好友队列最后一条视频', {
        id: 'dy-cc-friend-autonext',
        duration: 2400,
        tone: 'success',
      });
      return;
    }

    const nextItem = q.items[nextIdx];
    autoAdvancedForKey = trackKey;
    autoNextTargetKey = trackKey;

    const sub = nextItem.title
      ? `${nextIdx + 1}/${q.items.length} · ${truncateText(nextItem.title, 22)}`
      : `${nextIdx + 1}/${q.items.length}`;

    v2.showHudToast('即将切下一条好友视频', {
      id: 'dy-cc-friend-autonext',
      subtext: sub,
      duration: 1500,
      tone: 'accent',
      actions: [
        {
          label: '取消',
          onClick: () => {
            cancelPendingAutoNext();
            v2.showCornerHud?.('已取消自动连播下一条', 1100);
          },
        },
      ],
    });

    autoNextTimer = setTimeout(() => {
      autoNextTimer = 0;
      // The countdown toast must not outlive the timer (its "取消" would be a no-op)
      v2.hideHudToast?.('dy-cc-friend-autonext');
      if (autoNextTargetKey !== activeTrack.key) {
        autoNextTargetKey = '';
        return;
      }
      autoNextTargetKey = '';
      if (!canAutoAdvanceInModal()) {
        // Blocked by a transient state (typing, comments, popover): allow a later retry for this video
        if (autoAdvancedForKey === trackKey) autoAdvancedForKey = '';
        return;
      }
      playQueueItem(nextItem, { fromAutoNext: true });
    }, 1150);
  }

  async function playQueueItem(item, opts = {}) {
    if (!item || isSwitchingQueue) return false;
    cancelPendingAutoNext();

    const list = getPrimaryListSafe();
    if (!list) {
      v2.showHudToast('未找到好友私信消息列表，请先打开聊天面板', { tone: 'warn', duration: 2400 });
      return false;
    }

    isSwitchingQueue = true;
    try {
      const anchorQuery = { clientId: item.clientId, serverId: item.serverId };
      let msgEl = API.findMessageElementInDom ? API.findMessageElementInDom(list, anchorQuery) : null;

      // Ensure message is mounted and inside viewport (virtualized off-screen -> scrollToMessageId / revealRow)
      let needsScroll = !msgEl;
      if (msgEl) {
        const lr = list.getBoundingClientRect();
        const er = msgEl.getBoundingClientRect();
        if (er.height <= 0 || er.bottom < lr.top + 16 || er.top > lr.bottom - 16) {
          needsScroll = true;
        }
      }

      if (needsScroll) {
        if (typeof API.scrollToMessageId === 'function' && item.clientId) {
          msgEl = await API.scrollToMessageId(item.clientId, {
            serverId: item.serverId,
            silent: true,
            viewportOffsetTop: 180,
          });
        } else {
          const { syProps } = API.getInternals ? API.getInternals(list) : {};
          if (syProps && typeof syProps.revealRow === 'function' && item.clientId) {
            syProps.revealRow(item.clientId);
            await waitMs(180);
            msgEl = API.findMessageElementInDom ? API.findMessageElementInDom(list, anchorQuery) : null;
          }
        }
      }

      if (!msgEl || !msgEl.isConnected) {
        v2.showHudToast('未能定位到目标好友视频消息', { tone: 'warn', duration: 2200 });
        return false;
      }

      // Sync content.js anchor (respecting pinned anchor) so scroll position stays rock-solid
      try {
        const ctrl = API.getController ? API.getController() : null;
        if (ctrl && typeof API.extractAnchorFromElement === 'function') {
          const captured = API.extractAnchorFromElement(list, msgEl, 'interact', false);
          if (captured) {
            ctrl.lastStableDist = captured.distFromBottom;
            ctrl.lastStableAnchor = captured;
            const existing = ctrl.getAnchor ? ctrl.getAnchor() : null;
            if (!existing || !existing.pinned) {
              ctrl.setAnchor?.(captured);
            }
          }
        }
      } catch (_) {}

      API.flashHighlight?.(msgEl);

      let clickTarget = null;
      for (let i = 0; i < CARD_CLICK_SELECTORS.length; i++) {
        const el = msgEl.querySelector(CARD_CLICK_SELECTORS[i]);
        if (el) {
          clickTarget = el;
          break;
        }
      }
      if (!clickTarget) clickTarget = msgEl;

      const conv = getActiveConversationMedia();
      const prevAweme = getActivePlaybackContext().awemeId;

      activeQueueClientId = item.clientId;
      pendingTargetSwitch = {
        clientId: item.clientId,
        awemeId: item.awemeId || '',
        ts: Date.now(),
      };
      lastClickedCard = {
        clientId: item.clientId,
        awemeId: item.awemeId || '',
        convId: conv.convId,
        ts: Date.now(),
      };
      autoAdvancedForKey = '';

      clickTarget.click();

      // Verify switch; one fallback full mouse sequence if needed
      if (item.awemeId && item.awemeId !== prevAweme) {
        await waitMs(380);
        const afterAweme = getActivePlaybackContext({ force: true, reason: 'chat-video-verify' }).awemeId;
        if (afterAweme !== item.awemeId && clickTarget.isConnected) {
          clickTarget.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, view: window }));
          clickTarget.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true, view: window }));
          clickTarget.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, view: window }));
        }
      } else {
        await waitMs(160);
      }

      reconcilePlaybackTracking();
      syncDockAndQueueUi();

      const q = getQueue();
      const idxText = q.currentIndex >= 0 ? `${q.currentIndex + 1}/${q.total}` : `${q.total}`;
      const titlePart = item.title ? ` · ${truncateText(item.title, 16)}` : '';
      v2.showCornerHud?.(
        `${opts.fromAutoNext ? '自动连播' : '好友视频'} ${idxText}${titlePart}`,
        1400
      );
      return true;
    } finally {
      isSwitchingQueue = false;
    }
  }

  async function playNext() {
    if (!v2.getPref('friendQueueEnabled')) return false;
    const q = getQueue();
    if (!q.items.length) {
      v2.showHudToast('当前会话没有可连播的好友视频', { duration: 2000 });
      return false;
    }
    let targetIdx;
    if (q.currentIndex < 0) {
      const firstUnwatched = q.items.findIndex((it) => !isWatched(it.awemeId, it.clientId));
      targetIdx = firstUnwatched >= 0 ? firstUnwatched : 0;
    } else {
      targetIdx = q.currentIndex + 1;
    }
    if (targetIdx >= q.items.length) {
      v2.showCornerHud?.('已是队列最后一条', 1200);
      return false;
    }
    return playQueueItem(q.items[targetIdx]);
  }

  async function playPrev() {
    if (!v2.getPref('friendQueueEnabled')) return false;
    const q = getQueue();
    if (!q.items.length) {
      v2.showHudToast('当前会话没有可切换的好友视频', { duration: 2000 });
      return false;
    }
    if (q.currentIndex <= 0) {
      v2.showCornerHud?.('已是队列第一条', 1200);
      return false;
    }
    return playQueueItem(q.items[q.currentIndex - 1]);
  }

  async function playItem(indexOrClientId) {
    const q = getQueue();
    let target = null;
    if (typeof indexOrClientId === 'number') {
      target = q.items[indexOrClientId] || null;
    } else if (typeof indexOrClientId === 'string') {
      target = q.items.find((it) => it.clientId === indexOrClientId || it.awemeId === indexOrClientId) || null;
    }
    if (!target) return false;
    return playQueueItem(target);
  }

  function getTopDockElement() {
    const el = v2.dock.getElement('top');
    return el && el.isConnected ? el : null;
  }

  function findQuickForwardDockButton() {
    const btn = v2.dock.getButtonElement('chat-quick-forward');
    return btn && btn.isConnected ? btn : null;
  }

  function createSafeIcon(name, size = 12) {
    return v2.createIcon(name, size);
  }

  // Queue Bar DOM (mounted into v2.dock top-bar slot 'friend-queue')
  let queueUi = null;
  let queueSlotMounted = false;
  const queueRenderCache = {
    counterText: '',
    counterTitle: '',
    counterWatched: null,
    prevDisabled: null,
    nextDisabled: null,
    autoOn: null,
    dir: '',
  };

  function ensureQueueBarUi() {
    if (queueUi) return queueUi;

    const bar = document.createElement('div');
    bar.className = 'dy-cc-queue-bar dy-cc-queue-pills is-dock-top';

    const navPill = document.createElement('div');
    navPill.className = 'dy-cc-queue-nav-pill';

    const prevBtn = document.createElement('button');
    prevBtn.type = 'button';
    prevBtn.className = 'dy-cc-queue-btn';
    prevBtn.title = `上一条好友视频 (${ALT_KEY_LABEL}↑)`;
    prevBtn.setAttribute('aria-label', '上一条好友视频');
    prevBtn.append(createSafeIcon('prev', 12), document.createTextNode('上一条'));
    prevBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      playPrev();
    });

    const counterBtn = document.createElement('button');
    counterBtn.type = 'button';
    counterBtn.className = 'dy-cc-queue-counter-btn';
    counterBtn.title = '点击切换当前视频「已看」状态 · Shift+点击清除本会话全部已看';
    counterBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (e.shiftKey) {
        const count = clearWatchedForCurrentConv();
        v2.showHudToast(
          count > 0 ? `已清除当前会话 ${count} 条已看标记` : '当前会话暂无已看标记',
          { duration: 2200, tone: count > 0 ? 'success' : 'default' }
        );
        return;
      }
      const q = getQueue();
      const cur = q.currentItem;
      if (!cur) return;
      const nowWatched = toggleWatched(cur.awemeId, cur.clientId);
      activeTrack.marked = nowWatched;
      v2.showHudToast(nowWatched ? '已标记为「已看」' : '已取消「已看」标记', {
        duration: 2400,
        tone: nowWatched ? 'success' : 'default',
        actions: [
          {
            label: '清空本会话已看',
            onClick: () => {
              const removed = clearWatchedForCurrentConv();
              v2.showHudToast(
                removed > 0 ? `已清除当前会话 ${removed} 条已看标记` : '当前会话暂无已看标记',
                { duration: 2000 }
              );
            },
          },
        ],
      });
    });

    const nextBtn = document.createElement('button');
    nextBtn.type = 'button';
    nextBtn.className = 'dy-cc-queue-btn';
    nextBtn.title = `下一条好友视频 (${ALT_KEY_LABEL}↓)`;
    nextBtn.setAttribute('aria-label', '下一条好友视频');
    nextBtn.append(document.createTextNode('下一条'), createSafeIcon('next', 12));
    nextBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      playNext();
    });

    navPill.append(prevBtn, counterBtn, nextBtn);

    const autoBtn = document.createElement('button');
    autoBtn.type = 'button';
    autoBtn.className = 'dy-cc-queue-btn dy-cc-queue-pill';
    autoBtn.append(createSafeIcon('skip', 12), document.createTextNode('连播'));
    autoBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      const nextVal = !v2.getPref('friendQueueAutoNext');
      v2.setPref('friendQueueAutoNext', nextVal);
      if (!nextVal) cancelPendingAutoNext();
      v2.showCornerHud?.(nextVal ? '好友视频自动连播：开' : '好友视频自动连播：关', 1200);
    });

    const dirBtn = document.createElement('button');
    dirBtn.type = 'button';
    dirBtn.className = 'dy-cc-queue-btn dy-cc-queue-pill is-dir';
    dirBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      const cur = v2.getPref('friendQueueDirection') === 'down' ? 'down' : 'up';
      const nextDir = cur === 'up' ? 'down' : 'up';
      v2.setPref('friendQueueDirection', nextDir);
      v2.showCornerHud?.(
        nextDir === 'up' ? '队列方向：↑从下往上（新→旧）' : '队列方向：↓从上往下（旧→新）',
        1300
      );
    });

    bar.append(navPill, autoBtn, dirBtn);
    for (const btn of [prevBtn, counterBtn, nextBtn, autoBtn, dirBtn]) {
      btn.addEventListener('mousedown', preventFocusSteal);
    }
    queueUi = { bar, prevBtn, counterBtn, nextBtn, autoBtn, dirBtn };
    return queueUi;
  }

  // =========================================================
  // Feature 3: Direct Quote-Reply to Current Video
  // =========================================================

  function replyCurrent() {
    if (!v2.getPref('quickReplyCurrent')) {
      v2.showHudToast('「回复此视频」已在设置中关闭', { duration: 2000 });
      return false;
    }

    const list = getPrimaryListSafe();
    if (!list) {
      v2.showHudToast('请先在右侧打开对应好友的私信聊天窗口', { tone: 'warn', duration: 2600 });
      return false;
    }

    const conv = getActiveConversationMedia();
    const playbackCtx = getActivePlaybackContext();
    const matched = resolveMatchedMediaItem(playbackCtx, conv);

    if (!matched || !matched.message) {
      v2.showHudToast('当前视频不在当前好友的聊天记录中', {
        subtext: '仅支持引用回复当前已打开好友会话里分享的视频/图集/评论',
        tone: 'warn',
        duration: 2800,
      });
      return false;
    }

    if (typeof API.replyToMessageInFloat !== 'function') {
      v2.showHudToast('悬浮窗回复组件尚未就绪', { tone: 'warn', duration: 2200 });
      return false;
    }

    const opName = conv.opponentName || API.getOpponentMeta?.(list)?.name || '对方';
    const ok = API.replyToMessageInFloat(matched.message, opName);
    if (ok) {
      v2.showCornerHud?.(`已引用当前${matched.kind}，可直接输入回复`, 1300);
    }
    return !!ok;
  }

  // =========================================================
  // Feature 5: Quick Forward to Pinned / Recent Friends
  // =========================================================

  let discoveredDouyinPinned = []; // Array<{ convId, name, avatar, isDouyinPinned: true }>
  let forwardPopEl = null;
  let forwardPopContext = null; // { source: 'video'|'comment', shareEl?, anchorEl? }
  let isForwarding = false;

  const TIME_LIKE_RE = /^(\d{1,2}:\d{2}|昨天|前天|刚刚|\d+分钟前|\d+小时前|\d{1,2}-\d{1,2}|\d{4}-\d{1,2}-\d{1,2}|\d+天前|星期[一二三四五六日天]|周[一二三四五六日天])$/;

  function extractNameFromConversationItem(el) {
    // 1. React fiber conversation metadata
    if (typeof API.getReactFiber === 'function') {
      try {
        let f = API.getReactFiber(el);
        for (let step = 0; step < 12 && f; step++, f = f.return) {
          const p = f.memoizedProps;
          const conv = p?.conversation || p?.data?.conversation || p?.item?.conversation;
          const user = p?.userProfile || p?.user || p?.opponentUserProfile || conv?.toParticipant;
          const isStick = Boolean(
            conv?.isStickOnTop ||
              p?.isStickOnTop ||
              el.classList.contains('conversationConversationItemisStickOnTop') ||
              /\bisStickOnTop\b/i.test(el.className || '')
          );
          const convId = typeof conv?.id === 'string' ? conv.id : '';
          const fiberName = normalizeText(
            user?.remark_name ||
              user?.remarkName ||
              user?.nickname ||
              conv?.name ||
              conv?.title ||
              p?.name ||
              p?.nickname ||
              ''
          );
          const fiberAvatar =
            getFirstUrl(user?.avatar_thumb) ||
            getFirstUrl(user?.avatarThumb) ||
            getFirstUrl(conv?.avatar) ||
            '';
          if (convId || fiberName || conv?.isStickOnTop !== undefined) {
            return { convId, name: fiberName, avatar: fiberAvatar, isStickOnTop: isStick };
          }
        }
      } catch (_) {}
    }

    const isStick =
      el.classList.contains('conversationConversationItemisStickOnTop') ||
      /\bisStickOnTop\b/i.test(el.className || '');
    return { convId: '', name: '', avatar: '', isStickOnTop: isStick };
  }

  function extractDomFallbackFriendInfo(el) {
    const img = el.querySelector('img');
    const avatar = img && /^https?:\/\//i.test(img.src || '') ? img.src : '';
    let name = '';
    const lines = (el.innerText || '')
      .split('\n')
      .map((s) => normalizeText(s))
      .filter(Boolean);
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (line.length > 36) continue;
      if (/^\d+$/.test(line)) continue;
      if (TIME_LIKE_RE.test(line)) continue;
      if (/^\[.+\]$/.test(line)) continue;
      name = line;
      break;
    }
    return { name, avatar };
  }

  function isRealConvId(convId) {
    return typeof convId === 'string' && convId.length > 0 && convId !== 'default' && !convId.startsWith('name:');
  }

  let lastDiscoveredPinnedSig = '';
  let chatVideoReady = false;

  function scanDouyinPinnedFriends(opts = {}) {
    const items = document.querySelectorAll('[data-e2e="conversation-item"]');
    if (!items.length) return discoveredDouyinPinned;

    const found = [];
    const seen = new Set();

    for (let i = 0; i < items.length; i++) {
      const el = items[i];
      const hasStickClass =
        el.classList.contains('conversationConversationItemisStickOnTop') ||
        /\bisStickOnTop\b/i.test(el.className || '');
      const fiberInfo = extractNameFromConversationItem(el);
      if (!hasStickClass && !fiberInfo.isStickOnTop) continue;

      const domInfo = (!fiberInfo.name || !fiberInfo.avatar) ? extractDomFallbackFriendInfo(el) : { name: '', avatar: '' };
      const name = fiberInfo.name || domInfo.name;
      if (!name || GENERIC_NAMES.has(name)) continue;
      const convId = isRealConvId(fiberInfo.convId) ? fiberInfo.convId : `name:${name}`;
      const key = isRealConvId(convId) ? `id:${convId}` : `name:${name}`;
      if (seen.has(key)) continue;
      seen.add(key);

      found.push({
        convId,
        name: name.slice(0, 40),
        avatar: fiberInfo.avatar || domInfo.avatar || '',
        isDouyinPinned: true,
      });
    }

    if (found.length > 0 || document.querySelector('[data-e2e="im-dialog"] [data-e2e="conversation-item"]')) {
      discoveredDouyinPinned = found;
      const sig = found.map((f) => `${f.convId}\0${f.name}`).join('\n');
      if (sig !== lastDiscoveredPinnedSig) {
        lastDiscoveredPinnedSig = sig;
        if (!opts.silent && chatVideoReady) {
          syncAllCommentForwardChipLabels(getDefaultPinnedForwardFriend({ skipScan: true }));
          syncDockAndQueueUi();
        }
      }
    }
    return discoveredDouyinPinned;
  }

  function getMergedFriendsList() {
    scanDouyinPinnedFriends();

    const userPinned = v2.getPinnedFriends ? v2.getPinnedFriends() : [];
    const recent = v2.getRecentFriends ? v2.getRecentFriends() : [];
    const currentConv = API.getCurrentConversationMeta ? API.getCurrentConversationMeta() : null;

    const out = [];
    const byConvId = new Map();
    const byName = new Map();

    const mergeFlags = (existing, f, flags) => {
      if (!existing.avatar && f.avatar) existing.avatar = f.avatar;
      if (!isRealConvId(existing.convId) && isRealConvId(f.convId)) {
        existing.convId = f.convId;
        byConvId.set(f.convId, existing);
      }
      if (flags.isUserPinned) existing.isUserPinned = true;
      if (flags.isDouyinPinned) existing.isDouyinPinned = true;
      if (flags.isCurrent) existing.isCurrent = true;
    };

    const pushFriend = (f, flags) => {
      if (!f || !f.name || GENERIC_NAMES.has(f.name)) return;
      const cleanName = normalizeText(f.name).slice(0, 40);
      if (!cleanName) return;

      const hasRealId = isRealConvId(f.convId);
      if (hasRealId) {
        const existingById = byConvId.get(f.convId);
        if (existingById) {
          mergeFlags(existingById, f, flags);
          return;
        }
        const sameNameList = byName.get(cleanName);
        if (sameNameList) {
          const fallbackEntry = sameNameList.find((e) => !isRealConvId(e.convId));
          if (fallbackEntry) {
            mergeFlags(fallbackEntry, f, flags);
            return;
          }
        }
      } else {
        const sameNameList = byName.get(cleanName);
        if (sameNameList && sameNameList.length > 0) {
          mergeFlags(sameNameList[0], f, flags);
          return;
        }
      }

      const entry = {
        convId: hasRealId ? f.convId : `name:${cleanName}`,
        name: cleanName,
        avatar: f.avatar || '',
        isUserPinned: !!flags.isUserPinned,
        isDouyinPinned: !!flags.isDouyinPinned,
        isCurrent: !!flags.isCurrent,
      };
      if (hasRealId) byConvId.set(entry.convId, entry);
      let list = byName.get(cleanName);
      if (!list) {
        list = [];
        byName.set(cleanName, list);
      }
      list.push(entry);
      out.push(entry);
    };

    for (let i = 0; i < userPinned.length; i++) pushFriend(userPinned[i], { isUserPinned: true });
    for (let i = 0; i < discoveredDouyinPinned.length; i++) pushFriend(discoveredDouyinPinned[i], { isDouyinPinned: true });
    if (currentConv) pushFriend(currentConv, { isCurrent: true });
    for (let i = 0; i < recent.length; i++) pushFriend(recent[i], {});

    return out;
  }

  function shortFriendName(name, maxLen = 4) {
    return truncateText(name, maxLen);
  }

  function getDefaultPinnedForwardFriend(opts = {}) {
    const userPinned = v2.getPinnedFriends ? v2.getPinnedFriends() : [];
    if (userPinned.length > 0 && userPinned[0] && userPinned[0].name) {
      return userPinned[0];
    }
    const list = opts.skipScan ? discoveredDouyinPinned : scanDouyinPinnedFriends({ silent: true });
    if (Array.isArray(list)) {
      for (let i = 0; i < list.length; i++) {
        const f = list[i];
        if (f && f.name && (f.isDouyinPinned === true || f.isPinned === true)) {
          return f;
        }
      }
    }
    return null;
  }

  function extractCommentContainerText(container, actionBar, shareEl) {
    if (!container) return '';
    const safeBar = actionBar && actionBar !== container ? actionBar : null;
    const parts = [];
    const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT, {
      acceptNode(textNode) {
        const p = textNode.parentElement;
        if (!p) return NodeFilter.FILTER_REJECT;
        if (safeBar && (p === safeBar || safeBar.contains(p))) return NodeFilter.FILTER_REJECT;
        if (shareEl && (p === shareEl || shareEl.contains(p))) return NodeFilter.FILTER_REJECT;
        if (p.closest('button, svg, .dy-cc-comment-forward-btn, [data-inuser]')) {
          return NodeFilter.FILTER_REJECT;
        }
        return NodeFilter.FILTER_ACCEPT;
      },
    });
    let n = walker.nextNode();
    while (n) {
      const t = normalizeText(n.nodeValue);
      if (t) parts.push(t);
      n = walker.nextNode();
    }
    return normalizeText(parts.join(' ')).slice(0, 300);
  }

  function findCommentContainerForShareEl(shareEl) {
    if (!shareEl || !shareEl.isConnected) return { container: null, actionBar: null };
    const listRoot = observedCommentList || shareEl.closest('[data-e2e="comment-list"]') || document.body;

    // 1. Locate enclosing action bar (height <= 92 containing '回复' and '分享')
    let actionBar = null;
    let cur = shareEl.parentElement;
    for (let d = 1; d <= 6 && cur && cur !== listRoot && cur !== document.body; d++, cur = cur.parentElement) {
      if (cur.matches('[data-e2e="comment-item"], [data-comment-id]')) break;
      const br = cur.getBoundingClientRect();
      if (br.height > 0 && br.height <= 92) {
        const t = normalizeText(cur.textContent);
        if (t.includes('回复') && t.includes('分享')) {
          actionBar = cur;
          break;
        }
      }
    }

    // 2. Prefer explicit [data-comment-id] / [data-e2e="comment-item"]
    const explicit = shareEl.closest('[data-comment-id], [data-e2e="comment-item"]');
    if (explicit && explicit !== listRoot) {
      // When a parent comment-item wraps nested sub-replies, narrow to the sub-reply container if present
      let tight = (actionBar || shareEl).parentElement;
      while (tight && tight !== explicit && explicit.contains(tight)) {
        const txt = extractCommentContainerText(tight, actionBar, shareEl);
        if (txt.length >= 2) {
          if (tight.hasAttribute('data-comment-id')) {
            return { container: tight, actionBar };
          }
          if (explicit.querySelectorAll('.dy-cc-comment-forward-btn').length > 1) {
            return { container: tight, actionBar };
          }
          break;
        }
        tight = tight.parentElement;
      }
      return { container: explicit, actionBar };
    }

    // 3. Fallback when attributes are absent: climb until non-action comment text is found
    let node = (actionBar || shareEl).parentElement;
    for (let d = 0; d < 6 && node && node !== listRoot && node !== document.body; d++, node = node.parentElement) {
      const txt = extractCommentContainerText(node, actionBar, shareEl);
      if (txt.length >= 2) {
        return { container: node, actionBar };
      }
    }
    return { container: (actionBar || shareEl).parentElement || shareEl, actionBar };
  }

  function computeCommentFingerprint(shareEl) {
    if (!shareEl || !shareEl.isConnected) return '';
    const { container, actionBar } = findCommentContainerForShareEl(shareEl);
    if (!container) return '';
    const cidEl =
      (container.hasAttribute('data-comment-id') ? container : null) ||
      shareEl.closest('[data-comment-id]') ||
      container.closest('[data-comment-id]');
    const commentId = cidEl ? (cidEl.getAttribute('data-comment-id') || '').trim() : '';
    const text = extractCommentContainerText(container, actionBar, shareEl);
    if (!commentId && !text) return '';
    return `${commentId}||${text}`;
  }

  function isForwardTargetStillValid(ctx) {
    if (!ctx) return true;
    const activeCtx = getActivePlaybackContext({ force: true, reason: 'verify-forward-target' });
    const curAwemeId = activeCtx.awemeId || '';
    if (ctx.awemeId && curAwemeId !== ctx.awemeId) {
      return false;
    }
    if (ctx.source === 'comment') {
      if (!ctx.shareEl || !ctx.shareEl.isConnected) return false;
      const sr = ctx.shareEl.getBoundingClientRect();
      if (sr.width <= 0 || sr.height <= 0) return false;
      if (ctx.commentFingerprint) {
        const nowFp = computeCommentFingerprint(ctx.shareEl);
        if (!nowFp || nowFp !== ctx.commentFingerprint) return false;
      }
      return true;
    }
    if (!ctx.awemeId && ctx.videoEl && activeCtx.video && activeCtx.video !== ctx.videoEl) {
      return false;
    }
    return true;
  }

  function getForwardPopoverMountRoot() {
    return (
      (typeof v2.getUiMountRoot === 'function' ? v2.getUiMountRoot() : null) ||
      document.fullscreenElement ||
      document.body ||
      document.documentElement
    );
  }

  function isForwardPopoverOpen() {
    return !!(forwardPopEl && forwardPopEl.isConnected);
  }

  function closeForwardPopover() {
    if (forwardPopEl) {
      forwardPopEl.remove();
      forwardPopEl = null;
    }
    forwardPopContext = null;
  }

  function positionPopoverNear(pop, anchorEl) {
    const vw = window.innerWidth || 1280;
    const vh = window.innerHeight || 720;
    const popRect = pop.getBoundingClientRect();
    const popW = Math.round(popRect.width || pop.offsetWidth || 248);
    const popH = Math.round(Math.min(340, popRect.height || pop.offsetHeight || 220));
    const isComment = forwardPopContext?.source === 'comment';

    // Pick a visible connected anchor (fall back to top dock container if button is hidden)
    let resolvedAnchor = null;
    let anchorRect = null;
    if (anchorEl && anchorEl.isConnected) {
      const r = anchorEl.getBoundingClientRect();
      if (r.width > 0 && r.height > 0) {
        resolvedAnchor = anchorEl;
        anchorRect = r;
      }
    }
    if (!anchorRect && !isComment) {
      const dockEl = getTopDockElement();
      if (dockEl && dockEl.isConnected) {
        const dr = dockEl.getBoundingClientRect();
        if (dr.width > 0 && dr.height > 0) {
          resolvedAnchor = dockEl;
          anchorRect = dr;
        }
      }
    }

    let left = Math.round((vw - popW) * 0.5);
    let top = 74;
    let openUpward = false;

    if (anchorRect) {
      const anchorCenterY = anchorRect.top + anchorRect.height * 0.5;
      // Open downward when triggered from top bar / upper half; flip upward when near viewport bottom
      const preferUp = anchorCenterY >= vh * 0.5;

      // Right-align cleanly with trigger (clamped inside viewport)
      left = Math.round(anchorRect.right - popW);

      if (preferUp) {
        openUpward = true;
        top = Math.round(anchorRect.top - popH - 8);
        if (top < 10 && anchorRect.bottom + 8 + popH <= vh - 10) {
          openUpward = false;
          top = Math.round(anchorRect.bottom + 8);
        }
      } else {
        openUpward = false;
        top = Math.round(anchorRect.bottom + 8);
        if (top + popH > vh - 10 && anchorRect.top - popH - 8 >= 10) {
          openUpward = true;
          top = Math.round(anchorRect.top - popH - 8);
        }
      }
    }

    const maxLeft = Math.max(10, vw - popW - 10);
    const maxTop = Math.max(10, vh - popH - 10);
    left = Math.max(10, Math.min(maxLeft, left));
    top = Math.max(10, Math.min(maxTop, top));

    pop.style.left = `${left}px`;
    pop.style.top = `${top}px`;
    pop.style.transformOrigin = openUpward ? 'bottom right' : 'top right';
    pop.dataset.placement = openUpward ? 'above' : 'below';
  }

  function renderForwardPopoverContent() {
    if (!forwardPopEl || !forwardPopContext) return;

    const friends = getMergedFriendsList();
    const isComment = forwardPopContext.source === 'comment';

    const frag = document.createDocumentFragment();

    const head = document.createElement('div');
    head.className = 'dy-cc-forward-head';
    const headTitle = document.createElement('span');
    headTitle.textContent = isComment ? '快转这条评论给…' : '快转当前视频给…';
    const headHint = document.createElement('span');
    headHint.textContent = '★ 置顶';
    head.append(headTitle, headHint);
    frag.appendChild(head);

    if (friends.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'dy-cc-forward-empty';
      empty.textContent = '暂无置顶或常聊好友记录，先打开右侧私信列表即可自动发现置顶好友。';
      const openNative = document.createElement('button');
      openNative.type = 'button';
      openNative.className = 'dy-cc-forward-fallback-btn';
      openNative.textContent = '打开抖音原生分享面板';
      openNative.addEventListener('click', (e) => {
        e.stopPropagation();
        const ctx = forwardPopContext;
        closeForwardPopover();
        if (!isForwardTargetStillValid(ctx)) {
          v2.showHudToast(FORWARD_STALE_TOAST, { tone: 'warn', duration: 2400 });
          return;
        }
        if (!openNativeShareTrigger(ctx) && ctx?.source === 'comment') {
          v2.showHudToast(FORWARD_STALE_TOAST, { tone: 'warn', duration: 2400 });
        }
      });
      empty.appendChild(openNative);
      frag.appendChild(empty);
    } else {
      for (let i = 0; i < friends.length; i++) {
        const f = friends[i];
        const row = document.createElement('div');
        row.className = 'dy-cc-forward-item';
        row.setAttribute('role', 'button');
        row.tabIndex = 0;

        if (f.avatar) {
          const av = document.createElement('img');
          av.className = 'dy-cc-forward-avatar';
          av.src = f.avatar;
          av.alt = '';
          row.appendChild(av);
        } else {
          const avFb = document.createElement('span');
          avFb.className = 'dy-cc-forward-avatar-fallback';
          avFb.textContent = f.name.slice(0, 1);
          row.appendChild(avFb);
        }

        const nameEl = document.createElement('span');
        nameEl.className = 'dy-cc-forward-name';
        nameEl.textContent = f.name;
        row.appendChild(nameEl);

        if (f.isDouyinPinned && !f.isUserPinned) {
          const tag = document.createElement('span');
          tag.className = 'dy-cc-forward-sub';
          tag.textContent = '置顶';
          row.appendChild(tag);
        } else if (f.isCurrent && !f.isUserPinned) {
          const tag = document.createElement('span');
          tag.className = 'dy-cc-forward-sub';
          tag.textContent = '当前';
          row.appendChild(tag);
        }

        const pinBtn = document.createElement('button');
        pinBtn.type = 'button';
        pinBtn.className = `dy-cc-forward-pin${f.isUserPinned ? ' is-pinned' : ''}`;
        pinBtn.title = f.isUserPinned ? '取消快转置顶' : '置顶到快转列表';
        pinBtn.textContent = f.isUserPinned ? '★' : '☆';
        pinBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          v2.togglePinFriend({ convId: f.convId, name: f.name, avatar: f.avatar });
          renderForwardPopoverContent();
          syncAllCommentForwardChipLabels();
          syncDockAndQueueUi();
        });
        row.appendChild(pinBtn);

        const triggerForward = (e) => {
          e.stopPropagation();
          const ctx = forwardPopContext;
          closeForwardPopover();
          forwardToFriend(f, ctx);
        };
        row.addEventListener('click', triggerForward);
        row.addEventListener('keydown', (e) => {
          if (e.isComposing || e.keyCode === 229) return;
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            triggerForward(e);
          }
        });

        frag.appendChild(row);
      }
    }

    forwardPopEl.replaceChildren(frag);
    if (forwardPopEl.isConnected) {
      positionPopoverNear(forwardPopEl, forwardPopContext.anchorEl);
    }
  }

  function openForwardPopover(anchorEl, opts = {}) {
    if (!v2.getPref('quickForwardEnabled')) return false;

    // Resolve the anchor first so Alt+F (anchorEl=null) toggles the already-open popover closed
    const resolvedAnchor = anchorEl || findQuickForwardDockButton() || null;
    const sameAnchor =
      isForwardPopoverOpen() &&
      forwardPopContext &&
      forwardPopContext.anchorEl === resolvedAnchor &&
      forwardPopContext.source === (opts.source || 'video');
    if (sameAnchor) {
      closeForwardPopover();
      return false;
    }

    closeForwardPopover();

    const source = opts.source || 'video';
    const shareEl = opts.shareEl || null;
    const playbackCtx = getActivePlaybackContext({ force: true, reason: 'open-forward-pop' });
    const commentFingerprint = source === 'comment' ? computeCommentFingerprint(shareEl) : '';

    forwardPopContext = {
      source,
      shareEl,
      anchorEl: resolvedAnchor,
      awemeId: playbackCtx.awemeId || '',
      videoEl: playbackCtx.video || null,
      commentFingerprint,
    };

    const pop = document.createElement('div');
    pop.className = 'dy-cc-forward-pop';
    pop.setAttribute('role', 'dialog');
    pop.setAttribute('aria-label', '选择快转好友');
    for (const ev of ['click', 'pointerdown', 'mousedown', 'wheel', 'keydown', 'keyup']) {
      pop.addEventListener(ev, (e) => {
        if (ev === 'keydown') {
          if (e.isComposing || e.keyCode === 229) {
            e.stopPropagation();
            return;
          }
          if (e.key === 'Escape') {
            e.preventDefault();
            closeForwardPopover();
          }
        }
        e.stopPropagation();
      });
    }

    forwardPopEl = pop;
    renderForwardPopoverContent();
    getForwardPopoverMountRoot().appendChild(pop);
    positionPopoverNear(pop, forwardPopContext.anchorEl);
    return true;
  }

  function findActiveVideoShareButton() {
    const modalRoot = getModalContainer();
    if (modalRoot) {
      const inActive = modalRoot.querySelector('[data-e2e="feed-active-video"] [data-e2e="video-player-share"]');
      if (inActive && inActive.isConnected) return inActive;
      const inModal = modalRoot.querySelector('[data-e2e="video-player-share"]');
      if (inModal && inModal.isConnected) return inModal;
    }

    const activeSlides = document.querySelectorAll('[data-e2e="feed-active-video"] [data-e2e="video-player-share"]');
    for (let i = 0; i < activeSlides.length; i++) {
      const el = activeSlides[i];
      if (!el.isConnected || el.closest('[data-e2e="modal-video-container"]')) continue;
      const r = el.getBoundingClientRect();
      if (r.width > 0 && r.height > 0 && r.top >= -50 && r.bottom <= (window.innerHeight || 720) + 120) {
        return el;
      }
    }

    const v = v2.getActiveVideo ? v2.getActiveVideo() : null;
    if (v) {
      let cur = v.parentElement;
      for (let d = 0; d < 10 && cur && cur !== document.body; d++, cur = cur.parentElement) {
        const btn = cur.querySelector('[data-e2e="video-player-share"]');
        if (btn && btn.isConnected) return btn;
      }
    }
    return null;
  }

  function isVisiblePopoverElement(p) {
    return v2.isElementVisible(p, 121);
  }

  function isCompanionPopover(el) {
    if (!el) return false;
    if (v2.isInsideCompanionUi && v2.isInsideCompanionUi(el)) return true;
    let cur = el;
    for (let d = 0; d < 4 && cur && cur !== document.body; d++, cur = cur.parentElement) {
      if (cur.classList) {
        for (let k = 0; k < cur.classList.length; k++) {
          if (cur.classList[k].startsWith('dy-cc-')) return true;
        }
      }
    }
    return false;
  }

  // Popovers already visible before we trigger share are stale (e.g. left open by an earlier forward)
  function collectVisibleSharePopovers() {
    const set = new Set();
    try {
      const pops = document.querySelectorAll('[data-inuser], .semi-popover-content, .semi-modal-content, [role="dialog"]');
      for (let i = 0; i < pops.length; i++) {
        const p = pops[i];
        if (!isCompanionPopover(p) && isVisiblePopoverElement(p)) set.add(p);
      }
    } catch (_) {}
    return set;
  }

  // Blur Douyin's share search box so leftover focus never disables hotkeys via isTypingElement()
  function releaseNativeShareFocus(popover) {
    try {
      const ae = document.activeElement;
      if (ae && ae !== document.body && (!popover || popover.contains(ae)) && typeof ae.blur === 'function') {
        ae.blur();
      }
    } catch (_) {}
  }

  // Close a hover-opened native share popover with synthetic leave events (never a synthetic
  // Escape, which Douyin may treat as "close the video modal")
  function dismissNativeShareHover(triggerEl) {
    if (!triggerEl || !triggerEl.isConnected) return;
    const targets = [triggerEl];
    let cur = triggerEl.firstElementChild;
    for (let d = 0; d < 3 && cur; d++, cur = cur.firstElementChild) targets.push(cur);
    for (let i = targets.length - 1; i >= 0; i--) {
      const t = targets[i];
      try {
        t.dispatchEvent(new PointerEvent('pointerout', { bubbles: true, cancelable: true, pointerType: 'mouse' }));
        t.dispatchEvent(new PointerEvent('pointerleave', { bubbles: false, cancelable: false, pointerType: 'mouse' }));
        t.dispatchEvent(new MouseEvent('mouseout', { bubbles: true, cancelable: true, view: window }));
        t.dispatchEvent(new MouseEvent('mouseleave', { bubbles: false, cancelable: false, view: window }));
      } catch (_) {}
    }
  }

  function findVisibleSharePopover(exclude) {
    const pops = document.querySelectorAll('[data-inuser]');
    for (let i = pops.length - 1; i >= 0; i--) {
      const p = pops[i];
      if (exclude && exclude.has(p)) continue;
      if (isCompanionPopover(p)) continue;
      if (isVisiblePopoverElement(p)) return p;
    }

    // Safe fallback if Douyin renders a comment share popover via Semi without [data-inuser]
    const fallbacks = document.querySelectorAll('.semi-popover-content, .semi-modal-content, [role="dialog"]');
    for (let i = fallbacks.length - 1; i >= 0; i--) {
      const p = fallbacks[i];
      if (exclude && exclude.has(p)) continue;
      if (isCompanionPopover(p)) continue;
      if (!isVisiblePopoverElement(p)) continue;
      if (!p.querySelector('input[placeholder*="搜索"]')) continue;
      if (!p.querySelector('img')) continue;
      if (collectShareActionLeaves(p).length > 0) {
        return p;
      }
    }
    return null;
  }

  function dispatchHoverOpen(el) {
    if (!el) return;
    const targets = [el];
    let cur = el.firstElementChild;
    for (let d = 0; d < 3 && cur; d++, cur = cur.firstElementChild) {
      targets.push(cur);
    }
    for (let i = 0; i < targets.length; i++) {
      const t = targets[i];
      t.dispatchEvent(new PointerEvent('pointerover', { bubbles: true, cancelable: true, pointerType: 'mouse' }));
      t.dispatchEvent(new PointerEvent('pointerenter', { bubbles: false, cancelable: false, pointerType: 'mouse' }));
      t.dispatchEvent(new MouseEvent('mouseover', { bubbles: true, cancelable: true, view: window }));
      t.dispatchEvent(new MouseEvent('mouseenter', { bubbles: false, cancelable: false, view: window }));
    }
  }

  function findInnermostShareClickTarget(shareEl) {
    if (!shareEl) return null;
    if (shareEl.childElementCount === 0) return shareEl;
    const walker = document.createTreeWalker(shareEl, NodeFilter.SHOW_ELEMENT);
    let node = walker.nextNode();
    while (node) {
      const tag = (node.tagName || '').toUpperCase();
      if (tag !== 'SVG' && tag !== 'PATH') {
        if (node.childElementCount === 0 && normalizeText(node.textContent) === '分享') {
          return node;
        }
      }
      node = walker.nextNode();
    }
    return shareEl;
  }

  function openNativeShareTrigger(ctx) {
    if (ctx && !isForwardTargetStillValid(ctx)) {
      return null;
    }
    if (ctx && ctx.source === 'comment') {
      // Never fall back to the VIDEO share button for a comment forward (would send the wrong content)
      if (!ctx.shareEl || !ctx.shareEl.isConnected) return null;
      dispatchHoverOpen(ctx.shareEl);
      const clickTarget = findInnermostShareClickTarget(ctx.shareEl);
      if (clickTarget && clickTarget !== ctx.shareEl) {
        dispatchHoverOpen(clickTarget);
        clickTarget.click();
      } else {
        ctx.shareEl.click();
      }
      return ctx.shareEl;
    }
    const shareBtn = findActiveVideoShareButton();
    if (!shareBtn) return null;
    dispatchHoverOpen(shareBtn);
    return shareBtn;
  }

  async function waitForSharePopover(triggerEl, isComment, timeoutMs = 2500, exclude = null) {
    const start = performance.now();
    let clickedFallback = false;

    while (performance.now() - start < timeoutMs) {
      const pop = findVisibleSharePopover(exclude);
      if (pop) return pop;

      // If hover alone didn't open the video share popover after 950ms, try click fallback once
      if (!isComment && !clickedFallback && triggerEl && triggerEl.isConnected && performance.now() - start >= 950) {
        clickedFallback = true;
        dispatchHoverOpen(triggerEl);
        triggerEl.click();
      }
      await waitMs(80);
    }
    return findVisibleSharePopover(exclude);
  }

  function setReactInputValue(inputEl, val) {
    if (!inputEl) return false;
    try {
      const proto = inputEl.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
      inputEl.focus();
      if (setter) setter.call(inputEl, val);
      else inputEl.value = val;
      inputEl.dispatchEvent(new Event('input', { bubbles: true }));
      inputEl.dispatchEvent(new Event('change', { bubbles: true }));
      return true;
    } catch (_) {
      return false;
    }
  }

  function collectShareActionLeaves(popover) {
    const leaves = [];
    const walker = document.createTreeWalker(popover, NodeFilter.SHOW_ELEMENT);
    let node = walker.nextNode();
    while (node) {
      const tag = node.tagName;
      if (tag !== 'INPUT' && tag !== 'TEXTAREA' && tag !== 'SVG' && tag !== 'PATH') {
        const txt = normalizeText(node.textContent);
        if (txt === '分享' || txt === '发送') {
          let hasSameTextChild = false;
          for (let c = node.firstElementChild; c; c = c.nextElementSibling) {
            if (normalizeText(c.textContent) === txt) {
              hasSameTextChild = true;
              break;
            }
          }
          if (!hasSameTextChild) {
            const r = node.getBoundingClientRect();
            if (r.width > 12 && r.height > 12) {
              leaves.push(node);
            }
          }
        }
      }
      node = walker.nextNode();
    }
    return leaves;
  }

  const INLINE_FRAGMENT_TAGS = new Set(['SPAN', 'MARK', 'EM', 'B', 'STRONG', 'I', 'FONT', 'U']);

  function hasDirectNonEmptyTextNode(el) {
    const nodes = el?.childNodes;
    if (!nodes) return false;
    for (let i = 0; i < nodes.length; i++) {
      if (nodes[i].nodeType === 3 && nodes[i].nodeValue && nodes[i].nodeValue.trim().length > 0) {
        return true;
      }
    }
    return false;
  }

  function isInlineSearchFragment(el, rowEl, leaf, elTextLen) {
    let cur = el;
    let p = cur.parentElement;
    while (p && p !== rowEl && !p.contains(leaf) && !p.querySelector('img')) {
      const pText = normalizeText(p.textContent);
      if (pText.length > elTextLen) {
        if (pText === '分享' || pText === '发送' || pText === '已分享') return false;

        // 1. Parent holds mixed direct text + inline highlight element, e.g. <div><span>小陈</span>同学</div>
        if (hasDirectNonEmptyTextNode(p)) return true;

        // 2. Parent holds only inline fragment children forming one combined name, e.g. <div><span>小陈</span><span>同学</span></div>
        if (INLINE_FRAGMENT_TAGS.has(cur.tagName)) {
          let allInlineChildren = true;
          for (let c = p.firstElementChild; c; c = c.nextElementSibling) {
            if (!INLINE_FRAGMENT_TAGS.has(c.tagName)) {
              allInlineChildren = false;
              break;
            }
          }
          if (allInlineChildren) {
            try {
              const pcs = getComputedStyle(p);
              if (pcs.display === 'flex' && pcs.flexDirection === 'column') return false;
            } catch (_) {}
            return true;
          }
        }
        return false;
      }
      cur = p;
      p = p.parentElement;
    }
    return false;
  }

  function findExactFriendRowsInPopover(popover, targetName) {
    const want = normalizeText(targetName);
    if (!want || !popover) return [];

    const leaves = collectShareActionLeaves(popover);
    if (!leaves.length) return [];

    const matches = [];
    const seenRows = new Set();

    for (let i = 0; i < leaves.length; i++) {
      const leaf = leaves[i];
      // Walk up from the '分享' leaf to find the single friend row containing an avatar <img> and ONLY this share leaf
      let cur = leaf.parentElement;
      let rowEl = null;
      for (let d = 0; d < 6 && cur && cur !== popover; d++, cur = cur.parentElement) {
        // Ensure we didn't climb up to the whole friend list container
        let leafCount = 0;
        for (let k = 0; k < leaves.length; k++) {
          if (cur.contains(leaves[k])) leafCount++;
          if (leafCount > 1) break;
        }
        if (leafCount > 1) break;
        if (cur.querySelector('img')) {
          rowEl = cur;
          break;
        }
      }
      if (!rowEl || seenRows.has(rowEl)) continue;
      seenRows.add(rowEl);

      // Gather full friend-name labels inside this single row (skipping inline search-highlight substrings so "小陈" never matches "小陈同学")
      const candidates = new Set();
      const rowWalker = document.createTreeWalker(rowEl, NodeFilter.SHOW_ELEMENT);
      let el = rowWalker.nextNode();
      while (el) {
        if (el !== leaf && !leaf.contains(el) && !el.contains(leaf)) {
          if (el.tagName === 'IMG') {
            const alt = normalizeText(el.alt);
            if (alt) candidates.add(alt);
          } else if (!el.querySelector('img')) {
            const t = normalizeText(el.textContent);
            if (t && t.length <= 50 && t !== '分享' && t !== '发送' && t !== '已分享') {
              if (!isInlineSearchFragment(el, rowEl, leaf, t.length)) {
                candidates.add(t);
              }
            }
          }
        }
        el = rowWalker.nextNode();
      }

      if (candidates.has(want)) {
        matches.push({ rowEl, sendBtn: leaf });
      }
    }

    return matches;
  }

  async function forwardToFriend(friend, opts = {}) {
    if (!friend || !friend.name || isForwarding) return false;
    const targetName = normalizeText(friend.name);
    if (!targetName) return false;

    isForwarding = true;
    try {
      const isComment = opts?.source === 'comment';
      const snapCtx = getActivePlaybackContext({ force: true, reason: 'forward-start' });
      const verifyCtx = {
        source: isComment ? 'comment' : 'video',
        shareEl: opts?.shareEl || null,
        awemeId: typeof opts?.awemeId === 'string' ? opts.awemeId : (snapCtx.awemeId || ''),
        videoEl: opts?.videoEl !== undefined ? opts.videoEl : (snapCtx.video || null),
        commentFingerprint: isComment
          ? (typeof opts?.commentFingerprint === 'string' && opts.commentFingerprint
              ? opts.commentFingerprint
              : computeCommentFingerprint(opts?.shareEl))
          : '',
      };

      if (!isForwardTargetStillValid(verifyCtx)) {
        v2.showHudToast(FORWARD_STALE_TOAST, { tone: 'warn', duration: 2600 });
        return false;
      }

      const stalePopovers = collectVisibleSharePopovers();
      const triggerEl = openNativeShareTrigger(verifyCtx);
      if (!triggerEl && isComment) {
        v2.showHudToast(FORWARD_STALE_TOAST, { tone: 'warn', duration: 2600 });
        return false;
      }
      if (!triggerEl) {
        v2.showHudToast('未找到当前页面的分享按钮', { tone: 'warn', duration: 2400 });
        return false;
      }

      const popover = await waitForSharePopover(triggerEl, isComment, 2500, stalePopovers);
      if (!popover) {
        dismissNativeShareHover(triggerEl);
        v2.showHudToast(`未能自动打开分享面板，请手动分享给 ${targetName}`, {
          tone: 'warn',
          duration: 2800,
        });
        return false;
      }

      // Wait briefly for friend rows to finish rendering inside popover
      let matches = [];
      for (let attempt = 0; attempt < 6; attempt++) {
        matches = findExactFriendRowsInPopover(popover, targetName);
        if (matches.length > 0) break;
        if (collectShareActionLeaves(popover).length > 0 && attempt >= 2) break;
        await waitMs(100);
      }

      // Not immediately visible -> filter via native search input inside popover
      if (matches.length === 0) {
        const searchInput =
          popover.querySelector('input.semi-input[placeholder="搜索"]') ||
          popover.querySelector('input[placeholder*="搜索"]');
        if (searchInput) {
          setReactInputValue(searchInput, targetName);
          for (let attempt = 0; attempt < 11; attempt++) {
            await waitMs(100);
            if (!popover.isConnected) break;
            matches = findExactFriendRowsInPopover(popover, targetName);
            if (matches.length > 0) break;
          }
        }
      }

      // SAFETY: Re-verify comment fingerprint / active awemeId right before clicking send!
      if (matches.length === 1 && matches[0].sendBtn && matches[0].sendBtn.isConnected) {
        if (!isForwardTargetStillValid(verifyCtx)) {
          releaseNativeShareFocus(popover);
          dismissNativeShareHover(triggerEl);
          v2.showHudToast(FORWARD_STALE_TOAST, { tone: 'warn', duration: 2600 });
          return false;
        }
        matches[0].sendBtn.click();
        releaseNativeShareFocus(popover);
        dismissNativeShareHover(triggerEl);
        v2.recordRecentFriend?.({
          convId: friend.convId,
          name: targetName,
          avatar: friend.avatar || '',
          updatedAt: Date.now(),
        });
        v2.showHudToast(`已快转给 ${targetName}`, {
          tone: 'success',
          duration: 2200,
        });
        return true;
      }

      // Ambiguous or not found -> keep native popover open (with search pre-filled) so user clicks manually,
      // but release focus from its search box so hotkeys keep working
      releaseNativeShareFocus(popover);
      v2.showHudToast(
        matches.length > 1
          ? `找到多个同名好友「${targetName}」，请在分享面板手动点击发送`
          : `已打开分享面板，请点击发送给 ${targetName}`,
        {
          tone: 'warn',
          duration: 3200,
        }
      );
      return false;
    } finally {
      isForwarding = false;
    }
  }

  // Feature 5b: Subtle "快转" chip next to every comment & nested reply native "分享" action
  let commentScanTimer = 0;
  let pendingCommentChipRefresh = false;
  let observedCommentList = null;
  let commentListObserver = null;
  let commentScrollHost = null;

  function isSkippedCommentSubtree(el) {
    if (!el || el.nodeType !== 1) return false;
    if (
      el.classList.contains('dy-cc-comment-forward-btn') ||
      el.hasAttribute('data-inuser') ||
      el.classList.contains('comment-input-inner-container')
    ) {
      return true;
    }
    if (v2.isInsideCompanionUi && v2.isInsideCompanionUi(el)) return true;
    return false;
  }

  function isShareTextLeaf(node) {
    if (!node) return false;
    const tag = (node.tagName || '').toUpperCase();
    if (tag === 'SVG' || tag === 'PATH' || tag === 'INPUT' || tag === 'TEXTAREA') {
      return false;
    }
    if (normalizeText(node.textContent) !== '分享') return false;
    if (node.childElementCount === 0) return true;
    // Also accept a compact button containing only <svg> + direct text node "分享"
    for (let c = node.firstElementChild; c; c = c.nextElementSibling) {
      if ((c.tagName || '').toUpperCase() !== 'SVG') return false;
    }
    return true;
  }

  function hasAlignedReplyInBar(bar) {
    const walker = document.createTreeWalker(bar, NodeFilter.SHOW_ELEMENT);
    let cur = walker.nextNode();
    while (cur) {
      const tag = (cur.tagName || '').toUpperCase();
      if (tag !== 'SVG' && tag !== 'PATH') {
        if (normalizeText(cur.textContent) === '回复') {
          let hasSameChild = false;
          for (let c = cur.firstElementChild; c; c = c.nextElementSibling) {
            if (normalizeText(c.textContent) === '回复') {
              hasSameChild = true;
              break;
            }
          }
          if (!hasSameChild) {
            const rr = cur.getBoundingClientRect();
            if (rr.width > 0 && rr.height > 0) {
              return true;
            }
          }
        }
      }
      cur = walker.nextNode();
    }
    return false;
  }

  function findCommentActionBarForShareLeaf(node, listRoot) {
    let cur = node.parentElement;
    for (let d = 1; d <= 6 && cur && cur !== listRoot && cur !== document.body; d++, cur = cur.parentElement) {
      if (cur.matches('[data-e2e="comment-item"]')) break;
      const br = cur.getBoundingClientRect();
      if (br.width <= 0 || br.height <= 0 || br.height > 92) continue;
      const barText = normalizeText(cur.textContent);
      if (!barText.includes('回复')) continue;
      if (!cur.querySelector('svg')) continue;
      if (hasAlignedReplyInBar(cur)) {
        return cur;
      }
    }
    return null;
  }

  function findAllCommentNativeShareBtns(listRoot) {
    if (!listRoot || !listRoot.isConnected) return [];
    const results = [];
    const seen = new Set();

    const walker = document.createTreeWalker(listRoot, NodeFilter.SHOW_ELEMENT, {
      acceptNode(n) {
        if (isSkippedCommentSubtree(n)) return NodeFilter.FILTER_REJECT;
        return NodeFilter.FILTER_ACCEPT;
      },
    });

    let node = walker.nextNode();
    while (node) {
      if (isShareTextLeaf(node)) {
        const nr = node.getBoundingClientRect();
        if (nr.width > 0 && nr.height > 0) {
          let visible = true;
          try {
            const cs = getComputedStyle(node);
            if (cs.display === 'none' || cs.visibility === 'hidden' || parseFloat(cs.opacity) <= 0.05) {
              visible = false;
            }
          } catch (_) {}

          if (visible) {
            const bar = findCommentActionBarForShareLeaf(node, listRoot);
            if (bar) {
              // Climb from text leaf to its direct clickable "分享" wrapper inside the action bar
              let shareBtn = node;
              while (
                shareBtn.parentElement &&
                shareBtn.parentElement !== bar &&
                shareBtn.parentElement !== listRoot &&
                normalizeText(shareBtn.parentElement.textContent) === '分享'
              ) {
                shareBtn = shareBtn.parentElement;
              }
              if (!seen.has(shareBtn)) {
                seen.add(shareBtn);
                results.push(shareBtn);
              }
            }
          }
        }
      }
      node = walker.nextNode();
    }

    return results;
  }

  function removeAllCommentForwardChips() {
    const chips = document.querySelectorAll('.dy-cc-comment-forward-btn');
    for (let i = 0; i < chips.length; i++) chips[i].remove();
  }

  function applyCommentForwardChipLabel(chip, defaultPinned) {
    if (!chip) return;
    const nextLabel = defaultPinned
      ? `快转·${shortFriendName(defaultPinned.name, 4)}`
      : '快转';
    const nextTitle = defaultPinned
      ? `左键一键快转给 ${defaultPinned.name} · 右键切换好友`
      : '选择好友快转评论（在列表点 ★ 置顶后即可一键直发）';
    const nextTarget = defaultPinned ? defaultPinned.name : '';
    if (chip.textContent !== nextLabel) chip.textContent = nextLabel;
    if (chip.title !== nextTitle) chip.title = nextTitle;
    if ((chip.dataset.defaultTarget || '') !== nextTarget) {
      if (nextTarget) chip.dataset.defaultTarget = nextTarget;
      else delete chip.dataset.defaultTarget;
    }
  }

  function syncAllCommentForwardChipLabels(defaultPinnedArg) {
    const chips = document.querySelectorAll('.dy-cc-comment-forward-btn');
    if (!chips.length) return;
    const defaultPinned = defaultPinnedArg !== undefined
      ? defaultPinnedArg
      : getDefaultPinnedForwardFriend();
    for (let i = 0; i < chips.length; i++) {
      applyCommentForwardChipLabel(chips[i], defaultPinned);
    }
  }

  function injectCommentForwardChips(listRoot) {
    pendingCommentChipRefresh = false;
    if (!v2.getPref('quickForwardEnabled')) {
      removeAllCommentForwardChips();
      return;
    }
    const root = listRoot || observedCommentList;
    if (!root || !root.isConnected) return;
    const r = root.getBoundingClientRect();
    if (r.width <= 120 || r.height <= 120) {
      if (isForwardPopoverOpen() && forwardPopContext?.source === 'comment') {
        closeForwardPopover();
      }
      return;
    }

    const shareBtns = findAllCommentNativeShareBtns(root);
    const activeShareSet = new Set(shareBtns);
    const defaultPinned = getDefaultPinnedForwardFriend();

    // Clean up any orphan chips whose adjacent native "分享" button is missing or hidden
    const existingChips = root.querySelectorAll('.dy-cc-comment-forward-btn');
    for (let i = 0; i < existingChips.length; i++) {
      const chip = existingChips[i];
      const linkedShare = chip.__dyShareEl;
      if (
        !linkedShare ||
        !linkedShare.isConnected ||
        !activeShareSet.has(linkedShare) ||
        chip.parentElement !== linkedShare.parentElement
      ) {
        chip.remove();
      }
    }

    for (let i = 0; i < shareBtns.length; i++) {
      const shareBtn = shareBtns[i];
      const parent = shareBtn.parentElement;
      if (!parent) continue;

      const next = shareBtn.nextElementSibling;
      const existingChip =
        (next && next.classList.contains('dy-cc-comment-forward-btn') ? next : null) ||
        parent.querySelector(':scope > .dy-cc-comment-forward-btn');
      if (existingChip) {
        if (existingChip.__dyShareEl === shareBtn) {
          applyCommentForwardChipLabel(existingChip, defaultPinned);
          continue;
        }
        existingChip.remove();
      }

      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = 'dy-cc-comment-forward-btn';
      applyCommentForwardChipLabel(chip, defaultPinned);
      chip.__dyShareEl = shareBtn;
      chip.addEventListener('mousedown', preventFocusSteal);
      chip.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        const target = getDefaultPinnedForwardFriend();
        if (target) {
          if (isForwardPopoverOpen()) closeForwardPopover();
          const commentFingerprint = computeCommentFingerprint(shareBtn);
          forwardToFriend(target, { source: 'comment', shareEl: shareBtn, commentFingerprint });
        } else {
          openForwardPopover(chip, { source: 'comment', shareEl: shareBtn });
        }
      });
      chip.addEventListener('contextmenu', (e) => {
        e.preventDefault();
        e.stopPropagation();
        openForwardPopover(chip, { source: 'comment', shareEl: shareBtn });
      });

      parent.insertBefore(chip, shareBtn.nextSibling);
    }
  }

  function scheduleCommentChipScan() {
    if (document.hidden) {
      pendingCommentChipRefresh = true;
      return;
    }
    if (commentScanTimer) return;
    commentScanTimer = setTimeout(() => {
      commentScanTimer = 0;
      if (document.hidden) {
        pendingCommentChipRefresh = true;
        return;
      }
      injectCommentForwardChips();
    }, 120);
  }

  function onCommentListScroll() {
    if (isForwardPopoverOpen() && forwardPopContext?.source === 'comment') {
      closeForwardPopover();
    }
    scheduleCommentChipScan();
  }

  function findScrollableCommentContainer(listEl) {
    let cur = listEl;
    for (let d = 0; d < 6 && cur && cur !== document.body && cur !== document.documentElement; d++, cur = cur.parentElement) {
      try {
        const oy = getComputedStyle(cur).overflowY;
        if (oy === 'auto' || oy === 'scroll' || oy === 'overlay') {
          return cur;
        }
      } catch (_) {}
    }
    return listEl;
  }

  function detachCommentObserver() {
    if (isForwardPopoverOpen() && forwardPopContext?.source === 'comment') {
      closeForwardPopover();
    }
    if (commentListObserver) {
      commentListObserver.disconnect();
      commentListObserver = null;
    }
    if (commentScrollHost) {
      commentScrollHost.removeEventListener('scroll', onCommentListScroll, true);
      commentScrollHost = null;
    }
    if (commentScanTimer) {
      clearTimeout(commentScanTimer);
      commentScanTimer = 0;
    }
    pendingCommentChipRefresh = false;
    observedCommentList = null;
  }

  function ensureCommentListObserver(snapArg) {
    if (!v2.getPref('quickForwardEnabled')) {
      detachCommentObserver();
      removeAllCommentForwardChips();
      return;
    }

    // Shared bus probe: modal-scoped when a modal is open, otherwise excludes modal lists
    const snap = snapArg && 'seq' in snapArg ? snapArg : v2.bus.getSnapshot();
    const visibleList = snap.commentList || null;
    if (visibleList === observedCommentList && (!visibleList || visibleList.isConnected)) return;
    detachCommentObserver();
    if (!visibleList) return;
    attachCommentListObserver(visibleList);
  }

  function attachCommentListObserver(visibleList) {
    observedCommentList = visibleList;
    commentScrollHost = findScrollableCommentContainer(visibleList);
    if (commentScrollHost) {
      commentScrollHost.addEventListener('scroll', onCommentListScroll, { passive: true, capture: true });
    }
    commentListObserver = new MutationObserver((mutations) => {
      if (document.hidden) {
        pendingCommentChipRefresh = true;
        return;
      }
      let hasChildChange = false;
      let hasDataOrAttrChange = false;
      for (let i = 0; i < mutations.length; i++) {
        const m = mutations[i];
        if (m.type === 'childList') {
          if (!isOwnNodesOnlyMutation(m, 'dy-cc-comment-forward-btn')) {
            hasChildChange = true;
          }
        } else {
          hasDataOrAttrChange = true;
        }
      }
      if (
        (hasChildChange || hasDataOrAttrChange) &&
        isForwardPopoverOpen() &&
        forwardPopContext?.source === 'comment' &&
        !isForwardTargetStillValid(forwardPopContext)
      ) {
        closeForwardPopover();
      }
      if (hasChildChange) scheduleCommentChipScan();
    });
    commentListObserver.observe(visibleList, {
      childList: true,
      subtree: true,
      characterData: true,
      attributes: true,
      attributeFilter: ['data-comment-id'],
    });
    scheduleCommentChipScan();
  }

  // =========================================================
  // Dock Registration & Diff-Guarded UI Sync
  // =========================================================

  const dockUiCache = {
    replyHidden: null,
    forwardHidden: null,
    forwardLabel: null,
    forwardTitle: null,
  };

  function ensureForwardContextMenuBound() {
    const topDockEl = getTopDockElement();
    if (!topDockEl || topDockEl.dataset.dyChatVideoCtxBound) return;
    topDockEl.dataset.dyChatVideoCtxBound = '1';
    topDockEl.addEventListener('contextmenu', (e) => {
      const fwdBtn = e.target instanceof Element ? e.target.closest('[data-dock-id="chat-quick-forward"]') : null;
      if (fwdBtn) {
        e.preventDefault();
        e.stopPropagation();
        openForwardPopover(fwdBtn, { source: 'video' });
      }
    });
  }

  function registerDockControls() {
    v2.dock.registerButton({
      id: 'chat-reply-current',
      icon: 'reply',
      label: '回复此视频',
      title: `在悬浮窗引用回复当前好友视频 (${ALT_KEY_LABEL}R)`,
      order: 20,
      group: 'chat-actions',
      zone: 'top',
      hidden: true,
      onClick: () => replyCurrent(),
    });

    v2.dock.registerButton({
      id: 'chat-quick-forward',
      icon: 'forward',
      label: '快转',
      title: `快转当前视频给置顶/常聊好友 (${ALT_KEY_LABEL}F)`,
      order: 30,
      group: 'chat-actions',
      zone: 'top',
      hidden: true,
      onClick: (e) => {
        const defaultPinned = getDefaultPinnedForwardFriend();
        if (defaultPinned) {
          if (isForwardPopoverOpen()) closeForwardPopover();
          forwardToFriend(defaultPinned, { source: 'video' });
        } else {
          openForwardPopover(e?.currentTarget || null, { source: 'video' });
        }
      },
    });

    // Right-click on the quick-forward top-bar button always opens the friend picker
    ensureForwardContextMenuBound();
  }

  function syncDockAndQueueUi(snap) {
    ensureForwardContextMenuBound();
    const playbackCtx = getActivePlaybackContext(snap);
    const q = getQueue(playbackCtx);
    const hasVideoOrModal = !!(playbackCtx.video || playbackCtx.isModal);

    // 1. Feature 2 Queue Slot (Top Bar, zone: 'top')
    const showQueue =
      !!v2.getPref('friendQueueEnabled') &&
      q.total > 0 &&
      (playbackCtx.isModal || q.currentIndex >= 0);

    if (showQueue) {
      const ui = ensureQueueBarUi();
      const posText = q.currentIndex >= 0 ? `${q.currentIndex + 1}/${q.total}` : `—/${q.total}`;
      const unreadPart = !v2.getPref('watchedBadge') ? '' : q.unwatchedCount > 0 ? ` · 未看 ${q.unwatchedCount}` : ' · 已看完';
      const counterText = `好友视频 ${posText}${unreadPart}`;
      const curWatched = !!(q.currentItem && isWatched(q.currentItem.awemeId, q.currentItem.clientId));
      const unreadSummary =
        q.unwatchedCount > 0 ? `未看 ${q.unwatchedCount} 条 / 共 ${q.total} 条` : `全部 ${q.total} 条已看`;
      const curStatus = q.currentItem
        ? (curWatched ? '当前已看（点击取消）' : '当前未看（点击标记已看）')
        : '点击切换当前已看';
      const counterTitle = `好友视频 ${posText} · ${unreadSummary} · ${curStatus} · Shift+点击清空本会话已看`;

      if (queueRenderCache.counterText !== counterText) {
        queueRenderCache.counterText = counterText;
        ui.counterBtn.textContent = counterText;
      }
      if (queueRenderCache.counterTitle !== counterTitle) {
        queueRenderCache.counterTitle = counterTitle;
        ui.counterBtn.title = counterTitle;
      }
      if (queueRenderCache.counterWatched !== curWatched) {
        queueRenderCache.counterWatched = curWatched;
        ui.counterBtn.classList.toggle('is-watched', curWatched);
      }

      const prevDisabled = q.currentIndex <= 0;
      if (queueRenderCache.prevDisabled !== prevDisabled) {
        queueRenderCache.prevDisabled = prevDisabled;
        ui.prevBtn.disabled = prevDisabled;
      }

      const nextDisabled = q.currentIndex >= 0 && q.currentIndex >= q.total - 1;
      if (queueRenderCache.nextDisabled !== nextDisabled) {
        queueRenderCache.nextDisabled = nextDisabled;
        ui.nextBtn.disabled = nextDisabled;
      }

      const autoOn = !!v2.getPref('friendQueueAutoNext');
      if (queueRenderCache.autoOn !== autoOn) {
        queueRenderCache.autoOn = autoOn;
        ui.autoBtn.classList.toggle('is-on', autoOn);
        ui.autoBtn.title = autoOn
          ? '好友视频播完自动切下一条（已开启，点击关闭）'
          : '好友视频播完自动切下一条（点击开启）';
      }

      if (queueRenderCache.dir !== q.direction) {
        queueRenderCache.dir = q.direction;
        ui.dirBtn.textContent = q.direction === 'up' ? '↑从下往上' : '↓从上往下';
        ui.dirBtn.setAttribute('aria-label', q.direction === 'up' ? '连播方向：从下往上' : '连播方向：从上往下');
        ui.dirBtn.title =
          q.direction === 'up'
            ? '队列顺序：↑ 从下往上（新→旧），点击切换为从上往下'
            : '队列顺序：↓ 从上往下（旧→新），点击切换为从下往上';
      }

      if (!queueSlotMounted) {
        queueSlotMounted = true;
        v2.dock.setSlot('friend-queue', ui.bar, 10, 'chat-queue', 'top');
      }
    } else if (queueSlotMounted) {
      queueSlotMounted = false;
      v2.dock.removeSlot('friend-queue');
    }

    // 2. Feature 3 Reply Current Video Button (Top Bar, zone: 'top')
    const replyHidden = !(!!v2.getPref('quickReplyCurrent') && q.currentIndex >= 0);
    if (dockUiCache.replyHidden !== replyHidden) {
      dockUiCache.replyHidden = replyHidden;
      v2.dock.updateButton('chat-reply-current', { hidden: replyHidden });
    }

    // 3. Feature 5 Quick Forward Button (Top Bar, zone: 'top')
    const forwardHidden = !(!!v2.getPref('quickForwardEnabled') && hasVideoOrModal);
    const defaultPinned = !forwardHidden ? getDefaultPinnedForwardFriend() : null;
    const forwardLabel = defaultPinned ? `快转给 ${shortFriendName(defaultPinned.name, 6)}` : '快转';
    const forwardTitle = defaultPinned
      ? `左键快转给 ${defaultPinned.name} · 右键或 ${ALT_KEY_LABEL}F 选择其他好友`
      : `快转当前视频给置顶/常聊好友 (${ALT_KEY_LABEL}F)`;

    if (
      dockUiCache.forwardHidden !== forwardHidden ||
      dockUiCache.forwardLabel !== forwardLabel ||
      dockUiCache.forwardTitle !== forwardTitle
    ) {
      dockUiCache.forwardHidden = forwardHidden;
      dockUiCache.forwardLabel = forwardLabel;
      dockUiCache.forwardTitle = forwardTitle;
      v2.dock.updateButton('chat-quick-forward', {
        hidden: forwardHidden,
        label: forwardLabel,
        title: forwardTitle,
      });
    }
  }

  // =========================================================
  // Keyboard Shortcuts & Global Listeners
  // =========================================================

  function matchesAltLetter(e, letter, code) {
    const k = typeof e.key === 'string' ? e.key : '';
    if (k.length === 1 && k.charCodeAt(0) < 128) {
      return k.toLowerCase() === letter;
    }
    return e.code === code;
  }

  function onGlobalKeyDown(e) {
    if (e.isComposing || e.keyCode === 229) return;
    if (e.key === 'Escape' && isForwardPopoverOpen()) {
      e.preventDefault();
      e.stopPropagation();
      closeForwardPopover();
      return;
    }

    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      if (!v2.isTypingElement?.()) {
        lastUserSeekInputTs = performance.now();
      }
    }

    if (!e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    if (v2.isTypingElement && v2.isTypingElement()) return;
    if (v2.isSettingsOpen && v2.isSettingsOpen()) return;

    // Prefer lowercase ASCII e.key (Colemak/AZERTY safe), falling back to e.code on macOS Option non-ASCII glyphs ('®'/'ƒ')
    const key = e.key;
    const isR = matchesAltLetter(e, 'r', 'KeyR');
    const isF = matchesAltLetter(e, 'f', 'KeyF');
    if (key === 'ArrowUp' || key === 'ArrowDown') {
      if (!v2.getPref('friendQueueEnabled')) return;
      const q = getQueue();
      if (!q.total || (!q.isModal && q.currentIndex < 0)) return;
      e.preventDefault();
      e.stopPropagation();
      if (e.repeat || isSwitchingQueue) return;
      if (key === 'ArrowUp') playPrev();
      else playNext();
      return;
    }

    if (isR) {
      if (!v2.getPref('quickReplyCurrent')) return;
      e.preventDefault();
      e.stopPropagation();
      if (e.repeat) return;
      replyCurrent();
      return;
    }

    if (isF) {
      if (!v2.getPref('quickForwardEnabled')) return;
      const ctx = getActivePlaybackContext();
      if (!ctx.video && !ctx.isModal) return;
      e.preventDefault();
      e.stopPropagation();
      if (e.repeat) return;
      openForwardPopover(null, { source: 'video' });
    }
  }

  function onGlobalPointerDown(e) {
    const target = e.target;
    if (
      e.button === 0 &&
      !e.ctrlKey &&
      target instanceof Element &&
      target.closest('[class*="progress"], .xgplayer-progress, .douyin-player-progress')
    ) {
      lastUserSeekInputTs = performance.now();
    }
    if (forwardPopEl && forwardPopEl.isConnected) {
      if (
        !(target instanceof Element) ||
        (!forwardPopEl.contains(target) &&
          !target.closest('[data-dock-id="chat-quick-forward"]') &&
          !target.closest('.dy-cc-comment-forward-btn'))
      ) {
        closeForwardPopover();
      }
    }
  }

  // =========================================================
  // Lifecycle & Low-Overhead Heartbeat
  // =========================================================

  // Driven by the shared v2.bus (single hidden-aware 1s heartbeat + transition events) instead of
  // a private 600ms setInterval; one cached snapshot is threaded through each tick.
  let lastPinnedScanTs = 0;
  let lastSeenAwemeId = '';
  let lastSeenConvId = '';
  let lastSeenModalOpen = false;
  let lastHandledSnapSeq = -1;

  // `timeupdate` / `ended` are demand-attached: only while an IM-shared video is matched AND
  // watched-tracking or friend auto-next is enabled (zero media-event work on the normal feed).
  let unsubTimeUpdate = null;
  let unsubEnded = null;

  function syncMediaSubscriptions() {
    const want =
      !!activeTrack.key &&
      !!activeTrack.video &&
      (!!v2.getPref('watchedBadge') ||
        (!!v2.getPref('friendQueueEnabled') && !!v2.getPref('friendQueueAutoNext')));
    if (want && !unsubTimeUpdate) {
      unsubTimeUpdate = v2.bus.onMedia('timeupdate', (_v, e) => onDocumentMediaTimeUpdate(e));
      unsubEnded = v2.bus.onMedia('ended', (_v, e) => onDocumentMediaEnded(e));
    } else if (!want && unsubTimeUpdate) {
      unsubTimeUpdate();
      unsubTimeUpdate = null;
      if (unsubEnded) unsubEnded();
      unsubEnded = null;
    }
  }

  // Comment-drawer probing in the bus only runs while someone listens, so subscribe only when
  // quick-forward (comment chips) is enabled.
  let unsubCommentDrawer = null;

  function syncCommentDrawerSubscription() {
    const want = !!v2.getPref('quickForwardEnabled');
    if (want && !unsubCommentDrawer) {
      unsubCommentDrawer = v2.bus.onCommentDrawerChange((snap) => ensureCommentListObserver(snap));
      ensureCommentListObserver();
    } else if (!want && unsubCommentDrawer) {
      unsubCommentDrawer();
      unsubCommentDrawer = null;
    }
    if (!want) {
      closeForwardPopover();
      removeAllCommentForwardChips();
      detachCommentObserver();
    }
  }

  function heartbeatTick(snap, meta) {
    if (!snap || document.hidden) return;
    if (snap.seq === lastHandledSnapSeq && !(meta && meta.dtSec > 0)) return;
    lastHandledSnapSeq = snap.seq;
    const dtSec = Math.max(0, Math.min(1.5, Number(meta && meta.dtSec) || 0));

    ensureImListAttached(snap.imList);
    syncWatchedAccountScope({ silent: true });
    if (observedCommentList && !observedCommentList.isConnected) {
      ensureCommentListObserver(snap);
    }

    const now = performance.now();
    if (now - lastPinnedScanTs > 3000 && document.querySelector('[data-e2e="conversation-item"]')) {
      lastPinnedScanTs = now;
      scanDouyinPinnedFriends();
    }

    const ctx = getActivePlaybackContext(snap);
    if (lastSeenModalOpen && !ctx.isModal && lastKnownConvSnapshot) {
      // Start the 8s snapshot grace period from the moment the modal actually closes
      lastKnownConvSnapshot.ts = Date.now();
    }
    const conv = getActiveConversationMedia();
    const awemeKey = ctx.awemeId || '';

    if (awemeKey !== lastSeenAwemeId || conv.convId !== lastSeenConvId || ctx.isModal !== lastSeenModalOpen) {
      if (isForwardPopoverOpen() && awemeKey !== lastSeenAwemeId) {
        closeForwardPopover();
      }
      lastSeenAwemeId = awemeKey;
      lastSeenConvId = conv.convId || '';
      lastSeenModalOpen = ctx.isModal;
      scheduleBadgeSync(60);
    }

    if (isForwardPopoverOpen() && forwardPopContext?.source === 'comment' && !isForwardTargetStillValid(forwardPopContext)) {
      closeForwardPopover();
    }

    reconcilePlaybackTracking(snap);
    tickPhotoAlbumDwell(dtSec);
    syncDockAndQueueUi(snap);
  }

  // Immediate reaction to active-video / modal transitions between 1s ticks
  function onPlaybackSnapshotChange(snap) {
    heartbeatTick(snap, { dtSec: 0 });
  }

  function init() {
    registerDockControls();

    v2.bus.onMedia('play', (_v, e) => onDocumentMediaPlay(e));
    window.addEventListener('keydown', onGlobalKeyDown, true);
    document.addEventListener('pointerdown', onGlobalPointerDown, true);

    window.addEventListener('storage', (e) => {
      const curKey = getWatchedStorageKey();
      if (e.key === curKey || e.key === activeWatchedStorageKey) {
        activeWatchedStorageKey = curKey;
        watchedStore = loadWatchedStore(curKey);
        scheduleBadgeSync(40);
        syncDockAndQueueUi();
      }
    });

    const onVisibilityResume = (hidden) => {
      if (hidden) {
        clearTimeout(badgeSyncTimer);
        badgeSyncTimer = 0;
        clearTimeout(commentScanTimer);
        commentScanTimer = 0;
        return;
      }
      if (pendingImBadgeRefresh) {
        pendingImBadgeRefresh = false;
        scheduleBadgeSync(60);
      }
      if (pendingCommentChipRefresh) {
        pendingCommentChipRefresh = false;
        if (
          isForwardPopoverOpen() &&
          forwardPopContext?.source === 'comment' &&
          !isForwardTargetStillValid(forwardPopContext)
        ) {
          closeForwardPopover();
        }
        scheduleCommentChipScan();
      }
    };
    if (typeof v2.bus.onVisibilityChange === 'function') {
      v2.bus.onVisibilityChange(onVisibilityResume);
    } else {
      document.addEventListener('visibilitychange', () => onVisibilityResume(document.hidden));
    }

    document.addEventListener('fullscreenchange', () => {
      if (forwardPopEl && forwardPopEl.isConnected) {
        const nextRoot = getForwardPopoverMountRoot();
        if (nextRoot && forwardPopEl.parentElement !== nextRoot) {
          nextRoot.appendChild(forwardPopEl);
        }
        positionPopoverNear(forwardPopEl, forwardPopContext?.anchorEl);
      }
    });

    v2.onPrefChange((_prefs, changedKeys) => {
      if (changedKeys.includes('watchedBadge')) {
        ensureImListAttached();
        refreshBadges();
      }
      if (
        changedKeys.includes('watchedBadge') ||
        changedKeys.includes('friendQueueEnabled') ||
        changedKeys.includes('friendQueueAutoNext')
      ) {
        syncMediaSubscriptions();
      }
      if (
        changedKeys.includes('friendQueueEnabled') ||
        changedKeys.includes('friendQueueAutoNext') ||
        changedKeys.includes('friendQueueDirection') ||
        changedKeys.includes('quickReplyCurrent') ||
        changedKeys.includes('quickForwardEnabled') ||
        changedKeys.includes('pinnedFriends') ||
        changedKeys.includes('showTopBar')
      ) {
        if (!v2.getPref('friendQueueAutoNext') || !v2.getPref('friendQueueEnabled')) {
          cancelPendingAutoNext();
        }
        syncCommentDrawerSubscription();
        if (isForwardPopoverOpen()) {
          if (changedKeys.includes('showTopBar')) {
            closeForwardPopover();
          } else {
            renderForwardPopoverContent();
          }
        }
        if (changedKeys.includes('pinnedFriends') || changedKeys.includes('quickForwardEnabled')) {
          syncAllCommentForwardChipLabels();
        }
        syncDockAndQueueUi();
      }
    });

    v2.onRecentFriendsChange(() => {
      if (isForwardPopoverOpen()) {
        renderForwardPopoverContent();
      }
      syncAllCommentForwardChipLabels();
      syncDockAndQueueUi();
    });

    if (typeof v2.onAccountScopeChange === 'function') {
      v2.onAccountScopeChange(() => syncWatchedAccountScope());
    }

    const snap = v2.bus.getSnapshot({ force: true, reason: 'chat-video-init' });
    chatVideoReady = true;
    ensureImListAttached(snap.imList);
    syncCommentDrawerSubscription();
    scanDouyinPinnedFriends({ silent: true });
    reconcilePlaybackTracking(snap);
    syncDockAndQueueUi(snap);

    v2.bus.onTick(heartbeatTick);
    v2.bus.onActiveVideoChange(onPlaybackSnapshotChange);
    v2.bus.onModalChange(onPlaybackSnapshotChange);
    v2.bus.onImListChange((s) => {
      ensureImListAttached(s.imList);
      scheduleBadgeSync(60);
    });
  }

  // =========================================================
  // Exported APIs (v2.watched & v2.chatVideo)
  // =========================================================

  const watchedApi = {
    get STORAGE_KEY() {
      return getWatchedStorageKey();
    },
    MAX_ENTRIES: MAX_WATCHED_ENTRIES,
    isWatched,
    markWatched,
    unmarkWatched,
    toggleWatched,
    clearWatched,
    clearCurrentConv: clearWatchedForCurrentConv,
    clearWatchedForCurrentConv,
    getCount: getWatchedCount,
    getStoreSnapshot: () => {
      syncWatchedAccountScope({ silent: true });
      return {
        byAweme: { ...watchedStore.byAweme },
        byClient: { ...watchedStore.byClient },
      };
    },
    refreshBadges,
  };

  const chatVideoApi = {
    getQueue,
    markWatched,
    unmarkWatched,
    toggleWatched,
    isWatched,
    clearWatched,
    clearWatchedForCurrentConv,
    playNext,
    playPrev,
    playItem,
    replyCurrent,
    openForwardPopover,
    closeForwardPopover,
    forwardToFriend,
    discoverPinnedFriends: getMergedFriendsList,
    refreshBadges,
    getState: () => ({
      isModalOpen: isModalOpen(),
      activeTrack: {
        key: activeTrack.key,
        awemeId: activeTrack.awemeId,
        clientId: activeTrack.clientId,
        convId: activeTrack.convId,
        msgType: activeTrack.msgType,
        trueDuration: activeTrack.trueDuration,
        accumulatedSec: Math.round(activeTrack.accumulatedSec * 100) / 100,
        marked: activeTrack.marked,
      },
      watchedCount: getWatchedCount(),
      queue: (() => {
        const q = getQueue();
        return {
          convId: q.convId,
          direction: q.direction,
          total: q.total,
          currentIndex: q.currentIndex,
          unwatchedCount: q.unwatchedCount,
        };
      })(),
      forwardPopoverOpen: isForwardPopoverOpen(),
      isForwarding: !!isForwarding,
    }),
  };

  v2.watched = watchedApi;
  v2.chatVideo = chatVideoApi;

  if (document.body) {
    init();
  } else {
    document.addEventListener('DOMContentLoaded', init, { once: true });
  }
})();
