"use client"

/**
 * « Remplir la fiche » — the doctor writes (or dictates) the séance in plain French and the fiche fills itself.
 * The server reads the text (`ficheReadingApi`); `apply-fiche-reading.ts` decides where each piece goes.
 *
 * ⚠️ The result and its « Annuler » sit in the box, never in a toast: over the open fiche a toast cannot be pressed
 * (Radix blocks pointer events outside the dialog, and a press there counts as one outside it).
 */
import { useEffect, useId, useRef, useState } from "react"
import { ClipboardPen, Loader2, Undo2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { ficheReadingApi, type FicheReadingDto } from "@/lib/api/fiche-reading"
import { showErrorToast } from "@/lib/errors"
import { fillSummary, type FicheFillOutcome } from "./apply-fiche-reading"

interface FicheQuickEntryProps {
  patientId: string
  /** The fiche's own date, `YYYY-MM-DD`. */
  day: string
  disabled?: boolean
  /** The server copy the fiche holds: a new one (a colleague's version taken, a save) ends the last fill's undo. */
  loadedFrom?: object | null
  onApply: (reading: FicheReadingDto) => FicheFillOutcome
}

interface FillResult {
  /** « 2 actes · 1 médicament »; null when the fiche already held everything read. */
  summary: string | null
  undo: (() => void) | null
  text: string
  loadedFrom: object | null
}

export function FicheQuickEntry({ patientId, day, disabled = false, loadedFrom = null, onApply }: FicheQuickEntryProps) {
  const fieldId = useId()
  const [text, setText] = useState("")
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<FillResult | null>(null)
  const boxRef = useRef<HTMLDivElement>(null)
  const fieldRef = useRef<HTMLTextAreaElement>(null)
  const inFlight = useRef(false)
  // The reading lands after a round trip: apply it to the fiche as it is THEN, not as it was when « Remplir » was pressed.
  const applyRef = useRef(onApply)
  const loadedFromRef = useRef(loadedFrom)
  useEffect(() => {
    applyRef.current = onApply
    loadedFromRef.current = loadedFrom
  })
  const mounted = useRef(true)
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])

  // A press, a key or typing anywhere else is the doctor working on the fiche: « Annuler » would undo that too.
  useEffect(() => {
    if (!result) return
    const withdraw = (event: Event) => {
      if (event.target instanceof Node && boxRef.current?.contains(event.target)) return
      setResult(null)
    }
    const kinds = ["pointerup", "keydown", "input"] as const
    for (const kind of kinds) document.addEventListener(kind, withdraw, true)
    return () => {
      for (const kind of kinds) document.removeEventListener(kind, withdraw, true)
    }
  }, [result])
  const shown = result && result.loadedFrom === loadedFrom ? result : null

  // On a small phone the result line can land under the fiche's footer: bring it into view once.
  const statusRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (result && statusRef.current) revealInScroller(statusRef.current)
  }, [result])

  const fill = async () => {
    const value = text.trim()
    if (!value || inFlight.current || disabled) return
    inFlight.current = true
    setBusy(true)
    try {
      const reading = await ficheReadingApi.read(patientId, value, day)
      if (!mounted.current) return
      const outcome = applyRef.current(reading)
      // Only the latest fill can be undone: an older « Annuler » would also wipe the fills after it.
      setResult({
        summary: outcome.undo ? fillSummary(outcome) : null,
        undo: outcome.undo,
        text: value,
        loadedFrom: loadedFromRef.current,
      })
      // Cleared, so a second press cannot add the same acts twice.
      if (outcome.undo) setText("")
    } catch (err) {
      // The text stays, so nothing typed is lost.
      if (mounted.current) showErrorToast(err)
    } finally {
      inFlight.current = false
      if (mounted.current) setBusy(false)
    }
  }

  const undoLast = () => {
    if (!shown?.undo) return
    shown.undo()
    setResult(null)
    setText((current) => (current.trim() === "" ? shown.text : current))
    fieldRef.current?.focus()
  }

  return (
    <div ref={boxRef} className="flex flex-col gap-2 rounded-md border bg-card p-3">
      <Label htmlFor={fieldId}>Écrire ou dicter la séance</Label>
      <Textarea
        ref={fieldRef}
        id={fieldId}
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
            e.preventDefault()
            void fill()
          }
        }}
        placeholder="Détartrage, compo 36 MOD, Augmentin 1g 2 fois par jour pendant 6 jours"
        className="min-h-[90px] resize-y md:min-h-[64px]"
        disabled={disabled || busy}
      />
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-end">
        <Button
          type="button"
          onClick={() => void fill()}
          disabled={disabled || busy || text.trim() === ""}
          className="w-full gap-2 sm:w-auto"
        >
          {busy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <ClipboardPen className="h-4 w-4" aria-hidden />}
          Remplir la fiche
        </Button>
        <div ref={statusRef} role="status" aria-live="polite" className="min-w-0 empty:hidden sm:order-first sm:flex-1">
          {shown && (
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <p className="min-w-0 text-sm">
                {shown.summary ? (
                  <>
                    <span className="font-medium">Fiche remplie</span>
                    <span className="text-muted-foreground"> · {shown.summary}</span>
                  </>
                ) : (
                  <span className="text-muted-foreground">Rien de nouveau : la fiche contient déjà ce texte.</span>
                )}
              </p>
              {shown.undo && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={undoLast}
                  aria-label="Annuler le remplissage"
                  className="gap-1.5"
                >
                  <Undo2 className="h-4 w-4" aria-hidden />
                  Annuler
                </Button>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}

/** Scrolls the nearest scrolling box just enough to show `el` — that box only, never the page behind the fiche. */
function revealInScroller(el: HTMLElement) {
  for (let box = el.parentElement; box; box = box.parentElement) {
    const { overflowY } = getComputedStyle(box)
    if ((overflowY !== "auto" && overflowY !== "scroll") || box.scrollHeight <= box.clientHeight) continue
    const view = box.getBoundingClientRect()
    const rect = el.getBoundingClientRect()
    if (rect.bottom > view.bottom) box.scrollTop += Math.min(rect.bottom - view.bottom, rect.top - view.top)
    else if (rect.top < view.top) box.scrollTop += rect.top - view.top
    return
  }
}
