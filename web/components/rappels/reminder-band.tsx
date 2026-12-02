"use client"

import Link from "next/link"
import { MessageCircle } from "lucide-react"

import { Button } from "@/components/ui/button"
import { useHelpContact } from "@/components/help-menu"
import { EXTERNAL_LINK_REL } from "@/lib/whatsapp"
import { STATUS_TONE_INK, STATUS_TONE_RAIL, type StatusTone } from "@/components/ui/status-tone"
import type { ReminderAllowanceDto } from "@/lib/api/reminder-allowance"
import { formatCalendarDay } from "@/lib/format"
import { cn } from "@/lib/utils"
import { ForfaitContact } from "./forfait-contact"
import {
  LEAD_TIME_LABELS,
  leadTimesPhrase,
  savedLeadTimes,
  savedSmsEnabled,
  smsPerVisit,
} from "./reminder-message"
import type { ReminderMessageState } from "./use-reminder-message"

export interface ForfaitReadState {
  /** `null` = not asked yet · `false` = this deployment sells no messaging (404) — the cell is absent. */
  available: boolean | null
  data: ReminderAllowanceDto | null
  loading: boolean
  /** A failed read — a retry, never a zeroed meter. */
  error: string | null
  onRetry: () => void
}

interface ReminderBandProps {
  isAdmin: boolean
  /** The saved settings — read for an admin only (the endpoint is admin only). */
  message: ReminderMessageState
  /** Whether SMS can send right now, from the log read every role may make; `null` until it answers. */
  smsSending: boolean | null
  forfait: ForfaitReadState
  /** Opens the message sheet. Absent where there is nothing to edit (not an admin, not included). */
  onEdit?: () => void
  onOpenHistory: () => void
}

/**
 * The band at the top of « Rappels » — what is sent, when, and how much is left, in one strip of equal cells
 * (owner, 2026-12-01: option A of the redesign).
 *
 * <p>It replaced a 22 rem right-hand column holding the message editor, the forfait card and its history, which
 * left the log — the thing the page is opened for — squeezed into three columns beside a form edited once a month.
 * The band STATES the message; « Modifier le message » opens it in a sheet.</p>
 *
 * <p>⚠️ <b>The cells hinge on the band's own width</b> (`@container`, § 10.2): three side by side from a 672 px box,
 * stacked below — where the status row carries its own « Modifier » on a phone, since the header's button is
 * withheld there.</p>
 *
 * <p>⚠️ <b>Three states of the forfait stay apart</b>, as they did on the card this replaced: measured figures (a
 * real 0 included), « pas encore mesuré » (a statement about US, `status`, no meter — an empty bar is a measured
 * zero drawn as a picture), and a failed read (`alert`, a retry, no figure).</p>
 */
export function ReminderBand({ isAdmin, message, smsSending, forfait, onEdit, onOpenHistory }: ReminderBandProps) {
  const { settings } = message
  const notIncluded = forfait.data?.remindersIncluded === false || settings?.remindersIncluded === false

  if (notIncluded) return <NotIncludedBand isAdmin={isAdmin} forfait={forfait.data} />

  const showMessage = isAdmin && !message.loadFailed && (settings !== null || message.loading)
  const showForfait = forfait.available !== false
  const cells = 1 + (showMessage ? 1 : 0) + (showForfait ? 1 : 0)

  return (
    <section aria-label="Votre rappel" className="@container overflow-hidden rounded-xl border bg-card">
      <div className={cn("grid grid-cols-1", cells === 3 && "@2xl:grid-cols-3", cells === 2 && "@2xl:grid-cols-2")}>
        <StatusCell isAdmin={isAdmin} message={message} smsSending={smsSending} onEdit={onEdit} />
        {showMessage && <MessageCell message={message} />}
        {showForfait && <ForfaitCell forfait={forfait} onOpenHistory={onOpenHistory} />}
      </div>
    </section>
  )
}

/** A cell's small label — withheld on a stacked band, where the status row and the bubble speak for themselves. */
function CellLabel({ children, always = false }: { children: React.ReactNode; always?: boolean }) {
  return <p className={cn("text-xs text-muted-foreground", !always && "hidden @2xl:block")}>{children}</p>
}

function StatusDot({ on }: { on: boolean }) {
  return (
    <span
      aria-hidden="true"
      className="size-2 shrink-0 rounded-full"
      style={{ backgroundColor: on ? "var(--success)" : "var(--muted-foreground)" }}
    />
  )
}

function StatusCell({
  isAdmin,
  message,
  smsSending,
  onEdit,
}: {
  isAdmin: boolean
  message: ReminderMessageState
  smsSending: boolean | null
  onEdit?: () => void
}) {
  const { settings } = message
  // An admin reads the switch itself; everyone else reads whether SMS can send, off the log.
  const on = isAdmin ? (settings ? savedSmsEnabled(settings) : null) : smsSending
  const leads = settings ? savedLeadTimes(settings) : null
  const shortLead = leads?.map((h) => (LEAD_TIME_LABELS[h] ?? `${h} h avant`).toLowerCase()).join(" et ")

  return (
    <div className="flex min-w-0 flex-col gap-1.5 p-4 @2xl:px-5">
      <CellLabel>Rappels SMS</CellLabel>

      {isAdmin && message.loadFailed ? (
        <div role="alert" className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
          <span>Les réglages des rappels n&apos;ont pas pu être lus.</span>
          <Button variant="outline" size="sm" onClick={() => void message.reload()} className="coarse:min-h-11">
            Réessayer
          </Button>
        </div>
      ) : on === null ? (
        <span aria-hidden="true" className="block h-5 w-28 animate-pulse rounded bg-muted" />
      ) : (
        <>
          <div className="flex min-w-0 items-center gap-2">
            <StatusDot on={on} />
            <span className="text-base font-semibold">{on ? "Activés" : "Désactivés"}</span>
            {/* The send time in two words on a stacked band; the full sentence below takes over from 672 px. */}
            {on && shortLead && (
              <span className="min-w-0 truncate text-sm text-muted-foreground @2xl:hidden">· {shortLead}</span>
            )}
            {onEdit && (
              <button
                type="button"
                onClick={onEdit}
                className="ms-auto shrink-0 text-sm font-medium text-primary underline-offset-4 hover:underline coarse:min-h-11 sm:hidden"
              >
                Modifier
              </button>
            )}
          </div>
          {/* Everyone but an admin reads only whether SMS go out — the send time lives in settings they cannot read. */}
          <p className="hidden text-sm text-foreground/80 @2xl:block">
            {!on ? (
              "Aucun SMS n'est envoyé aux patients."
            ) : leads ? (
              <>
                Envoyés <strong className="font-semibold">{leadTimesPhrase(leads)}</strong> · {smsPerVisit(leads)}
              </>
            ) : (
              "Un SMS part avant chaque rendez-vous."
            )}
          </p>
        </>
      )}
    </div>
  )
}

function MessageCell({ message }: { message: ReminderMessageState }) {
  const { savedPreview, previewFailed } = message
  return (
    <div className="flex min-w-0 flex-col gap-1.5 px-4 pb-4 @2xl:border-s @2xl:px-5 @2xl:pt-4">
      <CellLabel>Ce que reçoit le patient</CellLabel>
      {savedPreview ? (
        <p className="rounded-2xl rounded-es-sm bg-muted px-3.5 py-2.5 text-sm leading-snug whitespace-pre-line break-words">
          {savedPreview.text}
        </p>
      ) : previewFailed ? (
        <p className="text-sm text-muted-foreground">Aperçu indisponible.</p>
      ) : (
        <span aria-hidden="true" className="block h-14 w-full animate-pulse rounded-2xl bg-muted" />
      )}
    </div>
  )
}

function ForfaitCell({ forfait, onOpenHistory }: { forfait: ForfaitReadState; onOpenHistory: () => void }) {
  const { data, loading, error, onRetry } = forfait

  // `measured` gates every figure: the DTO types them `number | null`, non-null only when measured.
  const measured =
    data !== null && data.measured && data.allowance !== null && data.consumed !== null && data.remaining !== null
  const allowance = data?.allowance ?? 0
  const consumed = data?.consumed ?? 0
  const remaining = data?.remaining ?? 0
  const carriedIn = data?.carriedIn ?? 0
  // The bar fills as the forfait is SPENT, so a nearly full bar reads « il ne reste presque rien » with no legend.
  const spentPct = allowance > 0 ? Math.min(100, Math.round((consumed / allowance) * 100)) : 0
  // 10 % left is what turns « bientôt épuisé » into something a practice can act on while it still can.
  const low = measured && allowance > 0 && remaining / allowance <= 0.1
  const tone: StatusTone = !measured ? "neutral" : data.exhausted ? "negative" : low ? "active" : "positive"

  return (
    <div className="flex min-w-0 flex-col gap-1.5 border-t p-4 @2xl:border-s @2xl:border-t-0 @2xl:px-5">
      <div className="flex items-center justify-between gap-2">
        <CellLabel always>{data ? `Forfait · ${data.monthLabel}` : "Forfait du mois"}</CellLabel>
        {!error && (
          <button
            type="button"
            onClick={onOpenHistory}
            className="shrink-0 text-xs font-medium text-primary underline-offset-4 hover:underline coarse:min-h-11"
          >
            Historique
          </button>
        )}
      </div>

      {error ? (
        <div role="alert" className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
          <span>Le forfait n&apos;a pas pu être lu.</span>
          <Button variant="outline" size="sm" onClick={onRetry} className="coarse:min-h-11">
            Réessayer
          </Button>
        </div>
      ) : loading || !data ? (
        <div aria-hidden="true">
          <span className="block h-6 w-40 animate-pulse rounded bg-muted" />
          <span className="mt-2 block h-1.5 w-full animate-pulse rounded-full bg-muted" />
        </div>
      ) : !measured ? (
        <p role="status" className="text-sm text-muted-foreground">
          Pas encore mesuré ce mois-ci. Vos rappels partent normalement.
        </p>
      ) : (
        <>
          <p className="text-sm text-muted-foreground" aria-live="polite">
            <span className={cn("text-2xl font-semibold tabular-nums tracking-tight", STATUS_TONE_INK[tone])}>
              {remaining.toLocaleString("fr-TN")}
            </span>{" "}
            {/* `<= 1`: in French ZERO takes the singular. */}
            restant{remaining <= 1 ? "" : "s"} sur {allowance.toLocaleString("fr-TN")}
          </p>
          {/* `aria-hidden`: the figures above are the same fact in words. */}
          <div aria-hidden="true" className="h-1.5 overflow-hidden rounded-full bg-muted">
            <span
              className="block h-full rounded-full"
              style={{ width: `${spentPct}%`, backgroundColor: STATUS_TONE_RAIL[tone] }}
            />
          </div>
          <p className="font-mono text-2xs tabular-nums text-muted-foreground">
            {/* Unused messages roll over and never expire: say how much of « sur M » came from last month. */}
            {carriedIn > 0 && `dont ${carriedIn.toLocaleString("fr-TN")} reportés · `}
            nouveau forfait le {formatCalendarDay(data.resetsOn)}
          </p>
          {data.exhausted && (
            <p role="status" className="text-sm text-warning-ink">
              Forfait épuisé : les rappels en attente partiront dès que nous l&apos;augmentons.
            </p>
          )}
          {(data.exhausted || low) && <ForfaitContact data={data} lead="Besoin de plus de rappels ?" />}
        </>
      )}
    </div>
  )
}

/**
 * Reminders are an option the vendor switches on per cabinet: off, there is nothing to state but how to get them —
 * so the way to ask is ON the box (owner, 2026-12-01): « Nous contacter sur WhatsApp », the « Aide » menu's own
 * number, with the request already typed. Where no WhatsApp number is published (a cabinet's own PC), the older
 * route stays: « Abonnement » and the e-mail / telephone line.
 *
 * <p>The button is the admin's: the option is bought, and « Abonnement » is hidden from a secretary too.</p>
 */
function NotIncludedBand({ isAdmin, forfait }: { isAdmin: boolean; forfait: ReminderAllowanceDto | null }) {
  const { whatsapp } = useHelpContact("Je souhaite activer les rappels SMS pour mes patients.")
  const ask = isAdmin && whatsapp

  return (
    <section
      aria-label="Votre rappel"
      className="flex flex-col gap-4 rounded-xl border bg-card p-4 sm:flex-row sm:items-center sm:justify-between"
    >
      <div className="flex min-w-0 flex-col gap-1.5">
        <p className="text-xs text-muted-foreground">Rappels SMS</p>
        <div className="flex items-center gap-2">
          <StatusDot on={false} />
          <span className="text-base font-semibold">Non inclus</span>
        </div>
        <p role="status" className="text-sm text-foreground/80">
          Les rappels SMS ne sont pas inclus dans votre abonnement : aucun SMS n&apos;est envoyé à vos patients.
          {ask ? (
            " Contactez-nous pour les ajouter."
          ) : (
            isAdmin && (
              <>
                {" "}
                Pour les activer, contactez-nous depuis{" "}
                <Link href="/abonnement" className="underline coarse:inline-flex coarse:min-h-11 coarse:items-center">
                  Abonnement
                </Link>
                .
              </>
            )
          )}
        </p>
        {isAdmin && !ask && <ForfaitContact data={forfait} lead="Pour activer les rappels :" />}
      </div>

      {ask && (
        <Button asChild className="w-full shrink-0 gap-2 coarse:min-h-11 sm:w-auto">
          <a href={whatsapp} target="_blank" rel={EXTERNAL_LINK_REL}>
            <MessageCircle aria-hidden="true" className="size-4" />
            Nous contacter sur WhatsApp
          </a>
        </Button>
      )}
    </section>
  )
}
