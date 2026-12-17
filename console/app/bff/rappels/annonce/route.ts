import { NextResponse } from "next/server";
import { ConsoleApiError } from "@/lib/api/client";
import { sendRemindersAnnouncement } from "@/lib/api/platform";
import { readSessionToken } from "@/lib/session";

/** « Envoyer l'annonce » (owner, 2026-12-02): tells a cabinet whose reminders are already on that they are. */
export async function POST(request: Request) {
  const token = await readSessionToken();

  if (!token) {
    return NextResponse.json({ error: "Session de console requise." }, { status: 401 });
  }

  let body: { clinicId?: string; requestId?: string };

  try {
    body = (await request.json()) as typeof body;
  } catch {
    return NextResponse.json({ error: "Requête illisible." }, { status: 400 });
  }

  if (!body.clinicId) {
    return NextResponse.json({ error: "Cabinet non précisé." }, { status: 400 });
  }

  if (!body.requestId) {
    return NextResponse.json({ error: "Envoi non identifié. Rechargez la page." }, { status: 400 });
  }

  try {
    const queued = await sendRemindersAnnouncement(token, body.clinicId, body.requestId);
    return NextResponse.json(queued, { status: 202 });
  } catch (error) {
    if (error instanceof ConsoleApiError) {
      return NextResponse.json(
        { error: error.message, code: error.code },
        { status: error.status === 0 ? 503 : error.status },
      );
    }

    return NextResponse.json({ error: "Une erreur inattendue est survenue." }, { status: 500 });
  }
}
