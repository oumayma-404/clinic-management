"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";

import type { PlatformClinicPage, PlatformClinicRow } from "@/lib/api/platform";
import { CardList } from "@/components/ui/card-list";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { EM_DASH, formatBytes, formatCount, formatDate, formatDateTime } from "@/lib/format";

/**
 * The portfolio itself — one table above `lg:`, one card list below it (`platform-console` AC-2.1).
 *
 * ⚠️ **Two trees, not one that reflows.** Thirteen columns cannot be made readable at 320 px by any amount of
 * CSS on a `<table>`; see `card-list.tsx` on why `display: block` is the wrong answer even before the width is.
 * Both live in this one file so `check:responsive`'s `card-fallback` rule counts them together — a table that
 * grows a column here cannot quietly lose its small-screen form.
 *
 * ⚠️ **The breakpoint is `lg` (1024 px), not `md`.** A tablet in portrait is already past `md:` and would get
 * thirteen columns on a 768 px-wide screen; the plan says so explicitly, and it is the one place this app
 * departs from the clinic bundle's usual `md:` table boundary.
 *
 * ⚠️ **One row action, and it is an explicit link rather than a menu** (Part 3; the Part-2 note that said « no row
 * action, it arrives with its first action » is now satisfied). The plan's step 23 asks for « row actions in an
 * explicit menu on every width, nothing hover-only »; with exactly one action a dropdown would be a control whose
 * only purpose is to hide a single link behind a tap. What the requirement is actually about — no affordance
 * revealed by hover, and the same affordance at every width — is honoured: the link is always visible, in the table
 * and in the card list. The menu arrives with Part 4's three writes, which is when there is a choice to present.
 *
 * ⚠️ **The row is clickable, and the « Ouvrir » link is what makes that acceptable.** A `<tr>` with an `onClick` has
 * no keyboard path and no accessible role, so the click is an *addition* to the named link rather than a replacement
 * for it: a mouse gets the whole row, a keyboard and a screen reader get the same link they always had. (This note
 * used to say the row was deliberately not clickable — it was, and losing the link is what would have been wrong.)
 * A click landing on a text selection is ignored, because the new « Administrateur » column is there to be copied.
 */
export function ClinicPortfolio({ page }: { page: PlatformClinicPage }) {
  const router = useRouter();

  if (page.items.length === 0) {
    return (
      <p className="rounded-lg border border-border bg-card p-6 text-sm text-muted-foreground" role="status">
        Aucun cabinet ne correspond à ces critères.
      </p>
    );
  }

  return (
    <>
      <div className="hidden lg:block">
        <div className="rounded-lg border border-border bg-card">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead scope="col">Cabinet</TableHead>
                <TableHead scope="col">Administrateur</TableHead>
                <TableHead scope="col">État</TableHead>
                <TableHead scope="col">PC de secours</TableHead>
                <TableHead scope="col" className="text-right">
                  Patients
                </TableHead>
                <TableHead scope="col" className="text-right">
                  Comptes
                </TableHead>
                <TableHead scope="col" className="text-right">
                  RDV pris (30 j)
                </TableHead>
                <TableHead scope="col" className="text-right">
                  Enreg. (7 j)
                </TableHead>
                <TableHead scope="col" className="text-right">
                  Enreg. (30 j)
                </TableHead>
                <TableHead scope="col" className="text-right">
                  Jours actifs
                </TableHead>
                <TableHead scope="col">Dernier enreg.</TableHead>
                <TableHead scope="col">Dernière connexion</TableHead>
                {/* AC-8.2's « consumption against its allowance » as one figure, plus what is left — the number the
                    vendor acts on. Both are for `page.messagingMonth`, which the summary strip states. */}
                <TableHead scope="col" className="text-right">
                  Rappels (mois)
                </TableHead>
                <TableHead scope="col" className="text-right">
                  Reste
                </TableHead>
                {/* Phase 3 of camera-photo-import: used of the ceiling in force, with the share — the figure a
                    « contactez APEXA pour augmenter l'espace » call is about. */}
                <TableHead scope="col" className="text-right">
                  Stockage
                </TableHead>
                <TableHead scope="col">Créé le</TableHead>
                {/* The action column's header is not empty: a blank `<th>` leaves a screen reader announcing a
                    column number for the one cell that does something. */}
                <TableHead scope="col">Fiche</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {page.items.map((clinic) => (
                <TableRow
                  key={clinic.clinicId}
                  className="cursor-pointer"
                  onClick={() => {
                    if (!window.getSelection()?.toString()) {
                      router.push(`/cabinets/${clinic.clinicId}`);
                    }
                  }}
                >
                  <TableCell>
                    <span className="font-medium">{clinic.name}</span>
                    <span className="block text-xs text-muted-foreground">{clinic.city ?? EM_DASH}</span>
                  </TableCell>
                  {/* An absent address is « aucun compte administrateur », not an unknown one — but that is a
                      sentence for the fiche; here the em dash is the column's own convention. */}
                  <TableCell className="max-w-[16rem]">
                    <span className="block truncate" title={clinic.adminEmail ?? undefined}>
                      {clinic.adminEmail ?? EM_DASH}
                    </span>
                    {clinic.clinicPhone ? (
                      <span className="block truncate text-xs text-muted-foreground tabular-nums">
                        {clinic.clinicPhone}
                      </span>
                    ) : null}
                  </TableCell>
                  <TableCell>
                    <StateBadge clinic={clinic} />
                  </TableCell>
                  <TableCell>
                    <RelayBadge clinic={clinic} />
                  </TableCell>
                  <TableCell className="text-right tabular-nums">{measured(clinic, clinic.patients)}</TableCell>
                  <TableCell className="text-right tabular-nums">{measured(clinic, clinic.users)}</TableCell>
                  <TableCell className="text-right tabular-nums">{measured(clinic, clinic.appointments30d)}</TableCell>
                  <TableCell className="text-right tabular-nums">{measured(clinic, clinic.writes7d)}</TableCell>
                  <TableCell className="text-right tabular-nums">{measured(clinic, clinic.writes30d)}</TableCell>
                  <TableCell className="text-right tabular-nums">{measured(clinic, clinic.activeDays30d)}</TableCell>
                  <TableCell className="whitespace-nowrap">{formatDateTime(clinic.lastWriteAt)}</TableCell>
                  <TableCell className="whitespace-nowrap">{formatDateTime(clinic.lastLoginAt)}</TableCell>
                  <TableCell className="whitespace-nowrap text-right tabular-nums">
                    {clinic.remindersIncluded ? messagingConsumption(clinic) : "Non inclus"}
                  </TableCell>
                  <TableCell className="whitespace-nowrap text-right tabular-nums">
                    {/* « épuisé » in a WORD beside the zero, not a colour and not a bare 0: the practice's reminders
                        are being held right now, which is the one figure in this table that means something is
                        happening rather than something was measured. */}
                    {!clinic.messagingMeasured || !clinic.remindersIncluded
                      ? EM_DASH
                      : clinic.messagingExhausted
                        ? "épuisé"
                        : formatCount(clinic.messagingRemaining)}
                  </TableCell>
                  <TableCell className="whitespace-nowrap text-right tabular-nums">
                    <StorageFigure clinic={clinic} />
                  </TableCell>
                  <TableCell className="whitespace-nowrap">{formatDate(clinic.createdAt)}</TableCell>
                  <TableCell className="whitespace-nowrap">
                    <Link
                      href={`/cabinets/${clinic.clinicId}`}
                      className="underline underline-offset-4"
                      // Named for its row, so a screen reader reading the links of this table hears twelve distinct
                      // destinations rather than « Ouvrir » twelve times.
                      aria-label={`Ouvrir la fiche de ${clinic.name}`}
                    >
                      Ouvrir
                    </Link>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      </div>

      <div className="lg:hidden">
        <CardList
          items={page.items}
          getKey={(clinic) => clinic.clinicId}
          title={(clinic) => clinic.name}
          subtitle={(clinic) => clinic.city ?? undefined}
          status={(clinic) => <StateBadge clinic={clinic} />}
          fields={(clinic) => [
            // First of the fields: on a phone the vendor is usually looking up who to write to. `CardList` drops a
            // field with no value, so a cabinet with no admin account shows no line rather than a dash.
            { label: "Administrateur", value: clinic.adminEmail ?? "" },
            { label: "Téléphone", value: clinic.clinicPhone ?? "" },
            // The two activity markers move into the field list below `lg:` — the status slot holds one badge and
            // the entitlement is what the vendor reads first. They are words, not colours (AC-6.3).
            clinic.countersComputedAt === null
              ? { label: "Compteurs", value: "Jamais mesuré" }
              : clinic.writes30d === 0
                ? { label: "Compteurs", value: "Dormant (30 j)" }
                : false,
            clinic.endsOn ? { label: "Fin d'abonnement", value: formatDate(clinic.endsOn) } : false,
            // clinic-pc-copy AC-9.1 — always present, « Aucun » included: whether a cabinet is covered is the question.
            { label: "PC de secours", value: <RelayBadge clinic={clinic} /> },
            clinic.storageQuotaBytes > 0 && { label: "Stockage", value: <StorageFigure clinic={clinic} /> },
            // Ordered by what a churn conversation needs first: is it being used, then the rest. The unmeasured
            // cabinet drops every figure rather than showing zeros it cannot vouch for.
            clinic.countersComputedAt !== null && {
              label: "Enreg. (30 j)",
              value: formatCount(clinic.writes30d),
            },
            clinic.countersComputedAt !== null && {
              label: "Jours actifs (30 j)",
              value: formatCount(clinic.activeDays30d),
            },
            // AC-8.2's figures join the card rather than becoming table columns at phone width, per the feature's own
            // device table. « Non mesuré » is a field of its own here — `CardList` drops an empty value, so a cabinet
            // nothing is counting for would otherwise silently have no reminder line at all, which reads as « fine ».
            !clinic.remindersIncluded
              ? { label: "Rappels (mois)", value: "Non inclus" }
              : clinic.messagingMeasured
              ? {
                  label: "Rappels (mois)",
                  value: clinic.messagingExhausted
                    ? `${messagingConsumption(clinic)} · épuisé`
                    : `${messagingConsumption(clinic)} · reste ${formatCount(clinic.messagingRemaining)}`,
                }
              : { label: "Rappels (mois)", value: "Non mesuré" },
            clinic.countersComputedAt !== null && { label: "Patients", value: formatCount(clinic.patients) },
            clinic.countersComputedAt !== null && { label: "Comptes", value: formatCount(clinic.users) },
            clinic.countersComputedAt !== null && {
              label: "RDV pris (30 j)",
              value: formatCount(clinic.appointments30d),
            },
            { label: "Dernier enreg.", value: formatDateTime(clinic.lastWriteAt) },
            { label: "Dernière connexion", value: formatDateTime(clinic.lastLoginAt) },
            { label: "Créé le", value: formatDate(clinic.createdAt) },
            {
              // Last, and always present: the same affordance the table has, at every width, never behind a hover
              // or a long-press. The coarse-pointer 44 px floor in globals.css applies to it like every other link.
              label: "Fiche",
              value: (
                <Link
                  href={`/cabinets/${clinic.clinicId}`}
                  className="underline underline-offset-4"
                  aria-label={`Ouvrir la fiche de ${clinic.name}`}
                >
                  Ouvrir la fiche
                </Link>
              ),
            },
          ]}
        />
      </div>
    </>
  );
}

/**
 * A cabinet's entitlement state, in one place so the table and the card list cannot word it differently.
 *
 * ⚠️ **Text and shape, never colour alone** (AC-6.3). « Suspendu » and « Expiré » have different causes and
 * different remedies, and a reader who cannot distinguish two reds — or is reading a printout — must still be able
 * to tell them apart. The colour is an emphasis on top of a word that already says it.
 *
 * ⚠️ **A cabinet with no entitlement carries the server's own sentence** rather than an em dash: it is FR-13's
 * failure state, not a missing value, and « — » would read as « nous ne savons pas ».
 */
function StateBadge({ clinic }: { clinic: PlatformClinicRow }) {
  const tone =
    clinic.state === "Suspended"
      ? "border-destructive/60 text-destructive"
      : clinic.state === "Expired"
        ? "border-destructive/40 text-destructive"
        : clinic.state === null
          ? "border-destructive/40 text-destructive"
          : "border-border text-muted-foreground";

  const soon = clinic.daysRemaining !== null && clinic.daysRemaining <= 14;

  return (
    <span className="inline-flex flex-wrap items-center gap-1.5">
      <span className={`rounded-full border px-2 py-0.5 text-xs ${tone}`}>{clinic.stateLabel}</span>
      {soon ? (
        <span className="text-xs text-muted-foreground">
          {clinic.daysRemaining === 0 ? "dernier jour" : `${clinic.daysRemaining} j`}
        </span>
      ) : null}
    </span>
  );
}

/**
 * A cabinet's PC de secours, in one place for the table and the card list (`clinic-pc-copy` AC-9.1). The server's
 * words with a shape; the colour only marks a state the vendor must act on.
 */
const RELAY_NEEDS_ACTION = new Set(["late", "off", "mismatch", "stopped", "install-failed", "disk-nearly-full", "clock-wrong"]);

function RelayBadge({ clinic }: { clinic: PlatformClinicRow }) {
  const tone = RELAY_NEEDS_ACTION.has(clinic.relayState)
    ? "border-destructive/40 text-destructive"
    : clinic.relayState === "none"
      ? "border-transparent text-muted-foreground"
      : "border-border text-muted-foreground";

  return <span className={`inline-block rounded-full border px-2 py-0.5 text-xs ${tone}`}>{clinic.relayLabel}</span>;
}

/**
 * A figure the counter pass has actually measured, or the em dash.
 *
 * ⚠️ **Zero and « not measured yet » are different statements** (EC-15), and rendering the second as the first is
 * how a deployment whose nightly pass has never run reads as a portfolio of dead practices. The row's own
 * `countersComputedAt` is the only thing that can tell them apart, so every activity figure goes through here.
 */
function measured(clinic: PlatformClinicRow, value: number): string {
  return clinic.countersComputedAt === null ? EM_DASH : formatCount(value);
}

/**
 * AC-8.2's « consumption against its allowance » as one figure: « 143 / 200 ».
 *
 * ⚠️ **It reads `messagingMeasured`, not `countersComputedAt`.** They are different measurements taken by different
 * passes: the activity counters are the nightly console job's, and this is the reminder counting row the daily messaging
 * pass writes. A cabinet can have one and not the other, and using the wrong flag would show reminder figures as
 * unavailable on a cabinet that is sending fine — or, worse, as zeros on one nothing is counting for (AC-8.3).
 */
function messagingConsumption(clinic: PlatformClinicRow): string {
  return clinic.messagingMeasured
    ? `${formatCount(clinic.messagingConsumed)} / ${formatCount(clinic.messagingAllowance)}`
    : EM_DASH;
}

/**
 * « 8,1 Go / 10 Go · 81 % » — what a cabinet stores against the ceiling in force (`features/camera-photo-import`, phase 3).
 * The share turns amber from 80 % and red from 95 %, the cabinet's own two bell levels, and « perso » marks a ceiling
 * the vendor set for this cabinet rather than the deployment's.
 */
function StorageFigure({ clinic }: { clinic: PlatformClinicRow }) {
  if (clinic.storageQuotaBytes <= 0) return <>{EM_DASH}</>;
  const percent = Math.round((clinic.storageUsedBytes / clinic.storageQuotaBytes) * 100);
  const tone =
    percent >= 95 ? "text-destructive font-medium" : percent >= 80 ? "text-amber-700 dark:text-amber-400 font-medium" : "";
  return (
    <span>
      {formatBytes(clinic.storageUsedBytes)} / {formatBytes(clinic.storageQuotaBytes)}
      <span className={`ms-1 ${tone}`}>· {percent} %</span>
      {clinic.storageQuotaIsCustom ? <span className="ms-1 text-xs text-muted-foreground">(perso)</span> : null}
    </span>
  );
}
