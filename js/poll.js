/**
 * poll.js — Poll data management
 */
const Poll = {
  genCode: () => Math.floor(100000 + Math.random() * 900000).toString(),
  genId:   () => Math.random().toString(36).slice(2, 9),

  async create(title, questions) {
    await Sync.ensureSession();
    const code = Poll.genCode();
    const poll = {
      code,
      title: title || '未命名投票',
      hostId: Sync.sessionId,
      status: 'lobby',         // lobby | active | showing_results | ended
      currentQuestion: 0,
      questions: questions.map((q, i) => ({
        id: Poll.genId(),
        index: i,
        text: q.text,
        options: q.options,
        multi: !!q.multi        // allow selecting more than one option
      })),
      participants: {},
      responses: {},
      createdAt: Sync.serverTime()
    };

    if (Sync.isLoggedIn()) {
      poll.userId = Sync.currentUser.uid;
    }

    await Sync.set(`polls/${code}`, poll);

    if (Sync.isLoggedIn()) {
      await Sync.set(`users/${Sync.currentUser.uid}/polls/${code}`, true);
    }

    return code;
  },

  async get(code) { return Sync.get(`polls/${code}`); },


  async _https(path, method = 'GET', data, guest, keepalive = false) {
    const url = new URL(path + '.json', FIREBASE_CONFIG.databaseURL + '/');
    if (method !== 'GET') {
      url.searchParams.set('auth', await guest.getToken());
    }
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 9000);
    try {
      const response = await fetch(url, {
        method, signal: controller.signal, keepalive, cache: 'no-store',
        body: data === undefined ? undefined : JSON.stringify(data)
      });
      if (response.status === 401 || response.status === 403) {
        throw Object.assign(new Error('Realtime Database denied HTTPS request'), { code: 'PERMISSION_DENIED' });
      }
      if (!response.ok) throw new Error('Realtime Database HTTP ' + response.status);
      return await response.json();
    } finally {
      clearTimeout(timeout);
    }
  },

  async getForJoin(code) {
    let timer;
    try {
      return await Promise.any([
        this.get(code).then(poll => ({ poll, viaHttps: false })),
        new Promise(resolve => { timer = setTimeout(resolve, 1800); })
          .then(() => this._https('polls/' + code))
          .then(poll => ({ poll, viaHttps: true }))
      ]);
    } finally {
      clearTimeout(timer);
    }
  },

  watchViaHttps(code, guest, onPoll) {
    const pollPath = 'polls/' + code;
    const participantPath = pollPath + '/participants/' + guest.uid;
    let stopped = false;
    let timer;
    let lastPresence = Date.now();
    let previous;

    const stop = () => {
      if (stopped) return;
      stopped = true;
      clearTimeout(timer);
      window.removeEventListener('pagehide', onPageHide);
      this._https(participantPath, 'DELETE', undefined, guest, true).catch(() => {});
    };
    const onPageHide = event => { if (!event.persisted) stop(); };
    const refresh = async () => {
      try {
        const poll = await this._https(pollPath);
        if (stopped || !poll) return;
        const snapshot = JSON.stringify(poll);
        if (snapshot !== previous) {
          previous = snapshot;
          onPoll(poll);
        }
        if (poll.status === 'ended') {
          stop();
        } else if (Date.now() - lastPresence >= 25000) {
          await this._https(participantPath, 'PUT', { joinedAt: Sync.serverTime(), viaHttps: true }, guest);
          lastPresence = Date.now();
        }
      } catch (error) {
        console.warn('[Poll] HTTPS refresh failed:', error.code || error.name);
      } finally {
        if (!stopped) timer = setTimeout(refresh, 2200);
      }
    };

    window.addEventListener('pagehide', onPageHide);
    refresh();
    return stop;
  },

  async updateStatus(code, status) {
    await Sync.update(`polls/${code}`, { status });
  },

  async setQuestion(code, index) {
    await Sync.update(`polls/${code}`, {
      currentQuestion: index,
      status: 'active'
    });
  },

  async showResults(code) {
    await Sync.update(`polls/${code}`, { status: 'showing_results' });
  },

  async endPoll(code) {
    await Sync.update(`polls/${code}`, { status: 'ended' });
  },

  // Manual reset: clear every vote in the room (all questions) so it can be reused
  // for the next class. People already in the room stay joined and can vote again.
  // An ended poll reopens on its first question.
  async resetVotes(code) {
    await Sync.ref(`polls/${code}/responses`).remove();
    const poll = await Sync.get(`polls/${code}`);
    // Back to question 1 so a multi-question poll starts over; an ended poll reopens.
    const upd = { currentQuestion: 0 };
    if (poll && poll.status === 'ended') upd.status = 'active';
    if (poll) await Sync.update(`polls/${code}`, upd);
  },

  // Trainer link (results screen) moves the whole room to another question:
  // every phone switches because participants follow currentQuestion.
  async goToQuestion(code, idx) {
    const poll = await Sync.get(`polls/${code}`);
    const total = poll?.questions?.length || 0;
    if (!total) return;
    const to = Math.max(0, Math.min(total - 1, idx));
    await Sync.update(`polls/${code}`, { currentQuestion: to, status: 'active' });
  },

  // Host adds an option (e.g. another team) to a live question. Votes already cast are kept;
  // voters' screens re-render with the new option because they listen to the whole poll.
  // Returns 'added', 'exists' or 'empty'.
  async addOption(code, qIndex, label) {
    const text = (label || '').trim().slice(0, 80);
    if (!text) return 'empty';
    let result = 'exists';
    await Sync.ref(`polls/${code}/questions/${qIndex}/options`).transaction(opts => {
      const list = Array.isArray(opts) ? opts : (opts ? Object.values(opts) : []);
      if (list.some(o => String(o).toLowerCase() === text.toLowerCase())) { result = 'exists'; return; }
      result = 'added';
      return [...list, text];
    });
    return result;
  },

  // "Team A", "Team B" -> "Team C"; otherwise "选项 N".
  suggestNextOption(options) {
    const list = options || [];
    const last = String(list[list.length - 1] || '');
    const m = last.match(/^(.*?)([A-Y])$/);
    if (m) return m[1] + String.fromCharCode(m[2].charCodeAt(0) + 1);
    return `选项 ${list.length + 1}`;
  },

  async submitVote(code, questionId, answer, guest) {
    const path = 'polls/' + code + '/responses/' + questionId + '/' + (guest?.uid || Sync.sessionId);
    if (guest) await this._https(path, 'PUT', answer, guest);
    else await Sync.set(path, answer);
  },

  async joinParticipant(code, guest) {
    const path = 'polls/' + code + '/participants/' + (guest?.uid || Sync.sessionId);
    if (guest) {
      await this._https(path, 'PUT', { joinedAt: Sync.serverTime(), viaHttps: true }, guest);
      return;
    }
    const ref = Sync.ref(path);
    const disconnect = ref.onDisconnect();
    disconnect.remove().catch(e => console.warn('[Poll] Could not register disconnect cleanup:', e));
    try {
      await ref.set({ joinedAt: Sync.serverTime() });
    } catch (e) {
      disconnect.cancel().catch(() => {});
      throw e;
    }
  },

  // An answer is a string (single choice) or an array of strings (multi choice).
  tallyVotes(responses, options) {
    const counts = {};
    options.forEach(o => counts[o] = 0);
    if (responses) {
      Object.values(responses).forEach(ans => {
        const picks = Array.isArray(ans) ? ans : [ans];
        picks.forEach(p => {
          if (counts[p] !== undefined) counts[p]++;
        });
      });
    }
    return counts;
  },

  // Number of people who answered. With multi-select the sum of the tallied
  // counts exceeds this, so percentages must be based on respondents.
  countRespondents(responses) {
    return responses ? Object.keys(responses).length : 0;
  },

  async getUserPolls(uid) {
    const index = await Sync.get(`users/${uid}/polls`);
    if (!index) return [];

    const codes = Object.keys(index);
    const polls = await Promise.all(
      codes.map(async code => {
        const poll = await Sync.get(`polls/${code}`);
        if (!poll) return null;
        return {
          code,
          title: poll.title,
          status: poll.status,
          createdAt: poll.createdAt,
          questionCount: poll.questions ? poll.questions.length : 0,
          totalVotes: Poll._countTotalVotes(poll),
          questions: poll.questions,
          responses: poll.responses
        };
      })
    );

    return polls.filter(Boolean).sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
  },

  _countTotalVotes(poll) {
    if (!poll.responses) return 0;
    let total = 0;
    for (const qId of Object.keys(poll.responses)) {
      total += Object.keys(poll.responses[qId]).length;
    }
    return total;
  }
};
