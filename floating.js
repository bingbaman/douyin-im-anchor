(() => {
  'use strict';

  const API = window.__DY_IM_ANCHOR_V1__;
  if (!API || API.__floatingInit) return;
  API.__floatingInit = true;

  const STORAGE_FLOAT_KEY = 'dy_im_anchor_float_v1';
  const MAX_RENDER_MESSAGES = 45;
  const POLL_MS = 280;

  function loadFloatState() {
    try {
      const raw = localStorage.getItem(STORAGE_FLOAT_KEY);
      if (raw) {
        const p = JSON.parse(raw);
        if (p && typeof p === 'object') {
          return {
            open: !!p.open,
            collapsed: !!p.collapsed,
            x: typeof p.x === 'number' ? p.x : null,
            y: typeof p.y === 'number' ? p.y : null,
            w: typeof p.w === 'number' ? Math.max(260, Math.min(520, p.w)) : 320,
            h: typeof p.h === 'number' ? Math.max(300, Math.min(760, p.h)) : 460,
          };
        }
      }
    } catch (_) {}
    return { open: false, collapsed: false, x: null, y: null, w: 320, h: 460 };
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
    }
    svg.appendChild(path);
    return svg;
  }

  function formatTime(dateVal) {
    const d = dateVal instanceof Date ? dateVal : new Date(dateVal);
    if (Number.isNaN(d.getTime())) return '';
    const hh = String(d.getHours()).padStart(2, '0');
    const mm = String(d.getMinutes()).padStart(2, '0');
    return `${hh}:${mm}`;
  }

  function getFirstUrl(obj) {
    if (!obj) return '';
    if (typeof obj === 'string') return obj;
    if (Array.isArray(obj.url_list) && obj.url_list[0]) return obj.url_list[0];
    if (Array.isArray(obj.urlList) && obj.urlList[0]) return obj.urlList[0];
    return '';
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

  function findChatEditorAndSendBtn() {
    const editorEl = document.querySelector('.messageEditorinputArea');
    const sendBtn = document.querySelector('.e2e-send-msg-btn');
    let editorObj = null;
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
    return { editorEl, editorObj, sendBtn };
  }

  class FloatingChatWindow {
    constructor() {
      this.state = loadFloatState();
      this.pipWin = null;
      this.pollTimer = 0;
      this.lastSignature = '';
      this.lastConvId = '';
      this.lastTailId = '';
      this.unreadCount = 0;
      this.sending = false;
      this.userScrolledUp = false;

      this.buildDom();
      this.applyGeometry();
      this.applyVisibility();
      this.startPollingIfOpen();

      window.addEventListener('resize', () => this.clampIntoViewport());
    }

    buildDom() {
      const win = document.createElement('div');
      win.className = 'dy-im-float-win is-hidden';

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
      collapseBtn.title = '折叠/展开悬浮窗';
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

      // Body
      const bodyWrap = document.createElement('div');
      bodyWrap.className = 'dy-im-float-body-wrap';

      const body = document.createElement('div');
      body.className = 'dy-im-float-body';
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
        this.scrollBodyToBottom();
        this.unreadCount = 0;
        this.updateBadges();
      });

      bodyWrap.append(body, newPill);

      // Footer (quick reply)
      const footer = document.createElement('div');
      footer.className = 'dy-im-float-footer';

      const input = document.createElement('textarea');
      input.className = 'dy-im-float-input';
      input.rows = 1;
      input.placeholder = '快速回复（Enter 发送，主窗不动）';

      const sendBtn = document.createElement('button');
      sendBtn.type = 'button';
      sendBtn.className = 'dy-im-float-send';
      sendBtn.title = '发送（Enter）';
      sendBtn.appendChild(createSvg('send', 15));

      const syncInputUi = () => {
        input.style.height = 'auto';
        input.style.height = `${Math.min(76, Math.max(32, input.scrollHeight))}px`;
        const ready = input.value.trim().length > 0 && !this.sending;
        sendBtn.classList.toggle('is-ready', ready);
      };

      input.addEventListener('input', syncInputUi);
      input.addEventListener('keydown', (e) => {
        e.stopPropagation();
        if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && e.keyCode !== 229) {
          e.preventDefault();
          this.sendQuickReply();
        }
      });

      sendBtn.addEventListener('click', () => this.sendQuickReply());
      footer.append(input, sendBtn);

      // Resize handle
      const resizeHandle = document.createElement('div');
      resizeHandle.className = 'dy-im-float-resize';
      resizeHandle.title = '拖拽调整大小';

      win.append(header, bodyWrap, footer, resizeHandle);
      document.body.appendChild(win);

      this.el = {
        win,
        header,
        dot,
        avatar,
        title,
        badge,
        pipBtn,
        collapseBtn,
        closeBtn,
        bodyWrap,
        body,
        newPill,
        footer,
        input,
        sendBtn,
        resizeHandle,
        syncInputUi,
      };

      this.bindDragAndResize();
    }

    bindDragAndResize() {
      const { win, header, resizeHandle } = this.el;

      // Drag by header
      header.addEventListener('pointerdown', (e) => {
        if (this.pipWin) return;
        if (e.target.closest('button')) return;
        e.preventDefault();
        const rect = win.getBoundingClientRect();
        const startX = e.clientX;
        const startY = e.clientY;
        const origLeft = rect.left;
        const origTop = rect.top;
        let moved = false;

        const onMove = (ev) => {
          const dx = ev.clientX - startX;
          const dy = ev.clientY - startY;
          if (Math.abs(dx) > 3 || Math.abs(dy) > 3) moved = true;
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
          if (moved) {
            saveFloatState(this.state);
          } else if (this.state.collapsed) {
            this.setCollapsed(false);
          }
        };

        window.addEventListener('pointermove', onMove);
        window.addEventListener('pointerup', onUp);
      });

      // Resize from bottom-right corner
      resizeHandle.addEventListener('pointerdown', (e) => {
        if (this.pipWin || this.state.collapsed) return;
        e.preventDefault();
        e.stopPropagation();
        const rect = win.getBoundingClientRect();
        const startX = e.clientX;
        const startY = e.clientY;
        const startW = rect.width;
        const startH = rect.height;

        const onMove = (ev) => {
          const nextW = Math.max(260, Math.min(520, Math.round(startW + (ev.clientX - startX))));
          const nextH = Math.max(300, Math.min(window.innerHeight - 24, Math.round(startH + (ev.clientY - startY))));
          this.state.w = nextW;
          this.state.h = nextH;
          win.style.width = `${nextW}px`;
          win.style.height = `${nextH}px`;
        };

        const onUp = () => {
          window.removeEventListener('pointermove', onMove);
          window.removeEventListener('pointerup', onUp);
          saveFloatState(this.state);
        };

        window.addEventListener('pointermove', onMove);
        window.addEventListener('pointerup', onUp);
      });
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
        // Default: neatly beside Douyin's 334px right-hand IM drawer
        win.style.right = '348px';
        win.style.bottom = '18px';
        win.style.left = 'auto';
        win.style.top = 'auto';
      }
      this.clampIntoViewport();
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
      this.state.collapsed = !!val;
      saveFloatState(this.state);
      this.applyVisibility();
      if (!this.state.collapsed) {
        this.unreadCount = 0;
        this.updateBadges();
        requestAnimationFrame(() => this.scrollBodyToBottom());
      }
    }

    open() {
      this.state.open = true;
      this.state.collapsed = false;
      saveFloatState(this.state);
      this.applyGeometry();
      this.applyVisibility();
      this.lastSignature = '';
      this.pollOnce(true);
      this.startPollingIfOpen();
    }

    close() {
      if (this.pipWin) {
        try {
          this.pipWin.close();
        } catch (_) {}
      }
      this.state.open = false;
      saveFloatState(this.state);
      this.stopPolling();
      this.applyVisibility();
    }

    toggle() {
      if (this.state.open) this.close();
      else this.open();
    }

    async togglePiP() {
      if (!('documentPictureInPicture' in window)) return;
      if (this.pipWin) {
        this.pipWin.close();
        return;
      }
      try {
        const pip = await window.documentPictureInPicture.requestWindow({
          width: Math.max(300, this.state.w),
          height: Math.max(380, this.state.h),
        });
        this.pipWin = pip;

        // Copy scoped styles into PiP window
        const styleEl = pip.document.createElement('style');
        let cssText = 'html,body{margin:0;padding:0;width:100%;height:100%;background:#141621;overflow:hidden;}';
        for (const sheet of document.styleSheets) {
          try {
            for (const rule of sheet.cssRules) {
              if (rule.cssText && rule.cssText.includes('dy-im-float')) {
                cssText += rule.cssText + '\n';
              }
            }
          } catch (_) {}
        }
        styleEl.textContent = cssText;
        pip.document.head.appendChild(styleEl);

        this.state.collapsed = false;
        this.el.win.classList.remove('is-collapsed');
        this.el.win.classList.add('is-pip');
        pip.document.body.appendChild(this.el.win);
        requestAnimationFrame(() => this.scrollBodyToBottom());

        pip.addEventListener('pagehide', () => {
          this.pipWin = null;
          this.el.win.classList.remove('is-pip');
          document.body.appendChild(this.el.win);
          this.applyGeometry();
          this.applyVisibility();
          requestAnimationFrame(() => this.scrollBodyToBottom());
        });
      } catch (_) {}
    }

    startPollingIfOpen() {
      this.stopPolling();
      if (!this.state.open) return;
      this.pollOnce(true);
      this.pollTimer = setInterval(() => this.pollOnce(false), POLL_MS);
    }

    stopPolling() {
      if (this.pollTimer) {
        clearInterval(this.pollTimer);
        this.pollTimer = 0;
      }
    }

    scrollBodyToBottom() {
      const { body } = this.el;
      body.scrollTop = body.scrollHeight;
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

    pollOnce(forceScroll) {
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
      this.lastSignature = sig;
      this.lastConvId = convId;
      this.lastTailId = tailId;

      if (!isSameConv) {
        this.unreadCount = 0;
        this.userScrolledUp = false;
      } else if (addedCount > 0 && (this.state.collapsed || this.userScrolledUp)) {
        this.unreadCount += addedCount;
      }

      this.renderMessages(tail, op, list);

      if (wasNearBottom) {
        this.scrollBodyToBottom();
        requestAnimationFrame(() => this.scrollBodyToBottom());
      }
      this.updateBadges();
    }

    renderMessages(rows, op, mainList) {
      const { body } = this.el;
      const prevScrollTop = body.scrollTop;
      const frag = document.createDocumentFragment();
      let lastTs = 0;

      for (const r of rows) {
        const m = r.message;
        if (!m) continue;

        const ts = m.createdAt instanceof Date ? m.createdAt.getTime() : Number(m.createdAt) || 0;
        if (ts > 0 && (!lastTs || ts - lastTs > 5 * 60 * 1000)) {
          const timeDiv = document.createElement('div');
          timeDiv.className = 'dy-im-float-time';
          timeDiv.textContent = formatTime(ts);
          frag.appendChild(timeDiv);
          lastTs = ts;
        }

        if (m.isRecalled) {
          const rec = document.createElement('div');
          rec.className = 'dy-im-float-recalled';
          rec.textContent = m.isFromMe ? '你撤回了一条消息' : `${op.name || '对方'}撤回了一条消息`;
          frag.appendChild(rec);
          continue;
        }

        const rowEl = document.createElement('div');
        rowEl.className = `dy-im-float-row${m.isFromMe ? ' is-me' : ''}`;

        if (!m.isFromMe && op.avatar) {
          const av = document.createElement('img');
          av.className = 'dy-im-float-msg-avatar';
          av.src = op.avatar;
          rowEl.appendChild(av);
        }

        const wrap = document.createElement('div');
        wrap.className = 'dy-im-float-bubble-wrap';
        const contentNode = this.renderMessageContent(m, mainList);
        wrap.appendChild(contentNode);
        rowEl.appendChild(wrap);

        // Hover "定位" button to scroll main chat to this message if user wants
        if (m.clientId) {
          const locBtn = document.createElement('button');
          locBtn.type = 'button';
          locBtn.className = 'dy-im-float-locate';
          locBtn.textContent = '定位';
          locBtn.title = '在主聊天框定位到这条消息';
          locBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            const ctrl = API.getController();
            if (ctrl) {
              ctrl.restoreAnchor({
                clientId: m.clientId,
                serverId: m.serverId ? String(m.serverId) : null,
                viewportOffsetTop: 180,
                distFromBottom: 0,
              });
            }
          });
          rowEl.appendChild(locBtn);
        }

        frag.appendChild(rowEl);
      }

      body.replaceChildren(frag);
      if (this.userScrolledUp) {
        body.scrollTop = prevScrollTop;
      }
    }

    renderMessageContent(m, mainList) {
      const pc = m.parsedContent && typeof m.parsedContent === 'object' ? m.parsedContent : {};
      const quoteText = parseReferenceHint(m);

      // 1. Shared Comment (type 105 or has comment)
      if (m.type === 105 || (pc.comment && pc.comment_user_name)) {
        const card = document.createElement('div');
        card.className = 'dy-im-float-card';
        const cover = getFirstUrl(pc.cover_url);
        if (cover) {
          const img = document.createElement('img');
          img.className = 'dy-im-float-card-thumb';
          img.src = cover;
          card.appendChild(img);
        }
        const meta = document.createElement('div');
        meta.className = 'dy-im-float-card-meta';
        const tag = document.createElement('div');
        tag.className = 'dy-im-float-card-tag';
        tag.textContent = `评论 · @${pc.comment_user_name || ''}`;
        const title = document.createElement('div');
        title.className = 'dy-im-float-card-title';
        title.textContent = pc.comment || '[分享评论]';
        meta.append(tag, title);
        card.appendChild(meta);
        card.title = '点击在主聊天框定位到这条分享';
        card.addEventListener('click', () => this.locateInMain(m));
        return card;
      }

      // 2. Shared Video / Photo Album (type 8, 77, 110 or has itemId/item_id + cover_url)
      if (m.type === 8 || m.type === 77 || m.type === 110 || ((pc.itemId || pc.item_id) && pc.cover_url)) {
        const card = document.createElement('div');
        card.className = 'dy-im-float-card';
        const cover = getFirstUrl(pc.cover_url);
        if (cover) {
          const img = document.createElement('img');
          img.className = 'dy-im-float-card-thumb';
          img.src = cover;
          card.appendChild(img);
        }
        const meta = document.createElement('div');
        meta.className = 'dy-im-float-card-meta';
        const tag = document.createElement('div');
        tag.className = 'dy-im-float-card-tag';
        tag.textContent = m.type === 77 ? '分享图集' : '分享视频';
        const title = document.createElement('div');
        title.className = 'dy-im-float-card-title';
        title.textContent = pc.content_title || pc.description || pc.content_name || '[视频]';
        const author = document.createElement('div');
        author.className = 'dy-im-float-card-author';
        author.textContent = pc.content_name ? `@${pc.content_name}` : '';
        meta.append(tag, title);
        if (author.textContent) meta.appendChild(author);
        card.appendChild(meta);
        card.title = '点击在主聊天框定位到这条视频';
        card.addEventListener('click', () => this.locateInMain(m));
        return card;
      }

      // 3. Sticker / Image (type 5 or image url)
      const imgUrl = getFirstUrl(pc.url) || getFirstUrl(pc.display_url) || getFirstUrl(pc.thumb_url) || getFirstUrl(pc.origin_url);
      if (imgUrl && !pc.text) {
        const bubble = document.createElement('div');
        bubble.className = 'dy-im-float-bubble is-media';
        const img = document.createElement('img');
        img.className = 'dy-im-float-sticker';
        img.src = imgUrl;
        img.alt = pc.display_name || '图片/表情';
        img.loading = 'lazy';
        img.addEventListener('load', () => {
          if (!this.userScrolledUp) this.scrollBodyToBottom();
        });
        bubble.appendChild(img);
        return bubble;
      }

      // 4. Text / Fallback
      const bubble = document.createElement('div');
      bubble.className = 'dy-im-float-bubble';
      if (quoteText) {
        const q = document.createElement('div');
        q.className = 'dy-im-float-quote';
        q.textContent = quoteText;
        bubble.appendChild(q);
      }
      const txt = document.createElement('span');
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
      const { input, syncInputUi } = this.el;
      const text = input.value.trim();
      if (!text || this.sending) return;

      const { editorObj, sendBtn } = findChatEditorAndSendBtn();
      if (!editorObj || !sendBtn) {
        const ctrl = API.getController();
        ctrl?.showToast?.('请先在右侧打开好友聊天框');
        return;
      }

      this.sending = true;
      syncInputUi();

      const wait = (ms) => new Promise((r) => setTimeout(r, ms));
      const rawPrev = editorObj.getText() || '';
      const prevDraft = rawPrev.replace(/\n$/, '');

      try {
        editorObj.setText(text);
        await wait(60);
        // SVGElement does not always expose .click(); MouseEvent works on SVG and HTML elements
        sendBtn.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, view: window }));
        input.value = '';
        syncInputUi();

        await wait(140);
        if (prevDraft) {
          editorObj.setText(prevDraft);
        }

        // Scroll floating window straight to bottom and refresh immediately
        this.userScrolledUp = false;
        this.pollOnce(true);
        setTimeout(() => this.pollOnce(true), 250);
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

  // Restore floating window if user left it open
  const initState = loadFloatState();
  if (initState.open) {
    if (document.body) ensureFloat();
    else document.addEventListener('DOMContentLoaded', () => ensureFloat());
  }
})();
