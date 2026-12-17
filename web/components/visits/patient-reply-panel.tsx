"use client"

import { useEffect, useMemo, useState } from "react"
import { CalendarCheck, CalendarX, Clock, Loader2, MessageSquareText, Phone } from "lucide-react"
import { toast } from "sonner"

import { Button } from "@/components/ui/button"
import { ApiError } from "@/lib/api/client"
import { patientRepliesApi, PatientReplyCode } from "@/lib/api/patient-replies"
import { patientsApi } from "@/lib/api/patients"
import { showErrorToast } from "@/lib/errors"
import { formatDateTime } from "@/lib/format"
import { usePatientReplies } from "@/lib/hooks/use-patient-replies"
import { releaseReason, REPLY_TONE_CLASS, replyView, type ReplyTone } from "@/lib/patient-replies"
import { cn } from "@/lib/utils"

// ⚠️ Not under `components/patient-reply/`: that folder is the patient's anonymous page, and N62 refuses any path
// from it to the signed-in client this panel needs.
const TONE_ICON: Record<ReplyTone, typeof Clock> = {
  confirmed: CalendarCheck,
  late: Clock,
  cancel: CalendarX,
  kept: MessageSquareText,
}

/**
 * « Réponse du patient » in the RDV window (`patient-replies`): what the patient answered from the reminder's link,
 * and — on a cancel request still waiting — the desk's three answers. « Libérer le créneau » is the dialog's own
 * « Annuler le rendez-vous » with the motif filled in (`onRelease`), so there is one way to cancel a visit.
 */
export function PatientReplyPanel({
  appointmentId,
  appointmentStart,
  appointmentStatus,
  patientId,
  open,
  disabled,
  onRelease,
}: {
  appointmentId: string
  appointmentStart: string
  appointmentStatus: string
  patientId: string
  open: boolean
  disabled?: boolean
  onRelease: (reason: string) => void
}) {
  // The visit's own start, read as a one-minute window: the list reads « visits starting in [from, to) ».
  const span = useMemo(() => {
    const start = new Date(appointmentStart)
    return { from: start, to: new Date(start.getTime() + 60_000) }
  }, [appointmentStart])
  const { replies, failed, reload } = usePatientReplies(span.from, span.to, open)
  const reply = replies?.get(appointmentId) ?? null
  const view = replyView(reply, appointmentStatus)
  const needsCall = view?.tone === "cancel" || view?.tone === "late"

  const [phone, setPhone] = useState<string | null>(null)
  const [keeping, setKeeping] = useState(false)

  useEffect(() => {
    if (!needsCall) return
    let cancelled = false
    patientsApi
      .get(patientId)
      .then((patient) => {
        if (!cancelled) setPhone(patient.phoneE164 ?? patient.phoneNumber ?? null)
      })
      .catch(() => {
        // No number to offer: « Appeler » is simply not drawn.
      })
    return () => {
      cancelled = true
    }
  }, [needsCall, patientId])

  if (failed) {
    return (
      <div role="status" className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
        La réponse du patient au rappel n&apos;a pas pu être lue.
        <Button type="button" variant="link" size="sm" className="h-auto p-0" onClick={() => void reload()}>
          Réessayer
        </Button>
      </div>
    )
  }
  if (!reply || !view) return null

  const Icon = TONE_ICON[view.tone]

  const keep = async () => {
    setKeeping(true)
    try {
      await patientRepliesApi.keep(appointmentId)
      toast.success("Rendez-vous gardé.")
    } catch (err) {
      // « Aucune demande … en attente »: a colleague answered it first; the re-read below shows what stands.
      if (!(err instanceof ApiError && err.code === PatientReplyCode.NothingToKeep)) showErrorToast(err)
    } finally {
      setKeeping(false)
      void reload()
    }
  }

  return (
    <section
      aria-label="Réponse du patient au rappel"
      className={cn("rounded-lg p-3", REPLY_TONE_CLASS[view.tone], view.tone === "cancel" && "ring-1 ring-destructive/40")}
    >
      <div className="flex items-start gap-2">
        <Icon className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
        <div className="min-w-0 flex-1">
          <p className="break-words text-sm font-semibold">{view.sentence}</p>
          <p className="text-xs opacity-80">Réponse au SMS · {formatDateTime(reply.answer.answeredAt)}</p>
        </div>
      </div>

      {needsCall && (
        <div className="mt-3 flex flex-wrap gap-2">
          {view.tone === "cancel" && (
            <>
              <Button
                type="button"
                variant="destructive"
                size="sm"
                className="min-w-0 shrink grow basis-40 whitespace-normal coarse:min-h-11"
                disabled={disabled || keeping}
                onClick={() => onRelease(releaseReason(reply))}
              >
                Libérer le créneau
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="min-w-0 shrink grow basis-40 whitespace-normal bg-card coarse:min-h-11"
                disabled={disabled || keeping}
                onClick={() => void keep()}
              >
                {keeping && <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />}
                Garder le rendez-vous
              </Button>
            </>
          )}
          {phone && (
            <Button
              asChild
              variant="outline"
              size="sm"
              className="min-w-0 shrink grow basis-28 bg-card coarse:min-h-11"
            >
              <a href={`tel:${phone.replace(/[^\d+]/g, "")}`}>
                <Phone aria-hidden="true" />
                Appeler
              </a>
            </Button>
          )}
        </div>
      )}
    </section>
  )
}
