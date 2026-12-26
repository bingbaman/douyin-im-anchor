(() => {
  'use strict';

  const API = window.__DY_IM_ANCHOR_V1__;
  const v2 = API?.v2 || window.__DY_CHAT_COMPANION_V2__;
  if (!API || !v2 || v2.__chatVideoInit) return;
  v2.__chatVideoInit = true;

  // =========================================================
  // Constants & Storage Keys
  // =========================================================

  const WATCHED_STORAGE_KEY = 'dy_companion_v2_watched_v1';
  const MAX_WATCHED_ENTRIES = 1500;
  const MEDIA_MSG_TYPES = new Set([8, 77, 105, 110]);
  const AWEME_ID_RE = /^\d{12,24}$/;
  const GENERIC_NAMES = new Set(['', '私信', '默认', 'default', '消息', '聊天', '对方']);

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
  // Scoped Supplementary Styles (zero conflict with video.css)
  // =========================================================

  function injectSupplementaryStyles() {
    if (document.getElementById('dy-cc-chat-video-style')) return;
    const style = document.createElement('style');
    style.id = 'dy-cc-chat-video-style';
    style.textContent = `
.dy-cc-watched-badge.is-compact {
  padding: 2px 5px;
  font-size: 9.5px;
}
.dy-cc-queue-bar.dy-cc-queue-pills {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 0;
  border: none;
  background: transparent;
  box-shadow: none;
  backdrop-filter: none;
  -webkit-backdrop-filter: none;
  pointer-events: none;
}
.dy-cc-queue-bar.dy-cc-queue-pills.is-dock-top {
  gap: 4px;
  pointer-events: auto;
}
.dy-cc-queue-nav-pill {
  display: inline-flex;
  align-items: center;
  gap: 1px;
  height: 28px;
  padding: 0 3px;
  border-radius: 999px;
  background: rgba(16, 18, 28, 0.74);
  border: 1px solid rgba(255, 255, 255, 0.14);
  backdrop-filter: blur(14px) saturate(1.4);
  -webkit-backdrop-filter: blur(14px) saturate(1.4);
  box-shadow: 0 4px 14px rgba(0, 0, 0, 0.32), inset 0 1px 0 rgba(255, 255, 255, 0.08);
  pointer-events: auto;
  box-sizing: border-box;
  transition: background 0.16s ease, border-color 0.16s ease, transform 0.2s var(--dy-spring, cubic-bezier(0.22, 1.18, 0.36, 1));
}
.dy-cc-queue-bar.is-dock-top .dy-cc-queue-nav-pill {
  height: 26px;
  background: rgba(255, 255, 255, 0.06);
  border-color: rgba(255, 255, 255, 0.1);
  box-shadow: none;
  backdrop-filter: none;
  -webkit-backdrop-filter: none;
}
.dy-cc-queue-nav-pill:hover {
  background: rgba(24, 27, 40, 0.88);
  border-color: rgba(255, 255, 255, 0.22);
}
.dy-cc-queue-bar.is-dock-top .dy-cc-queue-nav-pill:hover {
  background: rgba(255, 255, 255, 0.12);
  border-color: rgba(255, 255, 255, 0.18);
}
.dy-cc-queue-nav-pill .dy-cc-queue-btn {
  height: 22px;
  padding: 0 6px;
  gap: 2px;
  border-radius: 999px;
  white-space: nowrap;
  justify-content: center;
}
.dy-cc-queue-nav-pill .dy-cc-queue-btn:hover:not(:disabled) {
  background: rgba(255, 255, 255, 0.14);
  color: #ffffff;
}
.dy-cc-queue-pill {
  height: 28px;
  padding: 0 9px;
  gap: 4px;
  border-radius: 999px;
  background: rgba(16, 18, 28, 0.74);
  border: 1px solid rgba(255, 255, 255, 0.14);
  backdrop-filter: blur(14px) saturate(1.4);
  -webkit-backdrop-filter: blur(14px) saturate(1.4);
  box-shadow: 0 4px 14px rgba(0, 0, 0, 0.32), inset 0 1px 0 rgba(255, 255, 255, 0.08);
  color: rgba(255, 255, 255, 0.88);
  font-size: 11.5px;
  font-weight: 500;
  line-height: 1;
  pointer-events: auto;
  box-sizing: border-box;
  transition: background 0.16s ease, border-color 0.16s ease, color 0.16s ease, transform 0.2s var(--dy-spring, cubic-bezier(0.22, 1.18, 0.36, 1));
}
.dy-cc-queue-bar.is-dock-top .dy-cc-queue-pill {
  height: 26px;
  padding: 0 8px;
  background: rgba(255, 255, 255, 0.06);
  border-color: rgba(255, 255, 255, 0.1);
  box-shadow: none;
  backdrop-filter: none;
  -webkit-backdrop-filter: none;
}
.dy-cc-queue-pill.is-dir {
  padding: 0 8px;
  justify-content: center;
  white-space: nowrap;
}
.dy-cc-queue-bar.is-dock-top .dy-cc-queue-pill.is-dir {
  padding: 0 8px;
}
.dy-cc-queue-pill:hover:not(:disabled) {
  background: rgba(24, 27, 40, 0.9);
  border-color: rgba(255, 255, 255, 0.24);
  color: #ffffff;
  transform: translateY(-1px);
}
.dy-cc-queue-bar.is-dock-top .dy-cc-queue-pill:hover:not(:disabled) {
  background: rgba(255, 255, 255, 0.16);
  border-color: rgba(255, 255, 255, 0.22);
  color: #ffffff;
  transform: none;
}
.dy-cc-queue-pill:active:not(:disabled),
.dy-cc-queue-bar.is-dock-top .dy-cc-queue-pill:active:not(:disabled) {
  transform: scale(0.94);
}
.dy-cc-queue-btn.is-on,
.dy-cc-queue-bar.is-dock-top .dy-cc-queue-btn.is-on {
  background: rgba(254, 44, 85, 0.26);
  border-color: rgba(254, 44, 85, 0.56);
  color: #ff99ac;
  box-shadow: 0 4px 14px rgba(254, 44, 85, 0.22);
}
.dy-cc-queue-btn.is-on:hover:not(:disabled),
.dy-cc-queue-bar.is-dock-top .dy-cc-queue-btn.is-on:hover:not(:disabled) {
  background: rgba(254, 44, 85, 0.4);
  border-color: rgba(254, 44, 85, 0.74);
  color: #ffffff;
}
.dy-cc-queue-counter-btn {
  appearance: none;
  border: none;
  background: transparent;
  color: rgba(255, 255, 255, 0.88);
  font-family: var(--dy-cc-font, sans-serif);
  font-size: 11px;
  font-weight: 500;
  font-variant-numeric: tabular-nums;
  height: 22px;
  padding: 0 5px;
  border-radius: 999px;
  cursor: pointer;
  white-space: nowrap;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  transition: background 0.14s ease, color 0.14s ease;
}
.dy-cc-queue-counter-btn:hover {
  background: rgba(255, 255, 255, 0.12);
  color: #ffffff;
}
.dy-cc-queue-counter-btn.is-watched {
  color: #8bf0b1;
}
.dy-cc-forward-sub {
  font-size: 10px;
  padding: 1px 5px;
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.08);
  color: rgba(255, 255, 255, 0.62);
  flex-shrink: 0;
}
.dy-cc-forward-empty {
  padding: 10px 8px;
  font-size: 11.5px;
  line-height: 1.5;
  color: rgba(255, 255, 255, 0.56);
  text-align: center;
}
.dy-cc-forward-fallback-btn {
  appearance: none;
  margin-top: 8px;
  width: 100%;
  border: 1px solid rgba(254, 44, 85, 0.45);
  background: rgba(254, 44, 85, 0.2);
  color: #ff9eb0;
  font-family: var(--dy-cc-font, sans-serif);
  font-size: 11.5px;
  padding: 6px 10px;
  border-radius: 9px;
  cursor: pointer;
}
.dy-cc-forward-fallback-btn:hover {
  background: rgba(254, 44, 85, 0.36);
  color: #ffffff;
}
.dy-cc-forward-avatar-fallback {
  width: 24px;
  height: 24px;
  border-radius: 50%;
  background: rgba(254, 44, 85, 0.24);
  color: #ff9eb0;
  font-size: 11px;
  font-weight: 600;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}
`;
    (document.head || document.documentElement).appendChild(style);
  }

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

  function isValidAwemeId(val) {
    if (val === null || val === undefined) return false;
    return AWEME_ID_RE.test(String(val).trim());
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
    if (!list) {
      if (lastKnownConvSnapshot && Date.now() - lastKnownConvSnapshot.ts < 8000) {
        return lastKnownConvSnapshot;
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

  function getModalContainer() {
    const m = document.querySelector('[data-e2e="modal-video-container"]');
    if (!m || !m.isConnected) return null;
    const r = m.getBoundingClientRect();
    if (r.width < 120 || r.height < 120) return null;
    return m;
  }

  function isModalOpen() {
    return !!getModalContainer();
  }

  function getModalActiveVideo(modalRoot) {
    const root = modalRoot || getModalContainer();
    if (!root) return null;
    const active = root.querySelector('[data-e2e="feed-active-video"] video');
    if (active && active.isConnected && !active.closest('.__pre_create_player__, .hideXgVideo')) {
      const r = active.getBoundingClientRect();
      if (r.width >= 100 && r.height >= 100) return active;
    }
    const list = root.querySelectorAll('video');
    for (let i = 0; i < list.length; i++) {
      const v = list[i];
      if (!v.isConnected || v.closest('.__pre_create_player__, .hideXgVideo')) continue;
      const r = v.getBoundingClientRect();
      if (r.width >= 100 && r.height >= 100) return v;
    }
    return null;
  }

  function extractAwemeIdFromModal(modalRoot) {
    const root = modalRoot || getModalContainer();
    if (!root) return null;

    const activeSlide = root.querySelector('[data-e2e="feed-active-video"]');
    if (activeSlide) {
      const vid = activeSlide.getAttribute('data-e2e-vid');
      if (isValidAwemeId(vid)) return vid.trim();
      const clsMatch = (activeSlide.className || '').match(/\bvideo_(\d{12,24})\b/);
      if (clsMatch && isValidAwemeId(clsMatch[1])) return clsMatch[1];
      const infoEl = activeSlide.querySelector('[data-e2e="video-info"][data-e2e-aweme-id], [data-aweme-id]');
      if (infoEl) {
        const val = infoEl.getAttribute('data-e2e-aweme-id') || infoEl.getAttribute('data-aweme-id');
        if (isValidAwemeId(val)) return val.trim();
      }
      const clarity = activeSlide.querySelector('[class*="playclarity-setting-unique-"]');
      if (clarity && typeof clarity.className === 'string') {
        const u = clarity.className.match(/playclarity-setting-unique-(\d{12,24})-/);
        if (u && isValidAwemeId(u[1])) return u[1];
      }
    }

    const fromUrl = v2.extractAwemeIdFromUrl ? v2.extractAwemeIdFromUrl(window.location.href) : null;
    if (isValidAwemeId(fromUrl)) return fromUrl;

    const modalVideo = getModalActiveVideo(root);
    if (modalVideo) {
      const viaV2 = v2.extractAwemeId ? v2.extractAwemeId(modalVideo) : null;
      if (isValidAwemeId(viaV2)) return viaV2;
    }

    // Fiber fallback on modal active slide (covers photo albums with hidden video)
    if (activeSlide && typeof API.getReactFiber === 'function') {
      try {
        let f = API.getReactFiber(activeSlide);
        for (let i = 0; i < 20 && f; i++, f = f.return) {
          const p = f.memoizedProps;
          const id = p?.item?.awemeId || p?.slideData?.awemeId || p?.awemeInfo?.awemeId || p?.awemeId;
          if (isValidAwemeId(id)) return String(id).trim();
        }
      } catch (_) {}
    }

    return null;
  }

  function getActivePlaybackContext() {
    const modalRoot = getModalContainer();
    if (modalRoot) {
      const video = getModalActiveVideo(modalRoot);
      const awemeId = extractAwemeIdFromModal(modalRoot);
      return {
        isModal: true,
        modalRoot,
        video,
        awemeId,
        isPhotoAlbum: !video && !!modalRoot.querySelector('.hideXgVideo, [class*="album"], [class*="gallery"], [class*="imageSlider"]'),
      };
    }

    const ctx = v2.getActiveVideoContext ? v2.getActiveVideoContext({ preferModal: false }) : null;
    const video = ctx?.video || null;
    const awemeId = video && v2.extractAwemeId ? v2.extractAwemeId(video) : null;
    return {
      isModal: false,
      modalRoot: null,
      video,
      awemeId: isValidAwemeId(awemeId) ? awemeId : null,
      isPhotoAlbum: false,
    };
  }

  function getTrueVideoDuration(videoEl) {
    if (!videoEl) return 0;
    if (typeof v2.getVideoDuration === 'function') {
      const d = v2.getVideoDuration(videoEl);
      if (Number.isFinite(d) && d > 0) return d;
    }
    if (Number.isFinite(videoEl.duration) && videoEl.duration > 0) {
      return videoEl.duration;
    }
    try {
      const wp = window.player;
      if (wp && Number.isFinite(wp.duration) && wp.duration > 0) {
        if (!wp.video || wp.video === videoEl || wp.media === videoEl) return wp.duration;
      }
    } catch (_) {}
    if (typeof API.getReactFiber === 'function') {
      try {
        const slide = videoEl.closest('[data-e2e="feed-active-video"], [data-e2e="feed-item"]') || videoEl;
        let f = API.getReactFiber(slide);
        for (let step = 0; step < 24 && f; step++, f = f.return) {
          const props = f.memoizedProps;
          const item = props?.item || props?.slideData || props?.awemeInfo;
          const videoDurMs = item?.video?.duration;
          if (Number.isFinite(videoDurMs) && videoDurMs > 0) {
            return videoDurMs / 1000;
          }
          const plainDur = item?.duration;
          if (Number.isFinite(plainDur) && plainDur > 0) {
            return plainDur > 1000 ? plainDur / 1000 : plainDur;
          }
        }
      } catch (_) {}
    }
    return 0;
  }

  function isCommentDrawerOpen(scopeRoot) {
    const root = scopeRoot || document;
    const candidates = root.querySelectorAll('[data-e2e="comment-list"], #merge-all-comment-container, #videoSideCard');
    for (let i = 0; i < candidates.length; i++) {
      const el = candidates[i];
      if (!el.isConnected) continue;
      // When modal is open, ignore the background feed's side card outside modal
      if (scopeRoot && !scopeRoot.contains(el)) continue;
      const r = el.getBoundingClientRect();
      if (r.width > 120 && r.height > 120) {
        try {
          const cs = getComputedStyle(el);
          if (cs.display !== 'none' && cs.visibility !== 'hidden' && parseFloat(cs.opacity) > 0.05) {
            return true;
          }
        } catch (_) {
          return true;
        }
      }
    }
    return false;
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

  function loadWatchedStore() {
    try {
      const raw = localStorage.getItem(WATCHED_STORAGE_KEY);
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

  let watchedStore = loadWatchedStore();

  function saveWatchedStore() {
    pruneMapLru(watchedStore.byAweme, MAX_WATCHED_ENTRIES);
    pruneMapLru(watchedStore.byClient, MAX_WATCHED_ENTRIES);
    try {
      localStorage.setItem(WATCHED_STORAGE_KEY, JSON.stringify(watchedStore));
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
      saveWatchedStore();
      scheduleBadgeSync();
      syncDockAndQueueUi();
    }
    return removed;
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
        activeTrack.marked = false;
        activeTrack.accumulatedSec = 0;
      }
      scheduleBadgeSync();
      syncDockAndQueueUi();
    }
    return removed;
  }

  function clearWatched(opts = {}) {
    if (opts && opts.all === true) {
      const count = Object.keys(watchedStore.byAweme).length + Object.keys(watchedStore.byClient).length;
      watchedStore = createEmptyWatchedStore();
      saveWatchedStore();
      activeTrack.marked = false;
      activeTrack.accumulatedSec = 0;
      scheduleBadgeSync();
      syncDockAndQueueUi();
      return count;
    }
    return clearWatchedForCurrentConv(opts?.convId);
  }

  function getWatchedCount() {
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
    if (badgeSyncTimer) return;
    badgeSyncTimer = setTimeout(() => {
      badgeSyncTimer = 0;
      refreshBadges();
    }, delayMs);
  }

  // Track last clicked IM card so queue & reply & photo-album tracking stay exact
  let lastClickedCard = null; // { clientId, awemeId, convId, msgType, ts }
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
  }

  function ensureImListAttached() {
    const list = getPrimaryListSafe();
    if (list === observedImList) return;

    detachImListObservers();
    if (!list) return;

    observedImList = list;
    imListObserver = new MutationObserver((mutations) => {
      let relevant = false;
      for (let i = 0; i < mutations.length; i++) {
        const m = mutations[i];
        if (m.type === 'attributes') {
          relevant = true;
          break;
        }
        const t = m.target;
        if (t instanceof Element && t.classList.contains('dy-cc-watched-badge')) continue;
        const added = m.addedNodes;
        const removed = m.removedNodes;
        let onlyOurBadge = added.length + removed.length > 0;
        for (let j = 0; j < added.length; j++) {
          const n = added[j];
          if (!(n instanceof Element) || !n.classList.contains('dy-cc-watched-badge')) {
            onlyOurBadge = false;
            break;
          }
        }
        if (onlyOurBadge) {
          for (let j = 0; j < removed.length; j++) {
            const n = removed[j];
            if (!(n instanceof Element) || !n.classList.contains('dy-cc-watched-badge')) {
              onlyOurBadge = false;
              break;
            }
          }
        }
        if (!onlyOurBadge) {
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

    imListScrollHandler = () => scheduleBadgeSync(110);
    list.addEventListener('scroll', imListScrollHandler, { passive: true });

    imListClickHandler = (e) => {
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
        msgType: item.type,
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

    scheduleBadgeSync(40);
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
    lastMediaTime: 0,
    lastWallTs: 0,
    marked: false,
    resolvedAt: 0,
  };

  let autoAdvancedForKey = '';
  let autoNextTimer = 0;
  let autoNextTargetKey = '';
  let isSwitchingQueue = false;

  function resolveMatchedMediaItem(playbackCtx, conv) {
    if (!conv || !conv.mediaChronological.length) return null;

    const awemeId = playbackCtx.awemeId;

    // 1. Exact clientId match from recent click or queue navigation
    if (activeQueueClientId) {
      const byActive = conv.byClientId.get(activeQueueClientId);
      if (byActive) {
        if (!awemeId || !byActive.awemeId || byActive.awemeId === awemeId) {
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
        if (!awemeId || !byClicked.awemeId || byClicked.awemeId === awemeId) {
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
    activeTrack.video = next.video || null;
    activeTrack.key = next.key || '';
    activeTrack.awemeId = next.awemeId || '';
    activeTrack.clientId = next.clientId || '';
    activeTrack.convId = next.convId || '';
    activeTrack.msgType = next.msgType || 0;
    activeTrack.isModal = !!next.isModal;
    activeTrack.trueDuration = next.trueDuration || 0;
    activeTrack.accumulatedSec = 0;
    activeTrack.lastMediaTime = next.video ? (next.video.currentTime || 0) : 0;
    activeTrack.lastWallTs = performance.now();
    activeTrack.marked = !!(next.awemeId || next.clientId) && isWatched(next.awemeId, next.clientId);
    activeTrack.resolvedAt = performance.now();
  }

  function reconcilePlaybackTracking() {
    const ctx = getActivePlaybackContext();
    const conv = getActiveConversationMedia();
    const matched = resolveMatchedMediaItem(ctx, conv);

    if (!matched) {
      if (activeTrack.key) {
        resetActiveTrack({});
      }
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
    reconcilePlaybackTracking();
    syncDockAndQueueUi();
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
      } else if (window.player && Number.isFinite(window.player.duration) && window.player.duration > 0) {
        if (!window.player.video || window.player.video === v) {
          activeTrack.trueDuration = window.player.duration;
        }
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
      const nearEnd = dur >= 1.2 && curTime >= dur - 0.35 && activeTrack.accumulatedSec >= 0.6;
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

  // Photo album (type 77) dwell timer (runs inside 600ms heartbeat when modal is open without playing video)
  function tickPhotoAlbumDwell(dtSec) {
    if (document.hidden) return;
    if (!activeTrack.isModal || activeTrack.marked) return;
    if (activeTrack.msgType !== 77 && activeTrack.video && !activeTrack.video.paused) return;
    if (!activeTrack.awemeId && !activeTrack.clientId) return;

    // For type 77 photo albums (whether silent or with hidden BGM video), count modal dwell time
    if (activeTrack.msgType === 77 || !activeTrack.video) {
      activeTrack.accumulatedSec += dtSec;
      maybeMarkActiveWatched(false);
    }
  }

  // =========================================================
  // Feature 2: Friend Video Queue & Auto-Next
  // =========================================================

  function getQueue() {
    const conv = getActiveConversationMedia();
    const direction = v2.getPref('friendQueueDirection') === 'down' ? 'down' : 'up';
    const items =
      direction === 'up'
        ? conv.mediaChronological.slice().reverse()
        : conv.mediaChronological.slice();

    const playbackCtx = getActivePlaybackContext();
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
    if (v2.isSettingsOpen && v2.isSettingsOpen()) return false;
    if (isForwardPopoverOpen()) return false;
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
      if (autoNextTargetKey !== activeTrack.key) {
        autoNextTargetKey = '';
        return;
      }
      autoNextTargetKey = '';
      if (!canAutoAdvanceInModal()) return;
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
        msgType: item.type,
        ts: Date.now(),
      };
      autoAdvancedForKey = '';

      clickTarget.click();

      // Verify switch; one fallback full mouse sequence if needed
      if (item.awemeId && item.awemeId !== prevAweme) {
        await waitMs(380);
        const afterAweme = getActivePlaybackContext().awemeId;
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
    try {
      const byZone = v2.dock?.getElement?.('top');
      if (byZone && byZone.isConnected) return byZone;
    } catch (_) {}
    const byId = document.getElementById('dy-cc-dock-top');
    if (byId && byId.isConnected) return byId;
    try {
      const btn = document.querySelector('.dy-cc-dock [data-dock-id="chat-quick-forward"]');
      if (btn) {
        const host = btn.closest('.dy-cc-dock');
        if (host && host.isConnected) return host;
      }
      const fallback = v2.dock?.getElement?.();
      if (fallback && fallback.isConnected) return fallback;
    } catch (_) {}
    return null;
  }

  function findQuickForwardDockButton() {
    const topDock = getTopDockElement();
    const inTop = topDock?.querySelector?.('[data-dock-id="chat-quick-forward"]');
    if (inTop && inTop.isConnected) return inTop;
    return document.querySelector('.dy-cc-dock [data-dock-id="chat-quick-forward"]') || null;
  }

  function getForwardDockPlacement() {
    try {
      if (typeof v2.dock?.getPlacement === 'function') {
        const res = v2.dock.getPlacement('chat-quick-forward');
        if (res === 'top' || res === 'bottom') return res;
      }
      const topDock = getTopDockElement();
      if (topDock && topDock.isConnected) {
        const r = topDock.getBoundingClientRect();
        if (r.height > 0) {
          return r.top + r.height * 0.5 >= (window.innerHeight || 720) * 0.5 ? 'bottom' : 'top';
        }
      }
    } catch (_) {}
    return 'top';
  }

  function createSafeIcon(name, size = 12) {
    try {
      if (typeof v2.createIcon === 'function') {
        return v2.createIcon(name, size);
      }
    } catch (_) {}
    const span = document.createElement('span');
    span.textContent = name === 'prev' ? '◀' : name === 'next' ? '▶' : '';
    return span;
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
    prevBtn.title = '上一条好友视频 (Alt+↑)';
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
    nextBtn.title = '下一条好友视频 (Alt+↓)';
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
    queueUi = { bar, navPill, prevBtn, counterBtn, nextBtn, autoBtn, dirBtn };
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

  function scanDouyinPinnedFriends() {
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
      const convId = fiberInfo.convId || `name:${name}`;
      const key = name;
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
    }
    return discoveredDouyinPinned;
  }

  function getMergedFriendsList() {
    scanDouyinPinnedFriends();

    const userPinned = v2.getPinnedFriends ? v2.getPinnedFriends() : [];
    const recent = v2.getRecentFriends ? v2.getRecentFriends() : [];
    const currentConv = API.getCurrentConversationMeta ? API.getCurrentConversationMeta() : null;

    const out = [];
    const byName = new Map();

    const pushFriend = (f, flags) => {
      if (!f || !f.name || GENERIC_NAMES.has(f.name)) return;
      const cleanName = normalizeText(f.name).slice(0, 40);
      if (!cleanName) return;
      const existing = byName.get(cleanName);
      if (existing) {
        if (!existing.avatar && f.avatar) existing.avatar = f.avatar;
        if (existing.convId.startsWith('name:') && f.convId && !f.convId.startsWith('name:')) {
          existing.convId = f.convId;
        }
        if (flags.isUserPinned) existing.isUserPinned = true;
        if (flags.isDouyinPinned) existing.isDouyinPinned = true;
        if (flags.isCurrent) existing.isCurrent = true;
        return;
      }
      const entry = {
        convId: f.convId && f.convId !== 'default' ? f.convId : `name:${cleanName}`,
        name: cleanName,
        avatar: f.avatar || '',
        isUserPinned: !!flags.isUserPinned,
        isDouyinPinned: !!flags.isDouyinPinned,
        isCurrent: !!flags.isCurrent,
      };
      byName.set(cleanName, entry);
      out.push(entry);
    };

    for (let i = 0; i < userPinned.length; i++) pushFriend(userPinned[i], { isUserPinned: true });
    for (let i = 0; i < discoveredDouyinPinned.length; i++) pushFriend(discoveredDouyinPinned[i], { isDouyinPinned: true });
    if (currentConv) pushFriend(currentConv, { isCurrent: true });
    for (let i = 0; i < recent.length; i++) pushFriend(recent[i], {});

    return out;
  }

  function getSingleQuickPinnedFriend() {
    const userPinned = v2.getPinnedFriends ? v2.getPinnedFriends() : [];
    if (userPinned.length === 1) return userPinned[0];
    if (userPinned.length > 1) return null;
    if (discoveredDouyinPinned.length === 1) return discoveredDouyinPinned[0];
    return null;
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
    const dockPlacement = getForwardDockPlacement();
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
      const isDockAnchor = !isComment && !!(resolvedAnchor && resolvedAnchor.closest?.('.dy-cc-dock'));
      const anchorCenterY = anchorRect.top + anchorRect.height * 0.5;
      const inLowerHalf = anchorCenterY >= vh * 0.5;
      // Open downward when triggered from top bar / upper half; flip upward when near viewport bottom
      const preferUp = isDockAnchor ? (inLowerHalf || dockPlacement === 'bottom') : inLowerHalf;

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
    } else if (dockPlacement === 'bottom') {
      openUpward = true;
      left = Math.round(vw - popW - 24);
      top = Math.round(vh - popH - 72);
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
        openNativeShareTrigger(ctx);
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

    const sameAnchor =
      isForwardPopoverOpen() &&
      forwardPopContext &&
      forwardPopContext.anchorEl === anchorEl &&
      forwardPopContext.source === (opts.source || 'video');
    if (sameAnchor) {
      closeForwardPopover();
      return false;
    }

    closeForwardPopover();

    forwardPopContext = {
      source: opts.source || 'video',
      shareEl: opts.shareEl || null,
      anchorEl: anchorEl || findQuickForwardDockButton() || null,
    };

    const pop = document.createElement('div');
    pop.className = 'dy-cc-forward-pop';
    pop.setAttribute('role', 'dialog');
    pop.setAttribute('aria-label', '选择快转好友');
    for (const ev of ['click', 'pointerdown', 'mousedown', 'wheel', 'keydown', 'keyup']) {
      pop.addEventListener(ev, (e) => {
        if (ev === 'keydown' && e.key === 'Escape') {
          e.preventDefault();
          closeForwardPopover();
        }
        e.stopPropagation();
      });
    }

    forwardPopEl = pop;
    renderForwardPopoverContent();
    (document.body || document.documentElement).appendChild(pop);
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
    if (!p || !p.isConnected) return false;
    const r = p.getBoundingClientRect();
    if (r.width <= 120 || r.height <= 120) return false;
    try {
      const cs = getComputedStyle(p);
      return cs.display !== 'none' && cs.visibility !== 'hidden' && parseFloat(cs.opacity) > 0.05;
    } catch (_) {
      return true;
    }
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

  function findVisibleSharePopover() {
    const pops = document.querySelectorAll('[data-inuser]');
    for (let i = pops.length - 1; i >= 0; i--) {
      const p = pops[i];
      if (isCompanionPopover(p)) continue;
      if (isVisiblePopoverElement(p)) return p;
    }

    // Safe fallback if Douyin renders a comment share popover via Semi without [data-inuser]
    const fallbacks = document.querySelectorAll('.semi-popover-content, .semi-modal-content, [role="dialog"]');
    for (let i = fallbacks.length - 1; i >= 0; i--) {
      const p = fallbacks[i];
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
    if (ctx && ctx.source === 'comment' && ctx.shareEl && ctx.shareEl.isConnected) {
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

  async function waitForSharePopover(triggerEl, isComment, timeoutMs = 2500) {
    const start = performance.now();
    let clickedFallback = false;

    while (performance.now() - start < timeoutMs) {
      const pop = findVisibleSharePopover();
      if (pop) return pop;

      // If hover alone didn't open the video share popover after 950ms, try click fallback once
      if (!isComment && !clickedFallback && triggerEl && triggerEl.isConnected && performance.now() - start >= 950) {
        clickedFallback = true;
        dispatchHoverOpen(triggerEl);
        triggerEl.click();
      }
      await waitMs(80);
    }
    return findVisibleSharePopover();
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
      const triggerEl = openNativeShareTrigger(opts);
      if (!triggerEl) {
        v2.showHudToast('未找到当前页面的分享按钮', { tone: 'warn', duration: 2400 });
        return false;
      }

      const popover = await waitForSharePopover(triggerEl, isComment, 2500);
      if (!popover) {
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

      // SAFETY: Click ONLY when uniquely matched to exact target friend name!
      if (matches.length === 1 && matches[0].sendBtn && matches[0].sendBtn.isConnected) {
        matches[0].sendBtn.click();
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

      // Ambiguous or not found -> keep native popover open (with search pre-filled) so user clicks manually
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
  let observedCommentList = null;
  let commentListObserver = null;
  let commentScrollHost = null;
  let lastCommentSweepTs = 0;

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

  function hasAlignedReplyInBar(bar, shareRect) {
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
            if (rr.width > 0 && rr.height > 0 && shareRect.bottom > rr.top + 1 && shareRect.top < rr.bottom - 1) {
              return true;
            }
          }
        }
      }
      cur = walker.nextNode();
    }
    return false;
  }

  function findCommentActionBarForShareLeaf(node, listRoot, shareRect) {
    let cur = node.parentElement;
    for (let d = 1; d <= 4 && cur && cur !== listRoot && cur !== document.body; d++, cur = cur.parentElement) {
      if (cur.matches('[data-e2e="comment-item"]')) break;
      const br = cur.getBoundingClientRect();
      if (br.width <= 0 || br.height <= 0 || br.height > 72) continue;
      const barText = normalizeText(cur.textContent);
      if (!barText.includes('回复')) continue;
      if (!cur.querySelector('svg')) continue;
      if (hasAlignedReplyInBar(cur, shareRect)) {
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
            const bar = findCommentActionBarForShareLeaf(node, listRoot, nr);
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

  function injectCommentForwardChips(listRoot) {
    if (!v2.getPref('quickForwardEnabled')) {
      removeAllCommentForwardChips();
      return;
    }
    const root = listRoot || observedCommentList;
    if (!root || !root.isConnected) return;
    const r = root.getBoundingClientRect();
    if (r.width <= 120 || r.height <= 120) return;

    lastCommentSweepTs = performance.now();
    const shareBtns = findAllCommentNativeShareBtns(root);
    for (let i = 0; i < shareBtns.length; i++) {
      const shareBtn = shareBtns[i];
      const parent = shareBtn.parentElement;
      if (!parent) continue;

      const next = shareBtn.nextElementSibling;
      const existingChip =
        (next && next.classList.contains('dy-cc-comment-forward-btn') ? next : null) ||
        parent.querySelector(':scope > .dy-cc-comment-forward-btn');
      if (existingChip) {
        if (existingChip.__dyShareEl === shareBtn) continue;
        existingChip.remove();
      }

      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = 'dy-cc-comment-forward-btn';
      chip.textContent = '快转';
      chip.title = '选择好友快速转发这条评论';
      chip.__dyShareEl = shareBtn;
      chip.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        openForwardPopover(chip, { source: 'comment', shareEl: shareBtn });
      });

      parent.insertBefore(chip, shareBtn.nextSibling);
    }
  }

  function scheduleCommentChipScan() {
    if (commentScanTimer) return;
    commentScanTimer = setTimeout(() => {
      commentScanTimer = 0;
      injectCommentForwardChips();
    }, 120);
  }

  function onCommentListScroll() {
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
    observedCommentList = null;
  }

  function ensureCommentListObserver() {
    if (!v2.getPref('quickForwardEnabled')) {
      detachCommentObserver();
      removeAllCommentForwardChips();
      return;
    }

    const modalRoot = getModalContainer();
    const lists = (modalRoot || document).querySelectorAll('[data-e2e="comment-list"]');
    const vw = window.innerWidth || 1280;
    const vh = window.innerHeight || 800;
    let visibleList = null;
    let fallbackList = null;
    for (let i = 0; i < lists.length; i++) {
      const el = lists[i];
      if (!el.isConnected) continue;
      const r = el.getBoundingClientRect();
      if (r.width <= 120 || r.height <= 120) continue;
      try {
        const cs = getComputedStyle(el);
        if (cs.display === 'none' || cs.visibility === 'hidden') continue;
      } catch (_) {}
      if (!fallbackList) fallbackList = el;
      if (r.bottom > 0 && r.top < vh && r.right > 0 && r.left < vw) {
        visibleList = el;
        break;
      }
    }
    visibleList = visibleList || fallbackList;

    if (visibleList === observedCommentList) {
      if (visibleList) {
        const nextHost = findScrollableCommentContainer(visibleList);
        if (nextHost && nextHost !== commentScrollHost) {
          if (commentScrollHost) {
            commentScrollHost.removeEventListener('scroll', onCommentListScroll, true);
          }
          commentScrollHost = nextHost;
          commentScrollHost.addEventListener('scroll', onCommentListScroll, { passive: true, capture: true });
        }
        if (performance.now() - lastCommentSweepTs >= 1500) {
          scheduleCommentChipScan();
        }
      }
      return;
    }
    detachCommentObserver();
    if (!visibleList) return;

    observedCommentList = visibleList;
    commentScrollHost = findScrollableCommentContainer(visibleList);
    if (commentScrollHost) {
      commentScrollHost.addEventListener('scroll', onCommentListScroll, { passive: true, capture: true });
    }
    commentListObserver = new MutationObserver((mutations) => {
      let relevant = false;
      for (let i = 0; i < mutations.length; i++) {
        const added = mutations[i].addedNodes;
        const removed = mutations[i].removedNodes;
        let onlyOurChip = added.length + removed.length > 0;
        for (let j = 0; j < added.length; j++) {
          const n = added[j];
          if (!(n instanceof Element) || !n.classList.contains('dy-cc-comment-forward-btn')) {
            onlyOurChip = false;
            break;
          }
        }
        if (onlyOurChip) {
          for (let j = 0; j < removed.length; j++) {
            const n = removed[j];
            if (!(n instanceof Element) || !n.classList.contains('dy-cc-comment-forward-btn')) {
              onlyOurChip = false;
              break;
            }
          }
        }
        if (!onlyOurChip) {
          relevant = true;
          break;
        }
      }
      if (relevant) scheduleCommentChipScan();
    });
    commentListObserver.observe(visibleList, { childList: true, subtree: true });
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
      title: '在悬浮窗引用回复当前好友视频 (Alt+R)',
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
      title: '快转当前视频给置顶/常聊好友 (Alt+F)',
      order: 30,
      group: 'chat-actions',
      zone: 'top',
      hidden: true,
      onClick: (e) => {
        const single = getSingleQuickPinnedFriend();
        if (single) {
          forwardToFriend(single, { source: 'video' });
        } else {
          openForwardPopover(e?.currentTarget || null, { source: 'video' });
        }
      },
    });

    // Right-click on the quick-forward top-bar button always opens the friend picker
    ensureForwardContextMenuBound();
  }

  function syncDockAndQueueUi() {
    ensureForwardContextMenuBound();
    const q = getQueue();
    const playbackCtx = getActivePlaybackContext();
    const hasVideoOrModal = !!(playbackCtx.video || playbackCtx.isModal);

    // 1. Feature 2 Queue Slot (Top Bar, zone: 'top')
    const showQueue =
      !!v2.getPref('friendQueueEnabled') &&
      q.total > 0 &&
      (playbackCtx.isModal || q.currentIndex >= 0);

    if (showQueue) {
      const ui = ensureQueueBarUi();
      const posText = q.currentIndex >= 0 ? `${q.currentIndex + 1}/${q.total}` : `—/${q.total}`;
      const unreadPart = q.unwatchedCount > 0 ? ` · 未看 ${q.unwatchedCount}` : ' · 已看完';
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
    const singlePinned = !forwardHidden ? getSingleQuickPinnedFriend() : null;
    const forwardLabel = singlePinned ? `快转给 ${truncateText(singlePinned.name, 6)}` : '快转';
    const forwardTitle = singlePinned
      ? `左键快转给 ${singlePinned.name} · 右键或 Alt+F 选择其他好友`
      : '快转当前视频给置顶/常聊好友 (Alt+F)';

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

  function onGlobalKeyDown(e) {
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

    const key = e.key;
    if (key === 'ArrowUp' || key === 'ArrowDown') {
      if (!v2.getPref('friendQueueEnabled')) return;
      const q = getQueue();
      if (!q.total || (!q.isModal && q.currentIndex < 0)) return;
      e.preventDefault();
      e.stopPropagation();
      if (key === 'ArrowUp') playPrev();
      else playNext();
      return;
    }

    if (key === 'r' || key === 'R') {
      if (!v2.getPref('quickReplyCurrent')) return;
      e.preventDefault();
      e.stopPropagation();
      replyCurrent();
      return;
    }

    if (key === 'f' || key === 'F') {
      if (!v2.getPref('quickForwardEnabled')) return;
      const ctx = getActivePlaybackContext();
      if (!ctx.video && !ctx.isModal) return;
      e.preventDefault();
      e.stopPropagation();
      openForwardPopover(null, { source: 'video' });
    }
  }

  function onGlobalPointerDown(e) {
    const target = e.target;
    if (target instanceof Element && target.closest('[class*="progress"], .xgplayer-progress, .douyin-player-progress')) {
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

  let heartbeatTimer = 0;
  let lastHeartbeatTs = performance.now();
  let lastPinnedScanTs = 0;
  let lastSeenAwemeId = '';
  let lastSeenConvId = '';
  let lastSeenModalOpen = false;

  function heartbeatTick() {
    const now = performance.now();
    const dtSec = Math.max(0, Math.min(1.5, (now - lastHeartbeatTs) / 1000));
    lastHeartbeatTs = now;

    if (document.hidden) return;

    ensureImListAttached();
    ensureCommentListObserver();

    if (now - lastPinnedScanTs > 3000 && document.querySelector('[data-e2e="conversation-item"]')) {
      lastPinnedScanTs = now;
      scanDouyinPinnedFriends();
    }

    const ctx = getActivePlaybackContext();
    const conv = getActiveConversationMedia();

    if (ctx.awemeId !== lastSeenAwemeId || conv.convId !== lastSeenConvId || ctx.isModal !== lastSeenModalOpen) {
      if (isForwardPopoverOpen() && ctx.awemeId !== lastSeenAwemeId) {
        closeForwardPopover();
      }
      lastSeenAwemeId = ctx.awemeId || '';
      lastSeenConvId = conv.convId || '';
      lastSeenModalOpen = ctx.isModal;
      scheduleBadgeSync(60);
    }

    reconcilePlaybackTracking();
    tickPhotoAlbumDwell(dtSec);
    syncDockAndQueueUi();
  }

  function init() {
    injectSupplementaryStyles();
    registerDockControls();

    document.addEventListener('play', onDocumentMediaPlay, true);
    document.addEventListener('timeupdate', onDocumentMediaTimeUpdate, true);
    document.addEventListener('ended', onDocumentMediaEnded, true);
    window.addEventListener('keydown', onGlobalKeyDown, true);
    document.addEventListener('pointerdown', onGlobalPointerDown, true);

    window.addEventListener('storage', (e) => {
      if (e.key === WATCHED_STORAGE_KEY) {
        watchedStore = loadWatchedStore();
        scheduleBadgeSync(40);
        syncDockAndQueueUi();
      }
    });

    v2.onPrefChange((_prefs, changedKeys) => {
      if (changedKeys.includes('watchedBadge')) {
        refreshBadges();
      }
      if (
        changedKeys.includes('friendQueueEnabled') ||
        changedKeys.includes('friendQueueAutoNext') ||
        changedKeys.includes('friendQueueDirection') ||
        changedKeys.includes('quickReplyCurrent') ||
        changedKeys.includes('quickForwardEnabled') ||
        changedKeys.includes('pinnedFriends') ||
        changedKeys.includes('showTopBar') ||
        changedKeys.includes('dockPosition')
      ) {
        if (!v2.getPref('friendQueueAutoNext') || !v2.getPref('friendQueueEnabled')) {
          cancelPendingAutoNext();
        }
        if (!v2.getPref('quickForwardEnabled')) {
          closeForwardPopover();
          removeAllCommentForwardChips();
          detachCommentObserver();
        } else {
          ensureCommentListObserver();
        }
        if (isForwardPopoverOpen()) {
          if (changedKeys.includes('showTopBar') || changedKeys.includes('dockPosition')) {
            closeForwardPopover();
          } else {
            renderForwardPopoverContent();
          }
        }
        syncDockAndQueueUi();
      }
    });

    v2.onRecentFriendsChange(() => {
      if (isForwardPopoverOpen()) {
        renderForwardPopoverContent();
      }
      syncDockAndQueueUi();
    });

    ensureImListAttached();
    ensureCommentListObserver();
    scanDouyinPinnedFriends();
    reconcilePlaybackTracking();
    syncDockAndQueueUi();

    heartbeatTimer = setInterval(heartbeatTick, 600);
  }

  // =========================================================
  // Exported APIs (v2.watched & v2.chatVideo)
  // =========================================================

  const watchedApi = {
    STORAGE_KEY: WATCHED_STORAGE_KEY,
    MAX_ENTRIES: MAX_WATCHED_ENTRIES,
    isWatched,
    markWatched,
    unmarkWatched,
    toggleWatched,
    clearWatched,
    clearCurrentConv: clearWatchedForCurrentConv,
    clearWatchedForCurrentConv,
    getCount: getWatchedCount,
    getStoreSnapshot: () => ({
      byAweme: { ...watchedStore.byAweme },
      byClient: { ...watchedStore.byClient },
    }),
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
