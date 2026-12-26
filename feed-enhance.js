(() => {
  'use strict';

  const API = (window.__DY_IM_ANCHOR_V1__ = window.__DY_IM_ANCHOR_V1__ || {});
  const v2 = API.v2 || window.__DY_CHAT_COMPANION_V2__;
  if (!v2 || v2.feedEnhance) return;

  // =========================================================
  // Constants & State
  // =========================================================

  const AWEME_ID_RE = /^\d{15,22}$/;
  const VIDEO_CLASS_ID_RE = /\bvideo_(\d{15,22})\b/;
  const CLARITY_ID_RE = /playclarity-setting-unique-(\d{15,22})-/;
  const AD_LEAF_TEXT_RE = /^(广告|赞助|购物|小黄车)$/;

  const SKIP_SETTLE_DELAY_MS = 180;
  const SKIP_SAME_SLIDE_COOLDOWN_MS = 1800;
  const CIRCUIT_WINDOW_MS = 6000;
  const CIRCUIT_MAX_SKIPS = 5;
  const CIRCUIT_PAUSE_MS = 10000;
  const AUTO_NEXT_GLOBAL_COOLDOWN_MS = 1400;
  const AUTO_NEXT_SLIDE_COOLDOWN_MS = 10000;

  let cachedFiberKey = '';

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
  let lastMaxSecEvalAt = 0;
  let lastAutoNextGlobalAt = 0;
  let maxSecTriggeredKey = '';
  const advancedSlideTimes = new Map(); // slideKey -> timestamp
  const stayOnLongSlideKeys = new Set(); // slideKey user chose "留下来看"

  // Shared UI / observer state
  let isHoveringOverlay = false;
  let lastHoveredOverlayEl = null;
  let inspectTimer = 0;
  let heartbeatTimer = 0;
  let rootObserver = null;
  let dockPillsRegistered = false;
  const lastDockPillState = {
    hidden: null,
    autoNext: null,
    skipLive: null,
    skipAds: null,
  };

  // =========================================================
  // React Fiber & DOM Helpers
  // =========================================================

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

  function isValidAwemeId(val) {
    if (val === null || val === undefined) return false;
    return AWEME_ID_RE.test(String(val).trim());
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

  function isInsideModal(el) {
    if (!el || typeof el.closest !== 'function') return false;
    return !!el.closest('[data-e2e="modal-video-container"], .modalPlayer');
  }

  function isImModalOpen() {
    const modals = document.querySelectorAll('[data-e2e="modal-video-container"], .modalPlayer');
    for (let i = 0; i < modals.length; i++) {
      if (isElementVisible(modals[i], 50)) return true;
    }
    return false;
  }

  function getMainSlideList() {
    if (isImModalOpen()) return null;
    const candidates = document.querySelectorAll(
      '[data-e2e="slideList"][data-active="true"], #slidelist.recommend-slidelist, [data-e2e="slideList"]'
    );
    for (let i = 0; i < candidates.length; i++) {
      const el = candidates[i];
      if (isInsideModal(el)) continue;
      if (isElementVisible(el, 120)) return el;
    }
    return null;
  }

  function extractFiberSlideMeta(el) {
    let f = getReactFiber(el);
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
    // 1. Fiber slideData
    if (slideData && typeof slideData === 'object') {
      const direct = slideData.awemeId || slideData.aweme_id || slideData.itemId || slideData.item_id;
      if (isValidAwemeId(direct)) return String(direct).trim();
    }

    // 2. Active slide DOM attributes & semantic classes
    if (slideEl && slideEl.isConnected) {
      const activeVidNode = slideEl.querySelector('[data-e2e="feed-active-video"][data-e2e-vid]');
      if (activeVidNode) {
        const v = activeVidNode.getAttribute('data-e2e-vid');
        if (isValidAwemeId(v)) return v.trim();
      }
      const infoNode = slideEl.querySelector('[data-e2e="video-info"][data-e2e-aweme-id], [data-aweme-id]');
      if (infoNode) {
        const v = infoNode.getAttribute('data-e2e-aweme-id') || infoNode.getAttribute('data-aweme-id');
        if (isValidAwemeId(v)) return v.trim();
      }
      const vidClassHost = slideEl.querySelector('#sliderVideo, .basePlayerContainer, [class*="video_"]');
      if (vidClassHost && typeof vidClassHost.className === 'string') {
        const m = vidClassHost.className.match(VIDEO_CLASS_ID_RE);
        if (m && isValidAwemeId(m[1])) return m[1];
      }
      const clarityHost = slideEl.querySelector('[class*="playclarity-setting-unique-"]');
      if (clarityHost && typeof clarityHost.className === 'string') {
        const m = clarityHost.className.match(CLARITY_ID_RE);
        if (m && isValidAwemeId(m[1])) return m[1];
      }
    }

    // 3. Shared v2 extractor fallback
    if (videoEl) {
      const viaV2 = v2.extractAwemeId(videoEl);
      if (isValidAwemeId(viaV2)) return viaV2;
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

  function getActiveFeedSlide() {
    const slideList = getMainSlideList();
    if (!slideList) return null;

    const items = slideList.querySelectorAll('[data-e2e="feed-item"]');
    const vh = window.innerHeight || 720;
    let best = null;
    let bestScore = -Infinity;

    for (let i = 0; i < items.length; i++) {
      const slideEl = items[i];
      if (!slideEl.isConnected || isInsideModal(slideEl)) continue;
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
    }

    const videoEl = findActiveSlideVideo(best.slideEl);
    const awemeId = extractAwemeIdFromSlide(best.slideEl, slideData, videoEl);
    const liveKey = extractLiveRoomKey(best.slideEl, slideData);
    const slideKey =
      awemeId ||
      liveKey ||
      (currentIndex !== null ? `idx:${currentIndex}` : '') ||
      (activeIndex !== null ? `act:${activeIndex}` : '');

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
      let f = getReactFiber(startNodes[s]);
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
      if (!isInsideModal(btns[i]) && isElementVisible(btns[i], 8)) {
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
      if (liveNode && isElementVisible(liveNode, 60)) {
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
    if (explicitAdTag && isElementVisible(explicitAdTag, 4)) {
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

  function skipCurrent(reason = 'manual', slideInfo = null) {
    const info = slideInfo || getActiveFeedSlide();
    if (!info) return { ok: false, reason: 'no_main_feed' };

    const nav = advanceMainFeed('next', info);
    if (!nav.ok) return { ok: false, reason: nav.method };

    const now = Date.now();
    const isSameAsLast = !!info.slideKey && info.slideKey === lastSkippedSlideKey;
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
    const prefs = v2.getPrefs();
    if (!prefs.skipLive && !prefs.skipAds) return false;
    if (!slideInfo) return false;
    if (document.hidden || isImModalOpen() || v2.isSettingsOpen() || v2.isTypingElement()) return false;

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
      if (isInsideModal(el)) continue;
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

  function isCommentDrawerOpen() {
    // CRITICAL: when closed, [data-e2e="comment-list"] stays in DOM with rect.width === 23!
    // MUST check rect.width > 120!
    const targets = document.querySelectorAll(
      '[data-e2e="comment-list"], #videoSideCard, #merge-all-comment-container'
    );
    for (let i = 0; i < targets.length; i++) {
      const el = targets[i];
      if (!el.isConnected || isInsideModal(el)) continue;
      const r = el.getBoundingClientRect();
      if (r.width > 120 && r.height > 120) {
        const cs = getComputedStyle(el);
        if (cs.display !== 'none' && cs.visibility !== 'hidden' && parseFloat(cs.opacity) > 0.05) {
          return true;
        }
      }
    }
    return false;
  }

  function getTrueDuration(video, slideData) {
    if (video && Number.isFinite(video.duration) && video.duration > 0) {
      return video.duration;
    }
    try {
      const p = window.player;
      if (p && (!video || !p.video || p.video === video)) {
        if (Number.isFinite(p.duration) && p.duration > 0) return p.duration;
      }
    } catch (_) {}
    const fiberMs = slideData?.video?.duration;
    if (Number.isFinite(fiberMs) && fiberMs > 0) {
      return fiberMs / 1000;
    }
    try {
      if (video && video.seekable && video.seekable.length > 0) {
        const end = video.seekable.end(video.seekable.length - 1);
        if (Number.isFinite(end) && end > 0) return end;
      }
    } catch (_) {}
    return 0;
  }

  function clearHoverOverlay() {
    isHoveringOverlay = false;
    lastHoveredOverlayEl = null;
  }

  function isActivelyHoveringOverlay() {
    if (!isHoveringOverlay) return false;
    if (lastHoveredOverlayEl && !lastHoveredOverlayEl.isConnected) {
      clearHoverOverlay();
      return false;
    }
    return true;
  }

  function getAutoNextPauseReason(video, slideInfo) {
    if (isImModalOpen()) return 'modal_open';
    if (isNativeAutoPlayOn(slideInfo)) return 'native_autoplay_on';
    if (v2.isSettingsOpen()) return 'settings_open';
    if (v2.isTypingElement()) return 'typing';
    if (isActivelyHoveringOverlay()) return 'hovering_overlay';
    if (isCommentDrawerOpen()) return 'comment_open';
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
    const dur = slideInfo ? getTrueDuration(video, slideInfo.slideData) : 0;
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
    const key = slideInfo.slideKey || `anon:${now}`;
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

  function evaluateAutoNext(triggerEvent = 'check', eventVideo = null) {
    const prefs = v2.getPrefs();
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
    const trueDur = getTrueDuration(video, slideInfo.slideData);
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

    // 2. Completion detection: BOTH non-looping (`ended`) AND looping (`timeupdate` near-end / wrap-back)
    let isCompleted = false;
    let completionKind = '';

    if (triggerEvent === 'ended' || video.ended) {
      if (trueDur <= 0 || ct >= Math.max(0.4, trueDur - 1.5) || trackedMaxTime >= Math.max(0.4, trueDur - 1.5)) {
        isCompleted = true;
        completionKind = 'ended';
      }
    } else if (trueDur >= 1.5) {
      // Near end (e.g. looping player right before wrapping)
      if (ct >= trueDur - 0.35 && trackedMaxTime >= Math.min(trueDur * 0.35, 1.0)) {
        isCompleted = true;
        completionKind = 'near_end';
      }
      // Wrap-back from > 0.8 * trueDuration to < 1.5s (guarded against manual rewind/scrub via `seeking`)
      else if (
        Date.now() - lastSeekingAt >= 1200 &&
        trackedLastTime >= trueDur * 0.8 &&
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

  // Fast-path timeupdate handler: zero layout reads unless approaching completion or maxSec
  function onDocumentTimeUpdate(e) {
    const video = e.target;
    if (!(video instanceof HTMLVideoElement)) return;
    if (!v2.getPref('autoNextFeed')) return;

    // Fast bail if this isn't our tracked active video (let periodic/play sync set currentTrackedVideo)
    if (currentTrackedVideo && video !== currentTrackedVideo) return;
    if (!currentTrackedVideo) {
      if (isInsideModal(video)) return;
      const slideInfo = getActiveFeedSlide();
      if (!slideInfo || slideInfo.videoEl !== video) return;
      syncTrackerToActiveSlide(slideInfo);
    }

    const ct = Number.isFinite(video.currentTime) ? video.currentTime : 0;
    const prevLast = trackedLastTime;

    // Quick duration estimate without touching DOM/layout (includes cached MSE fiber duration)
    let quickDur = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 0;
    if (!quickDur && window.player && (!window.player.video || window.player.video === video)) {
      if (Number.isFinite(window.player.duration) && window.player.duration > 0) {
        quickDur = window.player.duration;
      }
    }
    if (!quickDur && trackedTrueDuration > 0) {
      quickDur = trackedTrueDuration;
    }

    const now = Date.now();
    const maxSec = Number(v2.getPref('autoNextMaxSec')) || 0;
    const hitMaxSec =
      maxSec > 0 &&
      ct >= maxSec &&
      (quickDur <= 0 || quickDur > maxSec) &&
      !stayOnLongSlideKeys.has(currentTrackedKey) &&
      maxSecTriggeredKey !== currentTrackedKey &&
      now - lastMaxSecEvalAt >= 900;
    const nearEnd = quickDur >= 1.5 && ct >= quickDur - 0.5;
    const wrapped = now - lastSeekingAt >= 1200 && prevLast >= 1.5 && ct <= 1.5 && prevLast - ct >= 1.0;

    if (hitMaxSec || nearEnd || wrapped) {
      if (hitMaxSec) lastMaxSecEvalAt = now;
      evaluateAutoNext('timeupdate', video);
      return;
    }

    if (ct > trackedMaxTime) trackedMaxTime = ct;
    trackedLastTime = ct;
  }

  function onDocumentEnded(e) {
    const video = e.target;
    if (!(video instanceof HTMLVideoElement)) return;
    if (!v2.getPref('autoNextFeed')) return;
    if (isInsideModal(video)) return;
    evaluateAutoNext('ended', video);
  }

  function onVideoResetEvent(e) {
    const video = e.target;
    if (video === currentTrackedVideo) {
      trackedMaxTime = 0;
      trackedLastTime = 0;
    }
  }

  function onVideoSeekingEvent(e) {
    const video = e.target;
    if (!(video instanceof HTMLVideoElement) || isInsideModal(video)) return;
    lastSeekingAt = Date.now();
    if (video === currentTrackedVideo) {
      trackedLastTime = Number.isFinite(video.currentTime) ? video.currentTime : 0;
    }
  }

  // =========================================================
  // Dock Quick Toggles & Coordination (Auto-Next / Skip Live / Skip Ads)
  // =========================================================

  function buildFallbackIconSvg(paths, size = 13) {
    const ns = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('viewBox', '0 0 16 16');
    svg.setAttribute('width', String(size));
    svg.setAttribute('height', String(size));
    svg.setAttribute('fill', 'none');
    svg.setAttribute('aria-hidden', 'true');
    for (let i = 0; i < paths.length; i++) {
      const p = document.createElementNS(ns, 'path');
      p.setAttribute('d', paths[i]);
      p.setAttribute('stroke', 'currentColor');
      p.setAttribute('stroke-width', '1.45');
      p.setAttribute('stroke-linecap', 'round');
      p.setAttribute('stroke-linejoin', 'round');
      svg.appendChild(p);
    }
    return svg;
  }

  function resolveDockIcon(name, fallbackPaths) {
    try {
      if (typeof v2.createIcon === 'function') {
        const probe = v2.createIcon(name, 13);
        const unknownProbe = v2.createIcon('__dy_unknown_icon_probe__', 13);
        if (probe && unknownProbe && probe.innerHTML !== unknownProbe.innerHTML) {
          return name;
        }
      }
    } catch (_) {}
    return buildFallbackIconSvg(fallbackPaths, 13);
  }

  function syncDockButton() {
    if (!v2.dock?.registerButton) return;
    const prefs = v2.getPrefs();
    const shouldHide = isImModalOpen() || !getMainSlideList();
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
        icon: resolveDockIcon('skip', ['M3 4.5 8.5 8 3 11.5v-7Z', 'M10.5 4.5v7']),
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
        icon: resolveDockIcon('live', [
          'M2.6 5.4h10.8a1 1 0 0 1 1 1v5.6a1 1 0 0 1-1 1H2.6a1 1 0 0 1-1-1V6.4a1 1 0 0 1 1-1Z',
          'M5.4 3 8 5.4 10.6 3',
          'M5.4 9.2h5.2',
        ]),
        label: '跳直播',
        title: '刷推荐流自动跳过直播间（点击开关）',
        order: 250,
        group: 'feed',
        zone: 'bottom',
        active: skipLiveOn,
        accent: 'amber',
        hidden: shouldHide,
        onClick: () => {
          const cur = !!v2.getPref('skipLive');
          const next = !cur;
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
        icon: resolveDockIcon('ad', [
          'M8 2.2 13.2 4.3v3.5c0 3.1-2.2 5.3-5.2 6-3-.7-5.2-2.9-5.2-6V4.3L8 2.2Z',
          'M5.6 5.6 10.4 10.4',
        ]),
        label: '跳广告',
        title: '刷推荐流自动跳过广告与推广（点击开关）',
        order: 260,
        group: 'feed',
        zone: 'bottom',
        active: skipAdsOn,
        accent: 'amber',
        hidden: shouldHide,
        onClick: () => {
          const cur = !!v2.getPref('skipAds');
          const next = !cur;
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
  // Inspection Scheduler & Observers
  // =========================================================

  function runInspect() {
    syncDockButton();
    if (isImModalOpen()) {
      resetVideoTracker('', null);
      return;
    }
    const slideInfo = getActiveFeedSlide();
    syncTrackerToActiveSlide(slideInfo);
    if (slideInfo) {
      evaluateSkipOnSlide(slideInfo);
    }
  }

  function scheduleInspect(delayMs = SKIP_SETTLE_DELAY_MS) {
    clearTimeout(inspectTimer);
    inspectTimer = setTimeout(() => {
      inspectTimer = 0;
      runInspect();
    }, delayMs);
  }

  function onPointerOver(e) {
    // Ignore synthetic/untrusted pointerover (e.g. F5 Quick Forward hover trigger on share button)
    if (!e.isTrusted) return;
    const t = e.target;
    if (!(t instanceof Element)) {
      clearHoverOverlay();
      return;
    }
    const overlayMatch = v2.isInsideCompanionUi(t)
      ? t
      : t.closest(
          '[data-inuser], xg-controls, .douyin-player-controls-inner, [data-e2e="video-player-share"], [data-e2e="im-dialog"]'
        );
    isHoveringOverlay = !!overlayMatch;
    lastHoveredOverlayEl = overlayMatch || null;
  }

  function onPointerOut(e) {
    if (!e.isTrusted) return;
    if (!e.relatedTarget) {
      clearHoverOverlay();
    }
  }

  function onKeyDownManualNav(e) {
    if (!e.isTrusted || v2.isTypingElement() || isImModalOpen()) return;
    // If user manually presses ArrowUp right after auto-skip(s), suppress recently skipped slides too
    if (e.key === 'ArrowUp' && !e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey) {
      const now = Date.now();
      const hasRecent = recentSkippedKeys.some((item) => now - item.at < 15000);
      if (hasRecent) {
        for (let i = 0; i < recentSkippedKeys.length; i++) {
          if (now - recentSkippedKeys[i].at < 15000) {
            suppressSlideKey(recentSkippedKeys[i].key);
          }
        }
        undoGraceUntil = now + 1400;
        pendingUndoRecordSlide = true;
        setTimeout(() => {
          if (!pendingUndoRecordSlide) return;
          pendingUndoRecordSlide = false;
          const landed = getActiveFeedSlide();
          if (landed?.slideKey) suppressSlideKey(landed.slideKey);
        }, 360);
      }
    }
  }

  function startObservers() {
    document.addEventListener('timeupdate', onDocumentTimeUpdate, true);
    document.addEventListener('ended', onDocumentEnded, true);
    document.addEventListener('seeking', onVideoSeekingEvent, true);
    document.addEventListener('seeked', onVideoSeekingEvent, true);
    document.addEventListener('emptied', onVideoResetEvent, true);
    document.addEventListener('loadstart', onVideoResetEvent, true);
    document.addEventListener(
      'play',
      (e) => {
        if (e.target instanceof HTMLVideoElement && !isInsideModal(e.target)) {
          scheduleInspect(160);
        }
      },
      true
    );
    document.addEventListener('pointerover', onPointerOver, { passive: true, capture: true });
    document.addEventListener('pointerout', onPointerOut, { passive: true, capture: true });
    document.documentElement?.addEventListener('pointerleave', clearHoverOverlay, { passive: true });
    window.addEventListener('blur', clearHoverOverlay);
    document.addEventListener('keydown', onKeyDownManualNav, true);
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) clearHoverOverlay();
      else scheduleInspect(240);
    });

    v2.onPrefChange((_prefs, changedKeys) => {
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

    rootObserver = new MutationObserver((mutations) => {
      let relevant = false;
      for (let i = 0; i < mutations.length; i++) {
        const m = mutations[i];
        const target = m.target;
        if (target instanceof Element && v2.isInsideCompanionUi(target)) continue;
        if (m.type === 'attributes') {
          relevant = true;
          break;
        }
        if (m.addedNodes.length > 0 || m.removedNodes.length > 0) {
          for (let j = 0; j < m.addedNodes.length; j++) {
            const n = m.addedNodes[j];
            if (n.nodeType === 1 && n.childElementCount > 0 && !v2.isInsideCompanionUi(n)) {
              relevant = true;
              break;
            }
          }
          if (relevant) break;
          for (let j = 0; j < m.removedNodes.length; j++) {
            const n = m.removedNodes[j];
            if (n.nodeType === 1 && n.childElementCount > 0 && !v2.isInsideCompanionUi(n)) {
              relevant = true;
              break;
            }
          }
          if (relevant) break;
        }
      }
      if (relevant) {
        scheduleInspect(SKIP_SETTLE_DELAY_MS);
      }
    });

    const attachBodyObserver = () => {
      if (!document.body) return;
      rootObserver.observe(document.body, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ['data-e2e', 'data-e2e-vid', 'data-active', 'data-e2e-state'],
      });
      syncDockButton();
      scheduleInspect(250);
    };

    if (document.body) attachBodyObserver();
    else document.addEventListener('DOMContentLoaded', attachBodyObserver, { once: true });

    // Low-frequency heartbeat catches SPA transitions or silent React fiber index updates
    heartbeatTimer = setInterval(() => {
      if (document.hidden) return;
      syncDockButton();
      const prefs = v2.getPrefs();
      if (!prefs.skipLive && !prefs.skipAds && !prefs.autoNextFeed) return;
      if (isImModalOpen()) return;
      const slideInfo = getActiveFeedSlide();
      syncTrackerToActiveSlide(slideInfo);
      if (slideInfo && (prefs.skipLive || prefs.skipAds)) {
        evaluateSkipOnSlide(slideInfo);
      }
    }, 950);
  }

  // =========================================================
  // Diagnostic & Public API (`API.v2.feedEnhance`)
  // =========================================================

  function inspectCurrentSlide() {
    const modalOpen = isImModalOpen();
    const slideInfo = modalOpen ? null : getActiveFeedSlide();
    const live = detectLiveSlide(slideInfo);
    const ad = detectAdSlide(slideInfo);
    const trueDuration = slideInfo ? getTrueDuration(slideInfo.videoEl, slideInfo.slideData) : 0;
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
      commentDrawerOpen: isCommentDrawerOpen(),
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
