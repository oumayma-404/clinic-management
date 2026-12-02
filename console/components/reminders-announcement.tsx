"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import type { PlatformRemindersAnnouncement } from "@/lib/api/platform";
import { formatCount, formatDateTime } from "@/lib/format";

/**
 * « Les rappels SMS sont activés » — whether this cabinet was told its reminders are on (owner, 2026-12-02). Switching
 * on announces it by itself; the button is for a cabinet switched on before the announcement existed.
 */
export function RemindersAnnouncement({
  clinicId,
  clinicName,
  announcement,
}: {
  clinicId: string;
  clinicName: string;
  announcement: PlatformRemindersAnnouncement | null;
}) {
  const router = useRouter();
  const [requestId] = useState(() => crypto.randomUUID());
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function send() {
    setSubmitting(true);
    setError(null);

    try {
      const response = await fetch("/bff/rappels/annonce", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ clinicId, requestId }),
      });

      if (!response.ok) {
        const raw = await response.text();
        let body: { error?: string } = {};
        try {
          body = raw.length > 0 ? (JSON.parse(raw) as typeof body) : {};
        } catch {
          body = {};
        }
        setError(body.error ?? `Le serveur a refusé l'envoi (${response.status}).`);
        return;
      }

      router.refresh();
    } catch {
      setError("Impossible de joindre le serveur. Vérifiez que le tunnel est ouvert, puis réessayez.");
    } finally {
      setSubmitting(false);
    }
  }

  if (announcement) {
    return (
      <p className="text-sm text-muted-foreground">
        <span className="font-medium text-foreground">Annonce :</span> {describe(announcement)}
        {announcement.failed > 0 ? (
          <span className="text-destructive"> · {formatCount(announcement.failed)} échec{announcement.failed > 1 ? "s" : ""}</span>
        ) : null}
      </p>
    );
  }

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm">
          <span className="font-medium">Annonce :</span> <span className="text-muted-foreground">non envoyée</span>
        </p>
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={submitting}
          onClick={() => void send()}
          aria-label={`Envoyer l'annonce des rappels à ${clinicName}`}
        >
          {submitting ? "Envoi…" : "Envoyer l'annonce"}
        </Button>
      </div>
      {error ? (
        <p className="text-sm text-destructive" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}

function describe(announcement: PlatformRemindersAnnouncement): string {
  const when = formatDateTime(announcement.sentAt);

  if (announcement.recipients === 0) {
    return `publiée dans l'app le ${when} · aucune adresse e-mail`;
  }

  const addresses = `${formatCount(announcement.sent)}/${formatCount(announcement.recipients)} adresse${announcement.recipients > 1 ? "s" : ""}`;
  return announcement.inProgress
    ? `envoyée le ${when} · envoi en cours (${addresses})`
    : `envoyée le ${when} · ${addresses}`;
}
