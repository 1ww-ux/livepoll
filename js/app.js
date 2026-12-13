/**
 * app.js — LivePoll main application controller
 */
const App = {
  role: null,           // 'host' | 'participant'
  currentCode: null,
  pollData: null,
  listeners: [],        // cleanup functions
  myAnswer: null,
  dashboardPolls: [],

  // ── Init ──────────────────────────────────────────────

  async init() {
    await Sync.init();

    Sync.onAuth(user => this._onAuthStateChanged(user));

    // A results link is a display only. Joining remains a separate action.
    const params = new URLSearchParams(window.location.search);
    const resultsCode = params.get('results');
    const code = params.get('join');
    if (resultsCode === null && !code) this.showScreen('home');

    this._bindHome();
    this._bindCreate();
    this._bindHost();
    this._bindJoin();
    this._bindAuth();
    this._bindDashboard();
    this._bindShare();
    this._bindMisc();

    if (resultsCode !== null) {
      await Sync.waitForAuth();
      this.openResultsDisplay(resultsCode);
    } else if (code) {
      this.startJoin(code);
    }
  },

  // ── Screen Management ────────────────────────────────

  showScreen(id) {
    document.querySelectorAll('.screen').forEach(s => s.classList.remove('active'));
    const el = document.getElementById(`screen-${id}`);
    if (el) el.classList.add('active');
    this._updateJoinPanel(['waiting', 'vote', 'voted', 'p-results'].includes(id));
  },

  // Participant screens shown on a projector get a "Scan to join" QR panel on the right
  // (wide screens only; CSS hides it on phones).
  _updateJoinPanel(show) {
    const panel = document.getElementById('joinSidePanel');
    if (!panel) return;
    if (!show || !this.currentCode) {
      panel.hidden = true;
      document.body.classList.remove('has-join-panel');
      return;
    }
    if (panel.dataset.code !== this.currentCode) {
      const url = this._getJoinUrl(this.currentCode);
      const qrEl = document.getElementById('joinSideQr');
      qrEl.innerHTML = '';
      if (typeof QRCode !== 'undefined') {
        new QRCode(qrEl, { text: url, width: 180, height: 180, colorDark: '#0f0f0f', colorLight: '#ffffff', correctLevel: QRCode.CorrectLevel.M });
      }
      document.getElementById('joinSideCode').textContent = this.currentCode;
      document.getElementById('joinSideUrl').textContent = url.replace(/^https?:\/\//, '');
      panel.dataset.code = this.currentCode;
    }
    panel.hidden = false;
    document.body.classList.add('has-join-panel');
  },

  // ── Auth State ──────────────────────────────────────

  _onAuthStateChanged(user) {
    const signInBtn   = document.getElementById('btnSignIn');
    const profileArea = document.getElementById('userProfile');
    const avatarImg   = document.getElementById('userAvatar');

    if (user && !user.isAnonymous) {
      signInBtn.style.display = 'none';
      profileArea.style.display = 'flex';
      avatarImg.src = user.photoURL || '';
      avatarImg.alt = user.displayName || '用户';

      document.getElementById('dropdownAvatar').src = user.photoURL || '';
      document.getElementById('dropdownName').textContent = user.displayName || '用户';
      document.getElementById('dropdownEmail').textContent = user.email || '';
    } else {
      signInBtn.style.display = 'inline-flex';
      profileArea.style.display = 'none';
      document.getElementById('userDropdown').style.display = 'none';
    }
  },

  _bindAuth() {
    document.getElementById('btnSignIn').onclick = async () => {
      await Sync.signInWithGoogle();
    };

    document.getElementById('btnUserMenu').onclick = (e) => {
      e.stopPropagation();
      const dropdown = document.getElementById('userDropdown');
      const isOpen = dropdown.style.display !== 'none';
      dropdown.style.display = isOpen ? 'none' : 'block';

      if (!isOpen) {
        const rect = document.getElementById('btnUserMenu').getBoundingClientRect();
        dropdown.style.top = (rect.bottom + 8) + 'px';
        dropdown.style.right = (window.innerWidth - rect.right) + 'px';
      }
    };

    document.addEventListener('click', () => {
      document.getElementById('userDropdown').style.display = 'none';
    });

    document.getElementById('btnMyPolls').onclick = () => {
      this._openDashboard();
    };

    document.getElementById('btnDropdownMyPolls').onclick = () => {
      document.getElementById('userDropdown').style.display = 'none';
      this._openDashboard();
    };

    document.getElementById('btnSignOut').onclick = async () => {
      document.getElementById('userDropdown').style.display = 'none';
      await Sync.signOut();
      this.showScreen('home');
    };
  },

  // ── Dashboard ──────────────────────────────────────

  _bindDashboard() {
    document.getElementById('btnBackFromDashboard').onclick = () => {
      this.showScreen('home');
    };

    document.getElementById('btnEmptyCreate').onclick = () => {
      this.showScreen('create');
    };

    document.getElementById('btnBackFromPollDetail').onclick = () => {
      this._openDashboard();
    };

    document.getElementById('btnDuplicatePoll').onclick = () => {
      this._duplicatePoll(this._detailPoll);
    };
  },

  async _openDashboard() {
    if (!Sync.isLoggedIn()) return;

    const listEl    = document.getElementById('dashboardList');
    const emptyEl   = document.getElementById('dashboardEmpty');
    const loadingEl = document.getElementById('dashboardLoading');

    listEl.innerHTML = '';
    emptyEl.style.display = 'none';
    loadingEl.style.display = 'flex';

    this.showScreen('dashboard');

    try {
      const polls = await Poll.getUserPolls(Sync.currentUser.uid);
      this.dashboardPolls = polls;

      loadingEl.style.display = 'none';

      if (polls.length === 0) {
        emptyEl.style.display = 'flex';
        return;
      }

      polls.forEach(poll => {
        const card = document.createElement('div');
        card.className = 'poll-card';
        card.dataset.code = poll.code;

        const statusClass = poll.status === 'ended' ? 'status-ended'
                          : (poll.status === 'active' || poll.status === 'showing_results') ? 'status-active'
                          : 'status-lobby';
        const statusLabel = poll.status === 'ended' ? '已结束'
                          : (poll.status === 'active' || poll.status === 'showing_results') ? '进行中'
                          : '等待开始';

        const date = poll.createdAt
          ? new Date(poll.createdAt).toLocaleDateString('zh-CN', {
              month: 'short', day: 'numeric', year: 'numeric'
            })
          : '';

        card.innerHTML = `
          <div class="poll-card-header">
            <h3 class="poll-card-title">${this._escapeHtml(poll.title)}</h3>
            <span class="poll-card-status ${statusClass}">${statusLabel}</span>
          </div>
          <div class="poll-card-meta">
            <span>${poll.questionCount} 道题</span>
            <span class="meta-dot">·</span>
            <span>${poll.totalVotes} 票</span>
            ${date ? `<span class="meta-dot">·</span><span>${date}</span>` : ''}
          </div>
        `;

        card.onclick = () => this._openPollDetail(poll);
        listEl.appendChild(card);
      });
    } catch (e) {
      console.error('[App] Failed to load dashboard:', e);
      loadingEl.style.display = 'none';
      listEl.innerHTML = '<p class="error-msg">加载投票失败，请重试。</p>';
    }
  },

  _openPollDetail(poll) {
    this._detailCode = poll.code;
    this._detailTitle = poll.title;
    this._detailPoll = poll;
    document.getElementById('pollDetailTitle').textContent = poll.title;

    const metaEl = document.getElementById('pollDetailMeta');
    const date = poll.createdAt
      ? new Date(poll.createdAt).toLocaleDateString('zh-CN', {
          month: 'short', day: 'numeric', year: 'numeric'
        })
      : '';
    metaEl.innerHTML = `
      <span>房间码：${poll.code}</span>
      <span class="meta-dot">·</span>
      <span>共 ${poll.totalVotes} 票</span>
      ${date ? `<span class="meta-dot">·</span><span>${date}</span>` : ''}
    `;

    const questionsEl = document.getElementById('pollDetailQuestions');
    questionsEl.innerHTML = '';

    poll.questions.forEach((q, i) => {
      const block = document.createElement('div');
      block.className = 'detail-question-block';

      const responses = poll.responses ? poll.responses[q.id] : null;
      const counts = Poll.tallyVotes(responses, q.options);
      const totalQ = Poll.countRespondents(responses);

      block.innerHTML = `
        <div class="detail-question-label">
          第 ${i + 1} 题
          ${q.multi ? '<span class="multi-badge">可多选</span>' : ''}
        </div>
        <h3 class="detail-question-text">${this._escapeHtml(q.text)}</h3>
        <div class="detail-chart chart-container"></div>
        <div class="detail-vote-count">${totalQ} 票</div>
      `;

      questionsEl.appendChild(block);
      Charts.render(block.querySelector('.detail-chart'), q.options, counts, totalQ || 1);
    });

    // Show duplicate only for ended polls, show QR sidebar for live polls
    const isLive = poll.status === 'active' || poll.status === 'showing_results' || poll.status === 'lobby';
    document.getElementById('pollDetailActions').style.display = isLive ? 'none' : 'flex';

    const sidebar = document.getElementById('pollDetailSidebar');
    if (isLive) {
      sidebar.style.display = 'flex';
      const qrEl = document.getElementById('detailSidebarQr');
      qrEl.innerHTML = '';
      const url = this._getJoinUrl(poll.code);
      if (typeof QRCode !== 'undefined') {
        new QRCode(qrEl, { text: url, width: 120, height: 120, colorDark: '#0f0f0f', colorLight: '#ffffff', correctLevel: QRCode.CorrectLevel.M });
      }
      document.getElementById('detailSidebarCode').textContent = poll.code;
      document.getElementById('detailSidebarUrl').textContent = url;
    } else {
      sidebar.style.display = 'none';
    }

    this.showScreen('poll-detail');
  },

  _escapeHtml(str) {
    const div = document.createElement('div');
    div.textContent = str;
    return div.innerHTML;
  },

  // ── Home ─────────────────────────────────────────────

  _bindHome() {
    document.getElementById('btnCreatePoll').onclick = () => this.showScreen('create');

    document.getElementById('btnHomeJoin').onclick = () => {
      const code = document.getElementById('homeJoinCode').value.trim();
      if (code.length === 6) this.startJoin(code);
      else this.showScreen('join');
    };

    document.getElementById('homeJoinCode').addEventListener('keydown', e => {
      if (e.key === 'Enter') document.getElementById('btnHomeJoin').click();
    });

    document.getElementById('homeJoinCode').addEventListener('input', e => {
      e.target.value = e.target.value.replace(/\D/g, '').slice(0, 6);
    });
  },

  // ── Create ────────────────────────────────────────────

  _bindCreate() {
    document.getElementById('btnBackFromCreate').onclick = () => this.showScreen('home');

    document.getElementById('btnAddQuestion').onclick = () => this._addQuestion();

    document.getElementById('btnLaunchPoll').onclick = () => this.launchPoll();

    this._makeSortable(
      document.getElementById('questionsList'),
      '.question-card',
      () => this._renumberQuestions()
    );

    // Start with one question
    this._addQuestion();
  },

  _addQuestion(data = null) {
    const list = document.getElementById('questionsList');
    const idx  = list.children.length + 1;
    const card = document.createElement('div');
    card.className = 'question-card';
    card.draggable = true;
    card.dataset.idx = idx;
    card.innerHTML = `
      <div class="question-card-header">
        <span class="drag-handle q-drag-handle" title="拖动排序">⠿</span>
        <span class="question-number">第 ${idx} 题</span>
        <label class="multi-toggle" title="允许参与者选择多个选项">
          <input type="checkbox" class="q-multi">
          <span>可多选</span>
        </label>
        <button class="btn-remove-q" title="删除">×</button>
      </div>
      <div class="form-section">
        <input type="text" class="input-field q-text" placeholder="请输入问题…" maxlength="200">
      </div>
      <div class="options-list"></div>
      <button class="btn-add-option">+ 添加选项</button>
    `;

    if (data) {
      card.querySelector('.q-text').value = data.text || '';
      card.querySelector('.q-multi').checked = !!data.multi;
    }

    card.querySelector('.btn-remove-q').onclick = () => {
      card.remove();
      this._renumberQuestions();
    };

    card.querySelector('.btn-add-option').onclick = () => {
      this._addOption(card.querySelector('.options-list'));
    };

    const optList = card.querySelector('.options-list');
    if (data && data.options && data.options.length) {
      data.options.forEach(opt => this._addOption(optList, opt));
    } else {
      this._addOption(optList, 'Option A');
      this._addOption(optList, 'Option B');
    }

    this._makeOptionsSortable(optList);
    list.appendChild(card);
  },

  _addOption(list, val = '') {
    const row = document.createElement('div');
    row.className = 'option-row';
    row.draggable = true;
    row.innerHTML = `
      <span class="drag-handle opt-drag-handle" title="拖动排序">⠿</span>
      <input type="text" class="option-input" placeholder="请输入选项…" maxlength="100">
      <button class="btn-remove-opt" title="删除">×</button>
    `;
    row.querySelector('.option-input').value = val;
    row.querySelector('.btn-remove-opt').onclick = () => row.remove();
    list.appendChild(row);
  },

  _renumberQuestions() {
    document.querySelectorAll('.question-card .question-number').forEach((el, i) => {
      el.textContent = `第 ${i + 1} 题`;
    });
  },

  // ── Drag & Drop Reordering ───────────────────────────
  //
  // Both lists share one mechanism: on dragover we find the sibling whose
  // vertical midpoint is below the cursor and insert the dragged element
  // before it, so the list reflows live under the pointer.

  _elementAfterPoint(container, selector, y) {
    const items = [...container.querySelectorAll(`:scope > ${selector}:not(.dragging)`)];
    return items.reduce((closest, child) => {
      const box = child.getBoundingClientRect();
      const offset = y - box.top - box.height / 2;
      if (offset < 0 && offset > closest.offset) return { offset, element: child };
      return closest;
    }, { offset: Number.NEGATIVE_INFINITY, element: null }).element;
  },

  _makeSortable(container, selector, onDrop) {
    if (!container || container.dataset.sortable === '1') return;
    container.dataset.sortable = '1';

    container.addEventListener('dragstart', e => {
      const item = e.target.closest(selector);
      if (!item || !container.contains(item)) return;
      item.classList.add('dragging');
      e.dataTransfer.effectAllowed = 'move';
      // Firefox requires data to be set for the drag to start at all.
      e.dataTransfer.setData('text/plain', '');
    });

    container.addEventListener('dragend', e => {
      const item = e.target.closest(selector);
      if (item) item.classList.remove('dragging');
      container.classList.remove('drag-active');
      if (onDrop) onDrop();
    });

    container.addEventListener('dragover', e => {
      const dragging = container.querySelector(`:scope > ${selector}.dragging`);
      if (!dragging) return;   // ignore drags originating in another list
      e.preventDefault();
      e.dataTransfer.dropEffect = 'move';
      container.classList.add('drag-active');
      const after = this._elementAfterPoint(container, selector, e.clientY);
      if (after === null) container.appendChild(dragging);
      else container.insertBefore(dragging, after);
    });

    container.addEventListener('drop', e => {
      if (container.querySelector(`:scope > ${selector}.dragging`)) e.preventDefault();
    });
  },

  _makeOptionsSortable(optList) {
    this._makeSortable(optList, '.option-row');
  },

  _collectQuestions() {
    const cards = document.querySelectorAll('.question-card');
    const questions = [];
    for (const card of cards) {
      const text = card.querySelector('.q-text').value.trim();
      const options = [...card.querySelectorAll('.option-input')]
        .map(i => i.value.trim()).filter(Boolean);
      const multi = card.querySelector('.q-multi').checked;
      if (!text) { alert('请填写所有问题。'); return null; }
      if (options.length < 2) { alert('每道题至少需要两个选项。'); return null; }
      if (new Set(options).size !== options.length) {
        alert(`“${text}”有重复选项，请确保各选项互不相同。`);
        return null;
      }
      questions.push({ text, options, multi });
    }
    if (!questions.length) { alert('请至少添加一道题。'); return null; }
    return questions;
  },

  async launchPoll() {
    const title = document.getElementById('pollTitle').value.trim() || '未命名投票';
    const questions = this._collectQuestions();
    if (!questions) return;

    const btn = document.getElementById('btnLaunchPoll');
    btn.textContent = '正在发起…'; btn.disabled = true;

    try {
      const code = await Poll.create(title, questions);
      this.role = 'host';
      this.currentCode = code;
      this.pollData = await Poll.get(code);
      this._openLobby();
    } catch (e) {
      console.error(e);
      alert('创建投票失败，请检查 Firebase 配置。');
    } finally {
      btn.textContent = '发起投票 →'; btn.disabled = false;
    }
  },

  // ── LOBBY (Host) ──────────────────────────────────────

  _openLobby() {
    const code = this.currentCode;
    document.getElementById('lobbyPollTitle').textContent = this.pollData.title;
    document.getElementById('lobbyRoomCode').textContent = code;

    const url = `${location.origin}${location.pathname}?join=${code}`;
    document.getElementById('lobbyUrl').textContent = url;

    const qrEl = document.getElementById('lobbyQr');
    qrEl.innerHTML = '';
    if (typeof QRCode !== 'undefined') {
      new QRCode(qrEl, { text: url, width: 140, height: 140, colorDark: '#0f0f0f', colorLight: '#ffffff', correctLevel: QRCode.CorrectLevel.M });
    }

    // Listen for participant count
    let participants = {};
    const updateCount = () => {
      const activeSince = Date.now() - 75000;
      const count = Object.values(participants).filter(entry =>
        !entry.viaHttps || entry.joinedAt > activeSince
      ).length;
      document.getElementById('lobbyParticipantCount').textContent = count;
    };
    const off = Sync.on(`polls/${code}/participants`, data => {
      participants = data || {};
      updateCount();
    });
    const refreshCount = setInterval(updateCount, 10000);
    this.listeners.push(() => {
      off();
      clearInterval(refreshCount);
    });

    this.showScreen('lobby');
  },

  _bindHost() {
    document.getElementById('btnStartPoll').onclick = async () => {
      await Poll.setQuestion(this.currentCode, 0);
      this._openHostQuestion(0);
    };

    document.getElementById('btnHostReveal').onclick = async () => {
      await Poll.showResults(this.currentCode);
    };

    document.getElementById('btnHostNext').onclick = async () => {
      const next = (this.pollData.currentQuestion || 0) + 1;
      if (next >= this.pollData.questions.length) {
        await Poll.endPoll(this.currentCode);
        this.showScreen('ended');
      } else {
        this.pollData.currentQuestion = next;
        await Poll.setQuestion(this.currentCode, next);
        this._openHostQuestion(next);
      }
    };
  },

  _openHostQuestion(idx) {
    const q    = this.pollData.questions[idx];
    const code = this.currentCode;
    const total = this.pollData.questions.length;

    this._paintHostQuestion(q, idx, total);
    this._paintHostJoinSidebar(code);
    document.getElementById('hostVoteCount').textContent = '0';

    const isLast = idx === total - 1;
    document.getElementById('btnHostNext').textContent = isLast ? '结束投票' : '下一题 →';
    document.getElementById('btnHostReveal').style.display = 'inline-flex';

    // Clear old listeners
    this.listeners.forEach(off => typeof off === 'function' && off());
    this.listeners = [];

    // Live vote tally
    const off = Sync.on(`polls/${code}/responses/${q.id}`, data => this._paintHostTally(q, data));
    this.listeners.push(off);

    this.showScreen('host-active');
  },

  _paintHostQuestion(q, idx, total) {
    document.getElementById('hostProgress').textContent = `第 ${idx + 1} 题 / 共 ${total} 题`;
    document.getElementById('hostQuestionText').textContent = q.text;
    document.getElementById('hostMultiBadge').style.display = q.multi ? 'inline-block' : 'none';
  },

  _paintHostJoinSidebar(code) {
    document.getElementById('hostRoomCode').textContent = `房间码：${code}`;
    const sidebarQr = document.getElementById('hostSidebarQr');
    sidebarQr.innerHTML = '';
    const url = this._getJoinUrl(code);
    if (typeof QRCode !== 'undefined') {
      new QRCode(sidebarQr, { text: url, width: 120, height: 120, colorDark: '#0f0f0f', colorLight: '#ffffff', correctLevel: QRCode.CorrectLevel.M });
    }
    document.getElementById('hostSidebarCode').textContent = code;
    document.getElementById('hostSidebarUrl').textContent = url;
  },

  _paintHostTally(q, responses) {
    const counts = Poll.tallyVotes(responses, q.options);
    // Percentages are per respondent, including on multi-select questions.
    const voters = Poll.countRespondents(responses);
    document.getElementById('hostVoteCount').textContent = voters;
    Charts.render(document.getElementById('hostChart'), q.options, counts, voters || 1);
  },

  openResultsDisplay(code) {
    const screen = document.getElementById('screen-host-active');
    const badge = document.getElementById('hostStatusBadge');
    const status = document.getElementById('hostResultsStatus');
    this.currentCode = code;
    screen.dataset.results = 'true';
    badge.textContent = '投票结果';
    this.showScreen('host-active');

    const showUnavailable = message => {
      screen.dataset.resultsUnavailable = 'true';
      status.textContent = message;
    };
    if (!/^\d{6}$/.test(code)) {
      showUnavailable('请在结果链接中填写有效的六位房间码。');
      return;
    }
    if (!Sync.db) {
      showUnavailable('无法连接到 LivePoll，请刷新页面重试。');
      return;
    }
    showUnavailable('正在加载结果…');
    this._paintHostJoinSidebar(code);

    const off = Sync.on(`polls/${code}`, poll => {
      const idx = poll?.currentQuestion ?? 0;
      const q = poll?.questions?.[idx];
      if (!q || !Array.isArray(q.options)) {
        showUnavailable('找不到投票，请检查房间码。');
        return;
      }
      delete screen.dataset.resultsUnavailable;
      const ended = poll.status === 'ended';
      screen.dataset.resultsEnded = String(ended);
      badge.textContent = ended ? '最终结果' : '实时结果';
      status.textContent = poll.status === 'lobby' ? '正在等待主持人开始投票…' : '';
      this._paintHostQuestion(q, idx, poll.questions.length);
      this._paintHostTally(q, poll.responses?.[q.id]);
      screen.dataset.multiQ = String(poll.questions.length > 1);
      const isHost = !!Sync.sessionId && poll.hostId === Sync.sessionId;
      document.getElementById('btnResultsPrev').disabled = !isHost || idx <= 0;
      document.getElementById('btnResultsNext').disabled = !isHost || idx >= poll.questions.length - 1;
    }, () => showUnavailable('无法加载结果，请刷新页面重试。'));
    this.listeners.push(off);
  },

  // ── JOIN (Participant) ────────────────────────────────

  _bindJoin() {
    document.getElementById('btnJoinBack').onclick = () => this.showScreen('home');

    document.getElementById('btnJoinPoll').onclick = () => {
      this.startJoin(document.getElementById('joinCode').value.trim());
    };

    document.getElementById('joinCode').addEventListener('keydown', e => {
      if (e.key === 'Enter') document.getElementById('btnJoinPoll').click();
    });

    document.getElementById('joinCode').addEventListener('input', e => {
      e.target.value = e.target.value.replace(/\D/g, '').slice(0, 6);
      document.getElementById('joinError').style.display = 'none';
    });
  },

  async startJoin(code) {
    if (!/^\d{6}$/.test(code || '')) {
      this.showScreen('join');
      return;
    }

    const btn = document.getElementById('btnJoinPoll');
    if (btn.disabled) return;

    const error = document.getElementById('joinError');
    document.getElementById('joinCode').value = code;
    error.style.display = 'none';
    btn.textContent = '正在加入…';
    btn.disabled = true;
    this.showScreen('join');

    let timer;
    const beforeDeadline = (request, message, timeoutMs = 12000) => Promise.race([
      request,
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(Object.assign(new Error(message), { code: 'join/timeout' })), timeoutMs);
      })
    ]).finally(() => clearTimeout(timer));

    try {
      if (!Sync.db && !(await Sync.init())) {
        throw Object.assign(new Error('Firebase SDK unavailable'), { code: 'join/sdk-unavailable' });
      }

      const { poll, viaHttps } = await beforeDeadline(Poll.getForJoin(code), '连接投票服务器超时，请切换网络后重试。');
      if (!poll || poll.status === 'ended') {
        error.textContent = '找不到可加入的投票，请检查房间码。';
        error.style.display = 'block';
        return;
      }

      let guest;
      if (!viaHttps) {
        try {
          await beforeDeadline(Sync.ensureSession(), '建立访客会话超时。', 4000);
        } catch (e) {
          guest = await beforeDeadline(GuestAuth.open(), '无法连接访客身份服务，请换一个网络后重试。');
        }
      } else {
        guest = await beforeDeadline(GuestAuth.open(), '无法连接访客身份服务，请换一个网络后重试。');
      }
      await beforeDeadline(Poll.joinParticipant(code, guest), '登记参与者超时，请稍后重试。');

      this.role = 'participant';
      this._participantViaHttps = !!guest;
      this._httpsGuest = guest;
      this.currentCode = code;
      this.pollData = poll;
      this.myAnswer = null;
      document.getElementById('waitingRoomCode').textContent = `房间码：${code}`;
      this.showScreen('waiting');

      const onPoll = data => {
        if (!data) return;
        this.pollData = data;
        this._handlePollChange(data);
      };
      const off = guest ? Poll.watchViaHttps(code, guest, onPoll) : Sync.on(`polls/${code}`, onPoll);
      this.listeners.push(off);
    } catch (e) {
      console.error('[App] Failed to join poll:', e);
      const messages = {
        'join/timeout': e.message,
        'join/sdk-unavailable': '投票组件未加载。请刷新页面，或用系统浏览器打开此链接。',
        'auth/network-request-failed': '无法连接访客登录服务。请切换网络，或用系统浏览器打开此链接。',
        'AbortError': '无法连接访客身份服务，请换一个网络后重试。',
        'auth/web-storage-unsupported': '此浏览器无法建立访客会话，请用系统浏览器打开此链接。',
        'PERMISSION_DENIED': '暂时无法登记参与者，请重新打开链接后重试。'
      };
      error.textContent = messages[e.code] || messages[e.name] || '暂时无法加入投票，请稍后重试。';
      error.style.display = 'block';
    } finally {
      btn.textContent = '加入 →';
      btn.disabled = false;
    }
  },

  _handlePollChange(poll) {
    if (this.role !== 'participant') return;

    if (poll.status === 'ended') {
      this.showScreen('ended');
      return;
    }

    if (poll.status === 'lobby') {
      this.showScreen('waiting');
      return;
    }

    const idx = poll.currentQuestion || 0;
    const q   = poll.questions[idx];

    if (poll.status === 'active') {
      // Votes and joins also change the poll: redraw only when the question or its options change,
      // and show "submitted" to someone who already answered this question.
      const key = `${idx}|${(q.options || []).join('\u0001')}`;
      const answered = poll.responses?.[q.id]?.[this._httpsGuest?.uid || Sync.sessionId] != null;
      const onVote = document.getElementById('screen-vote').classList.contains('active');
      if (answered) {
        if (!document.getElementById('screen-voted').classList.contains('active')) this.showScreen('voted');
      } else if (!(onVote && this._voteKey === key)) {
        this._voteKey = key;
        this.myAnswer = null;
        this._openVote(q, idx, poll.questions.length);
      }
      return;
    }

    if (poll.status === 'showing_results') {
      this._showParticipantResults(q, poll.responses?.[q.id]);
    }
  },

  _openVote(q, idx, total) {
    document.getElementById('voteProgress').textContent = `第 ${idx + 1} 题 / 共 ${total} 题`;
    document.getElementById('voteRoom').textContent = `房间码：${this.currentCode}`;
    document.getElementById('voteQuestionText').textContent = q.text;

    const container = document.getElementById('voteOptions');
    container.innerHTML = '';

    const submitBtn = document.getElementById('btnVoteSubmit');
    const hint      = document.getElementById('voteHint');

    if (q.multi) {
      // Multi-select: toggle freely, then confirm with the Submit button.
      const picked = new Set();

      hint.textContent = '请选择所有符合的选项';
      hint.style.display = 'block';
      submitBtn.style.display = 'inline-flex';
      submitBtn.disabled = true;
      submitBtn.textContent = '提交';

      const syncSubmit = () => {
        submitBtn.disabled = picked.size === 0;
        submitBtn.textContent = picked.size ? `提交（${picked.size}）` : '提交';
      };

      q.options.forEach(opt => {
        const btn = document.createElement('button');
        btn.className = 'vote-option vote-option-multi';
        btn.innerHTML = `<span class="vote-check" aria-hidden="true"></span><span class="vote-option-text"></span>`;
        btn.querySelector('.vote-option-text').textContent = opt;
        btn.setAttribute('aria-pressed', 'false');
        btn.onclick = () => {
          if (this.myAnswer) return;          // already submitted
          if (picked.has(opt)) picked.delete(opt);
          else picked.add(opt);
          btn.classList.toggle('selected', picked.has(opt));
          btn.setAttribute('aria-pressed', picked.has(opt) ? 'true' : 'false');
          syncSubmit();
        };
        container.appendChild(btn);
      });

      submitBtn.onclick = async () => {
        if (this.myAnswer || picked.size === 0) return;
        // Preserve the question's option order rather than click order.
        const answer = q.options.filter(o => picked.has(o));
        this.myAnswer = answer;
        submitBtn.disabled = true;
        container.querySelectorAll('.vote-option').forEach(b => b.disabled = true);
        try {
          await Poll.submitVote(this.currentCode, q.id, answer, this._httpsGuest);
        } catch (e) {
          this.myAnswer = null;
          container.querySelectorAll('.vote-option').forEach(b => b.disabled = false);
          syncSubmit();
          alert('投票未能提交。请稍后重试。');
          return;
        }
        setTimeout(() => this.showScreen('voted'), 400);
      };
    } else {
      // Single choice: tapping an option submits immediately.
      hint.style.display = 'none';
      submitBtn.style.display = 'none';
      submitBtn.onclick = null;

      q.options.forEach(opt => {
        const btn = document.createElement('button');
        btn.className = 'vote-option';
        btn.textContent = opt;
        btn.onclick = async () => {
          if (this.myAnswer) return;
          this.myAnswer = opt;
          container.querySelectorAll('.vote-option').forEach(b => {
            b.classList.toggle('selected', b === btn);
            b.disabled = true;
          });
          try {
            await Poll.submitVote(this.currentCode, q.id, opt, this._httpsGuest);
          } catch (e) {
            this.myAnswer = null;
            container.querySelectorAll('.vote-option').forEach(b => b.disabled = false);
            btn.classList.remove('selected');
            alert('投票未能提交。请稍后重试。');
            return;
          }
          setTimeout(() => this.showScreen('voted'), 400);
        };
        container.appendChild(btn);
      });
    }

    this.showScreen('vote');
  },

  _showParticipantResults(q, responses) {
    const counts = Poll.tallyVotes(responses, q.options);
    const total  = Poll.countRespondents(responses);

    document.getElementById('pResultsQuestion').textContent = q.text;

    const waiting = document.getElementById('pResultsWaiting');
    const isLast  = (this.pollData.currentQuestion || 0) >= (this.pollData.questions.length - 1);
    waiting.textContent = isLast ? '投票即将结束…' : '正在等待下一题…';

    Charts.render(
      document.getElementById('pResultsChart'),
      q.options, counts, total || 1,
      this.myAnswer
    );

    this.showScreen('p-results');
  },

  // ── Misc ──────────────────────────────────────────────

  // ── Share ───────────────────────────────────────────

  _getJoinUrl(code) {
    return `${location.origin}${location.pathname}?join=${code}`;
  },

  async _copyLink(code, btn, url = this._getJoinUrl(code)) {
    try {
      await navigator.clipboard.writeText(url);
      const orig = btn.innerHTML;
      btn.innerHTML = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg> 已复制！`;
      btn.classList.add('btn-copied');
      setTimeout(() => { btn.innerHTML = orig; btn.classList.remove('btn-copied'); }, 2000);
    } catch {
      prompt('请复制此链接：', url);
    }
  },

  _getWhatsAppUrl(code, title) {
    const url = this._getJoinUrl(code);
    const text = `欢迎在 LivePoll 参加我的实时投票“${title}”！\n${url}`;
    return `https://wa.me/?text=${encodeURIComponent(text)}`;
  },

  _getTelegramUrl(code, title) {
    const url = this._getJoinUrl(code);
    const text = `欢迎在 LivePoll 参加我的实时投票“${title}”！`;
    return `https://t.me/share/url?url=${encodeURIComponent(url)}&text=${encodeURIComponent(text)}`;
  },

  _bindShare() {
    // Lobby share buttons
    document.getElementById('btnLobbyCopyLink').onclick = () => {
      this._copyLink(this.currentCode, document.getElementById('btnLobbyCopyLink'));
    };

    document.getElementById('btnLobbyWhatsApp').onclick = () => {
      const a = document.getElementById('btnLobbyWhatsApp');
      a.href = this._getWhatsAppUrl(this.currentCode, this.pollData?.title || '未命名投票');
    };

    document.getElementById('btnLobbyTelegram').onclick = () => {
      const a = document.getElementById('btnLobbyTelegram');
      a.href = this._getTelegramUrl(this.currentCode, this.pollData?.title || '未命名投票');
    };

    // Host active sidebar copy button
    document.getElementById('btnHostCopyLink').onclick = () => {
      this._copyLink(this.currentCode, document.getElementById('btnHostCopyLink'));
    };

    document.getElementById('btnResetVotes').onclick = async (event) => {
      const btn = event.currentTarget;
      const code = this.currentCode;
      if (!code) return;
      const poll = await Poll.get(code);
      const votes = poll ? Poll._countTotalVotes(poll) : 0;
      const ok = confirm(`确定要重置投票 ${code} 吗？\n\n此操作会清除当前的 ${votes} 票，票数将归零。` +
                         '房间码、二维码和问题会保留。此操作无法撤销。');
      if (!ok) return;
      const label = btn.textContent;
      btn.disabled = true;
      btn.textContent = '正在重置…';
      try {
        await Poll.resetVotes(code);
        btn.textContent = '投票已重置 ✓';
      } catch (err) {
        console.error(err);
        btn.textContent = '重置失败';
      }
      setTimeout(() => { btn.textContent = label; btn.disabled = false; }, 2000);
    };

    // Trainer link: move every phone to the previous / next question
    const goTo = async (step) => {
      const code = this.currentCode;
      if (!code) return;
      const poll = await Poll.get(code);
      await Poll.goToQuestion(code, (poll?.currentQuestion ?? 0) + step);
    };
    document.getElementById('btnResultsPrev').onclick = () => goTo(-1);
    document.getElementById('btnResultsNext').onclick = () => goTo(1);

    // Add an option to the live question (e.g. Team C when a third team turns up)
    document.getElementById('btnAddOption').onclick = async (event) => {
      const btn = event.currentTarget;
      const code = this.currentCode;
      if (!code) return;
      const poll = await Poll.get(code);
      const idx = poll?.currentQuestion ?? 0;
      const q = poll?.questions?.[idx];
      if (!q) return;
      const label = prompt(`为以下问题添加选项：\n“${q.text}”`, Poll.suggestNextOption(q.options));
      if (label === null) return;
      const text = btn.textContent;
      btn.disabled = true;
      try {
        const res = await Poll.addOption(code, idx, label);
        btn.textContent = res === 'added' ? '已添加 ✓' : res === 'exists' ? '选项已存在' : '未添加选项';
        // A team vote asks the same teams in every question: offer to add the new option everywhere.
        const others = (poll.questions || []).map((_, i) => i).filter(i => i !== idx);
        if (res === 'added' && others.length &&
            confirm(`也将“${label.trim()}”添加到其他 ${others.length} 道题吗？`)) {
          for (const i of others) await Poll.addOption(code, i, label);
        }
        // Host screen keeps its own copy of the question: refresh it (the results screen listens live).
        const local = this.pollData?.questions?.[idx];
        if (res === 'added' && local && this.role !== 'participant') {
          const fresh = await Poll.get(code);
          local.options = fresh.questions[idx].options;
          this._paintHostTally(local, fresh.responses?.[local.id]);
        }
      } catch (err) {
        console.error(err);
        btn.textContent = '添加失败';
      }
      setTimeout(() => { btn.textContent = text; btn.disabled = false; }, 2000);
    };

    document.getElementById('btnHostCopyResults').onclick = (event) => {
      const url = `${location.origin}${location.pathname}?results=${this.currentCode}`;
      this._copyLink(this.currentCode, event.currentTarget, url);
    };

    // Poll detail share buttons
    document.getElementById('btnDetailCopyLink').onclick = () => {
      this._copyLink(this._detailCode, document.getElementById('btnDetailCopyLink'));
    };

    document.getElementById('btnDetailWhatsApp').onclick = () => {
      const a = document.getElementById('btnDetailWhatsApp');
      a.href = this._getWhatsAppUrl(this._detailCode, this._detailTitle || '投票');
    };

    document.getElementById('btnDetailTelegram').onclick = () => {
      const a = document.getElementById('btnDetailTelegram');
      a.href = this._getTelegramUrl(this._detailCode, this._detailTitle || '投票');
    };
  },

  _detailCode: null,
  _detailTitle: null,
  _detailPoll: null,

  _duplicatePoll(poll) {
    if (!poll || !poll.questions) return;

    // Clear the create form
    const list = document.getElementById('questionsList');
    list.innerHTML = '';
    document.getElementById('pollTitle').value = poll.title || '';

    // Populate questions from the source poll
    poll.questions.forEach(q => this._addQuestion(q));

    this.showScreen('create');
  },

  _bindMisc() {
    document.getElementById('btnEndedHome').onclick = () => {
      this.listeners.forEach(off => typeof off === 'function' && off());
      this.listeners = [];
      this.role = null; this.currentCode = null; this.pollData = null;
      // Reset create screen
      document.getElementById('questionsList').innerHTML = '';
      document.getElementById('pollTitle').value = '';
      this._addQuestion();
      this.showScreen('home');
    };
  }
};

document.addEventListener('DOMContentLoaded', () => App.init());
