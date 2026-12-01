import { NextRequest, NextResponse } from 'next/server';
import { deviceFields, forwardToSessionDoor } from '@/lib/auth/session-response';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/**
 * « Mot de passe oublié » → the e-mailed link → a new password, and the person lands signed in
 * (`sign-in-without-authenticator`). `session: null` for an account holding a second factor — the page then sends
 * the person to `/login`, where the code is asked. A spent or expired link comes back as 410, relayed with its `code`.
 */
export async function POST(request: NextRequest) {
  let body: { token?: unknown; newPassword?: unknown; trustDevice?: unknown; deviceLabel?: unknown; clientSurface?: unknown };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Requête invalide.' }, { status: 400 });
  }

  return forwardToSessionDoor(
    request,
    '/auth/password-reset/complete',
    {
      token: typeof body.token === 'string' ? body.token : '',
      newPassword: typeof body.newPassword === 'string' ? body.newPassword : '',
      ...deviceFields(body),
    },
    (data) => ({ session: data.session }),
  );
}
