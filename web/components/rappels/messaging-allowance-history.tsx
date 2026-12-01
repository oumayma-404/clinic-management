"use client"

import { CardList } from "@/components/ui/card-list"
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { LoadFailureNotice } from "@/components/ui/load-failure"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import type {
  ReminderAllowanceDto,
  ReminderAllowanceHistoryDto,
  ReminderAllowanceMonthDto,
} from "@/lib/api/reminder-allowance"
import { ForfaitContact } from "./forfait-contact"

/**
 * « Historique du forfait » — the twelve preceding Tunisian months and the current one, newest first (AC-2.3), in a
 * dialog opened from the band's forfait cell.
 *
 * <p>It was a folded card at the foot of the page's right-hand column (owner, 2026-12-01: option A): consulted to
 * reconcile a bill, so one press away rather than on the page. What counts as a rappel and FR-1's duplicate
 * disclosure moved here with it — read once, and beside the figures they explain.</p>
 *
 * <p><b>A table AND a card list, not a table that reflows</b> (§ 6 of the device contract): a <code>display:block</code>
 * table strips the implicit row and cell roles, so a screen reader would announce « juillet 2026 200 143 57 » with
 * no field names — over the figures a practice reconciles a bill against.</p>
 *
 * <p><b>⚠️ « 0 rappel envoyé » and « non mesuré » are different cells</b> (AC-2.4). A measured zero is a fact about the
 * practice; a gap rendered as <code>0</code> claims the practice sent nothing when the truth is that we did not
 * count. A month below the D-5 floor is simply absent from <code>months</code> — the server omits it.</p>
 */
export function ForfaitHistoryDialog({
  open,
  onOpenChange,
  data,
  allowance,
  loading,
  error,
  onRetry,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  data: ReminderAllowanceHistoryDto | null
  /** The current month, for the counting note and the contact route. */
  allowance: ReminderAllowanceDto | null
  loading: boolean
  /** Set when the read failed. Rendered as a retry notice — **never** as an empty or zeroed table. */
  error: string | null
  onRetry: () => void
}) {
  const months = data?.months ?? []

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent mobile="sheet" className="md:max-w-xl">
        <DialogHeader>
          <DialogTitle>Historique du forfait</DialogTitle>
          <DialogDescription>Ce mois-ci et les douze précédents.</DialogDescription>
        </DialogHeader>
        <DialogBody>
          <div className="@container flex flex-col gap-4">
            {error ? (
              <LoadFailureNotice
                message="L'historique du forfait n'a pas pu être lu."
                detail="Aucun chiffre n'est affiché — un tableau vide se lirait comme « rien envoyé »."
                onRetry={onRetry}
              />
            ) : (
              <>
                {/* Cards below a 448 px BOX, the four-column table above it — a container hinge (§ 10.2). */}
                <div className="@md:hidden">
                  <CardList
                    items={months}
                    getKey={(m) => m.month}
                    title={(m) => m.monthLabel}
                    fields={(m) => [
                      { label: "Envoyés", value: consumedLabel(m) },
                      { label: "Forfait", value: allowanceLabel(m) },
                      { label: "Restant", value: remainingLabel(m) },
                    ]}
                    loading={loading}
                    skeletonRows={4}
                    empty="Aucun mois mesuré pour l'instant."
                    ariaLabel="Historique mensuel du forfait de rappels"
                  />
                </div>

                <div className="hidden @md:block">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Mois</TableHead>
                        <TableHead className="text-end">Forfait</TableHead>
                        <TableHead className="text-end">Envoyés</TableHead>
                        <TableHead className="text-end">Restant</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {loading ? (
                        [0, 1, 2, 3].map((i) => (
                          <TableRow key={i}>
                            <TableCell colSpan={4}>
                              <span className="block h-3.5 animate-pulse rounded bg-muted" />
                            </TableCell>
                          </TableRow>
                        ))
                      ) : months.length === 0 ? (
                        <TableRow>
                          <TableCell colSpan={4} className="text-sm text-muted-foreground">
                            Aucun mois mesuré pour l&apos;instant.
                          </TableCell>
                        </TableRow>
                      ) : (
                        months.map((m) => (
                          <TableRow key={m.month}>
                            <TableCell className="font-medium">{m.monthLabel}</TableCell>
                            <TableCell className="text-end tabular-nums">{allowanceLabel(m)}</TableCell>
                            <TableCell className="text-end tabular-nums">{consumedLabel(m)}</TableCell>
                            <TableCell className="text-end tabular-nums">{remainingLabel(m)}</TableCell>
                          </TableRow>
                        ))
                      )}
                    </TableBody>
                  </Table>
                </div>
              </>
            )}

            {/* What counts, and FR-1's duplicate disclosure. Read once, which is why it is quiet text. */}
            <p className="text-xs text-muted-foreground">
              {allowance?.whatsAppOffered
                ? "Chaque SMS et chaque message WhatsApp envoyé compte pour un rappel."
                : "Chaque SMS envoyé compte pour un rappel."}{" "}
              Les rappels non utilisés passent au mois suivant.{" "}
              {allowance?.measured && (
                <>
                  Un rappel envoyé deux fois — c&apos;est rare — compte deux fois, parce qu&apos;il nous est facturé deux
                  fois.
                </>
              )}
            </p>

            <ForfaitContact data={allowance} lead="Besoin de plus de rappels ?" />
          </div>
        </DialogBody>
      </DialogContent>
    </Dialog>
  )
}

/**
 * AC-2.4 — the one place « 0 rappel envoyé » and « non mesuré » are told apart. A measured zero is spelled out in
 * words, because in a column of numbers a zero and an unmeasured month look identical and mean opposite things.
 */
function consumedLabel(m: ReminderAllowanceMonthDto): string {
  if (!m.measured || m.consumed === null) return "Non mesuré"
  if (m.consumed === 0) return "0 rappel envoyé"
  return `${m.consumed.toLocaleString("fr-TN")} ${m.consumed === 1 ? "rappel" : "rappels"}`
}

/** What could be spent that month — its forfait plus what the month before left over, named when there is any. */
function allowanceLabel(m: ReminderAllowanceMonthDto): string {
  if (!m.measured || m.allowance === null) return "—"
  const total = m.allowance.toLocaleString("fr-TN")
  return m.carriedIn ? `${total} (dont ${m.carriedIn.toLocaleString("fr-TN")} reportés)` : total
}

/** Derived here rather than sent: the server already floors it for the current month, and this is the same rule. */
function remainingLabel(m: ReminderAllowanceMonthDto): string {
  if (!m.measured || m.allowance === null || m.consumed === null) return "—"
  return Math.max(0, m.allowance - m.consumed).toLocaleString("fr-TN")
}
