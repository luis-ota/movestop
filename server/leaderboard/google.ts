import { createHash, randomBytes } from 'node:crypto';
import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from 'jose';
import { LEADERBOARD_API } from '../../src/shared/leaderboard';
import type { GoogleIdentity, LoginAttempt } from './store';

export const GOOGLE_ISSUER = 'https://accounts.google.com';
export const GOOGLE_CALLBACK = `${LEADERBOARD_API}/auth/google/callback`;
const GOOGLE_AUTHORIZE = `${GOOGLE_ISSUER}/o/oauth2/v2/auth`;
const GOOGLE_TOKEN = 'https://oauth2.googleapis.com/token';
const GOOGLE_KEYS = 'https://www.googleapis.com/oauth2/v3/certs';

export const newToken = () => randomBytes(32).toString('base64url');
export const digest = (value: string) => createHash('sha256').update(value).digest('base64url');
export const isToken = (value: string | null): value is string => value !== null && /^[\w-]{43}$/.test(value);

export interface GoogleOIDC {
  authorize(state: string, attempt: LoginAttempt): string;
  identity(code: string, attempt: LoginAttempt): Promise<GoogleIdentity>;
}

export async function verifyGoogleIdentity(
  token: string, clientId: string, nonce: string, key: JWTVerifyGetKey,
): Promise<GoogleIdentity> {
  const { payload } = await jwtVerify(token, key, {
    issuer: [GOOGLE_ISSUER, 'accounts.google.com'],
    audience: clientId,
    algorithms: ['RS256'],
    maxTokenAge: '10 minutes',
    requiredClaims: ['sub', 'exp', 'nonce'],
  });
  const audience = Array.isArray(payload.aud) ? payload.aud : [payload.aud];
  if (audience.length !== 1 || audience[0] !== clientId ||
      (payload.azp !== undefined && payload.azp !== clientId) || payload.nonce !== nonce ||
      typeof payload.sub !== 'string' || !/^[!-~]{1,255}$/.test(payload.sub)) {
    throw new Error('Invalid Google ID token claims');
  }
  // Google documents these two issuer spellings; they represent one provider.
  return { issuer: GOOGLE_ISSUER, subject: payload.sub };
}

export function googleOIDC(config: { origin: string; clientId: string; clientSecret: string }): GoogleOIDC {
  const redirectUri = `${config.origin}${GOOGLE_CALLBACK}`;
  const key = createRemoteJWKSet(new URL(GOOGLE_KEYS), { timeoutDuration: 3_000 });
  return {
    authorize(state, attempt) {
      const url = new URL(GOOGLE_AUTHORIZE);
      url.search = new URLSearchParams({
        client_id: config.clientId, redirect_uri: redirectUri, response_type: 'code',
        scope: 'openid', state, nonce: attempt.nonce, code_challenge_method: 'S256',
        code_challenge: digest(attempt.verifier),
      }).toString();
      return url.href;
    },
    async identity(code, attempt) {
      const response = await fetch(GOOGLE_TOKEN, {
        method: 'POST', redirect: 'error', signal: AbortSignal.timeout(5_000),
        body: new URLSearchParams({
          grant_type: 'authorization_code', client_id: config.clientId, client_secret: config.clientSecret,
          redirect_uri: redirectUri, code, code_verifier: attempt.verifier,
        }),
      });
      if (!response.ok) throw new Error('Google code exchange failed');
      const { id_token: token } = await response.json();
      if (typeof token !== 'string' || token.length > 16_384) throw new Error('Missing Google ID token');
      return verifyGoogleIdentity(token, config.clientId, attempt.nonce, key);
    },
  };
}
