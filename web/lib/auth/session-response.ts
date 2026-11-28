import { NextRequest, NextResponse } from 'next/server';
import { writeSessionCookies } from '@/lib/auth/session-cookie';
import { forwardedForHeader } from '@/lib/auth/forwarded-for';

/**
 * What the API hands back when it opens a session (`LoginResultDto`). Only the fields a BFF route needs.
 */
export interface ApiSessionResult {
  accessToken?: string;
  refreshToken?: string;
  expiresAt?: string;
  refreshExpiresAt?: string;
  mustChangePassword?: boolean;
}

/** True when the API's answer carries a usable session. */
export function hasSession(value: unknown): value is ApiSessionResult {
  return typeof value === 'object' && value !== null && typeof (value as ApiSessionResult).accessToken === 'string'
    && (value as ApiSessionResult).accessToken !== '';
}

/**
 * The ONE place a BFF route turns an opened session into cookies (`sign-in-without-authenticator`).
 *
 * Sign-in, the sign-up link, an accepted invitation and a completed reset all open a session now, and four routes
 * each writing the cookies their own way is how one of them would drop the `Secure` rule or the forced-change flag.
 * Stores the REFRESH token, never the access token (AC-5.5): the API rejects the refresh audience as a bearer, so
 * the cookie carries nothing that can call the API — it can only be exchanged.
 */
export function respondWithSession(
  result: ApiSessionResult,
  request: NextRequest,
  extra: Record<string, unknown> = {},
): NextResponse {
  const mustChange = Boolean(result.mustChangePassword);
  const response = NextResponse.json({ ...extra, mustChangePassword: mustChange });
  // The cookie's lifetime tracks the credential it holds, so only the access-token fallback uses `expiresAt`:
  // keying the 12 h session off the 30-minute one made the browser discard it after half an hour.
  writeSessionCookies(response, request, {
    credential: (result.refreshToken || result.accessToken)!,
    expiresAt: result.refreshToken ? result.refreshExpiresAt : result.expiresAt,
    mustChangePassword: mustChange,
  });
  return response;
}

const API_INTERNAL_URL = process.env.API_INTERNAL_URL || 'http://localhost:5000/api';

/**
 * The device fields every session-opening door forwards, coerced rather than trusted: this route's body is whatever
 * the browser sent and the server fields are typed. `trustDevice` defaults to true — the owner's default.
 */
export function deviceFields(body: { trustDevice?: unknown; deviceLabel?: unknown; clientSurface?: unknown }) {
  return {
    trustDevice: body.trustDevice !== false,
    ...(typeof body.deviceLabel === 'string' && body.deviceLabel ? { deviceLabel: body.deviceLabel.slice(0, 80) } : {}),
    ...(typeof body.clientSurface === 'string' ? { clientSurface: body.clientSurface.slice(0, 32) } : {}),
  };
}

/**
 * Posts to an anonymous API door that answers with a session, and relays a refusal with its own status, sentence
 * and `code` (the pages branch on the code — `invitation_invalid` is 410 and means « lien expiré »).
 *
 * `pick` extracts the session from the API's body (the sign-up verify wraps it in `session`, which may be null).
 */
export async function forwardToSessionDoor(
  request: NextRequest,
  path: string,
  payload: Record<string, unknown>,
  pick: (data: Record<string, unknown>) => { session: unknown; extra?: Record<string, unknown> },
): Promise<NextResponse> {
  try {
    const res = await fetch(`${API_INTERNAL_URL}${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...forwardedForHeader(request) },
      body: JSON.stringify(payload),
    });
    const data = (await res.json().catch(() => null)) as Record<string, unknown> | null;

    if (!res.ok || !data) {
      const retryAfter = res.headers.get('retry-after');
      return NextResponse.json(
        {
          error: (typeof data?.error === 'string' && data.error) || 'La demande n’a pas abouti. Veuillez réessayer.',
          ...(typeof data?.code === 'string' ? { code: data.code } : {}),
        },
        {
          status: res.ok ? 502 : res.status,
          ...(res.status === 429 && retryAfter ? { headers: { 'Retry-After': retryAfter } } : {}),
        },
      );
    }

    const { session, extra = {} } = pick(data);
    if (!hasSession(session)) {
      // The work was done (a cabinet created, a password set) but no session came back: say so, never pretend.
      return NextResponse.json({ ...extra, signedIn: false });
    }
    return respondWithSession(session, request, { ...extra, signedIn: true });
  } catch {
    return NextResponse.json(
      { error: 'Impossible de joindre le serveur du cabinet. Veuillez réessayer.' },
      { status: 502 },
    );
  }
}
