"use client"
import { runsTheClinic } from "@/lib/auth/can"

import { useState, useEffect, useRef } from 'react'
import { useRouter } from 'next/navigation'
import { useSession } from '@/lib/auth/session'
import { isNavItemVisible } from '@/lib/nav'
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar"
import { ConnectivityIndicator } from "@/components/connectivity-indicator"
import { LoadFailureNotice } from "@/components/ui/load-failure"
import { NotificationPanel } from "@/components/notification-panel"
import { StaffChatLauncher } from "@/components/staff-chat/staff-chat-launcher"
import { HelpMenu } from "@/components/help-menu"
import { NextPatientPill } from "@/components/waiting-room/next-patient-pill"
import { BorneLink } from "@/components/team/borne-link"
import { ClockChip } from "@/components/team/clock-chip"
import { useClockStatus } from "@/components/team/clock-in-gate"
import { OPEN_SCHEMA_EVENT, SCHEMA_DEEP_LINK } from "@/components/team/schema-setter"
import { ClockDialog, SignOutPrompt } from "@/components/team/sign-out-prompt"
import { PostVisitReviewPopup } from "@/components/post-visit-review-popup"
import { FeedbackPromptCard } from "@/components/feedback/feedback-prompt-card"
import { useNotifications } from "@/lib/hooks/use-notifications"
import { appointmentsApi } from "@/lib/api/appointments"
import { patientsApi } from "@/lib/api/patients"
import type { NotificationDto, PatientDto } from "@/lib/api/types"
import { RELAY_CARD_ID } from "@/lib/api/relay"
import { USERS_LEAVE_TAB, USERS_LEAVE_TAB_EVENT } from "@/lib/staff-leave"
import { formatPatientNumber } from "@/lib/format"
import { cn } from "@/lib/utils"
import { Bell, Search, LogOut, KeyRound, Loader2, UserCircle, Monitor, Sun, Moon, ArrowLeft } from "lucide-react"
import { useTheme } from "next-themes"
import { useMediaQuery } from "@/lib/hooks/use-media-query"
import { useUserStatus } from "@/lib/hooks/use-user-status"
import { ficheHref } from "@/lib/visits/fiche-door"

/** Paramètres → « Équipe », where the bornes and the schémas are set up. */
const TEAM_SETTINGS_HREF = "/settings#equipe"

/** A term worth asking for: two characters, or one digit — « 7 » is patient N° 7. */
const isSearchable = (term: string) => term.length >= 2 || /^\d$/.test(term)

export function DashboardHeader() {
  const { user, isLoading, mode, logout } = useSession()
  const router = useRouter()
  // The borne probe is a request per page load; a cabinet without the pointage has no borne to find.
  const attendanceEnabled = useUserStatus().data?.clinic?.attendanceEnabled === true
  // `theme` (the stored choice, including « système ») drives the radio; `resolvedTheme` would collapse
  // système into whichever concrete theme the OS currently reports and tick the wrong row.
  const { theme, setTheme } = useTheme()
  /*
   * True only when the app is running installed (AC-37). `display-mode: standalone` is the media query the
   * manifest's own `display` field drives, so this reads the real state rather than sniffing the user agent.
   * ⚠️ Not `useMediaQuery` with a width — this has nothing to do with size: an installed app on a 1440px
   * desktop also has no browser back button.
   */
  const isStandalone = useMediaQuery("(display-mode: standalone)")
  // No `useSidebar()` here any more: the drawer is opened from « Plus » in the bottom bar (AC-7), so the header
  // no longer touches sidebar state at all.

  const [notifOpen, setNotifOpen] = useState(false)
  // pointage-obligatoire AC-7: present today, « Se déconnecter » asks first.
  const { status: clockStatus } = useClockStatus()
  const [signOutOpen, setSignOutOpen] = useState(false)
  const requestLogout = () => (clockStatus?.presentSince ? setSignOutOpen(true) : logout())
  // The header chip and a « Départ non pointé » row open the same dialog: the pad on a borne, the borne's name elsewhere.
  const [clockOpen, setClockOpen] = useState(false)
  const { notifications, unreadCount, loading, error, refetchList, markRead, markAllRead, dismiss, dismissAll } =
    useNotifications(notifOpen)

  // Global patient search (AC-6): type → debounced patient lookup → navigate to the selected patient.
  const [searchQuery, setSearchQuery] = useState("")
  const [searchResults, setSearchResults] = useState<PatientDto[]>([])
  const [searchOpen, setSearchOpen] = useState(false)
  const [searching, setSearching] = useState(false)
  /** The last lookup **failed** — kept apart from "returned nothing", which the dropdown must not conflate. */
  const [searchFailed, setSearchFailed] = useState(false)
  /** Bumped by « Réessayer » — the term is unchanged, so only a token can re-trigger the debounced effect. */
  const [searchRetry, setSearchRetry] = useState(0)
  const searchBoxRef = useRef<HTMLDivElement>(null)
  /**
   * Which result the keyboard is on; -1 = none.
   *
   * This is the fastest route to a patient's file in the whole product, and it was mouse-only: the results
   * were a plain stack of buttons, so typing a name and then having to lift a hand to the trackpad to pick
   * the obvious first match was the normal case. ↑/↓ move, Enter opens, Escape closes.
   */
  const [activeIndex, setActiveIndex] = useState(-1)
  const resultsRef = useRef<HTMLDivElement>(null)
  const searchInputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    const term = searchQuery.trim()
    if (!isSearchable(term)) {
      setSearchResults([])
      setSearchFailed(false)
      setSearching(false)
      return
    }
    setSearching(true)
    let active = true
    const handle = setTimeout(async () => {
      try {
        const results = await patientsApi.list({ searchTerm: term, limit: 8 })
        if (active) {
          setSearchFailed(false)
          setSearchResults(results)
          setSearchOpen(true)
          // Preselect the top match: after typing a name, Enter should open the obvious result without a
          // preparatory ↓. Reset on every new result set so the highlight never points at a stale row.
          setActiveIndex(results.length > 0 ? 0 : -1)
        }
      } catch {
        /*
         * ⚠️ Recorded, not swallowed into `[]`.
         *
         * The old `catch { setSearchResults([]) }` rendered « Aucun patient ne correspond. » for a network failure — about
         * a twelve-year patient, on the fastest route to a file in the whole product. « This patient does not exist »
         * and « we could not ask » are different answers and only one of them is ever true here.
         */
        if (active) {
          setSearchFailed(true)
          setSearchResults([])
          setSearchOpen(true)
          setActiveIndex(-1)
        }
      } finally {
        if (active) setSearching(false)
      }
    }, 250)
    return () => {
      active = false
      clearTimeout(handle)
    }
  }, [searchQuery, searchRetry])

  /*
   * ⌘K / Ctrl-K focuses the patient search.
   *
   * ⚠️ This exists because the hint chip beside the field exists. Rendering « Ctrl K » next to a control that does
   * not answer it would be a label that lies, which this codebase treats as worse than no label at all (see the
   * clinic-code card in `user-management.tsx`). The two ship together or neither does.
   *
   * `preventDefault` matters: Ctrl-K is « open link » in Firefox's quick-find and focuses the address bar's search
   * in a few others, so without it the browser wins and the field never receives focus.
   */
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key.toLowerCase() !== "k" || !(event.metaKey || event.ctrlKey) || event.altKey) return
      event.preventDefault()
      searchInputRef.current?.focus()
      searchInputRef.current?.select()
    }
    document.addEventListener("keydown", onKeyDown)
    return () => document.removeEventListener("keydown", onKeyDown)
  }, [])

  // Close the results dropdown on an outside click.
  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      if (searchBoxRef.current && !searchBoxRef.current.contains(e.target as Node)) {
        setSearchOpen(false)
      }
    }
    document.addEventListener("mousedown", onClick)
    return () => document.removeEventListener("mousedown", onClick)
  }, [])

  const goToPatient = (id: string) => {
    setSearchOpen(false)
    setSearchQuery("")
    setSearchResults([])
    setActiveIndex(-1)
    router.push(`/patients/${id}`)
  }

  /**
   * Keyboard on the search field. `preventDefault` on the arrows matters: without it ↓ moves the text
   * caret to the end of the input instead of moving through the list.
   */
  const handleSearchKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Escape") {
      setSearchOpen(false)
      setActiveIndex(-1)
      return
    }
    if (!searchOpen || searchResults.length === 0) return

    if (event.key === "ArrowDown") {
      event.preventDefault()
      setActiveIndex((i) => (i + 1) % searchResults.length)
    } else if (event.key === "ArrowUp") {
      event.preventDefault()
      setActiveIndex((i) => (i - 1 + searchResults.length) % searchResults.length)
    } else if (event.key === "Enter") {
      const target = searchResults[activeIndex]
      if (target) {
        event.preventDefault()
        goToPatient(target.id)
      }
    }
  }

  /** The pointage rows, routed by category: several share the `Attendance` target and each asks for something else. */
  const handleAttendanceNotification = (notification: NotificationDto): boolean => {
    switch (notification.category) {
      case "AttendanceDepartureMissing":
        // On a borne her departure is one pad away; elsewhere her month says which line is open.
        if (clockStatus?.canClockOutHere && clockStatus.presentSince) setClockOpen(true)
        else router.push("/mes-presences")
        return true
      case "AttendanceSchemaToCreate":
        router.push(SCHEMA_DEEP_LINK)
        // Already on Mon profil: the same-route push does not remount the card that reads the link.
        if (window.location.pathname === "/mon-profil") window.dispatchEvent(new CustomEvent(OPEN_SCHEMA_EVENT))
        return true
      case "AttendanceBorneInstalled":
        // The admin checks it in « Équipe »; for the device's owner the row says everything.
        if (runsTheClinic(user?.role)) router.push(TEAM_SETTINGS_HREF)
        return true
      case "AttendanceBorneNotReceived":
      case "AttendanceSchemaBlocked":
        if (isNavItemVisible("/settings", user?.role)) router.push(TEAM_SETTINGS_HREF)
        return true
      default:
        return false
    }
  }

  const handleNotificationClick = (notification: NotificationDto) => {
    setNotifOpen(false)
    void markRead(notification.id)
    if (handleAttendanceNotification(notification)) return
    // A post-visit review notification targets an appointment, but fulfilling it means adding the patient's
    // medical record (saving that record marks the appointment Completed) — NOT opening the appointment. So
    // resolve the patient from the appointment and deep-link to the Add-Medical-Record modal, mirroring the
    // post-visit popup's "Ajouter le dossier médical". Must run before the generic Appointment branch below,
    // since this notification also carries targetKind === "Appointment".
    if (notification.category === "PostVisitReview" && notification.appointmentId) {
      const appointmentId = notification.appointmentId
      void (async () => {
        let patientId: string | null = null
        try {
          const appointment = await appointmentsApi.get(appointmentId)
          patientId = appointment.patientId ?? null
        } catch {
          return // keep it pending rather than navigate to a dead page (mirrors the popup)
        }
        if (!patientId) return
        router.push(ficheHref(patientId, appointmentId))
      })()
      return
    }
    // router.push handles cross-page navigation (the target page reads the query param on mount). When
    // the user is ALREADY on the target page, a same-route push does not remount it, so we also emit a
    // deep-link event the target page listens for — see the "clinic:deeplink" handlers on those pages.
    if (notification.targetKind === "Appointment" && notification.appointmentId) {
      router.push(`/appointments?appointmentId=${notification.appointmentId}`)
      window.dispatchEvent(
        new CustomEvent("clinic:deeplink", { detail: { appointmentId: notification.appointmentId } }),
      )
    } else if (notification.targetKind === "StockItem" && notification.stockItemId) {
      router.push(`/stock?itemId=${notification.stockItemId}`)
      window.dispatchEvent(new CustomEvent("clinic:deeplink", { detail: { itemId: notification.stockItemId } }))
    } else if (notification.targetKind === "Recall") {
      /*
       * AC-P3.7 — a failed recall carries no appointment, so it cannot deep-link to a visit.
       *
       * It used to land on `/recalls`, the worklist page, which has been removed. It now lands on « Rappels »,
       * the delivery log, filtered to failures: that is where the failed send itself is listed, with its channel
       * and its reason. Strictly less than the old destination (the worklist also offered « contacté » and
       * « relancer »), but it is the only surface that still exists AND actually contains this notification's
       * subject — pointing at a deleted route, or at an unfiltered patient list, would be worse.
       */
      router.push("/rappels?status=failed")
    } else if (notification.targetKind === "BackupSettings") {
      // L4d — the staleness alert carries no id: it is about the clinic, and everything it asks for (the last
      // successful backup, the schedule, « Sauvegarder maintenant », the restore command) is on one screen.
      if (isNavItemVisible("/settings", user?.role)) router.push("/settings")
    } else if (notification.targetKind === "Patient" && notification.patientId) {
      // calendar-import-review — the first targeted kind since Appointment/StockItem to carry an id: the record to
      // finish is a specific fiche, not a clinic-wide screen.
      router.push(`/patients/${notification.patientId}`)
    } else if (notification.targetKind === "RelaySettings") {
      // clinic-pc-copy AC-2.2 — admins only, like the card the row opens.
      if (isNavItemVisible("/settings", user?.role)) router.push(`/settings#${RELAY_CARD_ID}`)
    } else if (notification.targetKind === "Attendance") {
      // A pointage row of a category this build does not know yet: her month is the safe landing.
      router.push("/mes-presences")
    } else if (notification.targetKind === "StaffLeaveRequest") {
      // conges-secretaires — an admin decides on « Utilisateurs → Congés », a secretary reads her answer on « Congés ».
      if (runsTheClinic(user?.role)) {
        router.push(`/users?onglet=${USERS_LEAVE_TAB}`)
        window.dispatchEvent(new CustomEvent(USERS_LEAVE_TAB_EVENT))
      } else {
        router.push("/conges")
      }
    } else if (notification.targetKind === "Subscription") {
      // clinic-subscription AC-3.4 — like the two above it carries no id; a secretary may not open « Abonnement ».
      if (isNavItemVisible("/abonnement", user?.role)) router.push("/abonnement")
    }
  }

  const getInitials = (name?: string) => {
    if (!name) return "U"
    return name
      .split(' ')
      .map(n => n[0])
      .join('')
      .toUpperCase()
      .slice(0, 2)
  }

  const userName = user?.name || user?.email || "Utilisateur"
  const userEmail = user?.email || ""
  const userPicture = user?.picture

  return (
    <>
    <PostVisitReviewPopup />
    <FeedbackPromptCard />
    <SignOutPrompt open={signOutOpen} onOpenChange={setSignOutOpen} />
    <ClockDialog open={clockOpen} onOpenChange={setClockOpen} />
    {/* Reflows rather than overflows below `md:` (AC-P3.15): tighter padding and gaps, and the user block drops
        its name/email text so the row fits 375 px.

        ⚠️ The hamburger that used to sit here is gone (AC-7). It was the drawer's only trigger — the wording of
        AC-P3.12 — and « Plus » in the bottom bar supersedes it: same `isMobileOpen` state, same drawer, but a
        thumb can reach it. Two openers for one drawer would just be two things to keep in step. */}
    {/* `print:hidden`: AC-9 says "no NAVIGATION", and search + the bell + the user menu are exactly that. */}
    {/*
      `h-14` (56 px), down from `h-16`.

      Those 8 px are on every screen of the app and count twice on a landscape phone, where the header and the
      bottom bar already leave roughly 250 px of usable content height — see the note in `bottom-nav.tsx`. The row
      still clears the 44 px touch floor with room to spare, since its tallest control is a 36 px search pill.
    */}
    <header className="flex h-14 items-center justify-between gap-2 border-b border-border bg-card px-4 md:px-6 print:hidden">
      <div className="flex min-w-0 flex-1 items-center gap-2 md:gap-4">
        {/*
          In-app « Retour » (AC-37).
          `display: standalone` — what makes the installed app feel native — also removes the browser's own
          back button, so without this there is no way back from a patient's file except the nav drawer. It is
          shown only in standalone mode: in a normal tab the browser's back button already exists and a second
          one beside it is noise.
        */}
        {isStandalone && (
          <Button
            variant="ghost"
            size="icon"
            onClick={() => router.back()}
            aria-label="Retour"
            className="shrink-0"
          >
            <ArrowLeft className="h-5 w-5" />
          </Button>
        )}
        <div ref={searchBoxRef} className="relative w-full min-w-0 max-w-md">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <input
            ref={searchInputRef}
            type="search"
            placeholder="Rechercher un patient…"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            onFocus={() => {
              if (searchResults.length > 0) setSearchOpen(true)
            }}
            onKeyDown={handleSearchKeyDown}
            role="combobox"
            aria-expanded={searchOpen}
            aria-controls="patient-search-results"
            aria-autocomplete="list"
            aria-activedescendant={activeIndex >= 0 ? `patient-search-option-${activeIndex}` : undefined}
            // A combobox announced with no name is unusable by a screen reader, and the placeholder — its only
            // label — disappears on the first keystroke.
            aria-label="Rechercher un patient"
            /*
             * `text-base md:text-sm`, not a bare `text-sm`.
             *
             * This is a raw `<input>` rather than `ui/input.tsx`, so it never picked up that primitive's iOS
             * focus-zoom guard: Safari magnifies the page whenever a focused field is under 16px and does not
             * zoom back on blur. This field is in the header of **every** page, so tapping it left the user on
             * a zoomed, sideways-scrolling app with the drawer trigger off-screen — the single widest-reaching
             * instance of that bug in the product.
             */
            /*
             * A filled pill, not a bordered box.
             *
             * The old treatment — a 40 px `border-input` rectangle on `--background` — was a form field sitting in
             * the chrome of every screen in the app, which is the one place a field should read as a *command*
             * instead. `bg-muted` with a full radius says "type here to go somewhere"; the border only appears on
             * focus, where it is the thing that tells you the field is live.
             *
             * ⚠️ `text-base md:text-sm` is untouched and must stay. This is a raw `<input>` rather than
             * `ui/input.tsx`, so it carries that guard itself: Safari magnifies the page whenever a focused field
             * is under 16 px and never zooms back, and this field is in the header of every page — the single
             * widest-reaching instance of that bug in the product. `h-9` is safe on a finger because
             * `globals.css` floors every `input` at 44 px under `(pointer: coarse)`.
             */
            className="h-9 w-full rounded-full border border-transparent bg-muted pl-10 pr-9 text-base outline-none transition-colors placeholder:text-muted-foreground focus:border-ring focus:bg-card focus:ring-1 focus:ring-ring md:pr-16 md:text-sm"
          />
          {searching ? (
            <Loader2 className="absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 animate-spin text-muted-foreground" />
          ) : (
            /*
             * The keyboard hint. `hidden md:inline-flex` because a phone has no modifier key to press, and
             * `aria-hidden` because the shortcut is a convenience a screen-reader user reaches the field by
             * tabbing to anyway — announcing « Ctrl K » inside the combobox's own name would be noise.
             * `pointer-events-none` so it never intercepts a click aimed at the field beneath it.
             */
            <kbd
              aria-hidden="true"
              className="pointer-events-none absolute right-2.5 top-1/2 hidden -translate-y-1/2 items-center gap-0.5 rounded-md border border-border bg-card px-1.5 py-0.5 font-mono text-2xs font-medium text-muted-foreground md:inline-flex"
            >
              Ctrl K
            </kbd>
          )}

          {searchOpen && isSearchable(searchQuery.trim()) && (
            <div
              id="patient-search-results"
              ref={resultsRef}
              role="listbox"
              aria-label="Résultats de la recherche de patients"
              className="absolute left-0 right-0 top-full z-50 mt-1 max-h-80 overflow-y-auto rounded-lg border border-border bg-popover shadow-md"
            >
              {searching && searchResults.length === 0 ? (
                <p className="px-3 py-2 text-sm text-muted-foreground">Recherche…</p>
              ) : searchFailed ? (
                /* Failed ≠ empty — a dead search with no way to retry sends the user to look up a paper file.
                   `border-0` because the dropdown already has its own border and the two would double up. */
                <LoadFailureNotice
                  message="La recherche n'a pas abouti."
                  detail="Ce patient existe peut-être."
                  onRetry={() => setSearchRetry((n) => n + 1)}
                  className="border-0 bg-transparent"
                />
              ) : searchResults.length === 0 ? (
                <p className="px-3 py-2 text-sm text-muted-foreground">Aucun patient ne correspond.</p>
              ) : (
                searchResults.map((patient, index) => {
                  const detail = [formatPatientNumber(patient.number), patient.phoneNumber].filter(Boolean).join(" · ")
                  return (
                    <button
                      key={patient.id}
                      id={`patient-search-option-${index}`}
                      role="option"
                      aria-selected={index === activeIndex}
                      type="button"
                      // The keyboard highlight and the mouse hover are the same visual state on purpose —
                      // two competing highlights in one list is how a user loses track of what Enter will do.
                      onMouseEnter={() => setActiveIndex(index)}
                      onClick={() => goToPatient(patient.id)}
                      className={cn(
                        "flex w-full flex-col items-start gap-0.5 px-3 py-2 text-left text-sm transition-colors",
                        index === activeIndex ? "bg-accent text-accent-foreground" : "hover:bg-accent",
                      )}
                    >
                      <span className="font-medium">
                        {patient.firstName} {patient.lastName}
                      </span>
                      {detail && <span className="text-xs tabular-nums text-muted-foreground">{detail}</span>}
                    </button>
                  )
                })
              )}
            </div>
          )}
        </div>
      </div>

      <div className="flex shrink-0 items-center gap-1 md:gap-4">
        <ConnectivityIndicator />

        <ClockChip onOpen={() => setClockOpen(true)} />

        {attendanceEnabled && <BorneLink variant="header" />}

        <NextPatientPill />

        <HelpMenu />

        <StaffChatLauncher />

        <Popover open={notifOpen} onOpenChange={setNotifOpen}>
          <PopoverTrigger asChild>
            {/*
              ⚠️ `coarse:size-11` — the box GROWS; the inherited `.touch-target` overlay is not enough here, and
              that is the rule in `frontend-web.md` § 2 rather than a preference. The bell and the avatar are
              siblings 4 px apart at the base width, so two 44 px pseudo-elements over two 36 px buttons overhang
              each other and the later sibling paints last — it would steal the bell's taps. A control in a ROW
              grows its own box; `.touch-target` is for an isolated one. This also makes the measured size 44,
              which the overlay never did.
            */}
            <Button variant="ghost" size="icon" className="relative coarse:size-11" aria-label="Notifications">
              <Bell className="h-5 w-5" />
              {unreadCount > 0 && (
                <Badge
                  variant="destructive"
                  className="absolute -right-1 -top-1 flex h-5 min-w-[1.25rem] items-center justify-center rounded-full px-1 text-2xs leading-none"
                >
                  {unreadCount > 99 ? "99+" : unreadCount}
                </Badge>
              )}
            </Button>
          </PopoverTrigger>
          <PopoverContent align="end" className="w-auto p-0">
            <NotificationPanel
              notifications={notifications}
              loading={loading}
              error={error}
              onRetry={refetchList}
              hasUnread={unreadCount > 0}
              onMarkAllRead={markAllRead}
              onRowClick={handleNotificationClick}
              onDismiss={dismiss}
              onDismissAll={dismissAll}
            />
          </PopoverContent>
        </Popover>

        {!isLoading && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              {/*
                Avatar only, at every width.

                The name/email block that used to sit beside it is gone: the rail's foot now states the signed-in
                practitioner and their rôle permanently, so keeping a second copy here spent ~180 px of the header
                repeating it — directly opposite the search field, which is what actually wants that width. The
                menu still heads itself with the same name and address, so nothing is only-available-there.

                ⚠️ It is NOT lost on a phone, where the rail is a drawer with no foot: the `DropdownMenuLabel`
                below is the identity on that width, and it was always the authoritative copy.
              */}
              {/* `coarse:size-11` for the same reason as the bell beside it — see the note there. */}
              <Button variant="ghost" size="icon" className="rounded-full coarse:size-11" aria-label="Mon compte">
                <Avatar className="h-8 w-8">
                  {userPicture && <AvatarImage src={userPicture} alt={userName} />}
                  <AvatarFallback className="bg-primary text-primary-foreground text-sm">
                    {getInitials(userName)}
                  </AvatarFallback>
                </Avatar>
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-56">
              <DropdownMenuLabel className="truncate">
                {userName}
                {userEmail && (
                  <span className="block truncate text-xs font-normal text-muted-foreground">{userEmail}</span>
                )}
              </DropdownMenuLabel>
              <DropdownMenuSeparator />
              <DropdownMenuItem onClick={() => router.push("/mon-profil")} className="flex items-center cursor-pointer">
                <UserCircle className="mr-2 h-4 w-4" />
                Mon profil
              </DropdownMenuItem>
              {isNavItemVisible("/settings", user?.role) && (
                <DropdownMenuItem onClick={() => router.push("/settings")} className="cursor-pointer">
                  Paramètres
                </DropdownMenuItem>
              )}

              {/*
                Thème (AC-38). In the user menu rather than /settings because it is a per-device preference,
                not a clinic setting — the same practitioner wants dark on the chairside tablet and light on
                the desk, and /settings is shared clinic configuration.

                A radio group, not a toggle: « Système » is a real third choice, not the absence of the other
                two, and it is the default.
              */}
              <DropdownMenuSeparator />
              <DropdownMenuLabel className="text-xs font-normal text-muted-foreground">Thème</DropdownMenuLabel>
              <DropdownMenuRadioGroup value={theme ?? "system"} onValueChange={setTheme}>
                <DropdownMenuRadioItem value="system" className="cursor-pointer">
                  <Monitor className="mr-2 h-4 w-4" />
                  Système
                </DropdownMenuRadioItem>
                <DropdownMenuRadioItem value="light" className="cursor-pointer">
                  <Sun className="mr-2 h-4 w-4" />
                  Clair
                </DropdownMenuRadioItem>
                <DropdownMenuRadioItem value="dark" className="cursor-pointer">
                  <Moon className="mr-2 h-4 w-4" />
                  Sombre
                </DropdownMenuRadioItem>
              </DropdownMenuRadioGroup>
              {mode === "local" && (
                <DropdownMenuItem
                  onClick={() => router.push("/change-password")}
                  className="flex items-center cursor-pointer"
                >
                  <KeyRound className="mr-2 h-4 w-4" />
                  Changer le mot de passe
                </DropdownMenuItem>
              )}
              <DropdownMenuSeparator />
              <DropdownMenuItem
                onClick={requestLogout}
                className="flex items-center text-destructive cursor-pointer"
              >
                <LogOut className="mr-2 h-4 w-4" />
                Se déconnecter
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </div>
    </header>
    </>
  )
}
