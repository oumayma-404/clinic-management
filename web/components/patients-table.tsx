"use client"
import { isClinicMember } from "@/lib/auth/can"

import { useCallback, useEffect, useState } from "react"
import { useRouter } from "next/navigation"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { Users, FileText, Folder, Trash2, Pencil, MoreHorizontal, Plus, SearchX, Archive } from "lucide-react"
import { CardList, CARDS_ONLY_LG, TABLE_ONLY_LG } from "@/components/ui/card-list"
import { WhatsAppAction } from "@/components/suppliers/whatsapp-action"
import { EmptyState } from "@/components/ui/empty-state"
import { EmptyJoke } from "@/components/ui/empty-joke"
import { LoadFailureNotice } from "@/components/ui/load-failure"
import { InitialsAvatar } from "@/components/ui/initials-avatar"
import { ZONES, zoneChipClass } from "@/lib/zones"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { toast } from "sonner"
import { patientsApi } from "@/lib/api/patients"
import { dentalRecordsApi } from "@/lib/api/dental-records"
import { invoicesApi } from "@/lib/api/invoices"
import type { PatientDto, DentalRecordDto, PatientDeletionCheckDto } from "@/lib/api/types"
import { noteFiguresByFiche, type BilledNoteFigures } from "@/lib/fiche-note-figures"
import { getErrorMessage, showErrorToast } from "@/lib/errors"
import { EditPatientDialog } from "@/components/edit-patient-dialog"
import { PatientSummaryModal } from "@/components/patient-summary-modal"
import { useSession } from "@/lib/auth/session"
import { formatDate, formatPatientNumber, patientNumberOf } from "@/lib/format"
import { DataTablePagination } from "@/components/ui/data-table-pagination"
import { usePagedList } from "@/lib/hooks/use-paged-list"
import { quoteFr } from "@/lib/format"

interface PatientsTableProps {
  searchQuery: string
  /**
   * Include archived patients in the list. WIDENS the read rather than narrowing it, which is why the row for an
   * archived patient carries a badge — otherwise the two kinds are indistinguishable once mixed.
   */
  showArchived?: boolean
  /**
   * Only the fiches the Google Calendar import conjured and nobody has confirmed (`calendar-import-review` AC-13).
   * Server-side, like the two above — over a page it would mean « those of these 25 ».
   */
  showPendingReviewOnly?: boolean
  /**
   * Inclusive registration-date bounds (`yyyy-MM-dd`), applied server-side. Set by the dashboard's « Nouveaux
   * patients » drill-through so the list shows exactly the patients that KPI counted.
   */
  createdFrom?: string
  createdTo?: string
  /** The page's « Date de création » filter, as Tunisian days (`yyyy-MM-dd`) — resolved by the server. */
  createdFromDay?: string
  createdToDay?: string
  /**
   * Opens the create-patient dialog — the **invite** half of the empty state.
   *
   * <p>The page owns that dialog, so the table cannot open it on its own; passing the callback down is what lets
   * « Aucun patient enregistré » carry the action that resolves it instead of being a dead sentence. Optional, so
   * a surface that embeds this table without a create flow simply gets no button.</p>
   */
  onCreatePatient?: () => void
  /** Clears search + the date window, for the « nothing matching » empty state. Same reason it is a prop. */
  onClearFilters?: () => void
  /**
   * Bumped by the page when a colleague's change arrives over realtime — a **refetch**, never a remount.
   *
   * ⚠️ The page used to pass this as `key`, which is the whole defect: a peer editing <i>any other patient</i>
   * re-keyed this component, so the « Modifier » dialog it owns UNMOUNTED rather than closing — `useDirtyGuard`
   * never fired, and whatever was half-typed was gone with no prompt and nothing to say it had happened. This
   * table already re-fetches its own page on demand; the signal only ever needed to reach that, not React's
   * reconciler.
   */
  reloadKey?: number
}

/**
 * Column widths the loading skeleton mirrors, in the table's own order — N°, Nom, Date de naissance, Téléphone,
 * Email, Statut, Actions. Kept beside the table so the two cannot drift into different shapes; the N° bar follows
 * its column's `xl` breakpoint.
 */
const PATIENT_COLUMN_WIDTHS = [
  "hidden w-[5%] xl:block", "w-[21%]", "w-[15%]", "w-[15%]", "w-[21%]", "w-[13%]", "w-[10%]",
] as const

/** The « N° » column shows from `xl`; below it the number rides on the Nom cell's second line. */
const NUMBER_COLUMN = "hidden xl:table-cell"

export function PatientsTable({
  searchQuery,
  showArchived = false,
  showPendingReviewOnly = false,
  createdFrom,
  createdTo,
  createdFromDay,
  createdToDay,
  onCreatePatient,
  onClearFilters,
  reloadKey,
}: PatientsTableProps) {
  const router = useRouter()
  // Bumped to refetch the current page after a mutation (edit / archive / delete). The list is server-paged, so
  // patching a row in place is no longer right: an edit can change the patient's name and therefore which page
  // they belong on, and a delete changes the total the pager renders.
  const [refreshKey, setRefreshKey] = useState(0)
  const [editDialogOpen, setEditDialogOpen] = useState(false)
  const [selectedPatient, setSelectedPatient] = useState<PatientDto | null>(null)
  const [summaryModalOpen, setSummaryModalOpen] = useState(false)
  const [summaryPatient, setSummaryPatient] = useState<PatientDto | null>(null)
  const [summaryDentalRecords, setSummaryDentalRecords] = useState<DentalRecordDto[]>([])
  const [summaryNoteFigures, setSummaryNoteFigures] = useState<Map<string, BilledNoteFigures | null>>(new Map())
  const [patientToDelete, setPatientToDelete] = useState<PatientDto | null>(null)
  const [deleting, setDeleting] = useState(false)
  // The pre-check runs when the dialog OPENS, so the user learns what blocks the deletion before clicking
  // rather than after. Null while it is still loading.
  const [deletionCheck, setDeletionCheck] = useState<PatientDeletionCheckDto | null>(null)
  const [checkFailed, setCheckFailed] = useState(false)
  // Delete is admin-gated (finding #15) — matches the app's admin-only destructive-action convention.
  const { user } = useSession()
  const canDelete = isClinicMember(user?.role)

  // Ask the server what blocks this patient as soon as the dialog opens.
  useEffect(() => {
    if (!patientToDelete) {
      setDeletionCheck(null)
      setCheckFailed(false)
      return
    }

    let active = true
    setCheckFailed(false)
    patientsApi
      .deletionCheck(patientToDelete.id)
      .then((check) => { if (active) setDeletionCheck(check) })
      // A failed pre-check must not block the action: fall back to letting the user try, and let the
      // command's own refusal be the authority.
      .catch(() => { if (active) setCheckFailed(true) })

    return () => { active = false }
  }, [patientToDelete])

  const handleConfirmDelete = async () => {
    if (!patientToDelete) return
    try {
      setDeleting(true)
      await patientsApi.delete(patientToDelete.id)
      refreshList()
      toast.success(`Patient ${quoteFr(`${patientToDelete.firstName} ${patientToDelete.lastName}`)} supprimé`)
      setPatientToDelete(null)
    } catch (err) {
      showErrorToast(err, "Échec de la suppression du patient")
    } finally {
      setDeleting(false)
    }
  }

  /**
   * The other half of « Archiver ». `patientsApi.unarchive` existed and was called from exactly one place — the
   * patient's own page — which an archived patient's row could not reach, because the row was not in any list.
   *
   * ⚠️ A restored patient does NOT leave this list the way an archived one does: « Avec les archivés » widens the
   * read, so the row stays and simply loses its badge. Toasting « retiré de la liste » here would be false.
   */
  const handleUnarchive = async (patient: PatientDto) => {
    try {
      await patientsApi.unarchive(patient.id)
      toast.success(`Patient ${quoteFr(getPatientName(patient))} restauré`)
      refreshList()
    } catch (err) {
      showErrorToast(err, "Échec de la restauration du patient")
    }
  }

  /** The one place an archived row is marked, so the two trees cannot disagree about what archived looks like. */
  const archivedBadge = (patient: PatientDto) =>
    patient.isArchived ? (
      <Badge variant="secondary" className="gap-1">
        <Archive className="h-3 w-3" />
        Archivé
      </Badge>
    ) : null

  const handleArchive = async () => {
    if (!patientToDelete) return
    try {
      setDeleting(true)
      await patientsApi.archive(patientToDelete.id)
      // Archived patients leave the list — the list read excludes them.
      refreshList()
      toast.success(`Patient ${quoteFr(`${patientToDelete.firstName} ${patientToDelete.lastName}`)} archivé`)
      setPatientToDelete(null)
    } catch (err) {
      showErrorToast(err, "Échec de l'archivage du patient")
    } finally {
      setDeleting(false)
    }
  }

  // Search, the flag filter, the date window, the ordering and the page are ALL server-side now. The flag filter
  // in particular used to be a `.filter()` over the fetched array, which was only ever equivalent because the
  // fetch returned every patient in the clinic; over a page it would hide flagged patients on other pages and
  // badge a count of "the flagged ones among these 25".
  const fetchPage = useCallback(
    ({ page, pageSize, search }: { page: number; pageSize: number; search?: string }) =>
      patientsApi.listPaged({
        page,
        pageSize,
        search,
        includeArchived: showArchived || undefined,
        pendingCalendarReviewOnly: showPendingReviewOnly || undefined,
        createdFrom,
        createdTo,
        createdFromDay,
        createdToDay,
        // Le dernier patient enregistré en premier — la fiche qu'on vient de créer est en haut de la liste
        // plutôt que quelque part sous Z. Ce tri est demandé ICI seulement : la recherche de l'en-tête et le
        // sélecteur de patients du rendez-vous lisent le même endpoint et gardent l'ordre alphabétique.
        sort: 'RecentlyAdded',
      }),
    [showArchived, showPendingReviewOnly, createdFrom, createdTo, createdFromDay, createdToDay],
  )

  const {
    items: patients,
    page: pageInfo,
    loading,
    refreshing,
    error,
    setPage,
    setPageSize,
    isSearching,
  } = usePagedList<PatientDto>({
    fetchPage,
    search: searchQuery,
    // Ticking « signalés » or arriving on a date-bounded drill-through returns to page 1 (AC-22).
    filters: [showArchived, showPendingReviewOnly, createdFrom, createdTo, createdFromDay, createdToDay],
    // Both signals in one key: this table's own mutations and the page's realtime nudge. A refetch either way.
    refreshKey: `${reloadKey ?? 0}:${refreshKey}`,
  })

  const refreshList = () => setRefreshKey((key) => key + 1)

  // Calculate age from date of birth
  const calculateAge = (dob: string | null | undefined) => {
    if (!dob) return null
    try {
      const birthDate = new Date(dob)
      const today = new Date()
      let age = today.getFullYear() - birthDate.getFullYear()
      const monthDiff = today.getMonth() - birthDate.getMonth()
      if (monthDiff < 0 || (monthDiff === 0 && today.getDate() < birthDate.getDate())) {
        age--
      }
      return age
    } catch {
      return null
    }
  }

  const handleRowClick = (patient: PatientDto, e: React.MouseEvent) => {
    // Check if click was on a link or button (let those handle navigation)
    const target = e.target as HTMLElement
    if (target.closest('a') || target.closest('button')) {
      return
    }
    
    // Navigate to patient details page on row click
    router.push(`/patients/${patient.id}`)
  }

  // AC-P3.22 — the missing caller. `editDialogOpen`/`selectedPatient` existed and the dialog was mounted;
  // nothing ever set them, so the patients list had no edit action at all.
  const handleEdit = (patient: PatientDto) => {
    setSelectedPatient(patient)
    setEditDialogOpen(true)
  }

  // AC-P3.23 — refresh the edited ROW, not the page. The dialog hands back the saved patient, so the row is
  // replaced in place; only if that is somehow missing do we fall back to re-reading the list.
  // Refetches instead of patching the row in place (which is what it did before paging). An edit can change the
  // surname the list is ordered by, so the saved patient may not belong on this page any more — replacing the row
  // would leave it visibly out of order until the next load.
  const handleEditSuccess = () => {
    setEditDialogOpen(false)
    refreshList()
  }

  const handleOpenSummary = async (patient: PatientDto) => {
    setSummaryPatient(patient)
    setSummaryNoteFigures(new Map())
    try {
      // The notes are read beside the fiches: a payment on a note never updates its fiche. A failed read of
      // them (null) falls back to the fiches' own figures — what this summary showed before — never to « no note ».
      const [records, invoices] = await Promise.all([
        dentalRecordsApi.list(patient.id),
        invoicesApi.list({ patientId: patient.id }).then(
          (list) => list,
          () => null,
        ),
      ])
      setSummaryDentalRecords(records)
      if (invoices) setSummaryNoteFigures(noteFiguresByFiche(invoices))
      setSummaryModalOpen(true)
    } catch (err) {
      // Still open the modal — the patient's own details are worth showing — but say the records are
      // missing rather than presenting an empty record list as though the patient had none (AC-P3.33).
      showErrorToast(err, "Les fiches de soins de ce patient n'ont pas pu être chargées.")
      setSummaryDentalRecords([])
      setSummaryModalOpen(true)
    }
  }

  const getPatientName = (patient: PatientDto) => {
    return `${patient.firstName} ${patient.lastName}`.trim()
  }

  /**
   * Is the list empty because the clinic has no patients, or because a filter excluded them all? They are
   * different facts and `EmptyState` exists to keep them apart.
   *
   * <p>All three narrowing controls count, not just the search box: the flag chip and the dashboard's
   * registration-date drill-through can each empty the list, and offering « Ajouter un patient » there invites a
   * duplicate of a patient who is sitting one filter away.</p>
   */
  const isFiltered =
    isSearching || showPendingReviewOnly || Boolean(createdFrom || createdTo || createdFromDay || createdToDay)

  const emptyState = error ? null : (
    <EmptyState
      size="compact"
      // The patient file is the « Quotidien » zone (`lib/zones.ts` maps `/patients` there), so even the
      // nothing-here screen carries the hue the rail is highlighting.
      chipClassName={zoneChipClass(ZONES.daily)}
      icon={isFiltered ? SearchX : Users}
      title={
        isSearching
          ? `Aucun résultat pour ${quoteFr(searchQuery.trim())}`
          : showPendingReviewOnly
            ? "Aucun patient à compléter"
            : isFiltered
              ? "Aucun patient sur cette période"
              : "Aucun patient enregistré"
      }
      joke={isFiltered ? undefined : <EmptyJoke surface="firstPatients" />}
      description={
        isFiltered
          ? undefined
          : "Créez le premier dossier du cabinet : identité, coordonnées et antécédents."
      }
      /*
        ⚠️ No « Ajouter » on a filtered-empty list, ever. The patient may well exist and the search simply
        mistyped — « Ben Salh » finds nothing and the record is under « Ben Salah » — so an add button here is an
        invitation to create the duplicate. See the same rule stated in `ui/empty-state.tsx`.
      */
      action={
        !isFiltered && onCreatePatient ? (
          // The « Première fiche » guide's sign of an empty cabinet: drawn only once the list has loaded empty.
          <Button onClick={onCreatePatient} className="gap-2" data-guide="patients-empty">
            <Plus className="h-4 w-4" />
            Ajouter un patient
          </Button>
        ) : undefined
      }
      secondaryAction={
        isFiltered && onClearFilters ? (
          <Button variant="outline" onClick={onClearFilters}>
            {isSearching ? "Effacer la recherche" : "Effacer les filtres"}
          </Button>
        ) : undefined
      }
    />
  )

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Users className="h-5 w-5" />
          Dossiers patients
          {/* ⚠️ No count while the first read is in flight. `pageInfo.totalCount` starts at 0, so the badge used
              to assert « 0 patients » beside the loading skeleton for as long as the fetch took — a real number,
              confidently wrong, on the screen that answers « do we have a file for this person? ». The skeleton
              already says « loading »; a figure that is not known yet is better absent than invented. */}
          {!loading && !error && (
            <Badge variant="secondary" className="ml-auto">
              {pageInfo.totalCount} {pageInfo.totalCount === 1 ? "patient" : "patients"}
            </Badge>
          )}
        </CardTitle>
      </CardHeader>
      <CardContent>
        {/*
          Band C — the app's one failed-read treatment, with a retry, replacing a hand-rolled `bg-red-50 …
          dark:bg-red-950` block that carried no way out. It is not enough on its own: the count badge and the
          empty state below are gated on `error` too, or the screen still asserts « 0 patients » and « Aucun
          patient enregistré » over a server that simply did not answer.
        */}
        {error && (
          <LoadFailureNotice
            className="mb-4"
            message="La liste des patients n'a pas pu être chargée."
            detail="Ni le nombre de dossiers ni leur absence ne peuvent être affirmés tant qu'elle n'est pas lue."
            onRetry={refreshList}
          />
        )}
        {/* `refreshing` dims the rows already on screen instead of blanking them, so a debounced search does not
            strobe the table between keystrokes. */}
        <div className={refreshing ? "opacity-60 transition-opacity" : undefined}>
          {/*
            ⚠️ The table skeleton is `TABLE_ONLY_LG`, and the card list does its OWN loading state.

            This branch used to short-circuit above `<CardList>` entirely, so a phone waited on six grey slivers
            in a shape it never renders and then watched the region turn into a stack of cards — the page changed
            shape the moment the data landed, which is the one thing a skeleton exists to prevent. `CardList`
            already ships `loading`/`skeletonRows` for exactly this, so each width now stands in for itself.

            AC-P3.35/3.36 — the desktop half keeps its column-shaped skeleton (`animate-pulse rounded bg-muted`,
            announced once via aria-label rather than per cell), mirroring `PATIENT_COLUMN_WIDTHS`.
          */}
          {loading && (
            <div className={`${TABLE_ONLY_LG} space-y-3`} role="status" aria-label="Chargement des patients">
              <div className="flex gap-4 border-b pb-3">
                {PATIENT_COLUMN_WIDTHS.map((width, i) => (
                  <div key={i} className={`h-4 animate-pulse rounded bg-muted ${width}`} />
                ))}
              </div>
              {Array.from({ length: 6 }).map((_, row) => (
                <div key={row} className="flex items-center gap-4">
                  {PATIENT_COLUMN_WIDTHS.map((width, i) => (
                    <div key={i} className={`h-5 animate-pulse rounded bg-muted ${width}`} />
                  ))}
                </div>
              ))}
            </div>
          )}
          {/*
            Four unlabelled icon buttons become one menu below `md:` (AC-15). ⚠️ « Non renseigné » is NOT
            carried over: AC-17 omits an absent field rather than printing a placeholder for it — on a phone a
            line that says "there is nothing here" costs the same space as one that says something.
          */}
          {/* « Me guider » (« Première fiche de soins ») lights the list while it holds a patient. */}
          <div className={CARDS_ONLY_LG} data-guide={patients.length > 0 ? "patients-list" : undefined}>
          <CardList
            ariaLabel="Patients"
            loading={loading}
            skeletonRows={6}
            items={patients}
            getKey={(p) => p.id}
            title={(p) => getPatientName(p)}
            subtitle={(p) => {
              const age = calculateAge(p.dateOfBirth)
              // « âge inconnu » rather than nothing: an absent line reads as a rendering gap, while the patient
              // genuinely has no date of birth on file (AC-18).
              return [formatPatientNumber(p.number), age !== null ? `${age} ans` : "âge inconnu"]
                .filter(Boolean)
                .join(" · ")
            }}
            status={(p) => (p.isArchived ? archivedBadge(p) : null)}
            /*
              Tapping the card opens the patient's FULL record, the same destination the desktop row click has
              always had (`handleRowClick` → `/patients/{id}`). It used to open the résumé modal instead, so
              the identical gesture led somewhere different depending on the width of the screen — and the
              phone got the read-only summary, which is the lesser of the two: the full page is the one that
              holds the fiches, the odontogramme, the documents, the factures and the devis.

              `href` rather than `onSelect` so the card is a real link: long-press, « ouvrir dans un nouvel
              onglet » and middle-click all behave. « Voir le résumé » stays in the ⋯ menu below, so nothing
              is lost — and the desktop keeps its own résumé icon button.
            */
            href={(p) => `/patients/${p.id}`}
            fields={(p) => [
              { label: "Téléphone", value: p.phoneNumber },
              { label: "Email", value: p.email },
              { label: "Naissance", value: formatDate(p.dateOfBirth) },
            ]}
            actions={(p) => (
              // Visible on the card, never inside the « ⋯ » menu — the fournisseurs rule: contacting the person
              // is the reason you opened the list, and the phone is where it gets used.
              <div className="flex items-center gap-1">
                <WhatsAppAction
                  phoneE164={p.phoneE164}
                  contactName={getPatientName(p)}
                  onAddNumber={() => handleEdit(p)}
                />
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button
                      variant="ghost"
                      size="icon"
                      className="coarse:size-11"
                      aria-label={`Actions pour ${getPatientName(p)}`}
                    >
                      <MoreHorizontal className="h-4 w-4" />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end">
                    <DropdownMenuItem onSelect={() => handleOpenSummary(p)}>Voir le résumé</DropdownMenuItem>
                    <DropdownMenuItem onSelect={() => handleEdit(p)}>Modifier</DropdownMenuItem>
                    <DropdownMenuItem onSelect={() => router.push(`/patients/${p.id}/files`)}>
                      Fichiers
                    </DropdownMenuItem>
                    {p.isArchived && (
                      <DropdownMenuItem onSelect={() => handleUnarchive(p)}>Restaurer</DropdownMenuItem>
                    )}
                    {canDelete && (
                      <DropdownMenuItem
                        className="text-destructive focus:text-destructive"
                        onSelect={() => setPatientToDelete(p)}
                      >
                        Supprimer
                      </DropdownMenuItem>
                    )}
                  </DropdownMenuContent>
                </DropdownMenu>
              </div>
            )}
            empty={emptyState}
          />
          </div>
          {!loading && (
            <>
          <div className={TABLE_ONLY_LG} data-guide={patients.length > 0 ? "patients-list" : undefined}>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className={`${NUMBER_COLUMN} w-0 whitespace-nowrap`}>
                  <span aria-hidden="true">N°</span>
                  <span className="sr-only">Numéro de patient</span>
                </TableHead>
                <TableHead>Nom</TableHead>
                <TableHead>Date de naissance</TableHead>
                <TableHead>Téléphone</TableHead>
                <TableHead>E-mail</TableHead>
                <TableHead>Statut</TableHead>
                <TableHead className="text-right">Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {patients.length === 0 ? (
                <TableRow>
                  {/* `p-0` so the shared `EmptyState` owns its own vertical rhythm instead of being centred
                      inside a fixed `h-24` cell — the two paddings fought and the icon chip was clipped. */}
                  <TableCell colSpan={7} className="p-0">
                    {emptyState}
                  </TableCell>
                </TableRow>
              ) : (
                patients.map((patient) => {
                  const age = calculateAge(patient.dateOfBirth)
                  const number = formatPatientNumber(patient.number)
                  return (
                    <TableRow 
                      key={patient.id} 
                      onClick={(e) => handleRowClick(patient, e)} 
                      className="cursor-pointer hover:bg-muted/50"
                    >
                      <TableCell className={`${NUMBER_COLUMN} whitespace-nowrap tabular-nums text-muted-foreground`}>
                        {patientNumberOf(patient.number) ?? "—"}
                      </TableCell>
                      {/*
                        The initials disc is the row's anchor.

                        ⚠️ **Table tree only, deliberately — the card list does not get one.** This solves a
                        *density* problem: nine columns of grey text with nothing for the eye to land on, so
                        finding a name among twenty-five rows is a read rather than a glance. A card below `md:`
                        has no such problem — its heading is already the boldest thing in its own box — and § 6's
                        card content rule is identity → status → money → date, with no slot for ornament. At
                        320 px a 32 px disc would take width from the patient's name, which is the one thing on
                        that card that must not wrap harder than it already does.

                        It is also NOT `CardList`'s `leading` slot, which renders *above* the stretched-title
                        overlay so that a checkbox stays clickable — an avatar there would punch a dead zone in
                        the middle of a card whose whole job is to be one big tap target.
                      */}
                      <TableCell className="font-medium">
                        <div className="flex items-center gap-2.5">
                          <InitialsAvatar name={getPatientName(patient)} />
                          <div className="min-w-0">
                            <p className="text-foreground">{getPatientName(patient)}</p>
                            <p className="text-xs text-muted-foreground">
                              {number && <span className="tabular-nums xl:hidden">{number} · </span>}
                              {age !== null ? `${age} ans` : "âge inconnu"}
                            </p>
                          </div>
                        </div>
                      </TableCell>
                      <TableCell className="text-muted-foreground">
                        {formatDate(patient.dateOfBirth)}
                      </TableCell>
                      <TableCell className="text-muted-foreground">
                        {patient.phoneNumber || "Non renseigné"}
                      </TableCell>
                      <TableCell className="text-muted-foreground">
                        {patient.email || "Non renseigné"}
                      </TableCell>
                      <TableCell>
                        {patient.isArchived ? (
                          <div className="flex flex-wrap gap-1">{archivedBadge(patient)}</div>
                        ) : (
                          <span className="text-muted-foreground">-</span>
                        )}
                      </TableCell>
                      <TableCell className="text-right">
                        <div className="flex items-center justify-end gap-2">
                          {/* The row itself navigates to the patient, so the link inside must not bubble.
                              `WhatsAppAction` takes no `onClick` — stopping it on a wrapper keeps that shared
                              component free of a concern only this table has. */}
                          <span onClick={(e) => e.stopPropagation()}>
                            <WhatsAppAction
                              phoneE164={patient.phoneE164}
                              contactName={getPatientName(patient)}
                              onAddNumber={() => handleEdit(patient)}
                              className="size-8 coarse:size-11"
                            />
                          </span>
                          <Button
                            variant="ghost"
                            size="sm"
                            className="h-8 w-8 p-0 coarse:size-11"
                            onClick={(e) => {
                              e.stopPropagation()
                              handleOpenSummary(patient)
                            }}
                            title="Voir le résumé du patient"
                            aria-label={`Voir le résumé de ${getPatientName(patient)}`}
                          >
                            <FileText className="h-4 w-4" />
                          </Button>
                          <Button
                            variant="ghost"
                            size="sm"
                            className="h-8 w-8 p-0 coarse:size-11"
                            onClick={(e) => {
                              e.stopPropagation()
                              handleEdit(patient)
                            }}
                            title="Modifier le patient"
                            aria-label={`Modifier ${getPatientName(patient)}`}
                          >
                            <Pencil className="h-4 w-4" />
                          </Button>
                          <Button
                            variant="ghost"
                            size="sm"
                            className="h-8 w-8 p-0 coarse:size-11"
                            onClick={(e) => {
                              e.stopPropagation()
                              router.push(`/patients/${patient.id}/files`)
                            }}
                            title="Voir les fichiers du patient"
                            aria-label={`Voir les fichiers de ${getPatientName(patient)}`}
                          >
                            <Folder className="h-4 w-4" />
                          </Button>
                          {canDelete && (
                            <Button
                              variant="ghost"
                              size="sm"
                              className="h-8 w-8 p-0 text-destructive hover:text-destructive coarse:size-11"
                              onClick={(e) => {
                                e.stopPropagation()
                                setPatientToDelete(patient)
                              }}
                              title="Supprimer le patient"
                              aria-label={`Supprimer ${getPatientName(patient)}`}
                            >
                              <Trash2 className="h-4 w-4" />
                            </Button>
                          )}
                        </div>
                      </TableCell>
                    </TableRow>
                  )
                })
              )}
            </TableBody>
          </Table>
          </div>
          {!error && (
            <DataTablePagination
              page={pageInfo}
              onPageChange={setPage}
              onPageSizeChange={setPageSize}
              loading={refreshing}
              label={["patient", "patients"]}
            />
          )}
            </>
          )}
        </div>
      </CardContent>

      <EditPatientDialog
        open={editDialogOpen}
        onOpenChange={(open) => {
          setEditDialogOpen(open)
          // Drop the selection on close so a later open cannot briefly show the previous patient.
          if (!open) setSelectedPatient(null)
        }}
        patient={selectedPatient}
        onSuccess={handleEditSuccess}
      />

      <PatientSummaryModal
        open={summaryModalOpen}
        onOpenChange={setSummaryModalOpen}
        patient={summaryPatient}
        dentalRecords={summaryDentalRecords}
        noteFigures={summaryNoteFigures}
      />

      <AlertDialog open={!!patientToDelete} onOpenChange={(open) => { if (!open) setPatientToDelete(null) }}>
        <AlertDialogContent>
          {deletionCheck && !deletionCheck.canDelete ? (
            // Blocked: say what is attached, and offer archiving instead of leaving a dead end.
            <>
              <AlertDialogHeader>
                <AlertDialogTitle>Suppression impossible</AlertDialogTitle>
                <AlertDialogDescription>
                  <span className="font-semibold">{deletionCheck.patientName}</span> ne peut pas être supprimé :
                  des données lui sont rattachées. Rien n'a été supprimé.
                </AlertDialogDescription>
              </AlertDialogHeader>

              <ul className="space-y-1 text-sm">
                {deletionCheck.blockers.map((blocker) => (
                  <li key={blocker.kind} className="flex items-center gap-2">
                    <span className="text-muted-foreground">•</span>
                    {blocker.tab ? (
                      <button
                        type="button"
                        className="underline underline-offset-2 hover:text-foreground"
                        onClick={() => router.push(`/patients/${deletionCheck.patientId}?tab=${blocker.tab}`)}
                      >
                        {blocker.count} {blocker.label}
                      </button>
                    ) : (
                      <span>{blocker.count} {blocker.label}</span>
                    )}
                  </li>
                ))}
              </ul>

              <p className="text-sm text-muted-foreground">
                {deletionCheck.canArchive
                  ? "Vous pouvez archiver ce patient : il disparaît des listes et des recherches, sans rien supprimer, et reste restaurable."
                  : deletionCheck.archiveBlockedReason}
              </p>

              <AlertDialogFooter>
                <AlertDialogCancel disabled={deleting}>Fermer</AlertDialogCancel>
                {deletionCheck.canArchive && (
                  <AlertDialogAction
                    onClick={(e) => { e.preventDefault(); handleArchive() }}
                    disabled={deleting}
                  >
                    {deleting ? "Archivage…" : "Archiver"}
                  </AlertDialogAction>
                )}
              </AlertDialogFooter>
            </>
          ) : (
            // Deletable, still checking, or the check itself failed — let the command be the authority.
            <>
              <AlertDialogHeader>
                <AlertDialogTitle>Supprimer ce patient ?</AlertDialogTitle>
                <AlertDialogDescription>
                  Cela supprimera définitivement{" "}
                  <span className="font-semibold">{patientToDelete?.firstName} {patientToDelete?.lastName}</span>.
                  {" "}Cette action est irréversible.
                  {!deletionCheck && !checkFailed && " Vérification des données liées…"}
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel disabled={deleting}>Annuler</AlertDialogCancel>
                <AlertDialogAction
                  onClick={(e) => { e.preventDefault(); handleConfirmDelete() }}
                  disabled={deleting || (!deletionCheck && !checkFailed)}
                  className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
                >
                  {deleting ? "Suppression…" : "Supprimer"}
                </AlertDialogAction>
              </AlertDialogFooter>
            </>
          )}
        </AlertDialogContent>
      </AlertDialog>
    </Card>
  )
}
