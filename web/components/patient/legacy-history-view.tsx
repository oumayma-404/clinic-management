"use client"

import type { ReactNode } from "react"
import { CardList, CARDS_ONLY_LG, TABLE_ONLY_LG } from "@/components/ui/card-list"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import type { PatientLegacyHistoryEntryDto } from "@/lib/api/patient-legacy-history"
import { formatCalendarDay } from "@/lib/format"

type Entry = PatientLegacyHistoryEntryDto

/** One médicament of an old ordonnance — the import wrote each as « NOM (voie) — posologie · note ». */
interface PrescriptionRow {
  id: string
  date: string | null
  medicament: string
  posologie: string
  note: string
}

/** A category shown as its own table: what its two text columns are called. */
interface EntryGroup {
  category: string
  heading: string
  titleLabel: string
  detailsLabel: string
}

const CONSULTATIONS: EntryGroup = {
  category: "Consultation",
  heading: "Consultations",
  titleLabel: "Actes",
  detailsLabel: "Compte rendu",
}

/**
 * Shown after the ordonnances, in this order. Beyond « Radio », these are what an import from OpenDental writes
 * (`features/opendental-migration`); a cabinet with none of them sees exactly what it saw before.
 */
const AFTER_PRESCRIPTIONS: EntryGroup[] = [
  { category: "Radio", heading: "Radios", titleLabel: "Radio", detailsLabel: "Note" },
  { category: "Devis", heading: "Devis", titleLabel: "Devis", detailsLabel: "Actes" },
  { category: "À faire", heading: "À faire", titleLabel: "Acte", detailsLabel: "Note" },
  { category: "Paiement", heading: "Paiements", titleLabel: "Paiement", detailsLabel: "Détails" },
  { category: "Ajustement", heading: "Ajustements", titleLabel: "Ajustement", detailsLabel: "Motif" },
  { category: "Solde", heading: "Solde", titleLabel: "Solde", detailsLabel: "Détails" },
  { category: "Labo", heading: "Labo", titleLabel: "Travail", detailsLabel: "Détails" },
  { category: "Rendez-vous", heading: "Rendez-vous", titleLabel: "Rendez-vous", detailsLabel: "Note" },
  { category: "Communication", heading: "Communications", titleLabel: "Objet", detailsLabel: "Message" },
  { category: "Dents", heading: "Dents", titleLabel: "Dents", detailsLabel: "Détails" },
  { category: "Rappel", heading: "Rappels", titleLabel: "Rappel", detailsLabel: "Note" },
]

const KNOWN = new Set([
  "Diagnostic",
  "Ordonnance",
  CONSULTATIONS.category,
  ...AFTER_PRESCRIPTIONS.map((g) => g.category),
])
const day = (d: string | null) => formatCalendarDay(d, "Sans date")

/** Split on the LAST « · » (the note) then the FIRST « — » (the posologie): both halves are optional. */
function prescriptionRows(entry: Entry): PrescriptionRow[] {
  return (entry.details ?? "")
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line, i) => {
      const n = line.lastIndexOf(" · ")
      const main = n >= 0 ? line.slice(0, n) : line
      const d = main.indexOf(" — ")
      return {
        id: `${entry.id}-${i}`,
        date: entry.date,
        medicament: d >= 0 ? main.slice(0, d) : main,
        posologie: d >= 0 ? main.slice(d + 3) : "",
        note: n >= 0 ? line.slice(n + 3) : "",
      }
    })
}

/**
 * « Ancien logiciel » laid out like the old software's own PDF: Diagnostic, then one table per history —
 * Consultations (Actes · Compte rendu · Date), Ordonnances (Médicament · Posologie · Note · Date), then one per
 * other known category (Radios, Devis, Paiements…). Anything else lands in « Autres ». Read-only. Tables from
 * `lg:`, cards below, like the patient file's other panels.
 */
export function LegacyHistoryView({ entries }: { entries: Entry[] }) {
  const of = (c: string) => entries.filter((e) => e.category === c)
  const diagnostics = of("Diagnostic")
  const prescriptions = of("Ordonnance").flatMap(prescriptionRows)
  const others = entries.filter((e) => !KNOWN.has(e.category))

  return (
    <div className="space-y-6">
      {diagnostics.length > 0 && (
        <Group title="Diagnostic">
          <div className="space-y-2 rounded-md border bg-card p-3">
            {diagnostics.map((e) => (
              <p key={e.id} className="whitespace-pre-line break-words text-sm">
                {e.details}
              </p>
            ))}
          </div>
        </Group>
      )}

      <EntryTable group={CONSULTATIONS} entries={of(CONSULTATIONS.category)} />

      {prescriptions.length > 0 && (
        <Group title="Ordonnances" count={of("Ordonnance").length}>
          <div className="rounded-md border bg-card">
            <CardList
              className={CARDS_ONLY_LG}
              ariaLabel="Ordonnances de l'ancien logiciel"
              items={prescriptions}
              getKey={(r) => r.id}
              title={(r) => r.medicament}
              fields={(r) => [
                { label: "Date", value: day(r.date) },
                { label: "Posologie", value: r.posologie || null },
                { label: "Note", value: r.note || null },
              ]}
            />
            <Table containerClassName={TABLE_ONLY_LG}>
              <TableHeader>
                <TableRow>
                  <TableHead>Médicament</TableHead>
                  <TableHead>Posologie</TableHead>
                  <TableHead>Note</TableHead>
                  <TableHead className="w-28">Date</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {prescriptions.map((r) => (
                  <TableRow key={r.id} className="align-top">
                    <TableCell className="font-medium">{r.medicament}</TableCell>
                    <TableCell>{r.posologie}</TableCell>
                    <TableCell className="text-muted-foreground">{r.note}</TableCell>
                    <TableCell className="whitespace-nowrap tabular-nums">{day(r.date)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        </Group>
      )}

      {AFTER_PRESCRIPTIONS.map((g) => (
        <EntryTable key={g.category} group={g} entries={of(g.category)} />
      ))}

      {others.length > 0 && (
        <Group title="Autres">
          <ul className="space-y-2 rounded-md border bg-card p-3 text-sm">
            {others.map((e) => (
              <li key={e.id} className="break-words">
                <span className="font-medium">{e.title}</span>
                <span className="text-muted-foreground"> · {e.category} · {day(e.date)}</span>
                {e.details && <p className="whitespace-pre-line text-muted-foreground">{e.details}</p>}
              </li>
            ))}
          </ul>
        </Group>
      )}
    </div>
  )
}

/** One category as a table (Titre · Détails · Date) from `lg:`, cards below. Nothing when it has no line. */
function EntryTable({ group, entries }: { group: EntryGroup; entries: Entry[] }) {
  if (entries.length === 0) return null
  return (
    <Group title={group.heading} count={entries.length}>
      <div className="rounded-md border bg-card">
        <CardList
          className={CARDS_ONLY_LG}
          ariaLabel={`${group.heading} de l'ancien logiciel`}
          items={entries}
          getKey={(e) => e.id}
          title={(e) => e.title}
          fields={(e) => [
            { label: "Date", value: day(e.date) },
            {
              label: group.detailsLabel,
              value: e.details ? <span className="whitespace-pre-line">{e.details}</span> : null,
            },
          ]}
        />
        <Table containerClassName={TABLE_ONLY_LG}>
          <TableHeader>
            <TableRow>
              <TableHead className="w-1/4">{group.titleLabel}</TableHead>
              <TableHead>{group.detailsLabel}</TableHead>
              <TableHead className="w-28">Date</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {entries.map((e) => (
              <TableRow key={e.id} className="align-top">
                <TableCell className="font-medium">{e.title}</TableCell>
                <TableCell className="whitespace-pre-line text-muted-foreground">{e.details}</TableCell>
                <TableCell className="whitespace-nowrap tabular-nums">{day(e.date)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
    </Group>
  )
}

function Group({ title, count, children }: { title: string; count?: number; children: ReactNode }) {
  return (
    <section className="space-y-2">
      <h3 className="text-sm font-semibold">
        {title}
        {count != null && <span className="ms-1.5 font-normal text-muted-foreground">({count})</span>}
      </h3>
      {children}
    </section>
  )
}
