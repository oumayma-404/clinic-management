"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

import { RemindersAnnouncement } from "@/components/reminders-announcement";
import { Button } from "@/components/ui/button";
import type { PlatformRemindersAnnouncement, PlatformRemindersSwitched } from "@/lib/api/platform";
import { formatDate } from "@/lib/format";

/**
 * « Rappels inclus » — the vendor's switch for a cabinet's reminders option (owner, 2026-11-30). On: SMS reminders go
 * out from now and the cabinet gets its monthly forfait. Off: sending stops at once and nothing more accrues; what the
 * cabinet had banked is kept and comes back if it is switched on again.
 *
 * One button naming the action, not a bare toggle: turning a practice's reminders off is consequential enough to say
 * in words, and it asks first. While on, the cabinet's « rappels activés » announcement is stated under it.
 */
export function RemindersSwitch({
  clinicId,
  clinicName,
  included,
  startsOn,
  announcement,
}: {
  clinicId: string;
  clinicName: string;
  included: boolean;
  /** While off: the day a paid period sold « avec rappels SMS » switches them on. */
  startsOn: string | null;
  announcement: PlatformRemindersAnnouncement | null;
}) {
  const router = useRouter();
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function switchTo(next: boolean) {
    if (!next
      && !window.confirm(`Couper les rappels de ${clinicName} ? Plus aucun SMS ne part, à partir de maintenant.`)) {
      return;
    }

    setSubmitting(true);
    setError(null);

    try {
      const response = await fetch("/bff/rappels", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ clinicId, included: next }),
      });

      const raw = await response.text();
      let body: { error?: string } & Partial<PlatformRemindersSwitched> = {};
      if (raw.length > 0) {
        try {
          body = JSON.parse(raw) as typeof body;
        } catch {
          body = {};
        }
      }

      if (!response.ok) {
        setError(body.error ?? `Le serveur a refusé le changement (${response.status}).`);
        return;
      }

      router.refresh();
    } catch {
      setError("Impossible de joindre le serveur. Vérifiez que le tunnel est ouvert, puis réessayez.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="mt-4 flex flex-col gap-2 rounded-md border border-border p-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm">
          <span className="font-medium">Rappels inclus :</span>{" "}
          <span className={included ? "text-foreground" : "text-muted-foreground"}>{included ? "oui" : "non"}</span>
          {!included && startsOn ? (
            <span className="text-muted-foreground"> · activés automatiquement le {formatDate(startsOn)}</span>
          ) : null}
        </p>
        <Button
          type="button"
          size="sm"
          variant={included ? "outline" : "default"}
          disabled={submitting}
          onClick={() => void switchTo(!included)}
          aria-label={included ? `Couper les rappels de ${clinicName}` : `Activer les rappels de ${clinicName}`}
        >
          {submitting ? "Enregistrement…" : included ? "Couper les rappels" : "Activer les rappels"}
        </Button>
      </div>
      {error ? (
        <p className="text-sm text-destructive" role="alert">
          {error}
        </p>
      ) : null}
      {included ? (
        <RemindersAnnouncement clinicId={clinicId} clinicName={clinicName} announcement={announcement} />
      ) : null}
    </div>
  );
}
