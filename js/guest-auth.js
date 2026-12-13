/* Firebase guest identity for the HTTPS participant connection. */
const GuestAuth = {
  async _request(host, path, body, contentType, timeoutMs) {
    const url = new URL(path, host);
    url.searchParams.set('key', FIREBASE_CONFIG.apiKey);
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': contentType },
        body,
        signal: controller.signal
      });
      const data = await response.json();
      if (!response.ok) {
        throw Object.assign(new Error('Guest identity request failed'), {
          code: data.error?.message || 'guest/http-error',
          status: response.status
        });
      }
      return data;
    } finally {
      clearTimeout(timeout);
    }
  },

  async open() {
    const sdkUser = Sync.auth?.currentUser;
    if (sdkUser) return { uid: sdkUser.uid, getToken: () => sdkUser.getIdToken() };

    const storageKey = 'livepoll-guest:' + FIREBASE_CONFIG.projectId;
    let credentials;
    try { credentials = JSON.parse(sessionStorage.getItem(storageKey)); } catch {}
    const save = () => {
      try { sessionStorage.setItem(storageKey, JSON.stringify(credentials)); } catch {}
    };

    if (!credentials?.uid || !credentials?.refreshToken) {
      const body = JSON.stringify({ returnSecureToken: true });
      let result;
      try {
        result = await this._request('https://identitytoolkit.googleapis.com', '/v1/accounts:signUp', body, 'application/json', 4000);
      } catch (error) {
        if (error.status >= 400 && error.status < 500) throw error;
        result = await this._request('https://www.googleapis.com', '/identitytoolkit/v3/relyingparty/signupNewUser', body, 'application/json', 6500);
      }
      credentials = {
        uid: result.localId,
        token: result.idToken,
        refreshToken: result.refreshToken,
        expiresAt: Date.now() + Number(result.expiresIn) * 1000
      };
      save();
    }

    let refreshing;
    const guest = {
      uid: credentials.uid,
      getToken: () => {
        if (credentials.token && Date.now() < credentials.expiresAt - 60000) {
          return Promise.resolve(credentials.token);
        }
        refreshing ||= this._request(
          'https://securetoken.googleapis.com', '/v1/token',
          new URLSearchParams({ grant_type: 'refresh_token', refresh_token: credentials.refreshToken }),
          'application/x-www-form-urlencoded', 8500
        ).then(result => {
          credentials.token = result.id_token;
          credentials.refreshToken = result.refresh_token;
          credentials.expiresAt = Date.now() + Number(result.expires_in) * 1000;
          save();
          return credentials.token;
        }).finally(() => { refreshing = null; });
        return refreshing;
      }
    };
    await guest.getToken();
    return guest;
  }
};
