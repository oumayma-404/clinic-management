import { CardList } from "@/components/ui/card-list";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import type { PlatformUsageCabinet, PlatformUsageStaff, PlatformUsageWait } from "@/lib/api/platform";
import { formatCount, formatTime } from "@/lib/format";

/** One cabinet's day: who acted and on what, its RDV, its salle d'attente. Counts only — no patient, no amount. */
export function UsageCabinetCard({ cabinet }: { cabinet: PlatformUsageCabinet }) {
  const rdv = cabinet.dayAppointments;
  const figures: Array<[string, number]> = [
    ["RDV du jour", rdv.bookedCount],
    ["Faits", rdv.doneCount],
    ["Avec fiche", rdv.withFicheCount],
    ["À venir", rdv.upcomingCount],
    ["Absents", rdv.noShowCount],
    ["Séance passée", rdv.awaitingClosureCount],
    ["Annulés", rdv.cancelledCount],
    ["Mis de côté", rdv.setAsideCount],
  ];

  return (
    <article className="flex min-w-0 flex-col gap-4 rounded-lg border border-border bg-card p-4">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 space-y-1">
          <h3 className="text-base font-semibold">{cabinet.name}</h3>
          <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
            {cabinet.city ? <span>{cabinet.city}</span> : null}
            <span className="rounded-full border border-border bg-muted px-2 py-0.5 text-foreground">
              {cabinet.coverLabel}
            </span>
          </div>
        </div>
        <div className="text-right">
          <p className="text-xl font-semibold tabular-nums">
            {formatCount(cabinet.actionCount)}{" "}
            <span className="text-sm font-normal text-muted-foreground">{cabinet.actionCount === 1 ? "action" : "actions"}</span>
          </p>
          <p className="text-xs text-muted-foreground tabular-nums">{hoursOf(cabinet.firstActionAt, cabinet.lastActionAt)}</p>
        </div>
      </header>

      <section aria-label={`Qui a utilisé l'application — ${cabinet.name}`} className="space-y-2">
        <h4 className="text-xs font-medium text-muted-foreground">Qui a agi</h4>
        <div className="hidden overflow-hidden rounded-md border border-border lg:block">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Personne</TableHead>
                <TableHead>Rôle</TableHead>
                <TableHead className="text-right">Actions</TableHead>
                <TableHead>Heures</TableHead>
                <TableHead>Appareil</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {cabinet.staffAccounts.map((person, index) => (
                <TableRow key={`${person.staffName}-${index}`} className={person.actionCount === 0 ? "text-muted-foreground" : undefined}>
                  <TableCell className="font-medium">{person.staffName}</TableCell>
                  <TableCell>{person.staffRole || "—"}</TableCell>
                  <TableCell className="text-right tabular-nums">{formatCount(person.actionCount)}</TableCell>
                  <TableCell className="whitespace-nowrap tabular-nums">{staffHours(person)}</TableCell>
                  <TableCell>{person.deviceLabel ?? "—"}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
        <CardList
          className="lg:hidden"
          items={cabinet.staffAccounts}
          getKey={(person) => `${person.staffName}-${person.lastSeenAt ?? person.firstActionAt ?? ""}`}
          title={(person) => person.staffName}
          subtitle={(person) => person.staffRole || undefined}
          fields={(person) => [
            { label: "Actions", value: formatCount(person.actionCount) },
            { label: "Heures", value: staffHours(person) },
            { label: "Appareil", value: person.deviceLabel },
          ]}
        />
      </section>

      <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {figures.map(([label, value]) => (
          <div key={label} className="flex flex-col justify-between gap-1 rounded-md bg-muted px-2.5 py-2">
            <dt className="text-xs text-muted-foreground">{label}</dt>
            <dd className="text-lg font-semibold tabular-nums">{formatCount(value)}</dd>
          </div>
        ))}
      </dl>

      {cabinet.actionKinds.length > 0 ? (
        <section className="space-y-2" aria-label={`Actions par type — ${cabinet.name}`}>
          <h4 className="text-xs font-medium text-muted-foreground">Actions par type</h4>
          <ul className="flex flex-wrap gap-1.5">
            {cabinet.actionKinds.map((kind) => (
              <li key={kind.label} className="rounded-full border border-border bg-muted px-2.5 py-1 text-sm">
                {kind.label} <span className="font-semibold tabular-nums">{formatCount(kind.actionCount)}</span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <p className="text-sm">
        <span className="font-medium">Salle d&apos;attente</span>{" "}
        <span className="text-muted-foreground">· {waitSentence(cabinet.dayWaitingRoom)}</span>
      </p>
    </article>
  );
}

/** « Ouvert sans rien enregistrer » — the cabinets whose only trace that day is somebody opening the app. */
export function UsageOpenedOnly({ cabinets }: { cabinets: PlatformUsageCabinet[] }) {
  return (
    <ul className="space-y-1 text-sm">
      {cabinets.map((cabinet) => (
        <li key={cabinet.clinicId}>
          <span className="font-medium">{cabinet.name}</span>{" "}
          <span className="text-muted-foreground">
            ·{" "}
            {cabinet.staffAccounts
              .map((p) => `${p.staffName}${p.staffRole ? ` (${p.staffRole})` : ""}, ${p.deviceLabel ?? "appareil inconnu"}, vu à ${formatTime(p.lastSeenAt)}`)
              .join(" ; ")}
          </span>
        </li>
      ))}
    </ul>
  );
}

export function waitSentence(wait: PlatformUsageWait): string {
  if (wait.arrivedCount === 0 && wait.calledInCount === 0 && wait.walkInCount === 0) return "pas utilisée";
  const parts = [`${formatCount(wait.arrivedCount)} « arrivé »`, `${formatCount(wait.calledInCount)} au fauteuil`];
  if (wait.averageWaitMinutes !== null) {
    parts.push(`attente moyenne ${wait.averageWaitMinutes} min, la plus longue ${wait.longestWaitMinutes} min`);
  }
  parts.push(`${formatCount(wait.walkInCount)} sans RDV`);
  return parts.join(" · ");
}

function staffHours(person: PlatformUsageStaff): string {
  return person.actionCount === 0 ? `vu à ${formatTime(person.lastSeenAt)}` : hoursOf(person.firstActionAt, person.lastActionAt);
}

function hoursOf(first: string | null, last: string | null): string {
  if (!first || !last) return "—";
  const from = formatTime(first);
  const to = formatTime(last);
  return from === to ? from : `${from} – ${to}`;
}
