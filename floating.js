(() => {
  'use strict';

  const API = window.__DY_IM_ANCHOR_V1__;
  if (!API || API.__floatingInit) return;
  API.__floatingInit = true;

  const STORAGE_FLOAT_KEY = 'dy_im_anchor_float_v1';
  const MAX_RENDER_MESSAGES = 45;
  const POLL_MS = 280;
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

  function createSvg(type, size = 13) {
    const ns = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('viewBox', '0 0 16 16');
    svg.setAttribute('width', String(size));
    svg.setAttribute('height', String(size));
    svg.setAttribute('fill', 'none');
    const path = document.createElementNS(ns, 'path');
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

  function getFirstUrl(obj) {
    if (!obj) return '';
    if (typeof obj === 'string') return obj;
    if (Array.isArray(obj.url_list) && obj.url_list[0]) return obj.url_list[0];
    if (Array.isArray(obj.urlList) && obj.urlList[0]) return obj.urlList[0];
    return '';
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
      const fk = Object.keys(list).find((k) => k.startsWith('__reactFiber$'));
      let f = fk ? list[fk] : null;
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
      if (img?.src) meta.avatar = img.src;
    }
    return meta;
  }

  // Discover editor instance, native send button, and native setReferencedMsg React hook (duck-typed, no hardcoded indices)
  function findChatInputControls() {
    const editorEl = document.querySelector('.messageEditorinputArea');
    const sendBtn = document.querySelector('.e2e-send-msg-btn');
    let editorObj = null;
    let refStateHook = null;

    if (editorEl) {
      try {
        const fk = Object.keys(editorEl).find((k) => k.startsWith('__reactFiber$'));
        let cur = fk ? editorEl[fk] : null;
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
        const fk = Object.keys(sendBtn).find((k) => k.startsWith('__reactFiber$'));
        let cur = fk ? sendBtn[fk] : null;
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
              // The very next useState after editor is [referencedMessage, setReferencedMsg]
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
      this.lastSignature = '';
      this.lastConvId = '';
      this.lastTailId = '';
      this.knownClientIds = new Set();
      this.unreadCount = 0;
      this.sending = false;
      this.userScrolledUp = false;

      this.replyTarget = null;
      this.replyTargetName = '';
      this.engaged = false;
      this.dimTimer = 0;
      this.wakeTimer = 0;
      this.miniToastTimer = 0;
      this.ctxMenuEl = null;
      this.ctxTargetRow = null;
      this.resizeObserver = null;

      this.buildDom();
      this.applyGeometry();
      this.applyVisibility();
      this.bindFocusOpacity();
      this.observeResponsiveSize();
      this.startPollingIfOpen();

      window.addEventListener('resize', () => this.clampIntoViewport());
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
      dimBtn.className = 'dy-im-float-icon-btn';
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
      collapseBtn.className = 'dy-im-float-icon-btn';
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

      // Double-click header to toggle collapse
      header.addEventListener('dblclick', (e) => {
        if (e.target.closest('button') || this.pipWin) return;
        this.setCollapsed(!this.state.collapsed);
      });

      // Mini toast inside floating window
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
      });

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

      // Smooth collapsible Quote-Reply Bar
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

      // Footer (quick reply)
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
      input.addEventListener('keydown', (e) => {
        e.stopPropagation();
        if (e.key === 'Escape' && this.replyTarget) {
          e.preventDefault();
          this.clearReplyTarget();
          return;
        }
        if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && e.keyCode !== 229) {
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

      win.append(shimmer, sheen, header, miniToast, bodyWrap, replyWrap, footer, ...resizeHandles);
      document.body.appendChild(win);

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

    bindSpecularGlow() {
      const { win } = this.el;
      win.addEventListener('pointermove', (e) => {
        const r = win.getBoundingClientRect();
        win.style.setProperty('--mx', `${Math.round(e.clientX - r.left)}px`);
        win.style.setProperty('--my', `${Math.round(e.clientY - r.top)}px`);
      }, { passive: true });
    }

    bindFocusOpacity() {
      const { win } = this.el;

      const engage = () => {
        clearTimeout(this.dimTimer);
        this.engaged = true;
        win.classList.add('is-engaged');
        win.classList.remove('is-dimmed');
      };

      const scheduleDim = (delayMs = 420) => {
        clearTimeout(this.dimTimer);
        if (!this.state.autoDim || this.pipWin) {
          win.classList.remove('is-dimmed');
          return;
        }
        this.dimTimer = setTimeout(() => {
          const doc = this.getHostDoc();
          const hasFocusInside = win.contains(doc.activeElement);
          if (!this.engaged && !hasFocusInside && !this.ctxMenuEl && !win.matches(':hover')) {
            win.classList.add('is-dimmed');
          }
        }, delayMs);
      };

      win.addEventListener('pointerenter', () => {
        clearTimeout(this.dimTimer);
        win.classList.remove('is-dimmed');
      });

      win.addEventListener('pointerleave', () => {
        scheduleDim(450);
      });

      win.addEventListener('pointerdown', () => {
        engage();
      }, true);

      win.addEventListener('focusin', () => {
        engage();
      });

      win.addEventListener('focusout', () => {
        setTimeout(() => {
          const doc = this.getHostDoc();
          if (!win.contains(doc.activeElement)) {
            this.engaged = false;
            win.classList.remove('is-engaged');
            scheduleDim(350);
          }
        }, 0);
      });

      // Clicking outside the floating window disengages focus so it gracefully dims
      document.addEventListener('pointerdown', (e) => {
        if (this.ctxMenuEl && !this.ctxMenuEl.contains(e.target)) {
          this.closeContextMenu();
        }
        if (this.engaged && !win.contains(e.target) && !(this.ctxMenuEl && this.ctxMenuEl.contains(e.target))) {
          this.engaged = false;
          win.classList.remove('is-engaged');
          scheduleDim(360);
        }
      }, true);

      this._scheduleDim = scheduleDim;
    }

    syncDimButton() {
      const { dimBtn, win } = this.el;
      dimBtn.classList.toggle('is-active', this.state.autoDim);
      dimBtn.title = this.state.autoDim
        ? '失焦自动变淡已开启（悬停或点击恢复高亮，点击切换常亮）'
        : '常亮不透明模式（点击开启失焦自动变淡）';
      if (!this.state.autoDim) {
        win.classList.remove('is-dimmed');
      } else if (!this.engaged && !win.matches(':hover')) {
        this._scheduleDim?.(220);
      }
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
        const isCompact = w < 276;
        const isWide = w >= 420 && h >= 360;
        const isShort = h < 300;
        win.classList.toggle('is-compact', isCompact);
        win.classList.toggle('is-wide', isWide);
        win.classList.toggle('is-short', isShort);
        input.placeholder = isCompact
          ? '回复 (Enter)'
          : (isWide ? '输入回复，右键任意消息可引用回复（Enter 发送，Shift+Enter 换行）' : '快速回复（右键消息可引用，Enter 发送）');
        syncInputUi();
        if (!this.userScrolledUp) {
          requestAnimationFrame(() => this.scrollBodyToBottom(false));
        }
      };

      if (typeof ResizeObserver === 'function') {
        this.resizeObserver = new ResizeObserver((entries) => {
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

        const onMove = (ev) => {
          const dx = ev.clientX - startX;
          const dy = ev.clientY - startY;
          if (Math.abs(dx) > 3 || Math.abs(dy) > 3) {
            if (!moved) {
              moved = true;
              win.classList.add('is-dragging');
            }
          }
          if (!moved) return;
          const nextLeft = Math.max(8, Math.min(window.innerWidth - rect.width - 8, origLeft + dx));
          const nextTop = Math.max(8, Math.min(window.innerHeight - 44, origTop + dy));
          this.state.x = Math.round(nextLeft);
          this.state.y = Math.round(nextTop);
          win.style.left = `${this.state.x}px`;
          win.style.top = `${this.state.y}px`;
          win.style.right = 'auto';
          win.style.bottom = 'auto';
        };

        const onUp = () => {
          window.removeEventListener('pointermove', onMove);
          window.removeEventListener('pointerup', onUp);
          win.classList.remove('is-dragging');
          if (moved) {
            saveFloatState(this.state);
          } else if (this.state.collapsed) {
            this.setCollapsed(false);
          }
        };

        window.addEventListener('pointermove', onMove);
        window.addEventListener('pointerup', onUp);
      });

      // 8-direction resize handles
      for (const handle of resizeHandles) {
        handle.addEventListener('pointerdown', (e) => {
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
          const maxH = Math.min(MAX_H, window.innerHeight - 20);
          const maxW = Math.min(MAX_W, window.innerWidth - 20);

          win.classList.add('is-resizing');
          // Lock to explicit left/top so west/north resizing is rock-solid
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
              nextW = Math.max(MIN_W, Math.min(maxW, origW + dx));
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
              nextH = Math.max(MIN_H, Math.min(maxH, origH + dy));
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

            nextLeft = Math.max(8, Math.min(window.innerWidth - nextW - 8, nextLeft));
            nextTop = Math.max(8, Math.min(window.innerHeight - nextH - 8, nextTop));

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
            window.removeEventListener('pointermove', onMove);
            window.removeEventListener('pointerup', onUp);
            win.classList.remove('is-resizing');
            saveFloatState(this.state);
          };

          window.addEventListener('pointermove', onMove);
          window.addEventListener('pointerup', onUp);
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
      this._updateTiers?.(this.state.w, this.state.h);
    }

    clampIntoViewport() {
      if (this.pipWin || !this.state.open) return;
      const { win } = this.el;
      if (typeof this.state.x === 'number' && typeof this.state.y === 'number') {
        const w = this.state.collapsed ? 180 : this.state.w;
        const clampedX = Math.max(8, Math.min(window.innerWidth - w - 8, this.state.x));
        const clampedY = Math.max(8, Math.min(window.innerHeight - 48, this.state.y));
        if (clampedX !== this.state.x || clampedY !== this.state.y) {
          this.state.x = clampedX;
          this.state.y = clampedY;
          win.style.left = `${clampedX}px`;
          win.style.top = `${clampedY}px`;
        }
      }
    }

    applyVisibility() {
      const { win, collapseBtn } = this.el;
      win.classList.toggle('is-hidden', !this.state.open);
      win.classList.toggle('is-collapsed', this.state.collapsed);
      collapseBtn.replaceChildren(createSvg(this.state.collapsed ? 'expand' : 'min', 13));
      API.syncAllToolbars?.();
    }

    setCollapsed(val) {
      if (this.pipWin) return;
      this.closeContextMenu();
      this.state.collapsed = !!val;
      saveFloatState(this.state);
      this.applyVisibility();
      if (!this.state.collapsed) {
        this.unreadCount = 0;
        this.updateBadges();
        this._updateTiers?.(this.state.w, this.state.h);
        requestAnimationFrame(() => this.scrollBodyToBottom(false));
      }
    }

    open() {
      this.state.open = true;
      this.state.collapsed = false;
      saveFloatState(this.state);
      this.applyGeometry();
      this.applyVisibility();

      // Entrance spring + specular sheen animation
      const { win } = this.el;
      win.classList.remove('is-dimmed', 'is-entering');
      void win.offsetWidth;
      win.classList.add('is-entering');
      setTimeout(() => win.classList.remove('is-entering'), 760);

      this.engaged = true;
      win.classList.add('is-engaged');

      this.lastSignature = '';
      this.knownClientIds.clear();
      this.pollOnce(true, true);
      this.startPollingIfOpen();
    }

    close() {
      this.closeContextMenu();
      this.clearReplyTarget();
      if (this.pipWin) {
        try {
          this.pipWin.close();
        } catch (_) {}
      }
      this.state.open = false;
      this.engaged = false;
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
      clearTimeout(this.miniToastTimer);
      miniToast.textContent = text;
      miniToast.classList.add('is-visible');
      this.miniToastTimer = setTimeout(() => {
        miniToast.classList.remove('is-visible');
      }, 1700);
    }

    setReplyTarget(msg, opName) {
      if (!msg) return;
      this.replyTarget = msg;
      this.replyTargetName = msg.isFromMe ? '自己' : (opName || '对方');
      const { replyWrap, replyWho, replySnippet, input } = this.el;
      replyWho.textContent = `回复 ${this.replyTargetName}`;
      replySnippet.textContent = getMessagePlainSummary(msg);
      replyWrap.classList.add('is-open');
      this.engaged = true;
      this.el.win.classList.add('is-engaged');
      this.el.win.classList.remove('is-dimmed');
      requestAnimationFrame(() => input.focus());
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
              await navigator.clipboard.writeText(plainText);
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
        btn.append(createSvg(it.icon, 13), doc.createTextNode(it.label));
        btn.addEventListener('click', (ev) => {
          ev.stopPropagation();
          this.closeContextMenu();
          it.action();
        });
        menu.appendChild(btn);
      }

      doc.body.appendChild(menu);

      // Position cleanly clamped inside host viewport, setting transform-origin to click corner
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
    }

    async togglePiP() {
      if (!('documentPictureInPicture' in window)) return;
      this.closeContextMenu();
      if (this.pipWin) {
        this.pipWin.close();
        return;
      }
      try {
        const pip = await window.documentPictureInPicture.requestWindow({
          width: Math.max(280, this.state.w),
          height: Math.max(360, this.state.h),
        });
        this.pipWin = pip;

        // Copy scoped styles + CSS variables into PiP window
        const styleEl = pip.document.createElement('style');
        let cssText = ':root{--dy-spring:cubic-bezier(0.22,1.18,0.36,1);--dy-expo:cubic-bezier(0.16,1,0.3,1);}html,body{margin:0;padding:0;width:100%;height:100%;background:#12141e;overflow:hidden;}';
        for (const sheet of document.styleSheets) {
          try {
            for (const rule of sheet.cssRules) {
              if (rule.cssText && (rule.cssText.includes('dy-im-float') || rule.cssText.includes('dy-float-'))) {
                cssText += rule.cssText + '\n';
              }
            }
          } catch (_) {}
        }
        styleEl.textContent = cssText;
        pip.document.head.appendChild(styleEl);

        pip.document.addEventListener('pointerdown', (e) => {
          if (this.ctxMenuEl && !this.ctxMenuEl.contains(e.target)) {
            this.closeContextMenu();
          }
        }, true);

        this.state.collapsed = false;
        this.el.win.classList.remove('is-collapsed', 'is-dimmed');
        this.el.win.classList.add('is-pip');
        pip.document.body.appendChild(this.el.win);
        requestAnimationFrame(() => this.scrollBodyToBottom(false));

        pip.addEventListener('pagehide', () => {
          this.closeContextMenu();
          this.pipWin = null;
          this.el.win.classList.remove('is-pip');
          document.body.appendChild(this.el.win);
          this.applyGeometry();
          this.applyVisibility();
          requestAnimationFrame(() => this.scrollBodyToBottom(false));
        });
      } catch (_) {}
    }

    startPollingIfOpen() {
      this.stopPolling();
      if (!this.state.open) return;
      this.pollOnce(true, true);
      this.pollTimer = setInterval(() => this.pollOnce(false, false), POLL_MS);
    }

    stopPolling() {
      if (this.pollTimer) {
        clearInterval(this.pollTimer);
        this.pollTimer = 0;
      }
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
      const list = document.querySelector('.messageMessageListlist, [class*="messageMessageListlist"]');
      const { dot, avatar, title, body } = this.el;

      if (!list) {
        dot.classList.add('is-offline');
        if (!this.lastSignature) {
          title.textContent = '最新消息（未打开聊天）';
          body.innerHTML = '<div class="dy-im-float-empty">请先在右侧打开一个好友私信会话，<br>悬浮窗会自动实时同步最新消息。</div>';
          this.lastSignature = '__offline__';
        }
        return;
      }

      dot.classList.remove('is-offline');
      const internals = API.getInternals(list);
      const rows = internals?.syProps?.rows;
      const convId = internals?.convId || 'default';
      const op = getOpponentMeta(list);

      title.textContent = op.name ? `最新 · ${op.name}` : '最新消息';
      if (op.avatar) {
        if (avatar.src !== op.avatar) avatar.src = op.avatar;
        avatar.style.display = '';
      } else {
        avatar.style.display = 'none';
      }

      if (!Array.isArray(rows) || rows.length === 0) return;

      const visibleRows = rows.filter((r) => r && r.message && r.message.visible !== false && !r.timeOnly);
      const tail = visibleRows.slice(-MAX_RENDER_MESSAGES);
      const lastMsg = tail[tail.length - 1]?.message;
      const tailId = lastMsg ? `${lastMsg.clientId || ''}:${lastMsg.serverId || ''}:${lastMsg.isRecalled ? 1 : 0}` : '';
      const recalledCount = tail.reduce((acc, r) => acc + (r.message?.isRecalled ? 1 : 0), 0);
      const sig = `${convId}|${visibleRows.length}|${tailId}|${recalledCount}`;

      if (sig === this.lastSignature) return;

      const isSameConv = convId === this.lastConvId;
      let addedCount = 0;
      if (isSameConv && this.lastTailId && tailId !== this.lastTailId) {
        const oldIdx = tail.findIndex((r) => `${r.message.clientId || ''}:${r.message.serverId || ''}:${r.message.isRecalled ? 1 : 0}` === this.lastTailId);
        addedCount = oldIdx >= 0 ? Math.max(0, tail.length - 1 - oldIdx) : 1;
      }

      const wasNearBottom = forceScroll || !isSameConv || !this.userScrolledUp;
      const prevKnown = isSameConv ? new Set(this.knownClientIds) : new Set();

      this.lastSignature = sig;
      this.lastConvId = convId;
      this.lastTailId = tailId;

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

      this.renderMessages(tail, op, prevKnown, isInitialCascade || !isSameConv);

      this.knownClientIds = new Set(tail.map((r) => r.message?.clientId).filter(Boolean));

      if (wasNearBottom) {
        this.scrollBodyToBottom(addedCount > 0 && isSameConv && !forceScroll);
        requestAnimationFrame(() => this.scrollBodyToBottom(false));
      }
      this.updateBadges();
    }

    renderMessages(rows, op, prevKnown, cascadeMode) {
      const { body } = this.el;
      const doc = this.getHostDoc();
      const prevScrollTop = body.scrollTop;
      const frag = doc.createDocumentFragment();
      let lastTs = 0;
      const total = rows.length;

      for (let i = 0; i < total; i++) {
        const r = rows[i];
        const m = r.message;
        if (!m) continue;

        const ts = m.createdAt instanceof Date ? m.createdAt.getTime() : Number(m.createdAt) || 0;
        if (ts > 0 && (!lastTs || ts - lastTs > 5 * 60 * 1000)) {
          const timeDiv = doc.createElement('div');
          timeDiv.className = 'dy-im-float-time';
          timeDiv.textContent = formatTime(ts);
          frag.appendChild(timeDiv);
          lastTs = ts;
        }

        if (m.isRecalled) {
          const rec = doc.createElement('div');
          rec.className = 'dy-im-float-recalled';
          rec.textContent = m.isFromMe ? '你撤回了一条消息' : `${op.name || '对方'}撤回了一条消息`;
          frag.appendChild(rec);
          continue;
        }

        const rowEl = doc.createElement('div');
        rowEl.className = `dy-im-float-row${m.isFromMe ? ' is-me' : ''}`;

        // Spring animations for new arrivals or initial/conv-switch bottom cascade
        const isBrandNew = !cascadeMode && m.clientId && prevKnown.size > 0 && !prevKnown.has(m.clientId);
        if (isBrandNew) {
          rowEl.classList.add('is-anim-new');
        } else if (cascadeMode && i >= total - 8) {
          rowEl.classList.add('is-anim-cascade');
          rowEl.style.setProperty('--stagger', String(i - Math.max(0, total - 8)));
        }

        // Right-click ANY message to reply / copy / locate!
        rowEl.addEventListener('contextmenu', (e) => {
          this.openContextMenu(e, m, op.name, rowEl);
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

        // Compact hover actions: quick Reply + Locate
        const rowActs = doc.createElement('div');
        rowActs.className = 'dy-im-float-row-actions';

        const replyAct = doc.createElement('button');
        replyAct.type = 'button';
        replyAct.className = 'dy-im-float-mini-act';
        replyAct.title = '回复这条消息（也可右键点击消息）';
        replyAct.appendChild(createSvg('reply', 12));
        replyAct.addEventListener('click', (e) => {
          e.stopPropagation();
          this.setReplyTarget(m, op.name);
        });
        rowActs.appendChild(replyAct);

        if (m.clientId) {
          const locAct = doc.createElement('button');
          locAct.type = 'button';
          locAct.className = 'dy-im-float-mini-act';
          locAct.title = '在主聊天框定位到这条消息';
          locAct.appendChild(createSvg('locate', 12));
          locAct.addEventListener('click', (e) => {
            e.stopPropagation();
            this.locateInMain(m);
          });
          rowActs.appendChild(locAct);
        }

        rowEl.appendChild(rowActs);
        frag.appendChild(rowEl);
      }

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
      const ctrl = API.getController();
      if (ctrl && m?.clientId) {
        ctrl.restoreAnchor({
          clientId: m.clientId,
          serverId: m.serverId ? String(m.serverId) : null,
          viewportOffsetTop: 180,
          distFromBottom: 0,
        });
      }
    }

    async sendQuickReply() {
      const { input, sendBtn, syncInputUi } = this.el;
      const text = input.value.trim();
      if (!text || this.sending) return;

      const { editorObj, sendBtn: nativeSendBtn, getReferencedMsg, setReferencedMsg } = findChatInputControls();
      if (!editorObj || !nativeSendBtn) {
        this.showMiniToast('请先在右侧打开好友聊天框');
        return;
      }

      this.sending = true;
      syncInputUi();

      // Send button launch micro-animation
      sendBtn.classList.remove('is-launching');
      void sendBtn.offsetWidth;
      sendBtn.classList.add('is-launching');
      setTimeout(() => sendBtn.classList.remove('is-launching'), 400);

      const wait = (ms) => new Promise((r) => setTimeout(r, ms));
      const rawPrev = editorObj.getText() || '';
      const prevDraft = rawPrev.replace(/\n$/, '');
      const prevRef = getReferencedMsg();
      const targetReply = this.replyTarget;

      try {
        if (targetReply && typeof setReferencedMsg === 'function') {
          setReferencedMsg(targetReply);
        }
        editorObj.setText(text);
        await wait(75);
        nativeSendBtn.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, view: window }));

        input.value = '';
        this.clearReplyTarget();
        syncInputUi();

        await wait(160);
        if (prevDraft) {
          editorObj.setText(prevDraft);
        }
        if (prevRef && prevRef !== targetReply && typeof setReferencedMsg === 'function') {
          setReferencedMsg(prevRef);
        }

        this.userScrolledUp = false;
        this.pollOnce(true, false);
        setTimeout(() => this.pollOnce(true, false), 260);
      } finally {
        this.sending = false;
        syncInputUi();
        input.focus();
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
  API.closeFloating = () => ensureFloat().close();
  API.isFloatingOpen = () => !!(floatInstance && floatInstance.state.open);
  API.getFloating = () => ensureFloat();

  const initState = loadFloatState();
  if (initState.open) {
    if (document.body) ensureFloat();
    else document.addEventListener('DOMContentLoaded', () => ensureFloat());
  }
})();
