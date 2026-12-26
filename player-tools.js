(() => {
  'use strict';

  const API = (window.__DY_IM_ANCHOR_V1__ = window.__DY_IM_ANCHOR_V1__ || {});
  const v2 = API.v2 || window.__DY_CHAT_COMPANION_V2__;
  if (!v2 || v2.playerTools) return;

  // =========================================================
  // Constants & State
  // =========================================================

  const QUALITY_RANK = {
    '4k': 2160,
    '1080p': 1080,
    '720p': 720,
    '540p': 540,
  };

  const IS_MAC = typeof v2.IS_MAC === 'boolean' ? v2.IS_MAC : /Mac/i.test(navigator.platform || '');
  const ALT_KEY_LABEL = IS_MAC ? '⌥' : 'Alt+';
  const PASTE_KEY_LABEL = IS_MAC ? '⌘V' : 'Ctrl+V';

  const MOUSE_HOLD_DELAY_MS = 220;
  const KEY_HOLD_DELAY_MS = 240;
  const FRAME_STEP_SEC = 1 / 30;
  const MICRO_SCRUB_SEC = 5;
  const WHEEL_PX_PER_PERCENT = 10;
  const WHEEL_MAX_STEP_PCT = 8;
  const WHEEL_LATCH_MS = 140;
  const VOLUME_STORAGE_THROTTLE_MS = 120;
  const SPEED_CYCLE_STEPS = [1.0, 1.25, 1.5, 2.0];
  const HOLD_HUD_ID = 'hold-speed';

  // Feature 4 & Quick-Speed Dock state
  let captureDockRegistered = false;
  let lastCaptureDockHidden = null;
  let isCapturingFrame = false;
  let speedDockRegistered = false;
  const lastSpeedDockState = {
    hidden: null,
    label: '',
    active: null,
    title: '',
  };

  // Feature 8 state
  let lastAppliedSlideSig = '';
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
  let bgPlayMediaUnsubs = [];

  // Feature 9: Hold-speed & dynamic listener state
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
  let pendingMouseHold = null; // { target, clientX, clientY, screenX, screenY, startedAt, suppressedContextMenu }
  let suppressContextMenuUntil = 0;
  let holdMoveListenerAttached = false;
  let wheelListenerAttached = false;

  // Wheel volume pixel accumulator, momentum latch & storage throttle
  let wheelPixelAccum = 0;
  let wheelVolumeLatchUntil = 0;
  let wheelVolumeLastEventAt = 0;
  let wheelVolumeVideo = null;
  let volumeStorageTimer = 0;
  let pendingVolumeStorage = null;
  let lastVolumeStorageWriteAt = 0;

  let keyHoldTimer = 0;
  let keyHoldCode = '';
  let keyHoldVideo = null;
  let keyHoldWasArrowRight = false;

  // Shared sync scheduler
  let syncTimer = 0;

  // =========================================================
  // Shared v2 Context & Formatting Wrappers
  // =========================================================

  function getPrefsFast() {
    return typeof v2.getPrefsReadonly === 'function' ? v2.getPrefsReadonly() : v2.getPrefs();
  }

  function extractModalQueryAwemeId(urlStr) {
    try {
      const m = String(urlStr || '').match(/[?&](?:modal_id|aweme_id|item_id)=(\d{15,22})\b/);
      return m && v2.isValidAwemeId(m[1]) ? m[1] : null;
    } catch (_) {
      return null;
    }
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
    const modalRoot = isModal
      ? video.closest('[data-e2e="modal-video-container"], .modalPlayer') || outerRoot
      : null;

    let awemeId =
      v2.extractAwemeIdFromScope(slideRoot) ||
      (modalRoot && modalRoot !== slideRoot ? v2.extractAwemeIdFromScope(modalRoot) : null);
    if (!awemeId && isModal) {
      // Modal scope: check React Fiber first, then query-param fallback only (never /video/:id or /note/:id pathname)
      if (typeof v2.findFiberItem === 'function') {
        const fiberItem =
          v2.findFiberItem(slideRoot || video, { steps: 18 }) ||
          (modalRoot && modalRoot !== slideRoot ? v2.findFiberItem(modalRoot, { steps: 18 }) : null);
        const fId = fiberItem && (fiberItem.awemeId || fiberItem.aweme_id || fiberItem.itemId || fiberItem.item_id);
        if (v2.isValidAwemeId(fId)) awemeId = String(fId).trim();
      }
      if (!awemeId) {
        awemeId = extractModalQueryAwemeId(window.location.href);
      }
    } else if (!awemeId) {
      awemeId = v2.extractAwemeId(video);
    }
    const cleanId = v2.isValidAwemeId(awemeId) ? String(awemeId).trim() : null;
    return {
      video,
      rect,
      isModal,
      slideRoot,
      outerRoot,
      playerRoot,
      awemeId: cleanId,
      sig: `${isModal ? 'm:' : 'f:'}${cleanId || video.currentSrc || video.src || 'anon'}`,
    };
  }

  function getActiveVideoContext() {
    if (v2.bus?.getSnapshot) {
      const snap = v2.bus.getSnapshot({ maxAgeMs: 120 });
      if (snap.videoCtx && snap.videoCtx.video?.isConnected) {
        return snap.videoCtx;
      }
      return null;
    }
    const v2Ctx = v2.getActiveVideoContext();
    if (v2Ctx && v2Ctx.video && !v2.isIgnoredVideo(v2Ctx.video)) {
      return v2Ctx.sig ? v2Ctx : buildVideoContext(v2Ctx.video, !!v2Ctx.isModal);
    }
    return null;
  }

  function getActiveVideo() {
    return getActiveVideoContext()?.video || null;
  }

  function getTrueDuration(video = null) {
    const v = video instanceof HTMLVideoElement ? video : getActiveVideo();
    return v ? v2.getVideoDuration(v) : 0;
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
      if (!p || !video) return false;
      return p.video === video || p.media === video;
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
    let obs = null;
    const revoke = () => {
      if (revoked) return;
      revoked = true;
      if (obs) {
        obs.disconnect();
        obs = null;
      }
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

    obs = new MutationObserver(() => {
      if (!toastEl.isConnected) revoke();
    });
    obs.observe(parent, { childList: true });
    window.addEventListener('beforeunload', revoke, { once: true });
  }

  async function captureFrame(targetVideo = null) {
    if (isCapturingFrame) return { ok: false, error: 'capture_in_flight' };
    isCapturingFrame = true;
    try {
      const ctx =
        targetVideo instanceof HTMLVideoElement
          ? buildVideoContext(targetVideo, v2.isInsideModal(targetVideo))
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
      let title = `已复制高清原帧，可直接 ${PASTE_KEY_LABEL} 贴进聊天`;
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
    } finally {
      isCapturingFrame = false;
    }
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
      pendingMouseHold = null;
      suppressContextMenuUntil = 0;
      detachHoldMoveListener();
      clearTimeout(keyHoldTimer);
      keyHoldTimer = 0;
      keyHoldCode = '';
      keyHoldVideo = null;
      keyHoldWasArrowRight = false;
      holdState.active = false;
      holdState.trigger = '';
      holdState.keyCode = '';
      holdState.video = null;
      v2.hideCornerHud?.(HOLD_HUD_ID);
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
        icon: 'speed',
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
        title: `一键纯净截帧 (${ALT_KEY_LABEL}S)`,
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
    const prefs = getPrefsFast();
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

  function readClearScreenStateForCtx(ctx) {
    if (!ctx) return { state: null, scope: null };
    let st = v2.readClearScreenState(ctx.slideRoot);
    if (st !== null) return { state: st, scope: ctx.slideRoot };
    if (ctx.outerRoot && ctx.outerRoot !== ctx.slideRoot) {
      st = v2.readClearScreenState(ctx.outerRoot);
      if (st !== null) return { state: st, scope: ctx.outerRoot };
    }
    return { state: null, scope: null };
  }

  function applyClearScreenPref(ctx, force = false) {
    const prefs = getPrefsFast();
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
      let f = v2.getReactFiber(probeNodes[i]);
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
    const prefs = getPrefsFast();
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
    const prefs = getPrefsFast();
    const pref = prefs.preferredQuality;
    if (!pref || pref === 'auto' || !ctx?.playerRoot) return { applied: false, reason: 'auto' };

    const targetRank = QUALITY_RANK[pref] || 0;
    if (!targetRank) return { applied: false, reason: 'invalid_pref' };

    const guardKey = ctx.sig;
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

  function clearSlidePrefCaches(sig) {
    if (!sig) return;
    const prefix = `${sig}|`;
    for (const key of appliedSpeedClickSet) {
      if (key.startsWith(prefix)) appliedSpeedClickSet.delete(key);
    }
    for (const key of appliedClearSet) {
      if (key.startsWith(prefix)) appliedClearSet.delete(key);
    }
    for (const key of appliedDanmakuSet) {
      if (key.startsWith(prefix)) appliedDanmakuSet.delete(key);
    }
    appliedQualityMap.delete(sig);
    speedReapplyCounts.delete(sig);
  }

  function applyAllPrefs(opts = {}) {
    const forceAll = !!opts.force;
    const ctx = opts.ctx !== undefined ? opts.ctx : getActiveVideoContext();
    syncCaptureDockButton(ctx);
    if (!ctx) {
      syncSpeedDockButton(null);
      return { ok: false, reason: 'no_active_video' };
    }

    if (ctx.sig !== lastAppliedSlideSig) {
      lastAppliedSlideSig = ctx.sig;
      clearSlidePrefCaches(ctx.sig);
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

  function scheduleSyncClearScreenFromDom(delayMs = 150) {
    setTimeout(() => {
      const ctx = getActiveVideoContext();
      const { state: st } = readClearScreenStateForCtx(ctx);
      if (ctx && typeof st === 'boolean' && st !== !!getPrefsFast().clearScreenOn) {
        appliedClearSet.add(`${ctx.sig}|${st}`);
        v2.setPref('clearScreenOn', st);
      }
    }, delayMs);
  }

  function scheduleSyncDanmakuFromDom(delayMs = 160) {
    setTimeout(() => {
      const ctx = getActiveVideoContext();
      const ctrl = findDanmakuControllerForCtx(ctx);
      if (ctx && ctrl && ctrl.status !== null) {
        const nextOn = !!ctrl.status;
        if (nextOn !== !!getPrefsFast().danmakuOn) {
          appliedDanmakuSet.add(`${ctx.sig}|${ctrl.status}`);
          v2.setPref('danmakuOn', nextOn);
        }
      }
    }, delayMs);
  }

  // Sync manual native controls back to prefs
  function onDocumentClickSyncPrefs(e) {
    const target = e.target;
    if (!(target instanceof Element)) return;
    const prefs = getPrefsFast();

    // 1. Speed menu item click
    const speedItem = target.closest(
      '.xgplayer-playratio-item[data-id], .douyin-player-playratio-item[data-id]'
    );
    if (speedItem && !isApplyingSpeed && !holdState.active) {
      lastSpeedMenuClickAt = Date.now();
      const rate = parseFloat(speedItem.getAttribute('data-id'));
      if (Number.isFinite(rate) && rate >= 0.5 && rate <= 3.0) {
        if (prefs.rememberSpeed) {
          if (Math.abs(rate - (Number(prefs.defaultSpeed) || 1)) > 0.01) {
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
    if (clearBtn && !isApplyingClearScreen && prefs.rememberClearScreen) {
      scheduleSyncClearScreenFromDom(150);
      return;
    }

    // 3. Danmaku toggle manual click (ignore text input inside danmaku bar)
    const dmContainer = target.closest('[data-e2e="danmaku-container"], .danmakuContainer');
    if (dmContainer && !isApplyingDanmaku && prefs.rememberDanmaku && !v2.isTypingElement(target)) {
      if (target.closest('svg, span, button')) {
        scheduleSyncDanmakuFromDom(160);
      }
    }
  }

  function onDocumentRateChange(video, _e, snap) {
    if (isApplyingSpeed || holdState.active) return;

    const ctx = snap?.videoCtx && snap.videoCtx.video === video ? snap.videoCtx : getActiveVideoContext();
    if (!ctx || ctx.video !== video) return;

    // Always keep quick-speed pill synced even if rememberSpeed is OFF
    syncSpeedDockButton(ctx);

    if (Date.now() - lastProgrammaticSpeedAt < 250) return;

    const prefs = getPrefsFast();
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

  function onTrackLastPlaying(video) {
    if (document.hidden || video.paused || video.ended) return;
    if (video !== lastPlayingVideo && v2.isIgnoredVideo(video)) return;
    lastPlayingVideo = video;
    lastPlayingAt = Date.now();
  }

  function onTrackVideoEnded(video) {
    if (video === lastPlayingVideo) {
      lastPlayingVideo = null;
      lastPlayingAt = 0;
    }
  }

  function onDocumentPauseForBgPlay(video) {
    if (!document.hidden) {
      if (video === lastPlayingVideo) {
        lastPlayingVideo = null;
        lastPlayingAt = 0;
      }
      return;
    }
    if (getPrefsFast().tabVisibilityMode !== 'bgPlay') return;
    if (video === bgKeepVideo && Date.now() <= bgKeepUntil) {
      setTimeout(tryResumeBgVideo, 35);
    }
  }

  function syncBgPlayListeners() {
    const wantBg = getPrefsFast().tabVisibilityMode === 'bgPlay';
    if (wantBg && bgPlayMediaUnsubs.length === 0) {
      bgPlayMediaUnsubs = [
        v2.bus.onMedia('play', onTrackLastPlaying),
        v2.bus.onMedia('playing', onTrackLastPlaying),
        v2.bus.onMedia('timeupdate', onTrackLastPlaying),
        v2.bus.onMedia('ended', onTrackVideoEnded),
        v2.bus.onMedia('pause', onDocumentPauseForBgPlay),
      ];
    } else if (!wantBg && bgPlayMediaUnsubs.length > 0) {
      for (let i = 0; i < bgPlayMediaUnsubs.length; i++) bgPlayMediaUnsubs[i]();
      bgPlayMediaUnsubs = [];
      lastPlayingVideo = null;
      lastPlayingAt = 0;
      bgKeepVideo = null;
      clearBgKeepTimers();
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

  function attachHoldMoveListener() {
    if (holdMoveListenerAttached) return;
    holdMoveListenerAttached = true;
    window.addEventListener('pointermove', onPointerMoveRightHold, { passive: true, capture: true });
  }

  function detachHoldMoveListener() {
    if (!holdMoveListenerAttached) return;
    holdMoveListenerAttached = false;
    window.removeEventListener('pointermove', onPointerMoveRightHold, true);
  }

  function syncWheelListener() {
    const want = !!getPrefsFast().wheelVolumeEnabled;
    if (want && !wheelListenerAttached) {
      wheelListenerAttached = true;
      window.addEventListener('wheel', onWheelVolume, { capture: true, passive: false });
    } else if (!want && wheelListenerAttached) {
      wheelListenerAttached = false;
      wheelPixelAccum = 0;
      wheelVolumeLatchUntil = 0;
      wheelVolumeVideo = null;
      window.removeEventListener('wheel', onWheelVolume, true);
    }
  }

  function startHoldSpeed(targetVideo = null, customRate = null, trigger = 'api') {
    const video = targetVideo instanceof HTMLVideoElement ? targetVideo : getActiveVideo();
    if (!video || !video.isConnected) return { ok: false, reason: 'no_video' };

    const rate = Number(customRate || getPrefsFast().holdSpeedRate) || 2.0;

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
      id: HOLD_HUD_ID,
      persistent: true,
      tone: 'accent',
      anchorVideo: video,
    });
    syncSpeedDockButton(null, rate);

    return { ok: true, preRate: holdState.preRate, activeRate: rate };
  }

  function stopHoldSpeed(opts = {}) {
    if (!holdState.active) return { ok: false, restoredRate: null };

    const video = holdState.video;
    const restoredRate = holdState.preRate;

    holdState.active = false;
    holdState.trigger = '';
    holdState.keyCode = '';
    holdState.video = null;
    detachHoldMoveListener();
    if (!opts.keepContextMenuSuppress) {
      suppressContextMenuUntil = 0;
    }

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

    v2.hideCornerHud(HOLD_HUD_ID);
    syncSpeedDockButton(null, restoredRate);
    return { ok: true, restoredRate };
  }

  function cancelAllHoldTimersAndStop() {
    clearTimeout(mouseHoldTimer);
    mouseHoldTimer = 0;
    mouseDownPos = null;
    mouseHoldVideo = null;
    pendingMouseHold = null;
    suppressContextMenuUntil = 0;
    detachHoldMoveListener();

    clearTimeout(keyHoldTimer);
    keyHoldTimer = 0;
    keyHoldCode = '';
    keyHoldVideo = null;
    keyHoldWasArrowRight = false;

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
    if (e.button !== 2 || e.ctrlKey) return;
    if ((holdState.active && holdState.trigger === 'key') || keyHoldTimer) {
      cancelAllHoldTimersAndStop();
      return;
    }
    if (!getPrefsFast().holdSpeedEnabled || v2.isSettingsOpen()) return;

    const video = getActiveVideo();
    if (!video || video.paused || video.ended) return;
    if (!isOnVideoCanvas(e.target, e.clientX, e.clientY, video)) return;

    clearTimeout(mouseHoldTimer);
    mouseDownPos = { x: e.clientX, y: e.clientY };
    mouseHoldVideo = video;
    pendingMouseHold = {
      target: e.target,
      clientX: e.clientX,
      clientY: e.clientY,
      screenX: e.screenX,
      screenY: e.screenY,
      startedAt: Date.now(),
      suppressedContextMenu: false,
    };
    attachHoldMoveListener();

    mouseHoldTimer = setTimeout(() => {
      mouseHoldTimer = 0;
      pendingMouseHold = null;
      if (!mouseHoldVideo || !mouseHoldVideo.isConnected || mouseHoldVideo.paused) {
        mouseDownPos = null;
        mouseHoldVideo = null;
        detachHoldMoveListener();
        return;
      }
      suppressContextMenuUntil = Date.now() + 8000;
      startHoldSpeed(mouseHoldVideo, null, 'mouse');
    }, MOUSE_HOLD_DELAY_MS);
  }

  function onPointerMoveRightHold(e) {
    // Leak-proof recovery if user released right mouse button outside the browser window
    if ((e.buttons & 2) === 0) {
      if (holdState.active && holdState.trigger === 'mouse') {
        stopHoldSpeed();
        return;
      }
      if (pendingMouseHold || mouseHoldTimer) {
        clearTimeout(mouseHoldTimer);
        mouseHoldTimer = 0;
        pendingMouseHold = null;
        mouseDownPos = null;
        mouseHoldVideo = null;
        detachHoldMoveListener();
        return;
      }
    }
    if (!mouseHoldTimer || !mouseDownPos) return;
    const dx = e.clientX - mouseDownPos.x;
    const dy = e.clientY - mouseDownPos.y;
    if (Math.hypot(dx, dy) > 24) {
      clearTimeout(mouseHoldTimer);
      mouseHoldTimer = 0;
      pendingMouseHold = null;
      mouseDownPos = null;
      mouseHoldVideo = null;
      detachHoldMoveListener();
    }
  }

  function onPointerUpRightHold(e) {
    if (e.button !== 2) {
      if (holdState.active && holdState.trigger === 'mouse' && (e.buttons & 2) === 0) {
        stopHoldSpeed();
      }
      return;
    }

    const shortClick = pendingMouseHold;
    pendingMouseHold = null;
    clearTimeout(mouseHoldTimer);
    mouseHoldTimer = 0;
    mouseDownPos = null;
    mouseHoldVideo = null;

    if (holdState.active && holdState.trigger === 'mouse') {
      // Suppress the contextmenu event that Windows fires right on right-button release
      suppressContextMenuUntil = Date.now() + 450;
      stopHoldSpeed({ keepContextMenuSuppress: true });
      return;
    }

    detachHoldMoveListener();

    // macOS / Linux: right-click released before 220ms after early contextmenu was suppressed ->
    // replay a synthetic contextmenu (isTrusted === false) so Douyin's custom player menu still opens.
    if (
      shortClick &&
      (shortClick.suppressedContextMenu || IS_MAC) &&
      !holdState.active &&
      shortClick.target &&
      shortClick.target.isConnected
    ) {
      try {
        shortClick.target.dispatchEvent(
          new MouseEvent('contextmenu', {
            bubbles: true,
            cancelable: true,
            button: 2,
            buttons: 0,
            clientX: shortClick.clientX,
            clientY: shortClick.clientY,
            screenX: shortClick.screenX,
            screenY: shortClick.screenY,
            view: window,
          })
        );
      } catch (_) {}
    }
  }

  function onContextMenuGuard(e) {
    if (
      e.isTrusted &&
      (pendingMouseHold ||
        (holdState.active && holdState.trigger === 'mouse') ||
        Date.now() < suppressContextMenuUntil)
    ) {
      e.preventDefault();
      e.stopPropagation();
      if (pendingMouseHold) {
        pendingMouseHold.suppressedContextMenu = true;
      }
      if (!holdState.active && !pendingMouseHold) {
        suppressContextMenuUntil = 0;
      }
      return;
    }
    if ((holdState.active && holdState.trigger === 'key') || keyHoldTimer) {
      cancelAllHoldTimersAndStop();
    }
  }

  // Wheel volume adjustment (pixel accumulator + throttled persistence)
  function writePlayerVolumeStorage(vol, muted) {
    lastVolumeStorageWriteAt = Date.now();
    pendingVolumeStorage = null;
    try {
      localStorage.setItem('player_volume', String(vol));
      localStorage.setItem('player_is_mute', muted ? 'true' : 'false');
    } catch (_) {}
  }

  function persistPlayerVolume(vol, muted) {
    const now = Date.now();
    if (now - lastVolumeStorageWriteAt >= VOLUME_STORAGE_THROTTLE_MS) {
      clearTimeout(volumeStorageTimer);
      volumeStorageTimer = 0;
      writePlayerVolumeStorage(vol, muted);
      return;
    }
    pendingVolumeStorage = { vol, muted };
    if (!volumeStorageTimer) {
      const delay = Math.max(20, VOLUME_STORAGE_THROTTLE_MS - (now - lastVolumeStorageWriteAt));
      volumeStorageTimer = setTimeout(() => {
        volumeStorageTimer = 0;
        if (pendingVolumeStorage) {
          writePlayerVolumeStorage(pendingVolumeStorage.vol, pendingVolumeStorage.muted);
        }
      }, delay);
    }
  }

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

    persistPlayerVolume(next, next === 0);

    const pct = Math.round(next * 100);
    v2.showCornerHud(pct === 0 ? '静音 0%' : `音量 ${pct}%`, 1100, { anchorVideo: video });
    return next;
  }

  function normalizeWheelDeltaY(e) {
    const raw = Number(e.deltaY) || 0;
    if (e.deltaMode === 1) return raw * 16;
    if (e.deltaMode === 2) return raw * 100;
    return raw;
  }

  function onWheelVolume(e) {
    // Never hijack Ctrl+wheel browser zoom, pinch-zoom, Cmd+wheel, or Shift+wheel horizontal scroll
    if (e.ctrlKey || e.metaKey || e.shiftKey) return;
    if (!getPrefsFast().wheelVolumeEnabled) return;
    if (v2.isSettingsOpen()) return;

    // Never hijack macOS 2-finger horizontal back/forward or photo album swipes
    const absX = Math.abs(Number(e.deltaX) || 0);
    const absY = Math.abs(Number(e.deltaY) || 0);
    if (absX > absY * 1.1) return;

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
    const isLeftEdge = relX <= 0.25;
    const now = Date.now();
    const isLatched = now < wheelVolumeLatchUntil && wheelVolumeVideo === video;
    const isActiveZone = e.altKey || onVolumeControls || isLeftEdge;

    if (!isActiveZone && !isLatched) return;

    const pxDeltaY = normalizeWheelDeltaY(e);
    if (pxDeltaY === 0) return;

    // Always capture active/latched vertical wheel so fine <1px trackpad drags & Option-release
    // momentum tail frames never leak to Douyin's slide switcher
    e.preventDefault();
    e.stopPropagation();

    if (now - wheelVolumeLastEventAt > 220 || wheelVolumeVideo !== video) {
      wheelPixelAccum = 0;
    }
    wheelVolumeLastEventAt = now;
    wheelVolumeVideo = video;
    wheelVolumeLatchUntil = now + WHEEL_LATCH_MS;

    // Accumulate upward scroll as positive volume delta (1% per 10px, clamped <= 8% per event)
    wheelPixelAccum += -pxDeltaY;
    const rawSteps = Math.trunc(wheelPixelAccum / WHEEL_PX_PER_PERCENT);
    if (rawSteps === 0) return;

    wheelPixelAccum -= rawSteps * WHEEL_PX_PER_PERCENT;
    const clampedSteps = Math.max(-WHEEL_MAX_STEP_PCT, Math.min(WHEEL_MAX_STEP_PCT, rawSteps));
    adjustVolume(clampedSteps * 0.01, video);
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
  function matchesAltLetter(e, letter, code) {
    const k = typeof e.key === 'string' ? e.key : '';
    if (k.length === 1 && k.charCodeAt(0) < 128) {
      return k.toLowerCase() === letter;
    }
    return e.code === code;
  }

  function isHoldSpeedKeyEvent(e) {
    if (e.ctrlKey || e.altKey || e.metaKey) return false;
    if (e.code === 'Backquote' && !e.shiftKey) return true;
    if (e.key === '>') return true;
    if (e.code === 'ArrowRight' && !e.shiftKey) return true;
    return false;
  }

  function onGlobalKeyDown(e) {
    if (e.isComposing || e.keyCode === 229) return;
    if (v2.isSettingsOpen() || v2.isTypingElement()) return;

    const prefs = getPrefsFast();

    // 1. Alt/Option+S: One-click clean frame capture (guarded against key repeat & re-entrancy)
    if (
      prefs.frameCaptureEnabled &&
      e.altKey &&
      !e.ctrlKey &&
      !e.metaKey &&
      !e.shiftKey &&
      matchesAltLetter(e, 's', 'KeyS')
    ) {
      e.preventDefault();
      e.stopPropagation();
      if (e.repeat) return;
      captureFrame();
      return;
    }

    // 2. Frame stepping (`,` / `.`, supporting AZERTY Shift+; -> '.') and ±5s micro-scrub
    if (prefs.frameStepEnabled && !e.ctrlKey && !e.altKey && !e.metaKey) {
      const isCommaStep =
        e.key === ',' || (!e.shiftKey && e.code === 'Comma' && (!e.key || e.key === '，'));
      const isPeriodStep =
        e.key === '.' || (!e.shiftKey && e.code === 'Period' && (!e.key || e.key === '。'));
      if (isCommaStep) {
        const video = getActiveVideo();
        if (video) {
          e.preventDefault();
          e.stopPropagation();
          stepFrame(-1, video);
          return;
        }
      }
      if (isPeriodStep) {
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
        if (keyHoldTimer && keyHoldCode === code) {
          e.preventDefault();
          e.stopPropagation();
        }
        return;
      }

      const video = getActiveVideo();
      if (!video || video.paused || video.ended) return;

      // Prevent native keydown/keyup mismatch & clash with Douyin native long-press-→;
      // a quick tap (< 240ms) on ArrowRight performs +5s seek cleanly on keyup.
      e.preventDefault();
      e.stopPropagation();

      clearTimeout(keyHoldTimer);
      keyHoldCode = code;
      keyHoldVideo = video;
      keyHoldWasArrowRight = code === 'ArrowRight';
      keyHoldTimer = setTimeout(() => {
        keyHoldTimer = 0;
        keyHoldWasArrowRight = false;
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
        scheduleSyncClearScreenFromDom(160);
      } else if (lower === 'b' && prefs.rememberDanmaku && !isApplyingDanmaku) {
        scheduleSyncDanmakuFromDom(180);
      }
    }
  }

  function onGlobalKeyUp(e) {
    const code = e.code;
    if (keyHoldTimer && code === keyHoldCode) {
      const wasQuickArrowRight = keyHoldWasArrowRight;
      const tapVideo = keyHoldVideo;
      clearTimeout(keyHoldTimer);
      keyHoldTimer = 0;
      keyHoldCode = '';
      keyHoldVideo = null;
      keyHoldWasArrowRight = false;
      if (wasQuickArrowRight && tapVideo && tapVideo.isConnected) {
        e.preventDefault();
        e.stopPropagation();
        scrubBy(MICRO_SCRUB_SEC, tapVideo);
      }
    }
    if (holdState.active && holdState.trigger === 'key' && (!holdState.keyCode || code === holdState.keyCode)) {
      e.preventDefault();
      e.stopPropagation();
      stopHoldSpeed();
    }
  }

  // =========================================================
  // Lifecycle & Shared Bus Subscriptions
  // =========================================================

  function schedulePrefSync(delayMs = 180, opts = {}) {
    const syncOpts = typeof opts === 'boolean' ? { force: opts } : opts || {};
    clearTimeout(syncTimer);
    syncTimer = setTimeout(() => {
      syncTimer = 0;
      if (!document.hidden) applyAllPrefs(syncOpts);
    }, delayMs);
  }

  function needsPeriodicPrefRetry(prefs = getPrefsFast()) {
    return (
      prefs.preferredQuality !== 'auto' ||
      !!prefs.rememberClearScreen ||
      !!prefs.rememberDanmaku
    );
  }

  function startListeners() {
    // Media triggers via shared v2.bus (no duplicate playing listener!)
    for (const ev of ['loadedmetadata', 'loadeddata', 'canplay', 'playing']) {
      v2.bus.onMedia(ev, () => schedulePrefSync(140, false));
    }
    v2.bus.onMedia('ratechange', onDocumentRateChange);
    v2.bus.onVisibilityChange(() => onVisibilityChange());

    // Pref-gated bgPlay & non-passive wheel listeners (0 idle overhead when OFF!)
    syncBgPlayListeners();
    syncWheelListener();

    document.addEventListener('click', onDocumentClickSyncPrefs, true);

    // Feature 9 listeners (pointermove attached dynamically only while holding!)
    window.addEventListener('pointerdown', onPointerDownRightHold, true);
    window.addEventListener('pointerup', onPointerUpRightHold, true);
    window.addEventListener('pointercancel', cancelAllHoldTimersAndStop, true);
    window.addEventListener('contextmenu', onContextMenuGuard, true);
    window.addEventListener('keydown', onGlobalKeyDown, true);
    window.addEventListener('keyup', onGlobalKeyUp, true);
    window.addEventListener('blur', cancelAllHoldTimersAndStop);

    // React immediately when preferences change in Settings Drawer
    v2.onPrefChange((_prefs, changedKeys) => {
      if (changedKeys.includes('frameCaptureEnabled')) {
        syncCaptureDockButton();
      }
      if (changedKeys.includes('wheelVolumeEnabled')) {
        syncWheelListener();
      }
      if (changedKeys.includes('tabVisibilityMode')) {
        syncBgPlayListeners();
      }
      if (changedKeys.includes('holdSpeedEnabled') && !getPrefsFast().holdSpeedEnabled) {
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

    // Shared bus subscriptions (replaces per-file MutationObserver & 1100ms setInterval!)
    v2.bus.onActiveVideoChange((snap) => {
      const ctx = snap.videoCtx;
      syncCaptureDockButton(ctx);
      syncSpeedDockButton(ctx);
      if (ctx) schedulePrefSync(120, false);
    });

    v2.bus.onModalChange((snap) => {
      const ctx = snap.videoCtx;
      if (!snap.isModal && !ctx) {
        lastAppliedSlideSig = '';
      }
      syncCaptureDockButton(ctx);
      syncSpeedDockButton(ctx);
      if (ctx) schedulePrefSync(120, false);
    });

    v2.bus.onDomMutation(() => {
      if (needsPeriodicPrefRetry() || getPrefsFast().rememberSpeed) {
        schedulePrefSync(240, false);
      }
    }, v2.bus.MUT_SLIDE);

    v2.bus.onTick((snap) => {
      const ctx = snap.videoCtx;
      syncCaptureDockButton(ctx);
      syncSpeedDockButton(ctx);
      if (!ctx) return;
      if (ctx.sig !== lastAppliedSlideSig) {
        applyAllPrefs({ ctx, force: false });
      } else {
        const prefs = getPrefsFast();
        if (prefs.preferredQuality !== 'auto') applyClarityPref(ctx, false);
        if (prefs.rememberClearScreen) applyClearScreenPref(ctx, false);
        if (prefs.rememberDanmaku) applyDanmakuPref(ctx, false);
      }
    });

    const boot = () => {
      const ctx = getActiveVideoContext();
      syncCaptureDockButton(ctx);
      syncSpeedDockButton(ctx);
      schedulePrefSync(300, false);
    };
    if (document.body) boot();
    else document.addEventListener('DOMContentLoaded', boot, { once: true });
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
