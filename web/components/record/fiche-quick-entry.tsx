"use client"

/**
 * « Remplir la fiche » — the doctor writes (or dictates) the séance in plain French and the fiche fills itself.
 * The server reads the text (`ficheReadingApi`); `apply-fiche-reading.ts` decides where each piece goes. Where this
 * installation runs its own model, the words the reader left in the notes come back as suggestions, added on a tap.
 *
 * ⚠️ The result and its « Annuler » sit in the box, never in a toast: over the open fiche a toast cannot be pressed
 * (Radix blocks pointer events outside the dialog, and a press there counts as one outside it).
 * ⚠️ « Annuler » is last-in, first-out: each one puts the fiche back as it was before its step, so undoing an older
 * step would also wipe every step after it.
 * ⚠️ A dictation fills through the same read as typed text (`fiche-from-text` Part 3). It counts as used only while
 * its fill stands: « Annuler » gives its words to the box, and a later fill of the box uses it again.
 * ⚠️ The field empties after a fill, but the words read stay under it, folded behind « Votre texte (n) », until the
 * fiche closes, so the doctor can check the fiche against them. « Annuler » moves them back into the field: one place
 * at a time. Folded, because at 730 px a second scroller there left no room for the acts it filled.
 * ⚠️ A fill leaves focus on « Annuler »: the field stays focusable while it reads (read-only, never disabled), and a
 * key that only moves (Tab, an arrow, a modifier) is not work elsewhere.
 */
import { useEffect, useId, useRef, useState } from "react"
import { ChevronDown, ChevronUp, ClipboardPen, Loader2, Mic, PenLine, Undo2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { ficheReadingApi, type FicheReadingDto, type FicheSuggestionDto } from "@/lib/api/fiche-reading"
import { showErrorToast } from "@/lib/errors"
import {
  fillSummary,
  readingFromSuggestions,
  type FicheFillOptions,
  type FicheFillOutcome,
} from "./apply-fiche-reading"
import { FicheAiSuggestions } from "./fiche-ai-suggestions"
import { SeanceDictation } from "./seance-dictation"

interface FicheQuickEntryProps {
  patientId: string
  /** The fiche's own date, `YYYY-MM-DD`. */
  day: string
  disabled?: boolean
  /** The server copy the fiche holds: a new one (a colleague's version taken, a save) ends the last fill's undo. */
  loadedFrom?: object | null
  onApply: (reading: FicheReadingDto, options?: FicheFillOptions) => FicheFillOutcome
  /** A dictation's words are on the fiche: the save marks it used. */
  onDictationUsed?: (dictationId: string) => void
  /** Its fill was undone: the save must not mark it used. */
  onDictationUndone?: (dictationId: string) => void
  /** A dictation is being recorded, sent, or waits to be sent again: the fiche asks before closing. */
  onDictationActivity?: (active: boolean) => void
}

/** What the model made of one fill's unread words; `items` is null while it is still answering. */
interface SuggestionBatch {
  id: number
  items: FicheSuggestionDto[] | null
  /** On the fiche now: no longer offered. */
  applied: number[]
  /** Pressed while the fiche already held it. */
  already: number[]
}

interface FillResult {
  kind: "fill" | "suggestion"
  /** « 2 actes · 1 médicament »; null when the fiche already held everything read. */
  summary: string | null
  /** What the text said and the fill did not do, each with its reason. */
  held: string[]
  undo: (() => void) | null
  /** A fill's text, given back by « Annuler ». */
  text: string | null
  loadedFrom: object | null
  /** A fill's suggestions, withdrawn by « Annuler ». */
  batchId: number | null
  /** The dictations a fill used, released by « Annuler ». */
  dictationIds: string[]
  /** The suggestions added, offered again by « Annuler ». */
  accepted: string[]
  /** A fill's words under the box, which « Annuler » moves back into it. */
  readId: number | null
  /** The step « Annuler » leads back to. */
  previous: FillResult | null
}

/** Words a fill read, kept on screen once they left the field or the draft. */
interface ReadText {
  id: number
  text: string
  dictated: boolean
}

const rowKey = (batchId: number, index: number) => `${batchId}:${index}`

/** Keys that move focus or only modify the next key: they are not work on the fiche. */
const MOVING_KEYS = new Set([
  "Tab",
  "Shift",
  "Control",
  "Alt",
  "Meta",
  "AltGraph",
  "CapsLock",
  "ArrowUp",
  "ArrowDown",
  "ArrowLeft",
  "ArrowRight",
  "Home",
  "End",
  "PageUp",
  "PageDown",
])

export function FicheQuickEntry({
  patientId,
  day,
  disabled = false,
  loadedFrom = null,
  onApply,
  onDictationUsed,
  onDictationUndone,
  onDictationActivity,
}: FicheQuickEntryProps) {
  const fieldId = useId()
  const [text, setText] = useState("")
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<FillResult | null>(null)
  const [batches, setBatches] = useState<SuggestionBatch[]>([])
  const [readTexts, setReadTexts] = useState<ReadText[]>([])
  const [readOpen, setReadOpen] = useState(false)
  const nextReadId = useRef(1)
  const readListId = useId()
  const boxRef = useRef<HTMLDivElement>(null)
  const fieldRef = useRef<HTMLTextAreaElement>(null)
  const undoRef = useRef<HTMLButtonElement>(null)
  const inFlight = useRef(false)
  // The reading lands after a round trip: apply it to the fiche as it is THEN, not as it was when « Remplir » was pressed.
  const applyRef = useRef(onApply)
  const loadedFromRef = useRef(loadedFrom)
  useEffect(() => {
    applyRef.current = onApply
    loadedFromRef.current = loadedFrom
  })
  const nextBatchId = useRef(1)
  const controllers = useRef(new Map<number, AbortController>())
  // The words each batch asked about, answered or not — never asked twice.
  const asked = useRef(new Map<number, string[]>())
  // Dictations whose words an « Annuler » put back in the box: the box's next fill uses them.
  const boxDictations = useRef(new Set<string>())
  const mounted = useRef(true)
  useEffect(() => {
    mounted.current = true
    const running = controllers.current
    return () => {
      mounted.current = false
      // Nobody is left to read the answer.
      running.forEach((controller) => controller.abort())
      running.clear()
    }
  }, [])

  // A press, a key or typing anywhere else is the doctor working on the fiche: « Annuler » would undo that too.
  useEffect(() => {
    if (!result) return
    const withdraw = (event: Event) => {
      if (event.target instanceof Node && boxRef.current?.contains(event.target)) return
      if (event instanceof KeyboardEvent && MOVING_KEYS.has(event.key)) return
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

  // The field, the draft's button or a suggestion's « Ajouter » held focus and is gone or emptied: « Annuler » takes it.
  useEffect(() => {
    if (result?.undo) undoRef.current?.focus({ preventScroll: true })
  }, [result])

  const offered = batches.flatMap((batch) =>
    (batch.items ?? []).flatMap((suggestion, index) =>
      batch.applied.includes(index)
        ? []
        : [{ key: rowKey(batch.id, index), batchId: batch.id, index, suggestion, already: batch.already.includes(index) }],
    ),
  )
  const suggestionsLoading = batches.some((batch) => batch.items === null)

  // The fiche changed: whether it already holds a suggestion is asked again at the next press.
  const clearAlready = () =>
    setBatches((current) =>
      current.some((batch) => batch.already.length > 0) ? current.map((batch) => ({ ...batch, already: [] })) : current,
    )

  /** The unread words of one fill, read again by this installation's model. Returns the batch, null when none. */
  const askSuggestions = (unread: readonly string[], fillDay: string): number | null => {
    const askedBefore = new Set([...asked.current.values()].flat())
    // Words an earlier fill already asked about are not sent again: the model's time is the scarce part.
    const fragments = [...new Set(unread.map((f) => f.trim()))].filter((f) => f !== "" && !askedBefore.has(f))
    if (fragments.length === 0) return null
    const id = nextBatchId.current++
    const controller = new AbortController()
    controllers.current.set(id, controller)
    asked.current.set(id, fragments)
    setBatches((current) => [...current, { id, items: null, applied: [], already: [] }])
    ficheReadingApi
      .suggest(patientId, fragments, fillDay, controller.signal)
      .then(({ suggestions }) => {
        if (!mounted.current) return
        setBatches((current) =>
          suggestions.length === 0
            ? current.filter((batch) => batch.id !== id)
            : current.map((batch) => (batch.id === id ? { ...batch, items: suggestions } : batch)),
        )
      })
      .catch(() => {
        // A bonus, not a step: a busy, absent or failed model costs the fiche nothing, so nothing is said.
        asked.current.delete(id)
        if (mounted.current) setBatches((current) => current.filter((batch) => batch.id !== id))
      })
      .finally(() => controllers.current.delete(id))
    return id
  }

  // An undone fill takes back what its words were asked: the answer would offer acts for notes that are gone.
  const dropBatch = (id: number) => {
    controllers.current.get(id)?.abort()
    controllers.current.delete(id)
    asked.current.delete(id)
    setBatches((current) => current.filter((batch) => batch.id !== id))
  }

  /** Reads the box, or a dictation's text when one is given. True once the text is read into the fiche. */
  const fill = async (dictation?: { text: string; id: string }): Promise<boolean> => {
    const value = (dictation?.text ?? text).trim()
    if (!value || inFlight.current || disabled) return false
    inFlight.current = true
    setBusy(true)
    try {
      const reading = await ficheReadingApi.read(patientId, value, day)
      if (!mounted.current) return false
      const outcome = applyRef.current(reading)
      if (outcome.undo) clearAlready()
      const batchId = reading.aiAvailable ? askSuggestions(reading.unread, day) : null
      // A dictation the fiche already held is used all the same; the box's own text is used only once it moved.
      const used = dictation ? [dictation.id] : outcome.undo ? [...boxDictations.current] : []
      if (!dictation && outcome.undo) boxDictations.current.clear()
      for (const id of used) onDictationUsed?.(id)
      // The words leave the field (or the draft) here; they stay readable under the box.
      const readId = dictation || outcome.undo ? nextReadId.current++ : null
      if (readId !== null) setReadTexts((current) => [...current, { id: readId, text: value, dictated: !!dictation }])
      // Only the latest fill can be undone: an older « Annuler » would also wipe the fills after it.
      setResult({
        kind: "fill",
        summary: outcome.undo ? fillSummary(outcome) : null,
        held: outcome.held,
        undo: outcome.undo,
        text: value,
        loadedFrom: loadedFromRef.current,
        batchId,
        dictationIds: outcome.undo ? used : [],
        accepted: [],
        readId,
        previous: null,
      })
      // Cleared, so a second press cannot add the same acts twice.
      if (outcome.undo && !dictation) setText("")
      return true
    } catch (err) {
      // The text stays (in the box, or in the dictation's draft), so nothing typed or dictated is lost.
      if (mounted.current) showErrorToast(err)
      return false
    } finally {
      inFlight.current = false
      if (mounted.current) setBusy(false)
    }
  }

  const addSuggestions = (keys: string[]) => {
    const picked = offered.filter((row) => keys.includes(row.key) && !row.already)
    if (picked.length === 0) return
    const { reading, consumeNotes } = readingFromSuggestions(picked.map((row) => row.suggestion))
    const outcome = applyRef.current(reading, { consumeNotes })
    const mark = (field: "applied" | "already") =>
      setBatches((current) =>
        current.map((batch) => {
          const indexes = picked.filter((row) => row.batchId === batch.id).map((row) => row.index)
          if (indexes.length === 0) return batch
          return field === "applied"
            ? { ...batch, applied: [...batch.applied, ...indexes] }
            : { ...batch, already: [...batch.already, ...indexes] }
        }),
      )
    if (!outcome.undo) {
      mark("already")
      return
    }
    clearAlready()
    mark("applied")
    setResult({
      kind: "suggestion",
      summary: fillSummary(outcome),
      held: outcome.held,
      undo: outcome.undo,
      text: null,
      loadedFrom: loadedFromRef.current,
      batchId: null,
      dictationIds: [],
      accepted: picked.map((row) => row.key),
      readId: null,
      previous: shown?.undo ? shown : null,
    })
  }

  const undoLast = () => {
    if (!shown?.undo) return
    shown.undo()
    clearAlready()
    if (shown.kind === "suggestion") {
      const keys = new Set(shown.accepted)
      setBatches((current) =>
        current.map((batch) => ({ ...batch, applied: batch.applied.filter((i) => !keys.has(rowKey(batch.id, i))) })),
      )
      setResult(shown.previous)
      if (!shown.previous) fieldRef.current?.focus()
      return
    }
    if (shown.batchId !== null) dropBatch(shown.batchId)
    for (const id of shown.dictationIds) {
      boxDictations.current.add(id)
      onDictationUndone?.(id)
    }
    setResult(null)
    if (shown.readId !== null) setReadTexts((current) => current.filter((read) => read.id !== shown.readId))
    // The words go back to the box — after whatever was typed since, never over it.
    const given = shown.text ?? ""
    setText((current) => (current.trim() === "" ? given : `${current.trimEnd()}\n${given}`))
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
        disabled={disabled}
        readOnly={busy}
        aria-busy={busy}
      />
      <SeanceDictation
        patientId={patientId}
        disabled={disabled || busy}
        onFill={(value, id) => fill({ text: value, id })}
        onActivityChange={onDictationActivity}
      />
      {/* `relative`: an empty status is `sr-only` (absolute), and must stay inside this box. */}
      <div className="relative flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-end">
        <Button
          type="button"
          onClick={() => void fill()}
          disabled={disabled || text.trim() === ""}
          aria-busy={busy}
          className="w-full gap-2 sm:w-auto"
        >
          {busy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <ClipboardPen className="h-4 w-4" aria-hidden />}
          Remplir la fiche
        </Button>
        {/* Never `display: none`: a live region hidden until it has text is often never read. */}
        <div ref={statusRef} role="status" aria-live="polite" className="min-w-0 empty:sr-only sm:order-first sm:flex-1">
          {shown && (
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <p className="min-w-0 text-sm">
                {shown.summary ? (
                  <>
                    <span className="font-medium">{resultTitle(shown)}</span>
                    <span className="text-muted-foreground"> · {shown.summary}</span>
                  </>
                ) : (
                  <span className="text-muted-foreground">Rien de nouveau : la fiche contient déjà ce texte.</span>
                )}
              </p>
              {shown.undo && (
                <Button
                  ref={undoRef}
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={undoLast}
                  aria-label={shown.kind === "fill" ? "Annuler le remplissage" : "Annuler l'ajout"}
                  className="gap-1.5"
                >
                  <Undo2 className="h-4 w-4" aria-hidden />
                  Annuler
                </Button>
              )}
              {shown.held.length > 0 && (
                <ul className="basis-full text-xs text-muted-foreground">
                  {shown.held.map((line) => (
                    <li key={line}>{line}</li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </div>
      </div>
      {readTexts.length > 0 && (
        <div className="flex flex-col gap-1">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => setReadOpen((open) => !open)}
            aria-expanded={readOpen}
            aria-controls={readListId}
            className="gap-1 self-start px-1 text-xs font-medium text-muted-foreground coarse:min-h-11"
          >
            {readOpen ? (
              <ChevronUp className="size-3.5" aria-hidden="true" />
            ) : (
              <ChevronDown className="size-3.5" aria-hidden="true" />
            )}
            Votre texte ({readTexts.length})
          </Button>
          {/* `relative`: the sr-only labels are absolute, and must stay inside the list. */}
          <ul
            id={readListId}
            data-read-texts
            aria-label="Votre texte"
            hidden={!readOpen}
            className="relative divide-y rounded-md bg-muted/50 px-3"
          >
            {readTexts.map((read) => (
              <li key={read.id} className="flex items-start gap-2 py-2 text-sm">
                {read.dictated ? (
                  <Mic className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
                ) : (
                  <PenLine className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
                )}
                <span className="sr-only">{read.dictated ? "Dicté : " : "Écrit : "}</span>
                <span className="min-w-0 whitespace-pre-wrap break-words">{read.text}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
      <FicheAiSuggestions
        rows={offered}
        loading={suggestionsLoading}
        onAdd={addSuggestions}
        disabled={disabled || busy}
      />
    </div>
  )
}

function resultTitle(result: FillResult): string {
  if (result.kind === "fill") return "Fiche remplie"
  return result.accepted.length > 1 ? "Suggestions ajoutées" : "Suggestion ajoutée"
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
