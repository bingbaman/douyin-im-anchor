(() => {
  'use strict';

  if (window.__DY_IM_ANCHOR_V1__) return;

  const STORAGE_SETTINGS_KEY = 'dy_im_anchor_settings_v1';
  const STORAGE_ANCHORS_KEY = 'dy_im_anchor_store_v1';
  const MAX_STORED_CONVS = 60;
  const LIST_CLASS = 'messageMessageListlist';
  const LIST_FALLBACK_SELECTOR = '[class*="messageMessageListlist"]';
  const WRAPPER_SELECTOR = '.messageMessageListwrapper, [class*="messageMessageListwrapper"]';

  const origScrollTo = Element.prototype.scrollTo;
  const origScroll = Element.prototype.scroll;
  const scrollTopDesc = Object.getOwnPropertyDescriptor(Element.prototype, 'scrollTop');

  // Cache React's per-session internal fiber key prefix (same across the whole page lifetime)
  let cachedFiberKey = '';
  const reverseCache = new WeakMap();

  function rawGetScrollTop(el) {
    return scrollTopDesc && scrollTopDesc.get ? scrollTopDesc.get.call(el) : el.scrollTop;
  }

  function rawSetScrollTop(el, val) {
    if (scrollTopDesc && scrollTopDesc.set) {
      scrollTopDesc.set.call(el, val);
    } else {
      el.scrollTop = val;
    }
  }

  // Full-document `[class*=...]` substring scans are expensive on Douyin's huge DOM:
  // only fall back to them when an IM dialog is mounted or a mutation hints a messageMessageList node.
  const FALLBACK_SCAN_MIN_INTERVAL_MS = 1500;
  let lastFallbackScanTs = 0;
  let sawMessageListClassHint = false;

  const attachedLists = new WeakMap();
  const activeControllers = new Set();

  function pickPreferredMessageList(lists) {
    if (!lists || lists.length === 0) return null;
    for (let i = 0; i < lists.length; i++) {
      const el = lists[i];
      if (el && el.isConnected && el.offsetWidth > 0 && el.offsetHeight > 0) {
        return el;
      }
    }
    return lists[0] || null;
  }

  function getPrimaryMessageList() {
    const fast = document.getElementsByClassName(LIST_CLASS);
    if (fast.length > 0) return pickPreferredMessageList(fast);
    if (activeControllers.size > 0) {
      const activeLists = [];
      for (const ctrl of activeControllers) {
        if (!ctrl.destroyed && ctrl.list && ctrl.list.isConnected) {
          activeLists.push(ctrl.list);
        }
      }
      if (activeLists.length > 0) return pickPreferredMessageList(activeLists);
    }
    if (!sawMessageListClassHint && !document.querySelector('[data-e2e="im-dialog"]')) {
      return null;
    }
    return pickPreferredMessageList(document.querySelectorAll(LIST_FALLBACK_SELECTOR));
  }

  function loadSettings() {
    try {
      const raw = localStorage.getItem(STORAGE_SETTINGS_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        return {
          lockEnabled: typeof parsed.lockEnabled === 'boolean' ? parsed.lockEnabled : true,
        };
      }
    } catch (_) {}
    return { lockEnabled: true };
  }

  function saveSettings(settings) {
    try {
      localStorage.setItem(STORAGE_SETTINGS_KEY, JSON.stringify(settings));
    } catch (_) {}
  }

  function hashScopeId(raw) {
    const str = String(raw || '').trim();
    if (!str) return '';
    let h = 0x811c9dc5;
    for (let i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 0x01000193);
    }
    return `u_${(h >>> 0).toString(36)}`;
  }

  function detectAccountScopeKey() {
    try {
      const v2Key = window.__DY_IM_ANCHOR_V1__?.v2?.getAccountScopeKey?.();
      if (typeof v2Key === 'string' && v2Key && v2Key !== 'default') {
        return v2Key;
      }
    } catch (_) {}
    try {
      const selfLink = document.querySelector(
        'header a[href*="/user/MS4w"], [data-e2e="douyin-header"] a[href*="/user/MS4w"], [data-e2e="user-info-avatar"] a[href*="/user/MS4w"]'
      );
      const href = selfLink?.getAttribute?.('href') || '';
      const m = href.match(/\/user\/(MS4w[A-Za-z0-9_-]{8,})/);
      if (m && m[1]) return hashScopeId(m[1]);
    } catch (_) {}
    try {
      const list = getPrimaryMessageList();
      if (list) {
        let f = getReactFiber(list);
        for (let i = 0; i < 16 && f; i++, f = f.return) {
          const props = f.memoizedProps;
          const uid =
            props?.currentUserId ||
            props?.selfUserId ||
            props?.curConversation?.selfUserId ||
            props?.userInfo?.uid ||
            props?.userInfo?.secUid ||
            props?.userInfo?.sec_uid ||
            '';
          if (uid) return hashScopeId(uid);
        }
      }
    } catch (_) {}
    return 'default';
  }

  function getAnchorStorageKey() {
    const scope = detectAccountScopeKey();
    return scope && scope !== 'default'
      ? `${STORAGE_ANCHORS_KEY}:${scope}`
      : STORAGE_ANCHORS_KEY;
  }

  let activeAnchorStorageKey = STORAGE_ANCHORS_KEY;

  function loadAnchorStore(storageKey = activeAnchorStorageKey) {
    try {
      const raw = localStorage.getItem(storageKey);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object') return parsed;
      }
    } catch (_) {}
    return {};
  }

  function pruneAnchorStore(store) {
    const entries = Object.entries(store);
    if (entries.length <= MAX_STORED_CONVS) return store;
    entries.sort((a, b) => (b[1]?.updatedAt || 0) - (a[1]?.updatedAt || 0));
    return Object.fromEntries(entries.slice(0, MAX_STORED_CONVS));
  }

  function syncAnchorStoreScope() {
    const nextKey = getAnchorStorageKey();
    if (nextKey !== activeAnchorStorageKey) {
      activeAnchorStorageKey = nextKey;
      anchorStore = pruneAnchorStore(loadAnchorStore(nextKey));
    }
    return activeAnchorStorageKey;
  }

  // Read-merge-write so multiple Douyin tabs never clobber each other's anchors,
  // and prune the in-memory copy too (not only the serialized one).
  function writeAnchor(convId, anchor) {
    if (!convId) return;
    const storageKey = syncAnchorStoreScope();
    const next = { ...loadAnchorStore(storageKey) };
    if (anchor) next[convId] = anchor;
    else delete next[convId];
    anchorStore = pruneAnchorStore(next);
    try {
      localStorage.setItem(storageKey, JSON.stringify(anchorStore));
    } catch (_) {}
  }

  const settings = loadSettings();
  let anchorStore = {};

  function syncAllToolbars() {
    for (const ctrl of activeControllers) {
      if (!ctrl.destroyed) ctrl.scheduleUiSync();
    }
  }

  // Cross-tab sync for anchors & lock setting
  window.addEventListener('storage', (e) => {
    const key = syncAnchorStoreScope();
    if (e.key === key || e.key === STORAGE_ANCHORS_KEY) {
      anchorStore = pruneAnchorStore(loadAnchorStore(key));
      syncAllToolbars();
    } else if (e.key === STORAGE_SETTINGS_KEY) {
      settings.lockEnabled = loadSettings().lockEnabled;
      syncAllToolbars();
    }
  });

  function getReactFiber(el) {
    if (!el) return null;
    try {
      if (cachedFiberKey && cachedFiberKey in el) return el[cachedFiberKey];
      const key = Object.keys(el).find((k) => k.startsWith('__reactFiber$'));
      if (key) {
        cachedFiberKey = key;
        return el[key];
      }
      return null;
    } catch (_) {
      return null;
    }
  }

  function findVirtualListInHooks(fiber, list) {
    let h = fiber.memoizedState;
    let steps = 0;
    while (h && steps < 80) {
      const ms = h.memoizedState;
      if (ms && typeof ms === 'object' && 'current' in ms) {
        const cur = ms.current;
        if (cur && typeof cur.scrollToIndex === 'function' && cur.scrollElement === list) {
          return cur;
        }
      }
      h = h.next;
      steps++;
    }
    return null;
  }

  // `vl` (virtual-list instance) needs an up-to-80-hook walk per fiber, yet most callers
  // (scroll-frame UI sync, floating poll, chat-video heartbeat) only need convId/syProps.
  // It is therefore resolved lazily on first property access; the result shape is unchanged.
  function getInternals(list) {
    let vlCandidates = null;
    let vlResolved = false;
    let vlValue = null;
    const result = {
      convId: null,
      syProps: null,
    };
    Object.defineProperty(result, 'vl', {
      enumerable: true,
      configurable: true,
      get() {
        if (!vlResolved) {
          vlResolved = true;
          if (vlCandidates) {
            try {
              for (let i = 0; i < vlCandidates.length && !vlValue; i++) {
                vlValue = findVirtualListInHooks(vlCandidates[i], list);
              }
            } catch (_) {}
          }
          vlCandidates = null;
        }
        return vlValue;
      },
      set(v) {
        vlResolved = true;
        vlValue = v;
      },
    });
    if (!list) return result;
    try {
      let f = getReactFiber(list);
      for (let i = 0; i < 16 && f; i++, f = f.return) {
        const props = f.memoizedProps;
        if (!result.syProps && props && typeof props.revealRow === 'function' && Array.isArray(props.rows)) {
          result.syProps = props;
        }
        if (!result.convId && props && props.curConversation && typeof props.curConversation.id === 'string') {
          result.convId = props.curConversation.id;
        }
        if (!result.convId && typeof f.key === 'string' && /\d+:\d+:\d+/.test(f.key)) {
          result.convId = f.key;
        }
        if (props && props.curConversation) {
          (vlCandidates || (vlCandidates = [])).push(f);
        }
      }
    } catch (_) {}

    if (!result.convId) {
      const pageRoot = list.closest('.StackLayoutpagespageRoot, [class*="StackLayoutpagespageRoot"]') || document;
      const userEl = pageRoot.querySelector('.StackLayoutStackChatHeaderuser, [class*="StackChatHeaderuser"]');
      const rawHeader = (userEl?.innerText || userEl?.textContent || '').trim();
      const name = (rawHeader.split(/[\r\n]+/)[0] || '').trim().replace(/\s+/g, ' ');
      result.convId = name ? `name:${name}` : 'default';
    }
    return result;
  }

  activeAnchorStorageKey = getAnchorStorageKey();
  anchorStore = pruneAnchorStore(loadAnchorStore(activeAnchorStorageKey));

  // Cached per-element check to avoid getComputedStyle() layout/style recalcs on every scroll frame
  function isReverseList(list, forceRefresh = false) {
    if (!forceRefresh && reverseCache.has(list)) {
      return reverseCache.get(list);
    }
    let val = true;
    try {
      val = getComputedStyle(list).flexDirection === 'column-reverse';
    } catch (_) {}
    reverseCache.set(list, val);
    return val;
  }

  function getDistFromBottom(list) {
    const st = rawGetScrollTop(list);
    if (isReverseList(list)) {
      return Math.max(0, -st);
    }
    return Math.max(0, list.scrollHeight - list.clientHeight - st);
  }

  function targetTopToDistFromBottom(list, top) {
    if (isReverseList(list)) {
      return Math.max(0, -top);
    }
    return Math.max(0, list.scrollHeight - list.clientHeight - top);
  }

  function scrollTopForDist(list, dist) {
    const maxDist = Math.max(0, list.scrollHeight - list.clientHeight);
    const clamped = Math.max(0, Math.min(dist, maxDist));
    return isReverseList(list) ? -clamped : maxDist - clamped;
  }

  function parseScrollToArgs(args) {
    if (args.length === 0) return null;
    if (typeof args[0] === 'object' && args[0] !== null) {
      if (typeof args[0].top === 'number' && !Number.isNaN(args[0].top)) {
        return args[0].top;
      }
      return null;
    }
    if (typeof args[1] === 'number' && !Number.isNaN(args[1])) {
      return args[1];
    }
    return null;
  }

  function extractPreview(msgEl) {
    if (!msgEl) return '';
    const raw = (msgEl.innerText || '').replace(/\s+/g, ' ').trim();
    if (!raw) {
      if (msgEl.querySelector('video, canvas')) return '视频消息';
      if (msgEl.querySelector('img')) return '图片/表情';
      return '消息';
    }
    const commentMatch = raw.match(/分享\s*@\s*([^\s]+)\s*的评论\s*(.*)/);
    if (commentMatch) {
      const body = (commentMatch[2] || commentMatch[1] || '').trim();
      return `评论 · ${body.slice(0, 14)}${body.length > 14 ? '…' : ''}`;
    }
    if (msgEl.querySelector('img, video') && raw.length <= 18) {
      return `视频 · ${raw}`;
    }
    return raw.length > 16 ? `${raw.slice(0, 16)}…` : raw;
  }

  function findServerIdForElement(msgEl, syProps, clientId) {
    if (msgEl) {
      if (msgEl.dataset && msgEl.dataset.messageServerId) return msgEl.dataset.messageServerId;
      const inner = msgEl.querySelector('[data-message-server-id]');
      if (inner && inner.dataset.messageServerId) return inner.dataset.messageServerId;
      const outer = msgEl.closest('[data-message-server-id]');
      if (outer && outer.dataset.messageServerId) return outer.dataset.messageServerId;
    }
    if (syProps && Array.isArray(syProps.rows) && clientId) {
      const row = syProps.rows.find((r) => r && r.clientId === clientId);
      if (row?.message?.serverId) return String(row.message.serverId);
    }
    return null;
  }

  function extractAnchorFromElement(list, msgEl, source, pinned = false) {
    if (!msgEl || !msgEl.dataset || !msgEl.dataset.messageId) return null;
    const clientId = msgEl.dataset.messageId;
    const { syProps } = getInternals(list);
    const serverId = findServerIdForElement(msgEl, syProps, clientId);
    const listRect = list.getBoundingClientRect();
    const elRect = msgEl.getBoundingClientRect();
    return {
      clientId,
      serverId,
      preview: extractPreview(msgEl),
      viewportOffsetTop: Math.round(elRect.top - listRect.top),
      distFromBottom: Math.round(getDistFromBottom(list)),
      pinned: !!pinned,
      source,
      updatedAt: Date.now(),
    };
  }

  function pickViewportAnchorElement(list) {
    const listRect = list.getBoundingClientRect();
    if (listRect.height <= 0) return null;
    const nodes = list.querySelectorAll('[data-message-id]');
    const visible = [];
    for (let i = 0; i < nodes.length; i++) {
      const el = nodes[i];
      const id = el.dataset.messageId || '';
      if (!id) continue;
      const r = el.getBoundingClientRect();
      if (r.height <= 0) continue;
      if (r.bottom > listRect.top + 8 && r.top < listRect.bottom - 8) {
        visible.push({ el, top: r.top, isNotice: id.startsWith('notice-') });
      }
    }
    if (!visible.length) return null;
    const preferred = visible.filter((v) => !v.isNotice);
    const pool = preferred.length ? preferred : visible;
    const targetY = listRect.top + Math.min(180, listRect.height * 0.32);
    let best = pool[0];
    let bestDiff = Math.abs(best.top - targetY);
    for (let i = 1; i < pool.length; i++) {
      const diff = Math.abs(pool[i].top - targetY);
      if (diff < bestDiff) {
        best = pool[i];
        bestDiff = diff;
      }
    }
    return best.el;
  }

  function findMessageElementInDom(list, anchor) {
    if (!anchor) return null;
    if (anchor.clientId) {
      if (typeof CSS !== 'undefined' && typeof CSS.escape === 'function') {
        const direct = list.querySelector(`[data-message-id="${CSS.escape(anchor.clientId)}"]`);
        if (direct) return direct;
      } else {
        const nodes = list.querySelectorAll('[data-message-id]');
        for (let i = 0; i < nodes.length; i++) {
          if (nodes[i].dataset.messageId === anchor.clientId) return nodes[i];
        }
      }
    }
    if (anchor.serverId) {
      if (typeof CSS !== 'undefined' && typeof CSS.escape === 'function') {
        const sNode = list.querySelector(`[data-message-server-id="${CSS.escape(String(anchor.serverId))}"]`);
        if (sNode) return sNode.closest('[data-message-id]') || sNode;
      } else {
        const serverNodes = list.querySelectorAll('[data-message-server-id]');
        for (let i = 0; i < serverNodes.length; i++) {
          if (serverNodes[i].dataset.messageServerId === anchor.serverId) {
            return serverNodes[i].closest('[data-message-id]') || serverNodes[i];
          }
        }
      }
    }
    return null;
  }

  function isAnchorVisibleInViewport(list, anchor) {
    if (!anchor) return false;
    const el = findMessageElementInDom(list, anchor);
    if (!el) return false;
    const listRect = list.getBoundingClientRect();
    const r = el.getBoundingClientRect();
    if (r.height <= 0) return false;
    const overlap = Math.min(r.bottom, listRect.bottom) - Math.max(r.top, listRect.top);
    return overlap >= Math.min(28, r.height * 0.4);
  }

  function flashHighlight(el) {
    if (!el) return;
    const target = el.querySelector('[data-reference-highlight-content]') || el;
    target.classList.remove('dy-im-anchor-highlight');
    void target.offsetWidth;
    target.classList.add('dy-im-anchor-highlight');
    setTimeout(() => target.classList.remove('dy-im-anchor-highlight'), 1700);
  }

  function createSvgIcon(type) {
    const ns = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('viewBox', '0 0 16 16');
    svg.setAttribute('width', type === 'return' ? '14' : '12');
    svg.setAttribute('height', type === 'return' ? '14' : '12');
    svg.setAttribute('fill', 'none');
    const path = document.createElementNS(ns, 'path');
    path.setAttribute('stroke', 'currentColor');
    path.setAttribute('stroke-width', '1.5');
    path.setAttribute('stroke-linecap', 'round');
    path.setAttribute('stroke-linejoin', 'round');

    if (type === 'lock') {
      path.setAttribute('d', 'M4.5 7V5.25a3.5 3.5 0 0 1 7 0V7M3.5 7h9a1 1 0 0 1 1 1v5a1 1 0 0 1-1 1h-9a1 1 0 0 1-1-1V8a1 1 0 0 1 1-1Z');
    } else if (type === 'unlock') {
      path.setAttribute('d', 'M11.5 7V5.25a3.5 3.5 0 0 0-6.6-1.6M3.5 7h9a1 1 0 0 1 1 1v5a1 1 0 0 1-1 1h-9a1 1 0 0 1-1-1V8a1 1 0 0 1 1-1Z');
    } else if (type === 'pin') {
      path.setAttribute('d', 'M5.5 2.5h5l-.8 4.2 2.1 2.1H4.2l2.1-2.1-.8-4.2ZM8 8.8V14');
    } else if (type === 'return') {
      path.setAttribute('d', 'M6.5 4.5 3 8l3.5 3.5M3.5 8h6.2a3.3 3.3 0 0 1 0 6.6H8');
    } else if (type === 'down') {
      path.setAttribute('d', 'M8 3v10m0 0-3.5-3.5M8 13l3.5-3.5');
    } else if (type === 'float') {
      path.setAttribute('d', 'M2.5 3.5h11a1 1 0 0 1 1 1v7a1 1 0 0 1-1 1h-11a1 1 0 0 1-1-1v-7a1 1 0 0 1 1-1ZM8.5 7.5h4v3h-4z');
    } else if (type === 'settings') {
      path.setAttribute('d', 'M8 5.4a2.6 2.6 0 1 0 0 5.2 2.6 2.6 0 0 0 0-5.2ZM8 2v1.2M8 12.8V14M2 8h1.2M12.8 8H14M3.7 3.7l.9.9M11.4 11.4l.9.9M12.3 3.7l-.9.9M4.6 11.4l-.9.9');
    }
    svg.appendChild(path);
    return svg;
  }

  class ChatListController {
    constructor(list) {
      this.list = list;
      this.wrapper = list.closest(WRAPPER_SELECTOR) || list.parentElement;
      isReverseList(list, true);
      this.convId = getInternals(list).convId;
      this.bypassDepth = 0;
      this.isSyntheticWheel = false;

      this.lastUserScrollGestureTs = 0;
      this.isDraggingScrollbar = false;
      this.lastUserBottomIntentTs = 0;
      this.lastAutoRestoreTs = 0;
      this.lastBlockToastTs = 0;
      this.lastKnownDist = getDistFromBottom(list);
      this.lastStableDist = this.lastKnownDist;
      this.lastStableAnchor = null;

      this.stabilizeCancel = null;
      this.restoreCancel = null;
      this.isRestoring = false;
      this.toastTimer = null;
      this.scrollDebounceTimer = null;
      this.detachGcTimer = null;
      this.uiSyncRaf = 0;
      this.reparentCheckRaf = 0;
      this.resizeObserver = null;
      this.destroyed = false;

      // Diff cache for syncUiNow() so scrolling performs zero redundant DOM writes
      this._uiCache = {
        lockEnabled: null,
        isPinned: null,
        isFloatOpen: null,
        isSettingsOpen: null,
        showDown: null,
        showReturn: null,
        returnLabel: null,
        returnSub: null,
      };

      activeControllers.add(this);
      this.patchScrollMethods();
      this.mountUI();
      this.bindEvents();
      this.scheduleUiSync();
      setTimeout(() => {
        if (!this.destroyed && this.list.isConnected) {
          this.notifyConversationMeta();
        }
      }, 120);
    }

    scheduleDetachCheck() {
      if (this.destroyed || this.detachGcTimer) return;
      // Grace period (2s) so temporary DOM reparenting (~25ms–1200ms) never destroys the controller
      this.detachGcTimer = setTimeout(() => {
        this.detachGcTimer = null;
        if (!this.destroyed && !this.list.isConnected) {
          this.destroy();
        }
      }, 2200);
    }

    cancelDetachCheck() {
      if (this.detachGcTimer) {
        clearTimeout(this.detachGcTimer);
        this.detachGcTimer = null;
      }
    }

    getAnchor() {
      this.refreshConvId();
      syncAnchorStoreScope();
      return anchorStore[this.convId] || null;
    }

    setAnchor(anchor) {
      this.refreshConvId();
      writeAnchor(this.convId, anchor || null);
      this.scheduleUiSync();
    }

    refreshConvId() {
      const internals = getInternals(this.list);
      const next = internals.convId;
      if (!next || next === this.convId) return false;
      // Ignore a transient fiber-miss fallback ('default' or 'name:...' with no fiber syProps)
      // when we already have a concrete convId
      const hasRealConv = !!this.convId && this.convId !== 'default' && !this.convId.startsWith('name:');
      if (next === 'default' && this.convId && this.convId !== 'default') return false;
      if (hasRealConv && next.startsWith('name:') && !internals.syProps) return false;
      const prevConvId = this.convId;
      this.convId = next;
      // Douyin may reuse the same list node across conversations: drop the previous
      // chat's scroll bookkeeping so its anchor/dist never block or hijack the new chat.
      // (A fallback id resolving to the real one is the same chat, not a switch.)
      const isFallbackUpgrade =
        !prevConvId ||
        prevConvId === 'default' ||
        (prevConvId.startsWith('name:') && !next.startsWith('name:'));
      const switched = !isFallbackUpgrade;
      if (switched) this.resetScrollStateForNewConversation();
      this.notifyConversationMeta();
      return switched;
    }

    resetScrollStateForNewConversation() {
      this.cancelOngoingAnimations();
      clearTimeout(this.scrollDebounceTimer);
      if (this.reparentCheckRaf) {
        cancelAnimationFrame(this.reparentCheckRaf);
        this.reparentCheckRaf = 0;
      }
      this.lastStableAnchor = null;
      this.lastKnownDist = 0;
      this.lastStableDist = 0;
      this.lastUserBottomIntentTs = Date.now();
      this.lastAutoRestoreTs = 0;
      this.hideToast();
      this.scheduleUiSync();
    }

    notifyConversationMeta() {
      try {
        window.__DY_IM_ANCHOR_V1__?.recordConversationFromList?.(this.list, this.convId);
      } catch (_) {}
    }

    withBypass(fn) {
      this.bypassDepth++;
      try {
        return fn();
      } finally {
        this.bypassDepth--;
      }
    }

    captureBeforeJumpToBottom() {
      const existing = this.getAnchor();
      if (existing && existing.pinned) return existing;
      if (existing && isAnchorVisibleInViewport(this.list, existing)) {
        const el = findMessageElementInDom(this.list, existing);
        const refreshed = extractAnchorFromElement(this.list, el, existing.source, false);
        if (refreshed) {
          this.setAnchor(refreshed);
          return refreshed;
        }
      }
      const focal = pickViewportAnchorElement(this.list);
      if (focal) {
        const captured = extractAnchorFromElement(this.list, focal, 'auto', false);
        if (captured) {
          this.setAnchor(captured);
          return captured;
        }
      }
      return existing;
    }

    isProgrammaticJumpToBottom(targetTop) {
      if (this.bypassDepth > 0) return false;
      if (Date.now() - this.lastUserBottomIntentTs < 650) return false;
      const currDist = getDistFromBottom(this.list);
      const targetDist = targetTopToDistFromBottom(this.list, targetTop);
      return currDist >= 90 && targetDist <= 10;
    }

    shouldBlockJumpToBottom(targetTop) {
      if (!this.isProgrammaticJumpToBottom(targetTop)) return false;
      // On a reused list node, allow the new conversation's initial jump-to-bottom
      if (this.refreshConvId()) return false;
      if (!settings.lockEnabled) {
        this.captureBeforeJumpToBottom();
        return false;
      }
      return true;
    }

    onBlockedJump() {
      this.captureBeforeJumpToBottom();
      // Preserve 120Hz trackpad momentum scroll when user scrolled very recently
      if (Date.now() - this.lastUserScrollGestureTs >= 250) {
        const focal = pickViewportAnchorElement(this.list);
        if (focal) {
          const liveViewportAnchor = extractAnchorFromElement(this.list, focal, 'live', false);
          if (liveViewportAnchor) {
            this.startStabilize(liveViewportAnchor, 950);
          }
        }
      }

      const now = Date.now();
      if (now - this.lastBlockToastTs > 1500) {
        this.lastBlockToastTs = now;
        this.showToast('已保持当前位置', '去底部 ↓', () => this.jumpToBottomByUser());
      }
    }

    patchScrollMethods() {
      const self = this;
      const list = this.list;

      const patchedScrollTo = function patchedScrollTo(...args) {
        if (!self.destroyed) {
          const top = parseScrollToArgs(args);
          if (top !== null && self.shouldBlockJumpToBottom(top)) {
            self.onBlockedJump();
            return;
          }
        }
        return origScrollTo.apply(this, args);
      };

      const patchedScroll = function patchedScroll(...args) {
        if (!self.destroyed) {
          const top = parseScrollToArgs(args);
          if (top !== null && self.shouldBlockJumpToBottom(top)) {
            self.onBlockedJump();
            return;
          }
        }
        return origScroll.apply(this, args);
      };

      list.scrollTo = patchedScrollTo;
      list.scroll = patchedScroll;
      this._patched = { scrollTo: patchedScrollTo, scroll: patchedScroll, scrollTop: false };

      if (scrollTopDesc && scrollTopDesc.configurable) {
        Object.defineProperty(list, 'scrollTop', {
          configurable: true,
          enumerable: scrollTopDesc.enumerable,
          get() {
            return rawGetScrollTop(this);
          },
          set(val) {
            if (!self.destroyed) {
              const num = Number(val);
              if (!Number.isNaN(num) && self.shouldBlockJumpToBottom(num)) {
                self.onBlockedJump();
                return;
              }
            }
            rawSetScrollTop(this, val);
          },
        });
        this._patched.scrollTop = true;
      }
    }

    // Remove our per-instance overrides so a destroyed controller never keeps blocking scrolls
    unpatchScrollMethods() {
      const list = this.list;
      const p = this._patched;
      if (!list || !p) return;
      this._patched = null;
      try {
        if (Object.prototype.hasOwnProperty.call(list, 'scrollTo') && list.scrollTo === p.scrollTo) delete list.scrollTo;
        if (Object.prototype.hasOwnProperty.call(list, 'scroll') && list.scroll === p.scroll) delete list.scroll;
        if (p.scrollTop && Object.prototype.hasOwnProperty.call(list, 'scrollTop')) delete list.scrollTop;
      } catch (_) {}
    }

    startStabilize(anchor, durationMs) {
      if (this.stabilizeCancel) this.stabilizeCancel();
      if (!anchor || !anchor.clientId) return;

      const list = this.list;
      const targetOffset = anchor.viewportOffsetTop;
      const deadline = performance.now() + durationMs;
      let rafId = 0;
      let revealedOnce = false;
      let done = false;

      const stop = () => {
        if (done) return;
        done = true;
        cancelAnimationFrame(rafId);
        mo.disconnect();
        this.stabilizeCancel = null;
      };

      const align = () => {
        if (done) return;
        if (this.destroyed) {
          stop();
          return;
        }
        const el = findMessageElementInDom(list, anchor);
        if (el) {
          const listRect = list.getBoundingClientRect();
          const elRect = el.getBoundingClientRect();
          const delta = (elRect.top - listRect.top) - targetOffset;
          if (Math.abs(delta) > 1) {
            this.withBypass(() => {
              rawSetScrollTop(list, rawGetScrollTop(list) + delta);
            });
          }
        } else if (!revealedOnce) {
          revealedOnce = true;
          const { syProps } = getInternals(list);
          if (syProps && typeof syProps.revealRow === 'function') {
            this.withBypass(() => syProps.revealRow(anchor.clientId));
          }
        }
      };

      const tick = () => {
        if (done) return;
        if (this.destroyed) {
          stop();
          return;
        }
        align();
        if (performance.now() < deadline) {
          rafId = requestAnimationFrame(tick);
        } else {
          stop();
        }
      };

      const mo = new MutationObserver(() => align());
      mo.observe(list, { childList: true, subtree: false });

      this.stabilizeCancel = stop;
      align();
      rafId = requestAnimationFrame(tick);
    }

    cancelOngoingAnimations() {
      if (this.stabilizeCancel) this.stabilizeCancel();
      if (this.restoreCancel) this.restoreCancel();
    }

    jumpToBottomByUser() {
      this.cancelOngoingAnimations();
      const existing = this.getAnchor();
      if (getDistFromBottom(this.list) >= 90 && (!existing || !existing.pinned)) {
        const focal = pickViewportAnchorElement(this.list);
        if (focal) {
          this.setAnchor(extractAnchorFromElement(this.list, focal, 'before-bottom', false));
        }
      }
      this.lastUserBottomIntentTs = Date.now();
      this.lastStableDist = 0;
      this.lastStableAnchor = null;
      this.withBypass(() => {
        const { vl } = getInternals(this.list);
        if (vl && typeof vl.scrollToBottom === 'function') {
          vl.scrollToBottom();
        } else {
          origScrollTo.call(this.list, { top: scrollTopForDist(this.list, 0), behavior: 'smooth' });
        }
      });
      this.hideToast();
      this.scheduleUiSync();
    }

    handleSilentReset(reason) {
      if (this.destroyed || !this.list.isConnected) return;
      this.cancelDetachCheck();
      if (this.bypassDepth > 0 || this.isRestoring) return;
      if (Date.now() - this.lastUserBottomIntentTs < 650) return;

      const currDist = getDistFromBottom(this.list);
      if (this.lastStableDist < 80 || currDist > 10) return;
      if (reason !== 'reparent' && Date.now() - this.lastUserScrollGestureTs < 420) return;

      // Never restore the previous chat's scroll position onto a newly switched conversation
      if (this.refreshConvId()) return;

      if (!settings.lockEnabled) {
        this.scheduleUiSync();
        return;
      }

      const targetDist = this.lastStableDist;
      const candidateAnchor = this.lastStableAnchor || this.getAnchor();
      const targetAnchor =
        candidateAnchor && Math.abs((candidateAnchor.distFromBottom || 0) - targetDist) <= 120
          ? candidateAnchor
          : null;

      // Synchronously restore scrollTop before browser paints to eliminate bottom flash
      this.withBypass(() => {
        rawSetScrollTop(this.list, scrollTopForDist(this.list, targetDist));
        const { vl } = getInternals(this.list);
        if (vl && typeof vl._calRange === 'function') {
          try {
            vl._calRange();
          } catch (_) {}
        }
      });
      this.lastKnownDist = getDistFromBottom(this.list);

      if (targetAnchor) {
        this.startStabilize(targetAnchor, 650);
      }

      cancelAnimationFrame(this.reparentCheckRaf);
      this.reparentCheckRaf = requestAnimationFrame(() => {
        this.reparentCheckRaf = 0;
        if (this.destroyed || !this.list.isConnected || this.isRestoring) return;
        if (Date.now() - this.lastUserBottomIntentTs < 650) return;
        if (this.refreshConvId()) return;
        const d = getDistFromBottom(this.list);
        if (d <= 10 && this.lastStableDist >= 80) {
          if (targetAnchor) {
            this.restoreAnchor(targetAnchor, { silent: true });
          } else {
            this.withBypass(() => {
              rawSetScrollTop(this.list, scrollTopForDist(this.list, targetDist));
            });
          }
        } else if (targetAnchor && !isAnchorVisibleInViewport(this.list, targetAnchor)) {
          this.restoreAnchor(targetAnchor, { silent: true });
        }
      });

      const now = Date.now();
      if (now - this.lastBlockToastTs > 2000) {
        this.lastBlockToastTs = now;
        this.showToast('已保持当前位置', '去底部 ↓', () => this.jumpToBottomByUser());
      }
      this.scheduleUiSync();
    }

    async restoreAnchor(anchor, opts = {}) {
      if (!anchor) return;
      this.cancelOngoingAnimations();

      const list = this.list;
      const silent = !!opts.silent;
      let cancelled = false;
      this.isRestoring = true;
      if (!silent) this.updateReturnButtonLabel('定位中…');

      this.restoreCancel = () => {
        cancelled = true;
        this.isRestoring = false;
        this.restoreCancel = null;
        this.scheduleUiSync();
      };

      const waitFrame = () => new Promise((resolve) => requestAnimationFrame(resolve));
      const waitMs = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

      const alignElement = async (el) => {
        const listRect = list.getBoundingClientRect();
        const desiredOffset = Math.max(
          44,
          Math.min(anchor.viewportOffsetTop || 140, Math.round(listRect.height * 0.45))
        );
        for (let i = 0; i < 8; i++) {
          if (cancelled || this.destroyed) return;
          const liveEl = findMessageElementInDom(list, anchor) || el;
          if (!liveEl || !liveEl.isConnected) break;
          const lr = list.getBoundingClientRect();
          const er = liveEl.getBoundingClientRect();
          const delta = (er.top - lr.top) - desiredOffset;
          if (Math.abs(delta) > 1.5) {
            this.withBypass(() => {
              rawSetScrollTop(list, rawGetScrollTop(list) + delta);
            });
          }
          await waitFrame();
        }
        if (!cancelled) {
          this.lastKnownDist = getDistFromBottom(list);
          if (this.lastKnownDist >= 20) {
            this.lastStableDist = this.lastKnownDist;
            this.lastStableAnchor = anchor;
          }
          if (!silent) {
            const finalEl = findMessageElementInDom(list, anchor) || el;
            flashHighlight(finalEl);
          }
        }
      };

      const tryRevealFromReact = () => {
        const { syProps, vl } = getInternals(list);
        let targetClientId = null;

        if (syProps && Array.isArray(syProps.rows)) {
          let row = null;
          if (anchor.clientId) {
            row = syProps.rows.find((r) => r && r.clientId === anchor.clientId);
          }
          if (!row && anchor.serverId) {
            row = syProps.rows.find((r) => r && r.message && String(r.message.serverId) === String(anchor.serverId));
          }
          if (row) {
            targetClientId = row.clientId;
          }
        }

        if (targetClientId && syProps && typeof syProps.revealRow === 'function') {
          this.withBypass(() => syProps.revealRow(targetClientId));
          return true;
        }

        if (vl && Array.isArray(vl.props?.items) && typeof vl.scrollToIndex === 'function') {
          const idToFind = targetClientId || anchor.clientId;
          if (idToFind) {
            const idx = vl.props.items.findIndex((it) => it && it.id === idToFind);
            if (idx >= 0) {
              this.withBypass(() => vl.scrollToIndex(idx));
              return true;
            }
          }
        }
        return false;
      };

      try {
        let el = findMessageElementInDom(list, anchor);
        if (el) {
          await alignElement(el);
          if (opts.toastText) this.showToast(opts.toastText);
          return;
        }

        if (tryRevealFromReact()) {
          for (let i = 0; i < 16; i++) {
            if (cancelled || this.destroyed) return;
            await waitFrame();
            el = findMessageElementInDom(list, anchor);
            if (el) {
              await alignElement(el);
              if (opts.toastText) this.showToast(opts.toastText);
              return;
            }
          }
        }

        if (!silent) this.updateReturnButtonLabel('定位中');
        if (anchor.distFromBottom > 0) {
          this.withBypass(() => {
            rawSetScrollTop(list, scrollTopForDist(list, anchor.distFromBottom));
          });
          await waitFrame();
          await waitFrame();
          el = findMessageElementInDom(list, anchor);
          if (el) {
            await alignElement(el);
            if (opts.toastText) this.showToast(opts.toastText);
            return;
          }
        }

        for (let step = 0; step < 14; step++) {
          if (cancelled || this.destroyed) return;
          if (tryRevealFromReact()) {
            await waitFrame();
            await waitFrame();
            el = findMessageElementInDom(list, anchor);
            if (el) {
              await alignElement(el);
              if (opts.toastText) this.showToast(opts.toastText);
              return;
            }
          }

          const prevScrollHeight = list.scrollHeight;
          const oldestTop = scrollTopForDist(list, list.scrollHeight - list.clientHeight);
          this.withBypass(() => {
            rawSetScrollTop(list, oldestTop);
            list.dispatchEvent(new Event('scroll'));
            this.isSyntheticWheel = true;
            try {
              list.dispatchEvent(new WheelEvent('wheel', { deltaY: -120, bubbles: true, cancelable: true }));
            } finally {
              this.isSyntheticWheel = false;
            }
          });

          await waitMs(380);
          if (cancelled || this.destroyed) return;

          el = findMessageElementInDom(list, anchor);
          if (el) {
            await alignElement(el);
            if (opts.toastText) this.showToast(opts.toastText);
            return;
          }

          if (list.scrollHeight === prevScrollHeight && step >= 2) {
            break;
          }
        }

        if (!cancelled && anchor.distFromBottom > 0) {
          this.withBypass(() => {
            rawSetScrollTop(list, scrollTopForDist(list, anchor.distFromBottom));
          });
          if (!silent) this.showToast('未匹配到原消息，已滚至近似位置');
        }
      } finally {
        if (!cancelled) {
          this.isRestoring = false;
          this.restoreCancel = null;
          this.scheduleUiSync();
        }
      }
    }

    mountUI() {
      if (!this.wrapper) return;
      this.wrapper.querySelectorAll('.dy-im-anchor-toolbar, .dy-im-anchor-return-wrap, .dy-im-anchor-toast').forEach((n) => n.remove());

      const toolbar = document.createElement('div');
      toolbar.className = 'dy-im-anchor-toolbar';

      const lockBtn = document.createElement('button');
      lockBtn.type = 'button';
      lockBtn.className = 'dy-im-anchor-btn';
      lockBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        settings.lockEnabled = !settings.lockEnabled;
        saveSettings(settings);
        this.syncAllToolbars();
        this.showToast(settings.lockEnabled ? '已开启防跳底（转发/回复保持位置）' : '已关闭防跳底（仍可一键返回锚点）');
      });

      const pinBtn = document.createElement('button');
      pinBtn.type = 'button';
      pinBtn.className = 'dy-im-anchor-btn';
      pinBtn.title = '手动钉住当前正在看的消息作为固定锚点（再次点击可取消）';
      pinBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        this.handlePinClick();
      });

      const floatBtn = document.createElement('button');
      floatBtn.type = 'button';
      floatBtn.className = 'dy-im-anchor-btn';
      floatBtn.title = '打开/关闭独立悬浮窗（始终显示最新消息并可直接回复）';
      floatBtn.append(createSvgIcon('float'), document.createTextNode('悬浮'));
      floatBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        window.__DY_IM_ANCHOR_V1__?.toggleFloating?.();
      });

      const downBtn = document.createElement('button');
      downBtn.type = 'button';
      downBtn.className = 'dy-im-anchor-btn';
      downBtn.title = '去最底部看最新消息（同时保留当前锚点方便一键返回）';
      downBtn.appendChild(createSvgIcon('down'));
      downBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        this.jumpToBottomByUser();
      });

      const settingsBtn = document.createElement('button');
      settingsBtn.type = 'button';
      settingsBtn.className = 'dy-im-anchor-btn';
      settingsBtn.dataset.dyAction = 'settings';
      settingsBtn.title = '打开抖音聊天伴侣设置中心';
      settingsBtn.append(createSvgIcon('settings'), document.createTextNode('设置'));
      settingsBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        window.__DY_IM_ANCHOR_V1__?.v2?.toggleSettings?.();
      });

      toolbar.append(lockBtn, pinBtn, floatBtn, downBtn, settingsBtn);

      const returnWrap = document.createElement('div');
      returnWrap.className = 'dy-im-anchor-return-wrap';

      const returnMain = document.createElement('button');
      returnMain.type = 'button';
      returnMain.className = 'dy-im-anchor-return-main';
      const returnIcon = createSvgIcon('return');
      const returnLabel = document.createElement('span');
      returnLabel.className = 'dy-im-anchor-return-label';
      returnLabel.textContent = '回上次';
      const returnSub = document.createElement('span');
      returnSub.className = 'dy-im-anchor-return-sub';
      returnMain.append(returnIcon, returnLabel, returnSub);

      returnMain.addEventListener('click', (e) => {
        e.stopPropagation();
        if (this.isRestoring) {
          this.cancelOngoingAnimations();
          return;
        }
        const anchor = this.getAnchor();
        if (anchor) {
          this.restoreAnchor(anchor);
        }
      });

      const returnClose = document.createElement('button');
      returnClose.type = 'button';
      returnClose.className = 'dy-im-anchor-return-close';
      returnClose.title = '清除此会话保存的锚点';
      returnClose.textContent = '×';
      returnClose.addEventListener('click', (e) => {
        e.stopPropagation();
        this.cancelOngoingAnimations();
        this.setAnchor(null);
      });

      returnWrap.append(returnMain, returnClose);

      const toast = document.createElement('div');
      toast.className = 'dy-im-anchor-toast';
      const toastText = document.createElement('span');
      const toastAction = document.createElement('button');
      toastAction.type = 'button';
      toastAction.className = 'dy-im-anchor-toast-action';
      toast.append(toastText, toastAction);

      this.wrapper.append(toolbar, returnWrap, toast);

      this.ui = {
        toolbar,
        lockBtn,
        pinBtn,
        floatBtn,
        downBtn,
        settingsBtn,
        returnWrap,
        returnMain,
        returnLabel,
        returnSub,
        toast,
        toastText,
        toastAction,
        toastActionHandler: null,
      };

      toastAction.addEventListener('click', (e) => {
        e.stopPropagation();
        if (typeof this.ui.toastActionHandler === 'function') {
          this.ui.toastActionHandler();
        }
      });
    }

    handlePinClick() {
      const existing = this.getAnchor();
      if (existing && existing.pinned) {
        this.setAnchor({ ...existing, pinned: false, updatedAt: Date.now() });
        this.showToast('已取消固定锚点');
        return;
      }
      const focal = pickViewportAnchorElement(this.list);
      if (!focal) {
        this.showToast('当前视口未找到可标记消息');
        return;
      }
      const next = extractAnchorFromElement(this.list, focal, 'pinned', true);
      if (next) {
        this.lastStableDist = next.distFromBottom;
        this.lastStableAnchor = next;
        this.setAnchor(next);
        flashHighlight(focal);
        this.showToast(`已钉住锚点：${next.preview}`);
      }
    }

    updateReturnButtonLabel(text) {
      if (this.ui && this.ui.returnLabel) {
        this._uiCache.returnLabel = text;
        this.ui.returnLabel.textContent = text;
      }
    }

    showToast(message, actionLabel = '', actionFn = null) {
      if (!this.ui) return;
      clearTimeout(this.toastTimer);
      this.ui.toastText.textContent = message;
      if (actionLabel && typeof actionFn === 'function') {
        this.ui.toastAction.textContent = actionLabel;
        this.ui.toastAction.style.display = '';
        this.ui.toastActionHandler = actionFn;
      } else {
        this.ui.toastAction.style.display = 'none';
        this.ui.toastActionHandler = null;
      }
      this.ui.toast.classList.add('is-visible');
      this.toastTimer = setTimeout(() => this.hideToast(), 2300);
    }

    hideToast() {
      if (!this.ui) return;
      clearTimeout(this.toastTimer);
      this.ui.toast.classList.remove('is-visible');
    }

    syncAllToolbars() {
      syncAllToolbars();
    }

    scheduleUiSync() {
      if (this.uiSyncRaf || this.destroyed) return;
      this.uiSyncRaf = requestAnimationFrame(() => {
        this.uiSyncRaf = 0;
        this.syncUiNow();
      });
    }

    // Diff-guarded UI update: performs zero DOM mutations during smooth scrolling when state is unchanged
    syncUiNow() {
      if (!this.ui || this.destroyed || !this.list.isConnected) return;
      const anchor = this.getAnchor();
      const dist = getDistFromBottom(this.list);
      const cache = this._uiCache;

      if (cache.lockEnabled !== settings.lockEnabled) {
        cache.lockEnabled = settings.lockEnabled;
        this.ui.lockBtn.classList.toggle('is-on', settings.lockEnabled);
        this.ui.lockBtn.replaceChildren(
          createSvgIcon(settings.lockEnabled ? 'lock' : 'unlock'),
          document.createTextNode(settings.lockEnabled ? '防跳底' : '已暂停')
        );
        this.ui.lockBtn.title = settings.lockEnabled
          ? '防跳底已开启：转发或回复消息时自动保持当前位置（点击暂停）'
          : '防跳底已暂停：点击重新开启';
      }

      const isPinned = !!(anchor && anchor.pinned);
      if (cache.isPinned !== isPinned) {
        cache.isPinned = isPinned;
        this.ui.pinBtn.classList.toggle('is-pinned', isPinned);
        this.ui.pinBtn.replaceChildren(
          createSvgIcon('pin'),
          document.createTextNode(isPinned ? '已钉住' : '钉锚点')
        );
        this.ui.returnWrap.classList.toggle('is-pinned', isPinned);
      }

      const isFloatOpen = !!window.__DY_IM_ANCHOR_V1__?.isFloatingOpen?.();
      if (cache.isFloatOpen !== isFloatOpen) {
        cache.isFloatOpen = isFloatOpen;
        this.ui.floatBtn.classList.toggle('is-on', isFloatOpen);
      }

      const isSettingsOpen = !!window.__DY_IM_ANCHOR_V1__?.v2?.isSettingsOpen?.();
      if (cache.isSettingsOpen !== isSettingsOpen && this.ui.settingsBtn) {
        cache.isSettingsOpen = isSettingsOpen;
        this.ui.settingsBtn.classList.toggle('is-on', isSettingsOpen);
      }

      const showDown = dist >= 140;
      if (cache.showDown !== showDown) {
        cache.showDown = showDown;
        this.ui.downBtn.style.display = showDown ? 'inline-flex' : 'none';
      }

      const anchorVisible = anchor ? isAnchorVisibleInViewport(this.list, anchor) : false;
      const showReturn = !!(anchor && !anchorVisible && (anchor.pinned || anchor.distFromBottom >= 60 || dist <= 40)) || this.isRestoring;
      if (cache.showReturn !== showReturn) {
        cache.showReturn = showReturn;
        this.ui.returnWrap.classList.toggle('is-visible', showReturn);
      }

      if (anchor && !this.isRestoring) {
        const nextLabel = isPinned ? '回锚点' : '回上次';
        const nextSub = anchor.preview
          ? `${isPinned ? '钉住锚点' : '回到上次'} · ${anchor.preview}`
          : (isPinned ? '回到钉住锚点' : '回到上次位置');
        if (cache.returnLabel !== nextLabel) {
          cache.returnLabel = nextLabel;
          this.ui.returnLabel.textContent = nextLabel;
        }
        if (cache.returnSub !== nextSub) {
          cache.returnSub = nextSub;
          this.ui.returnSub.textContent = nextSub;
          this.ui.returnMain.title = `${isPinned ? '钉住锚点' : '上次阅读位置'}：${anchor.preview || anchor.clientId}`;
        }
      }
    }

    isInsideOurUi(target) {
      return !!(target && target.closest && target.closest('.dy-im-anchor-toolbar, .dy-im-anchor-return-wrap, .dy-im-anchor-toast'));
    }

    bindEvents() {
      const list = this.list;
      const wrapper = this.wrapper;

      const markUserScrollGesture = (e) => {
        if (this.isSyntheticWheel) return;
        if (this.isInsideOurUi(e.target)) return;
        this.lastUserScrollGestureTs = Date.now();
        this.cancelOngoingAnimations();
      };

      const onPointerDownOnList = (e) => {
        if (e.button !== 0 || e.ctrlKey) return;
        if (this.isInsideOurUi(e.target)) return;
        this.cancelOngoingAnimations();

        const msgEl = e.target && e.target.closest ? e.target.closest('[data-message-id]') : null;
        if (msgEl && list.contains(msgEl)) {
          const dist = getDistFromBottom(list);
          if (dist >= 20) {
            const captured = extractAnchorFromElement(list, msgEl, 'interact', false);
            if (captured) {
              this.lastStableDist = dist;
              this.lastStableAnchor = captured;
              const existing = this.getAnchor();
              if (!existing || !existing.pinned) {
                this.setAnchor(captured);
              }
            }
          }
        } else {
          this.isDraggingScrollbar = true;
          this.lastUserScrollGestureTs = Date.now();
        }
      };

      const onWindowPointerMove = (e) => {
        if (
          this.isDraggingScrollbar &&
          e.pointerType !== 'touch' &&
          typeof e.buttons === 'number' &&
          (e.buttons & 1) === 0
        ) {
          this.isDraggingScrollbar = false;
        }
      };

      const onWindowPointerUp = () => {
        if (this.isDraggingScrollbar) {
          this.isDraggingScrollbar = false;
          this.lastUserScrollGestureTs = Date.now();
        }
      };

      const onWindowBlurOrCancel = () => {
        if (this.isDraggingScrollbar) {
          this.isDraggingScrollbar = false;
        }
      };

      const onContextMenuOnList = (e) => {
        this.isDraggingScrollbar = false;
        if (this.isInsideOurUi(e.target)) return;
        const msgEl = e.target && e.target.closest ? e.target.closest('[data-message-id]') : null;
        if (msgEl && list.contains(msgEl)) {
          const captured = extractAnchorFromElement(list, msgEl, 'reply-menu', false);
          if (captured) {
            const dist = getDistFromBottom(list);
            if (dist >= 20) {
              this.lastStableDist = dist;
              this.lastStableAnchor = captured;
            }
            const existing = this.getAnchor();
            if (!existing || !existing.pinned) {
              this.setAnchor(captured);
            }
          }
        }
      };

      const onWrapperPointerDown = (e) => {
        if (e.button !== 0 || e.ctrlKey) return;
        const target = e.target;
        if (!(target instanceof Element) || target === list) return;
        if (this.isInsideOurUi(target)) return;
        if (target.closest('[data-message-id]')) return;
        // Only short-text controls (the native "新消息 / 回到底部" pill) count as bottom intent;
        // never read the whole list's innerText (e.g. scrollbar drags on the list itself).
        let isBottomPill = false;
        for (let el = target, d = 0; el && d < 4 && el !== list && el !== wrapper; d++, el = el.parentElement) {
          const txt = (el.textContent || '').replace(/\s+/g, '');
          if (txt.length > 24) break;
          if (/回到底部|新消息|条未读/.test(txt)) {
            isBottomPill = true;
            break;
          }
        }
        if (isBottomPill) {
          if (getDistFromBottom(list) >= 90) {
            this.captureBeforeJumpToBottom();
          }
          this.lastUserBottomIntentTs = Date.now();
          this.lastStableDist = 0;
          this.lastStableAnchor = null;
        }
      };

      const onKeyDownOnList = (e) => {
        if (e.isComposing || e.keyCode === 229) return;
        if (e.key === 'End' || (e.metaKey && e.key === 'ArrowDown')) {
          this.lastUserBottomIntentTs = Date.now();
        }
        if (['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End', ' '].includes(e.key)) {
          this.lastUserScrollGestureTs = Date.now();
          this.cancelOngoingAnimations();
        }
      };

      const onScroll = (e) => {
        if (this.isDraggingScrollbar) {
          if (e && typeof e.buttons === 'number' && (e.buttons & 1) === 0) {
            this.isDraggingScrollbar = false;
          } else {
            this.lastUserScrollGestureTs = Date.now();
          }
        }
        const currDist = getDistFromBottom(list);
        const prevDist = Math.max(this.lastKnownDist, this.lastStableDist);
        this.lastKnownDist = currDist;

        const now = Date.now();
        const recentUserScroll = now - this.lastUserScrollGestureTs < 420;
        const recentBottomIntent = now - this.lastUserBottomIntentTs < 650;

        if (recentUserScroll || recentBottomIntent) {
          this.lastStableDist = currDist;
          if (currDist < 80) {
            this.lastStableAnchor = null;
          }
        }

        if (
          this.bypassDepth === 0 &&
          !this.isRestoring &&
          prevDist >= 120 &&
          currDist <= 10 &&
          !recentUserScroll &&
          !recentBottomIntent
        ) {
          // Check for a conversation switch before lastStableAnchor short-circuits getAnchor()
          if (this.refreshConvId()) return;
          const saved = this.lastStableAnchor || this.getAnchor();
          if (settings.lockEnabled && saved && now - this.lastAutoRestoreTs > 1000) {
            this.lastAutoRestoreTs = now;
            this.restoreAnchor(saved, { toastText: '已自动回到上次位置' });
            return;
          }
          this.scheduleUiSync();
          return;
        }

        if (recentUserScroll && currDist >= 110 && this.bypassDepth === 0 && !this.isRestoring) {
          clearTimeout(this.scrollDebounceTimer);
          this.scrollDebounceTimer = setTimeout(() => {
            if (this.destroyed || this.isRestoring || !list.isConnected) return;
            const liveDist = getDistFromBottom(list);
            if (liveDist < 110) return;
            this.lastStableDist = liveDist;
            const existing = this.getAnchor();
            if (existing && existing.pinned) {
              const focal = pickViewportAnchorElement(list);
              if (focal) {
                this.lastStableAnchor = extractAnchorFromElement(list, focal, 'scroll', false);
              }
              this.scheduleUiSync();
              return;
            }
            if (
              existing &&
              (existing.source === 'interact' || existing.source === 'reply-menu') &&
              isAnchorVisibleInViewport(list, existing)
            ) {
              const el = findMessageElementInDom(list, existing);
              const refreshed = extractAnchorFromElement(list, el, existing.source, false);
              if (refreshed) {
                this.lastStableAnchor = refreshed;
                this.setAnchor(refreshed);
              }
              return;
            }
            const focal = pickViewportAnchorElement(list);
            if (focal) {
              const next = extractAnchorFromElement(list, focal, 'scroll', false);
              if (next) {
                this.lastStableAnchor = next;
                this.setAnchor(next);
              }
            }
          }, 140);
        }

        this.scheduleUiSync();
      };

      list.addEventListener('wheel', markUserScrollGesture, { passive: true, capture: true });
      list.addEventListener('touchstart', markUserScrollGesture, { passive: true, capture: true });
      list.addEventListener('pointerdown', onPointerDownOnList, true);
      list.addEventListener('contextmenu', onContextMenuOnList, true);
      list.addEventListener('keydown', onKeyDownOnList, true);
      list.addEventListener('scroll', onScroll, { passive: true });
      window.addEventListener('pointermove', onWindowPointerMove, { passive: true, capture: true });
      window.addEventListener('pointerup', onWindowPointerUp, true);
      window.addEventListener('mouseup', onWindowPointerUp, true);
      window.addEventListener('pointercancel', onWindowBlurOrCancel, true);
      window.addEventListener('contextmenu', onWindowBlurOrCancel, true);
      window.addEventListener('blur', onWindowBlurOrCancel);
      document.addEventListener('visibilitychange', onWindowBlurOrCancel);
      if (wrapper) {
        wrapper.addEventListener('pointerdown', onWrapperPointerDown, true);
      }

      if (typeof ResizeObserver === 'function') {
        this.resizeObserver = new ResizeObserver(() => {
          this.handleSilentReset('resize');
        });
        this.resizeObserver.observe(list);
      }

      this._cleanupListeners = () => {
        list.removeEventListener('wheel', markUserScrollGesture, true);
        list.removeEventListener('touchstart', markUserScrollGesture, true);
        list.removeEventListener('pointerdown', onPointerDownOnList, true);
        list.removeEventListener('contextmenu', onContextMenuOnList, true);
        list.removeEventListener('keydown', onKeyDownOnList, true);
        list.removeEventListener('scroll', onScroll);
        window.removeEventListener('pointermove', onWindowPointerMove, true);
        window.removeEventListener('pointerup', onWindowPointerUp, true);
        window.removeEventListener('mouseup', onWindowPointerUp, true);
        window.removeEventListener('pointercancel', onWindowBlurOrCancel, true);
        window.removeEventListener('contextmenu', onWindowBlurOrCancel, true);
        window.removeEventListener('blur', onWindowBlurOrCancel);
        document.removeEventListener('visibilitychange', onWindowBlurOrCancel);
        if (wrapper) {
          wrapper.removeEventListener('pointerdown', onWrapperPointerDown, true);
        }
        if (this.resizeObserver) {
          this.resizeObserver.disconnect();
          this.resizeObserver = null;
        }
      };
    }

    destroy() {
      if (this.destroyed) return;
      this.destroyed = true;
      activeControllers.delete(this);
      // Let scanAndAttach re-attach a fresh controller if React reconnects the same node later
      if (attachedLists.get(this.list) === this) attachedLists.delete(this.list);
      this.unpatchScrollMethods();
      this.cancelOngoingAnimations();
      this.cancelDetachCheck();
      clearTimeout(this.scrollDebounceTimer);
      clearTimeout(this.toastTimer);
      if (this.uiSyncRaf) cancelAnimationFrame(this.uiSyncRaf);
      if (this.reparentCheckRaf) cancelAnimationFrame(this.reparentCheckRaf);
      if (this._cleanupListeners) this._cleanupListeners();
      if (this.ui) {
        this.ui.toolbar.remove();
        this.ui.returnWrap.remove();
        this.ui.toast.remove();
      }
    }
  }

  function queryMessageLists(forceFallback = false) {
    const fast = document.getElementsByClassName(LIST_CLASS);
    if (fast.length > 0) return fast;
    const hasImDialog = !!document.querySelector('[data-e2e="im-dialog"]');
    if (!forceFallback && !hasImDialog && !sawMessageListClassHint) {
      return fast;
    }
    const wait = FALLBACK_SCAN_MIN_INTERVAL_MS - (Date.now() - lastFallbackScanTs);
    if (!forceFallback && wait > 0) {
      scheduleScan(wait + 20);
      return null;
    }
    lastFallbackScanTs = Date.now();
    sawMessageListClassHint = false;
    return document.querySelectorAll(LIST_FALLBACK_SELECTOR);
  }

  function scanAndAttach(forceFallback = false) {
    const lists = queryMessageLists(forceFallback);
    if (!lists) return;
    for (let i = 0; i < lists.length; i++) {
      const list = lists[i];
      const existing = attachedLists.get(list);
      if (!existing || existing.destroyed) {
        try {
          attachedLists.set(list, new ChatListController(list));
        } catch (_) {}
      }
    }
  }

  // Throttled scan: prevents querySelector churn while Douyin danmaku / timers mutate DOM at 60fps
  let scanTimer = 0;
  let pendingVisibilityScan = false;
  function scheduleScan(delayMs = 220) {
    if (document.hidden) {
      pendingVisibilityScan = true;
      return;
    }
    if (scanTimer) return;
    scanTimer = setTimeout(() => {
      scanTimer = 0;
      if (document.hidden) {
        pendingVisibilityScan = true;
        return;
      }
      scanAndAttach(false);
    }, delayMs);
  }

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      if (scanTimer) {
        clearTimeout(scanTimer);
        scanTimer = 0;
        pendingVisibilityScan = true;
      }
      return;
    }
    if (activeControllers.size > 0) {
      for (const ctrl of activeControllers) {
        if (ctrl.destroyed) continue;
        if (!ctrl.list.isConnected) {
          ctrl.scheduleDetachCheck();
        } else {
          ctrl.cancelDetachCheck();
        }
      }
    }
    if (pendingVisibilityScan) {
      pendingVisibilityScan = false;
      scheduleScan(60);
    }
  });

  const rootObserver = new MutationObserver((mutations) => {
    // True 0Hz background: always defer observer work while tab is hidden (even when controllers are attached)
    if (document.hidden) {
      pendingVisibilityScan = true;
      return;
    }

    let sawStructuralAddition = false;

    if (activeControllers.size > 0) {
      for (const ctrl of activeControllers) {
        if (ctrl.destroyed) continue;
        if (!ctrl.list.isConnected) {
          ctrl.scheduleDetachCheck();
          continue;
        }
        ctrl.cancelDetachCheck();
      }
    }

    for (let i = 0; i < mutations.length; i++) {
      const added = mutations[i].addedNodes;
      for (let j = 0; j < added.length; j++) {
        const n = added[j];
        if (n.nodeType !== 1) continue;
        const cls = typeof n.className === 'string' ? n.className : '';
        const isMsgListHint = cls.includes('messageMessageList');
        if (isMsgListHint) {
          sawMessageListClassHint = true;
        }
        // Skip leaf nodes (danmaku spans, timestamps, counters)
        if (n.childElementCount === 0 && !n.classList.contains(LIST_CLASS) && !isMsgListHint) continue;

        sawStructuralAddition = true;
        if (activeControllers.size > 0) {
          for (const ctrl of activeControllers) {
            if (!ctrl.destroyed && ctrl.list.isConnected && (n === ctrl.list || n.contains(ctrl.list))) {
              ctrl.handleSilentReset('reparent');
            }
          }
        }
      }
    }

    if (sawStructuralAddition) {
      scheduleScan();
    }
  });

  if (document.body) {
    rootObserver.observe(document.body, { childList: true, subtree: true });
    scanAndAttach(false);
  } else {
    document.addEventListener('DOMContentLoaded', () => {
      rootObserver.observe(document.body, { childList: true, subtree: true });
      scanAndAttach(false);
    });
  }

  window.__DY_IM_ANCHOR_V1__ = {
    version: '2.3.2',
    getSettings: () => ({ ...settings }),
    getStore: () => {
      syncAnchorStoreScope();
      return { ...anchorStore };
    },
    getPrimaryList: getPrimaryMessageList,
    getReactFiber,
    getController: () => {
      const list = getPrimaryMessageList();
      return list ? attachedLists.get(list) || null : null;
    },
    getInternals: (list) => getInternals(list || getPrimaryMessageList()),
    findMessageElementInDom: (listOrAnchor, maybeAnchor) => {
      if (maybeAnchor !== undefined) {
        return findMessageElementInDom(listOrAnchor || getPrimaryMessageList(), maybeAnchor);
      }
      const list = getPrimaryMessageList();
      return list ? findMessageElementInDom(list, listOrAnchor) : null;
    },
    extractAnchorFromElement: (listOrEl, maybeEl, source = 'api', pinned = false) => {
      if (listOrEl instanceof Element && maybeEl instanceof Element) {
        return extractAnchorFromElement(listOrEl, maybeEl, source, pinned);
      }
      const list = getPrimaryMessageList();
      return list ? extractAnchorFromElement(list, listOrEl, typeof maybeEl === 'string' ? maybeEl : source, pinned) : null;
    },
    scrollToMessageId: async (clientId, opts = {}) => {
      if (!clientId) return null;
      const list = getPrimaryMessageList();
      const ctrl = list ? attachedLists.get(list) : null;
      if (!list || !ctrl) return null;
      const { syProps } = getInternals(list);
      const serverId = opts.serverId || findServerIdForElement(null, syProps, String(clientId));
      const anchor = {
        clientId: String(clientId),
        serverId: serverId ? String(serverId) : null,
        viewportOffsetTop: typeof opts.viewportOffsetTop === 'number' ? opts.viewportOffsetTop : 180,
        distFromBottom: 0,
      };
      await ctrl.restoreAnchor(anchor, opts);
      return findMessageElementInDom(list, anchor);
    },
    flashHighlight,
    syncAllToolbars,
    rescan: () => scanAndAttach(true),
  };
})();
