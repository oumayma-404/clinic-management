"use client"
import { runsTheClinic } from "@/lib/auth/can"

import { useCallback, useEffect, useState } from "react"
import { SlidersHorizontal, X } from "lucide-react"

import { AppShell } from "@/components/app-shell"
import { ClinicGuard } from "@/components/clinic-guard"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { PageHeader } from "@/components/ui/page-header"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetDescription } from "@/components/ui/sheet"
import { STATUS_TONE_CLASS } from "@/components/ui/status-tone"
import { DataTablePagination } from "@/components/ui/data-table-pagination"
import {
  DELIVERY_LABEL_PLURAL,
  DELIVERY_TONE,
  asStatusFilter,
  type StatusFilter,
} from "@/components/rappels/delivery-tone"
import { ReminderCounters } from "@/components/rappels/reminder-counters"
import { ReminderLogTable } from "@/components/rappels/reminder-log-table"
import { MessagingAllowanceCard } from "@/components/rappels/messaging-allowance-card"
import { WhatsAppConnectCard } from "@/components/rappels/whatsapp-connect-card"
import { MessagingAllowanceHistory } from "@/components/rappels/messaging-allowance-history"
import { ReminderSettings } from "@/components/reminder-settings"
import { REMINDER_SMS_ANCHOR, ReminderSmsCard } from "@/components/reminder-sms-card"
import { ZONES, zoneChipClass } from "@/lib/zones"
import { reminderSettingsApi, type ReminderLogDto } from "@/lib/api/reminder-settings"
import {
  reminderAllowanceApi,
  type ReminderAllowanceDto,
  type ReminderAllowanceHistoryDto,
} from "@/lib/api/reminder-allowance"
import { ApiError } from "@/lib/api/client"
import { useSession } from "@/lib/auth/session"
import { useClinicRealtime } from "@/lib/realtime/use-clinic-realtime"
import { RealtimeResource } from "@/lib/realtime/clinic-hub"
import { showErrorToast } from "@/lib/errors"
import { quoteFr } from "@/lib/format"
import { cn } from "@/lib/utils"
import { replaceUrl } from "@/lib/history"

/** How far back the log looks by default. Wide enough that last week's failure is on the first screen. */
const DEFAULT_WINDOW_DAYS = 14

/**
 * How far AHEAD it looks (owner, 2026-11-30: « make the best ui »). The window is on the send date, so ending it
 * today hid every reminder still queued — « En attente · 5 » above a list reading « 0 sur la période ». A month
 * ahead covers the 48 h send time with room; the list is newest-first, so the queued ones lead.
 */
const DEFAULT_AHEAD_DAYS = 30

type ChannelFilter = "all" | "SMS" | "WhatsApp"

const MESSAGE_CHIP = `flex size-8 shrink-0 items-center justify-center rounded-lg ${zoneChipClass(ZONES.ops)}`

/**
 * « Rappels » — the delivery log for outbound patient messages, with the channel configuration behind it.
 *
 * <p>The configuration used to be a card at the bottom of « Paramètres », with a twenty-row status list under it.
 * That got the priority backwards: credentials are set roughly once, whereas « est-ce que ce patient a bien reçu
 * son SMS ? » is asked every day. Here the log <b>is</b> the page and the configuration is a button.</p>
 *
 * <p><b>The order of the page is the whole design</b>, and it was wrong twice over before this pass. Three cards —
 * the WhatsApp connection, the forfait figures and the monthly history — sat between the filters and the log, so
 * the thing the screen exists for started at the <i>seventh</i> block. And the four counters were flat white cells
 * restating the numbers that the five status chips directly beneath them <i>also</i> carried. Now:</p>
 * <ol>
 *   <li>the counters carry the colour and <b>are</b> the filter, so the chips are gone;</li>
 *   <li>the forfait keeps its place at the top as one line with a meter — « combien me reste-t-il ? » is the
 *       question a secretary arrives with — while the connection and the history move down;</li>
 *   <li>the log is the fifth block, above the fold on a desk machine;</li>
 *   <li>« Configuration » closes the page, on the quiet end of the palette, because it is read rarely.</li>
 * </ol>
 *
 * <p>Reading the log is open to all staff — it is the secretary fielding « je n'ai rien reçu » who needs it, and a
 * row carries a patient name and a phone masked to two digits. <b>Writing</b> the channel settings stays admin.</p>
 *
 * <p>⚠️ <b>Superseded layout notes above, kept for their reasons</b> (owner, 2026-11-30): the page is now TWO columns
 * from `xl:` — the log on the left, and on the right a 22 rem panel holding the message itself
 * (`reminder-sms-card.tsx` — the switch, the send time, the text and its preview, no longer in « Paramètres »),
 * the forfait and its history. Below `xl:` the panel comes first, each card folded to one line.</p>
 */
export function RappelsScreen() {
  const { user } = useSession()
  const isAdmin = runsTheClinic(user?.role)

  const [status, setStatus] = useState<StatusFilter>("all")
  const [channel, setChannel] = useState<ChannelFilter>("all")
  const [from, setFrom] = useState(() => isoDaysAgo(DEFAULT_WINDOW_DAYS))
  const [to, setTo] = useState(() => isoDaysAgo(-DEFAULT_AHEAD_DAYS))
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(25)
  const [configOpen, setConfigOpen] = useState(false)

  const [data, setData] = useState<ReminderLogDto | null>(null)

  /*
   * The forfait section's own state, tri-state on availability (AC-1.6, EC-16).
   *
   * `available === null` is « we have not asked yet »; `false` is the deployment answering 404, i.e. it does not do
   * vendor-purchased messaging and the whole section is **absent**. Only an explicit 404 means that — every other
   * failure (a network drop is `ApiError(0)`) is a retryable « je n'ai pas pu lire », because « cette installation ne
   * fonctionne pas comme ça » and « la lecture a échoué » are opposite facts with the same blank picture. This is
   * `/abonnement`'s own rule, one screen over.
   */
  const [available, setAvailable] = useState<boolean | null>(null)
  const [allowance, setAllowance] = useState<ReminderAllowanceDto | null>(null)
  const [allowanceHistory, setAllowanceHistory] = useState<ReminderAllowanceHistoryDto | null>(null)
  const [allowanceLoading, setAllowanceLoading] = useState(true)
  const [allowanceError, setAllowanceError] = useState<string | null>(null)
  // `loading` is first paint only; a filter change sets `refreshing` and keeps the rows on screen. Blanking the
  // table on every keystroke or chip tap is what makes a filtered list feel like it is reloading the page.
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  /** Band C — the log read failed. Distinct from « no rows », which is a fact about the practice. */
  const [logFailed, setLogFailed] = useState(false)

  const isFiltered = status !== "all" || channel !== "all"

  const load = useCallback(async () => {
    const first = data === null
    if (first) setLoading(true)
    else setRefreshing(true)
    try {
      const result = await reminderSettingsApi.log({
        status: status === "all" ? undefined : status,
        channel: channel === "all" ? undefined : channel,
        from: from || undefined,
        to: to || undefined,
        page,
        pageSize,
      })
      setData(result)
      setLogFailed(false)
    } catch (error) {
      // Band C — recorded as a FAILURE, not only toasted. A toast expires and leaves « Aucun message pour le
      // moment » on screen, which is a claim about the practice's reminders made out of a network error.
      setLogFailed(true)
      showErrorToast(error, "Le journal des rappels n'a pas pu être chargé.")
    } finally {
      setLoading(false)
      setRefreshing(false)
    }
    // `data` is read only to decide skeleton-vs-dim; depending on it would refetch after every load.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status, channel, from, to, page, pageSize])

  /*
   * Deep-link from the notification bell: a failed-reminder notification lands here with `?status=failed`.
   *
   * `window.location.search` + `replaceState` rather than `useSearchParams` — the repo's idiom, and it keeps this
   * page out of a Suspense boundary. The param is consumed and cleared so a refresh does not re-apply a filter the
   * user has since cleared. Tolerant, like every other deep-link here: an unknown value leaves the filter alone
   * rather than refusing — which is what `asStatusFilter` returning `null` means.
   */
  useEffect(() => {
    const incoming = asStatusFilter(new URLSearchParams(window.location.search).get("status"))
    if (incoming) {
      setStatus(incoming)
      replaceUrl("/rappels")
    }
  }, [])

  /**
   * The forfait section's read. Both endpoints together, because the strip and the history are one subject on
   * screen — even now that they sit at opposite ends of the page — and a half-loaded pair is worse than a retry.
   */
  const loadAllowance = useCallback(async () => {
    setAllowanceLoading(true)
    try {
      const [current, history] = await Promise.all([
        reminderAllowanceApi.current(),
        reminderAllowanceApi.history(),
      ])
      setAllowance(current)
      setAllowanceHistory(history)
      setAllowanceError(null)
      setAvailable(true)
    } catch (error) {
      // Only an explicit 404 means « this deployment does not do vendor messaging » — see the state's own note.
      if (error instanceof ApiError && error.status === 404) {
        setAvailable(false)
        setAllowanceError(null)
      } else {
        setAllowanceError(
          error instanceof Error ? error.message : "Le forfait de rappels n'a pas pu être lu.",
        )
        // Leave `available` as it was: a failed read says nothing about whether the feature exists here, and
        // flipping it to false would hide the section AND the retry that would fix it.
      }
    } finally {
      setAllowanceLoading(false)
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  useEffect(() => {
    void loadAllowance()
  }, [loadAllowance])

  // A dispatched or failed reminder changes this page under the viewer, and the job runs every minute.
  useClinicRealtime(RealtimeResource.Clinics, load)

  /*
   * The forfait refreshes on the same key as the log above, and deliberately gets **no key of its own**:
   * `Features.Messaging` contains queries only, so it emits nothing — and `RealtimeResourceResolverTests` asserts the
   * emitted and declared key sets are equal in both directions, so declaring one here would fail the build.
   *
   * ⚠️ What that means in practice: the figures follow a peer's *settings* edit, and the warning rows arrive on the
   * bell's own `notifications` key. A send incrementing the counter is a background job with no command behind it, so
   * nothing broadcasts for it — the numbers catch up on the next thing that does, or on a reload. That is a fact worth
   * knowing rather than a gap to paper over with a poll: the practice reads this screen to decide something, not to
   * watch it tick.
   */
  useClinicRealtime(RealtimeResource.Clinics, loadAllowance)

  // Any filter change returns to page 1: keeping the page number lands the user on page 4 of a 2-page result —
  // an empty table over data that matched.
  const setFilter = <T,>(setter: (v: T) => void) => (value: T) => {
    setter(value)
    setPage(1)
  }

  const resetFilters = () => {
    setStatus("all")
    setChannel("all")
    setFrom(isoDaysAgo(DEFAULT_WINDOW_DAYS))
    setTo(isoDaysAgo(-DEFAULT_AHEAD_DAYS))
    setPage(1)
  }

  const rows = data?.page.items ?? []

  /*
   * "No channel can send" comes from the server (`sendingChannels`), on the same read. It used to be INFERRED from
   * an empty log — reasonable while nothing could send, and false the day a cabinet switched SMS on and had not had
   * an appointment since: the page said « Ni SMS ni WhatsApp n'est configuré » right after the switch.
   */
  const noChannelSending = data !== null && data.sendingChannels.length === 0 && !isFiltered

  /*
   * AC-4.9 — « en attente de forfait », counted apart from the undifferentiated « Bloqués » it is a subset of.
   *
   * It is a sentence under the counters rather than a fifth tile, and that is deliberate twice over: four figures at
   * 320 px are already two rows of two, and — more to the point — a fifth counter would present it as a fifth *state*
   * when the rows are `Blocked` like any other. What distinguishes them is the reason, which is why it reads as a
   * breakdown of the number above it. Absent entirely at zero, which is the normal reading.
   */
  const heldByAllowance = data?.heldByAllowance ?? 0
  /**
   * Blocked by the SENDER, not by the forfait — an unapproved template or a number Meta has stopped.
   *
   * ⚠️ Its own sentence, because its own remedy. These rows were inside `heldByAllowance`, so a reminder the log's
   * own badge reads « numéro » told the practice it was « en attente de forfait » — and « ils partiront dès que
   * nous augmentons votre forfait » is then a promise about the wrong thing entirely.
   */
  const heldBySender = data?.heldBySender ?? 0

  // Owner, 2026-11-30: WhatsApp is not offered for now. Until the log answers, nothing names it either.
  const whatsAppOffered = data?.whatsAppOffered ?? false
  // The channel is worth a word on a row only when there is more than one it could be.
  const showChannel = whatsAppOffered || rows.some((row) => row.channel !== "SMS")

  /** « Activer les rappels SMS » from the empty log: the message panel is on this page — open it and go there. */
  const openMessagePanel = () => {
    window.location.hash = REMINDER_SMS_ANCHOR
    document.getElementById(REMINDER_SMS_ANCHOR)?.scrollIntoView({ behavior: "smooth", block: "start" })
  }

  return (
    <ClinicGuard>
      <AppShell contentClassName="flex flex-col gap-5">
        {/*
          The shared `PageHeader` — the zone's icon chip, the band behind the title and the « Gestion » eyebrow come
          from the route. « Configurer les canaux » is offered only where the cabinet runs its own gateway
          (`available === false`: no vendor messaging here); where we send, that sheet held nothing to set.
        */}
        <PageHeader
          title="Rappels"
          subtitle="Le SMS envoyé à vos patients avant leur rendez-vous, et le journal des envois."
          actions={
            isAdmin &&
            available === false && (
              <Button variant="outline" className="gap-2" onClick={() => setConfigOpen(true)}>
                <SlidersHorizontal className="h-4 w-4" />
                Configurer les canaux
              </Button>
            )
          }
        />

        {/*
          Two columns from `xl:` (owner, 2026-11-30: « the messages sent table next to it, optimise space »): the
          log, which is what the page is opened for, and beside it a 22 rem panel saying what is sent and how much is
          left. Below `xl:` one column, the panel FIRST and folded to one line each — the message card collapses to
          its summary (`reminder-sms-card.tsx`), the history to its heading — so the log still starts high on a phone.

          ⚠️ `minmax(0,1fr)` and `min-w-0` on both children: a grid item's default `min-width: auto` refuses to
          shrink below its content, and the log's date inputs alone would push the page sideways at 1280 px.
          ⚠️ Not sticky: the panel is taller than a 730 px window once the message is open, and a sticky column
          taller than the viewport hides its own « Enregistrer » until the log beside it has been scrolled through.
        */}
        <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1fr)_22rem]">
          <aside aria-label="Votre rappel et votre forfait" className="flex min-w-0 flex-col gap-4 xl:order-2">
            {/* ⚠️ Rendered only where the deployment answered something other than 404 (AC-1.6, EC-16): on a clinic's
                own PC there is no forfait at all — absent, not present-and-refusing. `available === null` still
                renders, so it shows its own skeleton on first paint. */}
            {available !== false && (
              <MessagingAllowanceCard
                data={allowance}
                loading={allowanceLoading}
                error={allowanceError}
                onRetry={() => void loadAllowance()}
              />
            )}

            {/* Not shown while the vendor has not included reminders: the forfait card above says so, and there is
                nothing to set. The read behind it is AdminOnly too. */}
            {isAdmin && allowance?.remindersIncluded !== false && <ReminderSmsCard chipClassName={MESSAGE_CHIP} />}

            {available !== false && (
              <MessagingAllowanceHistory
                data={allowanceHistory}
                loading={allowanceLoading}
                error={allowanceError}
                onRetry={() => void loadAllowance()}
              />
            )}

            {/* US-1 — the connection, only where WhatsApp is offered (owner, 2026-11-30: not for now). */}
            {whatsAppOffered && available !== false && (
              <WhatsAppConnectCard data={allowance} isAdmin={isAdmin} onConnected={() => void loadAllowance()} />
            )}
          </aside>

          <section aria-labelledby="rappels-journal" className="flex min-w-0 flex-col gap-4 xl:order-1">
            {/* The counters, which are also the status filter — see `reminder-counters.tsx`. */}
            <ReminderCounters data={data} status={status} onPick={setFilter(setStatus)} />

            {heldByAllowance > 0 && (
              <p role="status" className="-mt-2 text-sm text-warning-ink">
                {heldByAllowance === 1
                  ? "1 rappel est en attente de forfait"
                  : `${heldByAllowance.toLocaleString("fr-TN")} rappels sont en attente de forfait`}{" "}
                — ils partiront dès que nous augmentons votre forfait.{" "}
                <button
                  type="button"
                  onClick={() => setFilter(setStatus)("blocked")}
                  className="touch-target underline"
                >
                  Voir lesquels
                </button>
              </p>
            )}

            {whatsAppOffered && heldBySender > 0 && (
              <p role="status" className="-mt-2 text-sm text-warning-ink">
                {heldBySender === 1
                  ? "1 rappel WhatsApp est bloqué par la connexion"
                  : `${heldBySender.toLocaleString("fr-TN")} rappels WhatsApp sont bloqués par la connexion`}{" "}
                — le modèle de message n&apos;est pas encore validé, ou le numéro a été suspendu. Ce n&apos;est pas une
                question de forfait&nbsp;: nous nous en occupons.{" "}
                <button
                  type="button"
                  onClick={() => setFilter(setStatus)("blocked")}
                  className="touch-target underline"
                >
                  Voir lesquels
                </button>
              </p>
            )}

            {/*
              The log's own heading row: what it is, how many, and only what NARROWS it — the period, the channel
              where there is more than one, and the pill naming an active status filter with the way to clear it.
            */}
            <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
              <h2 id="rappels-journal" className="me-auto flex flex-wrap items-baseline gap-x-2 text-base font-semibold">
                Messages
                {data && (
                  <span className="text-sm font-normal tabular-nums text-muted-foreground">
                    {data.page.totalCount.toLocaleString("fr-TN")} sur la période
                  </span>
                )}
              </h2>

              {whatsAppOffered && (
                <Select value={channel} onValueChange={(v) => setFilter(setChannel)(v as ChannelFilter)}>
                  <SelectTrigger size="sm" className="w-40" aria-label="Canal">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">Tous les canaux</SelectItem>
                    <SelectItem value="SMS">SMS</SelectItem>
                    <SelectItem value="WhatsApp">WhatsApp</SelectItem>
                  </SelectContent>
                </Select>
              )}

              {/* ⚠️ `flex-wrap` on the pair: a `type="date"` field has a ~170 px intrinsic width it will not go
                  below, so the two plus « au » are wider than a 390 px phone's content box. */}
              <span className="flex flex-wrap items-center gap-1.5">
                <Input
                  type="date"
                  value={from}
                  onChange={(e) => setFilter(setFrom)(e.target.value)}
                  aria-label="Du"
                  className="h-8 w-auto max-w-full tabular-nums"
                />
                <span className="text-xs text-muted-foreground">au</span>
                <Input
                  type="date"
                  value={to}
                  onChange={(e) => setFilter(setTo)(e.target.value)}
                  aria-label="Au"
                  className="h-8 w-auto max-w-full tabular-nums"
                />
              </span>

              {status !== "all" && (
                <button
                  type="button"
                  aria-label={`Retirer le filtre ${quoteFr(DELIVERY_LABEL_PLURAL[status])}`}
                  onClick={() => setFilter(setStatus)("all")}
                  className={cn(
                    "touch-target inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full px-3 text-sm font-medium",
                    STATUS_TONE_CLASS[DELIVERY_TONE[status]],
                  )}
                >
                  {DELIVERY_LABEL_PLURAL[status]}
                  <X aria-hidden="true" className="size-3.5" />
                </button>
              )}
            </div>

            <ReminderLogTable
              rows={rows}
              loading={loading}
              refreshing={refreshing}
              isFiltered={isFiltered}
              onResetFilters={resetFilters}
              noChannelConfigured={noChannelSending}
              onConfigure={isAdmin ? openMessagePanel : undefined}
              loadFailed={logFailed}
              onRetry={load}
              showChannel={showChannel}
            />

            {data && data.page.totalCount > 0 && (
              <DataTablePagination page={data.page} onPageChange={setPage} onPageSizeChange={setPageSize} />
            )}
          </section>
        </div>

        {/*
          The channels sheet — only reachable where the cabinet runs its own gateway (see the header). The existing
          `ReminderSettings` component, moved rather than rewritten.
          ⚠️ The scroll belongs to an INNER wrapper, never to `SheetContent`: `ui/sheet.tsx` pins its ✕ against the
          content element, so scrolling the content would scroll the close button out of the viewport.
        */}
        <Sheet open={configOpen} onOpenChange={setConfigOpen}>
          <SheetContent side="right" className="w-full sm:max-w-xl">
            <SheetHeader>
              <SheetTitle>Canaux de rappel</SheetTitle>
              <SheetDescription>
                Réglages propres à ce cabinet. Les champs laissés vides héritent de la configuration de
                l&apos;installation.
              </SheetDescription>
            </SheetHeader>
            <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-6">
              <ReminderSettings />
            </div>
          </SheetContent>
        </Sheet>
      </AppShell>
    </ClinicGuard>
  )
}

/** `yyyy-MM-dd` n days back, through local date parts — never `toISOString`, which converts to UTC first. */
function isoDaysAgo(days: number): string {
  const d = new Date()
  d.setDate(d.getDate() - days)
  const m = String(d.getMonth() + 1).padStart(2, "0")
  const day = String(d.getDate()).padStart(2, "0")
  return `${d.getFullYear()}-${m}-${day}`
}
