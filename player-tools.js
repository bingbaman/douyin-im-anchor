(() => {
  'use strict';

  const API = (window.__DY_IM_ANCHOR_V1__ = window.__DY_IM_ANCHOR_V1__ || {});
  const v2 = API.v2 || window.__DY_CHAT_COMPANION_V2__;
  if (!v2 || v2.playerTools) return;

  // =========================================================
  // Constants & State
  // =========================================================

  const AWEME_ID_RE = /^\d{15,22}$/;
  const VIDEO_CLASS_ID_RE = /\bvideo_(\d{15,22})\b/;
  const CLARITY_ID_RE = /playclarity-setting-unique-(\d{15,22})-/;

  const QUALITY_RANK = {
    '4k': 2160,
    '1080p': 1080,
    '720p': 720,
    '540p': 540,
  };

  const MOUSE_HOLD_DELAY_MS = 220;
  const KEY_HOLD_DELAY_MS = 240;
  const FRAME_STEP_SEC = 1 / 30;
  const MICRO_SCRUB_SEC = 5;
  const VOLUME_STEP = 0.05;
  const SPEED_CYCLE_STEPS = [1.0, 1.25, 1.5, 2.0];

  let cachedFiberKey = '';

  // Feature 4 & Quick-Speed Dock state
  let captureDockRegistered = false;
  let lastCaptureDockHidden = null;
  let speedDockRegistered = false;
  const lastSpeedDockState = {
    hidden: null,
    label: '',
    active: null,
    title: '',
  };

  // Feature 8 state
  let lastAppliedSlideSig = '';
  let lastSlideChangeAt = 0;
  let isApplyingSpeed = false;
  let lastProgrammaticSpeedAt = 0;
  let isApplyingClearScreen = false;
  let isApplyingDanmaku = false;
  let lastSpeedMenuClickAt = 0;
  const appliedSpeedClickSet = new Set(); // `${sig}|${rate}`
  const appliedClearSet = new Set(); // `${sig}|${on}`
  const appliedDanmakuSet = new Set(); // `${sig}|${on}`
  const appliedQualityMap = new Map(); // sig -> prefQuality
  const speedReapplyCounts = new Map(); // sig -> count

  // Tab visibility state
  let autoPausedVideo = null;
  let lastPlayingVideo = null;
  let lastPlayingAt = 0;
  let bgKeepVideo = null;
  let bgKeepUntil = 0;
  let bgKeepAttempts = 0;
  let bgKeepTimers = [];

  // Feature 9: Hold-speed state
  const holdState = {
    active: false,
    trigger: '', // 'mouse' | 'key' | 'api'
    keyCode: '',
    video: null,
    preRate: 1.0,
    activeRate: 2.0,
  };
  let mouseHoldTimer = 0;
  let mouseDownPos = null;
  let mouseHoldVideo = null;
  let suppressContextMenuUntil = 0;

  let keyHoldTimer = 0;
  let keyHoldCode = '';
  let keyHoldVideo = null;

  // Observers
  let syncTimer = 0;
  let heartbeatTimer = 0;
  let domObserver = null;

  // =========================================================
  // React Fiber, Active Video & True Duration Helpers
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

  function isIgnoredVideo(video) {
    if (!video || !video.isConnected) return true;
    if (video.closest('.__pre_create_player__, .LivePlayer_PreCreatePlayer, .hideXgVideo')) return true;
    if (video.closest('.dy-im-float-win, .dy-cc-settings-drawer')) return true;
    return false;
  }

  function isVisibleVideo(video, minSize = 100) {
    if (isIgnoredVideo(video)) return false;
    try {
      const r = video.getBoundingClientRect();
      if (r.width < minSize || r.height < minSize) return false;
      const vw = window.innerWidth || 1280;
      const vh = window.innerHeight || 720;
      if (r.bottom <= 40 || r.top >= vh - 40 || r.right <= 20 || r.left >= vw - 20) return false;
      const cs = getComputedStyle(video);
      if (cs.display === 'none' || cs.visibility === 'hidden' || parseFloat(cs.opacity) < 0.05) return false;
      return true;
    } catch (_) {
      return false;
    }
  }

  function findFiberItemFromNode(node) {
    if (!node) return null;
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
      for (let step = 0; step < 24 && f; step++, f = f.return) {
        const p = f.memoizedProps;
        if (!p || typeof p !== 'object') continue;
        const cand = p.item || p.slideData || p.awemeInfo || p.awemeDetail || p.data;
        if (
          cand &&
          typeof cand === 'object' &&
          ('awemeId' in cand || 'aweme_id' in cand || 'video' in cand)
        ) {
          return cand;
        }
      }
    }
    return null;
  }

  function extractAwemeIdForVideo(video, isModal, slideRoot) {
    // 1. URL modal_id first when inside IM video modal
    if (isModal) {
      const fromUrl = v2.extractAwemeIdFromUrl(window.location.href);
      if (isValidAwemeId(fromUrl)) return fromUrl;
    }

    // 2. Active slide DOM attributes & classes
    const scope = slideRoot || video?.closest('[data-e2e="feed-active-video"], [data-e2e="feed-item"], [data-e2e="modal-video-container"]');
    if (scope && scope.isConnected) {
      const vidHolder = scope.matches?.('[data-e2e-vid]')
        ? scope
        : scope.querySelector('[data-e2e="feed-active-video"][data-e2e-vid], [data-e2e-vid]');
      if (vidHolder) {
        const val = vidHolder.getAttribute('data-e2e-vid');
        if (isValidAwemeId(val)) return val.trim();
      }
      const infoHolder = scope.querySelector('[data-e2e="video-info"][data-e2e-aweme-id], [data-aweme-id]');
      if (infoHolder) {
        const val = infoHolder.getAttribute('data-e2e-aweme-id') || infoHolder.getAttribute('data-aweme-id');
        if (isValidAwemeId(val)) return val.trim();
      }
      const clsNode = scope.matches?.('[class*="video_"]')
        ? scope
        : scope.querySelector('#sliderVideo, .basePlayerContainer, [class*="video_"]');
      if (clsNode && typeof clsNode.className === 'string') {
        const m = clsNode.className.match(VIDEO_CLASS_ID_RE);
        if (m && isValidAwemeId(m[1])) return m[1];
      }
      const clarityNode = scope.querySelector('[class*="playclarity-setting-unique-"]');
      if (clarityNode && typeof clarityNode.className === 'string') {
        const m = clarityNode.className.match(CLARITY_ID_RE);
        if (m && isValidAwemeId(m[1])) return m[1];
      }
    }

    // 3. React fiber walk
    const fiberItem = findFiberItemFromNode(video || scope);
    if (fiberItem) {
      const id = fiberItem.awemeId || fiberItem.aweme_id || fiberItem.itemId || fiberItem.item_id;
      if (isValidAwemeId(id)) return String(id).trim();
    }

    // 4. Shared v2 extractor / URL fallback
    const fallback = v2.extractAwemeId(video);
    return isValidAwemeId(fallback) ? fallback : null;
  }

  function buildVideoContext(video, isModal) {
    const rect = video.getBoundingClientRect();
    const slideRoot =
      video.closest('[data-e2e="feed-active-video"]') ||
      video.closest('[data-e2e="feed-item"]') ||
      video.closest('[data-e2e="modal-video-container"], .modalPlayer') ||
      video.closest('.xgplayer, .douyin-player') ||
      video.parentElement;
    const outerRoot =
      video.closest('[data-e2e="feed-item"], [data-e2e="modal-video-container"], .modalPlayer, .basePlayerContainer') ||
      slideRoot;
    const playerRoot =
      video.closest('.xgplayer, .douyin-player, [data-e2e="feed-active-video"]') ||
      slideRoot;
    const awemeId = extractAwemeIdForVideo(video, isModal, slideRoot);
    return {
      video,
      rect,
      isModal,
      slideRoot,
      outerRoot,
      playerRoot,
      awemeId,
      sig: `${isModal ? 'm:' : 'f:'}${awemeId || video.currentSrc || video.src || 'anon'}`,
    };
  }

  function getActiveVideoContext() {
    // 1. IM Video Modal FIRST (background feed video stays mounted behind modal!)
    const modal = document.querySelector('[data-e2e="modal-video-container"], .modalPlayer');
    if (modal && modal.isConnected) {
      const mr = modal.getBoundingClientRect();
      let modalVisible = mr.width > 50 && mr.height > 50;
      if (modalVisible) {
        try {
          const cs = getComputedStyle(modal);
          if (cs.display === 'none' || cs.visibility === 'hidden' || parseFloat(cs.opacity) < 0.02) {
            modalVisible = false;
          }
        } catch (_) {}
      }
      if (modalVisible) {
        const modalVids = modal.querySelectorAll('[data-e2e="feed-active-video"] video, video');
        for (let i = 0; i < modalVids.length; i++) {
          if (isVisibleVideo(modalVids[i], 100)) {
            return buildVideoContext(modalVids[i], true);
          }
        }
        // Visibly open modal without a visible <video> (e.g. type: 77 photo album .hideXgVideo):
        // return null so we never leak the hidden background recommend feed video.
        return null;
      }
    }

    // 2. Main feed active slide video
    const feedVids = document.querySelectorAll('[data-e2e="feed-active-video"] video');
    for (let i = 0; i < feedVids.length; i++) {
      const v = feedVids[i];
      if (v.closest('[data-e2e="modal-video-container"], .modalPlayer')) continue;
      if (isVisibleVideo(v, 100)) {
        return buildVideoContext(v, false);
      }
    }

    // 3. Fallback (/jingxuan, /video/:id, etc.)
    const v2Ctx = v2.getActiveVideoContext();
    if (v2Ctx && v2Ctx.video && !isIgnoredVideo(v2Ctx.video) && isVisibleVideo(v2Ctx.video, 100)) {
      const isModal =
        v2Ctx.isModal || !!v2Ctx.video.closest('[data-e2e="modal-video-container"], .modalPlayer');
      return buildVideoContext(v2Ctx.video, isModal);
    }

    return null;
  }

  function getActiveVideo() {
    return getActiveVideoContext()?.video || null;
  }

  function getTrueDuration(video = null) {
    const v = video instanceof HTMLVideoElement ? video : getActiveVideo();
    if (!v) return 0;

    if (Number.isFinite(v.duration) && v.duration > 0) {
      return v.duration;
    }

    try {
      const p = window.player;
      if (p && (!p.video || p.video === v)) {
        if (Number.isFinite(p.duration) && p.duration > 0) return p.duration;
      }
    } catch (_) {}

    const fiberItem = findFiberItemFromNode(v);
    const fiberDurMs = fiberItem?.video?.duration;
    if (Number.isFinite(fiberDurMs) && fiberDurMs > 0) {
      return fiberDurMs / 1000;
    }

    try {
      if (v.seekable && v.seekable.length > 0) {
        const end = v.seekable.end(v.seekable.length - 1);
        if (Number.isFinite(end) && end > 0) return end;
      }
    } catch (_) {}

    return 0;
  }

  function formatTime(sec, withFraction = false) {
    const safe = Number.isFinite(sec) && sec > 0 ? sec : 0;
    const mins = Math.floor(safe / 60);
    const secs = Math.floor(safe % 60);
    const base = `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
    if (!withFraction) return base;
    const centis = Math.floor((safe - Math.floor(safe)) * 100);
    return `${base}.${String(centis).padStart(2, '0')}`;
  }

  function formatRate(rate) {
    const n = Math.round(Number(rate) * 100) / 100;
    return Number.isInteger(n) ? `${n}.0` : String(n);
  }

  function isMatchingWindowPlayer(video) {
    try {
      const p = window.player;
      if (!p) return false;
      if (!p.video) return true;
      return p.video === video;
    } catch (_) {
      return false;
    }
  }

  // =========================================================
  // Feature 4: One-Click Clean Frame Capture (Native Res PNG)
  // =========================================================

  function canvasToPngBlob(canvas) {
    return new Promise((resolve, reject) => {
      try {
        canvas.toBlob((blob) => {
          if (blob) resolve(blob);
          else reject(new Error('toBlob returned null'));
        }, 'image/png');
      } catch (err) {
        reject(err);
      }
    });
  }

  async function copyPngBlobToClipboard(blob) {
    if (!navigator.clipboard || typeof navigator.clipboard.write !== 'function' || typeof ClipboardItem !== 'function') {
      return { ok: false, error: new Error('Clipboard image API unavailable') };
    }
    try {
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err };
    }
  }

  function downloadBlob(blob, filename) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.style.display = 'none';
    (document.body || document.documentElement).appendChild(a);
    try {
      a.click();
    } finally {
      a.remove();
      setTimeout(() => {
        try {
          URL.revokeObjectURL(url);
        } catch (_) {}
      }, 2000);
    }
  }

  function watchToastRemovalAndRevoke(toastEl, objectUrl) {
    if (!objectUrl) return;
    let revoked = false;
    const revoke = () => {
      if (revoked) return;
      revoked = true;
      window.removeEventListener('beforeunload', revoke);
      try {
        URL.revokeObjectURL(objectUrl);
      } catch (_) {}
    };

    const parent = toastEl?.parentElement;
    if (!toastEl || !parent) {
      setTimeout(revoke, 8000);
      return;
    }

    const obs = new MutationObserver(() => {
      if (!toastEl.isConnected) {
        obs.disconnect();
        revoke();
      }
    });
    obs.observe(parent, { childList: true });
    window.addEventListener('beforeunload', revoke, { once: true });
  }

  async function captureFrame(targetVideo = null) {
    const ctx =
      targetVideo instanceof HTMLVideoElement
        ? buildVideoContext(
            targetVideo,
            !!targetVideo.closest('[data-e2e="modal-video-container"], .modalPlayer')
          )
        : getActiveVideoContext();
    const video = ctx?.video;

    if (!video || video.readyState < 2 || video.videoWidth <= 0 || video.videoHeight <= 0) {
      v2.showHudToast('当前视频画面尚未就绪，请等待加载后再截帧', {
        id: 'dy-cc-frame-capture',
        tone: 'warn',
        duration: 2400,
      });
      return { ok: false, error: 'video_not_ready' };
    }

    const width = video.videoWidth;
    const height = video.videoHeight;
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;

    let blob = null;
    try {
      const c2d = canvas.getContext('2d');
      if (!c2d) throw new Error('2d context unavailable');
      c2d.drawImage(video, 0, 0, width, height);
      blob = await canvasToPngBlob(canvas);
    } catch (err) {
      const isSecurity = err && (err.name === 'SecurityError' || /tainted|cross-origin/i.test(String(err.message || '')));
      v2.showHudToast(
        isSecurity ? '当前视频受跨域限制，浏览器禁止导出画面' : '截帧失败，请稍后重试',
        {
          id: 'dy-cc-frame-capture',
          tone: 'warn',
          duration: 3200,
        }
      );
      return { ok: false, error: isSecurity ? 'cors_tainted' : String(err?.message || err) };
    }

    const awemePart = ctx.awemeId || 'video';
    const timeSafe = Number.isFinite(video.currentTime) ? video.currentTime : 0;
    const mmss = `${String(Math.floor(timeSafe / 60)).padStart(2, '0')}${String(Math.floor(timeSafe % 60)).padStart(2, '0')}`;
    const filename = `douyin-frame-${awemePart}-${mmss}.png`;

    const copyRes = await copyPngBlobToClipboard(blob);
    let title = '已复制高清原帧，可直接 Ctrl+V 贴进聊天';
    let tone = 'success';

    if (!copyRes.ok) {
      downloadBlob(blob, filename);
      title = '剪贴板写入受限，已自动保存高清原图';
      tone = 'warn';
    }

    const previewUrl = URL.createObjectURL(blob);
    const toastHandle = v2.showHudToast(title, {
      id: 'dy-cc-frame-capture',
      tone,
      duration: 5400,
      thumbnail: previewUrl,
      subtext: `${width}×${height} · ${formatTime(timeSafe, true)}`,
      actions: [
        {
          label: '保存原图',
          keepOpen: true,
          onClick: () => {
            downloadBlob(blob, filename);
            v2.showCornerHud(`已保存 ${filename}`, 1500, { anchorVideo: video });
          },
        },
        {
          label: '再复制',
          primary: true,
          keepOpen: true,
          onClick: async () => {
            const again = await copyPngBlobToClipboard(blob);
            v2.showCornerHud(
              again.ok ? '已重新复制到剪贴板' : '复制失败，请点击「保存原图」',
              1600,
              { anchorVideo: video, tone: again.ok ? 'default' : 'accent' }
            );
          },
        },
      ],
    });

    watchToastRemovalAndRevoke(toastHandle?.el, previewUrl);

    return {
      ok: true,
      width,
      height,
      copied: copyRes.ok,
      filename,
      blob,
    };
  }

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

  function getCurrentDisplayRate(ctx = null) {
    if (holdState.active && Number.isFinite(holdState.activeRate) && holdState.activeRate > 0) {
      return Math.round(holdState.activeRate * 100) / 100;
    }
    const video = ctx?.video || getActiveVideo();
    if (video && Number.isFinite(video.playbackRate) && video.playbackRate > 0) {
      return Math.round(video.playbackRate * 100) / 100;
    }
    if (v2.getPref('rememberSpeed')) {
      const prefRate = Number(v2.getPref('defaultSpeed'));
      if (Number.isFinite(prefRate) && prefRate > 0) {
        return Math.round(prefRate * 100) / 100;
      }
    }
    return 1.0;
  }

  function getNextCycleSpeed(curRate) {
    const r = Number.isFinite(curRate) && curRate > 0 ? curRate : 1.0;
    for (let i = 0; i < SPEED_CYCLE_STEPS.length; i++) {
      if (Math.abs(r - SPEED_CYCLE_STEPS[i]) < 0.01) {
        return SPEED_CYCLE_STEPS[(i + 1) % SPEED_CYCLE_STEPS.length];
      }
    }
    for (let i = 0; i < SPEED_CYCLE_STEPS.length; i++) {
      if (SPEED_CYCLE_STEPS[i] > r + 0.01) {
        return SPEED_CYCLE_STEPS[i];
      }
    }
    return SPEED_CYCLE_STEPS[0];
  }

  function clearSlideSpeedClickCache(sig) {
    if (!sig) return;
    const prefix = `${sig}|`;
    for (const key of appliedSpeedClickSet) {
      if (key.startsWith(prefix)) appliedSpeedClickSet.delete(key);
    }
  }

  function applySpeed(rate, opts = {}) {
    const targetRate = Math.round(Math.max(0.5, Math.min(3.0, Number(rate) || 1.0)) * 100) / 100;

    // Explicit speed change cleanly cancels any active temporary hold-to-speed without snapping back to preRate
    if (holdState.active && opts.fromHold !== true) {
      clearTimeout(mouseHoldTimer);
      mouseHoldTimer = 0;
      mouseDownPos = null;
      mouseHoldVideo = null;
      clearTimeout(keyHoldTimer);
      keyHoldTimer = 0;
      keyHoldCode = '';
      keyHoldVideo = null;
      holdState.active = false;
      holdState.trigger = '';
      holdState.keyCode = '';
      holdState.video = null;
      v2.hideCornerHud?.();
    }

    const activeCtx = opts.ctx || getActiveVideoContext();
    const video = activeCtx?.video || null;

    if (video && video.isConnected) {
      isApplyingSpeed = true;
      lastProgrammaticSpeedAt = Date.now();
      lastSpeedMenuClickAt = Date.now();
      try {
        if (Math.abs(video.playbackRate - targetRate) > 0.01) {
          video.playbackRate = targetRate;
        }
        if (isMatchingWindowPlayer(video)) {
          try {
            if (Math.abs((window.player.playbackRate || 1) - targetRate) > 0.01) {
              window.player.playbackRate = targetRate;
            }
          } catch (_) {}
        }

        if (activeCtx.playerRoot) {
          clearSlideSpeedClickCache(activeCtx.sig);
          const items = activeCtx.playerRoot.querySelectorAll(
            '.xgplayer-playratio-item[data-id], .douyin-player-playratio-item[data-id]'
          );
          for (let i = 0; i < items.length; i++) {
            const item = items[i];
            const val = parseFloat(item.getAttribute('data-id'));
            if (Number.isFinite(val) && Math.abs(val - targetRate) < 0.01) {
              appliedSpeedClickSet.add(`${activeCtx.sig}|${targetRate}`);
              if (!item.classList.contains('select')) {
                item.click();
              }
              break;
            }
          }
        }
      } finally {
        isApplyingSpeed = false;
      }
      if (appliedSpeedClickSet.size > 160) appliedSpeedClickSet.clear();
    }

    if (opts.persist !== false && v2.getPref('rememberSpeed')) {
      const curPref = Number(v2.getPref('defaultSpeed')) || 1.0;
      if (Math.abs(targetRate - curPref) > 0.01) {
        v2.setPref('defaultSpeed', targetRate);
      }
    }

    syncSpeedDockButton(activeCtx, targetRate);

    if (opts.showHud !== false) {
      v2.showCornerHud(`播放倍速 ${formatRate(targetRate)}x`, 1200, {
        anchorVideo: video || undefined,
      });
    }

    return { ok: !!video, rate: targetRate };
  }

  function cycleQuickSpeed() {
    const ctx = getActiveVideoContext();
    const curRate = getCurrentDisplayRate(ctx);
    const nextRate = getNextCycleSpeed(curRate);
    return applySpeed(nextRate, { ctx, persist: true, showHud: true });
  }

  function resetQuickSpeed() {
    const ctx = getActiveVideoContext();
    return applySpeed(1.0, { ctx, persist: true, showHud: true });
  }

  function getBottomDockElement() {
    try {
      const byZone = v2.dock?.getElement?.('bottom');
      if (byZone && byZone.isConnected) return byZone;
    } catch (_) {}
    const byId = document.getElementById('dy-cc-dock-bottom');
    if (byId && byId.isConnected) return byId;
    try {
      const btn = document.querySelector('.dy-cc-dock [data-dock-id="quick-speed"]');
      if (btn) {
        const host = btn.closest('.dy-cc-dock');
        if (host && host.isConnected) return host;
      }
      const fallback = v2.dock?.getElement?.();
      if (fallback && fallback.isConnected) return fallback;
    } catch (_) {}
    return null;
  }

  function ensureSpeedContextMenuBound() {
    const dockEl = getBottomDockElement();
    if (!dockEl || dockEl.dataset.dyPlayerSpeedCtxBound) return;
    dockEl.dataset.dyPlayerSpeedCtxBound = '1';
    dockEl.addEventListener('contextmenu', (e) => {
      const speedBtn =
        e.target instanceof Element ? e.target.closest('[data-dock-id="quick-speed"]') : null;
      if (speedBtn) {
        e.preventDefault();
        e.stopPropagation();
        resetQuickSpeed();
      }
    });
  }

  function syncSpeedDockButton(ctx = null, rateOverride = null) {
    if (!v2.dock?.registerButton) return;
    const activeCtx = ctx || getActiveVideoContext();
    const hasVideo = !!(activeCtx?.video && activeCtx.video.isConnected);
    const shouldHide = !hasVideo;
    const rate =
      Number.isFinite(rateOverride) && rateOverride > 0
        ? Math.round(rateOverride * 100) / 100
        : getCurrentDisplayRate(activeCtx);
    const label = `${formatRate(rate)}x`;
    const isActive = Math.abs(rate - 1.0) > 0.01;
    const title = holdState.active
      ? `临时倍速 ${label}（松手恢复）`
      : `当前倍速 ${label} · 左键切换倍速 (1.0x→1.25x→1.5x→2.0x) · 右键重置 1.0x`;

    if (!speedDockRegistered) {
      speedDockRegistered = true;
      lastSpeedDockState.hidden = shouldHide;
      lastSpeedDockState.label = label;
      lastSpeedDockState.active = isActive;
      lastSpeedDockState.title = title;
      v2.dock.registerButton({
        id: 'quick-speed',
        icon: resolveDockIcon('speed', ['M2.5 5 7 8l-4.5 3V5ZM8.5 5 13 8l-4.5 3V5Z']),
        label,
        title,
        order: 220,
        group: 'player',
        zone: 'bottom',
        active: isActive,
        accent: 'blue',
        hidden: shouldHide,
        onClick: () => cycleQuickSpeed(),
      });
      ensureSpeedContextMenuBound();
      return;
    }

    ensureSpeedContextMenuBound();
    if (
      shouldHide !== lastSpeedDockState.hidden ||
      label !== lastSpeedDockState.label ||
      isActive !== lastSpeedDockState.active ||
      title !== lastSpeedDockState.title
    ) {
      lastSpeedDockState.hidden = shouldHide;
      lastSpeedDockState.label = label;
      lastSpeedDockState.active = isActive;
      lastSpeedDockState.title = title;
      v2.dock.updateButton('quick-speed', {
        hidden: shouldHide,
        label,
        active: isActive,
        title,
      });
    }
  }

  function syncCaptureDockButton(ctx = null) {
    if (!v2.dock?.registerButton) return;
    const enabled = !!v2.getPref('frameCaptureEnabled');
    const activeCtx = ctx || getActiveVideoContext();
    const ready = !!(activeCtx?.video && activeCtx.video.readyState >= 2 && activeCtx.video.videoWidth > 0);
    const shouldHide = !enabled || !ready;

    if (!captureDockRegistered) {
      captureDockRegistered = true;
      lastCaptureDockHidden = shouldHide;
      v2.dock.registerButton({
        id: 'frame-capture',
        icon: 'camera',
        label: '截帧',
        title: '一键纯净截帧 (Alt+S)',
        order: 210,
        group: 'player',
        zone: 'bottom',
        hidden: shouldHide,
        onClick: () => captureFrame(),
      });
      return;
    }

    if (shouldHide !== lastCaptureDockHidden) {
      lastCaptureDockHidden = shouldHide;
      v2.dock.updateButton('frame-capture', { hidden: shouldHide });
    }
  }

  // =========================================================
  // Feature 8: Auto-Remember Preferences (Dual Engine)
  // =========================================================

  function applySpeedPref(ctx, force = false) {
    const prefs = v2.getPrefs();
    if (!prefs.rememberSpeed || holdState.active || !ctx?.video) return { applied: false, reason: 'skipped' };

    const targetRate = Number(prefs.defaultSpeed) || 1.0;
    const video = ctx.video;
    let changed = false;

    isApplyingSpeed = true;
    lastProgrammaticSpeedAt = Date.now();
    try {
      if (Math.abs(video.playbackRate - targetRate) > 0.01) {
        video.playbackRate = targetRate;
        changed = true;
      }
      if (isMatchingWindowPlayer(video)) {
        try {
          if (Math.abs((window.player.playbackRate || 1) - targetRate) > 0.01) {
            window.player.playbackRate = targetRate;
          }
        } catch (_) {}
      }

      // Keep Douyin's native speed badge/menu synced (once per slide+rate unless forced)
      const clickKey = `${ctx.sig}|${targetRate}`;
      if ((force || !appliedSpeedClickSet.has(clickKey)) && ctx.playerRoot) {
        const items = ctx.playerRoot.querySelectorAll(
          '.xgplayer-playratio-item[data-id], .douyin-player-playratio-item[data-id]'
        );
        for (let i = 0; i < items.length; i++) {
          const item = items[i];
          const val = parseFloat(item.getAttribute('data-id'));
          if (Number.isFinite(val) && Math.abs(val - targetRate) < 0.01) {
            appliedSpeedClickSet.add(clickKey);
            if (!item.classList.contains('select')) {
              item.click();
              changed = true;
            }
            break;
          }
        }
      }
    } finally {
      isApplyingSpeed = false;
    }

    if (appliedSpeedClickSet.size > 160) appliedSpeedClickSet.clear();
    return { applied: changed, rate: targetRate };
  }

  // Clear Screen: NEVER trust aria-checked (hardcoded "true" on Douyin!)
  function readClearScreenState(root) {
    if (!root || !root.isConnected) return null;
    const swWrap = root.querySelector(
      '.immersive-switch, .xgplayer-immersive-switch-setting, .douyin-player-immersive-switch-setting'
    );
    if (swWrap) {
      const checked = swWrap.querySelector('.xg-switch-checked, .douyin-player-switch-checked');
      if (checked) return true;
      const btn = swWrap.querySelector('button, .xg-switch, .douyin-player-switch');
      if (btn) {
        return (
          btn.classList.contains('xg-switch-checked') ||
          btn.classList.contains('douyin-player-switch-checked')
        );
      }
    }

    const hiddenArea = root.querySelector('.immersive-player-switch-on-hide-interaction-area');
    if (hiddenArea) {
      try {
        const cs = getComputedStyle(hiddenArea);
        return cs.display === 'none' || parseFloat(cs.opacity) < 0.05;
      } catch (_) {}
    }

    return null;
  }

  function readClearScreenStateForCtx(ctx) {
    if (!ctx) return { state: null, scope: null };
    let st = readClearScreenState(ctx.slideRoot);
    if (st !== null) return { state: st, scope: ctx.slideRoot };
    if (ctx.outerRoot && ctx.outerRoot !== ctx.slideRoot) {
      st = readClearScreenState(ctx.outerRoot);
      if (st !== null) return { state: st, scope: ctx.outerRoot };
    }
    return { state: null, scope: null };
  }

  function applyClearScreenPref(ctx, force = false) {
    const prefs = v2.getPrefs();
    if (!prefs.rememberClearScreen || !ctx?.slideRoot) return { applied: false, reason: 'disabled' };

    const desired = !!prefs.clearScreenOn;
    const guardKey = `${ctx.sig}|${desired}`;
    if (!force && appliedClearSet.has(guardKey)) return { applied: false, reason: 'already_checked' };

    const { state: current, scope } = readClearScreenStateForCtx(ctx);
    if (current === null || !scope) return { applied: false, reason: 'control_missing' };

    appliedClearSet.add(guardKey);
    if (appliedClearSet.size > 160) appliedClearSet.clear();
    if (current === desired) return { applied: false, state: current };

    isApplyingClearScreen = true;
    try {
      const btn = scope.querySelector(
        '.immersive-switch button, .xgplayer-immersive-switch-setting button, .douyin-player-immersive-switch-setting button'
      );
      if (btn) {
        btn.click();
      } else if (
        isMatchingWindowPlayer(ctx.video) &&
        typeof window.player?.plugins?.immersiveswitchsettingplugin?.updateImmersiveSwitch === 'function'
      ) {
        window.player.plugins.immersiveswitchsettingplugin.updateImmersiveSwitch(desired);
      }
    } catch (_) {}
    setTimeout(() => {
      isApplyingClearScreen = false;
    }, 280);

    return { applied: true, state: desired };
  }

  // Danmaku: fiber switchStatus / setSwitchStatus(0|1), fallback toggle span
  function findDanmakuController(root) {
    if (!root || !root.isConnected) return null;
    const container = root.querySelector('[data-e2e="danmaku-container"], .danmakuContainer');
    if (!container) return null;

    const firstSvg = container.querySelector('svg');
    const toggleSpan = firstSvg ? firstSvg.closest('span, button, div') || firstSvg.parentElement : null;
    const probeNodes = [toggleSpan, firstSvg, container].filter(Boolean);

    for (let i = 0; i < probeNodes.length; i++) {
      let f = getReactFiber(probeNodes[i]);
      for (let step = 0; step < 12 && f; step++, f = f.return) {
        const p = f.memoizedProps;
        if (p && typeof p.setSwitchStatus === 'function' && p.switchStatus !== undefined) {
          return {
            container,
            toggleSpan,
            status: Number(p.switchStatus) ? 1 : 0,
            setStatus: (val) => p.setSwitchStatus(val ? 1 : 0),
            method: 'fiber',
          };
        }
      }
    }

    // DOM fallback: inspect toggle SVG for active pink pill (#FE2C55)
    let domOn = null;
    if (firstSvg) {
      const html = firstSvg.outerHTML || '';
      domOn = /#fe2c55/i.test(html) ? 1 : 0;
    }
    return {
      container,
      toggleSpan,
      status: domOn,
      setStatus: null,
      method: 'dom',
    };
  }

  function findDanmakuControllerForCtx(ctx) {
    if (!ctx) return null;
    let ctrl = findDanmakuController(ctx.slideRoot);
    if ((!ctrl || ctrl.status === null) && ctx.outerRoot && ctx.outerRoot !== ctx.slideRoot) {
      ctrl = findDanmakuController(ctx.outerRoot);
    }
    return ctrl;
  }

  function applyDanmakuPref(ctx, force = false) {
    const prefs = v2.getPrefs();
    if (!prefs.rememberDanmaku || !ctx?.slideRoot) return { applied: false, reason: 'disabled' };

    const desired = prefs.danmakuOn ? 1 : 0;
    const guardKey = `${ctx.sig}|${desired}`;
    if (!force && appliedDanmakuSet.has(guardKey)) return { applied: false, reason: 'already_checked' };

    const ctrl = findDanmakuControllerForCtx(ctx);
    if (!ctrl || ctrl.status === null) return { applied: false, reason: 'control_missing' };

    appliedDanmakuSet.add(guardKey);
    if (appliedDanmakuSet.size > 160) appliedDanmakuSet.clear();
    if (ctrl.status === desired) return { applied: false, state: !!desired };

    isApplyingDanmaku = true;
    try {
      if (ctrl.setStatus) {
        ctrl.setStatus(desired);
      } else if (ctrl.toggleSpan) {
        ctrl.toggleSpan.click();
      }
    } catch (_) {}
    setTimeout(() => {
      isApplyingDanmaku = false;
    }, 280);

    return { applied: true, state: !!desired, method: ctrl.method };
  }

  // Clarity / 清晰度
  function parseClarityRank(text) {
    const t = String(text || '').trim();
    if (!t || /智能|auto/i.test(t)) return 0;
    if (/4k|2160/i.test(t)) return 2160;
    if (/2k|1440/i.test(t)) return 1440;
    if (/1080/i.test(t)) return 1080;
    if (/720/i.test(t)) return 720;
    if (/540/i.test(t)) return 540;
    if (/480/i.test(t)) return 480;
    if (/360/i.test(t)) return 360;
    return 0;
  }

  function getClarityOptions(root) {
    const scope = root || getActiveVideoContext()?.playerRoot;
    if (!scope) return [];
    const items = scope.querySelectorAll(
      '.xgplayer-playclarity-setting .gear .virtual .item, .douyin-player-playclarity-setting .gear .virtual .item'
    );
    const out = [];
    for (let i = 0; i < items.length; i++) {
      const el = items[i];
      const text = (el.textContent || '').trim();
      out.push({
        el,
        text,
        rank: parseClarityRank(text),
        selected: el.classList.contains('selected'),
      });
    }
    return out;
  }

  function applyClarityPref(ctx, force = false) {
    const prefs = v2.getPrefs();
    const pref = prefs.preferredQuality;
    if (!pref || pref === 'auto' || !ctx?.playerRoot) return { applied: false, reason: 'auto' };

    const targetRank = QUALITY_RANK[pref] || 0;
    if (!targetRank) return { applied: false, reason: 'invalid_pref' };

    const guardKey = ctx.awemeId || ctx.sig;
    if (!force && appliedQualityMap.get(guardKey) === pref) {
      return { applied: false, reason: 'already_applied' };
    }

    const options = getClarityOptions(ctx.playerRoot);
    const ranked = options.filter((o) => o.rank > 0);
    if (ranked.length === 0) return { applied: false, reason: 'menu_not_ready' };

    // Choose exact match, else highest available <= targetRank, else lowest available
    const eligible = ranked.filter((o) => o.rank <= targetRank).sort((a, b) => b.rank - a.rank);
    const chosen = eligible[0] || ranked.slice().sort((a, b) => a.rank - b.rank)[0];
    if (!chosen) return { applied: false, reason: 'no_match' };

    appliedQualityMap.set(guardKey, pref);
    if (appliedQualityMap.size > 160) {
      const oldest = appliedQualityMap.keys().next().value;
      if (oldest) appliedQualityMap.delete(oldest);
    }

    if (chosen.selected) {
      return { applied: false, selected: chosen.text };
    }

    try {
      chosen.el.click();
      return { applied: true, selected: chosen.text };
    } catch (_) {
      return { applied: false, reason: 'click_failed' };
    }
  }

  function applyAllPrefs(opts = {}) {
    const forceAll = !!opts.force;
    const ctx = getActiveVideoContext();
    syncCaptureDockButton(ctx);
    if (!ctx) {
      syncSpeedDockButton(null);
      return { ok: false, reason: 'no_active_video' };
    }

    if (ctx.sig !== lastAppliedSlideSig) {
      lastAppliedSlideSig = ctx.sig;
      lastSlideChangeAt = Date.now();
    }

    const speed = applySpeedPref(ctx, forceAll || !!opts.forceSpeed);
    syncSpeedDockButton(ctx);

    return {
      ok: true,
      awemeId: ctx.awemeId,
      sig: ctx.sig,
      speed,
      clearScreen: applyClearScreenPref(ctx, forceAll || !!opts.forceClear),
      danmaku: applyDanmakuPref(ctx, forceAll || !!opts.forceDanmaku),
      clarity: applyClarityPref(ctx, forceAll || !!opts.forceClarity),
    };
  }

  // Sync manual native controls back to prefs
  function onDocumentClickSyncPrefs(e) {
    const target = e.target;
    if (!(target instanceof Element)) return;

    // 1. Speed menu item click
    const speedItem = target.closest(
      '.xgplayer-playratio-item[data-id], .douyin-player-playratio-item[data-id]'
    );
    if (speedItem && !isApplyingSpeed && !holdState.active) {
      lastSpeedMenuClickAt = Date.now();
      const rate = parseFloat(speedItem.getAttribute('data-id'));
      if (Number.isFinite(rate) && rate >= 0.5 && rate <= 3.0) {
        if (v2.getPref('rememberSpeed')) {
          if (Math.abs(rate - (Number(v2.getPref('defaultSpeed')) || 1)) > 0.01) {
            v2.setPref('defaultSpeed', rate);
          }
        }
        syncSpeedDockButton(null, rate);
        setTimeout(() => syncSpeedDockButton(), 80);
      }
      return;
    }

    // 2. Clear-screen manual click
    const clearBtn = target.closest(
      '.immersive-switch, .xgplayer-immersive-switch-setting, .douyin-player-immersive-switch-setting'
    );
    if (clearBtn && !isApplyingClearScreen && v2.getPref('rememberClearScreen')) {
      setTimeout(() => {
        const ctx = getActiveVideoContext();
        const { state: st } = readClearScreenStateForCtx(ctx);
        if (ctx && typeof st === 'boolean' && st !== !!v2.getPref('clearScreenOn')) {
          appliedClearSet.add(`${ctx.sig}|${st}`);
          v2.setPref('clearScreenOn', st);
        }
      }, 150);
      return;
    }

    // 3. Danmaku toggle manual click (ignore text input inside danmaku bar)
    const dmContainer = target.closest('[data-e2e="danmaku-container"], .danmakuContainer');
    if (dmContainer && !isApplyingDanmaku && v2.getPref('rememberDanmaku') && !v2.isTypingElement(target)) {
      if (target.closest('svg, span, button')) {
        setTimeout(() => {
          const ctx = getActiveVideoContext();
          const ctrl = findDanmakuControllerForCtx(ctx);
          if (ctx && ctrl && ctrl.status !== null) {
            const nextOn = !!ctrl.status;
            if (nextOn !== !!v2.getPref('danmakuOn')) {
              appliedDanmakuSet.add(`${ctx.sig}|${ctrl.status}`);
              v2.setPref('danmakuOn', nextOn);
            }
          }
        }, 160);
      }
    }
  }

  function onDocumentRateChange(e) {
    const video = e.target;
    if (!(video instanceof HTMLVideoElement)) return;
    if (isApplyingSpeed || holdState.active) return;

    const ctx = getActiveVideoContext();
    if (!ctx || ctx.video !== video) return;

    // Always keep quick-speed pill synced even if rememberSpeed is OFF
    syncSpeedDockButton(ctx);

    if (Date.now() - lastProgrammaticSpeedAt < 250) return;

    const prefs = v2.getPrefs();
    if (!prefs.rememberSpeed) return;

    const targetRate = Number(prefs.defaultSpeed) || 1.0;

    // If Douyin auto-resets playbackRate back to 1.0 on player/MSE init (not a user speed menu click),
    // re-apply the remembered speed cleanly (bounded per slide).
    if (
      Math.abs(video.playbackRate - 1.0) < 0.01 &&
      Math.abs(targetRate - 1.0) > 0.01 &&
      Date.now() - lastSpeedMenuClickAt > 500
    ) {
      const tries = speedReapplyCounts.get(ctx.sig) || 0;
      if (tries < 4) {
        speedReapplyCounts.set(ctx.sig, tries + 1);
        if (speedReapplyCounts.size > 160) speedReapplyCounts.clear();
        setTimeout(() => {
          if (!holdState.active) {
            applySpeedPref(ctx, false);
            syncSpeedDockButton(ctx);
          }
        }, 40);
      }
    }
  }

  // Tab Visibility Modes ('native' | 'autoPause' | 'bgPlay')
  function clearBgKeepTimers() {
    for (let i = 0; i < bgKeepTimers.length; i++) {
      clearTimeout(bgKeepTimers[i]);
    }
    bgKeepTimers = [];
  }

  function tryResumeBgVideo() {
    if (!document.hidden || !bgKeepVideo || !bgKeepVideo.isConnected) return;
    if (Date.now() > bgKeepUntil || bgKeepAttempts >= 3) return;
    if (bgKeepVideo.paused && !bgKeepVideo.ended) {
      bgKeepAttempts += 1;
      bgKeepVideo.play().catch(() => {});
    }
  }

  function onTrackLastPlaying(e) {
    const video = e.target;
    if (!(video instanceof HTMLVideoElement)) return;
    if (document.hidden || video.paused || video.ended) return;
    if (video !== lastPlayingVideo && isIgnoredVideo(video)) return;
    lastPlayingVideo = video;
    lastPlayingAt = Date.now();
  }

  function onTrackVideoEnded(e) {
    if (e.target === lastPlayingVideo) {
      lastPlayingVideo = null;
      lastPlayingAt = 0;
    }
  }

  function onDocumentPauseForBgPlay(e) {
    const video = e.target;
    if (!(video instanceof HTMLVideoElement)) return;
    if (!document.hidden) {
      if (video === lastPlayingVideo) {
        lastPlayingVideo = null;
        lastPlayingAt = 0;
      }
      return;
    }
    if (v2.getPref('tabVisibilityMode') !== 'bgPlay') return;
    if (video === bgKeepVideo && Date.now() <= bgKeepUntil) {
      setTimeout(tryResumeBgVideo, 35);
    }
  }

  function onVisibilityChange() {
    // Always stop hold-speed cleanly on tab switch (leak-proof!)
    cancelAllHoldTimersAndStop();

    const mode = v2.getPref('tabVisibilityMode') || 'native';
    if (mode === 'native') {
      autoPausedVideo = null;
      bgKeepVideo = null;
      clearBgKeepTimers();
      return;
    }

    if (document.hidden) {
      const activeVideo = getActiveVideo();
      if (mode === 'autoPause') {
        if (activeVideo && !activeVideo.paused && !activeVideo.ended) {
          autoPausedVideo = activeVideo;
          try {
            activeVideo.pause();
          } catch (_) {}
        } else {
          autoPausedVideo = null;
        }
      } else if (mode === 'bgPlay') {
        clearBgKeepTimers();
        const video =
          activeVideo || (lastPlayingVideo && lastPlayingVideo.isConnected ? lastPlayingVideo : null);
        // Douyin's own visibilitychange handler may run before ours (document_idle) and pause
        // synchronously, so also check lastPlayingVideo within the recent playback window.
        const wasPlaying =
          !!video &&
          !video.ended &&
          (!video.paused || (lastPlayingVideo === video && Date.now() - lastPlayingAt < 3000));
        if (wasPlaying) {
          bgKeepVideo = video;
          bgKeepUntil = Date.now() + 1000;
          bgKeepAttempts = 0;
          if (video.paused) {
            tryResumeBgVideo();
          }
          bgKeepTimers.push(setTimeout(tryResumeBgVideo, 140));
          bgKeepTimers.push(setTimeout(tryResumeBgVideo, 420));
          bgKeepTimers.push(setTimeout(tryResumeBgVideo, 800));
        } else {
          bgKeepVideo = null;
        }
      }
    } else {
      clearBgKeepTimers();
      bgKeepVideo = null;
      bgKeepUntil = 0;

      if (mode === 'autoPause' && autoPausedVideo) {
        const v = autoPausedVideo;
        autoPausedVideo = null;
        if (v.isConnected && v.paused && !v.ended) {
          const active = getActiveVideo();
          if (!active || active === v) {
            v.play().catch(() => {});
          }
        }
      }
    }
  }

  // =========================================================
  // Feature 9: Hold-to-Speed, Wheel Volume & Frame Step / Micro-Scrub
  // =========================================================

  function startHoldSpeed(targetVideo = null, customRate = null, trigger = 'api') {
    const video = targetVideo instanceof HTMLVideoElement ? targetVideo : getActiveVideo();
    if (!video || !video.isConnected) return { ok: false, reason: 'no_video' };

    const rate = Number(customRate || v2.getPref('holdSpeedRate')) || 2.0;

    if (!holdState.active) {
      holdState.preRate = Number.isFinite(video.playbackRate) && video.playbackRate > 0 ? video.playbackRate : 1.0;
    }
    holdState.active = true;
    holdState.trigger = trigger;
    holdState.video = video;
    holdState.activeRate = rate;

    isApplyingSpeed = true;
    lastProgrammaticSpeedAt = Date.now();
    try {
      video.playbackRate = rate;
      if (isMatchingWindowPlayer(video)) {
        try {
          window.player.playbackRate = rate;
        } catch (_) {}
      }
    } finally {
      isApplyingSpeed = false;
    }

    v2.showCornerHud(`${formatRate(rate)}x ⏩ 长按倍速中`, 0, {
      persistent: true,
      tone: 'accent',
      anchorVideo: video,
    });
    syncSpeedDockButton(null, rate);

    return { ok: true, preRate: holdState.preRate, activeRate: rate };
  }

  function stopHoldSpeed() {
    if (!holdState.active) return { ok: false, restoredRate: null };

    const video = holdState.video;
    const restoredRate = holdState.preRate;

    holdState.active = false;
    holdState.trigger = '';
    holdState.keyCode = '';
    holdState.video = null;

    if (video && video.isConnected) {
      isApplyingSpeed = true;
      lastProgrammaticSpeedAt = Date.now();
      try {
        video.playbackRate = restoredRate;
        if (isMatchingWindowPlayer(video)) {
          try {
            window.player.playbackRate = restoredRate;
          } catch (_) {}
        }
      } finally {
        isApplyingSpeed = false;
      }
    }

    v2.hideCornerHud();
    syncSpeedDockButton(null, restoredRate);
    return { ok: true, restoredRate };
  }

  function cancelAllHoldTimersAndStop() {
    clearTimeout(mouseHoldTimer);
    mouseHoldTimer = 0;
    mouseDownPos = null;
    mouseHoldVideo = null;

    clearTimeout(keyHoldTimer);
    keyHoldTimer = 0;
    keyHoldCode = '';
    keyHoldVideo = null;

    if (holdState.active) {
      stopHoldSpeed();
    }
  }

  function isOnVideoCanvas(target, clientX, clientY, video) {
    if (!video || !video.isConnected) return false;
    if (target instanceof Element) {
      if (v2.isInsideCompanionUi(target)) return false;
      if (
        target.closest(
          'xg-controls, .xgplayer-controls, .douyin-player-controls, .douyin-player-controls-inner, [data-e2e="danmaku-container"], [data-e2e="im-dialog"], .messageMessageListlist, #videoSideCard, [data-e2e="comment-list"], [data-inuser], [data-e2e="video-info"], [data-e2e="douyin-navigation"], header, button, a, input, textarea, [contenteditable="true"]'
        )
      ) {
        return false;
      }
    }
    const r = video.getBoundingClientRect();
    return clientX >= r.left && clientX <= r.right && clientY >= r.top && clientY <= r.bottom;
  }

  function onPointerDownRightHold(e) {
    if (e.button !== 2) return;
    if (!v2.getPref('holdSpeedEnabled') || v2.isSettingsOpen()) return;

    const video = getActiveVideo();
    if (!video || video.paused || video.ended) return;
    if (!isOnVideoCanvas(e.target, e.clientX, e.clientY, video)) return;

    clearTimeout(mouseHoldTimer);
    mouseDownPos = { x: e.clientX, y: e.clientY };
    mouseHoldVideo = video;

    mouseHoldTimer = setTimeout(() => {
      mouseHoldTimer = 0;
      if (!mouseHoldVideo || !mouseHoldVideo.isConnected || mouseHoldVideo.paused) return;
      suppressContextMenuUntil = Date.now() + 8000;
      startHoldSpeed(mouseHoldVideo, null, 'mouse');
    }, MOUSE_HOLD_DELAY_MS);
  }

  function onPointerMoveRightHold(e) {
    // Leak-proof recovery if user released right mouse button outside the browser window
    if (holdState.active && holdState.trigger === 'mouse' && (e.buttons & 2) === 0) {
      stopHoldSpeed();
      return;
    }
    if (!mouseHoldTimer || !mouseDownPos) return;
    const dx = e.clientX - mouseDownPos.x;
    const dy = e.clientY - mouseDownPos.y;
    if (Math.hypot(dx, dy) > 24) {
      clearTimeout(mouseHoldTimer);
      mouseHoldTimer = 0;
      mouseDownPos = null;
      mouseHoldVideo = null;
    }
  }

  function onPointerUpRightHold(e) {
    if (e.button !== 2 && !holdState.active) return;
    clearTimeout(mouseHoldTimer);
    mouseHoldTimer = 0;
    mouseDownPos = null;
    mouseHoldVideo = null;

    if (holdState.active && holdState.trigger === 'mouse') {
      // Suppress the contextmenu event that Windows fires right on right-button release
      suppressContextMenuUntil = Date.now() + 450;
      stopHoldSpeed();
    }
  }

  function onContextMenuGuard(e) {
    if ((holdState.active && holdState.trigger === 'mouse') || Date.now() < suppressContextMenuUntil) {
      e.preventDefault();
      e.stopPropagation();
      if (!holdState.active) suppressContextMenuUntil = 0;
    }
  }

  // Wheel volume adjustment
  function adjustVolume(delta, targetVideo = null) {
    const video = targetVideo instanceof HTMLVideoElement ? targetVideo : getActiveVideo();
    if (!video || !video.isConnected) return null;

    const base = video.muted && video.volume > 0 ? 0 : Number.isFinite(video.volume) ? video.volume : 0.5;
    const next = Math.round(Math.max(0, Math.min(1, base + delta)) * 100) / 100;

    video.volume = next;
    video.muted = next === 0;

    if (isMatchingWindowPlayer(video)) {
      try {
        window.player.volume = next;
        window.player.muted = next === 0;
      } catch (_) {}
    }

    try {
      localStorage.setItem('player_volume', String(next));
      localStorage.setItem('player_is_mute', next === 0 ? 'true' : 'false');
    } catch (_) {}

    const pct = Math.round(next * 100);
    v2.showCornerHud(pct === 0 ? '静音 0%' : `音量 ${pct}%`, 1100, { anchorVideo: video });
    return next;
  }

  function onWheelVolume(e) {
    if (!v2.getPref('wheelVolumeEnabled')) return;
    if (v2.isSettingsOpen()) return;

    const target = e.target;
    if (target instanceof Element) {
      if (v2.isInsideCompanionUi(target)) return;
      if (
        target.closest(
          '[data-e2e="im-dialog"], .messageMessageListlist, #videoSideCard, [data-e2e="comment-list"], [data-inuser], [data-e2e="douyin-navigation"]'
        )
      ) {
        return;
      }
    }

    const video = getActiveVideo();
    if (!video || !video.isConnected) return;
    const r = video.getBoundingClientRect();
    if (r.width < 120 || r.height < 120) return;

    const inRect = e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom;
    const onVolumeControls =
      target instanceof Element &&
      !!target.closest('.xgplayer-volume, .douyin-player-volume, xg-controls, .douyin-player-controls-inner');

    if (!inRect && !onVolumeControls) return;

    const relX = (e.clientX - r.left) / r.width;
    const isModifier = e.altKey || e.shiftKey;
    const isLeftEdge = relX <= 0.25;
    const isRightEdge =
      relX >= 0.78 &&
      !(target instanceof Element && target.closest('[data-e2e="video-player-share"], [data-e2e="feed-comment-icon"], button'));

    if (!isModifier && !onVolumeControls && !isLeftEdge && !isRightEdge) return;
    if (Math.abs(e.deltaY) < 1) return;

    e.preventDefault();
    e.stopPropagation();

    const dir = e.deltaY < 0 ? 1 : -1;
    adjustVolume(dir * VOLUME_STEP, video);
  }

  // Frame stepping & ±5s micro-scrub
  function stepFrame(deltaFrames = 1, targetVideo = null) {
    const video = targetVideo instanceof HTMLVideoElement ? targetVideo : getActiveVideo();
    if (!video || !video.isConnected) return null;

    if (!video.paused) {
      try {
        video.pause();
      } catch (_) {}
    }

    const dur = getTrueDuration(video);
    const cur = Number.isFinite(video.currentTime) ? video.currentTime : 0;
    const rawNext = cur + deltaFrames * FRAME_STEP_SEC;
    const next = Math.max(0, dur > 0 ? Math.min(Math.max(0, dur - 0.01), rawNext) : Math.max(0, rawNext));

    video.currentTime = next;
    const sign = deltaFrames >= 0 ? `+${deltaFrames}f` : `${deltaFrames}f`;
    v2.showCornerHud(`逐帧 ${sign} · ${formatTime(next, true)}`, 1300, { anchorVideo: video });
    return next;
  }

  function scrubBy(deltaSec, targetVideo = null) {
    const video = targetVideo instanceof HTMLVideoElement ? targetVideo : getActiveVideo();
    if (!video || !video.isConnected) return null;

    const dur = getTrueDuration(video);
    const cur = Number.isFinite(video.currentTime) ? video.currentTime : 0;
    const rawNext = cur + deltaSec;
    const next = Math.max(0, dur > 0 ? Math.min(Math.max(0, dur - 0.05), rawNext) : Math.max(0, rawNext));

    video.currentTime = next;
    const sign = deltaSec >= 0 ? `+${deltaSec}s` : `${deltaSec}s`;
    const suffix = dur > 0 ? ` / ${formatTime(dur, false)}` : '';
    v2.showCornerHud(`${sign} · ${formatTime(next, false)}${suffix}`, 1300, { anchorVideo: video });
    return next;
  }

  // Unified Keyboard Handler (Shortcuts + Key Hold-to-Speed + Hotkey Pref Sync)
  function isHoldSpeedKeyEvent(e) {
    if (e.ctrlKey || e.altKey || e.metaKey) return false;
    if (e.code === 'Backquote') return true;
    if (e.key === '>') return true;
    if (e.code === 'ArrowRight' && !e.shiftKey) return true;
    return false;
  }

  function onGlobalKeyDown(e) {
    if (v2.isSettingsOpen() || v2.isTypingElement()) return;

    const prefs = v2.getPrefs();

    // 1. Alt+S: One-click clean frame capture
    if (
      prefs.frameCaptureEnabled &&
      e.altKey &&
      !e.ctrlKey &&
      !e.metaKey &&
      !e.shiftKey &&
      (e.code === 'KeyS' || (e.key && e.key.toLowerCase() === 's'))
    ) {
      e.preventDefault();
      e.stopPropagation();
      captureFrame();
      return;
    }

    // 2. Frame stepping (`,` / `.`) and ±5s micro-scrub (`Shift+ArrowLeft` / `Shift+ArrowRight`)
    if (prefs.frameStepEnabled && !e.ctrlKey && !e.altKey && !e.metaKey) {
      if (!e.shiftKey && (e.code === 'Comma' || e.key === ',')) {
        const video = getActiveVideo();
        if (video) {
          e.preventDefault();
          e.stopPropagation();
          stepFrame(-1, video);
          return;
        }
      }
      if (!e.shiftKey && (e.code === 'Period' || e.key === '.')) {
        const video = getActiveVideo();
        if (video) {
          e.preventDefault();
          e.stopPropagation();
          stepFrame(1, video);
          return;
        }
      }
      if (e.shiftKey && (e.code === 'ArrowLeft' || e.code === 'ArrowRight')) {
        const video = getActiveVideo();
        if (video) {
          e.preventDefault();
          e.stopPropagation();
          scrubBy(e.code === 'ArrowRight' ? MICRO_SCRUB_SEC : -MICRO_SCRUB_SEC, video);
          return;
        }
      }
    }

    // 3. Key hold-to-speed (Backquote / `>` / plain ArrowRight)
    if (prefs.holdSpeedEnabled && isHoldSpeedKeyEvent(e)) {
      const code = e.code;
      if (holdState.active && holdState.trigger === 'key' && holdState.keyCode === code) {
        e.preventDefault();
        e.stopPropagation();
        return;
      }
      if (e.repeat) {
        // Prevent Douyin repeated ArrowRight seeks while our hold timer is counting down
        if (keyHoldTimer && keyHoldCode === code) {
          e.preventDefault();
          e.stopPropagation();
        }
        return;
      }

      const video = getActiveVideo();
      if (!video || video.paused || video.ended) return;

      // For Backquote / `>`, prevent default right away; for ArrowRight let quick tap work normally
      if (code === 'Backquote' || e.key === '>') {
        e.preventDefault();
      }

      clearTimeout(keyHoldTimer);
      keyHoldCode = code;
      keyHoldVideo = video;
      keyHoldTimer = setTimeout(() => {
        keyHoldTimer = 0;
        if (!keyHoldVideo || !keyHoldVideo.isConnected || keyHoldVideo.paused) return;
        holdState.keyCode = keyHoldCode;
        startHoldSpeed(keyHoldVideo, null, 'key');
      }, KEY_HOLD_DELAY_MS);
      return;
    }

    // 4. Sync native J (clear screen) & B (danmaku) hotkeys back to remembered prefs
    if (!e.ctrlKey && !e.altKey && !e.metaKey && !e.shiftKey && !e.repeat) {
      const lower = (e.key || '').toLowerCase();
      if (lower === 'j' && prefs.rememberClearScreen && !isApplyingClearScreen) {
        setTimeout(() => {
          const ctx = getActiveVideoContext();
          const { state: st } = readClearScreenStateForCtx(ctx);
          if (ctx && typeof st === 'boolean' && st !== !!v2.getPref('clearScreenOn')) {
            appliedClearSet.add(`${ctx.sig}|${st}`);
            v2.setPref('clearScreenOn', st);
          }
        }, 160);
      } else if (lower === 'b' && prefs.rememberDanmaku && !isApplyingDanmaku) {
        setTimeout(() => {
          const ctx = getActiveVideoContext();
          const ctrl = findDanmakuControllerForCtx(ctx);
          if (ctx && ctrl && ctrl.status !== null) {
            const nextOn = !!ctrl.status;
            if (nextOn !== !!v2.getPref('danmakuOn')) {
              appliedDanmakuSet.add(`${ctx.sig}|${ctrl.status}`);
              v2.setPref('danmakuOn', nextOn);
            }
          }
        }, 180);
      }
    }
  }

  function onGlobalKeyUp(e) {
    const code = e.code;
    if (keyHoldTimer && code === keyHoldCode) {
      clearTimeout(keyHoldTimer);
      keyHoldTimer = 0;
      keyHoldCode = '';
      keyHoldVideo = null;
    }
    if (holdState.active && holdState.trigger === 'key' && (!holdState.keyCode || code === holdState.keyCode)) {
      e.preventDefault();
      e.stopPropagation();
      stopHoldSpeed();
    }
  }

  // =========================================================
  // Lifecycle & Observers
  // =========================================================

  function schedulePrefSync(delayMs = 180, opts = {}) {
    const syncOpts = typeof opts === 'boolean' ? { force: opts } : opts || {};
    clearTimeout(syncTimer);
    syncTimer = setTimeout(() => {
      syncTimer = 0;
      applyAllPrefs(syncOpts);
    }, delayMs);
  }

  function startListeners() {
    // Capture & Pref sync triggers on video media events
    for (const ev of ['loadedmetadata', 'loadeddata', 'canplay', 'playing']) {
      document.addEventListener(
        ev,
        (e) => {
          if (e.target instanceof HTMLVideoElement && !isIgnoredVideo(e.target)) {
            schedulePrefSync(140, false);
          }
        },
        true
      );
    }

    document.addEventListener('play', onTrackLastPlaying, true);
    document.addEventListener('playing', onTrackLastPlaying, true);
    document.addEventListener('timeupdate', onTrackLastPlaying, true);
    document.addEventListener('ended', onTrackVideoEnded, true);
    document.addEventListener('ratechange', onDocumentRateChange, true);
    document.addEventListener('click', onDocumentClickSyncPrefs, true);
    document.addEventListener('pause', onDocumentPauseForBgPlay, true);
    document.addEventListener('visibilitychange', onVisibilityChange);

    // Feature 9 listeners
    window.addEventListener('pointerdown', onPointerDownRightHold, true);
    window.addEventListener('pointermove', onPointerMoveRightHold, { passive: true, capture: true });
    window.addEventListener('pointerup', onPointerUpRightHold, true);
    window.addEventListener('pointercancel', cancelAllHoldTimersAndStop, true);
    window.addEventListener('contextmenu', onContextMenuGuard, true);
    window.addEventListener('wheel', onWheelVolume, { capture: true, passive: false });
    window.addEventListener('keydown', onGlobalKeyDown, true);
    window.addEventListener('keyup', onGlobalKeyUp, true);
    window.addEventListener('blur', cancelAllHoldTimersAndStop);

    // React immediately when preferences change in Settings Drawer
    v2.onPrefChange((_prefs, changedKeys) => {
      if (changedKeys.includes('frameCaptureEnabled')) {
        syncCaptureDockButton();
      }
      if (changedKeys.includes('holdSpeedEnabled') && !v2.getPref('holdSpeedEnabled')) {
        cancelAllHoldTimersAndStop();
      }
      const forceSpeed = changedKeys.includes('rememberSpeed') || changedKeys.includes('defaultSpeed');
      const forceClear = changedKeys.includes('rememberClearScreen') || changedKeys.includes('clearScreenOn');
      const forceDanmaku = changedKeys.includes('rememberDanmaku') || changedKeys.includes('danmakuOn');
      const forceClarity = changedKeys.includes('preferredQuality');
      if (forceSpeed || forceClear || forceDanmaku || forceClarity) {
        schedulePrefSync(60, { forceSpeed, forceClear, forceDanmaku, forceClarity });
      }
    });

    // Observe structural slide / modal / player changes
    domObserver = new MutationObserver((mutations) => {
      let relevant = false;
      for (let i = 0; i < mutations.length; i++) {
        const m = mutations[i];
        if (m.target instanceof Element && v2.isInsideCompanionUi(m.target)) continue;
        if (m.type === 'attributes') {
          relevant = true;
          break;
        }
        for (let j = 0; j < m.addedNodes.length; j++) {
          const n = m.addedNodes[j];
          if (n.nodeType === 1 && n.childElementCount > 0 && !v2.isInsideCompanionUi(n)) {
            relevant = true;
            break;
          }
        }
        if (relevant) break;
      }
      if (relevant) schedulePrefSync(240, false);
    });

    const attachDomObserver = () => {
      if (!document.body) return;
      domObserver.observe(document.body, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ['data-e2e', 'data-e2e-vid'],
      });
      syncCaptureDockButton();
      syncSpeedDockButton();
      schedulePrefSync(300, false);
    };

    if (document.body) attachDomObserver();
    else document.addEventListener('DOMContentLoaded', attachDomObserver, { once: true });

    // Periodic light sync for delayed clarity menus / slide changes
    heartbeatTimer = setInterval(() => {
      if (document.hidden) return;
      const ctx = getActiveVideoContext();
      syncCaptureDockButton(ctx);
      syncSpeedDockButton(ctx);
      if (ctx) {
        if (ctx.sig !== lastAppliedSlideSig) {
          applyAllPrefs({ force: false });
        } else {
          // Retry late-mounting clarity/danmaku/clear-screen controls quietly (guarded per slide)
          if (v2.getPref('preferredQuality') !== 'auto') applyClarityPref(ctx, false);
          if (v2.getPref('rememberClearScreen')) applyClearScreenPref(ctx, false);
          if (v2.getPref('rememberDanmaku')) applyDanmakuPref(ctx, false);
        }
      }
    }, 1100);
  }

  // =========================================================
  // Diagnostic & Public API (`API.v2.playerTools`)
  // =========================================================

  v2.playerTools = {
    captureFrame,
    applySpeed,
    cycleQuickSpeed,
    resetQuickSpeed,
    applyAllPrefs,
    getTrueDuration,
    stepFrame,
    scrubBy,
    adjustVolume,
    startHoldSpeed: (video = null, rate = null) => startHoldSpeed(video, rate, 'api'),
    stopHoldSpeed,
    isHoldSpeedActive: () => holdState.active,
    getActiveVideoContext,
    getClarityOptions: () => getClarityOptions().map(({ text, rank, selected }) => ({ text, rank, selected })),
  };

  startListeners();
})();
