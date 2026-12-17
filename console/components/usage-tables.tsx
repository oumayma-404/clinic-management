import { CardList } from "@/components/ui/card-list";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import type { PlatformUsage, PlatformUsageWeekRow } from "@/lib/api/platform";
import { formatCount } from "@/lib/format";

const minutes = (value: number | null) => (value === null ? "—" : `${value} min`);

/** A zero is dropped from a phone card (CardList omits null), so a quiet cabinet is one short card, not eight « 0 ». */
const unlessZero = (value: number) => (value === 0 ? null : formatCount(value));

/** Monday → the chosen day per cabinet, the week so far, and the whole previous week. */
export function UsageWeekTable({ usage }: { usage: PlatformUsage }) {
  const labels = usage.weekDayLabels;
  const rows = usage.usageWeekRows;

  if (rows.length === 0) {
    return <p className="text-sm text-muted-foreground">Aucune action cette semaine ni la précédente.</p>;
  }

  const total: PlatformUsageWeekRow = {
    clinicId: "total",
    name: "Total",
    dayActionCounts: labels.map((_, i) => rows.reduce((sum, row) => sum + (row.dayActionCounts[i] ?? 0), 0)),
    weekToDateCount: usage.usageFigures.weekToDateCount,
    lastWeekCount: rows.reduce((sum, row) => sum + row.lastWeekCount, 0),
  };

  return (
    <>
      <div className="hidden rounded-lg border border-border bg-card lg:block">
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
            {[...rows, total].map((row) => (
              <TableRow key={row.clinicId} className={row === total ? "border-t-2 font-semibold" : undefined}>
                <TableCell className={row === total ? undefined : "font-medium"}>{row.name}</TableCell>
                {row.dayActionCounts.map((value, i) => (
                  <TableCell key={labels[i]} className="text-right tabular-nums">
                    {formatCount(value)}
                  </TableCell>
                ))}
                <TableCell className="text-right font-semibold tabular-nums">{formatCount(row.weekToDateCount)}</TableCell>
                <TableCell className="text-right tabular-nums">{formatCount(row.lastWeekCount)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
      <CardList
        className="lg:hidden"
        items={[...rows, total]}
        getKey={(row) => row.clinicId}
        title={(row) => row.name}
        status={(row) => (
          <span className="text-sm tabular-nums">
            Semaine : <span className="font-semibold">{formatCount(row.weekToDateCount)}</span>
          </span>
        )}
        fields={(row) => [
          ...labels.map((label, i) => ({ label, value: unlessZero(row.dayActionCounts[i] ?? 0) })),
          { label: "Semaine dernière", value: unlessZero(row.lastWeekCount) },
        ]}
      />
    </>
  );
}

/** The salle d'attente per cabinet, since its first use — counted per visit. */
export function UsageWaitingRoomTable({ rows }: { rows: PlatformUsage["waitingRoomRows"] }) {
  if (rows.length === 0) {
    return <p className="text-sm text-muted-foreground">La salle d&apos;attente n&apos;a encore été utilisée par aucun cabinet.</p>;
  }

  return (
    <>
      <div className="hidden rounded-lg border border-border bg-card lg:block">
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
                <TableCell className="text-right tabular-nums">{formatCount(row.arrivedCount)}</TableCell>
                <TableCell className="text-right tabular-nums">{formatCount(row.calledInCount)}</TableCell>
                <TableCell className="text-right tabular-nums">{formatCount(row.finishedCount)}</TableCell>
                <TableCell className="text-right tabular-nums">{formatCount(row.walkInCount)}</TableCell>
                <TableCell className="text-right tabular-nums">{minutes(row.averageWaitMinutes)}</TableCell>
                <TableCell className="text-right tabular-nums">{minutes(row.longestWaitMinutes)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
      <CardList
        className="lg:hidden"
        items={rows}
        getKey={(row) => row.clinicId}
        title={(row) => row.name}
        fields={(row) => [
          { label: "« Arrivé »", value: unlessZero(row.arrivedCount) },
          { label: "Fauteuil", value: unlessZero(row.calledInCount) },
          { label: "Terminé", value: unlessZero(row.finishedCount) },
          { label: "Sans RDV", value: unlessZero(row.walkInCount) },
          { label: "Attente moyenne", value: row.averageWaitMinutes === null ? null : minutes(row.averageWaitMinutes) },
          { label: "La plus longue", value: row.longestWaitMinutes === null ? null : minutes(row.longestWaitMinutes) },
        ]}
      />
    </>
  );
}

/** What each cabinet holds, all time. Counts of records — no amount anywhere. */
export function UsageTotalsTable({ rows }: { rows: PlatformUsage["totalsRows"] }) {
  const columns: Array<[string, (row: PlatformUsage["totalsRows"][number]) => number]> = [
    ["Patients", (r) => r.patients],
    ["RDV", (r) => r.appointments],
    ["À venir", (r) => r.upcomingAppointmentCount],
    ["Fiches", (r) => r.ficheCount],
    ["Devis", (r) => r.devisCount],
    ["Notes", (r) => r.noteCount],
    ["Documents", (r) => r.documentCount],
    ["Fichiers", (r) => r.fileCount],
  ];

  return (
    <>
      <div className="hidden rounded-lg border border-border bg-card lg:block">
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
        className="lg:hidden"
        items={rows}
        getKey={(row) => row.clinicId}
        title={(row) => row.name}
        fields={(row) => columns.map(([label, read]) => ({ label, value: unlessZero(read(row)) }))}
      />
    </>
  );
}
