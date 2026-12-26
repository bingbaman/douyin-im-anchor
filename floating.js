(() => {
  'use strict';

  const API = window.__DY_IM_ANCHOR_V1__;
  if (!API || API.__floatingInit) return;
  API.__floatingInit = true;

  const STORAGE_FLOAT_KEY = 'dy_im_anchor_float_v1';
  const MAX_RENDER_MESSAGES = 45;
  // Steady poll only used while in Document PiP with the main tab hidden (PiP must keep updating).
  const POLL_MS = 300;
  // Safety-net poll when the IM list MutationObserver drives updates.
  const FALLBACK_POLL_MS = 1500;
  // Throttle window for list-mutation-triggered polls.
  const MUTATION_POLL_DELAY_MS = 120;
  // Ignore header dblclick this long after a single-click expand of the collapsed header.
  const DBLCLICK_AFTER_EXPAND_MS = 600;
  const LIST_CLASS = 'messageMessageListlist';
  const MIN_W = 216;
  const MAX_W = 640;
  const MIN_H = 230;
  const MAX_H = 860;

  function loadFloatState() {
    try {
      const raw = localStorage.getItem(STORAGE_FLOAT_KEY);
      if (raw) {
        const p = JSON.parse(raw);
        if (p && typeof p === 'object') {
          return {
            open: !!p.open,
            collapsed: !!p.collapsed,
            autoDim: typeof p.autoDim === 'boolean' ? p.autoDim : true,
            x: typeof p.x === 'number' ? p.x : null,
            y: typeof p.y === 'number' ? p.y : null,
            w: typeof p.w === 'number' ? Math.max(MIN_W, Math.min(MAX_W, p.w)) : 332,
            h: typeof p.h === 'number' ? Math.max(MIN_H, Math.min(MAX_H, p.h)) : 476,
          };
        }
      }
    } catch (_) {}
    return { open: false, collapsed: false, autoDim: true, x: null, y: null, w: 332, h: 476 };
  }

  function saveFloatState(st) {
    try {
      localStorage.setItem(STORAGE_FLOAT_KEY, JSON.stringify(st));
    } catch (_) {}
  }

  function createSvg(type, size = 13, doc = document) {
    const ns = 'http://www.w3.org/2000/svg';
    const svg = doc.createElementNS(ns, 'svg');
    svg.setAttribute('viewBox', '0 0 16 16');
    svg.setAttribute('width', String(size));
    svg.setAttribute('height', String(size));
    svg.setAttribute('fill', 'none');
    const path = doc.createElementNS(ns, 'path');
    path.setAttribute('stroke', 'currentColor');
    path.setAttribute('stroke-width', '1.5');
    path.setAttribute('stroke-linecap', 'round');
    path.setAttribute('stroke-linejoin', 'round');

    if (type === 'min') {
      path.setAttribute('d', 'M3.5 8h9');
    } else if (type === 'expand') {
      path.setAttribute('d', 'M5 6.5 8 9.5l3-3');
    } else if (type === 'close') {
      path.setAttribute('d', 'M4.5 4.5 11.5 11.5M11.5 4.5 4.5 11.5');
    } else if (type === 'pip') {
      path.setAttribute('d', 'M2.5 3.5h11a1 1 0 0 1 1 1v7a1 1 0 0 1-1 1h-11a1 1 0 0 1-1-1v-7a1 1 0 0 1 1-1ZM8.5 7.5h4v3h-4z');
    } else if (type === 'send') {
      path.setAttribute('d', 'M8 13V3.5M8 3.5 4.2 7.3M8 3.5l3.8 3.8');
    } else if (type === 'reply') {
      path.setAttribute('d', 'M6.5 4.5 3 8l3.5 3.5M3.5 8h6a3.5 3.5 0 0 1 3.5 3.5V12');
    } else if (type === 'copy') {
      path.setAttribute('d', 'M5.5 5.5h7v8h-7zM3.5 10.5h-1v-8h7v1');
    } else if (type === 'locate') {
      path.setAttribute('d', 'M8 2.5v2M8 11.5v2M2.5 8h2M11.5 8h2M8 5a3 3 0 1 0 0 6 3 3 0 0 0 0-6Z');
    } else if (type === 'dim') {
      path.setAttribute('d', 'M8 3a5 5 0 1 0 0 10A5 5 0 0 0 8 3ZM8 3v10');
    }
    svg.appendChild(path);
    return svg;
  }

  function formatTime(dateVal) {
    const d = dateVal instanceof Date ? dateVal : new Date(dateVal);
    if (Number.isNaN(d.getTime())) return '';
    return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  }

  function isMacPlatform() {
    if (typeof API.v2?.IS_MAC === 'boolean') return API.v2.IS_MAC;
    try {
      return /(Mac|iPhone|iPad|iPod)/i.test(
        navigator.userAgentData?.platform || navigator.platform || navigator.userAgent || ''
      );
    } catch (_) {
      return false;
    }
  }

  function isSafeHttpUrl(url) {
    return typeof url === 'string' && /^https?:\/\//i.test(url.trim());
  }

  function getFirstUrl(obj) {
    if (!obj) return '';
    let candidate = '';
    if (typeof obj === 'string') {
      candidate = obj;
    } else if (Array.isArray(obj.url_list)) {
      candidate = obj.url_list.find((u) => isSafeHttpUrl(u)) || '';
    } else if (Array.isArray(obj.urlList)) {
      candidate = obj.urlList.find((u) => isSafeHttpUrl(u)) || '';
    }
    return isSafeHttpUrl(candidate) ? candidate.trim() : '';
  }

  function getMessagePlainSummary(m) {
    const pc = m?.parsedContent && typeof m.parsedContent === 'object' ? m.parsedContent : {};
    if (pc.text) return pc.text;
    if (m.type === 105 || pc.comment) return `[评论] ${pc.comment || ''}`.trim();
    if (m.type === 77) return `[图集] ${pc.content_title || pc.content_name || ''}`.trim();
    if (m.type === 8 || m.type === 110 || pc.itemId || pc.item_id) {
      return `[视频] ${pc.content_title || pc.description || pc.content_name || ''}`.trim();
    }
    if (m.type === 5 || getFirstUrl(pc.url)) return pc.display_name ? `[${pc.display_name}]` : '[表情/图片]';
    return pc.msgHint || '[消息]';
  }

  function parseReferenceHint(msg) {
    try {
      const hintStr = msg?.referenceInfo?.hint;
      if (!hintStr) return null;
      const hint = typeof hintStr === 'string' ? JSON.parse(hintStr) : hintStr;
      if (!hint) return null;
      const who = hint.nickname || '';
      let body = hint.content || '';
      if (hint.refmsg_content) {
        try {
          const rc = typeof hint.refmsg_content === 'string' ? JSON.parse(hint.refmsg_content) : hint.refmsg_content;
          if (rc.text) body = rc.text;
          else if (rc.comment) body = `评论：${rc.comment}`;
          else if (rc.content_title || rc.content_name) body = `[视频] ${rc.content_title || rc.content_name}`;
        } catch (_) {}
      }
      const line = who ? `${who}：${body}` : body;
      return line ? line.slice(0, 80) : null;
    } catch (_) {
      return null;
    }
  }

  function getOpponentMeta(list) {
    const meta = { name: '', avatar: '' };
    if (!list) return meta;
    try {
      let f = API.getReactFiber ? API.getReactFiber(list) : null;
      for (let i = 0; i < 16 && f; i++, f = f.return) {
        const op = f.memoizedProps?.opponentUserProfile;
        if (op) {
          meta.name = op.remark_name || op.nickname || '';
          meta.avatar = getFirstUrl(op.avatar_thumb) || getFirstUrl(op.avatarThumb) || '';
          break;
        }
      }
    } catch (_) {}
    if (!meta.name) {
      const pageRoot = list.closest('.StackLayoutpagespageRoot, [class*="StackLayoutpagespageRoot"]') || document;
      const userEl = pageRoot.querySelector('.StackLayoutStackChatHeaderuser, [class*="StackChatHeaderuser"]');
      meta.name = (userEl?.innerText || '').trim().split('\n')[0] || '私信';
    }
    if (!meta.avatar) {
      const pageRoot = list.closest('.StackLayoutpagespageRoot, [class*="StackLayoutpagespageRoot"]') || document;
      const img = pageRoot.querySelector('.StackLayoutStackChatHeaderuser img');
      if (img?.src && isSafeHttpUrl(img.src)) meta.avatar = img.src;
    }
    return meta;
  }

  function findChatInputControls(list) {
    const scopeRoot =
      list?.closest?.('.StackLayoutpagespageRoot, [class*="StackLayoutpagespageRoot"], [data-e2e="im-dialog"]') ||
      null;
    const editorEl =
      (scopeRoot &&
        (scopeRoot.getElementsByClassName('messageEditorinputArea')[0] ||
          scopeRoot.querySelector('.messageEditorinputArea'))) ||
      document.getElementsByClassName('messageEditorinputArea')[0] ||
      document.querySelector('.messageEditorinputArea');
    const sendBtn =
      (scopeRoot &&
        (scopeRoot.getElementsByClassName('e2e-send-msg-btn')[0] ||
          scopeRoot.querySelector('.e2e-send-msg-btn'))) ||
      document.getElementsByClassName('e2e-send-msg-btn')[0] ||
      document.querySelector('.e2e-send-msg-btn');
    let editorObj = null;
    let refStateHook = null;

    if (editorEl) {
      try {
        let cur = API.getReactFiber ? API.getReactFiber(editorEl) : null;
        for (let i = 0; i < 10 && cur; i++, cur = cur.return) {
          if (cur.memoizedProps?.editor && typeof cur.memoizedProps.editor.setText === 'function') {
            editorObj = cur.memoizedProps.editor;
            break;
          }
        }
      } catch (_) {}
    }

    if (sendBtn) {
      try {
        let cur = API.getReactFiber ? API.getReactFiber(sendBtn) : null;
        let msgInputFiber = null;
        for (let d = 0; d < 14 && cur; d++, cur = cur.return) {
          let h = cur.memoizedState;
          let steps = 0;
          while (h && steps < 60) {
            const create = h.memoizedState?.create;
            if (typeof create === 'function' && create.toString().includes('setReferencedMsg')) {
              msgInputFiber = cur;
              break;
            }
            h = h.next;
            steps++;
          }
          if (msgInputFiber) break;
        }

        if (msgInputFiber) {
          let h = msgInputFiber.memoizedState;
          let seenEditorState = false;
          let steps = 0;
          while (h && steps < 40) {
            const ms = h.memoizedState;
            const hasDispatch = !!(h.queue && typeof h.queue.dispatch === 'function');
            if (!seenEditorState && hasDispatch && ms && typeof ms === 'object' && typeof ms.setText === 'function') {
              seenEditorState = true;
              if (!editorObj) editorObj = ms;
            } else if (seenEditorState && hasDispatch) {
              if (ms === undefined || ms === null || (typeof ms === 'object' && ('clientId' in ms || 'serverId' in ms))) {
                refStateHook = h;
                break;
              }
            }
            h = h.next;
            steps++;
          }
        }
      } catch (_) {}
    }

    return {
      editorEl,
      editorObj,
      sendBtn,
      getReferencedMsg: () => refStateHook?.memoizedState,
      setReferencedMsg: refStateHook?.queue?.dispatch || null,
    };
  }

  class FloatingChatWindow {
    constructor() {
      this.state = loadFloatState();
      this.pipWin = null;
      this.pollTimer = 0;
      this.pollTimerMs = 0;
      this.pollTimerWin = null;
      this.listObserver = null;
      this.observedList = null;
      this.moPollTimer = 0;
      this.moPollWin = null;
      this.postSendRefreshTimer = 0;
      this.postSendRefreshWin = null;
      this.sendAnimTimer = 0;
      this.sendAnimWin = null;
      this.miniToastWin = null;
      this._activeHostWaits = new Set();
      this.resizeRaf = 0;
      this.clickExpandAt = 0;
      this.draftConvId = '';
      this.lastFastKey = '';
      this.lastSignature = '';
      this.lastConvId = '';
      this.lastRecalledSig = '';
      this.lastOpponentName = '';
      this.lastRecordedFriendKey = '';
      this.lastRenderedTs = 0;
      this.renderedIds = [];
      this.unreadCount = 0;
      this.sending = false;
      this.userScrolledUp = false;

      this.replyTarget = null;
      this.replyTargetName = '';
      this.isHovered = false;
      this.isPointerActive = false;
      this.isDraggingOrResizing = false;
      this.dimTimer = 0;
      this.wakeTimer = 0;
      this.miniToastTimer = 0;
      this.ctxMenuEl = null;
      this.ctxTargetRow = null;
      this.resizeObserver = null;
      this.cachedWinRect = null;
      this.specularRaf = 0;
      this.pendingMouse = null;

      this.buildDom();
      this.applyGeometry();
      this.applyVisibility();
      this.bindFocusOpacity();
      this.observeResponsiveSize();
      this.startPollingIfOpen();

      window.addEventListener('resize', () => {
        if (this.resizeRaf || !this.state.open || this.pipWin) return;
        this.resizeRaf = requestAnimationFrame(() => {
          this.resizeRaf = 0;
          this.clampIntoViewport();
        });
      });
      document.addEventListener('visibilitychange', () => {
        if (!this.state.open) return;
        this.reschedulePoll();
        if (!document.hidden) {
          this.pollOnce(false, false);
        }
      });
      document.addEventListener('fullscreenchange', () => {
        if (!this.state.open || this.pipWin) return;
        this.closeContextMenu();
        this.syncMountContainer();
        this.clampIntoViewport();
      });
    }

    getMountContainer() {
      try {
        const fs = document.fullscreenElement;
        if (fs && fs.nodeType === 1) return fs;
      } catch (_) {}
      return document.body || document.documentElement;
    }

    syncMountContainer() {
      if (this.pipWin || !this.el?.win) return;
      const target = this.getMountContainer();
      if (target && this.el.win.parentNode !== target) {
        target.appendChild(this.el.win);
      }
    }

    notifyTypingActivity() {
      try {
        API.v2?.notifyTypingActivity?.();
      } catch (_) {}
    }

    hostWait(ms) {
      return new Promise((resolve) => {
        const w = this.getHostWin();
        let done = false;
        let tid = 0;
        const entry = {
          win: w,
          cancelAndResolve: () => {
            if (done) return;
            done = true;
            this._activeHostWaits.delete(entry);
            try {
              (entry.win || window).clearTimeout(tid);
            } catch (_) {}
            resolve();
          },
        };
        this._activeHostWaits.add(entry);
        try {
          tid = (w || window).setTimeout(entry.cancelAndResolve, ms);
        } catch (_) {
          entry.win = window;
          tid = window.setTimeout(entry.cancelAndResolve, ms);
        }
      });
    }

    clearHostTimers(targetWin) {
      if (!targetWin) return;
      if (this.pollTimer && this.pollTimerWin === targetWin) {
        this.clearPollInterval();
      }
      if (this.moPollTimer && this.moPollWin === targetWin) {
        this.cancelMutationPoll();
      }
      if (this.postSendRefreshTimer && this.postSendRefreshWin === targetWin) {
        try {
          targetWin.clearTimeout(this.postSendRefreshTimer);
        } catch (_) {}
        this.postSendRefreshTimer = 0;
        this.postSendRefreshWin = null;
      }
      if (this.sendAnimTimer && this.sendAnimWin === targetWin) {
        try {
          targetWin.clearTimeout(this.sendAnimTimer);
        } catch (_) {}
        this.sendAnimTimer = 0;
        this.sendAnimWin = null;
      }
      if (this.miniToastTimer && this.miniToastWin === targetWin) {
        try {
          targetWin.clearTimeout(this.miniToastTimer);
        } catch (_) {}
        this.miniToastTimer = 0;
        this.miniToastWin = null;
      }
      for (const entry of Array.from(this._activeHostWaits)) {
        if (entry.win === targetWin) {
          entry.cancelAndResolve();
        }
      }
    }

    // rAF on the window that actually hosts the float (PiP window when open): the opener's rAF
    // is paused while the main tab is hidden, which is the normal state while using PiP.
    raf(fn) {
      const w = this.getHostWin();
      try {
        return w.requestAnimationFrame(fn);
      } catch (_) {
        return requestAnimationFrame(fn);
      }
    }

    getLiveConvId() {
      const list = API.getPrimaryList();
      if (!list) return '';
      const id = API.getInternals(list)?.convId || '';
      return id && id !== 'default' ? id : '';
    }

    getHostDoc() {
      return this.pipWin ? this.pipWin.document : document;
    }

    getHostWin() {
      return this.pipWin || window;
    }

    buildDom() {
      const win = document.createElement('div');
      win.className = 'dy-im-float-win is-hidden';

      const shimmer = document.createElement('div');
      shimmer.className = 'dy-im-float-shimmer';

      const sheen = document.createElement('div');
      sheen.className = 'dy-im-float-sheen';

      // Header
      const header = document.createElement('div');
      header.className = 'dy-im-float-header';

      const titleGroup = document.createElement('div');
      titleGroup.className = 'dy-im-float-title-group';

      const dot = document.createElement('span');
      dot.className = 'dy-im-float-dot';

      const avatar = document.createElement('img');
      avatar.className = 'dy-im-float-avatar';
      avatar.style.display = 'none';

      const title = document.createElement('span');
      title.className = 'dy-im-float-title';
      title.textContent = '最新消息';

      const badge = document.createElement('span');
      badge.className = 'dy-im-float-badge';

      titleGroup.append(dot, avatar, title, badge);

      const actions = document.createElement('div');
      actions.className = 'dy-im-float-actions';

      const dimBtn = document.createElement('button');
      dimBtn.type = 'button';
      dimBtn.className = 'dy-im-float-icon-btn dy-im-float-dim';
      dimBtn.appendChild(createSvg('dim', 13));
      dimBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        this.state.autoDim = !this.state.autoDim;
        saveFloatState(this.state);
        this.syncDimButton();
        this.showMiniToast(this.state.autoDim ? '已开启失焦变淡' : '已设为常亮不透明');
      });
      actions.appendChild(dimBtn);

      let pipBtn = null;
      if ('documentPictureInPicture' in window) {
        pipBtn = document.createElement('button');
        pipBtn.type = 'button';
        pipBtn.className = 'dy-im-float-icon-btn';
        pipBtn.title = '弹出独立桌面小窗（画中画置顶）';
        pipBtn.appendChild(createSvg('pip', 13));
        pipBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          this.togglePiP();
        });
        actions.appendChild(pipBtn);
      }

      const collapseBtn = document.createElement('button');
      collapseBtn.type = 'button';
      collapseBtn.className = 'dy-im-float-icon-btn dy-im-float-collapse';
      collapseBtn.title = '折叠/展开悬浮窗（双击标题栏也可切换）';
      collapseBtn.appendChild(createSvg('min', 13));
      collapseBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        this.setCollapsed(!this.state.collapsed);
      });

      const closeBtn = document.createElement('button');
      closeBtn.type = 'button';
      closeBtn.className = 'dy-im-float-icon-btn';
      closeBtn.title = '关闭悬浮窗';
      closeBtn.appendChild(createSvg('close', 13));
      closeBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        this.close();
      });

      actions.append(collapseBtn, closeBtn);
      header.append(titleGroup, actions);

      header.addEventListener('dblclick', (e) => {
        if (e.target.closest('button') || this.pipWin) return;
        // The first click of a double-click already expanded a collapsed window (header pointerup)
        if (Date.now() - this.clickExpandAt < DBLCLICK_AFTER_EXPAND_MS) return;
        this.setCollapsed(!this.state.collapsed);
      });

      const miniToast = document.createElement('div');
      miniToast.className = 'dy-im-float-mini-toast';

      // Body
      const bodyWrap = document.createElement('div');
      bodyWrap.className = 'dy-im-float-body-wrap';

      const body = document.createElement('div');
      body.className = 'dy-im-float-body';
      body.addEventListener('wheel', () => this.closeContextMenu(), { passive: true });
      body.addEventListener('touchmove', () => this.closeContextMenu(), { passive: true });
      body.addEventListener('scroll', () => {
        const dist = body.scrollHeight - body.clientHeight - body.scrollTop;
        this.userScrolledUp = dist > 52;
        if (!this.userScrolledUp) {
          this.unreadCount = 0;
          this.updateBadges();
        }
      }, { passive: true });

      const newPill = document.createElement('button');
      newPill.type = 'button';
      newPill.className = 'dy-im-float-new-pill';
      newPill.textContent = '↓ 回到最新';
      newPill.addEventListener('click', () => {
        this.scrollBodyToBottom(true);
        this.unreadCount = 0;
        this.updateBadges();
      });

      bodyWrap.append(body, newPill);

      // Quote-Reply Bar
      const replyWrap = document.createElement('div');
      replyWrap.className = 'dy-im-float-reply-wrap';
      const replyInner = document.createElement('div');
      replyInner.className = 'dy-im-float-reply-inner';
      const replyBar = document.createElement('div');
      replyBar.className = 'dy-im-float-reply-bar';
      const replyAccent = document.createElement('div');
      replyAccent.className = 'dy-im-float-reply-accent';
      const replyTextWrap = document.createElement('div');
      replyTextWrap.className = 'dy-im-float-reply-text';
      const replyWho = document.createElement('div');
      replyWho.className = 'dy-im-float-reply-who';
      const replySnippet = document.createElement('div');
      replySnippet.className = 'dy-im-float-reply-snippet';
      replyTextWrap.append(replyWho, replySnippet);
      const replyCancel = document.createElement('button');
      replyCancel.type = 'button';
      replyCancel.className = 'dy-im-float-reply-cancel';
      replyCancel.title = '取消回复（Esc）';
      replyCancel.textContent = '×';
      replyCancel.addEventListener('click', () => this.clearReplyTarget());
      replyBar.append(replyAccent, replyTextWrap, replyCancel);
      replyInner.appendChild(replyBar);
      replyWrap.appendChild(replyInner);

      // Footer
      const footer = document.createElement('div');
      footer.className = 'dy-im-float-footer';

      const input = document.createElement('textarea');
      input.className = 'dy-im-float-input';
      input.rows = 1;
      input.placeholder = '快速回复（右键消息可引用，Enter 发送）';

      const sendBtn = document.createElement('button');
      sendBtn.type = 'button';
      sendBtn.className = 'dy-im-float-send';
      sendBtn.title = '发送（Enter）';
      sendBtn.appendChild(createSvg('send', 15));

      const syncInputUi = () => {
        input.style.height = 'auto';
        const maxH = win.classList.contains('is-short') ? 48 : 76;
        const minH = win.classList.contains('is-compact') ? 28 : (win.classList.contains('is-wide') ? 36 : 32);
        input.style.height = `${Math.min(maxH, Math.max(minH, input.scrollHeight))}px`;
        const ready = input.value.trim().length > 0 && !this.sending;
        sendBtn.classList.toggle('is-ready', ready);
      };

      input.addEventListener('input', syncInputUi);
      input.addEventListener('focus', () => this.notifyTypingActivity());
      // Remember which conversation a draft was started in, so it can't silently go to another friend.
      // Prefer the conversation currently rendered in the float (lastConvId) over getLiveConvId() so
      // typing during a poll-lag window still binds to the friend the user is looking at.
      input.addEventListener('input', () => {
        this.notifyTypingActivity();
        if (!input.value.trim()) {
          this.draftConvId = '';
        } else if (!this.draftConvId) {
          const shownConvId = this.lastConvId && this.lastConvId !== 'default' ? this.lastConvId : '';
          this.draftConvId = shownConvId || this.getLiveConvId();
        }
      });
      input.addEventListener('paste', (e) => {
        this.notifyTypingActivity();
        const cd = e.clipboardData;
        if (!cd) return;
        const plainText = typeof cd.getData === 'function' ? cd.getData('text/plain') : '';
        if (plainText && plainText.trim()) return;
        let hasImage = false;
        if (cd.items && cd.items.length) {
          for (let i = 0; i < cd.items.length; i++) {
            const it = cd.items[i];
            if (it && typeof it.type === 'string' && it.type.startsWith('image/')) {
              hasImage = true;
              break;
            }
          }
        }
        if (!hasImage && cd.files && cd.files.length) {
          for (let i = 0; i < cd.files.length; i++) {
            const f = cd.files[i];
            if (f && typeof f.type === 'string' && f.type.startsWith('image/')) {
              hasImage = true;
              break;
            }
          }
        }
        if (!hasImage && Array.isArray(cd.types)) {
          hasImage = cd.types.some((t) => typeof t === 'string' && t.startsWith('image/'));
        }
        if (hasImage) {
          const pasteKey = isMacPlatform() ? '⌘V' : 'Ctrl+V';
          this.showMiniToast(`悬浮窗暂不支持直接贴图，请切回右侧主聊天框按 ${pasteKey} 发送`);
        }
      });
      // Isolate typing from Douyin global video hotkeys (Space/M/X/Z/Arrow keys on keydown/keyup/keypress)
      input.addEventListener('keyup', (e) => e.stopPropagation());
      input.addEventListener('keypress', (e) => e.stopPropagation());
      input.addEventListener('keydown', (e) => {
        e.stopPropagation();
        this.notifyTypingActivity();
        if (e.isComposing || e.keyCode === 229) return;
        if (e.key === 'Escape' && this.replyTarget) {
          e.preventDefault();
          this.clearReplyTarget();
          return;
        }
        if (
          e.key === 'Enter' &&
          !e.shiftKey &&
          !e.altKey &&
          !e.ctrlKey &&
          !e.metaKey &&
          !e.isComposing &&
          e.keyCode !== 229
        ) {
          e.preventDefault();
          this.sendQuickReply();
        }
      });

      sendBtn.addEventListener('click', () => this.sendQuickReply());
      footer.append(input, sendBtn);

      // 8-way resize handles
      const dirs = ['n', 's', 'e', 'w', 'nw', 'ne', 'sw', 'se'];
      const resizeHandles = dirs.map((dir) => {
        const h = document.createElement('div');
        h.className = `dy-im-float-rz dy-im-float-rz-${dir}`;
        h.dataset.dir = dir;
        return h;
      });

      // Prevent wheel events inside the floating window from bubbling to Douyin's feed switcher
      win.addEventListener('wheel', (e) => {
        if (!e.ctrlKey && !e.metaKey) e.stopPropagation();
      }, { passive: true });

      win.append(shimmer, sheen, header, miniToast, bodyWrap, replyWrap, footer, ...resizeHandles);
      (this.getMountContainer() || document.body).appendChild(win);

      this.el = {
        win,
        shimmer,
        sheen,
        header,
        dot,
        avatar,
        title,
        badge,
        dimBtn,
        pipBtn,
        collapseBtn,
        closeBtn,
        miniToast,
        bodyWrap,
        body,
        newPill,
        replyWrap,
        replyWho,
        replySnippet,
        footer,
        input,
        sendBtn,
        resizeHandles,
        syncInputUi,
      };

      this.syncDimButton();
      this.bindDragAndResize();
      this.bindSpecularGlow();
    }

    // rAF-throttled specular glow with cached bounding box (zero layout reads on high-Hz mouse move)
    bindSpecularGlow() {
      const { win } = this.el;
      win.addEventListener('pointerenter', () => {
        this.cachedWinRect = win.getBoundingClientRect();
      }, { passive: true });

      win.addEventListener('pointermove', (e) => {
        this.pendingMouse = { x: e.clientX, y: e.clientY };
        if (this.specularRaf) return;
        this.specularRaf = this.raf(() => {
          this.specularRaf = 0;
          if (!this.pendingMouse) return;
          const r = this.cachedWinRect || win.getBoundingClientRect();
          this.cachedWinRect = r;
          win.style.setProperty('--mx', `${Math.round(this.pendingMouse.x - r.left)}px`);
          win.style.setProperty('--my', `${Math.round(this.pendingMouse.y - r.top)}px`);
        });
      }, { passive: true });
    }

    shouldStayBright() {
      if (!this.state.autoDim || this.pipWin) return true;
      if (this.isHovered || this.isDraggingOrResizing || this.ctxMenuEl) return true;
      const doc = this.getHostDoc();
      if (this.el.win.contains(doc.activeElement) && doc.activeElement !== doc.body) return true;
      if (this.isPointerActive) return true;
      return false;
    }

    refreshOpacityState(delayMs = 420) {
      const { win } = this.el;
      clearTimeout(this.dimTimer);
      if (this.shouldStayBright()) {
        win.classList.remove('is-dimmed');
        win.classList.toggle('is-engaged', this.isPointerActive || (win.contains(this.getHostDoc().activeElement) && this.getHostDoc().activeElement !== this.getHostDoc().body));
        return;
      }
      win.classList.remove('is-engaged');
      this.dimTimer = setTimeout(() => {
        if (!this.shouldStayBright()) {
          win.classList.add('is-dimmed');
        }
      }, delayMs);
    }

    bindFocusOpacity() {
      const { win } = this.el;

      win.addEventListener('pointerenter', () => {
        this.isHovered = true;
        this.refreshOpacityState(0);
      });

      win.addEventListener('pointerleave', () => {
        this.isHovered = false;
        this.refreshOpacityState(420);
      });

      win.addEventListener('pointerdown', () => {
        this.isPointerActive = true;
        this.refreshOpacityState(0);
      }, true);

      win.addEventListener('focusin', () => {
        this.isPointerActive = true;
        this.refreshOpacityState(0);
      });

      win.addEventListener('focusout', () => {
        setTimeout(() => {
          const doc = this.getHostDoc();
          if (!win.contains(doc.activeElement)) {
            this.isPointerActive = false;
            this.refreshOpacityState(360);
          }
        }, 0);
      });

      document.addEventListener('pointerdown', (e) => {
        if (!this.state.open) return;
        if (this.ctxMenuEl && !this.ctxMenuEl.contains(e.target)) {
          this.closeContextMenu();
        }
        if (!win.contains(e.target) && !(this.ctxMenuEl && this.ctxMenuEl.contains(e.target))) {
          this.isPointerActive = false;
          this.refreshOpacityState(340);
        }
      }, true);

      document.addEventListener('keydown', (e) => {
        if (!this.state.open) return;
        if (e.isComposing || e.keyCode === 229) return;
        if (e.key === 'Escape' && this.ctxMenuEl) {
          this.closeContextMenu();
        }
      }, true);
    }

    syncDimButton() {
      const { dimBtn } = this.el;
      dimBtn.classList.toggle('is-active', this.state.autoDim);
      dimBtn.title = this.state.autoDim
        ? '失焦自动变淡已开启（悬停或点击恢复高亮，点击切换常亮）'
        : '常亮不透明模式（点击开启失焦自动变淡）';
      this.refreshOpacityState(220);
    }

    triggerWakePulse() {
      const { win } = this.el;
      clearTimeout(this.wakeTimer);
      win.classList.remove('is-waking');
      void win.offsetWidth;
      win.classList.add('is-waking');
      this.wakeTimer = setTimeout(() => {
        win.classList.remove('is-waking');
      }, 1550);
    }

    observeResponsiveSize() {
      const { win, input, syncInputUi } = this.el;
      const updateTiers = (w, h) => {
        if (win.classList.contains('is-collapsed') || win.classList.contains('is-hidden')) return;
        this.cachedWinRect = win.getBoundingClientRect();
        const isCompact = w < 276;
        const isWide = w >= 420 && h >= 360;
        const isShort = h < 300;
        win.classList.toggle('is-compact', isCompact);
        win.classList.toggle('is-wide', isWide);
        win.classList.toggle('is-short', isShort);
        const nextPh = isCompact
          ? '回复 (Enter)'
          : (isWide ? '输入回复，右键任意消息可引用回复（Enter 发送，Shift+Enter 换行）' : '快速回复（右键消息可引用，Enter 发送）');
        if (input.placeholder !== nextPh) input.placeholder = nextPh;
        syncInputUi();
        if (!this.userScrolledUp) {
          this.raf(() => this.scrollBodyToBottom(false));
        }
      };

      if (typeof ResizeObserver === 'function') {
        this.resizeObserver = new ResizeObserver((entries) => {
          if (!this.state.open) return;
          const r = entries[0]?.contentRect;
          if (r && r.width > 0 && r.height > 0) {
            updateTiers(r.width, r.height);
          }
        });
        this.resizeObserver.observe(win);
      }
      this._updateTiers = updateTiers;
    }

    bindDragAndResize() {
      const { win, header, resizeHandles } = this.el;

      // Drag by header
      header.addEventListener('pointerdown', (e) => {
        if (e.button !== 0 || e.ctrlKey) return;
        if (this.pipWin) return;
        if (e.target.closest('button')) return;
        e.preventDefault();
        this.closeContextMenu();
        const rect = win.getBoundingClientRect();
        const startX = e.clientX;
        const startY = e.clientY;
        const origLeft = rect.left;
        const origTop = rect.top;
        let moved = false;
        let finished = false;
        try { header.setPointerCapture?.(e.pointerId); } catch (_) {}

        const onMove = (ev) => {
          const dx = ev.clientX - startX;
          const dy = ev.clientY - startY;
          if (!moved && (Math.abs(dx) > 3 || Math.abs(dy) > 3)) {
            moved = true;
            this.isDraggingOrResizing = true;
            win.classList.add('is-dragging');
          }
          if (!moved) return;
          const nextLeft = Math.max(8, Math.min(Math.max(8, window.innerWidth - rect.width - 8), origLeft + dx));
          const nextTop = Math.max(8, Math.min(Math.max(8, window.innerHeight - 44), origTop + dy));
          this.state.x = Math.round(nextLeft);
          this.state.y = Math.round(nextTop);
          win.style.left = `${this.state.x}px`;
          win.style.top = `${this.state.y}px`;
          win.style.right = 'auto';
          win.style.bottom = 'auto';
        };

        const onUp = () => {
          if (finished) return;
          finished = true;
          try { header.releasePointerCapture?.(e.pointerId); } catch (_) {}
          window.removeEventListener('pointermove', onMove);
          window.removeEventListener('pointerup', onUp);
          window.removeEventListener('pointercancel', onUp);
          window.removeEventListener('blur', onUp);
          this.isDraggingOrResizing = false;
          win.classList.remove('is-dragging');
          this.cachedWinRect = win.getBoundingClientRect();
          if (moved) {
            this.isPointerActive = false;
            saveFloatState(this.state);
            this.refreshOpacityState(420);
          } else if (this.state.collapsed) {
            this.clickExpandAt = Date.now();
            this.setCollapsed(false);
          }
        };

        window.addEventListener('pointermove', onMove);
        window.addEventListener('pointerup', onUp);
        window.addEventListener('pointercancel', onUp);
        window.addEventListener('blur', onUp);
      });

      // 8-direction resize handles
      for (const handle of resizeHandles) {
        handle.addEventListener('pointerdown', (e) => {
          if (e.button !== 0 || e.ctrlKey) return;
          if (this.pipWin || this.state.collapsed) return;
          e.preventDefault();
          e.stopPropagation();
          this.closeContextMenu();
          const dir = handle.dataset.dir;
          const rect = win.getBoundingClientRect();
          const startX = e.clientX;
          const startY = e.clientY;
          const origLeft = rect.left;
          const origTop = rect.top;
          const origW = rect.width;
          const origH = rect.height;
          const vw = window.innerWidth;
          const vh = window.innerHeight;
          const maxH = Math.min(MAX_H, Math.max(MIN_H, vh - 16));
          const maxW = Math.min(MAX_W, Math.max(MIN_W, vw - 16));

          this.isDraggingOrResizing = true;
          let finished = false;
          try { handle.setPointerCapture?.(e.pointerId); } catch (_) {}
          win.classList.add('is-resizing');
          win.style.left = `${Math.round(origLeft)}px`;
          win.style.top = `${Math.round(origTop)}px`;
          win.style.right = 'auto';
          win.style.bottom = 'auto';

          const onMove = (ev) => {
            const dx = ev.clientX - startX;
            const dy = ev.clientY - startY;

            let nextLeft = origLeft;
            let nextTop = origTop;
            let nextW = origW;
            let nextH = origH;

            if (dir.includes('e')) {
              const eastMaxW = Math.min(maxW, Math.max(MIN_W, vw - origLeft - 8));
              nextW = Math.max(MIN_W, Math.min(eastMaxW, origW + dx));
            }
            if (dir.includes('w')) {
              const proposedW = Math.max(MIN_W, Math.min(maxW, origW - dx));
              nextLeft = origLeft + (origW - proposedW);
              if (nextLeft < 8) {
                nextW = origW + origLeft - 8;
                nextLeft = 8;
              } else {
                nextW = proposedW;
              }
            }
            if (dir.includes('s')) {
              const southMaxH = Math.min(maxH, Math.max(MIN_H, vh - origTop - 8));
              nextH = Math.max(MIN_H, Math.min(southMaxH, origH + dy));
            }
            if (dir.includes('n')) {
              const proposedH = Math.max(MIN_H, Math.min(maxH, origH - dy));
              nextTop = origTop + (origH - proposedH);
              if (nextTop < 8) {
                nextH = origH + origTop - 8;
                nextTop = 8;
              } else {
                nextH = proposedH;
              }
            }

            nextLeft = Math.max(8, Math.min(Math.max(8, vw - nextW - 8), nextLeft));
            nextTop = Math.max(8, Math.min(Math.max(8, vh - nextH - 8), nextTop));

            this.state.x = Math.round(nextLeft);
            this.state.y = Math.round(nextTop);
            this.state.w = Math.round(nextW);
            this.state.h = Math.round(nextH);

            win.style.left = `${this.state.x}px`;
            win.style.top = `${this.state.y}px`;
            win.style.width = `${this.state.w}px`;
            win.style.height = `${this.state.h}px`;
          };

          const onUp = () => {
            if (finished) return;
            finished = true;
            try { handle.releasePointerCapture?.(e.pointerId); } catch (_) {}
            window.removeEventListener('pointermove', onMove);
            window.removeEventListener('pointerup', onUp);
            window.removeEventListener('pointercancel', onUp);
            window.removeEventListener('blur', onUp);
            this.isDraggingOrResizing = false;
            this.isPointerActive = false;
            win.classList.remove('is-resizing');
            this.cachedWinRect = win.getBoundingClientRect();
            saveFloatState(this.state);
            this.refreshOpacityState(420);
          };

          window.addEventListener('pointermove', onMove);
          window.addEventListener('pointerup', onUp);
          window.addEventListener('pointercancel', onUp);
          window.addEventListener('blur', onUp);
        });
      }
    }

    applyGeometry() {
      const { win } = this.el;
      win.style.width = `${this.state.w}px`;
      win.style.height = `${this.state.h}px`;
      if (typeof this.state.x === 'number' && typeof this.state.y === 'number') {
        win.style.left = `${this.state.x}px`;
        win.style.top = `${this.state.y}px`;
        win.style.right = 'auto';
        win.style.bottom = 'auto';
      } else {
        win.style.right = '348px';
        win.style.bottom = '18px';
        win.style.left = 'auto';
        win.style.top = 'auto';
      }
      this.clampIntoViewport();
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const effW = vw > 0 ? Math.min(this.state.w, Math.max(MIN_W, vw - 16)) : this.state.w;
      const effH = vh > 0 ? Math.min(this.state.h, Math.max(MIN_H, vh - 16)) : this.state.h;
      this._updateTiers?.(effW, effH);
    }

    clampIntoViewport() {
      if (this.pipWin || !this.state.open) return;
      const { win } = this.el;
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      if (vw <= 0 || vh <= 0) return;

      const effW = Math.round(Math.min(this.state.w, Math.max(MIN_W, vw - 16)));
      const effH = Math.round(Math.min(this.state.h, Math.max(MIN_H, vh - 16)));
      win.style.width = `${effW}px`;
      win.style.height = `${effH}px`;

      if (typeof this.state.x === 'number' && typeof this.state.y === 'number') {
        const w = this.state.collapsed ? 180 : effW;
        const h = this.state.collapsed ? 44 : effH;
        const clampedX = Math.round(Math.max(8, Math.min(Math.max(8, vw - w - 8), this.state.x)));
        const clampedY = Math.round(Math.max(8, Math.min(Math.max(8, vh - h - 8), this.state.y)));
        if (clampedX !== this.state.x || clampedY !== this.state.y) {
          this.state.x = clampedX;
          this.state.y = clampedY;
          win.style.left = `${clampedX}px`;
          win.style.top = `${clampedY}px`;
        }
      } else {
        const w = this.state.collapsed ? 180 : effW;
        const h = this.state.collapsed ? 44 : effH;
        const clampedRight = Math.round(Math.max(8, Math.min(348, vw - w - 8)));
        const clampedBottom = Math.round(Math.max(8, Math.min(18, vh - h - 8)));
        win.style.right = `${clampedRight}px`;
        win.style.bottom = `${clampedBottom}px`;
        win.style.left = 'auto';
        win.style.top = 'auto';
      }
      this._updateTiers?.(effW, effH);
      this.cachedWinRect = win.getBoundingClientRect();
    }

    applyVisibility() {
      const { win, collapseBtn } = this.el;
      win.classList.toggle('is-hidden', !this.state.open);
      win.classList.toggle('is-collapsed', this.state.collapsed);
      collapseBtn.replaceChildren(createSvg(this.state.collapsed ? 'expand' : 'min', 13, this.getHostDoc()));
      API.syncAllToolbars?.();
    }

    setCollapsed(val) {
      if (this.pipWin) return;
      this.closeContextMenu();
      this.state.collapsed = !!val;
      this.applyVisibility();
      if (!this.state.collapsed) {
        this.clampIntoViewport();
        this.unreadCount = 0;
        this.updateBadges();
        this._updateTiers?.(this.state.w, this.state.h);
        this.raf(() => this.scrollBodyToBottom(false));
      } else {
        this.cachedWinRect = this.el.win.getBoundingClientRect();
      }
      saveFloatState(this.state);
    }

    open() {
      this.state.open = true;
      this.state.collapsed = false;
      saveFloatState(this.state);
      this.syncMountContainer();
      this.applyGeometry();
      this.applyVisibility();

      const { win } = this.el;
      win.classList.remove('is-dimmed', 'is-entering');
      void win.offsetWidth;
      win.classList.add('is-entering');
      setTimeout(() => win.classList.remove('is-entering'), 760);

      // Start bright on open; if user doesn't hover or click in within 1.8s, smoothly dim
      this.isPointerActive = false;
      this.refreshOpacityState(1800);

      this.resetRenderCache();
      // startPollingIfOpen() performs the single initial (cascade) render
      this.startPollingIfOpen();
    }

    resetRenderCache() {
      this.lastFastKey = '';
      this.lastSignature = '';
      this.lastRecalledSig = '';
      this.lastRenderedTs = 0;
      this.renderedIds = [];
    }

    close() {
      this.state.open = false;
      clearTimeout(this.dimTimer);
      clearTimeout(this.wakeTimer);
      this.closeContextMenu();
      this.clearReplyTarget();
      this.clearHostTimers(this.pipWin);
      this.clearHostTimers(window);
      try {
        if (this.el.win.contains(this.getHostDoc().activeElement)) {
          this.getHostDoc().activeElement?.blur?.();
        }
      } catch (_) {}
      if (this.pipWin) {
        const closingPip = this.pipWin;
        try {
          closingPip.close();
        } catch (_) {}
      }
      this.isPointerActive = false;
      this.isHovered = false;
      saveFloatState(this.state);
      this.stopPolling();
      this.applyVisibility();
    }

    toggle() {
      if (this.state.open) this.close();
      else this.open();
    }

    showMiniToast(text) {
      const { miniToast } = this.el;
      if (this.miniToastTimer) {
        try {
          (this.miniToastWin || window).clearTimeout(this.miniToastTimer);
        } catch (_) {}
        this.miniToastTimer = 0;
        this.miniToastWin = null;
      }
      miniToast.textContent = text;
      miniToast.classList.add('is-visible');
      const hostWin = this.getHostWin();
      this.miniToastWin = hostWin;
      try {
        this.miniToastTimer = hostWin.setTimeout(() => {
          this.miniToastTimer = 0;
          this.miniToastWin = null;
          miniToast.classList.remove('is-visible');
        }, 1700);
      } catch (_) {
        this.miniToastWin = window;
        this.miniToastTimer = window.setTimeout(() => {
          this.miniToastTimer = 0;
          this.miniToastWin = null;
          miniToast.classList.remove('is-visible');
        }, 1700);
      }
    }

    setReplyTarget(msg, opName) {
      if (!msg) return;
      this.replyTarget = msg;
      this.replyTargetName = msg.isFromMe ? '自己' : (opName || '对方');
      const { replyWrap, replyWho, replySnippet, input } = this.el;
      replyWho.textContent = `回复 ${this.replyTargetName}`;
      replySnippet.textContent = getMessagePlainSummary(msg);
      replyWrap.classList.add('is-open');
      this.isPointerActive = true;
      this.refreshOpacityState(0);
      this.raf(() => input.focus());
    }

    clearReplyTarget() {
      this.replyTarget = null;
      this.replyTargetName = '';
      this.el.replyWrap.classList.remove('is-open');
    }

    closeContextMenu() {
      if (this.ctxMenuEl) {
        this.ctxMenuEl.remove();
        this.ctxMenuEl = null;
        if (this.state.open) this.refreshOpacityState(420);
      }
      if (this.ctxTargetRow) {
        this.ctxTargetRow.classList.remove('is-context-target');
        this.ctxTargetRow = null;
      }
    }

    openContextMenu(e, msg, opName, rowEl) {
      e.preventDefault();
      e.stopPropagation();
      this.closeContextMenu();

      const doc = this.getHostDoc();
      const hostWin = this.getHostWin();
      const menu = doc.createElement('div');
      menu.className = 'dy-im-float-ctx';

      const items = [
        {
          icon: 'reply',
          label: '回复这条消息',
          action: () => this.setReplyTarget(msg, opName),
        },
      ];

      const plainText = msg?.parsedContent?.text || msg?.parsedContent?.comment || '';
      if (plainText) {
        items.push({
          icon: 'copy',
          label: '复制文字',
          action: async () => {
            try {
              const clip = (hostWin.navigator || navigator).clipboard;
              if (clip && typeof clip.writeText === 'function') {
                await clip.writeText(plainText);
              } else {
                const ta = doc.createElement('textarea');
                ta.value = plainText;
                ta.style.position = 'fixed';
                ta.style.opacity = '0';
                doc.body.appendChild(ta);
                ta.select();
                doc.execCommand('copy');
                ta.remove();
              }
              this.showMiniToast('已复制到剪贴板');
            } catch (_) {
              this.showMiniToast('复制失败');
            }
          },
        });
      }

      if (msg?.clientId) {
        items.push({
          icon: 'locate',
          label: '在主窗定位',
          action: () => this.locateInMain(msg),
        });
      }

      for (const it of items) {
        const btn = doc.createElement('button');
        btn.type = 'button';
        btn.className = 'dy-im-float-ctx-item';
        btn.append(createSvg(it.icon, 13, doc), doc.createTextNode(it.label));
        btn.addEventListener('click', (ev) => {
          ev.stopPropagation();
          this.closeContextMenu();
          it.action();
        });
        menu.appendChild(btn);
      }

      const menuHost = this.pipWin ? doc.body : (this.getMountContainer() || doc.body);
      menuHost.appendChild(menu);

      const mr = menu.getBoundingClientRect();
      const vw = hostWin.innerWidth;
      const vh = hostWin.innerHeight;
      let left = e.clientX;
      let top = e.clientY;
      let originX = 'left';
      let originY = 'top';

      if (left + mr.width > vw - 8) {
        left = Math.max(8, e.clientX - mr.width);
        originX = 'right';
      }
      if (top + mr.height > vh - 8) {
        top = Math.max(8, e.clientY - mr.height);
        originY = 'bottom';
      }

      menu.style.left = `${Math.round(left)}px`;
      menu.style.top = `${Math.round(top)}px`;
      menu.style.transformOrigin = `${originY} ${originX}`;

      this.ctxMenuEl = menu;
      this.ctxTargetRow = rowEl;
      rowEl?.classList.add('is-context-target');
      this.refreshOpacityState(0);
    }

    requestExtensionCssText() {
      return new Promise((resolve) => {
        let settled = false;
        let timer = 0;
        const nonce = `dycss_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
        const prefix = `${nonce}\n`;
        const cleanupNonceAttr = () => {
          try {
            if (document.documentElement?.dataset?.dyCssNonce === nonce) {
              delete document.documentElement.dataset.dyCssNonce;
            }
          } catch (_) {}
        };
        const finish = (css) => {
          if (settled) return;
          settled = true;
          window.removeEventListener('dy-im-anchor:css-ready', onReady);
          clearTimeout(timer);
          cleanupNonceAttr();
          resolve(css || '');
        };
        const onReady = (e) => {
          const raw = typeof e?.detail === 'string' ? e.detail : '';
          if (!raw.startsWith(prefix)) return;
          const css = raw.slice(prefix.length);
          if (
            !css.includes('/* Douyin IM Anchor - Scoped Styles */') ||
            !css.includes('.dy-im-float-win')
          ) {
            return;
          }
          finish(css);
        };
        try {
          if (document.documentElement) {
            document.documentElement.dataset.dyCssNonce = nonce;
          }
        } catch (_) {}
        timer = setTimeout(() => finish(''), 450);
        window.addEventListener('dy-im-anchor:css-ready', onReady);
        window.dispatchEvent(new CustomEvent('dy-im-anchor:need-css', { detail: nonce }));
      });
    }

    async togglePiP() {
      if (!('documentPictureInPicture' in window)) return;
      if (this._pipOpening) return;
      this.closeContextMenu();
      if (this.pipWin) {
        this.pipWin.close();
        return;
      }
      this._pipOpening = true;
      try {
        // Call requestWindow synchronously inside user gesture before any await!
        const pip = await window.documentPictureInPicture.requestWindow({
          width: Math.max(280, this.state.w),
          height: Math.max(360, this.state.h),
        });
        this.pipWin = pip;

        const baseCss = ':root{--dy-spring:cubic-bezier(0.22,1.18,0.36,1);--dy-expo:cubic-bezier(0.16,1,0.3,1);}html,body{margin:0;padding:0;width:100%;height:100%;background:#12141e;overflow:hidden;}\n';
        let copiedCss = await this.requestExtensionCssText();
        if (pip.closed) {
          this.pipWin = null;
          return;
        }
        if (!copiedCss) {
          for (const sheet of document.styleSheets) {
            try {
              for (const rule of sheet.cssRules) {
                if (rule.cssText && (rule.cssText.includes('dy-im-float') || rule.cssText.includes('dy-float-'))) {
                  copiedCss += rule.cssText + '\n';
                }
              }
            } catch (_) {}
          }
        }
        const styleEl = pip.document.createElement('style');
        styleEl.textContent = baseCss + copiedCss;
        pip.document.head.appendChild(styleEl);

        pip.document.addEventListener('pointerdown', (e) => {
          if (this.ctxMenuEl && !this.ctxMenuEl.contains(e.target)) {
            this.closeContextMenu();
          }
        }, true);

        pip.document.addEventListener('keydown', (e) => {
          if (e.isComposing || e.keyCode === 229) return;
          if (e.key === 'Escape' && this.ctxMenuEl) {
            this.closeContextMenu();
          }
        }, true);

        pip.addEventListener('resize', () => {
          this._updateTiers?.(pip.innerWidth, pip.innerHeight);
        });

        this.state.collapsed = false;
        this.el.win.classList.remove('is-collapsed', 'is-dimmed');
        this.el.win.classList.add('is-pip');
        pip.document.body.appendChild(this.el.win);
        // A glow frame queued on the (possibly hidden) opener may never fire; don't let it block new ones
        this.specularRaf = 0;
        this._updateTiers?.(pip.innerWidth, pip.innerHeight);
        this.raf(() => this.scrollBodyToBottom(false));
        this.reschedulePoll();

        pip.addEventListener('pagehide', () => {
          this.closeContextMenu();
          // Timers/rAF queued on the PiP window die with it
          this.clearHostTimers(pip);
          this.specularRaf = 0;
          this.pipWin = null;
          this.el.win.classList.remove('is-pip');
          (this.getMountContainer() || document.body).appendChild(this.el.win);
          this.applyGeometry();
          this.applyVisibility();
          if (this.state.open) {
            this.refreshOpacityState(420);
            this.raf(() => this.scrollBodyToBottom(false));
          }
          this.reschedulePoll();
        });
      } catch (_) {
        this.pipWin = null;
      } finally {
        this._pipOpening = false;
      }
    }

    // Updates are driven by a MutationObserver on the IM list (bound in pollOnce) plus a slow
    // fallback poll; while in PiP with the main tab hidden a steady POLL_MS poll on pipWin keeps PiP live.
    startPollingIfOpen() {
      this.stopPolling();
      if (!this.state.open) return;
      this.pollOnce(true, true);
      this.reschedulePoll();
    }

    clearPollInterval() {
      if (this.pollTimer) {
        try {
          (this.pollTimerWin || window).clearInterval(this.pollTimer);
        } catch (_) {}
        this.pollTimer = 0;
      }
      this.pollTimerMs = 0;
      this.pollTimerWin = null;
    }

    reschedulePoll() {
      if (!this.state.open) {
        this.clearPollInterval();
        return;
      }
      // True 0Hz background when tab is hidden and Document PiP is not active
      if (document.hidden && !this.pipWin) {
        this.clearPollInterval();
        this.cancelMutationPoll();
        return;
      }
      const hostWin = this.getHostWin();
      const ms = (this.pipWin && document.hidden) ? POLL_MS : FALLBACK_POLL_MS;
      if (this.pollTimer && this.pollTimerMs === ms && this.pollTimerWin === hostWin) return;
      this.clearPollInterval();
      this.pollTimerMs = ms;
      this.pollTimerWin = hostWin;
      try {
        this.pollTimer = hostWin.setInterval(() => {
          if (document.hidden && !this.pipWin) {
            this.clearPollInterval();
            return;
          }
          this.pollOnce(false, false);
        }, ms);
      } catch (_) {
        this.pollTimerWin = window;
        this.pollTimer = window.setInterval(() => {
          if (document.hidden && !this.pipWin) {
            this.clearPollInterval();
            return;
          }
          this.pollOnce(false, false);
        }, ms);
      }
    }

    stopPolling() {
      this.clearPollInterval();
      this.cancelMutationPoll();
      this.unbindListObserver();
    }

    bindListObserver(list) {
      if (typeof MutationObserver !== 'function' || !list) return;
      if (this.observedList === list) return;
      this.unbindListObserver();
      // Observe the StackLayout container (not just the list) so a replaced list node is noticed too
      const pageRoot = list.closest('.StackLayoutpagespageRoot, [class*="StackLayoutpagespageRoot"]');
      const root = (pageRoot && pageRoot.parentElement) || list.parentElement || list;
      this.observedList = list;
      this.listObserver = new MutationObserver((records) => this.onListMutations(records));
      this.listObserver.observe(root, { childList: true, subtree: true, characterData: true });
    }

    unbindListObserver() {
      if (this.listObserver) {
        this.listObserver.disconnect();
        this.listObserver = null;
      }
      this.observedList = null;
    }

    onListMutations(records) {
      if (!this.state.open || this.moPollTimer) return;
      if (document.hidden && !this.pipWin) return;
      const list = this.observedList;
      let relevant = !list || !list.isConnected;
      for (let i = 0; !relevant && i < records.length; i++) {
        const rec = records[i];
        // Ignore unrelated container churn (e.g. typing in the native editor, sidebar previews)
        if (list.contains(rec.target)) {
          relevant = true;
          break;
        }
        const added = rec.addedNodes;
        for (let j = 0; j < added.length; j++) {
          const n = added[j];
          if (n.nodeType === 1 && (n.classList.contains(LIST_CLASS) || n.getElementsByClassName(LIST_CLASS).length > 0)) {
            relevant = true;
            break;
          }
        }
      }
      if (relevant) this.scheduleMutationPoll();
    }

    scheduleMutationPoll() {
      if (this.moPollTimer) return;
      // Host window timers: the PiP window is visible, so its timers aren't background-throttled
      const w = this.getHostWin();
      this.moPollWin = w;
      this.moPollTimer = w.setTimeout(() => {
        this.moPollTimer = 0;
        this.moPollWin = null;
        this.pollOnce(false, false);
      }, MUTATION_POLL_DELAY_MS);
    }

    cancelMutationPoll() {
      if (this.moPollTimer) {
        try {
          (this.moPollWin || window).clearTimeout(this.moPollTimer);
        } catch (_) {}
      }
      this.moPollTimer = 0;
      this.moPollWin = null;
    }

    scrollBodyToBottom(smooth = false) {
      const { body } = this.el;
      if (smooth && typeof body.scrollTo === 'function') {
        body.scrollTo({ top: body.scrollHeight, behavior: 'smooth' });
      } else {
        body.scrollTop = body.scrollHeight;
      }
      this.userScrolledUp = false;
    }

    updateBadges() {
      const { badge, newPill } = this.el;
      const showCollapsedBadge = this.state.collapsed && this.unreadCount > 0;
      badge.textContent = this.unreadCount > 99 ? '99+' : `+${this.unreadCount}`;
      badge.classList.toggle('is-visible', showCollapsedBadge);

      const showNewPill = !this.state.collapsed && this.userScrolledUp;
      newPill.textContent = this.unreadCount > 0 ? `↓ ${this.unreadCount} 条新消息` : '↓ 回到最新';
      newPill.classList.toggle('is-visible', showNewPill);
    }

    pollOnce(forceScroll, isInitialCascade = false) {
      if (!this.state.open) return;
      const list = API.getPrimaryList();
      const { dot, title, body } = this.el;

      if (!list) {
        // Fallback poll re-binds when the list comes back; don't keep observing a stale container
        this.unbindListObserver();
        dot.classList.add('is-offline');
        if (this.lastFastKey !== '__offline__') {
          this.lastFastKey = '__offline__';
          if (this.renderedIds.length > 0 && this.lastOpponentName) {
            title.textContent = `最新 · ${this.lastOpponentName}（私信已收起）`;
          } else {
            title.textContent = '最新消息（未打开聊天）';
            body.innerHTML = '<div class="dy-im-float-empty">请先在右侧打开一个好友私信会话，<br>悬浮窗会自动实时同步最新消息。</div>';
          }
        }
        return;
      }

      dot.classList.remove('is-offline');
      this.bindListObserver(list);
      const internals = API.getInternals(list);
      const syProps = internals?.syProps;
      const rows = syProps?.rows;
      const convId = internals?.convId || 'default';
      if (!Array.isArray(rows) || rows.length === 0) {
        // Only treat as a real empty conversation (brand-new DM) when React explicitly gave us
        // an empty rows array and a concrete convId — never on a fiber miss (syProps == null)
        // or a fallback downgrade from a real convId to 'default' / 'name:...'.
        const hasRealPrev =
          !!this.lastConvId && this.lastConvId !== 'default' && !this.lastConvId.startsWith('name:');
        const isFallbackDowngrade = hasRealPrev && convId.startsWith('name:');
        if (Array.isArray(rows) && convId && convId !== 'default' && !isFallbackDowngrade) {
          this.renderEmptyConversation(list, convId, forceScroll);
        }
        return;
      }

      // Fast path: tracks recalled clientIds across visible tail so sliding-window recalls always refresh
      const lastRaw = rows[rows.length - 1];
      let fastRecalledSig = '';
      const tailScanStart = Math.max(0, rows.length - MAX_RENDER_MESSAGES - 20);
      for (let i = tailScanStart; i < rows.length; i++) {
        const msg = rows[i]?.message;
        if (msg?.isRecalled) {
          const rid = msg.clientId || msg.serverId || String(i);
          fastRecalledSig = fastRecalledSig ? `${fastRecalledSig},${rid}` : String(rid);
        }
      }
      const fastKey = `${convId}|${rows.length}|${syProps.version || ''}|${lastRaw?.clientId || ''}|${fastRecalledSig}`;
      if (!forceScroll && fastKey === this.lastFastKey) return;
      this.lastFastKey = fastKey;

      const op = this.applyConvHeader(list, convId);

      const visibleRows = [];
      for (let i = Math.max(0, rows.length - MAX_RENDER_MESSAGES - 20); i < rows.length; i++) {
        const r = rows[i];
        if (r && r.message && r.message.visible !== false && !r.timeOnly) {
          visibleRows.push(r);
        }
      }
      const tail = visibleRows.length > MAX_RENDER_MESSAGES
        ? visibleRows.slice(-MAX_RENDER_MESSAGES)
        : visibleRows;

      const lastMsg = tail[tail.length - 1]?.message;
      const tailKey = lastMsg ? `${lastMsg.clientId || ''}:${lastMsg.serverId || ''}:${lastMsg.isRecalled ? 1 : 0}` : '';
      const recalledIds = [];
      for (let i = 0; i < tail.length; i++) {
        const msg = tail[i].message;
        if (msg?.isRecalled) {
          recalledIds.push(msg.clientId || msg.serverId || String(i));
        }
      }
      const recalledSig = recalledIds.join(',');
      const sig = `${convId}|${rows.length}|${tailKey}|${recalledSig}`;
      if (!forceScroll && sig === this.lastSignature) return;

      const isSameConv = convId === this.lastConvId;
      let addedRows = null;

      // Keyed incremental append fast path: avoids destroying existing <img> stickers/cards & preserves context menus!
      if (
        isSameConv &&
        !isInitialCascade &&
        this.renderedIds.length > 0 &&
        recalledSig === this.lastRecalledSig
      ) {
        const prevLastId = this.renderedIds[this.renderedIds.length - 1];
        const matchIdx = tail.findIndex((r) => r.message?.clientId === prevLastId);
        if (matchIdx >= 0 && matchIdx < tail.length - 1) {
          addedRows = tail.slice(matchIdx + 1);
        } else if (matchIdx === tail.length - 1) {
          this.lastSignature = sig;
          return;
        }
      }

      const prevLastId = this.renderedIds.length ? this.renderedIds[this.renderedIds.length - 1] : '';
      const hasTrulyNewTail = !!(
        isSameConv &&
        lastMsg?.clientId &&
        prevLastId &&
        lastMsg.clientId !== prevLastId &&
        !this.renderedIds.includes(lastMsg.clientId) &&
        !lastMsg.isRecalled
      );
      const addedCount = addedRows
        ? addedRows.filter((r) => !r.message?.isRecalled).length
        : (hasTrulyNewTail ? 1 : 0);
      const wasNearBottom = forceScroll || !isSameConv || !this.userScrolledUp;

      this.lastSignature = sig;
      this.lastConvId = convId;
      this.lastRecalledSig = recalledSig;

      if (!isSameConv) {
        this.unreadCount = 0;
        this.userScrolledUp = false;
        this.clearReplyTarget();
        this.closeContextMenu();
      } else if (addedCount > 0) {
        this.triggerWakePulse();
        if (this.state.collapsed || this.userScrolledUp) {
          this.unreadCount += addedCount;
        }
      }

      if (addedRows) {
        this.appendMessagesIncremental(addedRows, op);
      } else {
        this.renderMessagesFull(tail, op, isInitialCascade || !isSameConv);
      }

      this.renderedIds = tail.map((r) => r.message?.clientId).filter(Boolean);

      if (wasNearBottom) {
        this.scrollBodyToBottom(addedCount > 0 && isSameConv && !forceScroll);
        this.raf(() => this.scrollBodyToBottom(false));
      }
      this.updateBadges();
    }

    applyConvHeader(list, convId) {
      const { avatar, title } = this.el;
      const op = getOpponentMeta(list);
      this.lastOpponentName = op.name;
      const friendKey = `${convId}|${op.name || ''}|${op.avatar || ''}`;
      if (op.name && op.name !== '私信' && friendKey !== this.lastRecordedFriendKey) {
        this.lastRecordedFriendKey = friendKey;
        try {
          API.v2?.recordRecentFriend?.({
            convId,
            name: op.name,
            avatar: op.avatar || '',
            updatedAt: Date.now(),
          });
        } catch (_) {}
      }
      title.textContent = op.name ? `最新 · ${op.name}` : '最新消息';
      if (op.avatar) {
        if (avatar.src !== op.avatar) avatar.src = op.avatar;
        avatar.style.display = '';
      } else {
        avatar.style.display = 'none';
      }
      return op;
    }

    renderEmptyConversation(list, convId, force) {
      const fastKey = `${convId}|empty`;
      if (!force && fastKey === this.lastFastKey) return;
      this.lastFastKey = fastKey;
      const isSameConv = convId === this.lastConvId;
      // Same chat momentarily reporting no rows (reload): keep what is already rendered
      if (isSameConv && this.renderedIds.length > 0) return;

      this.applyConvHeader(list, convId);
      this.lastConvId = convId;
      this.lastSignature = '';
      this.lastRecalledSig = '';
      this.lastRenderedTs = 0;
      this.renderedIds = [];
      if (!isSameConv) {
        this.unreadCount = 0;
        this.userScrolledUp = false;
        this.clearReplyTarget();
        this.closeContextMenu();
      }
      this.el.body.innerHTML = '<div class="dy-im-float-empty">还没有聊天记录，<br>可以在下方输入框发送第一条消息。</div>';
      this.updateBadges();
    }

    resolveLiveMessage(fallbackMsg) {
      const cid = fallbackMsg?.clientId;
      if (!cid) return fallbackMsg;
      try {
        const list = API.getPrimaryList();
        const rows = list ? API.getInternals(list)?.syProps?.rows : null;
        if (Array.isArray(rows)) {
          for (let i = rows.length - 1; i >= 0; i--) {
            const msg = rows[i]?.message;
            if (msg && msg.clientId === cid) return msg;
          }
        }
      } catch (_) {}
      return fallbackMsg;
    }

    buildMessageRowNode(m, op, doc, animClass, staggerIdx) {
      if (m.isRecalled) {
        const rec = doc.createElement('div');
        rec.className = 'dy-im-float-recalled';
        rec.dataset.msgId = m.clientId || '';
        rec.textContent = m.isFromMe ? '你撤回了一条消息' : `${op.name || '对方'}撤回了一条消息`;
        return rec;
      }

      const rowEl = doc.createElement('div');
      rowEl.className = `dy-im-float-row${m.isFromMe ? ' is-me' : ''}`;
      if (m.clientId) rowEl.dataset.msgId = m.clientId;

      if (animClass === 'new') {
        rowEl.classList.add('is-anim-new');
      } else if (animClass === 'cascade') {
        rowEl.classList.add('is-anim-cascade');
        rowEl.style.setProperty('--stagger', String(staggerIdx));
      }

      rowEl.addEventListener('contextmenu', (e) => {
        this.openContextMenu(e, this.resolveLiveMessage(m), op.name, rowEl);
      });

      if (!m.isFromMe && op.avatar) {
        const av = doc.createElement('img');
        av.className = 'dy-im-float-msg-avatar';
        av.src = op.avatar;
        rowEl.appendChild(av);
      }

      const wrap = doc.createElement('div');
      wrap.className = 'dy-im-float-bubble-wrap';
      wrap.appendChild(this.renderMessageContent(m, doc));
      rowEl.appendChild(wrap);

      const rowActs = doc.createElement('div');
      rowActs.className = 'dy-im-float-row-actions';

      const replyAct = doc.createElement('button');
      replyAct.type = 'button';
      replyAct.className = 'dy-im-float-mini-act';
      replyAct.title = '回复这条消息（也可右键点击消息）';
      replyAct.appendChild(createSvg('reply', 12, doc));
      replyAct.addEventListener('click', (e) => {
        e.stopPropagation();
        this.setReplyTarget(this.resolveLiveMessage(m), op.name);
      });
      rowActs.appendChild(replyAct);

      if (m.clientId) {
        const locAct = doc.createElement('button');
        locAct.type = 'button';
        locAct.className = 'dy-im-float-mini-act';
        locAct.title = '在主聊天框定位到这条消息';
        locAct.appendChild(createSvg('locate', 12, doc));
        locAct.addEventListener('click', (e) => {
          e.stopPropagation();
          this.locateInMain(this.resolveLiveMessage(m));
        });
        rowActs.appendChild(locAct);
      }

      rowEl.appendChild(rowActs);
      return rowEl;
    }

    appendMessagesIncremental(newRows, op) {
      const { body } = this.el;
      const doc = this.getHostDoc();
      const frag = doc.createDocumentFragment();

      for (let i = 0; i < newRows.length; i++) {
        const m = newRows[i].message;
        if (!m) continue;
        const ts = m.createdAt instanceof Date ? m.createdAt.getTime() : Number(m.createdAt) || 0;
        if (ts > 0 && (!this.lastRenderedTs || ts - this.lastRenderedTs > 5 * 60 * 1000)) {
          const timeDiv = doc.createElement('div');
          timeDiv.className = 'dy-im-float-time';
          timeDiv.textContent = formatTime(ts);
          frag.appendChild(timeDiv);
          this.lastRenderedTs = ts;
        }
        frag.appendChild(this.buildMessageRowNode(m, op, doc, 'new', 0));
      }

      body.appendChild(frag);

      // Trim excess oldest nodes while keeping DOM bounded to MAX_RENDER_MESSAGES
      let msgNodes = body.querySelectorAll('[data-msg-id]');
      let excess = msgNodes.length - MAX_RENDER_MESSAGES;
      while (excess > 0 && body.firstElementChild) {
        const first = body.firstElementChild;
        if (first.dataset && 'msgId' in first.dataset) excess--;
        first.remove();
      }
      // Clean orphan leading time divider if left behind
      while (body.firstElementChild && body.firstElementChild.classList.contains('dy-im-float-time') && body.children.length > 1 && body.children[1].classList.contains('dy-im-float-time')) {
        body.firstElementChild.remove();
      }
    }

    renderMessagesFull(rows, op, cascadeMode) {
      const { body } = this.el;
      const doc = this.getHostDoc();
      const prevScrollTop = body.scrollTop;
      const frag = doc.createDocumentFragment();
      let lastTs = 0;
      const total = rows.length;

      for (let i = 0; i < total; i++) {
        const m = rows[i].message;
        if (!m) continue;

        const ts = m.createdAt instanceof Date ? m.createdAt.getTime() : Number(m.createdAt) || 0;
        if (ts > 0 && (!lastTs || ts - lastTs > 5 * 60 * 1000)) {
          const timeDiv = doc.createElement('div');
          timeDiv.className = 'dy-im-float-time';
          timeDiv.textContent = formatTime(ts);
          frag.appendChild(timeDiv);
          lastTs = ts;
        }

        const useCascade = cascadeMode && i >= total - 8;
        const stagger = useCascade ? (i - Math.max(0, total - 8)) : 0;
        frag.appendChild(this.buildMessageRowNode(m, op, doc, useCascade ? 'cascade' : '', stagger));
      }

      this.lastRenderedTs = lastTs;
      body.replaceChildren(frag);
      if (this.userScrolledUp) {
        body.scrollTop = prevScrollTop;
      }
    }

    renderMessageContent(m, doc) {
      const pc = m.parsedContent && typeof m.parsedContent === 'object' ? m.parsedContent : {};
      const quoteText = parseReferenceHint(m);

      // 1. Shared Comment
      if (m.type === 105 || (pc.comment && pc.comment_user_name)) {
        const card = doc.createElement('div');
        card.className = 'dy-im-float-card';
        const cover = getFirstUrl(pc.cover_url);
        if (cover) {
          const img = doc.createElement('img');
          img.className = 'dy-im-float-card-thumb';
          img.src = cover;
          img.loading = 'lazy';
          card.appendChild(img);
        }
        const meta = doc.createElement('div');
        meta.className = 'dy-im-float-card-meta';
        const tag = doc.createElement('div');
        tag.className = 'dy-im-float-card-tag';
        tag.textContent = `评论 · @${pc.comment_user_name || ''}`;
        const title = doc.createElement('div');
        title.className = 'dy-im-float-card-title';
        title.textContent = pc.comment || '[分享评论]';
        meta.append(tag, title);
        card.appendChild(meta);
        card.title = '左键在主窗定位 · 右键回复';
        card.addEventListener('click', () => this.locateInMain(m));
        return card;
      }

      // 2. Shared Video / Photo Album
      if (m.type === 8 || m.type === 77 || m.type === 110 || ((pc.itemId || pc.item_id) && pc.cover_url)) {
        const card = doc.createElement('div');
        card.className = 'dy-im-float-card';
        const cover = getFirstUrl(pc.cover_url);
        if (cover) {
          const img = doc.createElement('img');
          img.className = 'dy-im-float-card-thumb';
          img.src = cover;
          img.loading = 'lazy';
          card.appendChild(img);
        }
        const meta = doc.createElement('div');
        meta.className = 'dy-im-float-card-meta';
        const tag = doc.createElement('div');
        tag.className = 'dy-im-float-card-tag';
        tag.textContent = m.type === 77 ? '分享图集' : '分享视频';
        const title = doc.createElement('div');
        title.className = 'dy-im-float-card-title';
        title.textContent = pc.content_title || pc.description || pc.content_name || '[视频]';
        const author = doc.createElement('div');
        author.className = 'dy-im-float-card-author';
        author.textContent = pc.content_name ? `@${pc.content_name}` : '';
        meta.append(tag, title);
        if (author.textContent) meta.appendChild(author);
        card.appendChild(meta);
        card.title = '左键在主窗定位 · 右键回复';
        card.addEventListener('click', () => this.locateInMain(m));
        return card;
      }

      // 3. Sticker / Image
      const imgUrl = getFirstUrl(pc.url) || getFirstUrl(pc.display_url) || getFirstUrl(pc.thumb_url) || getFirstUrl(pc.origin_url);
      if (imgUrl && !pc.text) {
        const bubble = doc.createElement('div');
        bubble.className = 'dy-im-float-bubble is-media';
        const img = doc.createElement('img');
        img.className = 'dy-im-float-sticker';
        img.src = imgUrl;
        img.alt = pc.display_name || '图片/表情';
        img.loading = 'lazy';
        img.addEventListener('load', () => {
          if (!this.userScrolledUp) this.scrollBodyToBottom(false);
        });
        bubble.appendChild(img);
        return bubble;
      }

      // 4. Text / Fallback
      const bubble = doc.createElement('div');
      bubble.className = 'dy-im-float-bubble';
      if (quoteText) {
        const q = doc.createElement('div');
        q.className = 'dy-im-float-quote';
        q.textContent = quoteText;
        bubble.appendChild(q);
      }
      const txt = doc.createElement('span');
      txt.textContent = pc.text || pc.msgHint || pc.display_name || `[消息类型 ${m.type ?? ''}]`;
      bubble.appendChild(txt);
      return bubble;
    }

    locateInMain(m) {
      const live = this.resolveLiveMessage(m) || m;
      const ctrl = API.getController();
      if (ctrl && live?.clientId) {
        ctrl.restoreAnchor({
          clientId: live.clientId,
          serverId: live.serverId ? String(live.serverId) : null,
          viewportOffsetTop: 180,
          distFromBottom: 0,
        });
      }
    }

    async sendQuickReply() {
      const { input, sendBtn, syncInputUi } = this.el;
      const text = input.value.trim();
      if (!text || this.sending) return;

      const list = API.getPrimaryList();
      const { editorObj, sendBtn: nativeSendBtn, getReferencedMsg, setReferencedMsg } = findChatInputControls(list);
      if (!editorObj || !nativeSendBtn) {
        this.showMiniToast('请先在右侧打开好友聊天框');
        return;
      }

      // Fail-Closed guard: NEVER allow an unready/empty liveConvId to bypass cross-friend checks
      const liveConvId = this.getLiveConvId();
      if ((this.draftConvId || (this.lastConvId && this.lastConvId !== 'default')) && !liveConvId) {
        this.pollOnce(false, false);
        this.showMiniToast('正在同步当前好友会话，请确认后再发');
        return;
      }

      // Guard: a draft typed while chatting with friend A must not silently go to friend B.
      // Re-arm to the current chat so a second send is a deliberate choice (text is kept).
      if (this.draftConvId && liveConvId && liveConvId !== this.draftConvId) {
        this.draftConvId = liveConvId;
        this.pollOnce(true, false);
        this.showMiniToast('好友已切换，草稿未发送；确认后再发送一次');
        return;
      }
      // Guard against sending a reply meant for friend A into friend B during a rapid conversation switch
      if (this.lastConvId && this.lastConvId !== 'default' && liveConvId && liveConvId !== this.lastConvId) {
        this.pollOnce(true, false);
        this.showMiniToast('好友会话已切换，请确认后再发送');
        return;
      }

      const prevRef = getReferencedMsg();
      const targetReply = this.replyTarget ? this.resolveLiveMessage(this.replyTarget) : null;
      // Fail-Closed quote-reply guard: NEVER silently send unquoted or mis-quoted when hook is missing
      if ((targetReply || prevRef) && typeof setReferencedMsg !== 'function') {
        this.showMiniToast('当前页面版本暂不支持悬浮窗直接引用，请点「定位」后在主窗回复');
        return;
      }

      this.sending = true;
      syncInputUi();

      sendBtn.classList.remove('is-launching');
      void sendBtn.offsetWidth;
      sendBtn.classList.add('is-launching');
      if (this.sendAnimTimer) {
        try {
          (this.sendAnimWin || window).clearTimeout(this.sendAnimTimer);
        } catch (_) {}
      }
      const animHostWin = this.getHostWin();
      this.sendAnimWin = animHostWin;
      try {
        this.sendAnimTimer = animHostWin.setTimeout(() => {
          this.sendAnimTimer = 0;
          this.sendAnimWin = null;
          sendBtn.classList.remove('is-launching');
        }, 400);
      } catch (_) {
        this.sendAnimWin = window;
        this.sendAnimTimer = window.setTimeout(() => {
          this.sendAnimTimer = 0;
          this.sendAnimWin = null;
          sendBtn.classList.remove('is-launching');
        }, 400);
      }

      const rawPrev = editorObj.getText() || '';
      const prevDraft = rawPrev.replace(/\n$/, '');

      try {
        if (typeof setReferencedMsg === 'function') {
          if (targetReply) {
            setReferencedMsg(targetReply);
          } else if (prevRef) {
            // Prevent a plain floating reply from accidentally quoting an unrelated main-input reply target
            setReferencedMsg(undefined);
          }
        }
        editorObj.setText(text);
        await this.hostWait(75);
        nativeSendBtn.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, view: window }));

        input.value = '';
        this.draftConvId = '';
        this.clearReplyTarget();
        syncInputUi();

        await this.hostWait(160);
        if (prevDraft) {
          editorObj.setText(prevDraft);
        }
        if (prevRef && prevRef !== targetReply && typeof setReferencedMsg === 'function') {
          setReferencedMsg(prevRef);
        }

        this.userScrolledUp = false;
        this.pollOnce(true, false);
        if (this.postSendRefreshTimer) {
          try {
            (this.postSendRefreshWin || window).clearTimeout(this.postSendRefreshTimer);
          } catch (_) {}
        }
        const refreshHostWin = this.getHostWin();
        this.postSendRefreshWin = refreshHostWin;
        try {
          this.postSendRefreshTimer = refreshHostWin.setTimeout(() => {
            this.postSendRefreshTimer = 0;
            this.postSendRefreshWin = null;
            this.pollOnce(true, false);
          }, 260);
        } catch (_) {
          this.postSendRefreshWin = window;
          this.postSendRefreshTimer = window.setTimeout(() => {
            this.postSendRefreshTimer = 0;
            this.postSendRefreshWin = null;
            this.pollOnce(true, false);
          }, 260);
        }
      } finally {
        this.sending = false;
        syncInputUi();
        try {
          input.focus();
        } catch (_) {}
      }
    }
  }

  let floatInstance = null;
  function ensureFloat() {
    if (!floatInstance) {
      floatInstance = new FloatingChatWindow();
    }
    return floatInstance;
  }

  API.toggleFloating = () => ensureFloat().toggle();
  API.openFloating = () => ensureFloat().open();
  // Closing never needs to instantiate the window
  API.closeFloating = () => {
    if (floatInstance) floatInstance.close();
  };
  API.isFloatingOpen = () => !!(floatInstance && floatInstance.state.open);
  API.getFloating = () => ensureFloat();
  API.getOpponentMeta = (list) => getOpponentMeta(list || API.getPrimaryList?.());
  API.getCurrentConversationMeta = () => {
    const list = API.getPrimaryList();
    if (!list) return null;
    const convId = API.getInternals?.(list)?.convId || '';
    const op = getOpponentMeta(list);
    if (!op.name || op.name === '私信') return null;
    return { convId: convId || `name:${op.name}`, name: op.name, avatar: op.avatar || '' };
  };
  API.recordConversationFromList = (list, convId) => {
    try {
      const target = list || API.getPrimaryList?.();
      if (!target) return false;
      const op = getOpponentMeta(target);
      if (!op.name || op.name === '私信') return false;
      return !!API.v2?.recordRecentFriend?.({
        convId: convId || API.getInternals?.(target)?.convId || `name:${op.name}`,
        name: op.name,
        avatar: op.avatar || '',
        updatedAt: Date.now(),
      });
    } catch (_) {
      return false;
    }
  };
  API.getRecentFriends = () => (API.v2?.getRecentFriends ? API.v2.getRecentFriends() : []);
  API.replyToMessageInFloat = (msg, opponentName) => {
    if (!msg) return false;
    const fl = ensureFloat();
    if (!fl.state.open) {
      fl.open();
    } else {
      if (fl.state.collapsed) fl.setCollapsed(false);
      fl.pollOnce(false, false);
    }
    const list = API.getPrimaryList();
    const opName = opponentName || fl.lastOpponentName || (list ? getOpponentMeta(list).name : '') || '对方';
    fl.setReplyTarget(msg, opName);
    setTimeout(() => {
      try {
        fl.el?.input?.focus();
      } catch (_) {}
    }, 40);
    return true;
  };

  const initState = loadFloatState();
  if (initState.open) {
    if (document.body) ensureFloat();
    else document.addEventListener('DOMContentLoaded', () => ensureFloat());
  }
})();
