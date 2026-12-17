import Link from "next/link";
import { redirect } from "next/navigation";

import { SignOutButton } from "@/app/cabinets/sign-out-button";
import { UsageCabinetCard, UsageOpenedOnly } from "@/components/usage-cabinet-card";
import { UsageHourStrip, UsageLastDays } from "@/components/usage-charts";
import { UsageTotalsTable, UsageWaitingRoomTable, UsageWeekTable } from "@/components/usage-tables";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ConsoleApiError } from "@/lib/api/client";
import {
  fetchUsage,
  redirectIfPasswordChangeRequired,
  USAGE_DAY_IN_FUTURE_CODE,
  USAGE_DAY_INVALID_CODE,
  type PlatformUsage,
} from "@/lib/api/platform";
import { formatCount, formatTime, tunisDayKey } from "@/lib/format";
import { readSessionToken } from "@/lib/session";

/**
 * « Utilisation » (`console-usage-live`): how every cabinet used the app on one Tunisian day, computed by the
 * server when this page is opened — unlike « Cabinets », which shows the nightly counters. No patient, no amount.
 */
export const dynamic = "force-dynamic";

interface PageProps {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

const navLink =
  "inline-flex min-h-11 items-center rounded-md border border-border px-3 py-2 text-sm hover:bg-muted/50";

export default async function UsagePage({ searchParams }: PageProps) {
  const token = await readSessionToken();
  if (!token) {
    redirect("/login");
  }

  const params = await searchParams;
  const requested = single(params.jour)?.trim() || undefined;

  let usage: PlatformUsage;
  try {
    usage = await fetchUsage(token, requested);
  } catch (error) {
    redirectIfPasswordChangeRequired(error);
    return <ReadFailure error={error} />;
  }

  const today = tunisDayKey(usage.computedAt);
  const worked = usage.cabinets.filter((c) => c.actions > 0);
  const openedOnly = usage.cabinets.filter((c) => c.actions === 0);
  const f = usage.figures;
  const self = requested ? `/utilisation?jour=${usage.day}` : "/utilisation";

  return (
    <main className="mx-auto w-full max-w-[100rem] px-4 py-6 sm:py-8">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <h1 className="text-2xl font-semibold tracking-tight">Utilisation</h1>
          <p className="text-sm text-muted-foreground">
            Activité réelle de chaque cabinet, calculée à l&apos;ouverture de la page. Aucun dossier patient, aucun
            montant.
          </p>
        </div>
        <nav aria-label="Console" className="flex flex-wrap items-center gap-2">
          <Link href="/cabinets" className={navLink}>
            Cabinets
          </Link>
          <Link href="/utilisation" aria-current="page" className={`${navLink} bg-primary text-primary-foreground hover:bg-primary/90`}>
            Utilisation
          </Link>
          <Link href="/journal" className={navLink}>
            Journal des accès
          </Link>
          <Link href="/retours" className={navLink}>
            Retours
          </Link>
          <Link href="/nouveautes" className={navLink}>
            Nouveautés
          </Link>
          <SignOutButton />
        </nav>
      </header>

      <section
        aria-label="Jour affiché"
        className="mt-6 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-card p-3"
      >
        <div className="flex flex-wrap items-center gap-2">
          <Link href={`/utilisation?jour=${usage.previousDay}`} className={navLink} aria-label="Jour précédent">
            ‹ Jour précédent
          </Link>
          <form method="get" action="/utilisation" className="flex flex-wrap items-center gap-2">
            <label htmlFor="jour" className="text-sm text-muted-foreground">
              Jour
            </label>
            <Input
              id="jour"
              name="jour"
              type="date"
              defaultValue={usage.day}
              max={today}
              className="h-11 w-auto min-w-[10rem] font-medium"
            />
            <Button type="submit" variant="outline" className="h-11">
              Afficher
            </Button>
          </form>
          {usage.nextDay ? (
            <Link href={`/utilisation?jour=${usage.nextDay}`} className={navLink} aria-label="Jour suivant">
              Jour suivant ›
            </Link>
          ) : null}
          {usage.day !== today ? (
            <Link href="/utilisation" className={navLink}>
              Aujourd&apos;hui
            </Link>
          ) : null}
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <p className="text-sm text-muted-foreground">
            <span>{usage.dayLabel}</span> · calculé à{" "}
            <span className="font-medium text-foreground tabular-nums">{formatTime(usage.computedAt)}</span>, heure de
            Tunis
          </p>
          <Link href={self} prefetch={false} className={navLink}>
            Recalculer
          </Link>
        </div>
      </section>

      <section aria-label="Chiffres du jour" className="mt-6 grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-6">
        <Figure label="Cabinets qui ont travaillé" value={`${formatCount(f.clinicsWorked)}`} suffix={`sur ${formatCount(f.clinicsTotal)}`} />
        <Figure label="Actions" value={formatCount(f.actions)} />
        <Figure label="Visites « arrivé »" value={formatCount(f.arrived)} />
        <Figure label="Appelés au fauteuil" value={formatCount(f.calledIn)} />
        <Figure label="Attente moyenne" value={f.averageWaitMinutes === null ? "—" : `${f.averageWaitMinutes} min`} />
        <Figure
          label={`Semaine, lun. → ${usage.weekDayLabels[usage.weekDayLabels.length - 1] ?? ""}`}
          value={formatCount(f.weekToDate)}
          note={`mêmes jours sem. dernière : ${formatCount(f.sameDaysLastWeek)}`}
        />
      </section>

      <section aria-labelledby="usage-hours" className="mt-6 space-y-3 rounded-lg border border-border bg-card p-4">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 id="usage-hours" className="text-base font-semibold">
            Actions par heure
          </h2>
          <p className="text-xs text-muted-foreground">Heure de Tunis</p>
        </div>
        <UsageHourStrip cabinets={usage.cabinets} />
      </section>

      <section aria-labelledby="usage-cabinets" className="mt-8 space-y-3">
        <h2 id="usage-cabinets" className="text-lg font-semibold">
          Cabinets qui ont travaillé
        </h2>
        {worked.length === 0 ? (
          <p className="text-sm text-muted-foreground">Aucun cabinet n&apos;a rien enregistré ce jour-là.</p>
        ) : (
          <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
            {worked.map((cabinet) => (
              <UsageCabinetCard key={cabinet.clinicId} cabinet={cabinet} />
            ))}
          </div>
        )}
        <div className="space-y-2 rounded-lg border border-border bg-card p-4">
          {openedOnly.length > 0 ? (
            <div className="space-y-1">
              <h3 className="text-sm font-medium">Ouvert sans rien enregistrer</h3>
              <UsageOpenedOnly cabinets={openedOnly} />
            </div>
          ) : null}
          <p className="text-sm">
            <span className="font-medium">Pas ouverts</span>{" "}
            <span className="text-muted-foreground">
              · {usage.notOpened.length > 0 ? usage.notOpened.map((c) => c.name).join(" · ") : "aucun"}
            </span>
          </p>
        </div>
      </section>

      <div className="mt-8 grid grid-cols-1 gap-6 xl:grid-cols-2 xl:items-start">
        <section aria-labelledby="usage-days" className="space-y-3 rounded-lg border border-border bg-card p-4">
          <h2 id="usage-days" className="text-base font-semibold">
            8 derniers jours, tous les cabinets
          </h2>
          <UsageLastDays days={usage.lastDays} />
        </section>
        <section aria-labelledby="usage-waiting-room" className="space-y-3">
          <h2 id="usage-waiting-room" className="text-base font-semibold">
            Salle d&apos;attente depuis sa première utilisation
          </h2>
          <UsageWaitingRoomTable rows={usage.waitingRoom} />
        </section>
      </div>

      <section aria-labelledby="usage-week" className="mt-8 space-y-3">
        <h2 id="usage-week" className="text-lg font-semibold">
          Semaine
        </h2>
        <UsageWeekTable usage={usage} />
      </section>

      <section aria-labelledby="usage-totals" className="mt-8 space-y-3">
        <h2 id="usage-totals" className="text-lg font-semibold">
          Depuis l&apos;inscription
        </h2>
        <UsageTotalsTable rows={usage.totals} />
      </section>

      <p className="mt-8 max-w-4xl text-sm text-muted-foreground">
        Une action = un enregistrement fait par une personne du cabinet. Ne comptent pas : les tâches automatiques
        (rappels, sauvegardes), la console, les notifications, les connexions et l&apos;historique importé d&apos;un
        ancien logiciel. Les RDV annulés ou mis de côté ne comptent pas dans « RDV du jour ». L&apos;appareil d&apos;un
        jour passé n&apos;est connu que si la session n&apos;a pas resservi depuis.
      </p>
    </main>
  );
}

function Figure({ label, value, suffix, note }: { label: string; value: string; suffix?: string; note?: string }) {
  return (
    <div className="flex min-h-[4.5rem] flex-col justify-between gap-1 rounded-lg border border-border bg-card p-3">
      <span className="text-xs text-muted-foreground">{label}</span>
      <span className="text-2xl font-semibold tabular-nums">
        {value}
        {suffix ? <span className="ml-1 text-sm font-normal text-muted-foreground">{suffix}</span> : null}
      </span>
      {note ? <span className="text-xs text-muted-foreground">{note}</span> : null}
    </div>
  );
}

/** A failed read says so — zeros would read as « nobody worked », the opposite fact. */
function ReadFailure({ error }: { error: unknown }) {
  const isDayRefusal =
    error instanceof ConsoleApiError && (error.code === USAGE_DAY_INVALID_CODE || error.code === USAGE_DAY_IN_FUTURE_CODE);
  const message =
    error instanceof ConsoleApiError ? error.message : "Une erreur inattendue est survenue pendant la lecture.";

  return (
    <main className="mx-auto w-full max-w-2xl px-4 py-8">
      <div className="rounded-lg border border-destructive/40 bg-card p-6" role="alert">
        <h1 className="text-lg font-semibold">{isDayRefusal ? "Jour impossible à afficher" : "Utilisation illisible"}</h1>
        <p className="mt-2 text-sm text-muted-foreground">{message}</p>
        {isDayRefusal ? null : (
          <p className="mt-2 text-sm text-muted-foreground">
            Ceci n&apos;est <strong>pas</strong> une journée vide : elle n&apos;a pas pu être lue.
          </p>
        )}
        <Link href="/utilisation" className={`${navLink} mt-4`}>
          Voir aujourd&apos;hui
        </Link>
      </div>
    </main>
  );
}

function single(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}
