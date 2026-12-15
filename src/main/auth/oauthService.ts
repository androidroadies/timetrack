import crypto from 'node:crypto';
import http from 'node:http';
import {
  GOOGLE_OAUTH_AUTH_ENDPOINT,
  GOOGLE_OAUTH_REVOKE_ENDPOINT,
  GOOGLE_OAUTH_SCOPES,
  GOOGLE_OAUTH_TOKEN_ENDPOINT,
  GOOGLE_USERINFO_ENDPOINT,
} from '@shared/constants';
import type { AppConfigService } from '../config/appConfig';
import type { SessionStore, StoredAuthSession } from './sessionStore';

export class AuthRevokedError extends Error {
  constructor(message = 'Google authorization was revoked or expired. Please sign in again.') {
    super(message);
    this.name = 'AuthRevokedError';
  }
}

export class NetworkUnavailableError extends Error {
  constructor(message = 'Network is unavailable to reach Google services.') {
    super(message);
    this.name = 'NetworkUnavailableError';
  }
}

interface TokenEndpointResponse {
  access_token: string;
  expires_in: number;
  refresh_token?: string;
  scope?: string;
  token_type?: string;
  error?: string;
  error_description?: string;
}

interface GoogleUserInfo {
  sub: string;
  email: string;
  email_verified?: boolean;
  name?: string;
}

export type FetchLike = typeof fetch;
export type OpenBrowserFn = (url: string) => Promise<void>;

function base64UrlEncode(buf: Buffer): string {
  return buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function isNetworkFailure(err: unknown): boolean {
  if (!(err instanceof Error)) return false;
  const msg = err.message.toLowerCase();
  const code = (err as NodeJS.ErrnoException & { cause?: { code?: string } }).cause?.code ?? '';
  return (
    msg.includes('fetch failed') ||
    msg.includes('network') ||
    msg.includes('enotfound') ||
    msg.includes('econnrefused') ||
    msg.includes('etimedout') ||
    msg.includes('eai_again') ||
    ['ENOTFOUND', 'ECONNREFUSED', 'ETIMEDOUT', 'EAI_AGAIN', 'ECONNRESET'].includes(code)
  );
}

const CALLBACK_SUCCESS_HTML = `<!doctype html>
<html>
  <head>
    <meta charset="utf-8" />
    <title>Employee Monitor — Authentication Complete</title>
    <style>
      body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; background: #0f172a; color: #f8fafc; display:flex; align-items:center; justify-content:center; height:100vh; margin:0; }
      .card { background:#1e293b; border:1px solid #334155; border-radius:16px; padding:32px; max-width:440px; text-align:center; box-shadow: 0 20px 40px rgba(0,0,0,0.4); }
      h1 { font-size:20px; margin:0 0 12px; color:#38bdf8; }
      p { font-size:14px; color:#cbd5e1; line-height:1.5; margin:0; }
    </style>
  </head>
  <body>
    <div class="card">
      <h1>Google Sign-In Successful</h1>
      <p>Authentication succeeded. You can close this browser tab and return to the Employee Monitor application.</p>
    </div>
  </body>
</html>`;

const CALLBACK_ERROR_HTML = (reason: string) => `<!doctype html>
<html>
  <head>
    <meta charset="utf-8" />
    <title>Employee Monitor — Authentication Failed</title>
    <style>
      body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; background: #0f172a; color: #f8fafc; display:flex; align-items:center; justify-content:center; height:100vh; margin:0; }
      .card { background:#1e293b; border:1px solid #7f1d1d; border-radius:16px; padding:32px; max-width:440px; text-align:center; }
      h1 { font-size:20px; margin:0 0 12px; color:#f87171; }
      p { font-size:14px; color:#cbd5e1; line-height:1.5; margin:0; }
    </style>
  </head>
  <body>
    <div class="card">
      <h1>Authentication Failed</h1>
      <p>${reason.replace(/[<>&"']/g, '')}</p>
    </div>
  </body>
</html>`;

export class OAuthService {
  private readonly appConfig: AppConfigService;
  private readonly sessionStore: SessionStore;
  private readonly fetchImpl: FetchLike;
  private readonly openBrowser: OpenBrowserFn;
  private cachedSession: StoredAuthSession | null = null;
  private refreshPromise: Promise<StoredAuthSession> | null = null;
  private onRevokedCallback: (() => void) | null = null;

  constructor(
    appConfig: AppConfigService,
    sessionStore: SessionStore,
    openBrowser: OpenBrowserFn,
    fetchImpl: FetchLike = fetch,
  ) {
    this.appConfig = appConfig;
    this.sessionStore = sessionStore;
    this.openBrowser = openBrowser;
    this.fetchImpl = fetchImpl;
  }

  onSessionRevoked(cb: () => void): void {
    this.onRevokedCallback = cb;
  }

  async getStoredSession(): Promise<StoredAuthSession | null> {
    if (this.cachedSession) return this.cachedSession;
    const loaded = await this.sessionStore.load();
    this.cachedSession = loaded;
    return loaded;
  }

  async signInWithLoopback(timeoutMs = 180_000): Promise<StoredAuthSession> {
    const oauthConfig = await this.appConfig.resolveOAuthConfig();
    if (!oauthConfig.clientId) {
      throw new Error(
        'Google OAuth Client ID is not configured. Configure GOOGLE_OAUTH_CLIENT_ID in .env or via the OAuth Setup panel.',
      );
    }

    const codeVerifier = base64UrlEncode(crypto.randomBytes(32));
    const codeChallenge = base64UrlEncode(crypto.createHash('sha256').update(codeVerifier).digest());
    const expectedState = base64UrlEncode(crypto.randomBytes(24));

    const { code, redirectUri } = await this.awaitLoopbackCode(
      oauthConfig.clientId,
      codeChallenge,
      expectedState,
      timeoutMs,
    );

    const tokenPayload = await this.exchangeAuthCode({
      code,
      codeVerifier,
      redirectUri,
      clientId: oauthConfig.clientId,
      clientSecret: oauthConfig.clientSecret,
    });

    if (!tokenPayload.refresh_token) {
      throw new Error(
        'Google did not return a refresh token. Ensure OAuth access_type=offline and prompt=consent are granted.',
      );
    }

    const userInfo = await this.fetchUserInfo(tokenPayload.access_token);
    if (!userInfo.email || userInfo.email_verified === false) {
      throw new Error('Google account email is missing or not verified.');
    }

    const session: StoredAuthSession = {
      access_token: tokenPayload.access_token,
      refresh_token: tokenPayload.refresh_token,
      expires_at: Date.now() + (tokenPayload.expires_in || 3600) * 1000,
      scope: tokenPayload.scope ?? GOOGLE_OAUTH_SCOPES.join(' '),
      token_type: tokenPayload.token_type ?? 'Bearer',
      user_sub: userInfo.sub,
      user_email: userInfo.email.toLowerCase(),
      user_name: userInfo.name?.trim() || userInfo.email.split('@')[0] || 'User',
      saved_at: new Date().toISOString(),
    };

    await this.sessionStore.save(session);
    this.cachedSession = session;
    return session;
  }

  private async awaitLoopbackCode(
    clientId: string,
    codeChallenge: string,
    expectedState: string,
    timeoutMs: number,
  ): Promise<{ code: string; redirectUri: string }> {
    return new Promise((resolve, reject) => {
      let settled = false;
      const server = http.createServer((req, res) => {
        if (!req.url || !req.url.startsWith('/oauth2/callback')) {
          res.writeHead(404);
          res.end('Not Found');
          return;
        }

        const url = new URL(req.url, 'http://127.0.0.1');
        const state = url.searchParams.get('state');
        const error = url.searchParams.get('error');
        const code = url.searchParams.get('code');

        if (error) {
          res.writeHead(400, { 'Content-Type': 'text/html; charset=utf-8' });
          res.end(CALLBACK_ERROR_HTML(`Google returned error: ${error}`));
          finish(new Error(`Google OAuth denied: ${error}`));
          return;
        }

        if (!state || state !== expectedState || !code) {
          res.writeHead(400, { 'Content-Type': 'text/html; charset=utf-8' });
          res.end(CALLBACK_ERROR_HTML('OAuth state mismatch or missing authorization code.'));
          finish(new Error('OAuth state validation failed'));
          return;
        }

        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(CALLBACK_SUCCESS_HTML);
        finish(null, { code, redirectUri });
      });

      let timer: NodeJS.Timeout | null = null;
      let redirectUri = '';

      const finish = (err: Error | null, result?: { code: string; redirectUri: string }) => {
        if (settled) return;
        settled = true;
        if (timer) clearTimeout(timer);
        server.close(() => undefined);
        if (err) reject(err);
        else if (result) resolve(result);
      };

      server.on('error', (err) => finish(err));

      server.listen(0, '127.0.0.1', () => {
        const addr = server.address();
        if (!addr || typeof addr === 'string') {
          finish(new Error('Failed to bind local OAuth loopback server'));
          return;
        }
        redirectUri = `http://127.0.0.1:${addr.port}/oauth2/callback`;
        const authUrl = new URL(GOOGLE_OAUTH_AUTH_ENDPOINT);
        authUrl.searchParams.set('client_id', clientId);
        authUrl.searchParams.set('redirect_uri', redirectUri);
        authUrl.searchParams.set('response_type', 'code');
        authUrl.searchParams.set('scope', GOOGLE_OAUTH_SCOPES.join(' '));
        authUrl.searchParams.set('code_challenge', codeChallenge);
        authUrl.searchParams.set('code_challenge_method', 'S256');
        authUrl.searchParams.set('state', expectedState);
        authUrl.searchParams.set('access_type', 'offline');
        authUrl.searchParams.set('prompt', 'consent select_account');

        timer = setTimeout(() => {
          finish(new Error('Google sign-in timed out. Please try again.'));
        }, timeoutMs);

        this.openBrowser(authUrl.toString()).catch((err) => {
          finish(err instanceof Error ? err : new Error('Failed to open system browser for Google OAuth'));
        });
      });
    });
  }

  private async exchangeAuthCode(params: {
    code: string;
    codeVerifier: string;
    redirectUri: string;
    clientId: string;
    clientSecret: string;
  }): Promise<TokenEndpointResponse> {
    const body = new URLSearchParams({
      code: params.code,
      client_id: params.clientId,
      code_verifier: params.codeVerifier,
      redirect_uri: params.redirectUri,
      grant_type: 'authorization_code',
    });
    if (params.clientSecret) {
      body.set('client_secret', params.clientSecret);
    }

    let res: Response;
    try {
      res = await this.fetchImpl(GOOGLE_OAUTH_TOKEN_ENDPOINT, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: body.toString(),
      });
    } catch (err) {
      if (isNetworkFailure(err)) throw new NetworkUnavailableError();
      throw err;
    }

    const payload = (await res.json()) as TokenEndpointResponse;
    if (!res.ok || payload.error) {
      throw new Error(
        payload.error_description || payload.error || `Token exchange failed with HTTP ${res.status}`,
      );
    }
    return payload;
  }

  private async fetchUserInfo(accessToken: string): Promise<GoogleUserInfo> {
    let res: Response;
    try {
      res = await this.fetchImpl(GOOGLE_USERINFO_ENDPOINT, {
        headers: { Authorization: `Bearer ${accessToken}` },
      });
    } catch (err) {
      if (isNetworkFailure(err)) throw new NetworkUnavailableError();
      throw err;
    }

    if (!res.ok) {
      throw new Error(`Failed to fetch verified Google user profile (HTTP ${res.status})`);
    }
    return (await res.json()) as GoogleUserInfo;
  }

  async getValidAccessToken(forceRefresh = false): Promise<string> {
    const session = await this.getStoredSession();
    if (!session) {
      throw new AuthRevokedError('No active authentication session. Please sign in.');
    }

    const bufferMs = 120_000;
    if (!forceRefresh && Date.now() < session.expires_at - bufferMs) {
      return session.access_token;
    }

    const refreshed = await this.refreshAccessToken();
    return refreshed.access_token;
  }

  async refreshAccessToken(): Promise<StoredAuthSession> {
    if (this.refreshPromise) {
      return this.refreshPromise;
    }

    this.refreshPromise = this.performRefresh().finally(() => {
      this.refreshPromise = null;
    });
    return this.refreshPromise;
  }

  private async performRefresh(): Promise<StoredAuthSession> {
    const session = await this.getStoredSession();
    if (!session || !session.refresh_token) {
      await this.handleRevocation();
      throw new AuthRevokedError();
    }

    const oauthConfig = await this.appConfig.resolveOAuthConfig();
    if (!oauthConfig.clientId) {
      throw new Error('Google OAuth Client ID is not configured.');
    }

    const body = new URLSearchParams({
      client_id: oauthConfig.clientId,
      refresh_token: session.refresh_token,
      grant_type: 'refresh_token',
    });
    if (oauthConfig.clientSecret) {
      body.set('client_secret', oauthConfig.clientSecret);
    }

    let res: Response;
    try {
      res = await this.fetchImpl(GOOGLE_OAUTH_TOKEN_ENDPOINT, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: body.toString(),
      });
    } catch (err) {
      if (isNetworkFailure(err)) {
        throw new NetworkUnavailableError();
      }
      throw err;
    }

    let payload: TokenEndpointResponse;
    try {
      payload = (await res.json()) as TokenEndpointResponse;
    } catch {
      if (res.status >= 500) {
        throw new NetworkUnavailableError(`Google token endpoint returned HTTP ${res.status}`);
      }
      await this.handleRevocation();
      throw new AuthRevokedError();
    }

    if (!res.ok || payload.error) {
      if (
        payload.error === 'invalid_grant' ||
        payload.error === 'unauthorized_client' ||
        res.status === 401
      ) {
        await this.handleRevocation();
        throw new AuthRevokedError(
          payload.error_description ||
            'Google authorization was revoked or expired. Please sign in again.',
        );
      }
      if (res.status >= 500 || res.status === 429) {
        throw new NetworkUnavailableError(`Temporary OAuth server error (${res.status})`);
      }
      throw new Error(payload.error_description || payload.error || `Refresh failed (${res.status})`);
    }

    const updated: StoredAuthSession = {
      ...session,
      access_token: payload.access_token,
      refresh_token: payload.refresh_token ?? session.refresh_token,
      expires_at: Date.now() + (payload.expires_in || 3600) * 1000,
      scope: payload.scope ?? session.scope,
      saved_at: new Date().toISOString(),
    };

    await this.sessionStore.save(updated);
    this.cachedSession = updated;
    return updated;
  }

  private async handleRevocation(): Promise<void> {
    this.cachedSession = null;
    await this.sessionStore.clear().catch(() => undefined);
    this.onRevokedCallback?.();
  }

  async signOut(): Promise<void> {
    const session = await this.getStoredSession();
    const tokenToRevoke = session?.refresh_token || session?.access_token;
    if (tokenToRevoke) {
      await this.fetchImpl(
        `${GOOGLE_OAUTH_REVOKE_ENDPOINT}?token=${encodeURIComponent(tokenToRevoke)}`,
        { method: 'POST' },
      ).catch(() => undefined);
    }
    this.cachedSession = null;
    await this.sessionStore.clear();
  }
}
