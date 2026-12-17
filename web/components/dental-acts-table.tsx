"use client"

import { useCallback, useState } from "react"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { AppLoader } from "@/components/ui/app-loader"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { DataTablePagination } from "@/components/ui/data-table-pagination"
import { usePagedList } from "@/lib/hooks/use-paged-list"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { ClipboardList, Pencil, Trash2, Plus, MoreHorizontal, RotateCcw, SearchX } from "lucide-react"
import { CardList, CARDS_ONLY_XL, TABLE_ONLY_XL } from "@/components/ui/card-list"
import { EmptyState } from "@/components/ui/empty-state"
import { FormErrorBanner } from "@/components/ui/form-error-banner"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { dentalActsApi } from "@/lib/api/dental-acts"
import { bs1TableLabel, cnamSectionTitle, sectionRuns } from "@/lib/cnam-sections"
import type { DentalActDto } from "@/lib/api/types"
import { showErrorToast } from "@/lib/errors"
import { formatDT, quoteFr } from "@/lib/format"
import { cn } from "@/lib/utils"
import { toast } from "sonner"

interface DentalActsTableProps {
  onEdit: (act: DentalActDto) => void
  onAdd: () => void
  onChanged: () => void
  // Bumped by the parent (after any write or realtime signal) to trigger an in-place refetch.
  reloadToken?: number
}

/** The cotation cell: every shipped code carries one, so « Cotation manquante » marks a row an admin cleared. */
function Cotation({ coefficient }: { coefficient: number | null }) {
  if (coefficient != null) {
    return <>{coefficient}</>
  }
  return (
    <span className="text-xs text-warning-ink">Cotation manquante</span>
  )
}

/** « VI · Prothèse » and the BS1 table its codes are written in, as the STMDLP groups them. */
function SectionHeading({ section, className }: { section: string; className?: string }) {
  return (
    <p className={cn("font-sans text-xs font-semibold normal-case tracking-normal text-foreground", className)}>
      {cnamSectionTitle(section)}
      <span className="font-normal text-muted-foreground"> · BS1 : {bs1TableLabel(section)}</span>
    </p>
  )
}

export function DentalActsTable({ onEdit, onAdd, onChanged, reloadToken }: DentalActsTableProps) {
  const [search, setSearch] = useState("")
  const [actToDelete, setActToDelete] = useState<DentalActDto | null>(null)
  const [deleting, setDeleting] = useState(false)

  // Admin screen: include deactivated rows too. Paging, ordering and the free-text search all run
  // server-side — the catalog is the one list that really does grow without bound, and a search that
  // only saw the current page would miss the act being looked for most of the time.
  const fetchPage = useCallback(
    ({ page, pageSize, search }: { page: number; pageSize: number; search?: string }) =>
      dentalActsApi.listPaged({ page, pageSize, search, includeInactive: true }),
    [],
  )

  const {
    items: acts,
    page: pageInfo,
    loading,
    refreshing,
    error,
    setPage,
    setPageSize,
    isSearching,
  } = usePagedList<DentalActDto>({ fetchPage, search, refreshKey: reloadToken })

  const confirmDelete = async () => {
    if (!actToDelete) return
    try {
      setDeleting(true)
      await dentalActsApi.deactivate(actToDelete.id)
      toast.success(`Acte ${quoteFr(actToDelete.codeActe)} désactivé.`)
      setActToDelete(null)
      onChanged()
    } catch (err) {
      showErrorToast(err, "Échec de la désactivation.")
    } finally {
      setDeleting(false)
    }
  }

  /**
   * Bring back a row switched off by mistake.
   *
   * ⚠️ Not behind a confirmation, deliberately, and the asymmetry is the point: deactivating removes the row from
   * every picker in the product and is what the dialog below guards; reactivating restores a state that already
   * existed and is the cheap, reversible direction. Guarding both equally is how a confirmation stops being read.
   */
  const handleReactivate = async (id: string, name: string) => {
    try {
      setDeleting(true)
      await dentalActsApi.reactivate(id)
      toast.success(`Acte ${quoteFr(name)} réactivé.`)
      onChanged()
    } catch (err) {
      showErrorToast(err, "Échec de la réactivation.")
    } finally {
      setDeleting(false)
    }
  }

  // The page's codes under the STMDLP's section headings; the server sorts them by section.
  const runs = sectionRuns(acts, (a) => a.category ?? "")
  // A failed read with no rows is the banner alone, never « Aucun code CNAM ».
  const failedEmpty = error != null && acts.length === 0

  /** Filtered-empty offers no « Ajouter »: the code almost certainly exists, and `codeActe` is unique. */
  const renderEmpty = (size: "default" | "compact") =>
    isSearching ? (
      <EmptyState
        icon={SearchX}
        size={size}
        title="Aucun code ne correspond à votre recherche"
        action={
          <Button variant="outline" size="sm" onClick={() => setSearch("")}>
            Effacer la recherche
          </Button>
        }
      />
    ) : (
      <EmptyState
        icon={ClipboardList}
        size={size}
        title="Aucun code CNAM"
        description="Les codes que propose le bulletin de soins CNAM : code, désignation, lettre clé et accord préalable éventuel."
        action={
          <Button onClick={onAdd} className="gap-2">
            <Plus className="h-4 w-4" />
            Ajouter un code
          </Button>
        }
      />
    )

  if (loading) {
    return (
      <Card>
        <CardContent className="p-0">
          <AppLoader label="Chargement du catalogue…" />
        </CardContent>
      </Card>
    )
  }

  return (
    <>
      {/*
        The flags are the CNAM « Liste des actes »' own AP column for every code CNAM lists
        (`features/cnam-official-nomenclature`), except prothèse: CNAM's list still prints AP there and we ship
        none, on the CNAM's April 2019 communiqué — dentist question 2. This says so on the one screen where a
        flag can be corrected.

        It says this *here* because the flag is no longer dormant: since K1 the bulletin editor renders
        « Accord préalable requis » on the act row, so a wrong flag is now a wrong instruction shown to a
        practitioner in front of a patient rather than an unread column in an admin table.
      */}
      <div className="mb-4 rounded-lg border border-dashed p-3 text-xs text-muted-foreground">
        <span className="font-medium text-foreground">Accord préalable&nbsp;: repris de la liste des actes CNAM.</span>{" "}
        Seule exception, la <strong>prothèse adjointe</strong>&nbsp;: la liste la marque encore, mais la CNAM l&apos;en
        dispense depuis avril&nbsp;2019. Le drapeau se corrige acte par acte&nbsp;; il
        est propre à votre cabinet.
      </div>

      <Card>
        <CardHeader>
          {/* flex-wrap + a full-width button below sm:. Title and « Ajouter » together exceed a 288px
              card, and without wrapping the button ran outside the view. */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            {/* ⚠️ `flex-wrap` on the title, and no `ml-2` on the badge. `CardHeader` is a `grid` whose
                single implicit track is `auto`, so it is sized by its content's MIN-content — and with the
                title unable to wrap, that min-content (icon + longest word + a `whitespace-nowrap` count
                badge) exceeded the ~240 px this card gets at 320 px and the whole row was painted out
                through its right edge. `gap-2` already spaces the badge; `ml-2` on top only made the
                min-content wider. */}
            <CardTitle className="flex min-w-0 flex-wrap items-center gap-2">
              <ClipboardList className="h-5 w-5" />
              Codes CNAM
              {!failedEmpty && (
                <Badge variant="secondary">
                  {pageInfo.totalCount} {pageInfo.totalCount === 1 ? "acte" : "actes"}
                </Badge>
              )}
            </CardTitle>
            <Button onClick={onAdd} size="sm" className="w-full gap-2 sm:w-auto">
              <Plus className="h-4 w-4" />
              Ajouter un code
            </Button>
          </div>
        </CardHeader>
        <CardContent>
          {/* The shared primitive on the theme's own destructive family, plus a retry: this file carried a
              hand-written `border-red-200 bg-red-50 … dark:` copy, so it maintained dark mode itself and the
              only escape from a failed read was a browser reload. */}
          <FormErrorBanner
            className="mb-4"
            message={error}
            action={{ label: "Réessayer", onClick: onChanged }}
          />
          <div className="mb-4">
            <Label htmlFor="dental-acts-search" className="sr-only">
              Rechercher un acte (code, désignation)…
            </Label>
            <Input
              id="dental-acts-search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Rechercher un acte (code, désignation)…"
            />
          </div>
          {/* No `overflow-x-auto` here: `ui/table.tsx` already wraps its own table in one, so this was a second
              horizontal scroller nested around the first — the wrapper now carries only the refetch dimming. */}
          <div className={cn(refreshing && "opacity-60 transition-opacity", failedEmpty && "hidden")}>
            {/* `defaultFee` is passed raw — the primitive drops a nullish value, so the « — » placeholder the
                table needs to keep its columns aligned simply does not appear on a card (AC-17). The cotation is
                the exception: an absent one is a statement, so it is rendered rather than dropped. */}
            <div className={CARDS_ONLY_XL}>
              {acts.length === 0 ? (
                <div className="px-3 py-10 text-center text-sm text-muted-foreground">{renderEmpty("compact")}</div>
              ) : (
                runs.map((run, r) => (
                  <section key={`${r}-${run.section}`} aria-label={cnamSectionTitle(run.section)}>
                    <SectionHeading section={run.section} className="px-3 pt-3" />
                    <CardList
                      className="pt-1"
                      ariaLabel={cnamSectionTitle(run.section)}
                      items={run.items}
                      getKey={(a) => a.id}
                      title={(a) => a.designationFr}
                      subtitle={(a) => <span className="font-mono">{a.codeActe}</span>}
                      muted={(a) => !a.isActive}
                      status={(a) => (
                        <>
                          {!a.isActive && <Badge variant="secondary">Inactif</Badge>}
                          {a.requiresAccordPrealable && (
                            <Badge variant="outline" className="border-primary/40 text-primary">
                              Accord préalable
                            </Badge>
                          )}
                        </>
                      )}
                      fields={(a) => [
                        { label: "Tarif", value: a.defaultFee != null ? formatDT(a.defaultFee) : null },
                        { label: "Lettre clé", value: <Badge variant="outline">{a.lettreCle}</Badge> },
                        { label: "Coefficient", value: <Cotation coefficient={a.coefficient} /> },
                      ]}
                      actions={(a) => (
                        <DropdownMenu>
                          <DropdownMenuTrigger asChild>
                            <Button variant="ghost" size="icon" aria-label={`Actions pour ${a.designationFr}`}>
                              <MoreHorizontal className="h-4 w-4" />
                            </Button>
                          </DropdownMenuTrigger>
                          <DropdownMenuContent align="end">
                            <DropdownMenuItem onSelect={() => onEdit(a)}>Modifier</DropdownMenuItem>
                            {a.isActive ? (
                              <DropdownMenuItem
                                className="text-destructive focus:text-destructive"
                                onSelect={() => setActToDelete(a)}
                              >
                                Désactiver
                              </DropdownMenuItem>
                            ) : (
                              /* The inverse of a soft delete, finally reachable — see `handleReactivate`. */
                              <DropdownMenuItem
                                disabled={deleting}
                                onSelect={() => void handleReactivate(a.id, a.designationFr)}
                              >
                                Réactiver
                              </DropdownMenuItem>
                            )}
                          </DropdownMenuContent>
                        </DropdownMenu>
                      )}
                    />
                  </section>
                ))
              )}
            </div>
            <Table containerClassName={TABLE_ONLY_XL}>
              <TableHeader>
                <TableRow>
                  <TableHead>Code acte</TableHead>
                  <TableHead>Désignation</TableHead>
                  <TableHead>Lettre clé</TableHead>
                  <TableHead>Coefficient</TableHead>
                  <TableHead className="text-right">Tarif</TableHead>
                  <TableHead>Statut</TableHead>
                  <TableHead className="text-right">Actions</TableHead>
                </TableRow>
              </TableHeader>
              {acts.length === 0 ? (
                <TableBody>
                  <TableRow>
                    <TableCell colSpan={7}>{renderEmpty("default")}</TableCell>
                  </TableRow>
                </TableBody>
              ) : (
                runs.map((run, r) => (
                  <TableBody key={`${r}-${run.section}`}>
                    <TableRow className="hover:bg-transparent">
                      <TableHead scope="rowgroup" colSpan={7} className="h-auto bg-muted/40 py-2">
                        <SectionHeading section={run.section} />
                      </TableHead>
                    </TableRow>
                    {run.items.map((act) => (
                      <TableRow key={act.id} className={act.isActive ? "" : "opacity-50"}>
                        <TableCell className="font-mono text-sm font-medium text-foreground">{act.codeActe}</TableCell>
                        <TableCell className="text-foreground">{act.designationFr}</TableCell>
                        <TableCell>
                          <Badge variant="outline">{act.lettreCle}</Badge>
                        </TableCell>
                        <TableCell className="text-muted-foreground">
                          <Cotation coefficient={act.coefficient} />
                        </TableCell>
                        <TableCell className="text-right text-muted-foreground">
                          {act.defaultFee != null ? formatDT(act.defaultFee) : "—"}
                        </TableCell>
                        <TableCell>
                          <div className="flex flex-wrap gap-1">
                            {!act.isActive && <Badge variant="secondary">Inactif</Badge>}
                            {act.requiresAccordPrealable && (
                              <Badge variant="outline" className="border-primary/40 text-primary">
                                Accord préalable
                              </Badge>
                            )}
                          </div>
                        </TableCell>
                        <TableCell className="text-right">
                          <div className="flex justify-end gap-2">
                            <Button variant="ghost" size="sm" onClick={() => onEdit(act)} className="h-8 gap-1">
                              <Pencil className="h-3 w-3" />
                              Modifier
                            </Button>
                            {act.isActive ? (
                              <Button
                                variant="ghost"
                                size="sm"
                                onClick={() => setActToDelete(act)}
                                className="h-8 gap-1 text-destructive hover:text-destructive"
                              >
                                <Trash2 className="h-3 w-3" />
                                Désactiver
                              </Button>
                            ) : (
                              /* The inverse of a soft delete — see `handleReactivate`. */
                              <Button
                                variant="ghost"
                                size="sm"
                                disabled={deleting}
                                onClick={() => void handleReactivate(act.id, act.designationFr)}
                                className="h-8 gap-1"
                              >
                                <RotateCcw className="h-3 w-3" />
                                Réactiver
                              </Button>
                            )}
                          </div>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                ))
              )}
            </Table>
            <DataTablePagination
              page={pageInfo}
              onPageChange={setPage}
              onPageSizeChange={setPageSize}
              loading={refreshing}
              label={["acte", "actes"]}
            />
          </div>
        </CardContent>
      </Card>

      <AlertDialog open={actToDelete !== null} onOpenChange={(open) => !open && setActToDelete(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Désactiver ce code ?</AlertDialogTitle>
            <AlertDialogDescription>
              L'acte <span className="font-semibold">{actToDelete?.codeActe}</span> sera désactivé et
              n'apparaîtra plus dans le choix des codes du bulletin de soins. Les bulletins déjà enregistrés
              ne changent pas.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={deleting}>Annuler</AlertDialogCancel>
            <AlertDialogAction
              onClick={confirmDelete}
              disabled={deleting}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              {deleting ? "Désactivation…" : "Désactiver"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  )
}
