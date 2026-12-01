import { NextRequest, NextResponse } from 'next/server';
import { deviceFields, forwardToSessionDoor } from '@/lib/auth/session-response';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/**
 * The sign-up e-mail's link: the cabinet is created and the session opens in this browser
 * (`sign-in-without-authenticator`). `session: null` from the API means the cabinet exists but no session came
 * back — the page then says « Votre cabinet est prêt » and offers « Se connecter ».
 */
export async function POST(request: NextRequest) {
  let body: { token?: unknown; trustDevice?: unknown; deviceLabel?: unknown; clientSurface?: unknown };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Requête invalide.' }, { status: 400 });
  }

  return forwardToSessionDoor(
    request,
    '/auth/signup/verify',
    { token: typeof body.token === 'string' ? body.token : '', ...deviceFields(body) },
    (data) => ({
      session: data.session,
      extra: {
        clinicName: typeof data.clinicName === 'string' ? data.clinicName : '',
        message: typeof data.message === 'string' ? data.message : '',
      },
    }),
  );
}
