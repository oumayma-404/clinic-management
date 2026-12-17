"use client"

import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react"
import { Input } from "@/components/ui/input"
import { bs1TableLabel, cnamSectionTitle, sectionRuns } from "@/lib/cnam-sections"
import { cn } from "@/lib/utils"
import type { DentalActDto } from "@/lib/api/types"

/**
 * The bulletin's « Code acte » field: typing searches the CNAM codes by code or by name, and picking one fills the
 * code. A code typed by hand is kept as typed — the field is never forced onto the list.
 */
interface CnamActComboboxProps {
  value: string
  onChange: (text: string) => void
  onPick: (act: DentalActDto) => void
  catalog: DentalActDto[]
  /** Shown in place of the list when the catalogue could not be read. */
  failedNotice?: ReactNode
  /** The catalogue read is in flight: the list says so instead of staying shut. */
  loading?: boolean
  ariaLabel: string
}

const fold = (s: string) => s.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase()

/** Matches every typed word, accents ignored; the closest codes and names first. */
export function searchCnamActs(catalog: DentalActDto[], text: string): DentalActDto[] {
  const query = fold(text.trim())
  if (!query) return catalog
  const words = query.split(/\s+/)
  const ranked: Array<{ act: DentalActDto; rank: number; order: number }> = []
  catalog.forEach((act, order) => {
    const code = fold(act.codeActe)
    const name = fold(act.designationFr)
    const haystack = `${code} ${name} ${fold(act.lettreCle)} ${fold(act.category ?? "")}`
    if (!words.every((w) => haystack.includes(w))) return
    const rank =
      code === query ? 0
        : code.startsWith(query) || code.replace(/^dch/, "").startsWith(query) ? 1
          : name.startsWith(query) ? 2
            : name.split(/\s+/).some((w) => w.startsWith(words[0])) ? 3
              : 4
    ranked.push({ act, rank, order })
  })
  return ranked.sort((a, b) => a.rank - b.rank || a.order - b.order).map((r) => r.act)
}

export function CnamActCombobox({ value, onChange, onPick, catalog, failedNotice, loading, ariaLabel }: CnamActComboboxProps) {
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(0)
  const listId = useId()
  const listRef = useRef<HTMLUListElement>(null)
  const results = useMemo(() => searchCnamActs(catalog, value), [catalog, value])
  // Nothing typed: the whole list under the STMDLP's section headings, in the server's order.
  const browsing = value.trim() === ""
  const runs = useMemo(() => sectionRuns(results, (act) => act.category ?? ""), [results])

  // Arrow keys keep the highlighted act in view by scrolling the LIST only; a new search starts at the top (re-keyed).
  useEffect(() => {
    const list = listRef.current
    const item = list?.querySelector<HTMLElement>(`[data-index="${active}"]`)
    if (!list || !item) return
    if (active === 0) list.scrollTop = 0
    else if (item.offsetTop < list.scrollTop) list.scrollTop = item.offsetTop
    else if (item.offsetTop + item.offsetHeight > list.scrollTop + list.clientHeight)
      list.scrollTop = item.offsetTop + item.offsetHeight - list.clientHeight
  }, [active])

  const pick = (act: DentalActDto) => {
    onPick(act)
    setOpen(false)
  }

  const showList = open

  const renderOption = (act: DentalActDto, i: number) => (
    <li
      key={act.codeActe}
      id={`${listId}-${i}`}
      data-index={i}
      role="option"
      aria-selected={i === active}
      onMouseEnter={() => setActive(i)}
      onClick={() => pick(act)}
      className={cn("flex cursor-pointer flex-col gap-0.5 px-3 py-1.5 coarse:py-2.5", i === active && "bg-accent")}
    >
      <span className="text-sm font-medium">{act.designationFr}</span>
      <span className="text-xs text-muted-foreground">
        {act.codeActe} · {act.lettreCle}
        {act.coefficient != null ? ` ${act.coefficient}` : ""}
        {!browsing && ` · ${cnamSectionTitle(act.category ?? "")}`}
      </span>
      {act.requiresAccordPrealable && <span className="text-xs text-warning-ink">Accord préalable requis</span>}
    </li>
  )

  return (
    <div className="relative min-w-0 flex-1">
      <Input
        role="combobox"
        aria-label={ariaLabel}
        aria-autocomplete="list"
        aria-expanded={showList}
        aria-controls={listId}
        aria-activedescendant={showList && results[active] ? `${listId}-${active}` : undefined}
        autoComplete="off"
        placeholder="Code ou nom de l'acte"
        value={value}
        onFocus={() => setOpen(true)}
        onBlur={() => setOpen(false)}
        onChange={(e) => {
          onChange(e.target.value)
          setActive(0)
          setOpen(true)
        }}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown") {
            e.preventDefault()
            setOpen(true)
            setActive((i) => Math.min(i + 1, Math.max(results.length - 1, 0)))
          } else if (e.key === "ArrowUp") {
            e.preventDefault()
            setActive((i) => Math.max(i - 1, 0))
          } else if (e.key === "Enter" && showList && results[active]) {
            e.preventDefault()
            pick(results[active])
          } else if (e.key === "Escape" && showList) {
            e.preventDefault()
            setOpen(false)
          }
        }}
        className="h-9 md:text-sm"
      />
      {showList && (
        <div
          className="absolute inset-x-0 top-full z-50 mt-1 rounded-md border bg-popover text-popover-foreground shadow-md"
          onMouseDown={(e) => e.preventDefault()}
        >
          {failedNotice ?? (
            catalog.length === 0 ? (
              <p role="status" className="px-3 py-2 text-xs text-muted-foreground">
                {loading ? "Chargement des codes…" : "Aucun code CNAM."}
              </p>
            ) : results.length === 0 ? (
              <p className="px-3 py-2 text-xs text-muted-foreground">Aucun acte ne correspond.</p>
            ) : (
              <ul key={value} ref={listRef} id={listId} role="listbox" className="relative max-h-[min(16rem,40dvh)] overflow-y-auto py-1">
                {browsing
                  ? (() => {
                      let index = 0
                      return runs.map((run, r) => (
                        <li key={`${r}-${run.section}`} role="group" aria-label={cnamSectionTitle(run.section)}>
                          <div aria-hidden className="px-3 pb-1 pt-2 text-xs font-semibold text-muted-foreground">
                            {cnamSectionTitle(run.section)}
                            <span className="font-normal"> · {bs1TableLabel(run.section)}</span>
                          </div>
                          <ul role="presentation">{run.items.map((act) => renderOption(act, index++))}</ul>
                        </li>
                      ))
                    })()
                  : results.map((act, i) => renderOption(act, i))}
              </ul>
            )
          )}
        </div>
      )}
    </div>
  )
}
