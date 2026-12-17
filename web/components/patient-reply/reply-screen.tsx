"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import { CalendarClock, Loader2, Phone } from "lucide-react"

import { Button } from "@/components/ui/button"
import { CancelReasons } from "@/components/patient-reply/cancel-reasons"
import { LatePicker } from "@/components/patient-reply/late-picker"
import { PRODUCT_NAME } from "@/lib/brand"
import { quoteFr } from "@/lib/format"
import {
  answerPatientReply,
  lookupPatientReply,
  type PatientReplyBody,
  type PatientReplyPage,
} from "@/lib/public/patient-reply"
import { cn } from "@/lib/utils"

type Phase =
  | { kind: "loading" }
  | { kind: "ready"; page: PatientReplyPage }
  | { kind: "unknown"; message: string }
  | { kind: "offline"; message: string }

type Panel = "late" | "cancel" | null

/** What the patient already answered, as the page states it. Null when there is nothing to say. */
function answerStatus(page: PatientReplyPage): { tone: "ok" | "late" | "cancel"; title: string; detail?: string } | null {
  const current = page.current
  if (!current) return null

  if (page.state === "cancelRequested" && current.kind === "CancelRequested") {
    const note = current.cancelNote ? ` · ${quoteFr(current.cancelNote)}` : ""
    return {
      tone: "cancel",
      title: "Votre demande d'annulation est envoyée au cabinet.",
      detail: current.cancelReasonLabel
        ? `Raison : ${current.cancelReasonLabel}${note}. Le cabinet vous rappellera si besoin.`
        : "Le cabinet vous rappellera si besoin.",
    }
  }
  if (page.state !== "open") return null

  switch (current.kind) {
    case "Confirmed":
      return { tone: "ok", title: "Merci ! Votre présence est confirmée." }
    case "Late":
      return {
        tone: "late",
        title: `Le cabinet est prévenu : vous arriverez avec ${current.lateMinutes ?? 0} min de retard.`,
      }
    case "CancelRequested":
      // A request the desk answered with « Garder » — the visit stands.
      return { tone: "ok", title: "Le cabinet a gardé votre rendez-vous." }
  }
}

/** The page's whole sentence when nothing can be answered here. */
function closedSentence(page: PatientReplyPage): string | null {
  switch (page.state) {
    case "cancelledByCabinet":
      return "Ce rendez-vous a été annulé par le cabinet."
    case "over":
      return "Ce rendez-vous est passé : ce lien n'est plus valable."
    case "off":
      return "Pour répondre, appelez le cabinet."
    default:
      return null
  }
}

function telHref(phone: string): string {
  return `tel:${phone.replace(/[^\d+]/g, "")}`
}

const BIG_BUTTON = "h-auto min-h-12 w-full whitespace-normal py-3 text-base"

/**
 * `/r/{code}`: the reminder's visit and the three answers a patient may give — « Je confirme », « Je serai en
 * retard », « J'annule » with a reason. Phone first: one column, large targets, the call button always within reach.
 *
 * <p>Everything a patient may do is the server's answer (`canConfirm` · `canBeLate` · `canCancel`); this screen
 * never decides it. A refused answer re-reads the page, so the buttons follow what the cabinet did meanwhile.</p>
 */
export function ReplyScreen({ code }: { code: string }) {
  const [phase, setPhase] = useState<Phase>({ kind: "loading" })
  const [panel, setPanel] = useState<Panel>(null)
  const [lateMinutes, setLateMinutes] = useState<number | null>(null)
  const [cancelReason, setCancelReason] = useState<string | null>(null)
  const [cancelNote, setCancelNote] = useState("")
  const [sending, setSending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const statusRef = useRef<HTMLDivElement>(null)
  const focusStatusAfterRender = useRef(false)

  const load = useCallback(async () => {
    setPhase({ kind: "loading" })
    const outcome = await lookupPatientReply(code)
    if (outcome.ok) {
      setPhase({ kind: "ready", page: outcome.page })
    } else if (outcome.reason === "unknown") {
      setPhase({ kind: "unknown", message: outcome.message })
    } else {
      setPhase({ kind: "offline", message: outcome.message })
    }
  }, [code])

  useEffect(() => {
    void load()
  }, [load])

  useEffect(() => {
    if (focusStatusAfterRender.current && statusRef.current) {
      focusStatusAfterRender.current = false
      statusRef.current.focus()
    }
  })

  const send = async (answer: PatientReplyBody) => {
    if (sending) return
    setSending(true)
    setError(null)
    const outcome = await answerPatientReply(code, answer)
    setSending(false)

    if (outcome.ok) {
      setPhase({ kind: "ready", page: outcome.page })
      setPanel(null)
      setLateMinutes(null)
      setCancelReason(null)
      setCancelNote("")
      focusStatusAfterRender.current = true
      return
    }
    if (outcome.reason === "unknown") {
      setPhase({ kind: "unknown", message: outcome.message })
      return
    }
    setError(outcome.message)
    if (outcome.reason === "refused") {
      // The cabinet may have moved or cancelled the visit meanwhile: show what stands now, keep the sentence.
      const fresh = await lookupPatientReply(code)
      if (fresh.ok) {
        setPhase({ kind: "ready", page: fresh.page })
        setPanel(null)
      }
    }
  }

  if (phase.kind === "loading") {
    return (
      <Shell>
        <div role="status" className="flex items-center justify-center gap-2 py-16 text-muted-foreground">
          <Loader2 className="size-5 animate-spin" aria-hidden />
          Chargement…
        </div>
      </Shell>
    )
  }

  if (phase.kind === "unknown") {
    return (
      <Shell>
        <p role="alert" className="rounded-lg border bg-card p-5 text-base">
          {phase.message}
        </p>
      </Shell>
    )
  }

  if (phase.kind === "offline") {
    return (
      <Shell>
        <div role="alert" className="flex flex-col gap-4 rounded-lg border bg-card p-5">
          <p className="text-base">{phase.message}</p>
          <Button className={BIG_BUTTON} onClick={() => void load()}>
            Réessayer
          </Button>
        </div>
      </Shell>
    )
  }

  const page = phase.page
  const status = answerStatus(page)
  const closed = closedSentence(page)
  const current = page.current
  const canAnswer = page.state === "open" && (page.canConfirm || page.canBeLate || page.canCancel)
  const selectedReason = page.cancelReasons.find((r) => r.key === cancelReason)

  return (
    <Shell clinicName={page.clinicName}>
      <h1 className="text-2xl font-semibold">Bonjour {page.firstName},</h1>

      <section aria-labelledby="visit-heading" className="rounded-lg border bg-card p-5 shadow-xs">
        <h2 id="visit-heading" className="flex items-center gap-2 text-sm font-medium text-muted-foreground">
          <CalendarClock className="size-4" aria-hidden />
          Votre rendez-vous
        </h2>
        <p className="mt-3 text-base first-letter:uppercase">{page.dayLabel}</p>
        <p className="text-3xl font-semibold tabular-nums">{page.timeLabel}</p>
        {page.dentistName && <p className="mt-1 text-base text-muted-foreground">{page.dentistName}</p>}
      </section>

      <div
        ref={statusRef}
        tabIndex={-1}
        role="status"
        className={cn(
          "rounded-lg p-4 text-base outline-none empty:hidden",
          status?.tone === "ok" && "bg-success-wash text-success",
          status?.tone === "late" && "bg-warning-wash text-warning-ink",
          status?.tone === "cancel" && "bg-destructive-wash text-destructive",
        )}
      >
        {status && (
          <>
            <p className="font-medium">{status.title}</p>
            {status.detail && <p className="mt-1">{status.detail}</p>}
          </>
        )}
      </div>

      {closed && <p className="rounded-lg bg-muted p-4 text-base text-muted-foreground">{closed}</p>}

      {error && (
        <p role="alert" className="rounded-lg bg-destructive-wash p-4 text-base text-destructive">
          {error}
        </p>
      )}

      {canAnswer && (
        <div className="flex flex-col gap-3">
          {page.canConfirm && current?.kind !== "Confirmed" && (
            <Button
              className={BIG_BUTTON}
              disabled={sending}
              onClick={() => void send({ kind: "Confirmed" })}
            >
              {current?.kind === "Late" ? "Je serai à l'heure" : "Je confirme ma présence"}
            </Button>
          )}

          {page.canBeLate && (
            <div className="flex flex-col gap-3">
              <Button
                variant="outline"
                className={BIG_BUTTON}
                aria-expanded={panel === "late"}
                aria-controls="late-panel"
                disabled={sending}
                onClick={() => setPanel(panel === "late" ? null : "late")}
              >
                {current?.kind === "Late" ? "Changer le retard annoncé" : "Je serai en retard"}
              </Button>
              {panel === "late" && (
                <div id="late-panel" className="flex flex-col gap-3 rounded-lg border bg-card p-4">
                  <p className="text-base font-medium">De combien de minutes ?</p>
                  <LatePicker
                    choices={page.lateChoices}
                    value={lateMinutes}
                    onChange={setLateMinutes}
                    disabled={sending}
                  />
                  <Button
                    className={BIG_BUTTON}
                    disabled={sending || lateMinutes === null}
                    onClick={() => lateMinutes !== null && void send({ kind: "Late", lateMinutes })}
                  >
                    Prévenir le cabinet
                  </Button>
                  {page.clinicPhone && (
                    <p className="text-sm text-muted-foreground">
                      Plus de 30 minutes ?{" "}
                      <a
                        href={telHref(page.clinicPhone)}
                        className="inline-flex min-h-11 items-center font-medium text-primary underline"
                      >
                        Appelez le cabinet
                      </a>
                      .
                    </p>
                  )}
                </div>
              )}
            </div>
          )}

          {page.canCancel && (
            <div className="flex flex-col gap-3">
              <Button
                variant="outline"
                className={cn(BIG_BUTTON, "text-destructive hover:text-destructive")}
                aria-expanded={panel === "cancel"}
                aria-controls="cancel-panel"
                disabled={sending}
                onClick={() => setPanel(panel === "cancel" ? null : "cancel")}
              >
                J&apos;annule
              </Button>
              {panel === "cancel" && (
                <div id="cancel-panel" className="flex flex-col gap-3 rounded-lg border bg-card p-4">
                  <p className="text-base font-medium">Pourquoi annulez-vous ?</p>
                  <CancelReasons
                    reasons={page.cancelReasons}
                    value={cancelReason}
                    onChange={setCancelReason}
                    note={cancelNote}
                    onNoteChange={setCancelNote}
                    noteMaxLength={page.cancelNoteMaxLength}
                    disabled={sending}
                  />
                  <Button
                    variant="destructive"
                    className={BIG_BUTTON}
                    disabled={sending || cancelReason === null}
                    onClick={() =>
                      cancelReason !== null &&
                      void send({
                        kind: "CancelRequested",
                        cancelReason,
                        cancelNote: selectedReason?.takesNote && cancelNote.trim() ? cancelNote.trim() : undefined,
                      })
                    }
                  >
                    Envoyer la demande d&apos;annulation
                  </Button>
                </div>
              )}
            </div>
          )}

          {sending && (
            <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
              <Loader2 className="size-4 animate-spin" aria-hidden />
              Envoi…
            </p>
          )}
        </div>
      )}

      {page.clinicPhone && (
        <Button asChild variant="outline" className={BIG_BUTTON}>
          <a href={telHref(page.clinicPhone)}>
            <Phone aria-hidden />
            Appeler le cabinet · <span className="tabular-nums">{page.clinicPhone}</span>
          </a>
        </Button>
      )}
    </Shell>
  )
}

function Shell({ clinicName, children }: { clinicName?: string; children: React.ReactNode }) {
  return (
    <main className="min-h-dvh bg-muted/30">
      <div className="mx-auto flex w-full max-w-md flex-col gap-4 px-4 py-6 sm:py-10">
        {clinicName && <p className="text-sm font-medium text-muted-foreground">{clinicName}</p>}
        {children}
        <p className="pt-4 text-center text-xs text-muted-foreground">{PRODUCT_NAME}</p>
      </div>
    </main>
  )
}
