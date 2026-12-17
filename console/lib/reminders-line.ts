import { formatDate } from "@/lib/format";

/**
 * « Rappels SMS : activés » once they started, else the day they will — the period's first day.
 *
 * ⚠️ Not in `record-payment-sheet.tsx`: that file is `"use client"`, and the cabinet page (a server component)
 * calling a function exported from it crashed the page in production (2026-12-16).
 */
export function remindersLine(entry: {
  remindersStartOn: string | null;
  remindersStartedAt: string | null;
}): string {
  if (entry.remindersStartedAt) {
    return `Rappels SMS : activés le ${formatDate(entry.remindersStartedAt)}`;
  }
  return entry.remindersStartOn
    ? `Rappels SMS : activés automatiquement le ${formatDate(entry.remindersStartOn)}`
    : "Rappels SMS inclus";
}
