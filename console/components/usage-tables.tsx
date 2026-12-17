import { CardList } from "@/components/ui/card-list";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import type { PlatformUsage } from "@/lib/api/platform";
import { formatCount } from "@/lib/format";

const minutes = (value: number | null) => (value === null ? "—" : `${value} min`);

/** Monday → the chosen day per cabinet, the week so far, and the whole previous week. */
export function UsageWeekTable({ usage }: { usage: PlatformUsage }) {
  const labels = usage.weekDayLabels;
  const dayTotals = labels.map((_, i) => usage.week.reduce((sum, row) => sum + (row.dayActions[i] ?? 0), 0));
  const lastWeekTotal = usage.week.reduce((sum, row) => sum + row.lastWeek, 0);

  if (usage.week.length === 0) {
    return <p className="text-sm text-muted-foreground">Aucune action cette semaine ni la précédente.</p>;
  }

  return (
    <>
      <div className="hidden rounded-lg border border-border bg-card md:block">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Cabinet</TableHead>
              {labels.map((label) => (
                <TableHead key={label} className="text-right">
                  {label}
                </TableHead>
              ))}
              <TableHead className="text-right">Semaine</TableHead>
              <TableHead className="text-right">Semaine dernière</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {usage.week.map((row) => (
              <TableRow key={row.clinicId}>
                <TableCell className="font-medium">{row.name}</TableCell>
                {row.dayActions.map((value, i) => (
                  <TableCell key={labels[i]} className="text-right tabular-nums">
                    {formatCount(value)}
                  </TableCell>
                ))}
                <TableCell className="text-right font-semibold tabular-nums">{formatCount(row.weekToDate)}</TableCell>
                <TableCell className="text-right tabular-nums">{formatCount(row.lastWeek)}</TableCell>
              </TableRow>
            ))}
            <TableRow className="border-t-2 font-semibold">
              <TableCell>Total</TableCell>
              {dayTotals.map((value, i) => (
                <TableCell key={labels[i]} className="text-right tabular-nums">
                  {formatCount(value)}
                </TableCell>
              ))}
              <TableCell className="text-right tabular-nums">{formatCount(usage.figures.weekToDate)}</TableCell>
              <TableCell className="text-right tabular-nums">{formatCount(lastWeekTotal)}</TableCell>
            </TableRow>
          </TableBody>
        </Table>
      </div>
      <CardList
        className="md:hidden"
        items={usage.week}
        getKey={(row) => row.clinicId}
        title={(row) => row.name}
        status={(row) => <span className="text-sm font-semibold tabular-nums">{formatCount(row.weekToDate)}</span>}
        fields={(row) => [
          ...labels.map((label, i) => ({ label, value: formatCount(row.dayActions[i] ?? 0) })),
          { label: "Semaine dernière", value: formatCount(row.lastWeek) },
        ]}
      />
    </>
  );
}

/** The salle d'attente per cabinet, since its first use — counted per visit. */
export function UsageWaitingRoomTable({ rows }: { rows: PlatformUsage["waitingRoom"] }) {
  if (rows.length === 0) {
    return <p className="text-sm text-muted-foreground">La salle d&apos;attente n&apos;a encore été utilisée par aucun cabinet.</p>;
  }

  return (
    <>
      <div className="hidden rounded-lg border border-border bg-card md:block">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Cabinet</TableHead>
              <TableHead className="text-right">« Arrivé »</TableHead>
              <TableHead className="text-right">Fauteuil</TableHead>
              <TableHead className="text-right">Terminé</TableHead>
              <TableHead className="text-right">Sans RDV</TableHead>
              <TableHead className="text-right">Attente moy.</TableHead>
              <TableHead className="text-right">La plus longue</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((row) => (
              <TableRow key={row.clinicId}>
                <TableCell className="font-medium">{row.name}</TableCell>
                <TableCell className="text-right tabular-nums">{formatCount(row.arrived)}</TableCell>
                <TableCell className="text-right tabular-nums">{formatCount(row.calledIn)}</TableCell>
                <TableCell className="text-right tabular-nums">{formatCount(row.finished)}</TableCell>
                <TableCell className="text-right tabular-nums">{formatCount(row.walkIns)}</TableCell>
                <TableCell className="text-right tabular-nums">{minutes(row.averageWaitMinutes)}</TableCell>
                <TableCell className="text-right tabular-nums">{minutes(row.longestWaitMinutes)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
      <CardList
        className="md:hidden"
        items={rows}
        getKey={(row) => row.clinicId}
        title={(row) => row.name}
        fields={(row) => [
          { label: "« Arrivé »", value: formatCount(row.arrived) },
          { label: "Fauteuil", value: formatCount(row.calledIn) },
          { label: "Terminé", value: formatCount(row.finished) },
          { label: "Sans RDV", value: formatCount(row.walkIns) },
          { label: "Attente moyenne", value: minutes(row.averageWaitMinutes) },
          { label: "La plus longue", value: minutes(row.longestWaitMinutes) },
        ]}
      />
    </>
  );
}

/** What each cabinet holds, all time. Counts of records — no amount anywhere. */
export function UsageTotalsTable({ rows }: { rows: PlatformUsage["totals"] }) {
  const columns: Array<[string, (row: PlatformUsage["totals"][number]) => number]> = [
    ["Patients", (r) => r.patients],
    ["RDV", (r) => r.appointments],
    ["À venir", (r) => r.upcomingAppointments],
    ["Fiches", (r) => r.ficheCount],
    ["Devis", (r) => r.devisCount],
    ["Notes", (r) => r.noteCount],
    ["Documents", (r) => r.documentCount],
    ["Fichiers", (r) => r.fileCount],
  ];

  return (
    <>
      <div className="hidden rounded-lg border border-border bg-card md:block">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Cabinet</TableHead>
              {columns.map(([label]) => (
                <TableHead key={label} className="text-right">
                  {label}
                </TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((row) => (
              <TableRow key={row.clinicId}>
                <TableCell className="font-medium">{row.name}</TableCell>
                {columns.map(([label, read]) => (
                  <TableCell key={label} className="text-right tabular-nums">
                    {formatCount(read(row))}
                  </TableCell>
                ))}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
      <CardList
        className="md:hidden"
        items={rows}
        getKey={(row) => row.clinicId}
        title={(row) => row.name}
        fields={(row) => columns.map(([label, read]) => ({ label, value: formatCount(read(row)) }))}
      />
    </>
  );
}
