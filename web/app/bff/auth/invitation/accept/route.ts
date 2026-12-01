import { NextRequest, NextResponse } from 'next/server';
import { deviceFields, forwardToSessionDoor } from '@/lib/auth/session-response';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/**
 * A colleague chooses her first password from the invitation link, and lands signed in
 * (`sign-in-without-authenticator`). A spent or expired link comes back as 410 `invitation_invalid`, relayed as is.
 */
export async function POST(request: NextRequest) {
  let body: { token?: unknown; password?: unknown; trustDevice?: unknown; deviceLabel?: unknown; clientSurface?: unknown };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Requête invalide.' }, { status: 400 });
  }

  return forwardToSessionDoor(
    request,
    '/auth/invitation/accept',
    {
      token: typeof body.token === 'string' ? body.token : '',
      password: typeof body.password === 'string' ? body.password : '',
      ...deviceFields(body),
    },
    (data) => ({ session: data.session }),
  );
}
