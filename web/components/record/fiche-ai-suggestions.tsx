"use client"

/**
 * What this installation's own model made of the words the reader left in the notes. Nothing reaches the fiche
 * until the doctor presses « Ajouter »; a row it adds disappears, and « Annuler » in the box above takes it back.
 *
 * ⚠️ Rendered inside the « Remplir la fiche » box: a press here must not count as work elsewhere on the fiche.
 */
import { Loader2, Plus, Sparkles } from "lucide-react"
import { Button } from "@/components/ui/button"
import type { FicheSuggestionDto } from "@/lib/api/fiche-reading"
import { quoteFr } from "@/lib/format"
import { suggestionLines } from "./apply-fiche-reading"

/** One suggestion as the panel shows it; `key` is stable across the fills it came from. */
export interface SuggestionRow {
  key: string
  suggestion: FicheSuggestionDto
  /** Its content is already on the fiche: shown, not offered. */
  already: boolean
}

interface FicheAiSuggestionsProps {
  rows: readonly SuggestionRow[]
  /** A fill is still waiting for its suggestions. */
  loading: boolean
  onAdd: (keys: string[]) => void
  disabled?: boolean
}

export function FicheAiSuggestions({ rows, loading, onAdd, disabled = false }: FicheAiSuggestionsProps) {
  const shown = rows
    .map((row) => ({ ...row, lines: suggestionLines(row.suggestion) }))
    .filter((row) => row.lines.length > 0)
  if (!loading && shown.length === 0) return null

  const addable = shown.filter((row) => !row.already)
  const count = shown.length

  return (
    <section aria-label="Suggestions" className="flex flex-col gap-2 border-t pt-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p role="status" className="flex min-w-0 items-center gap-1.5 text-sm text-muted-foreground">
          {count > 0 ? (
            <>
              <Sparkles className="h-4 w-4 shrink-0" aria-hidden />
              {count > 1 ? `${count} suggestions` : "1 suggestion"}
              {loading && (
                <>
                  <Loader2 className="h-4 w-4 shrink-0 animate-spin" aria-hidden />
                  <span className="sr-only">, d&apos;autres arrivent</span>
                </>
              )}
            </>
          ) : (
            <>
              <Loader2 className="h-4 w-4 shrink-0 animate-spin" aria-hidden />
              Suggestions en préparation…
            </>
          )}
        </p>
        {addable.length >= 2 && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => onAdd(addable.map((row) => row.key))}
            disabled={disabled}
            className="gap-1.5 coarse:h-11"
          >
            <Plus className="h-4 w-4" aria-hidden />
            Tout ajouter
          </Button>
        )}
      </div>
      {count > 0 && (
        <ul className="flex flex-col divide-y rounded-md border">
          {shown.map((row) => (
            <li
              key={row.key}
              className="flex flex-col gap-2 p-2 sm:flex-row sm:items-center sm:justify-between sm:gap-3"
            >
              <div className="min-w-0">
                {row.lines.map((line, index) => (
                  <p key={index} className="text-sm font-medium break-words">
                    {line}
                  </p>
                ))}
                <p className="text-xs text-muted-foreground break-words">
                  d&apos;après : {quoteFr(row.suggestion.source)}
                </p>
              </div>
              {row.already ? (
                <span className="shrink-0 text-xs text-muted-foreground">Déjà dans la fiche</span>
              ) : (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => onAdd([row.key])}
                  disabled={disabled}
                  aria-label={`Ajouter ${row.lines.join(", ")}`}
                  className="w-full gap-1.5 coarse:h-11 sm:w-auto"
                >
                  <Plus className="h-4 w-4" aria-hidden />
                  Ajouter
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
