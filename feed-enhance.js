(() => {
  'use strict';

  const API = (window.__DY_IM_ANCHOR_V1__ = window.__DY_IM_ANCHOR_V1__ || {});
  const v2 = API.v2 || window.__DY_CHAT_COMPANION_V2__;
  if (!v2 || v2.feedEnhance) return;

  // =========================================================
  // Constants & State
  // =========================================================

  const AD_LEAF_TEXT_RE = /^(广告|赞助|购物|小黄车)$/;

  const SKIP_SETTLE_DELAY_MS = 180;
  const SKIP_SAME_SLIDE_COOLDOWN_MS = 1800;
  const SAME_SLIDE_STUCK_WINDOW_MS = 4000;
  const CIRCUIT_WINDOW_MS = 6000;
  const CIRCUIT_MAX_SKIPS = 5;
  const CIRCUIT_PAUSE_MS = 10000;
  const AUTO_NEXT_GLOBAL_COOLDOWN_MS = 1400;
  const AUTO_NEXT_SLIDE_COOLDOWN_MS = 10000;
  const ACTIVE_TYPING_WINDOW_MS = 3500;
  const OVERLAY_HOVER_SELECTOR =
    '[data-inuser], xg-controls, .douyin-player-controls-inner, [data-e2e="video-player-share"], [data-e2e="im-dialog"]';

  // Stable fallback key for slides lacking awemeId / liveKey / fiber index
  const fallbackSlideKeys = new WeakMap();
  let anonSlideSeq = 0;

  // Feature 6 state
  const skipStats = { total: 0, live: 0, ad: 0, shop: 0 };
  let recentSkipTimestamps = [];
  let consecutiveSkips = 0;
  let circuitBreakerUntil = 0;
  let circuitResumeTimer = 0;
  let lastSkippedSlideKey = '';
  let lastSkippedAt = 0;
  let sameSlideSkipCount = 0;
  const recentSkippedKeys = [];
  let lastNormalSlideKey = '';
  let lastNormalSlideSince = 0;
  let lastObservedSlideList = null;
  let lastObservedSlideIndex = -1;
  let undoGraceUntil = 0;
  let pendingUndoRecordSlide = false;
  const suppressedSlideKeys = new Map(); // slideKey -> expiresAt

  // Feature 7 state
  let currentTrackedKey = '';
  let currentTrackedVideo = null;
  let trackedTrueDuration = 0;
  let trackedMaxTime = 0;
  let trackedLastTime = 0;
  let lastSeekingAt = 0;
  let lastUserScrubAt = 0;
  let lastTypingActivityAt = 0;
  let lastMaxSecEvalAt = 0;
  let lastAutoNextGlobalAt = 0;
  let maxSecTriggeredKey = '';
  const advancedSlideTimes = new Map(); // slideKey -> timestamp
  const stayOnLongSlideKeys = new Set(); // slideKey user chose "留下来看"

  // Shared UI / dynamic subscription state
  let isHoveringOverlay = false;
  let lastHoveredOverlayEl = null;
  let inspectTimer = 0;
  let dockPillsRegistered = false;
  let autoNextListenersAttached = false;
  let autoNextMediaUnsubs = [];
  let skipNavListenersAttached = false;
  let typingTrackAttached = false;
  let busDomMutUnsub = null;
  const lastDockPillState = {
    hidden: null,
    autoNext: null,
    skipLive: null,
    skipAds: null,
  };

  // =========================================================
  // Shared v2 Helpers & Slide Discovery
  // =========================================================

  function getPrefsFast() {
    return typeof v2.getPrefsReadonly === 'function' ? v2.getPrefsReadonly() : v2.getPrefs();
  }

  function isImModalOpen() {
    return !!v2.getModalRoot();
  }

  function isActivelyTyping() {
    const now = Date.now();
    const sharedTs =
      typeof v2.getLastTypingActivityTs === 'function' ? Number(v2.getLastTypingActivityTs()) || 0 : 0;
    if (sharedTs > 0 && now - sharedTs < ACTIVE_TYPING_WINDOW_MS) return true;
    if (!v2.isTypingElement()) return false;
    return now - lastTypingActivityAt < ACTIVE_TYPING_WINDOW_MS;
  }

  function getStableFallbackKey(node) {
    if (!node) return '';
    let key = fallbackSlideKeys.get(node);
    if (!key) {
      key = `el:${++anonSlideSeq}`;
      fallbackSlideKeys.set(node, key);
    }
    return key;
  }

  function getMainSlideList(snap = null) {
    if (snap) {
      return snap.isModal ? null : (snap.slideList || null);
    }
    if (v2.bus?.getSnapshot) {
      const s = v2.bus.getSnapshot({ maxAgeMs: 120 });
      return s.isModal ? null : (s.slideList || null);
    }
    if (isImModalOpen()) return null;
    const candidates = document.querySelectorAll(
      '[data-e2e="slideList"][data-active="true"], #slidelist.recommend-slidelist, [data-e2e="slideList"]'
    );
    for (let i = 0; i < candidates.length; i++) {
      const el = candidates[i];
      if (v2.isInsideModal(el)) continue;
      if (v2.isElementVisible(el, 120)) return el;
    }
    return null;
  }

  function extractFiberSlideMeta(el) {
    let f = v2.getReactFiber(el);
    let activeIndex = null;
    let currentIndex = null;
    let slideData = null;

    for (let step = 0; step < 12 && f; step++, f = f.return) {
      const p = f.memoizedProps;
      if (!p || typeof p !== 'object') continue;
      if (activeIndex === null && typeof p.activeIndex === 'number') {
        activeIndex = p.activeIndex;
      }
      if (currentIndex === null && typeof p.currentIndex === 'number') {
        currentIndex = p.currentIndex;
      }
      if (!slideData) {
        const cand = p.slideData || p.item || p.awemeInfo || p.awemeDetail || p.data;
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
          slideData = cand;
        }
      }
      if (activeIndex !== null && currentIndex !== null && slideData) break;
    }
    return { activeIndex, currentIndex, slideData };
  }

  function extractAwemeIdFromSlide(slideEl, slideData, videoEl) {
    const fromScope = v2.extractAwemeIdFromScope(slideEl, { slideData });
    if (v2.isValidAwemeId(fromScope)) return fromScope;
    if (videoEl) {
      const viaV2 = v2.extractAwemeId(videoEl);
      if (v2.isValidAwemeId(viaV2)) return viaV2;
    }
    return null;
  }

  function extractLiveRoomKey(slideEl, slideData) {
    const cell = slideData?.cellRoom || slideData?.cell_room;
    if (cell && typeof cell === 'object') {
      const rid = cell.roomId || cell.room_id || cell.id || cell.idStr;
      if (rid) return `live:${rid}`;
      if (typeof cell.rawdata === 'string' && cell.rawdata.length > 0) {
        const m = cell.rawdata.match(/"id(?:_str)?"\s*:\s*"?(\d{8,24})"?/);
        if (m) return `live:${m[1]}`;
        return `live:raw:${cell.rawdata.slice(0, 48)}`;
      }
    }
    const anchor = slideEl?.querySelector('a[href*="live.douyin.com/"]');
    if (anchor && anchor.href) return `live:${anchor.href}`;
    const nick = slideEl?.querySelector('[data-e2e="feed-live"] [data-e2e="feed-video-nickname"], [data-e2e="feed-live"] a');
    const txt = nick?.textContent?.trim();
    if (txt) return `live:nick:${txt.slice(0, 32)}`;
    return '';
  }

  function findActiveSlideVideo(slideEl) {
    if (!slideEl || !slideEl.isConnected) return null;
    const priority = slideEl.querySelectorAll('[data-e2e="feed-active-video"] video, video');
    for (let i = 0; i < priority.length; i++) {
      const v = priority[i];
      if (!v.isConnected) continue;
      if (v.closest('.__pre_create_player__, .LivePlayer_PreCreatePlayer, .hideXgVideo')) continue;
      const r = v.getBoundingClientRect();
      if (r.width >= 100 && r.height >= 100) return v;
    }
    return null;
  }

  function getActiveFeedSlide(snap = null) {
    const slideList = getMainSlideList(snap);
    if (!slideList) return null;

    const items = slideList.querySelectorAll('[data-e2e="feed-item"]');
    const vh = window.innerHeight || 720;
    let best = null;
    let bestScore = -Infinity;

    for (let i = 0; i < items.length; i++) {
      const slideEl = items[i];
      if (!slideEl.isConnected || v2.isInsideModal(slideEl)) continue;
      const r = slideEl.getBoundingClientRect();
      if (r.height < 120 || r.bottom <= 60 || r.top >= vh - 60) continue;

      const meta = extractFiberSlideMeta(slideEl);
      let score = 0;

      if (meta.activeIndex !== null && meta.currentIndex !== null && meta.currentIndex === meta.activeIndex) {
        score += 1000;
      }
      if (slideEl.querySelector('[data-e2e="feed-active-video"]')) {
        score += 400;
      }
      if (slideEl.querySelector('[data-e2e="feed-live"], .LivePlayer_Preview')) {
        score += 350;
      }
      // Closer to top (~56px header height) wins ties
      score -= Math.abs(r.top - 56) * 0.5;

      if (score > bestScore) {
        bestScore = score;
        best = { slideEl, meta, rect: r };
      }
    }

    if (!best) return null;

    // If slideData wasn't on feed-item fiber, also check active child fiber
    let { activeIndex, currentIndex, slideData } = best.meta;
    if (!slideData) {
      const inner = best.slideEl.querySelector('[data-e2e="feed-active-video"], [data-e2e="feed-live"]');
      if (inner) {
        const innerMeta = extractFiberSlideMeta(inner);
        slideData = innerMeta.slideData || slideData;
        if (activeIndex === null) activeIndex = innerMeta.activeIndex;
        if (currentIndex === null) currentIndex = innerMeta.currentIndex;
      }
      if (!slideData) {
        slideData = v2.findFiberItem(inner || best.slideEl, { steps: 16 });
      }
    }

    const videoEl = findActiveSlideVideo(best.slideEl);
    const awemeId = extractAwemeIdFromSlide(best.slideEl, slideData, videoEl);
    const liveKey = extractLiveRoomKey(best.slideEl, slideData);
    const slideKey =
      awemeId ||
      liveKey ||
      (currentIndex !== null ? `idx:${currentIndex}` : '') ||
      (activeIndex !== null ? `act:${activeIndex}` : '') ||
      getStableFallbackKey(videoEl || best.slideEl);

    return {
      slideList,
      slideEl: best.slideEl,
      slideData,
      activeIndex,
      currentIndex,
      videoEl,
      awemeId,
      slideKey,
    };
  }

  function hasNonEmptyValue(val) {
    if (!val) return false;
    if (typeof val === 'string') {
      const t = val.trim();
      return t.length > 0 && t !== '{}' && t !== '[]' && t !== 'null' && t !== 'undefined';
    }
    if (typeof val === 'object') {
      if (Array.isArray(val)) return val.length > 0;
      const keys = Object.keys(val);
      if (keys.length === 0) return false;
      if (val.isAd === false || val.is_ad === false || val.isAds === false) {
        return Boolean(val.adId || val.ad_id || val.creativeId || val.creative_id || val.logExtra || val.log_extra);
      }
      return keys.some((k) => {
        const v = val[k];
        return v !== null && v !== undefined && v !== false && v !== '' && v !== 0;
      });
    }
    return Boolean(val);
  }

  // =========================================================
  // Slide Navigation (Fiber playNextFunc / playPrevFunc -> Keyboard -> Switch)
  // =========================================================

  function findSlideNavFunc(slideInfo, propName) {
    const startNodes = [
      slideInfo?.slideEl?.querySelector('[data-e2e="feed-active-video"]'),
      slideInfo?.slideEl?.querySelector('[data-e2e="feed-live"]'),
      slideInfo?.videoEl,
      slideInfo?.slideEl,
      slideInfo?.slideList,
    ].filter(Boolean);

    for (let s = 0; s < startNodes.length; s++) {
      let f = v2.getReactFiber(startNodes[s]);
      for (let step = 0; step < 28 && f; step++, f = f.return) {
        const p = f.memoizedProps;
        if (p && typeof p[propName] === 'function') {
          return p[propName];
        }
        const st = f.stateNode;
        if (st && typeof st[propName] === 'function') {
          return st[propName].bind(st);
        }
      }
    }
    return null;
  }

  function dispatchSlideKey(direction) {
    if (isImModalOpen() || v2.isSettingsOpen() || v2.isTypingElement()) return false;
    // Blur companion button focus so Douyin's document key listener receives Arrow keys cleanly
    const activeEl = document.activeElement;
    if (activeEl && activeEl !== document.body && v2.isInsideCompanionUi(activeEl)) {
      try {
        activeEl.blur();
      } catch (_) {}
    }

    const isNext = direction === 'next';
    const key = isNext ? 'ArrowDown' : 'ArrowUp';
    const keyCode = isNext ? 40 : 38;
    const init = {
      key,
      code: key,
      keyCode,
      which: keyCode,
      bubbles: true,
      cancelable: true,
    };
    try {
      const target = document.body || document.documentElement;
      target.dispatchEvent(new KeyboardEvent('keydown', init));
      target.dispatchEvent(new KeyboardEvent('keyup', init));
      return true;
    } catch (_) {
      return false;
    }
  }

  function advanceMainFeed(direction = 'next', slideInfo = null) {
    if (isImModalOpen()) return { ok: false, method: 'blocked_modal' };
    const info = slideInfo || getActiveFeedSlide();
    const propName = direction === 'prev' ? 'playPrevFunc' : 'playNextFunc';

    // 1. Primary: React fiber playNextFunc / playPrevFunc
    const fn = findSlideNavFunc(info, propName);
    if (fn) {
      try {
        fn();
        return { ok: true, method: 'fiber' };
      } catch (_) {}
    }

    // 2. Reliable fallback: ArrowDown / ArrowUp KeyboardEvent
    if (dispatchSlideKey(direction)) {
      return { ok: true, method: 'keyboard' };
    }

    // 3. Tertiary: native playswitch button outside modal
    const sel = direction === 'prev' ? '.xgplayer-playswitch-prev' : '.xgplayer-playswitch-next';
    const btns = document.querySelectorAll(sel);
    for (let i = 0; i < btns.length; i++) {
      if (!v2.isInsideModal(btns[i]) && v2.isElementVisible(btns[i], 8)) {
        btns[i].click();
        return { ok: true, method: 'switch_button' };
      }
    }

    return { ok: false, method: 'none' };
  }

  // =========================================================
  // Feature 6: Live & Ad Detection + Anti-Loop Circuit Breaker
  // =========================================================

  function detectLiveSlide(slideInfo) {
    if (!slideInfo || !slideInfo.slideEl) return { isLive: false, reason: '' };
    const d = slideInfo.slideData;

    // 1. React fiber check (NEVER rely on video.duration === Infinity!)
    if (d && typeof d === 'object') {
      const awemeType = Number(d.awemeType ?? d.aweme_type);
      if (awemeType === 101) {
        return { isLive: true, reason: 'fiber:awemeType=101' };
      }
      if (hasNonEmptyValue(d.cellRoom) || hasNonEmptyValue(d.cell_room)) {
        return { isLive: true, reason: 'fiber:cellRoom' };
      }
    }

    // 2. DOM check: [data-e2e="feed-live"] / .LivePlayer_Preview lacking [data-e2e="feed-active-video"]
    const hasActiveVideo = !!slideInfo.slideEl.querySelector('[data-e2e="feed-active-video"]');
    if (!hasActiveVideo) {
      const liveNode = slideInfo.slideEl.querySelector(
        '[data-e2e="feed-live"], .LivePlayer_Preview, [class*="LivePlayer_Preview"]'
      );
      if (liveNode && v2.isElementVisible(liveNode, 60)) {
        return { isLive: true, reason: 'dom:feed-live' };
      }
    }

    return { isLive: false, reason: '' };
  }

  function detectAdSlide(slideInfo) {
    if (!slideInfo || !slideInfo.slideEl) return { isAd: false, kind: '', reason: '' };
    const d = slideInfo.slideData;

    // 1. React fiber check (never false-match normal anchorInfo.type === 11 movie tags!)
    if (d && typeof d === 'object') {
      if (d.isAds === true || d.is_ads === true) {
        return { isAd: true, kind: 'ad', reason: 'fiber:isAds' };
      }
      if (hasNonEmptyValue(d.rawAdData) || hasNonEmptyValue(d.raw_ad_data)) {
        return { isAd: true, kind: 'ad', reason: 'fiber:rawAdData' };
      }
      if (
        hasNonEmptyValue(d.packAdDate) ||
        hasNonEmptyValue(d.pack_ad_date) ||
        hasNonEmptyValue(d.packAdData) ||
        hasNonEmptyValue(d.pack_ad_data)
      ) {
        return { isAd: true, kind: 'ad', reason: 'fiber:packAdDate' };
      }
      if (hasNonEmptyValue(d.adInfo) || hasNonEmptyValue(d.ad_info)) {
        return { isAd: true, kind: 'ad', reason: 'fiber:adInfo' };
      }
      const anchor = d.anchorInfo || d.anchor_info;
      if (anchor && typeof anchor === 'object') {
        const anchorType = Number(anchor.type);
        if (anchorType !== 11 && (anchorType === 3 || hasNonEmptyValue(anchor.product))) {
          return { isAd: true, kind: 'shop', reason: 'fiber:anchorProduct' };
        }
      }
    }

    // 2. Explicit leaf DOM badges near [data-e2e="video-info"]
    // Strictly skip video descriptions, author nicknames, comments, and companion UI.
    const videoInfo = slideInfo.slideEl.querySelector('[data-e2e="video-info"]');
    const searchRoot = videoInfo ? videoInfo.parentElement || videoInfo : slideInfo.slideEl;

    const explicitAdTag = searchRoot.querySelector('[data-e2e="video-ad-tag"], [data-e2e="ad-tag"]');
    if (explicitAdTag && v2.isElementVisible(explicitAdTag, 4)) {
      return { isAd: true, kind: 'ad', reason: 'dom:ad-tag' };
    }

    if (videoInfo) {
      const scanScope = videoInfo.parentElement && slideInfo.slideEl.contains(videoInfo.parentElement)
        ? videoInfo.parentElement
        : videoInfo;
      const nodes = scanScope.querySelectorAll('span, div, p, a, button');
      const limit = Math.min(nodes.length, 140);
      for (let i = 0; i < limit; i++) {
        const el = nodes[i];
        if (el.childElementCount > 0) continue;
        if (
          el.closest(
            '[data-e2e="video-desc"], [data-e2e="feed-video-nickname"], #videoSideCard, [data-e2e="comment-list"], .dy-cc-dock'
          )
        ) {
          continue;
        }
        const txt = (el.textContent || '').trim();
        if (!txt || txt.length > 6 || !AD_LEAF_TEXT_RE.test(txt)) continue;
        const r = el.getBoundingClientRect();
        if (r.width < 12 || r.height < 10 || r.height > 44) continue;
        const kind = txt === '购物' || txt === '小黄车' ? 'shop' : 'ad';
        return { isAd: true, kind, reason: `dom:badge:${txt}` };
      }
    }

    return { isAd: false, kind: '', reason: '' };
  }

  function pruneSuppressedKeys(now = Date.now()) {
    for (const [k, exp] of suppressedSlideKeys) {
      if (exp <= now) suppressedSlideKeys.delete(k);
    }
  }

  function isSlideSuppressed(slideKey) {
    if (!slideKey) return false;
    const now = Date.now();
    if (now < undoGraceUntil) return true;
    const exp = suppressedSlideKeys.get(slideKey);
    if (!exp) return false;
    if (exp <= now) {
      suppressedSlideKeys.delete(slideKey);
      return false;
    }
    return true;
  }

  function suppressSlideKey(slideKey, ttlMs = 300000) {
    if (!slideKey) return;
    suppressedSlideKeys.set(slideKey, Date.now() + ttlMs);
    if (suppressedSlideKeys.size > 120) {
      const oldest = suppressedSlideKeys.keys().next().value;
      if (oldest) suppressedSlideKeys.delete(oldest);
    }
  }

  function undoLastSkip() {
    if (lastSkippedSlideKey) {
      suppressSlideKey(lastSkippedSlideKey);
    }
    undoGraceUntil = Date.now() + 1800;
    pendingUndoRecordSlide = true;
    consecutiveSkips = 0;
    const res = advanceMainFeed('prev');
    if (res.ok) {
      v2.showCornerHud('已撤回，回到上一条', 1500);
      // Record whichever slide we land on so it won't immediately re-skip even if key changed
      setTimeout(() => {
        if (!pendingUndoRecordSlide) return;
        pendingUndoRecordSlide = false;
        const landed = getActiveFeedSlide();
        if (landed?.slideKey) suppressSlideKey(landed.slideKey);
      }, 360);
    }
    return res;
  }

  function triggerCircuitBreaker() {
    circuitBreakerUntil = Date.now() + CIRCUIT_PAUSE_MS;
    recentSkipTimestamps = [];
    consecutiveSkips = 0;
    clearTimeout(circuitResumeTimer);
    circuitResumeTimer = setTimeout(() => {
      circuitBreakerUntil = 0;
      scheduleInspect(200);
    }, CIRCUIT_PAUSE_MS + 100);

    v2.showHudToast('连续跳过过多，已暂停自动跳过 10 秒', {
      id: 'dy-cc-skip-breaker',
      tone: 'warn',
      duration: 4500,
      subtext: '防止直播密集或空流导致死循环',
      actions: [
        {
          label: '立即恢复',
          primary: true,
          onClick: () => {
            circuitBreakerUntil = 0;
            clearTimeout(circuitResumeTimer);
            scheduleInspect(120);
          },
        },
      ],
    });
  }

  function markManualBackwardNav() {
    const now = Date.now();
    const hasRecent = recentSkippedKeys.some((item) => now - item.at < 15000);
    if (!hasRecent && (!lastSkippedSlideKey || now - lastSkippedAt >= 15000)) return;
    for (let i = 0; i < recentSkippedKeys.length; i++) {
      if (now - recentSkippedKeys[i].at < 15000) {
        suppressSlideKey(recentSkippedKeys[i].key);
      }
    }
    if (lastSkippedSlideKey && now - lastSkippedAt < 15000) {
      suppressSlideKey(lastSkippedSlideKey);
    }
    undoGraceUntil = now + 1500;
    pendingUndoRecordSlide = true;
    setTimeout(() => {
      if (!pendingUndoRecordSlide) return;
      pendingUndoRecordSlide = false;
      const landed = getActiveFeedSlide();
      if (landed?.slideKey) suppressSlideKey(landed.slideKey);
    }, 360);
  }

  function skipCurrent(reason = 'manual', slideInfo = null) {
    const info = slideInfo || getActiveFeedSlide();
    if (!info) return { ok: false, reason: 'no_main_feed' };

    const nav = advanceMainFeed('next', info);
    if (!nav.ok) return { ok: false, reason: nav.method };

    const now = Date.now();
    // Only count as stuck-slide when re-hitting the same slide within 4s (not returning minutes later)
    const isSameAsLast =
      !!info.slideKey &&
      info.slideKey === lastSkippedSlideKey &&
      now - lastSkippedAt < SAME_SLIDE_STUCK_WINDOW_MS;
    sameSlideSkipCount = isSameAsLast ? sameSlideSkipCount + 1 : 1;
    lastSkippedSlideKey = info.slideKey;
    lastSkippedAt = now;
    if (info.slideKey) {
      recentSkippedKeys.unshift({ key: info.slideKey, at: now });
      if (recentSkippedKeys.length > 6) recentSkippedKeys.length = 6;
    }

    // Stuck-slide protection: if advancing twice on the same slide didn't leave it, suppress temporarily
    if (isSameAsLast && sameSlideSkipCount >= 2 && info.slideKey) {
      suppressSlideKey(info.slideKey, 30000);
      triggerCircuitBreaker();
      return {
        ok: false,
        method: nav.method,
        reason: 'stuck_slide_suppressed',
        slideKey: info.slideKey,
        count: skipStats.total,
      };
    }

    if (reason === 'live' || reason === 'ad' || reason === 'shop') {
      skipStats.total += 1;
      skipStats[reason] += 1;
      consecutiveSkips += 1;
      recentSkipTimestamps = recentSkipTimestamps.filter((t) => now - t <= CIRCUIT_WINDOW_MS);
      recentSkipTimestamps.push(now);

      const labelMap = {
        live: '直播间',
        ad: '广告',
        shop: '购物推广',
      };
      const reasonLabel = labelMap[reason] || '内容';

      if (recentSkipTimestamps.length >= CIRCUIT_MAX_SKIPS && consecutiveSkips >= CIRCUIT_MAX_SKIPS) {
        triggerCircuitBreaker();
      } else {
        v2.showHudToast(`已自动跳过${reasonLabel}（本次累计 ${skipStats.total} 条）`, {
          id: 'dy-cc-feed-skip',
          duration: 3800,
          actions: [
            {
              label: '撤销 / 上一条',
              primary: true,
              onClick: () => undoLastSkip(),
            },
          ],
        });
      }
    }

    return {
      ok: true,
      method: nav.method,
      reason,
      slideKey: info.slideKey,
      count: skipStats.total,
    };
  }

  function evaluateSkipOnSlide(slideInfo) {
    const prefs = getPrefsFast();
    if (!prefs.skipLive && !prefs.skipAds) return false;
    if (!slideInfo) return false;

    // Reset slide index tracker when switching channels / slideList containers (e.g. 推荐 -> 关注)
    if (slideInfo.slideList !== lastObservedSlideList) {
      lastObservedSlideList = slideInfo.slideList || null;
      lastObservedSlideIndex = -1;
    }

    // Detect any backward navigation by index drop (covers wheel, touch swipe, prev button, etc.)
    const obsIdx =
      typeof slideInfo.currentIndex === 'number'
        ? slideInfo.currentIndex
        : (typeof slideInfo.activeIndex === 'number' ? slideInfo.activeIndex : null);
    if (obsIdx !== null) {
      if (lastObservedSlideIndex >= 0 && obsIdx < lastObservedSlideIndex) {
        if (slideInfo.slideKey) suppressSlideKey(slideInfo.slideKey);
        markManualBackwardNav();
      }
      lastObservedSlideIndex = obsIdx;
    }

    if (document.hidden || isImModalOpen() || v2.isSettingsOpen() || isActivelyTyping()) return false;

    const now = Date.now();
    pruneSuppressedKeys(now);
    if (now < circuitBreakerUntil) return false;

    const { slideKey } = slideInfo;
    if (slideKey && isSlideSuppressed(slideKey)) return false;
    if (slideKey && slideKey === lastSkippedSlideKey && now - lastSkippedAt < SKIP_SAME_SLIDE_COOLDOWN_MS) {
      return false;
    }

    if (prefs.skipLive) {
      const liveCheck = detectLiveSlide(slideInfo);
      if (liveCheck.isLive) {
        skipCurrent('live', slideInfo);
        return true;
      }
    }

    if (prefs.skipAds) {
      const adCheck = detectAdSlide(slideInfo);
      if (adCheck.isAd) {
        skipCurrent(adCheck.kind || 'ad', slideInfo);
        return true;
      }
    }

    // Landed on a normal non-skipped slide -> reset consecutive skip counter once settled
    if (slideKey && slideKey !== lastNormalSlideKey) {
      lastNormalSlideKey = slideKey;
      lastNormalSlideSince = now;
    } else if (slideKey && now - lastNormalSlideSince >= 1500) {
      consecutiveSkips = 0;
    }

    return false;
  }

  // =========================================================
  // Feature 7: Feed Auto-Next & Native Coordination
  // =========================================================

  function isNativeAutoPlayOn(slideInfo) {
    const scope = slideInfo?.slideEl || slideInfo?.slideList || document;
    const nodes = scope.querySelectorAll('[data-e2e="video-player-auto-play"]');
    for (let i = 0; i < nodes.length; i++) {
      const el = nodes[i];
      if (v2.isInsideModal(el)) continue;
      const state = el.getAttribute('data-e2e-state');
      if (state) {
        return state !== 'video-player-no-auto-play';
      }
      if (el.querySelector('.xg-switch-checked, .douyin-player-switch-checked')) {
        return true;
      }
    }
    return false;
  }

  function clearHoverOverlay() {
    isHoveringOverlay = false;
    lastHoveredOverlayEl = null;
  }

  function isActivelyHoveringOverlay() {
    if (!isHoveringOverlay) return false;
    const el = lastHoveredOverlayEl;
    if (!el || !el.isConnected) {
      clearHoverOverlay();
      return false;
    }
    // Clear stale hover gate once auto-hiding player controls fade out or cursor left element
    if (!v2.isElementVisible(el, 8) || (typeof el.matches === 'function' && !el.matches(':hover'))) {
      clearHoverOverlay();
      return false;
    }
    return true;
  }

  function getAutoNextPauseReason(video, slideInfo) {
    if (isImModalOpen()) return 'modal_open';
    if (isNativeAutoPlayOn(slideInfo)) return 'native_autoplay_on';
    if (v2.isSettingsOpen()) return 'settings_open';
    if (isActivelyTyping()) return 'typing';
    if (isActivelyHoveringOverlay()) return 'hovering_overlay';
    if (v2.isCommentDrawerOpen({ excludeModal: true })) return 'comment_open';
    const chatState = v2.chatVideo?.getState?.();
    if (chatState?.forwardPopoverOpen || chatState?.isForwarding) return 'forwarding';
    if (video && video.paused && !video.ended) return 'user_paused';
    return '';
  }

  function resetVideoTracker(slideKey, video, trueDuration = 0) {
    currentTrackedKey = slideKey || '';
    currentTrackedVideo = video || null;
    trackedTrueDuration = Number.isFinite(trueDuration) && trueDuration > 0 ? trueDuration : 0;
    trackedMaxTime = 0;
    trackedLastTime = 0;
    if (maxSecTriggeredKey !== currentTrackedKey) {
      maxSecTriggeredKey = '';
    }
  }

  function syncTrackerToActiveSlide(slideInfo) {
    const key = slideInfo?.slideKey || '';
    const video = slideInfo?.videoEl || null;
    const dur = slideInfo && video ? v2.getVideoDuration(video, { slideData: slideInfo.slideData }) : 0;
    if (key !== currentTrackedKey || video !== currentTrackedVideo) {
      resetVideoTracker(key, video, dur);
    } else if (dur > 0 && trackedTrueDuration <= 0) {
      trackedTrueDuration = dur;
    }
  }

  function canAutoAdvanceSlide(slideKey) {
    const now = Date.now();
    if (now - lastAutoNextGlobalAt < AUTO_NEXT_GLOBAL_COOLDOWN_MS) return false;
    if (slideKey) {
      const prevAt = advancedSlideTimes.get(slideKey);
      if (prevAt && now - prevAt < AUTO_NEXT_SLIDE_COOLDOWN_MS) return false;
    }
    return true;
  }

  function performAutoNextAdvance(slideInfo, triggerKind, opts = {}) {
    const now = Date.now();
    const key = slideInfo.slideKey || getStableFallbackKey(slideInfo.videoEl || slideInfo.slideEl);
    if (!canAutoAdvanceSlide(key)) return { ok: false, action: 'cooldown' };

    const nav = advanceMainFeed('next', slideInfo);
    if (!nav.ok) return { ok: false, action: 'nav_failed', reason: nav.method };

    lastAutoNextGlobalAt = now;
    advancedSlideTimes.set(key, now);
    if (advancedSlideTimes.size > 100) {
      const oldest = advancedSlideTimes.keys().next().value;
      if (oldest) advancedSlideTimes.delete(oldest);
    }

    if (triggerKind === 'max_sec') {
      const maxSec = opts.maxSec || 0;
      const minsLabel = maxSec >= 60 && maxSec % 60 === 0 ? `${maxSec / 60} 分` : `${maxSec} 秒`;
      const stayedKey = key;
      v2.showHudToast(`超过时长上限（${minsLabel}），自动下一条`, {
        id: 'dy-cc-autonext-maxsec',
        duration: 4200,
        actions: [
          {
            label: '留下来看',
            primary: true,
            onClick: () => {
              stayOnLongSlideKeys.add(stayedKey);
              advanceMainFeed('prev');
              v2.showCornerHud('已返回，本条不再按时长切走', 1800);
            },
          },
        ],
      });
    } else {
      v2.showCornerHud('播完自动下一条', 1000, { anchorVideo: slideInfo.videoEl });
    }

    return { ok: true, action: 'advanced', triggerKind, method: nav.method, slideKey: key };
  }

  function getNearEndWindowSec(video) {
    const rate = video && Number.isFinite(video.playbackRate) && video.playbackRate > 0 ? video.playbackRate : 1;
    return Math.max(0.35, Math.min(1.5, rate * 0.42));
  }

  function evaluateAutoNext(triggerEvent = 'check', eventVideo = null) {
    const prefs = getPrefsFast();
    if (!prefs.autoNextFeed) return { ok: false, action: 'disabled' };
    if (isImModalOpen()) return { ok: false, action: 'modal_open' };

    const slideInfo = getActiveFeedSlide();
    if (!slideInfo || !slideInfo.videoEl) return { ok: false, action: 'no_video' };
    if (eventVideo && eventVideo !== slideInfo.videoEl) return { ok: false, action: 'not_active_video' };
    if (isNativeAutoPlayOn(slideInfo)) {
      return { ok: false, action: 'paused', reason: 'native_autoplay_on' };
    }

    syncTrackerToActiveSlide(slideInfo);

    const video = slideInfo.videoEl;
    const ct = Number.isFinite(video.currentTime) ? video.currentTime : 0;
    const trueDur = v2.getVideoDuration(video, { slideData: slideInfo.slideData });
    const maxSec = Number(prefs.autoNextMaxSec) || 0;
    const slideKey = slideInfo.slideKey;

    // 1. Check autoNextMaxSec (> 0): advance once playback exceeds limit on long videos (or unknown duration)
    if (
      maxSec > 0 &&
      (trueDur <= 0 || trueDur > maxSec) &&
      ct >= maxSec &&
      !stayOnLongSlideKeys.has(slideKey) &&
      maxSecTriggeredKey !== slideKey
    ) {
      const pauseReason = getAutoNextPauseReason(video, slideInfo);
      if (pauseReason) {
        return { ok: false, action: 'paused', reason: pauseReason, currentTime: ct, trueDuration: trueDur };
      }
      const res = performAutoNextAdvance(slideInfo, 'max_sec', { maxSec });
      if (res.ok) maxSecTriggeredKey = slideKey;
      return res;
    }

    // 2. Completion detection: non-looping (`ended`) AND looping (`near_end` scaled by rate / `loop_wrap`)
    let isCompleted = false;
    let completionKind = '';
    const nearEndWindow = getNearEndWindowSec(video);

    if (triggerEvent === 'loop_wrap') {
      isCompleted = true;
      completionKind = 'loop_wrap';
    } else if (triggerEvent === 'ended' || video.ended) {
      if (trueDur <= 0 || ct >= Math.max(0.4, trueDur - 1.5) || trackedMaxTime >= Math.max(0.4, trueDur - 1.5)) {
        isCompleted = true;
        completionKind = 'ended';
      }
    } else if (trueDur >= 1.5) {
      // Near end (playbackRate-scaled window so 1.5x–3.0x never jumps past it)
      if (ct >= trueDur - nearEndWindow && trackedMaxTime >= Math.min(trueDur * 0.35, 1.0)) {
        isCompleted = true;
        completionKind = 'near_end';
      }
      // Wrap-back from > 0.75 * trueDuration to <= 1.5s (guarded against real manual scrub)
      else if (
        Date.now() - lastSeekingAt >= 1200 &&
        Date.now() - lastUserScrubAt >= 1200 &&
        trackedLastTime >= trueDur * 0.75 &&
        ct <= 1.5 &&
        trackedLastTime - ct >= Math.max(1.0, trueDur * 0.5)
      ) {
        isCompleted = true;
        completionKind = 'loop_wrap';
      }
    }

    if (ct > trackedMaxTime) trackedMaxTime = ct;
    trackedLastTime = ct;

    if (!isCompleted) {
      return { ok: false, action: 'playing', currentTime: ct, trueDuration: trueDur };
    }

    const pauseReason = getAutoNextPauseReason(video, slideInfo);
    if (pauseReason) {
      return { ok: false, action: 'paused', reason: pauseReason, currentTime: ct, trueDuration: trueDur };
    }

    return performAutoNextAdvance(slideInfo, completionKind);
  }

  // Demand-attached timeupdate handler (only bound when autoNextFeed === true): zero layout reads unless near end/maxSec
  function onDocumentTimeUpdate(video, _e, snap) {
    const prefs = getPrefsFast();
    if (!prefs.autoNextFeed) return;

    if (currentTrackedVideo && video !== currentTrackedVideo) return;
    if (!currentTrackedVideo) {
      if (snap && (snap.isModal || (snap.video && snap.video !== video))) return;
      if (v2.isInsideModal(video)) return;
      const slideInfo = getActiveFeedSlide(snap);
      if (!slideInfo || slideInfo.videoEl !== video) return;
      syncTrackerToActiveSlide(slideInfo);
    }

    const ct = Number.isFinite(video.currentTime) ? video.currentTime : 0;
    const prevLast = trackedLastTime;

    let quickDur = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 0;
    if (!quickDur && trackedTrueDuration > 0) {
      quickDur = trackedTrueDuration;
    } else if (!quickDur && snap && snap.video === video) {
      quickDur = snap.getTrueDuration();
      if (quickDur > 0) trackedTrueDuration = quickDur;
    }

    const now = Date.now();
    const maxSec = Number(prefs.autoNextMaxSec) || 0;
    const hitMaxSec =
      maxSec > 0 &&
      ct >= maxSec &&
      (quickDur <= 0 || quickDur > maxSec) &&
      !stayOnLongSlideKeys.has(currentTrackedKey) &&
      maxSecTriggeredKey !== currentTrackedKey &&
      now - lastMaxSecEvalAt >= 900;
    const nearEndCheck = getNearEndWindowSec(video) + 0.15;
    const nearEnd = quickDur >= 1.5 && ct >= quickDur - nearEndCheck;
    const wrapped =
      now - lastSeekingAt >= 1200 &&
      now - lastUserScrubAt >= 1200 &&
      prevLast >= 1.5 &&
      ct <= 1.5 &&
      prevLast - ct >= 1.0;

    if (hitMaxSec || nearEnd || wrapped) {
      if (hitMaxSec) lastMaxSecEvalAt = now;
      evaluateAutoNext('timeupdate', video);
      return;
    }

    if (ct > trackedMaxTime) trackedMaxTime = ct;
    trackedLastTime = ct;
  }

  function onDocumentEnded(video) {
    if (!getPrefsFast().autoNextFeed) return;
    if (v2.isInsideModal(video)) return;
    evaluateAutoNext('ended', video);
  }

  function onVideoResetEvent(video) {
    if (video === currentTrackedVideo) {
      trackedMaxTime = 0;
      trackedLastTime = 0;
    }
  }

  function onVideoSeekingEvent(video, e, snap) {
    if (v2.isInsideModal(video)) return;
    const now = Date.now();
    const ct = Number.isFinite(video.currentTime) ? video.currentTime : 0;

    // Detect native `loop` wrap-around seeking (not triggered by user scrub) as loop completion!
    if (
      video === currentTrackedVideo &&
      e &&
      e.type === 'seeking' &&
      now - lastUserScrubAt >= 1200 &&
      getPrefsFast().autoNextFeed
    ) {
      const dur =
        trackedTrueDuration > 0
          ? trackedTrueDuration
          : (snap && snap.video === video ? snap.getTrueDuration() : v2.getVideoDuration(video));
      if (
        dur >= 1.5 &&
        trackedLastTime >= dur * 0.75 &&
        ct <= 1.5 &&
        trackedMaxTime >= Math.min(dur * 0.35, 1.0)
      ) {
        evaluateAutoNext('loop_wrap', video);
        trackedLastTime = ct;
        return;
      }
    }

    lastSeekingAt = now;
    if (video === currentTrackedVideo) {
      trackedLastTime = ct;
    }
  }

  // =========================================================
  // Dock Quick Toggles & Coordination (Auto-Next / Skip Live / Skip Ads)
  // =========================================================

  function syncDockButton(snap = null) {
    if (!v2.dock?.registerButton) return;
    const prefs = getPrefsFast();
    const shouldHide = snap ? (snap.isModal || !snap.slideList) : (isImModalOpen() || !getMainSlideList());
    const autoNextOn = !!prefs.autoNextFeed;
    const skipLiveOn = !!prefs.skipLive;
    const skipAdsOn = !!prefs.skipAds;

    if (!dockPillsRegistered) {
      dockPillsRegistered = true;
      lastDockPillState.hidden = shouldHide;
      lastDockPillState.autoNext = autoNextOn;
      lastDockPillState.skipLive = skipLiveOn;
      lastDockPillState.skipAds = skipAdsOn;

      v2.dock.registerButton({
        id: 'feed-auto-next',
        icon: 'skip',
        label: '连播',
        title: '推荐流播完自动下一条（点此切换）',
        order: 240,
        group: 'feed',
        zone: 'bottom',
        active: autoNextOn,
        hidden: shouldHide,
        onClick: () => {
          const next = !v2.getPref('autoNextFeed');
          v2.setPref('autoNextFeed', next);
          if (next) {
            const slideInfo = getActiveFeedSlide();
            if (isNativeAutoPlayOn(slideInfo)) {
              v2.showHudToast('已开启伴侣连播（检测到原站连播已开，将自动避让防连跳）', {
                duration: 3000,
                tone: 'default',
              });
            } else {
              v2.showCornerHud('推荐流自动连播：开', 1300, { anchorVideo: slideInfo?.videoEl });
            }
          } else {
            v2.showCornerHud('推荐流自动连播：关', 1200);
          }
        },
      });

      v2.dock.registerButton({
        id: 'feed-skip-live',
        icon: 'live',
        label: '跳直播',
        title: '刷推荐流自动跳过直播间（点击开关）',
        order: 250,
        group: 'feed',
        zone: 'bottom',
        active: skipLiveOn,
        accent: 'amber',
        hidden: shouldHide,
        onClick: () => {
          const next = !v2.getPref('skipLive');
          v2.setPref('skipLive', next);
          const slideInfo = getActiveFeedSlide();
          v2.showCornerHud(
            next ? '已开启自动跳过直播间' : '已关闭自动跳过直播间',
            1300,
            { anchorVideo: slideInfo?.videoEl }
          );
        },
      });

      v2.dock.registerButton({
        id: 'feed-skip-ads',
        icon: 'ad',
        label: '跳广告',
        title: '刷推荐流自动跳过广告与推广（点击开关）',
        order: 260,
        group: 'feed',
        zone: 'bottom',
        active: skipAdsOn,
        accent: 'amber',
        hidden: shouldHide,
        onClick: () => {
          const next = !v2.getPref('skipAds');
          v2.setPref('skipAds', next);
          const slideInfo = getActiveFeedSlide();
          v2.showCornerHud(
            next ? '已开启自动跳过广告' : '已关闭自动跳过广告',
            1300,
            { anchorVideo: slideInfo?.videoEl }
          );
        },
      });
      return;
    }

    const hiddenChanged = shouldHide !== lastDockPillState.hidden;
    if (hiddenChanged) {
      lastDockPillState.hidden = shouldHide;
    }

    if (hiddenChanged || autoNextOn !== lastDockPillState.autoNext) {
      lastDockPillState.autoNext = autoNextOn;
      v2.dock.updateButton('feed-auto-next', { active: autoNextOn, hidden: shouldHide });
    }
    if (hiddenChanged || skipLiveOn !== lastDockPillState.skipLive) {
      lastDockPillState.skipLive = skipLiveOn;
      v2.dock.updateButton('feed-skip-live', { active: skipLiveOn, hidden: shouldHide });
    }
    if (hiddenChanged || skipAdsOn !== lastDockPillState.skipAds) {
      lastDockPillState.skipAds = skipAdsOn;
      v2.dock.updateButton('feed-skip-ads', { active: skipAdsOn, hidden: shouldHide });
    }
  }

  // =========================================================
  // Inspection Scheduler & Dynamic Bus Subscriptions
  // =========================================================

  function isAnyFeedFeatureOn(prefs = getPrefsFast()) {
    return !!(prefs.skipLive || prefs.skipAds || prefs.autoNextFeed);
  }

  function runInspect(snap = null) {
    syncDockButton(snap);
    const prefs = getPrefsFast();
    if (!isAnyFeedFeatureOn(prefs)) return;
    if (snap ? snap.isModal : isImModalOpen()) {
      resetVideoTracker('', null);
      return;
    }
    const slideInfo = getActiveFeedSlide(snap);
    syncTrackerToActiveSlide(slideInfo);
    if (slideInfo && (prefs.skipLive || prefs.skipAds)) {
      evaluateSkipOnSlide(slideInfo);
    }
  }

  function scheduleInspect(delayMs = SKIP_SETTLE_DELAY_MS) {
    if (!isAnyFeedFeatureOn()) return;
    clearTimeout(inspectTimer);
    inspectTimer = setTimeout(() => {
      inspectTimer = 0;
      if (!document.hidden) runInspect();
    }, delayMs);
  }

  function onPointerOver(e) {
    // Ignore synthetic/untrusted pointerover (e.g. F5 Quick Forward hover trigger on share button)
    if (!e.isTrusted) return;
    const t = e.target;
    if (!(t && t.nodeType === 1)) {
      clearHoverOverlay();
      return;
    }
    const overlayMatch = v2.isInsideCompanionUi(t) ? t : t.closest(OVERLAY_HOVER_SELECTOR);
    isHoveringOverlay = !!overlayMatch;
    lastHoveredOverlayEl = overlayMatch || null;
  }

  function onPointerOut(e) {
    if (!e.isTrusted) return;
    if (!e.relatedTarget) {
      clearHoverOverlay();
    }
  }

  function onPointerDownScrub(e) {
    if (!e.isTrusted) return;
    const t = e.target;
    if (t && t.nodeType === 1 && t.closest('[class*="progress"], .xgplayer-progress, .douyin-player-progress')) {
      lastUserScrubAt = Date.now();
    }
  }

  function onTypingActivity(e) {
    const t = e.target;
    if (t && t.nodeType === 1 && v2.isTypingElement(t)) {
      lastTypingActivityAt = Date.now();
    } else if (
      e.type === 'keydown' &&
      (e.code === 'ArrowLeft' ||
        e.code === 'ArrowRight' ||
        e.code === 'Comma' ||
        e.code === 'Period' ||
        e.key === 'ArrowLeft' ||
        e.key === 'ArrowRight' ||
        e.key === ',' ||
        e.key === '.')
    ) {
      if (!v2.isTypingElement()) lastUserScrubAt = Date.now();
    }
  }

  function onKeyDownManualNav(e) {
    if (!e.isTrusted || e.isComposing || e.keyCode === 229 || v2.isTypingElement() || isImModalOpen()) return;
    if (e.key === 'ArrowUp' && !e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey) {
      markManualBackwardNav();
    }
  }

  function onWheelBackwardNav(e) {
    if (e.ctrlKey || e.metaKey || e.altKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) return;
    if (!e.isTrusted || e.deltaY >= -8 || isImModalOpen()) return;
    const t = e.target;
    if (t && t.nodeType === 1) {
      if (v2.isInsideCompanionUi(t)) return;
      if (t.closest('[data-e2e="im-dialog"], .messageMessageListlist, #videoSideCard, [data-e2e="comment-list"]')) return;
    }
    markManualBackwardNav();
  }

  function onClickPrevBtnNav(e) {
    if (!e.isTrusted || isImModalOpen()) return;
    const t = e.target;
    if (t && t.nodeType === 1 && t.closest('.xgplayer-playswitch-prev') && !v2.isInsideModal(t)) {
      markManualBackwardNav();
    }
  }

  function syncDynamicListeners() {
    const prefs = getPrefsFast();
    const wantAutoNext = !!prefs.autoNextFeed;
    const wantSkip = !!(prefs.skipLive || prefs.skipAds);
    const wantAny = wantAutoNext || wantSkip;

    // 1. Auto-next listeners (media + hover + scrub) — 0 overhead when autoNextFeed === false!
    if (wantAutoNext && !autoNextListenersAttached) {
      autoNextListenersAttached = true;
      autoNextMediaUnsubs = [
        v2.bus.onMedia('timeupdate', onDocumentTimeUpdate),
        v2.bus.onMedia('ended', onDocumentEnded),
        v2.bus.onMedia('seeking', onVideoSeekingEvent),
        v2.bus.onMedia('seeked', onVideoSeekingEvent),
        v2.bus.onMedia('emptied', onVideoResetEvent),
        v2.bus.onMedia('loadstart', onVideoResetEvent),
      ];
      document.addEventListener('pointerover', onPointerOver, { passive: true, capture: true });
      document.addEventListener('pointerout', onPointerOut, { passive: true, capture: true });
      document.addEventListener('pointerdown', onPointerDownScrub, { passive: true, capture: true });
      document.documentElement?.addEventListener('pointerleave', clearHoverOverlay, { passive: true });
      window.addEventListener('blur', clearHoverOverlay);
    } else if (!wantAutoNext && autoNextListenersAttached) {
      autoNextListenersAttached = false;
      for (let i = 0; i < autoNextMediaUnsubs.length; i++) autoNextMediaUnsubs[i]();
      autoNextMediaUnsubs = [];
      document.removeEventListener('pointerover', onPointerOver, true);
      document.removeEventListener('pointerout', onPointerOut, true);
      document.removeEventListener('pointerdown', onPointerDownScrub, true);
      document.documentElement?.removeEventListener('pointerleave', clearHoverOverlay);
      window.removeEventListener('blur', clearHoverOverlay);
      clearHoverOverlay();
    }

    // 2. Skip backward-nav listeners (ArrowUp / upward wheel / native prev button) — 0 overhead when skip OFF!
    if (wantSkip && !skipNavListenersAttached) {
      skipNavListenersAttached = true;
      document.addEventListener('keydown', onKeyDownManualNav, true);
      document.addEventListener('wheel', onWheelBackwardNav, { passive: true, capture: true });
      document.addEventListener('click', onClickPrevBtnNav, true);
    } else if (!wantSkip && skipNavListenersAttached) {
      skipNavListenersAttached = false;
      document.removeEventListener('keydown', onKeyDownManualNav, true);
      document.removeEventListener('wheel', onWheelBackwardNav, true);
      document.removeEventListener('click', onClickPrevBtnNav, true);
    }

    // 3. Typing activity tracker + shared bus DOM mutation subscription — 0 overhead when all 3 feed prefs OFF!
    // Bind keydown on window capture (same target as player-tools.js) so player-tools stopPropagation never starves scrub detection.
    if (wantAny && !typingTrackAttached) {
      typingTrackAttached = true;
      window.addEventListener('keydown', onTypingActivity, true);
      document.addEventListener('input', onTypingActivity, true);
      document.addEventListener('focusin', onTypingActivity, true);
      document.addEventListener('compositionstart', onTypingActivity, true);
      busDomMutUnsub = v2.bus.onDomMutation(() => {
        scheduleInspect(SKIP_SETTLE_DELAY_MS);
      }, v2.bus.MUT_SLIDE);
    } else if (!wantAny && typingTrackAttached) {
      typingTrackAttached = false;
      window.removeEventListener('keydown', onTypingActivity, true);
      document.removeEventListener('input', onTypingActivity, true);
      document.removeEventListener('focusin', onTypingActivity, true);
      document.removeEventListener('compositionstart', onTypingActivity, true);
      if (busDomMutUnsub) {
        busDomMutUnsub();
        busDomMutUnsub = null;
      }
      clearTimeout(inspectTimer);
      inspectTimer = 0;
    }
  }

  function startObservers() {
    syncDynamicListeners();

    v2.bus.onActiveVideoChange((snap) => {
      syncDockButton(snap);
      if (isAnyFeedFeatureOn() && !snap.isModal) {
        scheduleInspect(160);
      }
    });

    v2.bus.onModalChange((snap) => {
      syncDockButton(snap);
      if (snap.isModal) {
        resetVideoTracker('', null);
      } else if (isAnyFeedFeatureOn()) {
        scheduleInspect(160);
      }
    });

    v2.bus.onVisibilityChange((hidden) => {
      if (hidden) clearHoverOverlay();
      else if (isAnyFeedFeatureOn()) scheduleInspect(240);
    });

    v2.bus.onTick((snap) => {
      syncDockButton(snap);
      const prefs = getPrefsFast();
      if (!isAnyFeedFeatureOn(prefs) || snap.isModal) return;
      const slideInfo = getActiveFeedSlide(snap);
      syncTrackerToActiveSlide(slideInfo);
      if (slideInfo && (prefs.skipLive || prefs.skipAds)) {
        evaluateSkipOnSlide(slideInfo);
      }
    });

    v2.onPrefChange((_prefs, changedKeys) => {
      syncDynamicListeners();
      syncDockButton();
      if (
        changedKeys.includes('skipLive') ||
        changedKeys.includes('skipAds') ||
        changedKeys.includes('autoNextFeed') ||
        changedKeys.includes('autoNextMaxSec')
      ) {
        scheduleInspect(120);
      }
    });

    const boot = () => {
      const snap = v2.bus.getSnapshot({ maxAgeMs: 120 });
      syncDockButton(snap);
      if (isAnyFeedFeatureOn()) scheduleInspect(250);
    };
    if (document.body) boot();
    else document.addEventListener('DOMContentLoaded', boot, { once: true });
  }

  // =========================================================
  // Diagnostic & Public API (`API.v2.feedEnhance`)
  // =========================================================

  function inspectCurrentSlide() {
    const modalOpen = isImModalOpen();
    const slideInfo = modalOpen ? null : getActiveFeedSlide();
    const live = detectLiveSlide(slideInfo);
    const ad = detectAdSlide(slideInfo);
    const trueDuration = slideInfo && slideInfo.videoEl ? v2.getVideoDuration(slideInfo.videoEl, { slideData: slideInfo.slideData }) : 0;
    const pauseReason = slideInfo ? getAutoNextPauseReason(slideInfo.videoEl, slideInfo) : modalOpen ? 'modal_open' : 'no_slide';

    return {
      inModal: modalOpen,
      hasMainFeed: !!slideInfo,
      slideKey: slideInfo?.slideKey || '',
      awemeId: slideInfo?.awemeId || null,
      activeIndex: slideInfo?.activeIndex ?? null,
      currentIndex: slideInfo?.currentIndex ?? null,
      isLive: live.isLive,
      liveReason: live.reason,
      isAd: ad.isAd,
      adKind: ad.kind,
      adReason: ad.reason,
      suppressed: isSlideSuppressed(slideInfo?.slideKey || ''),
      trueDuration,
      currentTime: slideInfo?.videoEl ? slideInfo.videoEl.currentTime : 0,
      nativeAutoPlayOn: slideInfo ? isNativeAutoPlayOn(slideInfo) : false,
      commentDrawerOpen: v2.isCommentDrawerOpen({ excludeModal: true }),
      autoNextPauseReason: pauseReason,
      circuitBreakerPaused: Date.now() < circuitBreakerUntil,
      skipStats: { ...skipStats },
    };
  }

  v2.feedEnhance = {
    inspectCurrentSlide,
    skipCurrent: (reason = 'manual') => skipCurrent(reason),
    getSkipCount: () => skipStats.total,
    getSkipStats: () => ({
      ...skipStats,
      consecutive: consecutiveSkips,
      circuitBreakerRemainingMs: Math.max(0, circuitBreakerUntil - Date.now()),
    }),
    triggerAutoNextCheck: () => evaluateAutoNext('check'),
    undoLastSkip,
    advanceMainFeed,
    isImModalOpen,
    resetCircuitBreaker: () => {
      circuitBreakerUntil = 0;
      recentSkipTimestamps = [];
      consecutiveSkips = 0;
      clearTimeout(circuitResumeTimer);
    },
  };

  startObservers();
})();
