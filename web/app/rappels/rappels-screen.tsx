"use client"
import { runsTheClinic } from "@/lib/auth/can"

import { useCallback, useEffect, useState } from "react"
import { PencilLine, SlidersHorizontal } from "lucide-react"

import { AppShell } from "@/components/app-shell"
import { ClinicGuard } from "@/components/clinic-guard"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { PageHeader } from "@/components/ui/page-header"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetDescription } from "@/components/ui/sheet"
import { DataTablePagination } from "@/components/ui/data-table-pagination"
import { asStatusFilter, type StatusFilter } from "@/components/rappels/delivery-tone"
import { ReminderStatusChips } from "@/components/rappels/reminder-status-chips"
import { ReminderLogTable } from "@/components/rappels/reminder-log-table"
import { ReminderBand } from "@/components/rappels/reminder-band"
import { ReminderMessageSheet } from "@/components/rappels/reminder-message-sheet"
import { REMINDER_SMS_ANCHOR } from "@/components/rappels/reminder-message"
import { useReminderMessage } from "@/components/rappels/use-reminder-message"
import { ForfaitHistoryDialog } from "@/components/rappels/messaging-allowance-history"
import { WhatsAppConnectCard } from "@/components/rappels/whatsapp-connect-card"
import { ReminderSettings } from "@/components/reminder-settings"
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

/**
 * « Rappels » — what the cabinet sends its patients before a visit, and the delivery log.
 *
 * <p>The page, top to bottom (owner, 2026-12-01 — option A of the redesign, after a two-column version with the
 * message editor in a right-hand column read as « super unbalanced »):</p>
 * <ol>
 *   <li>the header, with « Modifier le message » — the one action that changes what patients receive;</li>
 *   <li>one band of equal cells (`reminder-band.tsx`): whether SMS go out and when · what the patient reads · the
 *       forfait, with « Historique » one press away;</li>
 *   <li>the status chips, each counting what it lists, with the period at the row's end;</li>
 *   <li>the log, the whole width, five columns.</li>
 * </ol>
 * <p>The editor is a side sheet (`reminder-message-sheet.tsx`), full screen on a phone: written once a month, it
 * no longer takes a column beside the log that is read every day.</p>
 *
 * <p>Reading the log is open to all staff — it is the secretary fielding « je n'ai rien reçu » who needs it, and a
 * row carries a patient name and a phone masked to two digits. <b>Writing</b> the settings stays admin.</p>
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
  const [messageOpen, setMessageOpen] = useState(false)
  const [historyOpen, setHistoryOpen] = useState(false)

  const [data, setData] = useState<ReminderLogDto | null>(null)

  /*
   * The forfait's own state, tri-state on availability (AC-1.6, EC-16).
   *
   * `available === null` is « we have not asked yet »; `false` is the deployment answering 404, i.e. it does not do
   * vendor-purchased messaging and the forfait is **absent**. Only an explicit 404 means that — every other failure
   * (a network drop is `ApiError(0)`) is a retryable « je n'ai pas pu lire », because « cette installation ne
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

  // The saved message — one read for the band and the sheet. Admin only, like the endpoint behind it.
  const message = useReminderMessage(isAdmin)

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
   * `window.location.search` + `replaceUrl` rather than `useSearchParams` — the repo's idiom, and it keeps this
   * page out of a Suspense boundary. The param is consumed and cleared so a refresh does not re-apply a filter the
   * user has since cleared. Tolerant, like every other deep-link here: an unknown value leaves the filter alone.
   */
  useEffect(() => {
    const incoming = asStatusFilter(new URLSearchParams(window.location.search).get("status"))
    if (incoming) {
      setStatus(incoming)
      replaceUrl("/rappels")
    }
  }, [])

  /** The forfait and its history together: one subject on screen, and a half-loaded pair is worse than a retry. */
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
        // flipping it to false would hide the forfait AND the retry that would fix it.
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
   * The forfait refreshes on the same key as the log, and deliberately gets **no key of its own**:
   * `Features.Messaging` contains queries only, so it emits nothing — and `RealtimeResourceResolverTests` asserts the
   * emitted and declared key sets are equal in both directions, so declaring one here would fail the build.
   *
   * ⚠️ So the figures follow a peer's *settings* edit, and a send incrementing the counter (a background job with no
   * command behind it) is caught up on the next thing that broadcasts, or on a reload.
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
   * an empty log — false the day a cabinet switched SMS on and had not had an appointment since.
   */
  const noChannelSending = data !== null && data.sendingChannels.length === 0 && !isFiltered

  /*
   * AC-4.9 — « en attente de forfait », counted apart from the undifferentiated « Bloqués » it is a subset of: a
   * sentence under the filters rather than a fifth chip, because the rows are `Blocked` like any other and what
   * distinguishes them is the reason. Absent at zero, which is the normal reading.
   */
  const heldByAllowance = data?.heldByAllowance ?? 0
  /**
   * Blocked by the SENDER, not by the forfait — an unapproved template or a number Meta has stopped. Its own
   * sentence, because its own remedy.
   */
  const heldBySender = data?.heldBySender ?? 0

  // Owner, 2026-11-30: WhatsApp is not offered for now. Until the log answers, nothing names it either.
  const whatsAppOffered = data?.whatsAppOffered ?? false
  // The channel is worth a word on a row only when there is more than one it could be.
  const showChannel = whatsAppOffered || rows.some((row) => row.channel !== "SMS")

  // The message can be edited where reminders are included; the band states the « non inclus » case instead.
  const remindersIncluded =
    allowance?.remindersIncluded !== false && message.settings?.remindersIncluded !== false
  const canEditMessage = isAdmin && message.settings !== null && remindersIncluded

  /*
   * `/rappels#rappels-sms` opens the sheet — the empty log's « Activer les rappels SMS » and older links land on
   * it. Opened once the settings have answered, so the sheet never opens empty.
   */
  useEffect(() => {
    const openOnHash = () => {
      if (window.location.hash === `#${REMINDER_SMS_ANCHOR}` && canEditMessage) setMessageOpen(true)
    }
    openOnHash()
    window.addEventListener("hashchange", openOnHash)
    return () => window.removeEventListener("hashchange", openOnHash)
  }, [canEditMessage])

  const setMessageSheet = (open: boolean) => {
    setMessageOpen(open)
    // Closing clears the hash, so the same link opens it again and a reload does not.
    if (!open && window.location.hash === `#${REMINDER_SMS_ANCHOR}`) replaceUrl("/rappels")
  }

  return (
    <ClinicGuard>
      <AppShell contentClassName="flex flex-col gap-4">
        {/*
          « Modifier le message » beside the title from `sm:` — below it the band's status row carries « Modifier »,
          where the thumb already is. « Configurer les canaux » only where the cabinet runs its own gateway
          (`available === false`: no vendor messaging here).
        */}
        <PageHeader
          title="Rappels"
          subtitle="Le SMS envoyé à vos patients avant leur rendez-vous, et le journal des envois."
          actions={
            isAdmin && (
              <>
                {canEditMessage && (
                  <Button
                    variant="outline"
                    className="hidden gap-2 sm:inline-flex"
                    onClick={() => setMessageSheet(true)}
                  >
                    <PencilLine className="size-4" aria-hidden="true" />
                    Modifier le message
                  </Button>
                )}
                {available === false && (
                  <Button variant="outline" className="gap-2" onClick={() => setConfigOpen(true)}>
                    <SlidersHorizontal className="size-4" aria-hidden="true" />
                    Configurer les canaux
                  </Button>
                )}
              </>
            )
          }
        />

        <ReminderBand
          isAdmin={isAdmin}
          message={message}
          smsSending={data ? data.sendingChannels.includes("SMS") : null}
          forfait={{
            available,
            data: allowance,
            loading: allowanceLoading,
            error: allowanceError,
            onRetry: () => void loadAllowance(),
          }}
          onEdit={canEditMessage ? () => setMessageSheet(true) : undefined}
          onOpenHistory={() => setHistoryOpen(true)}
        />

        {/* US-1 — the connection, only where WhatsApp is offered (owner, 2026-11-30: not for now). */}
        {whatsAppOffered && available !== false && (
          <WhatsAppConnectCard data={allowance} isAdmin={isAdmin} onConnected={() => void loadAllowance()} />
        )}

        <section aria-labelledby="rappels-journal" className="flex min-w-0 flex-col gap-3">
          <h2 id="rappels-journal" className="sr-only">
            Messages envoyés
          </h2>

          {/*
            ONE row: the status chips (the filter, each counting what it lists) and, at its end, what else narrows
            the log — the channel where there is more than one, and the period. On a phone the chips scroll sideways
            and the period takes the next line.
          */}
          <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center sm:gap-x-3">
            <ReminderStatusChips
              counts={data?.statusCounts ?? null}
              status={status}
              onPick={setFilter(setStatus)}
            />

            <div className="flex flex-wrap items-center gap-2 lg:ms-auto">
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

              {/* On a phone the pair is ONE row of two equal tracks: wrapped, it left « au » dangling after the
                  first date. A `type="date"` field shrinks once it is given a width (`w-full` in a `minmax(0,1fr)`
                  track); left at `w-auto` it keeps a ~170 px intrinsic width. */}
              <span className="grid w-full grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-1 sm:flex sm:w-auto sm:flex-wrap sm:gap-1.5">
                <Input
                  type="date"
                  value={from}
                  onChange={(e) => setFilter(setFrom)(e.target.value)}
                  aria-label="Du"
                  className="h-9 w-full px-2 tabular-nums sm:w-auto sm:px-3"
                />
                <span className="text-xs text-muted-foreground">au</span>
                <Input
                  type="date"
                  value={to}
                  onChange={(e) => setFilter(setTo)(e.target.value)}
                  aria-label="Au"
                  className="h-9 w-full px-2 tabular-nums sm:w-auto sm:px-3"
                />
              </span>
            </div>
          </div>

          {heldByAllowance > 0 && (
            <p role="status" className="text-sm text-warning-ink">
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
            <p role="status" className="text-sm text-warning-ink">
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

          <ReminderLogTable
            rows={rows}
            loading={loading}
            refreshing={refreshing}
            isFiltered={isFiltered}
            onResetFilters={resetFilters}
            noChannelConfigured={noChannelSending}
            notIncluded={!remindersIncluded}
            onConfigure={canEditMessage ? () => setMessageSheet(true) : undefined}
            loadFailed={logFailed}
            onRetry={load}
            showChannel={showChannel}
          />

          {data && data.page.totalCount > 0 && (
            <DataTablePagination page={data.page} onPageChange={setPage} onPageSizeChange={setPageSize} />
          )}
        </section>

        <ReminderMessageSheet
          open={messageOpen}
          onOpenChange={setMessageSheet}
          onSaved={(dto) => {
            message.replace(dto)
            // The switch decides `sendingChannels` and the empty state: read the log again rather than wait for
            // the broadcast.
            void load()
          }}
        />

        <ForfaitHistoryDialog
          open={historyOpen}
          onOpenChange={setHistoryOpen}
          data={allowanceHistory}
          allowance={allowance}
          loading={allowanceLoading}
          error={allowanceError}
          onRetry={() => void loadAllowance()}
        />

        {/*
          The channels sheet — only reachable where the cabinet runs its own gateway (see the header).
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
