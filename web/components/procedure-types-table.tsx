"use client"
import { isClinicMember } from "@/lib/auth/can"

import { useCallback, useEffect, useState } from "react"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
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
import { Stethoscope, Pencil, Trash2, Clock, Plus, Coins, ListPlus, Loader2, MoreHorizontal, RotateCcw } from "lucide-react"
/*
  `_LG`, not the plain `md:` pair: the Catégorie column takes this table to **eight** columns, every cell
  `whitespace-nowrap`. An iPad portrait is 820px and therefore already `md:`, so it would get the desktop table
  *and* the 256px rail — ~532px for eight columns. `web/CLAUDE.md` sets the hinge at roughly eight.
*/
import { CardList, CARDS_ONLY_LG, TABLE_ONLY_LG } from "@/components/ui/card-list"
import { EmptyState } from "@/components/ui/empty-state"
import { EmptyJoke } from "@/components/ui/empty-joke"
import { FormErrorBanner } from "@/components/ui/form-error-banner"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import {
  ProcedureTypeStepsDialog,
  ProcedureStepsCell,
} from "@/components/procedure-type-steps-dialog"
import { procedureTypesApi } from "@/lib/api/procedure-types"
import type { ProcedureTypeDto } from "@/lib/api/types"
import { getErrorMessage, showErrorToast } from "@/lib/errors"
import { formatDT, quoteFr } from "@/lib/format"
import { useSession } from "@/lib/auth/session"
import { toast } from "sonner"

/** Sentinel for « toutes les catégories » — Radix Select forbids an empty-string item value. */
const ALL_CATEGORIES = "__all__"

interface ProcedureTypesTableProps {
  onEdit: (procedure: ProcedureTypeDto) => void
  onAdd: () => void
  /**
   * Bumped by the page to refetch the CURRENT page — never passed as `key`, which would remount this component
   * and discard the search term, the catégorie filter and the page the user is on.
   */
  reloadKey?: number
}

export function ProcedureTypesTable({ onEdit, onAdd, reloadKey = 0 }: ProcedureTypesTableProps) {
  // Procedure-type WRITES became admin-only (security-hardening AC-7.2) — prices here feed straight into what
  // a patient is charged. Reads stay open to all staff, which is why the page itself is not blocked the way
  // the three admin-only catalog pages are: everyone still needs to see the catalogue. Hiding the write
  // controls rather than letting a non-admin press them and collect an unexplained 403 (AC-7.4).
  const { user } = useSession()
  const canEdit = isClinicMember(user?.role)
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false)
  const [procedureToDelete, setProcedureToDelete] = useState<ProcedureTypeDto | null>(null)
  const [search, setSearch] = useState("")
  /** `ALL_CATEGORIES` rather than `""`, because Radix Select forbids an empty-string item value. */
  const [category, setCategory] = useState(ALL_CATEGORIES)
  /** I1: archived acts are listed on demand, each with « Réactiver » — archiving used to be one-way. */
  const [showArchived, setShowArchived] = useState(false)
  const [reactivating, setReactivating] = useState<string | null>(null)
  /** Filter options: the canonical disciplines plus whatever this clinic uses (served, not hardcoded). */
  const [categoryOptions, setCategoryOptions] = useState<string[]>([])
  // Bumped to refetch the current page after a create / edit / delete / seed.
  const [reloadToken, setReloadToken] = useState(0)
  const [deleting, setDeleting] = useState(false)
  const [seeding, setSeeding] = useState(false)
  /** The act whose protocol is being edited, or null. */
  const [stepsTarget, setStepsTarget] = useState<ProcedureTypeDto | null>(null)

  // Only active procedures. Search, the category filter, ordering and paging are ALL server-side — filtering an
  // already-cut page in the browser would shrink pages unpredictably (« Endodontie » showing 3 rows of 25).
  const fetchPage = useCallback(
    ({ page, pageSize, search }: { page: number; pageSize: number; search?: string }) =>
      procedureTypesApi.listPaged({
        page,
        pageSize,
        search,
        includeInactive: showArchived,
        category: category === ALL_CATEGORIES ? undefined : category,
      }),
    [category, showArchived],
  )

  const {
    items: procedures,
    page: pageInfo,
    loading,
    refreshing,
    error,
    setPage,
    setPageSize,
    isSearching,
  } = usePagedList<ProcedureTypeDto>({
    fetchPage,
    search,
    // Changing the catégorie returns to page 1 (AC-22).
    filters: [category, showArchived],
    refreshKey: `${reloadKey}:${reloadToken}`,
  })

  const loadProcedures = async () => setReloadToken((t) => t + 1)

  // Filter options, refetched whenever the list is: editing an act can introduce or retire a category, and a
  // filter offering a category no act carries — or missing one that several do — is worse than no filter.
  useEffect(() => {
    let active = true
    procedureTypesApi
      .getCategories()
      .then((categories) => {
        if (active) setCategoryOptions(categories)
      })
      // Silent: the filter simply stays at « Toutes les catégories » and the table is unaffected. The read that
      // matters here is the list itself, which has its own error banner.
      .catch(() => {
        if (active) setCategoryOptions([])
      })
    return () => {
      active = false
    }
  }, [reloadKey, reloadToken])

  /**
   * The two empty facts kept apart (finding #4). The table has a live search box, so one message told an admin
   * who mistyped that the clinic has no acts at all — and the « Ajouter votre premier type d'acte » button that
   * sat under it invited a duplicate of the act the search had simply failed to match. The filtered branch
   * therefore offers « Effacer la recherche » and no create action.
   */
  // A category filter is the second way to narrow this list, so it counts as "filtered" for the same reason the
  // search does: an empty « Orthodontie » must not tell a clinic with 40 acts that it has none, nor offer to
  // create the first one.
  const isFiltered = isSearching || category !== ALL_CATEGORIES

  const renderEmpty = (size: "default" | "compact") =>
    isFiltered ? (
      <div className="flex flex-col items-center gap-2 py-2">
        <p className="text-sm text-muted-foreground">
          {isSearching
            ? "Aucun type d'acte ne correspond à votre recherche"
            : `Aucun type d'acte dans ${quoteFr(category)}`}
        </p>
        <Button
          variant="outline"
          size="sm"
          onClick={() => {
            setSearch("")
            setCategory(ALL_CATEGORIES)
          }}
        >
          Effacer les filtres
        </Button>
      </div>
    ) : (
      <EmptyState
        icon={Stethoscope}
        size={size}
        title="Aucun type d'acte défini"
        joke={<EmptyJoke surface="firstProcedures" />}
        description={
          canEdit
            ? "Les actes de ce catalogue donnent à l'agenda sa couleur et sa durée, et préremplissent les devis et les fiches de soins. « Charger les actes courants » installe les actes tunisiens usuels en une fois."
            : "Ce catalogue donne à l'agenda ses couleurs et ses durées. Demandez à un administrateur d'y ajouter vos actes."
        }
        action={
          canEdit ? (
            <Button onClick={onAdd} className="gap-2">
              <Plus className="h-4 w-4" />
              Ajouter un type d&apos;acte
            </Button>
          ) : undefined
        }
        secondaryAction={
          canEdit ? (
            <Button variant="outline" onClick={handleLoadDefaults} disabled={seeding} className="gap-2">
              {seeding ? <Loader2 className="h-4 w-4 animate-spin" /> : <ListPlus className="h-4 w-4" />}
              Charger les actes courants
            </Button>
          ) : undefined
        }
      />
    )

  const reactivate = async (procedure: ProcedureTypeDto) => {
    try {
      setReactivating(procedure.id)
      await procedureTypesApi.activate(procedure.id)
      await loadProcedures()
      toast.success("Acte réactivé", {
        description: `${quoteFr(procedure.name)} est de nouveau proposé dans l'agenda, les devis et les fiches.`,
      })
    } catch (err) {
      showErrorToast(err, "Échec de la réactivation de l'acte.")
    } finally {
      setReactivating(null)
    }
  }

  const handleDelete = (procedure: ProcedureTypeDto) => {
    setProcedureToDelete(procedure)
    setDeleteDialogOpen(true)
  }

  // Seeds the clinic menu with the common Tunisian dental procedures (idempotent — skips existing names).
  const handleLoadDefaults = async () => {
    try {
      setSeeding(true)
      const { added, protocolsUpdated } = await procedureTypesApi.initializeDefaults()
      // Both counts, because they are independent answers: « 0 ajoutés, 34 protocoles mis à jour » is the
      // normal result on a clinic that already has the starter menu, and reporting only `added` announced
      // « Aucun nouvel acte à ajouter » on a run that had just given 34 protocols their délais.
      const done = [
        added > 0 ? `${added} acte(s) ajouté(s)` : null,
        protocolsUpdated > 0 ? `${protocolsUpdated} protocole(s) mis à jour` : null,
      ].filter(Boolean)
      if (done.length > 0) {
        toast.success(done.join(" · "))
      } else {
        toast.info("Aucun nouvel acte à ajouter.")
      }
      await loadProcedures() // Reload the list in place.
    } catch (err) {
      showErrorToast(err, "Échec du chargement des actes courants.")
    } finally {
      setSeeding(false)
    }
  }

  const confirmDelete = async () => {
    if (!procedureToDelete) return

    try {
      setDeleting(true)
      const { archived, futureAppointments, planLines } = await procedureTypesApi.delete(procedureToDelete.id)
      await loadProcedures() // Reload list
      setDeleteDialogOpen(false)
      /*
       * ⚠️ The outcome is STATED. Neither branch said anything before, so the only text that changed on screen was
       * the pager's « 1–20 sur 20 » — an archive and a permanent delete looked identical, which is what made the
       * dialog's (now corrected) wrong promise dangerous rather than merely sloppy.
       */
      if (archived) {
        // I4: name what kept it — a devis line keeps it alive too, and the dialog used to mention visits only.
        const uses = [
          futureAppointments > 0 ? `${futureAppointments} rendez-vous à venir` : null,
          planLines > 0 ? `${planLines} ligne${planLines > 1 ? "s" : ""} de devis` : null,
        ].filter(Boolean).join(" et ")
        toast.success("Acte archivé", {
          description: `${quoteFr(procedureToDelete.name)} est utilisé par ${uses || "un rendez-vous ou un devis"} : il a été archivé plutôt que supprimé, et rien n'est modifié. « Afficher les archivés » permet de le réactiver.`,
          duration: 8000,
        })
      } else {
        toast.success("Acte supprimé", {
          description: `${quoteFr(procedureToDelete.name)} a été supprimé définitivement. Les fiches de soins déjà enregistrées ne changent pas.`,
        })
      }
      setProcedureToDelete(null)
    } catch (err) {
      showErrorToast(err, "Échec de la suppression du type d'acte.")
    } finally {
      setDeleting(false)
    }
  }

  if (loading) {
    return (
      <Card>
        <CardContent className="p-6">
          <p className="text-center text-muted-foreground">Chargement des types d'actes…</p>
        </CardContent>
      </Card>
    )
  }

  return (
    <>
      <Card>
        <CardHeader>
          {/* `flex-wrap`, and the buttons stack below `sm:`. The row held « Charger les actes courants » and
              « Ajouter un type d'acte » — ~380px of button next to the title — with no wrap, so on a phone
              they ran straight out of the card. Splitting a 288px row between them would leave ~140px each,
              which is narrower than either label, so they take a full row apiece instead. */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <CardTitle className="flex min-w-0 items-center gap-2">
              <Stethoscope className="h-5 w-5 shrink-0" />
              Types d'actes
              <Badge variant="secondary" className="ml-2">
                {pageInfo.totalCount} {pageInfo.totalCount === 1 ? "type" : "types"}
              </Badge>
            </CardTitle>
            {canEdit && (
              <div className="flex w-full flex-col gap-2 sm:w-auto sm:flex-row sm:items-center">
                <Button
                  onClick={handleLoadDefaults}
                  variant="outline"
                  size="sm"
                  className="w-full gap-2 sm:w-auto"
                  disabled={seeding}
                >
                  {seeding ? <Loader2 className="h-4 w-4 animate-spin" /> : <ListPlus className="h-4 w-4" />}
                  {seeding ? "Chargement…" : "Charger les actes courants"}
                </Button>
                <Button onClick={onAdd} size="sm" className="w-full gap-2 sm:w-auto">
                  <Plus className="h-4 w-4" />
                  Ajouter un type d'acte
                </Button>
              </div>
            )}
          </div>
        </CardHeader>
        <CardContent>
          {/* The shared primitive, on the theme's own destructive family — this was one of the ~18 places that
              copied `border-red-200 bg-red-50 … dark:` by hand and therefore maintained dark mode itself. The
              action turns a dead end into a retry: without it the only way out of a failed read is a browser
              reload, which a non-technical user on an installed PWA has no gesture for. */}
          <FormErrorBanner
            className="mb-4"
            message={error}
            action={{ label: "Réessayer", onClick: () => setReloadToken((t) => t + 1) }}
          />
          {/* Stacks below `sm:` — a 288px card cannot hold a search box and a ~200px Select side by side. */}
          <div className="mb-4 flex flex-col gap-2 sm:flex-row sm:items-center">
            <div className="min-w-0 flex-1">
              <Label htmlFor="procedure-types-search" className="sr-only">
                Rechercher un type d&apos;acte
              </Label>
              <Input
                id="procedure-types-search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Rechercher un type d&apos;acte (nom, catégorie, description)…"
              />
            </div>
            <div className="sm:w-56">
              <Label htmlFor="procedure-types-category" className="sr-only">
                Filtrer par catégorie
              </Label>
              <Select value={category} onValueChange={setCategory}>
                <SelectTrigger id="procedure-types-category" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={ALL_CATEGORIES}>Toutes les catégories</SelectItem>
                  {categoryOptions.map((option) => (
                    <SelectItem key={option} value={option}>
                      {option}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="sm:w-52">
              <Label htmlFor="procedure-types-archived" className="sr-only">
                Actes archivés
              </Label>
              <Select value={showArchived ? "all" : "active"} onValueChange={(v) => setShowArchived(v === "all")}>
                <SelectTrigger id="procedure-types-archived" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="active">Actes actifs</SelectItem>
                  <SelectItem value="all">Afficher les archivés</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>
          {/* No `overflow-x-auto` here: `ui/table.tsx` already wraps its own table in one, so this was a second
              horizontal scroller nested around the first — the wrapper now carries only the refetch dimming. */}
          <div className={refreshing ? "opacity-60 transition-opacity" : undefined}>
            {/* The colour column is decoration, not data — it becomes the card's accent bar rather than a
                field labelled « Couleur » whose value is a swatch. */}
            <CardList
              className={CARDS_ONLY_LG}
              ariaLabel="Types de procédures"
              items={procedures}
              getKey={(p) => p.id}
              title={(p) => p.name}
              subtitle={(p) => p.description}
              accent={(p) => p.colorHex}
              // The discipline goes in the status slot, not a field: on a phone it is the fastest way to tell two
              // similarly-named acts apart, and it belongs at the top of the card with the name rather than
              // fourth in a list of values. `CardList` drops an empty status, so an unfiled act shows nothing.
              status={(p) =>
                !p.isActive ? (
                  <Badge variant="outline" className="text-xs">Archivé</Badge>
                ) : p.category ? (
                  // ⚠️ `min(10rem, 100%)` and not a bare `max-w-[10rem]`: a category is clinic-authored, the
                  // badge is `shrink-0`, and at 320 px the card gives this row ~149 px — so a flat 160 px cap
                  // painted « Chirurgie/Extraction » out through the card's right edge. The 10rem cap is still
                  // what limits it on a wide screen.
                  <Badge variant="secondary" className="max-w-[min(10rem,100%)] truncate text-xs">
                    {p.category}
                  </Badge>
                ) : null
              }
              // ⚠️ `underTitle`, never `subtitle`: that slot renders a `<p class="line-clamp-2">`, so a block
              // inside it is invalid HTML (the browser closes the paragraph early) and a third line is silently
              // clipped. `card-list.tsx` documents the pair.
              underTitle={(p) => (
                <ProcedureStepsCell
                  procedureType={p}
                  onEdit={canEdit ? setStepsTarget : undefined}
                  className="mt-1.5"
                />
              )}
              fields={(p) => [
                { label: "Durée", value: `${p.defaultDurationMinutes} min` },
                {
                  label: "Prix",
                  // ⚠️ `!= null` only. `> 0` hid a real 0,000 DT behind the same « — » an UNPRICED act shows, so a
                  // free follow-up and an act nobody has priced were indistinguishable — and combined with the
                  // clear-the-cost defect that is exactly how an admin concluded a price had been cleared.
                  value: p.defaultCost != null ? formatDT(p.defaultCost) : null,
                },
              ]}
              actions={
                canEdit
                  ? (p) => (
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <Button variant="ghost" size="icon" aria-label={`Actions pour ${p.name}`}>
                            <MoreHorizontal className="h-4 w-4" />
                          </Button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end">
                          <DropdownMenuItem onSelect={() => onEdit(p)}>Modifier</DropdownMenuItem>
                          <DropdownMenuItem onSelect={() => setStepsTarget(p)}>Séances</DropdownMenuItem>
                          {p.isActive ? (
                            <DropdownMenuItem
                              className="text-destructive focus:text-destructive"
                              onSelect={() => handleDelete(p)}
                            >
                              Supprimer
                            </DropdownMenuItem>
                          ) : (
                            <DropdownMenuItem
                              disabled={reactivating === p.id}
                              onSelect={() => void reactivate(p)}
                            >
                              Réactiver
                            </DropdownMenuItem>
                          )}
                        </DropdownMenuContent>
                      </DropdownMenu>
                    )
                  : undefined
              }
              empty={renderEmpty("compact")}
            />
            <Table containerClassName={TABLE_ONLY_LG}>
              <TableHeader>
                <TableRow>
                  {/* `w-px` on every column but the name: each hugs its own content and the name column — the act
                      and its séance strip — takes what is left, so the séances are as wide as the card allows. */}
                  <TableHead className="w-px">Couleur</TableHead>
                  <TableHead>Nom de l'acte</TableHead>
                  <TableHead className="w-px">Catégorie</TableHead>
                  <TableHead className="w-px">Durée</TableHead>
                  <TableHead className="w-px">Prix par défaut</TableHead>
                  {/*
                    ⚠️ « Description » and « Consommables » were columns here and are not any more, on the
                    owner's call: both were empty on nearly every row (a dash), and together they cost 217 px of
                    a table that overflowed its scrollport by 287 px at 1400 px — so what they actually bought
                    was pushing « Actions » out of view (§ 1). The description is still edited and read in the
                    act's own form.

                    ⚠️ « Consommables » is now gone from the ROW too — both entry points, the desktop button and
                    the card menu — on the owner's call that the cabinet will never keep a per-act material
                    list. This is a withdrawn feature, not a § 0 space trade: `procedure-type-materials-dialog.tsx`,
                    `procedureTypesApi.setMaterials` and `PUT /procedure-types/{id}/materials` are all untouched,
                    so restoring it is re-adding the two controls and the dialog mount. Stock deduction on a
                    fiche is server-side and never read this table.
                  */}
                  {/* Dropped for a read-only role: the cells below are behind `canEdit`, so a secretary got a
                      column headed « Actions » with 76 px of empty cell on every row. The card tree already
                      rendered no menu at all — the two trees simply disagreed. */}
                  {canEdit && <TableHead className="w-px text-right">Actions</TableHead>}
                </TableRow>
              </TableHeader>
              <TableBody>
                {procedures.length === 0 ? (
                  <TableRow>
                    {/* Follows the header count, which is one shorter for a read-only role. */}
                    <TableCell colSpan={canEdit ? 6 : 5}>{renderEmpty("default")}</TableCell>
                  </TableRow>
                ) : (
                  procedures.map((procedure) => (
                    <TableRow key={procedure.id}>
                      <TableCell>
                        <div className="flex items-center gap-3">
                          {/* Color circle indicator */}
                          <div
                            className="h-6 w-6 rounded-full border-2 border-border"
                            style={{ backgroundColor: procedure.colorHex }}
                            title={procedure.colorHex}
                          />
                          {/* Preview badge */}
                          <Badge
                            variant="outline"
                            className="border-2"
                            style={{
                              borderColor: procedure.colorHex,
                              color: procedure.colorHex,
                              backgroundColor: `${procedure.colorHex}10`,
                            }}
                          >
                            Aperçu
                          </Badge>
                        </div>
                      </TableCell>
                      <TableCell className="font-medium text-foreground">
                        {procedure.name}
                        {!procedure.isActive && (
                          <Badge variant="outline" className="ml-2 text-xs font-normal">
                            Archivé
                          </Badge>
                        )}
                        {/*
                          The act's protocol, under its own name — the same place and the same reading as
                          `SeanceStrip` gives it everywhere else, so the dentist recognises it in both. It stays
                          HERE rather than taking a column of its own: this table is already eight wide at the
                          `lg:` hinge, and the ninth column is what starts pushing « Actions » out of the
                          scrollport (§ 1).

                          ⚠️ It used to be `steps.map(s => s.label).join(" · ")` in muted 11 px — a grey run-on
                          sentence that read as a DESCRIPTION of the act, carried neither the count nor the
                          durations nor the order, and offered nothing to press. A dentist had no reason to think
                          the protocol was theirs, and the only way to it was « Modifier » then scrolling past
                          the cost and the category. `ProcedureStepsCell` is that fix: a count, the chair time,
                          every séance on the one strip, and — for an admin — « Modifier les séances ».
                        */}
                        <ProcedureStepsCell
                          procedureType={procedure}
                          onEdit={canEdit ? setStepsTarget : undefined}
                          className="mt-1 font-normal"
                        />
                      </TableCell>
                      {/* Rows arrive ordered by catégorie then nom, so the badges read as blocks down the column
                          without needing section headings — which a *paged* list cannot honestly draw anyway
                          (a discipline straddling a page boundary would print its heading twice). */}
                      <TableCell>
                        {procedure.category ? (
                          <Badge variant="secondary" className="text-xs font-normal">
                            {procedure.category}
                          </Badge>
                        ) : (
                          <span className="text-muted-foreground">-</span>
                        )}
                      </TableCell>
                      {/* `whitespace-nowrap`: « 60 min » and « 200,000 DT » are one value each, never two lines. */}
                      <TableCell className="whitespace-nowrap">
                        <div className="flex items-center gap-2 text-muted-foreground">
                          <Clock className="h-4 w-4" />
                          <span>{procedure.defaultDurationMinutes} min</span>
                        </div>
                      </TableCell>
                      <TableCell className="whitespace-nowrap">
                        {/* `!= null` only — see the card field above. */}
                        {procedure.defaultCost != null ? (
                          <div className="flex items-center gap-2 text-muted-foreground">
                            <Coins className="h-4 w-4" />
                            <span>{formatDT(procedure.defaultCost)}</span>
                          </div>
                        ) : (
                          <span className="text-muted-foreground">-</span>
                        )}
                      </TableCell>

                      {canEdit && (
                      <TableCell className="text-right">
                        {(
                          /*
                            ⚠️ Stacked, not side by side: the two labelled buttons were ~200 px of `shrink-0` in a
                            row, which pushed « Supprimer » past the card's edge at 1440 px (a grey « S… » after each
                            bin). Stacked they cost the width of one. `coarse:h-11` grows each box rather than
                            leaning on `.touch-target`, whose overlays would overlap 4 px apart and let « Supprimer »
                            steal a tap aimed at « Modifier ».
                          */
                          <div className="ms-auto flex w-fit flex-col items-stretch gap-1">
                            <Button
                              variant="ghost"
                              size="sm"
                              onClick={() => onEdit(procedure)}
                              className="h-8 justify-start gap-1 coarse:h-11"
                            >
                              <Pencil className="h-3 w-3" />
                              Modifier
                            </Button>
                            {procedure.isActive ? (
                              <Button
                                variant="ghost"
                                size="sm"
                                onClick={() => handleDelete(procedure)}
                                className="h-8 justify-start gap-1 text-destructive hover:text-destructive coarse:h-11"
                              >
                                <Trash2 className="h-3 w-3" />
                                Supprimer
                              </Button>
                            ) : (
                              <Button
                                variant="ghost"
                                size="sm"
                                onClick={() => void reactivate(procedure)}
                                disabled={reactivating === procedure.id}
                                className="h-8 justify-start gap-1 coarse:h-11"
                              >
                                <RotateCcw className="h-3 w-3" />
                                Réactiver
                              </Button>
                            )}
                          </div>
                        )}
                      </TableCell>
                      )}
                    </TableRow>
                  ))
                )}
              </TableBody>
            </Table>
            <DataTablePagination
              page={pageInfo}
              onPageChange={setPage}
              onPageSizeChange={setPageSize}
              loading={refreshing}
              label={["type d'acte", "types d'actes"]}
            />
          </div>
        </CardContent>
      </Card>

      {/* The act's protocol — « Séances ». */}
      <ProcedureTypeStepsDialog
        procedureType={stepsTarget}
        onOpenChange={(next) => { if (!next) setStepsTarget(null) }}
        onSaved={() => { setStepsTarget(null); void loadProcedures() }}
      />

      {/* Delete Confirmation Dialog */}
      <AlertDialog open={deleteDialogOpen} onOpenChange={setDeleteDialogOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            {/* The title names the object rather than asking « Êtes-vous sûr ? », which is the same sentence
                this app uses to delete a patient. */}
            <AlertDialogTitle>Supprimer ce type d&apos;acte ?</AlertDialogTitle>
            <AlertDialogDescription>
              {/*
                ⚠️ The outcome depends on USAGE, and the client cannot know it — so the dialog states both
                branches instead of predicting one.

                It used to branch on `isActive`, which in this list is always true, so it always promised
                « désactiver … archivé au lieu d'être supprimé » with a « Désactiver » button — while the server
                branches on `IsUsedByFutureAppointments` and hard-DELETEs an act nothing uses. Every unused act was
                therefore permanently deleted by a dialog that had just said it would only be deactivated. Naming
                both outcomes is the only description that is true whichever one happens.
              */}
              Le type d'acte <span className="font-semibold">{procedureToDelete?.name}</span> sera{" "}
              <span className="font-semibold">supprimé définitivement</span> s'il n'est utilisé par aucun
              rendez-vous à venir ni aucun devis. S'il l'est, il sera <span className="font-semibold">archivé</span>{" "}
              à la place et rien n'est modifié ; vous pourrez le réactiver. Les fiches de soins déjà enregistrées ne
              changent pas dans les deux cas.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={deleting}>Annuler</AlertDialogCancel>
            {/* One label, because there is one action. The old pair of ternaries promised the *outcome* the
                client had guessed at, and the guess was wrong for every unused act. */}
            <AlertDialogAction
              onClick={confirmDelete}
              disabled={deleting}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              {deleting ? "Suppression…" : "Supprimer"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  )
}


