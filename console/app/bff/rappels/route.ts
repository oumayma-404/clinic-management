import { NextResponse } from "next/server";
import { ConsoleApiError } from "@/lib/api/client";
import { setRemindersIncluded } from "@/lib/api/platform";
import { readSessionToken } from "@/lib/session";

/**
 * « Rappels inclus » (owner, 2026-11-30): the vendor switches a cabinet's reminders option on or off. On also records
 * its monthly forfait; off stops sending at once and keeps what the cabinet had banked.
 */
export async function POST(request: Request) {
  const token = await readSessionToken();

  if (!token) {
    return NextResponse.json({ error: "Session de console requise." }, { status: 401 });
  }

  let body: { clinicId?: string; included?: unknown };

  try {
    body = (await request.json()) as typeof body;
  } catch {
    return NextResponse.json({ error: "Requête illisible." }, { status: 400 });
  }

  if (!body.clinicId) {
    return NextResponse.json({ error: "Cabinet non précisé." }, { status: 400 });
  }

  // Never defaulted: a missing state is neither « on » nor « off ».
  if (typeof body.included !== "boolean") {
    return NextResponse.json({ error: "État non précisé." }, { status: 400 });
  }

  try {
    const switched = await setRemindersIncluded(token, body.clinicId, body.included);
    return NextResponse.json(switched);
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
