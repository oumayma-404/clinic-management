"use client"

import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { Loader2, Mic, Square, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Textarea } from "@/components/ui/textarea"
import { dictationsApi, type DictationAvailabilityDto, type SeanceDictationDto } from "@/lib/api/dictations"
import { showErrorToast, getErrorMessage } from "@/lib/errors"
import { useDemo } from "@/lib/demo/demo-context"
import { refuseInDemo } from "@/lib/demo/refuse-in-demo"
import {
  RECORDER_ERROR_FR,
  formatElapsed,
  useDictationRecorder,
  type RecordedDictation,
} from "@/lib/hooks/use-dictation-recorder"
import { RealtimeResource } from "@/lib/realtime/clinic-hub"
import { useClinicRealtime } from "@/lib/realtime/use-clinic-realtime"

/**
 * « Dicter » in the fiche de soins (`features/seance-dictation`): record → our own speech worker writes it out → a
 * draft the dentist checks, then « Remplir la fiche » reads it like typed text (`fiche-from-text` Part 3).
 *
 * ⚠️ The draft never reaches the fiche by itself. « Remplir la fiche » hands the text to the box, and the dentist's
 * ordinary save records what it filled; the host then marks the dictation used. Until that save, a closed and
 * reopened fiche offers the draft again — nothing typed or dictated is lost to a stray close.
 *
 * ⚠️ Renders nothing on an installation with no speech worker (`available: false`): absent rather than refusing.
 *
 * ⚠️ A worker that is down must never leave a dictation stuck on the patient: « Dicter » asks first and records
 * nothing, the server refuses an upload it could not write out, and a dictation still waiting can be removed.
 */

/** One availability read per page load — every fiche asks the same install-wide question. */
let availabilityRead: Promise<DictationAvailabilityDto | null> | null = null
function readAvailability(): Promise<DictationAvailabilityDto | null> {
  availabilityRead ??= dictationsApi.availability().catch(() => {
    availabilityRead = null // a failed read is asked again by the next fiche, never cached as « absent »
    return null
  })
  return availabilityRead
}

/** A fresh read, shared with the next fiche: the worker may have gone down since the page loaded. */
async function readAvailabilityNow(): Promise<DictationAvailabilityDto | null> {
  try {
    const value = await dictationsApi.availability()
    availabilityRead = Promise.resolve(value)
    return value
  } catch {
    return null
  }
}

const WORKER_DOWN_FR =
  "Le service de dictée ne répond pas pour le moment. Réessayez dans quelques minutes, ou saisissez la note à la main."

const PENDING_POLL_MS = 10_000

export function SeanceDictation({
  patientId,
  disabled,
  onFill,
}: {
  patientId: string | undefined
  disabled?: boolean
  /** Reads the text into the fiche; true once it is read. A failed read keeps the draft on screen. */
  onFill: (text: string, dictationId: string) => Promise<boolean>
}) {
  const { isDemo } = useDemo()
  const [availability, setAvailability] = useState<DictationAvailabilityDto | null>(null)
  const [dictations, setDictations] = useState<SeanceDictationDto[]>([])
  const [added, setAdded] = useState<ReadonlySet<string>>(() => new Set())
  const [uploading, setUploading] = useState(false)
  const [unsent, setUnsent] = useState<RecordedDictation | null>(null)
  const [uploadError, setUploadError] = useState<string | null>(null)
  const [checking, setChecking] = useState(false)
  const [workerDown, setWorkerDown] = useState(false)
  const readTicket = useRef(0)

  useEffect(() => {
    let active = true
    void readAvailability().then((value) => active && setAvailability(value))
    return () => {
      active = false
    }
  }, [])

  const available = availability?.available === true

  const refresh = useCallback(async () => {
    if (!patientId || !available) return
    const ticket = ++readTicket.current
    try {
      const rows = await dictationsApi.listForPatient(patientId)
      if (ticket === readTicket.current) setDictations(rows)
    } catch {
      // The list is an offer, not a record: a failed read keeps what is on screen and the next signal re-reads it.
    }
  }, [patientId, available])

  useEffect(() => {
    void refresh()
  }, [refresh])

  useClinicRealtime(RealtimeResource.Dictations, () => void refresh())

  const pending = dictations.some((d) => d.status === "Queued" || d.status === "Transcribing")
  useEffect(() => {
    if (!pending) return
    const timer = window.setInterval(() => {
      void refresh()
      void readAvailabilityNow().then((value) => value && setAvailability(value))
    }, PENDING_POLL_MS)
    return () => window.clearInterval(timer)
  }, [pending, refresh])

  const upload = useCallback(
    async (recorded: RecordedDictation) => {
      if (!patientId) return
      setUploading(true)
      setUploadError(null)
      try {
        const created = await dictationsApi.create(patientId, recorded.blob, recorded.durationSeconds)
        setUnsent(null)
        setDictations((rows) => [created, ...rows.filter((r) => r.id !== created.id)])
      } catch (err) {
        // The audio stays in memory so « Réessayer » sends the same dictation — two minutes of speech are not
        // asked for twice because a Wi-Fi dropped.
        setUnsent(recorded)
        setUploadError(getErrorMessage(err, "La dictée n'a pas pu être envoyée."))
      } finally {
        setUploading(false)
      }
    },
    [patientId],
  )

  const maxSeconds = availability?.maxDurationSeconds ?? 180
  const recorder = useDictationRecorder(maxSeconds, (recorded) => void upload(recorded))

  const visible = useMemo(
    () =>
      dictations.filter(
        (d) => !added.has(d.id) && (d.status === "Queued" || d.status === "Transcribing" || d.status === "Ready" || d.status === "Failed"),
      ),
    [dictations, added],
  )

  if (!available || !patientId) return null

  const busy = disabled || uploading || checking

  const startRecording = async () => {
    if (refuseInDemo(isDemo)) return
    recorder.clearError()
    setWorkerDown(false)
    setChecking(true)
    const now = await readAvailabilityNow()
    setChecking(false)
    if (now) setAvailability(now)
    // Asked before a word is spoken: three minutes of dictation are not recorded for a worker that cannot hear them.
    // A failed read records anyway; the upload then says what it can.
    if (now?.reachable === false) {
      setWorkerDown(true)
      return
    }
    void recorder.start()
  }

  const dismiss = async (dictation: SeanceDictationDto) => {
    setAdded((ids) => new Set(ids).add(dictation.id))
    try {
      await dictationsApi.discard(dictation.id)
    } catch (err) {
      setAdded((ids) => {
        const next = new Set(ids)
        next.delete(dictation.id)
        return next
      })
      showErrorToast(err)
    }
  }

  const accept = async (dictation: SeanceDictationDto, lines: string[]) => {
    const text = lines.map((l) => l.trim()).filter(Boolean).join("\n")
    if (text === "") return
    // The box says what it filled, and « Annuler » there gives the words back to the box.
    if (await onFill(text, dictation.id)) setAdded((ids) => new Set(ids).add(dictation.id))
  }

  return (
    <div className="space-y-2">
      {recorder.recording ? (
        <div
          role="status"
          className="flex flex-wrap items-center gap-2 rounded-md border border-destructive/30 bg-destructive/5 px-3 py-2"
        >
          <span className="relative flex size-2.5 shrink-0" aria-hidden="true">
            <span className="absolute inline-flex size-full animate-ping rounded-full bg-destructive/60 motion-reduce:animate-none" />
            <span className="relative inline-flex size-2.5 rounded-full bg-destructive" />
          </span>
          <span className="text-sm font-medium text-destructive">Dictée en cours</span>
          <span className="text-sm tabular-nums text-muted-foreground">
            {formatElapsed(recorder.elapsed)} / {formatElapsed(maxSeconds)}
          </span>
          <span className="ms-auto flex gap-2">
            <Button type="button" variant="ghost" size="sm" className="coarse:min-h-11" onClick={recorder.cancel}>
              Annuler
            </Button>
            <Button type="button" size="sm" className="coarse:min-h-11" onClick={recorder.stop}>
              <Square className="me-1 size-3.5 fill-current" aria-hidden="true" />
              Terminer
            </Button>
          </span>
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="coarse:min-h-11"
            onClick={() => void startRecording()}
            disabled={busy}
          >
            {uploading || checking ? (
              <Loader2 className="me-1 size-4 animate-spin" aria-hidden="true" />
            ) : (
              <Mic className="me-1 size-4" aria-hidden="true" />
            )}
            {uploading ? "Envoi de la dictée…" : "Dicter"}
          </Button>
          {recorder.error && (
            <p role="alert" className="text-xs text-destructive">
              {RECORDER_ERROR_FR[recorder.error]}
            </p>
          )}
          {workerDown && (
            <p role="alert" className="text-xs text-destructive">
              {WORKER_DOWN_FR}
            </p>
          )}
        </div>
      )}

      {uploadError && unsent && !uploading && (
        <div role="alert" className="flex flex-wrap items-center gap-2 rounded-md border border-destructive/30 px-3 py-2 text-sm">
          <span className="text-destructive">{uploadError}</span>
          <span className="ms-auto flex gap-2">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="coarse:min-h-11"
              onClick={() => {
                setUnsent(null)
                setUploadError(null)
              }}
            >
              Abandonner
            </Button>
            <Button type="button" size="sm" className="coarse:min-h-11" onClick={() => void upload(unsent)}>
              Réessayer
            </Button>
          </span>
        </div>
      )}

      {visible.map((dictation) =>
        dictation.status === "Ready" ? (
          <DictationDraft
            key={dictation.id}
            dictation={dictation}
            disabled={disabled}
            onAccept={(lines) => void accept(dictation, lines)}
            onDismiss={() => void dismiss(dictation)}
          />
        ) : dictation.status === "Failed" ? (
          <div
            key={dictation.id}
            role="status"
            className="flex flex-wrap items-center gap-2 rounded-md border border-dashed px-3 py-2 text-sm"
          >
            <span className="text-muted-foreground">
              Dictée de {formatElapsed(dictation.durationSeconds)} : {dictation.failureMessage}
            </span>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="ms-auto coarse:min-h-11"
              onClick={() => void dismiss(dictation)}
              aria-label={`Retirer la dictée de ${formatElapsed(dictation.durationSeconds)}`}
            >
              <X className="me-1 size-4" aria-hidden="true" />
              Retirer
            </Button>
          </div>
        ) : (
          <div
            key={dictation.id}
            role="status"
            className="flex flex-wrap items-center gap-2 rounded-md border border-dashed px-3 py-2 text-sm text-muted-foreground"
          >
            <Loader2 className="size-4 shrink-0 animate-spin motion-reduce:animate-none" aria-hidden="true" />
            <span className="min-w-0">
              Dictée de {formatElapsed(dictation.durationSeconds)} : transcription en cours…
            </span>
            {availability?.reachable === false && (
              <span className="text-xs">Le service de dictée ne répond pas pour le moment.</span>
            )}
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="ms-auto coarse:min-h-11"
              onClick={() => void dismiss(dictation)}
              aria-label={`Retirer la dictée de ${formatElapsed(dictation.durationSeconds)}`}
            >
              <X className="me-1 size-4" aria-hidden="true" />
              Retirer
            </Button>
          </div>
        ),
      )}
    </div>
  )
}

function DictationDraft({
  dictation,
  disabled,
  onAccept,
  onDismiss,
}: {
  dictation: SeanceDictationDto
  disabled?: boolean
  onAccept: (lines: string[]) => void
  onDismiss: () => void
}) {
  const lines = dictation.lines ?? []
  const [editing, setEditing] = useState(false)
  const [text, setText] = useState(() => lines.join("\n"))
  const textareaId = `dictation-${dictation.id}`

  return (
    <div className="space-y-2 rounded-md border border-dashed border-primary/50 bg-accent/40 p-3">
      <div className="flex items-center justify-between gap-2">
        <span className="text-sm font-semibold text-accent-foreground">Dictée transcrite</span>
        <span className="rounded-full border bg-card px-2 py-0.5 text-2xs font-semibold text-accent-foreground">
          À vérifier
        </span>
      </div>

      {editing ? (
        <>
          <label htmlFor={textareaId} className="sr-only">
            Texte de la dictée, une note par ligne
          </label>
          <Textarea
            id={textareaId}
            value={text}
            onChange={(e) => setText(e.target.value)}
            className="min-h-[96px] resize-y md:text-sm"
            disabled={disabled}
          />
        </>
      ) : (
        <ul className="space-y-1 ps-4 text-sm [list-style:disc]">
          {lines.map((line, index) => (
            <li key={index}>{line}</li>
          ))}
        </ul>
      )}

      <div className="flex flex-wrap justify-end gap-2">
        <Button type="button" variant="ghost" size="sm" className="coarse:min-h-11" onClick={onDismiss} disabled={disabled}>
          Ignorer
        </Button>
        {!editing && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="coarse:min-h-11"
            onClick={() => setEditing(true)}
            disabled={disabled}
          >
            Modifier
          </Button>
        )}
        <Button
          type="button"
          size="sm"
          className="coarse:min-h-11"
          onClick={() => onAccept(editing ? text.split("\n") : lines)}
          disabled={disabled}
          aria-label="Remplir la fiche avec la dictée"
        >
          Remplir la fiche
        </Button>
      </div>
    </div>
  )
}
