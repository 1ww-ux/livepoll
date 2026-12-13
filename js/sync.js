/**
 * sync.js — Firebase real-time sync for LivePoll
 */
const Sync = {
  db: null,
  sessionId: null,
  auth: null,
  currentUser: null,
  authReady: false,
  _authReadyPromise: null,
  _anonymousSignIn: null,
  _authListeners: [],

  async init() {
    if (!SYNC_ENABLED) return false;
    if (this.auth) return true;
    try {
      if (!firebase.apps.length) firebase.initializeApp(FIREBASE_CONFIG);
      this.db = firebase.database();
      this.auth = firebase.auth();
      this.auth.languageCode = 'zh-CN';

      // Process any pending redirect sign-in result (fallback)
      this.auth.getRedirectResult().catch(() => {});

      // Create a one-time promise that resolves when auth state is first known
      this._authReadyPromise = new Promise(resolve => {
        this.auth.onAuthStateChanged(user => {
          this.currentUser = user;
          this.sessionId = user?.uid || null;
          if (!this.authReady) {
            this.authReady = true;
            resolve(user);
          }
          this._authListeners.forEach(cb => cb(user));
        });
      });

      return true;
    } catch (e) {
      console.error('[Sync] init failed:', e);
      return false;
    }
  },

  ref(path) { return this.db ? this.db.ref(path) : null; },

  async get(path) {
    const snap = await this.ref(path).once('value');
    return snap.exists() ? snap.val() : null;
  },

  async set(path, data) { await this.ref(path).set(data); },

  async update(path, data) { await this.ref(path).update(data); },

  on(path, cb, onError) {
    const r = this.ref(path);
    const listener = snap => cb(snap.exists() ? snap.val() : null);
    if (r) r.on('value', listener, onError);
    return () => r && r.off('value', listener);
  },

  offAll(path) { const r = this.ref(path); if (r) r.off(); },

  serverTime() { return firebase.database.ServerValue.TIMESTAMP; },

  waitForAuth() {
    return this._authReadyPromise || Promise.resolve(null);
  },

  async ensureSession() {
    if (!this.auth && !(await this.init())) throw new Error('Firebase authentication is unavailable');
    await this.waitForAuth();

    if (!this.auth.currentUser) {
      this._anonymousSignIn ||= this.auth.signInAnonymously().catch(async error => {
        if (error.code !== 'auth/web-storage-unsupported') throw error;
        await this.auth.setPersistence(firebase.auth.Auth.Persistence.NONE);
        return this.auth.signInAnonymously();
      }).finally(() => {
        this._anonymousSignIn = null;
      });
      await this._anonymousSignIn;
    }
    this.sessionId = this.auth.currentUser.uid;
  },

  async signInWithGoogle() {
    const provider = new firebase.auth.GoogleAuthProvider();
    try {
      const result = await this.auth.signInWithPopup(provider);
      return result.user;
    } catch (e) {
      // Fallback: if popup blocked, try redirect
      if (e.code === 'auth/popup-blocked' || e.code === 'auth/popup-closed-by-user') {
        console.warn('[Sync] Popup blocked, trying redirect...');
        await this.auth.signInWithRedirect(provider);
      } else {
        console.error('[Sync] Google sign-in failed:', e);
      }
      return null;
    }
  },

  async signOut() {
    try {
      await this.auth.signOut();
    } catch (e) {
      console.error('[Sync] sign-out failed:', e);
    }
  },

  onAuth(cb) {
    this._authListeners.push(cb);
    if (this.authReady) cb(this.currentUser);
    return () => {
      this._authListeners = this._authListeners.filter(fn => fn !== cb);
    };
  },

  isLoggedIn() {
    return !!this.currentUser && !this.currentUser.isAnonymous;
  }
};
