/* 倉庫盤點 PWA v0.1 */
(function () {
  'use strict';
  const CFG = window.STOCKTAKE_CONFIG || {};
  const DEMO = !CFG.API_URL;
  const $app = document.getElementById('app');
  const LS = {
    get(k, d) { try { const v = localStorage.getItem('st.' + k); return v === null ? d : JSON.parse(v); } catch (e) { return d; } },
    set(k, v) { try { localStorage.setItem('st.' + k, JSON.stringify(v)); } catch (e) { /* 空間不足就算了 */ } },
    del(k) { try { localStorage.removeItem('st.' + k); } catch (e) {} }
  };

  const S = {
    view: 'login', pin: LS.get('pin', ''), staff: LS.get('staff', ''), staffList: LS.get('staffList', []),
    pinInput: '', tasks: [], fileId: '', fileName: '', items: [], idx: 0, input: '',
    filter: 'todo', search: '', submitting: false, newName: ''
  };
  if (LS.get('big', false)) document.documentElement.classList.add('big');

  // ---------- 小工具 ----------
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const buzz = () => { try { navigator.vibrate && navigator.vibrate(30); } catch (e) {} };
  const countDone = () => S.items.filter(x => x.qty !== null).length;

  function busy(on, text) {
    document.getElementById('busy').hidden = !on;
    document.getElementById('busy-text').textContent = text || '處理中，請稍等…';
  }

  /** 大字對話框；buttons = [{text, cls, value}] */
  function ask(html, buttons) {
    busy(false); // 對話框出現時一定先拿掉「處理中」遮罩，避免被蓋住按不到
    return new Promise(resolve => {
      const m = document.getElementById('modal');
      m.innerHTML = '<div class="box" role="dialog" aria-modal="true"><div class="msg">' + html + '</div>' +
        buttons.map((b, i) => '<button class="btn ' + (b.cls || 'btn-plain') + '" data-i="' + i + '">' + esc(b.text) + '</button>').join('') +
        '</div>';
      m.hidden = false;
      m.onclick = e => {
        const btn = e.target.closest('button[data-i]');
        if (!btn) return;
        m.hidden = true; m.innerHTML = '';
        resolve(buttons[+btn.dataset.i].value);
      };
    });
  }
  const tell = msg => ask(esc(msg), [{ text: '知道了', cls: 'btn-primary', value: true }]);



  // ---------- 音效（Web Audio 即時合成，不需要音檔）----------
  const Sound = {
    ctx: null,
    on: LS.get('sound', true),
    ac() {
      const C = window.AudioContext || window.webkitAudioContext;
      if (!C) return null;
      if (!this.ctx) this.ctx = new C();
      if (this.ctx.state === 'suspended') this.ctx.resume();
      return this.ctx;
    },
    tone(freq, start, dur, type, vol) {
      const a = this.ac(); if (!a) return;
      const t = a.currentTime + start;
      const o = a.createOscillator(), g = a.createGain();
      o.type = type || 'triangle';
      o.frequency.value = freq;
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(vol || 0.25, t + 0.012);
      g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      o.connect(g); g.connect(a.destination);
      o.start(t); o.stop(t + dur + 0.03);
    },
    play(name) {
      if (!this.on) return;
      try {
        const T = (f, s, d, ty, v) => this.tone(f, s, d, ty, v);
        switch (name) {
          case 'key': T(880, 0, 0.05, 'sine', 0.07); break;                       // 按數字：輕輕的「嗒」
          case 'item': T(1046.5, 0, 0.12, 'triangle', 0.28); T(1318.5, 0.09, 0.2, 'triangle', 0.28); break; // 叮咚
          case 'milestone': [523.25, 659.25, 783.99, 1046.5].forEach((f, i) => T(f, i * 0.09, 0.22, 'triangle', 0.25)); break;
          case 'levelup': [523.25, 659.25, 783.99, 1046.5, 1318.5, 1568].forEach((f, i) => T(f, i * 0.08, 0.25, 'square', 0.12)); break;
          case 'done':                                                              // 小號角＋和弦
            [523.25, 659.25, 783.99].forEach((f, i) => T(f, i * 0.13, 0.18, 'square', 0.12));
            [523.25, 659.25, 783.99, 1046.5].forEach(f => T(f, 0.42, 0.9, 'triangle', 0.2));
            break;
        }
      } catch (e) { /* 不支援就安靜 */ }
    },
    toggle() { this.on = !this.on; LS.set('sound', this.on); if (this.on) this.play('item'); }
  };
  function soundBtn() { return '<button class="font-btn" data-act="sound">' + (Sound.on ? '🔊 音效開' : '🔇 音效關') + '</button>'; }

  // ---------- 獎勵特效 ----------
  /** 原創吉祥物「小紙箱」：開心的紙箱，舉手歡呼 */
  function mascot(size) {
    return '<svg class="mascot" width="' + size + '" height="' + size + '" viewBox="0 0 120 120" aria-hidden="true">' +
      '<ellipse cx="60" cy="112" rx="34" ry="5" fill="rgba(0,0,0,.12)"/>' +
      '<g class="arm-l"><path d="M30 70 Q14 60 12 44" stroke="#b9823f" stroke-width="7" fill="none" stroke-linecap="round"/><circle cx="12" cy="42" r="6" fill="#f4d19b"/></g>' +
      '<g class="arm-r"><path d="M90 70 Q106 60 108 44" stroke="#b9823f" stroke-width="7" fill="none" stroke-linecap="round"/><circle cx="108" cy="42" r="6" fill="#f4d19b"/></g>' +
      '<path d="M26 40 L14 24 L52 30 Z" fill="#d9a25c"/><path d="M94 40 L106 24 L68 30 Z" fill="#d9a25c"/>' +
      '<rect x="26" y="38" width="68" height="70" rx="8" fill="#e9b872" stroke="#b9823f" stroke-width="3"/>' +
      '<rect x="54" y="38" width="12" height="18" fill="#f6e3b4" opacity=".85"/>' +
      '<circle cx="47" cy="70" r="5" fill="#2b2b2b"/><circle cx="73" cy="70" r="5" fill="#2b2b2b"/>' +
      '<circle cx="48.6" cy="68.4" r="1.7" fill="#fff"/><circle cx="74.6" cy="68.4" r="1.7" fill="#fff"/>' +
      '<ellipse cx="39" cy="80" rx="6" ry="4" fill="#f28b82" opacity=".7"/><ellipse cx="81" cy="80" rx="6" ry="4" fill="#f28b82" opacity=".7"/>' +
      '<path d="M51 80 Q60 90 69 80" stroke="#2b2b2b" stroke-width="3.2" fill="none" stroke-linecap="round"/>' +
      '</svg>';
  }

  const Fx = {
    layer() {
      let l = document.getElementById('fx-layer');
      if (!l) { l = document.createElement('div'); l.id = 'fx-layer'; l.className = 'fx-layer'; document.body.appendChild(l); }
      return l;
    },
    reduced() { try { return matchMedia('(prefers-reduced-motion: reduce)').matches; } catch (e) { return false; } },
    add(el, ms) { this.layer().appendChild(el); setTimeout(() => el.remove(), ms); },
    /** 單筆完成：從數量框噴出小星星＋一句鼓勵 */
    item(rect, pts) {
      const cx = rect ? rect.left + rect.width / 2 : innerWidth / 2;
      const cy = rect ? rect.top + rect.height / 2 : innerHeight / 2;
      const icons = ['⭐', '✨', '💖', '🌟', '👍', '🎉'];
      const n = this.reduced() ? 0 : 9;
      for (let i = 0; i < n; i++) {
        const p = document.createElement('span');
        p.className = 'fx-p';
        p.textContent = icons[i % icons.length];
        const ang = (-160 + Math.random() * 140) * Math.PI / 180;
        const dist = 70 + Math.random() * 80;
        p.style.left = cx + 'px'; p.style.top = cy + 'px';
        p.style.setProperty('--dx', Math.cos(ang) * dist + 'px');
        p.style.setProperty('--dy', Math.sin(ang) * dist + 'px');
        p.style.setProperty('--r', (Math.random() * 80 - 40) + 'deg');
        p.style.animationDelay = (i * 18) + 'ms';
        this.add(p, 1100);
      }
      const words = ['讚！', '好棒！', '做得好！', '太厲害了！', '繼續加油！', '辛苦了！'];
      const c = document.createElement('div');
      c.className = 'fx-cheer';
      c.textContent = words[Math.floor(Math.random() * words.length)] + (pts ? '  ' + pts : '');
      c.style.top = Math.max(10, cy - 70) + 'px';
      this.add(c, 1050);
    },
    /** 里程碑：小紙箱跳出來說話 */
    milestone(text) {
      const c = document.createElement('div');
      c.className = 'fx-milestone';
      c.innerHTML = '<div class="mascot-hop">' + mascot(96) + '</div><div class="t">' + esc(text) + '</div>';
      this.add(c, 2050);
    },
    /** 整份完成：彩帶 */
    confetti(ms) {
      if (this.reduced()) return;
      const cv = document.createElement('canvas');
      cv.className = 'fx-confetti';
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      cv.width = innerWidth * dpr; cv.height = innerHeight * dpr;
      document.body.appendChild(cv);
      const g = cv.getContext('2d'); g.scale(dpr, dpr);
      const colors = ['#f2b705', '#1f6b45', '#e8505b', '#3c8dde', '#f28b82', '#9b5de5'];
      const ps = Array.from({ length: 140 }, () => ({
        x: Math.random() * innerWidth, y: -20 - Math.random() * innerHeight * .6,
        w: 6 + Math.random() * 6, h: 8 + Math.random() * 8, vy: 2 + Math.random() * 3.5, vx: -1.5 + Math.random() * 3,
        a: Math.random() * 6.28, va: -.2 + Math.random() * .4, c: colors[Math.floor(Math.random() * colors.length)]
      }));
      const end = performance.now() + (ms || 3500);
      const tick = now => {
        g.clearRect(0, 0, innerWidth, innerHeight);
        const fade = Math.max(0, Math.min(1, (end - now) / 800));
        ps.forEach(p => {
          p.x += p.vx; p.y += p.vy; p.a += p.va;
          if (p.y > innerHeight + 20 && now < end - 800) { p.y = -20; p.x = Math.random() * innerWidth; }
          g.save(); g.globalAlpha = fade; g.translate(p.x, p.y); g.rotate(p.a); g.fillStyle = p.c;
          g.fillRect(-p.w / 2, -p.h / 2, p.w, p.h); g.restore();
        });
        if (now < end) requestAnimationFrame(tick); else cv.remove();
      };
      requestAnimationFrame(tick);
    }
  };

  /** 依完成數決定要不要跳里程碑 */
  function milestoneText(done, total) {
    if (done === total) return '全部盤完了！可以送出囉';
    if (total >= 6 && done === Math.ceil(total / 2)) return '完成一半了！好厲害';
    if (done > 0 && done % 10 === 0) return '已經盤了 ' + done + ' 項！';
    if (S.streak && S.streak % 5 === 0) return '🔥 連續 ' + S.streak + ' 項！';
    return '';
  }


  // ---------- 小遊戲：分數、等級、連續盤點（存在這支手機，依員工分開記）----------
  const LEVELS = [
    [0, '盤點新手'], [100, '盤點學徒'], [300, '盤點熟手'], [600, '盤點好手'], [1000, '盤點達人'],
    [1500, '盤點高手'], [2200, '盤點專家'], [3000, '盤點大師'], [4000, '盤點宗師'], [5500, '盤點傳說']
  ];
  const PTS_PER_ITEM = 10;
  // 牌色（與「盤點等級牌位圖」一致）：[上色, 下色, 邊框/字色, 牌名]
  const TIERS = {
    1: ['#c9a27a', '#a77b52', '#7a5533', '木'], 2: ['#c9a27a', '#a77b52', '#7a5533', '木'],
    3: ['#e0a36b', '#b86b32', '#8a4a1d', '銅'], 4: ['#e0a36b', '#b86b32', '#8a4a1d', '銅'],
    5: ['#e9eef2', '#aab6c0', '#7d8a95', '銀'], 6: ['#e9eef2', '#aab6c0', '#7d8a95', '銀'],
    7: ['#ffe27a', '#f2b705', '#b88400', '金'], 8: ['#ffe27a', '#f2b705', '#b88400', '金'],
    9: ['#9ff0e4', '#2bb3a3', '#16786d', '白金'], 10: ['#e9c6ff', '#9b5de5', '#5b2d99', '鑽石']
  };
  const SHIELD = 'M0 -80 L64 -56 L64 8 C64 48 34 72 0 86 C-34 72 -64 48 -64 8 L-64 -56 Z';
  const CROWN = 'M-34 -78 L-22 -100 L-8 -82 L0 -106 L8 -82 L22 -100 L34 -78 Z';
  const STAR = 'M0 -20 L6 -6 L21 -6 L9 3 L13 18 L0 9 L-13 18 L-9 3 L-21 -6 L-6 -6 Z';
  const starCount = lv => lv < 9 ? (lv - 1) % 2 + 1 : (lv === 9 ? 3 : 0);
  /** HTML 用的等級徽章（SVG） */
  function badgeSvg(lv, size) {
    const t = TIERS[lv] || TIERS[1], n = starCount(lv), id = 'bg' + lv + '_' + Math.random().toString(36).slice(2, 6);
    let stars = '';
    for (let i = 0; i < n; i++) stars += '<path transform="translate(' + ((i - (n - 1) / 2) * 26) + ' 64) scale(.5)" d="' + STAR + '" fill="#fff" stroke="' + t[2] + '" stroke-width="3"/>';
    return '<svg width="' + size + '" height="' + size + '" viewBox="-80 -112 160 204" aria-hidden="true">' +
      '<defs><linearGradient id="' + id + '" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="' + t[0] + '"/><stop offset="1" stop-color="' + t[1] + '"/></linearGradient></defs>' +
      (lv === 10 ? '<path d="' + CROWN + '" fill="#ffd23f" stroke="#b88400" stroke-width="4" stroke-linejoin="round"/>' : '') +
      '<path d="' + SHIELD + '" fill="url(#' + id + ')" stroke="' + t[2] + '" stroke-width="7" stroke-linejoin="round"/>' +
      '<text x="0" y="-12" text-anchor="middle" font-size="26" font-weight="900" fill="' + t[2] + '">Lv.</text>' +
      '<text x="0" y="30" text-anchor="middle" font-size="' + (lv < 10 ? 50 : 44) + '" font-weight="900" fill="' + t[2] + '">' + lv + '</text>' + stars + '</svg>';
  }
  const Game = {
    key() { return 'game.' + (S.staff || '_'); },
    get() { return LS.get(this.key(), { xp: 0, items: 0 }); },
    level(xp) {
      let i = 0; while (i + 1 < LEVELS.length && xp >= LEVELS[i + 1][0]) i++;
      const next = LEVELS[i + 1];
      return { lv: i + 1, title: LEVELS[i][1], cur: LEVELS[i][0], next: next ? next[0] : null };
    },
    /** 新盤一項：+10 分，回傳是否升級 */
    addItem() {
      const g = this.get(); const before = this.level(g.xp).lv;
      g.xp += PTS_PER_ITEM; g.items += 1; LS.set(this.key(), g);
      S.streak = (S.streak || 0) + 1; S.sessionPts = (S.sessionPts || 0) + PTS_PER_ITEM;
      const after = this.level(g.xp);
      return after.lv > before ? after : null;
    },
    card() {
      const g = this.get(), L = this.level(g.xp);
      const pct = L.next ? Math.round((g.xp - L.cur) / (L.next - L.cur) * 100) : 100;
      return '<div class="game-card">' + badgeSvg(L.lv, 64) +
        '<div class="gc-main"><div class="gc-title">Lv.' + L.lv + '　' + esc(L.title) + '<span class="gc-tier">' + TIERS[L.lv][3] + '牌</span></div>' +
        '<div class="xpbar"><i style="width:' + pct + '%"></i></div>' +
        '<div class="gc-sub">累積 ' + g.xp + ' 分' + (L.next ? '　再 ' + (L.next - g.xp) + ' 分升級' : '　最高等級！') + '</div>' +
        (L.lv > 1 ? '<button class="gc-cert" data-act="cert">🏅 看我的獎狀</button>' : '') + '</div></div>';
    }
  };


  // ---------- 獎狀（canvas 畫成 PNG，可複製／下載／分享）----------
  const CERT_FONT = '"PingFang TC","Noto Sans TC","Noto Sans CJK TC","Microsoft JhengHei",sans-serif';
  function drawCert(lv, speech) {
    const W = 1080, H = 1500, t = TIERS[lv], g = Game.get(), title = LEVELS[lv - 1][1];
    const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
    const c = cv.getContext('2d');
    const font = (w, px) => w + ' ' + px + 'px ' + CERT_FONT;
    const center = (txt, y, f, col) => { c.font = f; c.fillStyle = col; c.textAlign = 'center'; c.fillText(txt, W / 2, y); };
    // 底與雙框
    c.fillStyle = '#fffaf0'; c.fillRect(0, 0, W, H);
    c.lineWidth = 22; c.strokeStyle = '#1f6b45'; c.strokeRect(30, 30, W - 60, H - 60);
    c.lineWidth = 6; c.strokeStyle = '#d4a017'; c.strokeRect(62, 62, W - 124, H - 124);
    // 四角星
    const star = (x, y, s, col) => { c.save(); c.translate(x, y); c.scale(s, s); c.fillStyle = col; c.fill(new Path2D(STAR)); c.restore(); };
    [[110, 110], [W - 110, 110], [110, H - 110], [W - 110, H - 110]].forEach(([x, y]) => star(x, y, 1.3, '#d4a017'));
    // 標題
    center('獎　狀', 220, font(900, 120), '#1f6b45');
    c.fillStyle = '#d4a017'; c.fillRect(W / 2 - 160, 250, 320, 6);
    // 徽章
    c.save(); c.translate(W / 2, 470); c.scale(1.55, 1.55);
    if (lv === 10) { c.fillStyle = '#ffd23f'; c.strokeStyle = '#b88400'; c.lineWidth = 4; c.lineJoin = 'round'; const cr = new Path2D(CROWN); c.fill(cr); c.stroke(cr); }
    const gr = c.createLinearGradient(0, -80, 0, 86); gr.addColorStop(0, t[0]); gr.addColorStop(1, t[1]);
    const sh = new Path2D(SHIELD); c.fillStyle = gr; c.fill(sh); c.lineWidth = 7; c.strokeStyle = t[2]; c.lineJoin = 'round'; c.stroke(sh);
    c.fillStyle = t[2]; c.textAlign = 'center'; c.font = font(900, 26); c.fillText('Lv.', 0, -12);
    c.font = font(900, lv < 10 ? 50 : 44); c.fillText(String(lv), 0, 30);
    const n = starCount(lv);
    for (let i = 0; i < n; i++) { c.save(); c.translate((i - (n - 1) / 2) * 26, 64); c.scale(.5, .5); const p = new Path2D(STAR); c.fillStyle = '#fff'; c.fill(p); c.lineWidth = 3; c.strokeStyle = t[2]; c.stroke(p); c.restore(); }
    c.restore();
    // 內文
    center('頒給', 700, font(700, 44), '#555');
    center(S.staff || '', 790, font(900, 84), '#1b1b1b');
    c.fillStyle = '#1b1b1b'; c.fillRect(W / 2 - 220, 812, 440, 3);
    center('在倉庫盤點中認真細心，累積 ' + g.xp + ' 分', 890, font(700, 40), '#333');
    center('晉升為', 960, font(700, 40), '#333');
    center('Lv.' + lv + '　' + title, 1060, font(900, 92), t[2] === '#7d8a95' ? '#5b6670' : t[2]);
    center('（' + t[3] + '牌）', 1120, font(700, 40), '#777');
    // 得獎感言
    const sp = String(speech || '').trim();
    c.fillStyle = '#f3ecd8'; c.strokeStyle = '#d4a017'; c.lineWidth = 3;
    const bx = 130, by = 1160, bw = W - 260, bh = 170;
    c.beginPath(); c.moveTo(bx + 24, by); c.arcTo(bx + bw, by, bx + bw, by + bh, 24); c.arcTo(bx + bw, by + bh, bx, by + bh, 24);
    c.arcTo(bx, by + bh, bx, by, 24); c.arcTo(bx, by, bx + bw, by, 24); c.closePath(); c.fill(); c.stroke();
    c.font = font(800, 30); c.fillStyle = '#8a6a00'; c.textAlign = 'left'; c.fillText('🎤 得獎感言', bx + 28, by + 46);
    const lines = []; let line = '';
    c.font = font(800, 40);
    const body = sp ? '「' + sp + '」' : '（這位得獎者害羞到說不出話）';
    for (const ch of body) { if (c.measureText(line + ch).width > bw - 60) { lines.push(line); line = ch; } else line += ch; }
    if (line) lines.push(line);
    c.fillStyle = sp ? '#1b1b1b' : '#9a9a9a'; c.textAlign = 'center';
    lines.slice(0, 2).forEach((ln, i) => c.fillText(ln, W / 2, by + 100 + i * 50));
    // 日期與署名
    const d = new Date();
    center(d.getFullYear() + ' 年 ' + (d.getMonth() + 1) + ' 月 ' + d.getDate() + ' 日　倉庫盤點系統', 1400, font(700, 34), '#555');
    return cv;
  }
  const canvasBlob = cv => new Promise(r => cv.toBlob(r, 'image/png'));

  const SPEECH_PRESETS = [
    '感謝我的老花眼鏡，沒有它就沒有今天',
    '數到眼花，但我很快樂',
    '感謝主管給我這個機會（應該吧）',
    '這個獎屬於倉庫裡的每一箱貨',
    '請問獎金在哪裡領？',
    '下班了嗎？'
  ];
  let certBlob = null, certUrl = '';
  async function showCert(lv) {
    const title = LEVELS[lv - 1][1];
    const speechKey = 'speech.' + (S.staff || '_');
    let speech = LS.get(speechKey, '');
    const m = document.getElementById('modal');
    m.innerHTML = '<div class="box cert-box" role="dialog" aria-modal="true">' +
      '<div class="cert-head">🎉 恭喜升級！Lv.' + lv + ' ' + esc(title) + '</div>' +
      '<img class="cert-img" id="cert-img" alt="獎狀">' +
      '<p class="cert-tip">也可以長按圖片儲存</p>' +
      '<label class="cert-label" for="cert-speech">✍️ 得獎感言（會印在獎狀上，可不填）</label>' +
      '<input class="search" id="cert-speech" maxlength="30" autocomplete="off" placeholder="說點什麼吧…" value="' + esc(speech) + '">' +
      '<div class="speech-chips">' + SPEECH_PRESETS.map(t => '<button class="chip" data-speech="' + esc(t) + '">' + esc(t) + '</button>').join('') + '</div>' +
      '<div class="cert-actions">' +
        '<button class="btn btn-plain" data-cert="copy">📋 複製圖片</button>' +
        '<button class="btn btn-plain" data-cert="download">⬇️ 下載圖片</button>' +
      '</div>' +
      '<button class="btn btn-line" data-cert="line">💬 分享到 LINE</button>' +
      '<button class="btn btn-primary" data-cert="close">好，繼續加油！</button>' +
      '<div class="cert-msg" id="cert-msg" aria-live="polite"></div></div>';
    m.hidden = false;
    const msg = t => { const el = document.getElementById('cert-msg'); if (el) el.textContent = t; };
    let ready = null;
    const redraw = () => {
      ready = canvasBlob(drawCert(lv, speech)).then(b => {
        certBlob = b;
        if (certUrl) URL.revokeObjectURL(certUrl);
        certUrl = URL.createObjectURL(b);
        const img = document.getElementById('cert-img'); if (img) img.src = certUrl;
      });
      return ready;
    };
    await redraw();
    let timer = null;
    const input = document.getElementById('cert-speech');
    input.oninput = () => {
      speech = input.value; LS.set(speechKey, speech);
      clearTimeout(timer); timer = setTimeout(redraw, 250);
    };
    const fileName = '獎狀_' + (S.staff || '') + '_Lv' + lv + '.png';
    m.onclick = async e => {
      const chip = e.target.closest('button[data-speech]');
      if (chip) { speech = chip.dataset.speech; input.value = speech; LS.set(speechKey, speech); await redraw(); msg('✔ 感言已印上獎狀'); return; }
      const b = e.target.closest('button[data-cert]');
      if (!b) return;
      const act = b.dataset.cert;
      if (act === 'close') { m.hidden = true; m.innerHTML = ''; return; }
      clearTimeout(timer);
      if (act === 'copy') {
        try {
          // 先把「產生圖片」的 Promise 交給剪貼簿，iPhone 才會在點按的當下允許複製
          await navigator.clipboard.write([new ClipboardItem({ 'image/png': redraw().then(() => certBlob) })]);
          msg('✔ 已複製！到 LINE 對話框長按「貼上」就可以了');
        } catch (err) { msg('這支手機不能直接複製圖片，請改按「下載圖片」或長按圖片儲存'); }
        return;
      }
      await redraw();
      if (act === 'download') {
        try {
          const a = document.createElement('a'); a.href = certUrl; a.download = fileName;
          document.body.appendChild(a); a.click(); a.remove();
          msg('✔ 已下載！也可以長按圖片「儲存到照片」');
        } catch (err) { msg('下載失敗，請長按圖片儲存'); }
        return;
      }
      if (act === 'line') {
        const file = new File([certBlob], fileName, { type: 'image/png' });
        const text = '我在倉庫盤點升到 Lv.' + lv + '「' + title + '」了！🎉' + (speech.trim() ? '\n得獎感言：' + speech.trim() : '');
        try {
          if (navigator.canShare && navigator.canShare({ files: [file] })) {
            await navigator.share({ files: [file], text: text });
            msg('在分享選單裡選 LINE，再選要傳的群組');
          } else {
            window.open('https://line.me/R/share?text=' + encodeURIComponent(text), '_blank');
            msg('這支手機只能分享文字。請先按「下載圖片」，再到 LINE 傳圖片');
          }
        } catch (err) { if (err && err.name !== 'AbortError') msg('分享失敗，請改按「下載圖片」'); }
      }
    };
  }

  // ---------- API ----------
  async function api(action, payload) {
    const body = Object.assign({ action: action, pin: S.pin, staff: S.staff }, payload || {});
    if (DEMO) return MockApi.call(body);
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 45000);
    try {
      const res = await fetch(CFG.API_URL, {
        method: 'POST', body: JSON.stringify(body), signal: ctrl.signal,
        headers: { 'Content-Type': 'text/plain;charset=utf-8' } // 用 text/plain 避免 CORS 預檢
      });
      const data = await res.json();
      if (data && data.error === 'PIN_INVALID' && action !== 'login') {
        LS.del('pin'); S.pin = ''; S.view = 'login'; render();
        await tell('通行碼已更換，請重新輸入。');
      }
      return data;
    } finally { clearTimeout(t); }
  }

  // ---------- 離線佇列：每填一項先存手機，再上傳 ----------
  let flushing = false, flushAgain = false, retryTimer = null;
  const queue = () => LS.get('queue', []);
  function enqueue(fileId, item, qty) {
    const q = queue().filter(x => !(x.fileId === fileId && x.row === item.row));
    q.push({ fileId: fileId, row: item.row, sku: item.sku, qty: qty, ts: Date.now() });
    LS.set('queue', q);
    updateBanner();
    flush();
  }
  const CHUNK = 10; // 一次上傳最多 10 筆，讓進度條能一段一段前進
  async function flush() {
    if (flushing) { flushAgain = true; return; }
    const q = queue();
    if (!q.length) { updateBanner(); return; }
    flushing = true;
    updateBanner();
    try {
      const fileIds = [...new Set(q.map(x => x.fileId))];
      outer:
      for (const fid of fileIds) {
        const all = queue().filter(x => x.fileId === fid);
        for (let i = 0; i < all.length; i += CHUNK) {
          const batch = all.slice(i, i + CHUNK);
          const r = await api('saveBatch', { fileId: fid, items: batch.map(x => ({ row: x.row, sku: x.sku, qty: x.qty })) });
          if (r && r.ok) {
            const done = new Set([...(r.saved || []), ...(r.rejected || [])]);
            LS.set('queue', queue().filter(x => !(x.fileId === fid && done.has(x.row) &&
              batch.some(b => b.row === x.row && b.ts === x.ts))));
            updateBanner();
            if (r.rejected && r.rejected.length) {
              tell('有 ' + r.rejected.length + ' 筆資料對不上盤點單（可能單子被改過），請找主管確認。');
            }
          } else if (r && r.error === 'ALREADY_SUBMITTED') {
            LS.set('queue', queue().filter(x => x.fileId !== fid));
            tell('這張盤點單已經有人送出了，剛剛的資料沒有存進去。');
            continue outer;
          } else if (r && r.error === 'PIN_INVALID') {
            break outer;
          } else {
            throw new Error((r && (r.message || r.error)) || '上傳失敗');
          }
        }
      }
    } catch (e) {
      clearTimeout(retryTimer);
      retryTimer = setTimeout(flush, 15000);
    } finally {
      flushing = false;
      updateBanner();
      if (flushAgain) { flushAgain = false; setTimeout(flush, 0); }
      else if (S.view === 'review') render(); // 上傳完自動更新「送出」頁的按鈕狀態
    }
  }
  // 上傳提示：上傳超過 1.5 秒或斷網才出現（避免每盤一項就閃一下），附進度條
  let upTotal = 0, bannerOn = false, showTimer = null, hideTimer = null;
  function updateBanner() {
    const b = document.getElementById('banner');
    const n = queue().length;
    if (!n) {
      clearTimeout(showTimer); showTimer = null;
      if (bannerOn && upTotal) {
        b.className = 'banner ok';
        b.innerHTML = '<div>✔ 全部上傳完成（' + upTotal + ' 筆）</div><div class="up-bar"><i style="width:100%"></i></div>';
        clearTimeout(hideTimer);
        hideTimer = setTimeout(() => { b.hidden = true; bannerOn = false; }, 1500);
      } else if (!bannerOn) {
        b.hidden = true;
      }
      upTotal = 0;
      return;
    }
    clearTimeout(hideTimer);
    upTotal = Math.max(upTotal, n);
    if (!bannerOn && navigator.onLine) {
      if (!showTimer) showTimer = setTimeout(() => { showTimer = null; if (queue().length) { bannerOn = true; updateBanner(); } }, 1500);
      return;
    }
    bannerOn = true;
    const sent = upTotal - n;
    const pct = upTotal ? Math.round(sent / upTotal * 100) : 0;
    const online = navigator.onLine;
    b.hidden = false;
    b.className = 'banner ' + (online ? 'warn' : 'bad');
    b.innerHTML = '<div>' + (online ? '⏫ 上傳中… 已傳 ' + sent + ' ／ ' + upTotal + ' 筆' : '📵 目前沒有網路') + '</div>' +
      '<div class="up-bar' + (online ? ' moving' : '') + '"><i style="width:' + Math.max(pct, 4) + '%"></i></div>' +
      '<div class="up-sub">還有 ' + n + ' 筆在手機裡，' + (online ? '請稍等' : '連上網會自動補傳') + '</div>';
  }
  window.addEventListener('online', flush);
  window.addEventListener('offline', updateBanner);
  setInterval(() => { if (queue().length) flush(); }, 30000);

  // ---------- 畫面 ----------
  function render() {
    const views = { login: vLogin, staff: vStaff, newstaff: vNewStaff, tasks: vTasks, count: vCount, list: vList, review: vReview, done: vDone };
    $app.innerHTML = (DEMO ? '<div class="demo-tag">示範模式（假資料，不會存到雲端）</div>' : '') + views[S.view]();
    window.scrollTo(0, 0);
  }

  function fontBtn() { return '<button class="font-btn" data-act="font">字 ' + (document.documentElement.classList.contains('big') ? '縮小' : '放大') + '</button>'; }

  function keypad(fnLeft) {
    return '<div class="keypad">' + [1, 2, 3, 4, 5, 6, 7, 8, 9].map(n => '<button data-key="' + n + '">' + n + '</button>').join('') +
      '<button class="k-fn" data-key="clear">' + fnLeft + '</button><button data-key="0">0</button>' +
      '<button class="k-fn" data-key="back">⌫ 退格</button></div>';
  }

  function vLogin() {
    const dots = [0, 1, 2, 3].map(i => '<i class="' + (S.pinInput.length > i ? 'on' : '') + '"></i>').join('') +
      (S.pinInput.length > 4 ? S.pinInput.slice(4).split('').map(() => '<i class="on"></i>').join('') : '');
    return '<div class="bar"><div class="grow"><h1>倉庫盤點</h1></div>' + fontBtn() + '</div>' +
      '<p class="summary">請輸入通行碼' + (DEMO ? '（示範：1234）' : '') + '</p>' +
      '<div class="pin-dots">' + dots + '</div>' + keypad('清除') +
      '<button class="btn btn-primary" data-act="login" ' + (S.pinInput.length < 4 ? 'disabled' : '') + '>確定</button>';
  }

  function vStaff() {
    const has = S.staffList.length > 0;
    return '<div class="bar"><div class="grow"><h1>你是哪一位？</h1></div>' + fontBtn() + '</div>' +
      (has ? '<p class="muted">按自己的名字</p><div class="staff-grid">' +
        S.staffList.map(n => '<button data-staff="' + esc(n) + '">' + esc(n) + '</button>').join('') + '</div>'
        : '<p class="summary">還沒有人登記過名字</p>') +
      '<button class="btn ' + (has ? 'btn-plain' : 'btn-primary') + '" data-act="new-staff">＋ 第一次使用，輸入我的名字</button>';
  }

  function vNewStaff() {
    return '<div class="bar">' + (S.staffList.length ? '<button class="back" data-act="pick-staff">◀ 回上一頁</button>' : '') +
      '<div class="grow"></div>' + fontBtn() + '</div>' +
      '<h1>請輸入你的名字</h1><p class="muted">之後打開就能直接按名字，不用再打字</p>' +
      '<input class="search" id="staff-name" type="text" maxlength="10" autocomplete="off" placeholder="例如：王阿姨" value="' + esc(S.newName) + '">' +
      '<button class="btn btn-primary" data-act="save-staff">確定</button>';
  }

  function vTasks() {
    const list = S.tasks.length ? S.tasks.map(t => {
      if (t.error) return '<div class="card"><div class="task-title">' + esc(t.name) + '</div><p class="task-error">這張單子讀不到：' + esc(t.error) + '<br>請找主管。</p></div>';
      const pct = t.total ? Math.round(t.done / t.total * 100) : 0;
      return '<div class="card"><div class="task-title">' + esc(t.name) + '</div>' +
        '<div class="task-count">已盤 <b>' + t.done + '</b> 項 ／ 共 ' + t.total + ' 項</div>' +
        '<div class="progress"><i style="width:' + pct + '%"></i></div>' +
        '<button class="btn btn-primary" data-open="' + esc(t.id) + '">' + (t.done ? '繼續盤點 ▶' : '開始盤點 ▶') + '</button></div>';
    }).join('') : '<div class="card center"><p class="summary">目前沒有要盤點的單子</p><p class="muted">主管放好單子後，按下面「重新整理」</p></div>';
    return '<div class="bar"><div class="grow hello">' + esc(S.staff) + ' 你好</div>' + soundBtn() + fontBtn() + '</div>' +
      Game.card() + '<h1>要盤點的單子</h1>' + list +
      '<button class="btn btn-plain" data-act="refresh">🔄 重新整理</button>' +
      '<button class="btn-link" data-act="switch">不是 ' + esc(S.staff) + '？換人</button>';
  }

  function vCount() {
    const it = S.items[S.idx];
    if (!it) return '<p>沒有品項</p>';
    const done = countDone(), total = S.items.length;
    const bc = it.barcode || '';
    const bcHtml = bc ? '<span class="bc">條碼 ' + esc(bc.slice(0, -5)) + '<b>' + esc(bc.slice(-5)) + '</b></span>' : '';
    const has = it.qty !== null;
    const shown = S.input !== '' ? '<span class="num">' + esc(S.input) + '</span>'
      : has ? '<span class="num" style="color:#888">' + it.qty + '</span>'
      : '<span class="num placeholder">請按數字</span>';
    return '<div class="bar"><button class="back" data-act="tasks">◀ 回單子</button>' +
        '<div class="grow center count-head">第 <b>' + (S.idx + 1) + '</b> 項／共 ' + total + '<br>已盤 ' + done +
          (S.streak >= 2 ? ' <span class="streak">🔥' + S.streak + '</span>' : ' 項') + '</div>' +
        '<button class="back" data-act="prev" ' + (S.idx === 0 ? 'disabled' : '') + '>上一項</button></div>' +
      '<div class="journey"><div class="progress"><i style="width:' + Math.round(done / total * 100) + '%"></i></div>' +
        '<span class="walker" style="left:' + Math.round(done / total * 100) + '%">' + mascot(30) + '</span><span class="goal">🏁</span></div>' +
      '<section class="item ' + (has ? 'is-done' : '') + '">' +
        '<div class="name">' + esc(it.name) + '</div>' +
        '<div class="tags">' + (it.spec ? '<span class="tag spec">' + esc(it.spec) + '</span>' : '') +
          (it.size && it.size !== 'F' ? '<span class="tag">尺寸 ' + esc(it.size) + '</span>' : '') +
          (it.loc ? '<span class="tag">儲位 ' + esc(it.loc) + '</span>' : '') +
          '<span class="status ' + (has ? 'done' : 'todo') + '">' + (has ? '✔ 已盤' + (it.by ? '（' + esc(it.by) + '）' : '') : '● 還沒盤') + '</span></div>' +
        '<div class="meta">編號 ' + esc(it.sku) + (bcHtml ? '　' + bcHtml : '') + '</div>' +
      '</section>' +
      '<div class="qty-box"><span class="label">數量</span><span>' + shown + (S.input !== '' || has ? '<span class="unit">個</span>' : '') + '</span></div>' +
      keypad('清除') +
      '<button class="btn-link" data-act="list">📋 看全部品項／找商品</button>' +
      '<button class="btn btn-plain" data-act="review">全部盤完了，去送出</button>' +
      '<div class="nav"><button class="btn-primary" data-act="ok">確定 ▶ 下一項</button></div>';
  }

  function vList() {
    const kw = S.search.trim().toLowerCase();
    const rows = S.items.map((x, i) => ({ x: x, i: i })).filter(o => {
      if (S.filter === 'todo' && o.x.qty !== null) return false;
      if (S.filter === 'done' && o.x.qty === null) return false;
      if (!kw) return true;
      return [o.x.name, o.x.sku, o.x.barcode, o.x.spec].some(v => String(v || '').toLowerCase().includes(kw));
    });
    const todo = S.items.length - countDone();
    return '<div class="bar"><button class="back" data-act="back-count">◀ 回盤點</button><div class="grow"></div>' + fontBtn() + '</div>' +
      '<h1>全部品項</h1>' +
      '<div class="filters">' +
        '<button data-filter="todo" class="' + (S.filter === 'todo' ? 'on' : '') + '">還沒盤 ' + todo + '</button>' +
        '<button data-filter="done" class="' + (S.filter === 'done' ? 'on' : '') + '">已盤 ' + countDone() + '</button>' +
        '<button data-filter="all" class="' + (S.filter === 'all' ? 'on' : '') + '">全部</button></div>' +
      '<input class="search" id="search" type="search" placeholder="🔍 打商品名稱、編號或條碼末幾碼" value="' + esc(S.search) + '">' +
      '<div id="rows">' + rowsHtml(rows) + '</div>';
  }
  function rowsHtml(rows) {
    if (!rows.length) return '<p class="center muted summary">沒有符合的品項</p>';
    return rows.map(o => '<button class="row ' + (o.x.qty !== null ? 'done' : 'todo') + '" data-goto="' + o.i + '">' +
      '<span class="r-main"><span class="r-name">' + esc(o.x.name) + '</span><br><span class="r-sub">' + esc(o.x.spec) + '　' + esc(o.x.sku) + '</span></span>' +
      '<span class="r-qty">' + (o.x.qty !== null ? o.x.qty + ' 個' : '還沒盤') + '</span></button>').join('');
  }

  function vReview() {
    const total = S.items.length, done = countDone(), todo = S.items.filter(x => x.qty === null);
    const pending = queue().filter(x => x.fileId === S.fileId).length;
    let html = '<div class="bar"><button class="back" data-act="back-count">◀ 回盤點</button><div class="grow"></div>' + fontBtn() + '</div>' +
      '<h1>送出盤點結果</h1><div class="card summary"><div>' + esc(S.fileName) + '</div>' +
      '<div>已盤 <span class="big">' + done + '</span> 項 ／ 共 ' + total + ' 項</div></div>';
    if (todo.length) {
      html += '<div class="bad">還有 ' + todo.length + ' 項沒盤，全部盤完才能送出。<br>真的沒有貨的，請填 0。</div>' +
        todo.slice(0, 30).map(x => '<button class="row todo" data-goto="' + S.items.indexOf(x) + '"><span class="r-main"><span class="r-name">' +
          esc(x.name) + '</span><br><span class="r-sub">' + esc(x.spec) + '</span></span><span class="r-qty">去盤 ▶</span></button>').join('');
    } else if (pending) {
      html += '<div class="warn">還有 ' + pending + ' 筆在上傳中，請等一下再送出。</div>' +
        '<button class="btn btn-plain" data-act="retry">🔄 再試一次上傳</button>';
    } else {
      html += '<div class="warn">送出後就不能再改了。<br>請確定每一項都數過了。</div>' +
        '<button class="btn btn-primary" data-act="submit">✔ 全部確定，送出</button>';
    }
    return html;
  }

  function vDone() {
    return '<div class="done-hero"><span class="star" style="left:12%;top:8px">⭐</span>' +
      '<span class="star" style="right:12%;top:20px;animation-delay:.4s">🌟</span>' +
      '<span class="star" style="left:22%;bottom:0;animation-delay:.8s">✨</span>' +
      '<div class="mascot-hop">' + mascot(150) + '</div></div>' +
      '<h1 class="center">全部完成，送出成功！</h1>' +
      '<p class="center"><span class="stamp">盤點完成</span></p>' +
      '<div class="stars">⭐⭐⭐</div>' +
      '<p class="center summary">' + esc(S.fileName) + '<br>共 ' + (S.doneCount || 0) + ' 項，已經通知主管了。<br>' +
      (S.sessionPts ? '這次得到 <b class="pts">' + S.sessionPts + ' 分</b>！<br>' : '') +
      esc(S.staff) + '，辛苦了！🍵</p>' + Game.card() +
      '<button class="btn btn-primary" data-act="tasks">回到單子列表</button>';
  }

  // ---------- 動作 ----------
  async function loadTasks() {
    busy(true, '讀取單子中…');
    try {
      const r = await api('list');
      if (r && r.ok) { S.tasks = r.tasks; S.view = 'tasks'; render(); }
      else if (r && r.error !== 'PIN_INVALID') await tell('讀取失敗：' + (r && (r.message || r.error)));
    } catch (e) {
      await tell('連不上網路，請確認手機有網路後再按「重新整理」。');
      S.view = 'tasks'; render();
    } finally { busy(false); }
  }

  async function openTask(id) {
    busy(true, '打開單子中…');
    try {
      const r = await api('items', { fileId: id });
      if (!r || !r.ok) {
        if (r && r.error === 'ALREADY_SUBMITTED') { await tell('這張單子已經送出了。'); return loadTasks(); }
        if (r && r.error !== 'PIN_INVALID') await tell('打不開：' + (r && (r.message || r.error)));
        return;
      }
      // 手機裡還沒上傳的資料蓋在最上面，避免畫面倒退
      const local = queue().filter(x => x.fileId === id);
      r.items.forEach(it => { const l = local.find(x => x.row === it.row); if (l) { it.qty = l.qty; it.by = S.staff; } });
      S.fileId = id; S.fileName = r.name; S.items = r.items; S.input = '';
      S.streak = 0; S.sessionPts = 0;
      const first = S.items.findIndex(x => x.qty === null);
      S.idx = first < 0 ? 0 : first;
      S.view = 'count'; render(); keepAwake();
    } catch (e) {
      await tell('連不上網路，請確認手機有網路後再試。');
    } finally { busy(false); }
  }

  async function confirmItem() {
    const it = S.items[S.idx];
    let qty;
    if (S.input === '') {
      if (it.qty !== null) return goNext(); // 已盤過、沒改 → 直接下一項
      const zero = await ask('還沒按數字。\n這項是 <span class="hl">0 個</span>（沒有貨）嗎？',
        [{ text: '對，0 個', cls: 'btn-primary', value: true }, { text: '不對，我再數', value: false }]);
      if (!zero) return;
      qty = 0;
    } else {
      qty = parseInt(S.input, 10);
      if (qty >= (CFG.LARGE_QTY_CONFIRM || 500)) {
        const okBig = await ask('數量是\n<span class="hl">' + qty + ' 個</span>\n對嗎？',
          [{ text: '對', cls: 'btn-primary', value: true }, { text: '不對，重打', value: false }]);
        if (!okBig) { S.input = ''; render(); return; }
      }
    }
    const wasNew = it.qty === null;
    const box = document.querySelector('.qty-box');
    const rect = box ? box.getBoundingClientRect() : null;
    it.qty = qty; it.by = S.staff; S.input = '';
    enqueue(S.fileId, it, qty);
    buzz();
    Fx.item(rect, wasNew ? '+' + PTS_PER_ITEM + ' 分' : '');
    let snd = 'item';
    if (wasNew) {
      const up = Game.addItem();
      if (up) { snd = 'levelup'; setTimeout(() => { Fx.confetti(2500); showCert(up.lv); }, 350); }
      else { const m = milestoneText(countDone(), S.items.length); if (m) { Fx.milestone(m); snd = 'milestone'; } }
    }
    Sound.play(snd);
    goNext();
  }

  function goNext() {
    S.input = '';
    const n = S.items.length;
    for (let k = 1; k <= n; k++) {
      const j = (S.idx + k) % n;
      if (S.items[j].qty === null) { S.idx = j; S.view = 'count'; return render(); }
    }
    S.view = 'review'; render(); // 全部盤完
  }

  async function clearItem() {
    const it = S.items[S.idx];
    if (S.input !== '') { S.input = ''; return render(); }
    if (it.qty === null) return;
    const yes = await ask('要把這項改回「還沒盤」嗎？', [{ text: '要，改回還沒盤', cls: 'btn-danger', value: true }, { text: '不要', value: false }]);
    if (!yes) return;
    it.qty = null; it.by = '';
    enqueue(S.fileId, it, null);
    render();
  }

  async function submit() {
    const yes = await ask('確定要送出嗎？\n送出後就不能再改了。', [
      { text: '確定送出', cls: 'btn-primary', value: true }, { text: '先不要', value: false }]);
    if (!yes) return;
    busy(true, '送出中，大約 10～30 秒，請不要關掉…');
    try {
      const r = await api('submit', { fileId: S.fileId });
      if (r && r.ok) { LS.del('items.' + S.fileId); S.doneCount = S.items.length; S.view = 'done'; render(); Fx.confetti(4000); buzz(); Sound.play('done'); }
      else if (r && r.error === 'UNFILLED') {
        const rows = new Set(r.unfilled.map(x => x.row));
        S.items.forEach(x => { if (rows.has(x.row)) x.qty = null; });
        await tell('系統顯示還有 ' + r.unfilled.length + ' 項沒盤，請補完再送出。'); render();
      } else if (r && r.error === 'ALREADY_SUBMITTED') { await tell('這張單子已經送出了。'); S.view = 'done'; render(); }
      else if (r && r.error !== 'PIN_INVALID') await tell('送出失敗：' + (r && (r.message || r.error)) + '\n請再試一次，或找主管。');
    } catch (e) {
      await tell('網路斷了，不確定有沒有送出成功。\n請回單子列表按「重新整理」：單子不見了就是成功了。');
    } finally { busy(false); }
  }

  let wakeLock = null;
  async function keepAwake() {
    try { if ('wakeLock' in navigator && !wakeLock) { wakeLock = await navigator.wakeLock.request('screen'); wakeLock.addEventListener('release', () => { wakeLock = null; }); } } catch (e) {}
  }
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && S.view === 'count') keepAwake(); });

  // ---------- 事件 ----------
  $app.addEventListener('click', async e => {
    const b = e.target.closest('button');
    if (!b || b.disabled) return;
    const d = b.dataset;
    if (d.key !== undefined) return onKey(d.key);
    if (d.staff) { S.staff = d.staff; LS.set('staff', S.staff); return loadTasks(); }
    if (d.open) return openTask(d.open);
    if (d.goto !== undefined) { S.idx = +d.goto; S.input = ''; S.view = 'count'; return render(); }
    if (d.filter) { S.filter = d.filter; return render(); }
    switch (d.act) {
      case 'sound': Sound.toggle(); return render();
      case 'cert': { const L = Game.level(Game.get().xp); return showCert(L.lv); }
      case 'font': {
        const on = document.documentElement.classList.toggle('big'); LS.set('big', on); return render();
      }
      case 'login': return doLogin();
      case 'new-staff': S.newName = ''; S.view = 'newstaff'; render(); { const el = document.getElementById('staff-name'); if (el) el.focus(); } return;
      case 'pick-staff': S.view = 'staff'; return render();
      case 'save-staff': return saveStaff();
      case 'tasks': S.items = []; return loadTasks();
      case 'refresh': return loadTasks();
      case 'switch': {
        S.staff = ''; LS.del('staff'); S.view = 'staff'; render();
        try { const r = await api('login'); if (r && r.ok) { S.staffList = r.staff || []; LS.set('staffList', S.staffList); render(); } } catch (e) {}
        return;
      }
      case 'ok': return confirmItem();
      case 'prev': S.idx = Math.max(0, S.idx - 1); S.input = ''; return render();
      case 'list': S.view = 'list'; return render();
      case 'back-count': S.view = 'count'; return render();
      case 'review': S.view = 'review'; render(); return flush();
      case 'retry': await flush(); return render();
      case 'submit': return submit();
    }
  });

  $app.addEventListener('keydown', e => {
    if (e.target.id === 'staff-name' && e.key === 'Enter') { e.preventDefault(); saveStaff(); }
  });

  $app.addEventListener('input', e => {
    if (e.target.id === 'staff-name') { S.newName = e.target.value; return; }
    if (e.target.id !== 'search') return;
    S.search = e.target.value;
    const kw = S.search.trim().toLowerCase();
    const rows = S.items.map((x, i) => ({ x: x, i: i })).filter(o => {
      if (S.filter === 'todo' && o.x.qty !== null) return false;
      if (S.filter === 'done' && o.x.qty === null) return false;
      return !kw || [o.x.name, o.x.sku, o.x.barcode, o.x.spec].some(v => String(v || '').toLowerCase().includes(kw));
    });
    document.getElementById('rows').innerHTML = rowsHtml(rows);
  });

  function onKey(k) {
    Sound.play('key');
    if (S.view === 'login') {
      if (k === 'clear') S.pinInput = '';
      else if (k === 'back') S.pinInput = S.pinInput.slice(0, -1);
      else if (S.pinInput.length < 8) S.pinInput += k;
      return render();
    }
    if (S.view === 'count') {
      if (k === 'clear') return clearItem();
      if (k === 'back') S.input = S.input.slice(0, -1);
      else if (S.input.length < (CFG.MAX_DIGITS || 5)) S.input = (S.input === '0' ? '' : S.input) + k;
      return render();
    }
  }

  async function saveStaff() {
    const name = String(S.newName || '').replace(/[,，\s]/g, '').slice(0, 10);
    if (!name) return tell('請先輸入名字。');
    const yes = await ask('你的名字是\n<span class="hl">' + esc(name) + '</span>\n對嗎？',
      [{ text: '對', cls: 'btn-primary', value: true }, { text: '不對，重打', value: false }]);
    if (!yes) return;
    busy(true, '登記中…');
    try {
      const r = await api('addStaff', { name: name });
      if (r && r.ok) {
        S.staff = r.name; LS.set('staff', S.staff);
        S.staffList = r.staff || []; LS.set('staffList', S.staffList);
        S.newName = '';
        return loadTasks();
      }
      if (r && r.error !== 'PIN_INVALID') await tell('登記失敗：' + (r && (r.message || r.error)));
    } catch (e) {
      await tell('連不上網路，請確認手機有網路。');
    } finally { busy(false); }
  }

  async function doLogin() {
    busy(true, '確認中…');
    try {
      const prev = S.pin; S.pin = S.pinInput;
      const r = await api('login');
      if (r && r.ok) {
        LS.set('pin', S.pin); S.staffList = r.staff || []; LS.set('staffList', S.staffList); S.pinInput = '';
        if (S.staff && S.staffList.includes(S.staff)) return loadTasks();
        S.view = 'staff'; render();
      } else {
        S.pin = prev; S.pinInput = ''; render(); await tell('通行碼不對，請再試一次。');
      }
    } catch (e) {
      await tell('連不上網路，請確認手機有網路。');
    } finally { busy(false); }
  }

  // ---------- 示範模式假後端 ----------
  const MockApi = {
    data() {
      return LS.get('mock', null) || {
        pin: '1234', staff: [],
        tasks: [{ id: 'demo1', name: '示範盤點單_12月', items: [
          ['DEMO-001', '長效抗菌噴劑', '250ML', '4710000000017'], ['DEMO-002', '長效抗菌噴劑 隨行瓶', '60ML', '4710000000024'],
          ['DEMO-003', '泡沫式乾洗手', '50ml', '4710000000031'], ['DEMO-004', '泡泡洗手液-檸檬', '300ml', '4710000000048'],
          ['DEMO-005', '低敏洗衣精', '1000ML', '4710000000055'], ['DEMO-006', '地板清潔劑', '500ml', '4710000000062'],
          ['DEMO-007', '寵物潔耳液', '100ml', '4710000000079'], ['DEMO-008', '抑菌濕紙巾24入', '箱', '']
        ].map((a, i) => ({ row: i + 2, sku: a[0], name: a[1], spec: a[2], size: 'F', barcode: a[3], loc: '', qty: null, by: '' })) }]
      };
    },
    save(d) { LS.set('mock', d); },
    async call(b) {
      await new Promise(r => setTimeout(r, 350));
      if (!navigator.onLine) throw new Error('offline'); // 示範模式也模擬斷網
      const d = this.data();
      if (b.action === 'login') return b.pin === d.pin ? { ok: true, staff: d.staff } : { ok: false, error: 'PIN_INVALID' };
      if (b.pin !== d.pin) return { ok: false, error: 'PIN_INVALID' };
      const t = d.tasks.find(x => x.id === b.fileId);
      switch (b.action) {
        case 'addStaff': {
          const n = String(b.name || '').replace(/[,，\s]/g, '').slice(0, 10);
          if (!n) return { ok: false, error: 'NAME_EMPTY' };
          if (d.staff.indexOf(n) < 0) d.staff.push(n);
          this.save(d); return { ok: true, name: n, staff: d.staff };
        }
        case 'list': return { ok: true, tasks: d.tasks.map(x => ({ id: x.id, name: x.name, total: x.items.length, done: x.items.filter(i => i.qty !== null).length })) };
        case 'items': return t ? { ok: true, name: t.name, items: JSON.parse(JSON.stringify(t.items)) } : { ok: false, error: 'ALREADY_SUBMITTED' };
        case 'saveBatch':
          if (!t) return { ok: false, error: 'ALREADY_SUBMITTED' };
          b.items.forEach(s => { const it = t.items.find(i => i.row === s.row); if (it) { it.qty = s.qty; it.by = s.qty === null ? '' : b.staff; } });
          this.save(d); return { ok: true, saved: b.items.map(s => s.row), rejected: [] };
        case 'submit': {
          if (!t) return { ok: false, error: 'ALREADY_SUBMITTED' };
          const un = t.items.filter(i => i.qty === null);
          if (un.length) return { ok: false, error: 'UNFILLED', unfilled: un };
          LS.del('mock'); // 示範：送出後重置，方便再練習
          return { ok: true };
        }
      }
      return { ok: false, error: 'UNKNOWN_ACTION' };
    }
  };

  // ---------- 啟動 ----------
  if ('serviceWorker' in navigator && location.protocol === 'https:') {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  }
  updateBanner();
  if (S.pin && S.staff) { S.view = 'tasks'; render(); loadTasks(); flush(); }
  else if (S.pin) { S.view = 'staff'; render(); }
  else render();
})();
