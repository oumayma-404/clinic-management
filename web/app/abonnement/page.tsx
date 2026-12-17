"use client"
import { runsTheClinic } from "@/lib/auth/can"

import { useCallback, useEffect, useRef, useState } from "react"
import Link from "next/link"
import { CalendarClock, CreditCard, Lock, Mail, MessageCircle, Phone, ShieldAlert } from "lucide-react"

import { AppShell } from "@/components/app-shell"
import { ClinicGuard } from "@/components/clinic-guard"
import { ReferralCard } from "@/components/subscription/referral-card"
import { SubscriptionHistoryTable } from "@/components/subscription/subscription-history-table"
import { Badge } from "@/components/ui/badge"
import { AccessDeniedCard } from "@/components/ui/access-denied-card"
import { AppLoader } from "@/components/ui/app-loader"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { EmptyState } from "@/components/ui/empty-state"
import { LoadFailureNotice } from "@/components/ui/load-failure"
import { PageHeader } from "@/components/ui/page-header"
import { statusToneClass, type StatusTone } from "@/components/ui/status-tone"
import { DEFAULT_PAGE_SIZE } from "@/lib/api/paging"
import {
  subscriptionApi,
  type SubscriptionDto,
  type SubscriptionHistoryPageDto,
} from "@/lib/api/subscription"
import { useSession } from "@/lib/auth/session"
import { isNavItemVisible } from "@/lib/nav"
import { useSubscription } from "@/lib/subscription/subscription-context"
import { getErrorMessage } from "@/lib/errors"
import { formatCalendarDay } from "@/lib/format"
import { EXTERNAL_LINK_REL, whatsAppUrl } from "@/lib/whatsapp"
import { ZONES, zoneChipClass } from "@/lib/zones"

/** Whether this deployment works by subscription at all — `unknown` until the probe answers. */
type Availability = "unknown" | "available" | "unavailable"

/**
 * « Abonnement » — where the cabinet stands, what it has paid, and who to call (`clinic-subscription` Part C, US-2).
 *
 * <p><b>Three sections and no others</b>, on the owner's call: l'état, l'historique, nous contacter. « Tarif » and
 * « Comment payer » were withdrawn — the tariff is negotiated before the cabinet ever opens this screen, and the
 * bank details are given by the vendor over the channel the contact card names. The DTO still carries `plans` and
 * `paymentInstructions`; nothing server-side changed, so putting either card back is a render, not a feature.</p>
 *
 * <p><b>Not for a secretary</b> (owner's call, 2026-10-04, reversing AC-2.2): the banner keeps telling her the cover
 * has ended, without a link here. For a doctor the payment **history** is replaced by a stated refusal (AC-2.3).</p>
 *
 * <p><b>A failed read is a retryable state, never « aucun abonnement »</b> (EC-13). The one exception is an explicit
 * **404**, which is the server saying this deployment does not work by subscription (AC-7.1/7.2) — that renders as an
 * explanation, not as an error.</p>
 */
export default function AbonnementPage() {
  const { user, isLoading } = useSession()

  // A wrapper, so the history read below never fires for a role that may not open the page.
  if (isLoading || !isNavItemVisible("/abonnement", user?.role)) {
    return (
      <ClinicGuard>
        <AppShell width="none" gutter={false}>
          {isLoading ? (
            <AppLoader />
          ) : (
            <AccessDeniedCard description="L'abonnement du cabinet est réservé au praticien et à l'administrateur." />
          )}
        </AppShell>
      </ClinicGuard>
    )
  }

  return <AbonnementContent />
}

function AbonnementContent() {
  const { user, isLoading: sessionLoading } = useSession()
  const isAdmin = runsTheClinic(user?.role)

  // ⚠️ The state comes from the provider, not from a second read of the same two endpoints. This page used to fire
  // its own `getMode()` **and** `subscriptionApi.get()` on mount — duplicating what Trigger 0 had already done — and
  // kept a private pair that could disagree with the banner and the rail row; meanwhile the context's `refresh` had
  // zero callers anywhere, so « Réessayer » here propagated to nothing. `enforced` is the same authority
  // (`requiresSubscription === true`) read once per session.
  const { subscription, enforcement, lastError, refresh } = useSubscription()

  const [historyError, setHistoryError] = useState<string | null>(null)
  const [history, setHistory] = useState<SubscriptionHistoryPageDto | null>(null)
  // Starts true so the first committed render is a skeleton, never « Aucun paiement enregistré »: `loadHistory` runs
  // in the effect *after* the render in which the section appears, so the two would otherwise be ordered
  // empty → skeleton → data (§ 13 — a loading skeleton distinct from empty).
  const [historyLoading, setHistoryLoading] = useState(true)
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(DEFAULT_PAGE_SIZE)

  const historyRequestRef = useRef(0)

  // ⚠️ Only an explicit « off » reads as « this deployment has no subscriptions » (AC-7.1/7.2). A probe that could
  // not answer is `unreadable` and falls through to the retryable failure below — a network drop must never render
  // as an absence (EC-13), which is the distinction a single boolean could not carry.
  const availability: Availability =
    enforcement === "off" ? "unavailable" : enforcement === "on" && subscription ? "available" : "unknown"

  const unavailable = availability === "unavailable"
  // The provider swallows read failures on purpose (a banner must not vanish on a blip), which is exactly why it
  // publishes the last one: this screen is the one place that has to show it, with a retry that re-reads the state
  // every other consumer shares rather than a private copy of it.
  const error = subscription ? null : lastError
  const loading = availability === "unknown" && !error && enforcement !== "unreadable"

  const load = useCallback(() => refresh(true), [refresh])

  const loadHistory = useCallback(async () => {
    // The out-of-order guard `patients-table.tsx` already carries: this is re-created on every page/pageSize change,
    // so clicking through pages quickly can land an older response last and render page 2's rows under « 76–100 ».
    const requestId = ++historyRequestRef.current
    setHistoryLoading(true)
    setHistoryError(null)
    try {
      const result = await subscriptionApi.history({ page, pageSize })
      if (historyRequestRef.current !== requestId) return
      setHistory(result)
    } catch (err) {
      if (historyRequestRef.current !== requestId) return
      setHistoryError(getErrorMessage(err))
    } finally {
      if (historyRequestRef.current === requestId) setHistoryLoading(false)
    }
  }, [page, pageSize])

  useEffect(() => {
    // Guarded on the role as well as on availability, so a secretary's browser never issues the request the server
    // would 403 — which is what would otherwise stack an error toast on top of the refusal below.
    if (isAdmin && availability === "available") void loadHistory()
  }, [isAdmin, availability, loadHistory])

  useEffect(() => () => { historyRequestRef.current = -1 }, [])

  return (
    <ClinicGuard>
      <AppShell contentClassName="space-y-6">
        <PageHeader title="Abonnement" subtitle={subtitleFor(subscription, unavailable)} />

        {unavailable ? (
          <EmptyState
            icon={CreditCard}
            chipClassName={zoneChipClass(ZONES.config)}
            title="Cette installation ne fonctionne pas par abonnement"
            description="Votre licence est permanente : rien n'expire et aucun renouvellement n'est nécessaire. Cet écran n'a donc rien à afficher ici."
            action={
              <Button asChild variant="outline" className="min-h-11">
                <Link href="/appointments">Retour à l'agenda</Link>
              </Button>
            }
          />
        ) : error ? (
          <LoadFailureNotice
            message="Votre abonnement n'a pas pu être chargé."
            detail="Cela ne change rien à votre abonnement lui-même."
            onRetry={load}
          />
        ) : loading ? (
          <div className="grid gap-6 lg:grid-cols-2">
            {Array.from({ length: 2 }).map((_, i) => (
              <Card key={i}>
                <CardContent className="space-y-3 py-8">
                  <div className="h-5 w-1/3 animate-pulse rounded bg-muted/60" />
                  <div className="h-10 w-2/3 animate-pulse rounded bg-muted/60" />
                  <div className="h-4 w-1/2 animate-pulse rounded bg-muted/60" />
                </CardContent>
              </Card>
            ))}
          </div>
        ) : subscription ? (
          <>
            {/*
              Single column up to `lg:`, two above it. Deliberately `lg:` and not `md:`: a tablet portrait is 820 px
              and already past `md:`, and the spec asks for a single column at a readable measure there rather than
              two narrow ones (« do not stretch to two just because the width allows it »).
            */}
            <div className="grid gap-6 lg:grid-cols-2">
              <StateCard subscription={subscription} />
              <ContactCard subscription={subscription} />
            </div>

            {/* clinic-referral: the owner's — the remise is about what the cabinet pays APEXA. */}
            {isAdmin && <ReferralCard />}

            <section className="space-y-3" aria-labelledby="historique-abonnement">
              <h2 id="historique-abonnement" className="text-lg font-semibold text-foreground">
                Historique de l&apos;abonnement
              </h2>
              {sessionLoading ? (
                <AppLoader className="py-6" />
              ) : isAdmin ? (
                <SubscriptionHistoryTable
                  data={history}
                  loading={historyLoading}
                  error={historyError}
                  onRetry={() => void loadHistory()}
                  onPageChange={setPage}
                  onPageSizeChange={(size) => {
                    setPageSize(size)
                    setPage(1)
                  }}
                />
              ) : (
                /*
                 * Rendered *instead of* the table, so its fetch never fires (AC-2.3). The state, the date and the
                 * contact details above stay fully readable — this withholds one section, not the screen.
                 *
                 * ⚠️ An `EmptyState`, deliberately **not** `AccessDeniedCard`. That component is a whole-screen
                 * refusal: its root is `min-h-full items-center justify-center p-6`, whose centring resolves against
                 * `<main>` and therefore needs `width="none"` on the AppShell (which this page does not pass), and
                 * its only control is a `backHref` defaulting to « Retour à l'agenda » — navigating a secretary off
                 * the page she was sent to by a refused save, away from the contact details she came for.
                 */
                <EmptyState
                  icon={Lock}
                  size="compact"
                  chipClassName={zoneChipClass(ZONES.config)}
                  title="Historique réservé aux administrateurs"
                  description="Le détail des paiements de l'abonnement — dates, montants, références — est réservé aux administrateurs du cabinet. L'état de l'abonnement et nos coordonnées restent visibles ci-dessus."
                />
              )}
            </section>
          </>
        ) : null}
      </AppShell>
    </ClinicGuard>
  )
}

/** A fact under the title, never a paraphrase of the page. */
function subtitleFor(subscription: SubscriptionDto | null, unavailable: boolean): string | undefined {
  if (unavailable) return "Licence permanente — aucun abonnement à renouveler."
  if (!subscription) return undefined
  if (subscription.endsOn === null) return `${subscription.stateLabel} · sans échéance`
  return `${subscription.stateLabel} · jusqu'au ${formatCalendarDay(subscription.endsOn)}`
}

/**
 * State, date and countdown.
 *
 * <p><b>Text and an icon, never colour alone.</b> The badge carries the state's own French word, so « Expiré » is
 * legible in greyscale and to a screen reader — the tone only reinforces it.</p>
 */
function StateCard({ subscription }: { subscription: SubscriptionDto }) {
  const tone = stateTone(subscription.state)

  return (
    <Card>
      <CardHeader className="gap-2">
        <div className="flex items-center gap-3">
          <span
            aria-hidden="true"
            className={`flex size-8 shrink-0 items-center justify-center rounded-lg ${zoneChipClass(ZONES.config)}`}
          >
            <CalendarClock className="size-4" />
          </span>
          <CardTitle>État de l'abonnement</CardTitle>
        </div>
        <CardDescription>{planSentence(subscription)}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <Badge className={statusToneClass(tone)} variant="secondary">
            {subscription.stateLabel}
          </Badge>
          {subscription.daysRemaining !== null && (
            <span className="text-sm text-muted-foreground">
              {subscription.daysRemaining === 0
                ? "Dernier jour d'utilisation"
                : `${subscription.daysRemaining} jour${subscription.daysRemaining > 1 ? "s" : ""} restant${
                    subscription.daysRemaining > 1 ? "s" : ""
                  }`}
            </span>
          )}
        </div>

        <p className="text-sm text-foreground">
          {/* AC-2.5: an entitlement with no end date says so in words. A far-future date would be a sentence
              nobody can act on, and there is no date to name here — there is genuinely no expiry. */}
          {/* ⚠️ The past tense is chosen by `state === "Expired"`, NOT by `allowsWrites`, which is false for two
              different reasons. A suspension makes the cabinet read-only while touching no ledger entry — that is
              what makes lifting it restore the entitlement exactly — so `endsOn` still names a date in the FUTURE,
              and forking on `allowsWrites` printed « A expiré le 09/09/2026 » on the 11th of August: a past tense
              about a date a month away, and a false claim, since the cover had not expired at all. The suspension
              is stated on its own line below; this line is only ever about the entitlement. The banner one folder
              over already branched on `state` and said so in its own comment — the reasoning existed and this
              screen did not apply it. */}
          {subscription.endsOn === null
            ? "Sans échéance — cet abonnement n'expire pas."
            : `${subscription.state === "Expired" ? "A expiré le" : "Valable jusqu'au"} ${formatCalendarDay(subscription.endsOn)} inclus.`}
        </p>

        {subscription.suspensionReason && (
          <p role="status" className="flex items-start gap-2 rounded-lg bg-destructive-wash p-3 text-sm">
            <ShieldAlert className="mt-0.5 size-4 shrink-0 text-destructive" aria-hidden="true" />
            <span className="min-w-0">
              <span className="font-medium text-foreground">Accès suspendu. </span>
              {subscription.suspensionReason}
            </span>
          </p>
        )}

        {!subscription.allowsWrites && !subscription.suspensionReason && (
          <p role="status" className="rounded-lg bg-warning-wash p-3 text-sm text-foreground">
            Vous pouvez toujours consulter, imprimer et exporter toutes vos données. Seul l'enregistrement de
            nouvelles informations est suspendu jusqu'au renouvellement.
          </p>
        )}
      </CardContent>
    </Card>
  )
}


/**
 * « Contactez-nous ». Every channel is a real link, so a phone can message, dial and mail from the screen.
 *
 * <p><b>WhatsApp leads</b> — it is the channel the vendor answers on, and it is built from the same
 * `contactPhone` the « Appeler » row uses, through `whatsAppUrl`: the one place a `wa.me` URL is composed in
 * this app, so a number the product cannot message renders no row rather than a link onto Meta's own error
 * page. `null` is the honest answer for an unparseable number, which is why there is no fallback.</p>
 */
function ContactCard({ subscription }: { subscription: SubscriptionDto }) {
  // WhatsApp may be a different number from the one « Appeler » dials.
  const whatsapp = whatsAppUrl(subscription.whatsAppPhone?.trim() || subscription.contactPhone)
  const hasContact = Boolean(whatsapp || subscription.contactEmail || subscription.contactPhone)

  return (
    <Card>
      <CardHeader className="gap-2">
        <div className="flex items-center gap-3">
          <span
            aria-hidden="true"
            className={`flex size-8 shrink-0 items-center justify-center rounded-lg ${zoneChipClass(ZONES.config)}`}
          >
            <MessageCircle className="size-4" />
          </span>
          <CardTitle>Contactez-nous</CardTitle>
        </div>
        <CardDescription>
          Pour votre abonnement, un paiement ou une question sur le logiciel.
        </CardDescription>
      </CardHeader>
      <CardContent>
        {hasContact ? (
          <ul className="space-y-2 text-sm">
            {whatsapp && (
              <li>
                <a
                  href={whatsapp}
                  target="_blank"
                  rel={EXTERNAL_LINK_REL}
                  className="inline-flex items-center gap-2 text-success underline underline-offset-2 coarse:min-h-11 hover-hover:hover:no-underline"
                >
                  <MessageCircle className="size-4 shrink-0" aria-hidden="true" />
                  {/* Just « WhatsApp » — the number is the row directly below, and printing it twice reads as two numbers. */}
                  <span>WhatsApp</span>
                </a>
              </li>
            )}
            {subscription.contactPhone && (
              <li>
                <a
                  href={`tel:${subscription.contactPhone.replace(/\s/g, "")}`}
                  className="inline-flex items-center gap-2 text-primary underline underline-offset-2 coarse:min-h-11 hover-hover:hover:no-underline"
                >
                  <Phone className="size-4 shrink-0" aria-hidden="true" />
                  {subscription.contactPhone}
                </a>
              </li>
            )}
            {subscription.contactEmail && (
              <li>
                <a
                  href={`mailto:${subscription.contactEmail}`}
                  className="inline-flex items-center gap-2 text-primary underline underline-offset-2 coarse:min-h-11 hover-hover:hover:no-underline"
                >
                  <Mail className="size-4 shrink-0" aria-hidden="true" />
                  <span className="[overflow-wrap:anywhere]">{subscription.contactEmail}</span>
                </a>
              </li>
            )}
          </ul>
        ) : (
          <p className="text-sm text-muted-foreground">
            Aucune coordonnée n&apos;est publiée sur cette installation.
          </p>
        )}
      </CardContent>
    </Card>
  )
}

/** « Suspendu » and « Expiré » are both bad news, but only one is fixed by paying — so they do not share a tone. */
function stateTone(state: SubscriptionDto["state"]): StatusTone {
  switch (state) {
    case "Active":
      return "positive"
    case "Trial":
      return "accepted"
    case "Expired":
      return "active"
    case "Suspended":
      return "negative"
  }

  // Unreachable per the union, so exhaustiveness checking is preserved and a new member is still a `tsc` error —
  // but `apiGet` validates no shape, so a state added server-side ahead of this build would otherwise fall off the
  // end and return `undefined`. `statusToneClass` happens to absorb that today; accidental safety is not safety.
  return "neutral"
}

/** The forfait, or the honest absence of one — a default would read as a commercial choice nobody made. */
function planSentence(subscription: SubscriptionDto): string {
  return subscription.planLabel
    ? `Forfait ${subscription.planLabel}`
    : "Aucun forfait n'est encore associé à ce cabinet."
}
