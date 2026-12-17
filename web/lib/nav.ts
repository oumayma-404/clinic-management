import {
  Armchair,
  ShieldCheck,
  BellRing,
  CalendarOff,
  Calendar,
  ClipboardCheck,
  Clock,
  CreditCard,
  FileCheck,
  Fingerprint,
  FlaskConical,
  FolderOpen,
  LayoutDashboard,
  ListOrdered,
  Package,
  Pill,
  Receipt,
  ReceiptText,
  ScrollText,
  Settings,
  Sparkles,
  Stethoscope,
  Truck,
  UserCog,
  FileClock,
  Users,
  Wallet,
} from "lucide-react"
import type { LucideIcon } from "lucide-react"

/**
 * The app's navigation model, in one place.
 *
 * This used to be module-private inside `dashboard-sidebar.tsx`, which was fine while the rail and its drawer
 * were the only two things that rendered it. P2 adds a third — the phone's bottom bar — and a nav list copied
 * into a second component is a nav list that drifts: a destination added to one and not the other is invisible
 * on exactly the device the bar exists for. `HIDDEN_PATHS` lives here for the same reason — several surfaces
 * need the same answer to "is this a chrome-less route?" (the bottom bar, and the subscription banner).
 */

export type NavItem = { name: string; href: string; icon: LucideIcon }

/**
 * « Nouveautés » — the vendor's news, kept for the cabinet's administrators. Not in a section: it is rendered at the
 * rail's foot only when `useNewsBadge` says the server serves it (absent on a cabinet's own PC).
 */
export const NEWS_NAV_ITEM: NavItem = { name: "Nouveautés", href: "/nouveautes", icon: Sparkles }
export type NavSection = { title: string; items: NavItem[] }

/** The « Finances » group's title — also what `MONEY_HIDDEN_HREFS` is derived from. */
const FINANCES_SECTION_TITLE = "Finances"

// Daily-use sections. Config/catalog screens live in a separate "Configuration" group (built below with
// role gating) so the everyday rail stays short. Mon profil moved to the header user menu, and the read-only
// /records shortcut was removed (the patient page owns that data).
//
// ⚠️ « Fichiers » (/fichiers) is NOT a return of the old global /files screen, which was a second file manager
// over every patient at once. This one is a *directory*: it lists patients with the size of each one's drawer
// and links to `/patients/{id}/files`, which is still the only place a file is uploaded, moved or deleted. The
// old row was removed because it duplicated that page; this one exists because nothing answered « which patient
// has the scan? » without opening records one by one.
/** The section « Congés » joins for a secretary — named once, so renaming it cannot drop the entry. */
const DAILY_SECTION_TITLE = "Quotidien"

export const baseSections: NavSection[] = [
  {
    title: DAILY_SECTION_TITLE,
    items: [
      { name: "Tableau de bord", href: "/", icon: LayoutDashboard },
      // « Salle d'attente » (`salle-attente`): who is here, who is in the chair, who is next. First for reception —
      // a secretary does not see the dashboard, so this is the screen her day opens on.
      { name: "Salle d'attente", href: "/salle-attente", icon: Armchair },
      { name: "Rendez-vous", href: "/appointments", icon: Calendar },
      // Deliberately NOT in SECRETARY_HIDDEN_HREFS: reception is who knows whether the patient came.
      { name: "À clôturer", href: "/a-cloturer", icon: ClipboardCheck },
      // Multi-séance treatments AND the devis behind them — ONE destination, and it sits in « Quotidien »
      // rather than under « Clinique » because the half that leads the page is a worklist somebody reads every
      // morning. It replaces two rows over one subject: « Traitements en cours » here and « Plans de
      // traitement » one group down, which answered « qu'est-ce qui reste ? » and « qu'a-t-on convenu ? »
      // about the same acts with nothing linking them. `/traitements-en-cours` now redirects to this href.
      //
      // Deliberately NOT hidden from a secretary, and for the same reason as « À clotúrer » one line up:
      // reception is who telephones the patient and books the next séance. Both reads behind it are
      // `AnyClinicRole` — the one `AdminOrDoctor` thing on the page is the devis export, which the page hides
      // for that role rather than offering a button that answers 403.
      // « Traitements », as the page title says — « et devis » named the paper, not a second place to go.
      { name: "Traitements", href: "/treatment-plans", icon: ListOrdered },
      // « RDV récurrents » (/recurring-series) is gone — the screen was withdrawn. Its BACKEND and the screen
      // itself are deliberately intact (`app/recurring-series/page.tsx` keeps the component, unrouted).
      { name: "Liste d'attente", href: "/waiting-list", icon: Clock },
      { name: "Patients", href: "/patients", icon: Users },
      // Beside « Patients » because it is the same population read a different way: the patient list answers
      // « qui est ce patient ? » and this one answers « où sont ses radios ? ». It is a *shortcut*, not a second
      // file manager — every card opens `/patients/{id}/files`, which owns uploading, folders and deletion. The
      // pair is deliberately adjacent, since a user who cannot remember which of the two they want will find
      // the other one in the row below.
      { name: "Fichiers", href: "/fichiers", icon: FolderOpen },
    ],
  },
  {
    title: "Clinique",
    items: [
      { name: "Documents", href: "/documents", icon: FileCheck },
      // « Plans de traitement » was here. It is « Traitements » in « Quotidien » now — same route,
      // one entry: the devis list and the multi-séance worklist are two halves of one screen.
      { name: "Laboratoire", href: "/lab-orders", icon: FlaskConical },
    ],
  },
  {
    title: FINANCES_SECTION_TITLE,
    items: [
      { name: "Factures", href: "/factures", icon: Receipt },
      { name: "Caisse", href: "/caisse", icon: Wallet },
      { name: "Chèques", href: "/cheques", icon: ReceiptText },
      // « Créances » (/creances) is gone, on the same terms: the read, `ReceivablesTable` and the unrouted screen
      // all stay. The dashboard's « Créances » figure went with it, so nothing in the app links there.
    ],
  },
  {
    title: "Gestion",
    items: [
      { name: "Stock", href: "/stock", icon: Package },
      // Beside « Stock » because that is where a fournisseur is reached for — but it covers laboratoires de
      // prothèse and d'analyses too, which is why the label is not « Fournisseurs de stock ».
      { name: "Fournisseurs", href: "/fournisseurs", icon: Truck },
      // « Relances » (/recalls) is gone — the page was removed. The recall BACKEND is deliberately intact
      // (RecallController, Features/Recall, the due-list query), so the worklist can be given a new home later
      // without rebuilding it. Nothing here links to a route that no longer exists.
      { name: "Rappels", href: "/rappels", icon: BellRing },
    ],
  },
]

/**
 * Configuration group: procedure catalog + admin-only reference catalogs + clinic settings. Médicaments,
 * Codes CNAM and Utilisateurs are all any-admin, in both modes.
 *
 * « Utilisateurs » used to carry an extra `mode === "local" &&` (AC-P2.28). Nothing else was mode-gated:
 * the page itself only checks `role === "admin"`, and `UsersController` (list / status / role) works
 * identically in Cloud — so a Cloud admin had no way to see who could reach their clinic's patient data, or
 * to revoke a departed colleague. The one genuinely Local-only action inside, « Réinitialiser le mot de
 * passe », is gated in `user-management.tsx` where it lives (AC-P2.29).
 */
export function buildConfigItems(role: string | null | undefined, showSubscription = true): NavItem[] {
  const runsTheClinic = role === "admin" || role === "manager"
  return [
    { name: "Types de procédures", href: "/procedure-types", icon: Stethoscope },
    // Every clinic role edits the catalogues (owner's call, 2026-11-28).
    { name: "Médicaments", href: "/medications", icon: Pill },
    // The CNAM codes (chapitre DCH) and the valeurs de la lettre clé — read by the CNAM documents only, never by
    // « Types de procédures » (owner's call, 2026-12-08). Entry and page are admin-only; the API itself takes
    // writes from every clinic role, like every catalogue (owner's call, 2026-11-28).
    ...(role === "admin" ? [{ name: "Codes CNAM", href: "/dental-acts", icon: ScrollText }] : []),
    ...(runsTheClinic ? [{ name: "Utilisateurs", href: "/users", icon: UserCog }] : []),
    // AC-19. The endpoint behind it is `AdminOnly` — a gestionnaire does not get it either (owner's call, 2026-11-27).
    ...(role === "admin" ? [{ name: "Journal d'activité", href: "/journal", icon: FileClock }] : []),
    { name: "Paramètres", href: "/settings", icon: Settings },
    // Open to a doctor; a secretary is filtered out by `SECRETARY_HIDDEN_HREFS` (owner's call, 2026-10-04).
    //
    // ⚠️ Gated on the **deployment**, not on a role (AC-7.1/7.2, Part D): where nothing expires there is no
    // subscription to show, and the page itself says so. `showSubscription` defaults to `true` because the one
    // caller that must never lose the row is `lib/zones.ts`, which builds the route→icon map and needs every
    // destination that can render — including this one, on the deployments where it does.
    ...(showSubscription ? [{ name: "Abonnement", href: "/abonnement", icon: CreditCard }] : []),
    // `hosted-security-hardening` FR-1.5 — a doctor may enrol a second factor here on any deployment; a secretary
    // is filtered out by `SECRETARY_HIDDEN_HREFS` (owner's call, 2026-10-04) and an admin resets hers from /users.
    { name: "Sécurité", href: "/securite", icon: ShieldCheck },
  ]
}

/**
 * Destinations a **secretary** does not get, because the API refuses them (feature
 * `adoption-qa-i-access-control-and-audit`, I1): « Tableau de bord » is gated `AdminOrDoctor` — its Argent
 * section *is* the clinic's revenue — and so are all three « Finances » screens.
 *
 * <p><b>This is presentation, not security.</b> The server is authoritative: `GET /api/dashboard`,
 * `GET /api/billing/caisse`, `/caisse/ledger`, `/billing/receivables` and `GET /api/invoices/revenue` all carry
 * `AdminOrDoctor`, and a secretary who hand-types the URL gets a 403 whatever this list says. Hiding the rail
 * entries exists so reception is not shown four doors that do not open — which was the state of the product
 * before I1: the rail shipped « Tableau de bord » and the whole « Finances » group to every role, and the pages
 * behind them contained no `role` reference at all.</p>
 *
 * <p>Matched on `href`, so a renamed *label* cannot silently un-gate a screen.</p>
 */
const SECRETARY_HIDDEN_HREFS: ReadonlySet<string> = new Set([
  "/",
  "/factures",
  "/caisse",
  // L8 slice B — the clinic's uncashed cheques are the same clinic-wide money read as la caisse's totals, and
  // `GET /api/billing/cheques` is `AdminOrDoctor`. A secretary recording a cheque payment on a patient's invoice
  // is unaffected: that endpoint stays deliberately open.
  "/cheques",
  // No "/creances": that row no longer exists, and an href this set can never be asked about is dead weight that
  // reads as a live gate.
  // Clinic administration: the owner's call (2026-10-04), not an API refusal — only the settings writes are AdminOnly.
  "/settings",
  "/abonnement",
  "/securite",
])

/**
 * What a « Gestionnaire » does not get (owner's call, 2026-11-27): the dashboard, the three money screens and the
 * journal. Everything else an admin has — settings, users, abonnement, sécurité — is his.
 */
const MANAGER_HIDDEN_HREFS: ReadonlySet<string> = new Set(["/", "/factures", "/caisse", "/cheques", "/journal"])

/** True when this role must not see the clinic-wide money screens. The one place the comparison is written. */
export function hidesClinicWideMoney(role: string | null | undefined): boolean {
  return role === "secretary" || role === "manager"
}

/**
 * True when this role satisfies the server's `AdminDoctorOrManager` policy — the one place that comparison is written
 * client-side, for the **actions** gated on it rather than the routes.
 *
 * <p>⚠️ A <b>positive</b> test, not `!hidesClinicWideMoney(role)`. The two are the same partition today, but they
 * answer different questions and would diverge the moment a fourth role existed — and the safe direction differs
 * too: an unknown or not-yet-loaded role must <i>hide</i> a bulk-write affordance (« Importer des patients » creates
 * records that cannot be merged afterwards), where the money list's job is to hide four doors that do not open.</p>
 *
 * <p><b>Presentation, not security</b>, like everything in this file: `POST /api/patients/import` carries
 * `AdminOrDoctor` and refuses a secretary whatever this returns.</p>
 */
export function isAdminDoctorOrManager(role: string | null | undefined): boolean {
  return role === "admin" || role === "doctor" || role === "manager"
}

/**
 * The destinations « Mode discret » withdraws: every row of the « Finances » group, derived from it so a fourth
 * Finances screen is hidden the day it is added. The dashboard stays — only its « L'argent » block goes.
 */
export const MONEY_HIDDEN_HREFS: ReadonlySet<string> = new Set(
  baseSections.find((s) => s.title === FINANCES_SECTION_TITLE)?.items.map((i) => i.href) ?? [],
)

/** Is this destination reachable by that role? Shared by the rail, the drawer and the phone's bottom bar. */
export function isNavItemVisible(href: string, role: string | null | undefined, moneyHidden = false): boolean {
  if (moneyHidden && MONEY_HIDDEN_HREFS.has(href)) return false
  if (role === "manager") return !MANAGER_HIDDEN_HREFS.has(href)
  return !hidesClinicWideMoney(role) || !SECRETARY_HIDDEN_HREFS.has(href)
}

/** « Congés » — a secretary's own congés, while the cabinet has them switched on (`conges-secretaires`). */
export const LEAVE_NAV_ITEM: NavItem = { name: "Congés", href: "/conges", icon: CalendarOff }

/** « Mes présences » — her own pointage and schéma, for an account that pointe (`pointage-borne`). */
export const MY_ATTENDANCE_NAV_ITEM: NavItem = { name: "Mes présences", href: "/mes-presences", icon: Fingerprint }

/**
 * Every destination this role can reach, grouped.
 *
 * <p>Takes the **role**, not an `isAdmin` boolean: the admin/not-admin split alone cannot express « a secretary
 * sees less than a doctor », which is the whole distinction I1 turns on. A section whose every item is hidden is
 * dropped rather than rendered empty — « Finances » with no rows under it advertises exactly the capability the
 * gate exists to withhold.</p>
 */
export function buildNavSections(
  role: string | null | undefined,
  /** Whether this deployment works by subscription — see {@link buildConfigItems}. Defaults to showing the row. */
  showSubscription = true,
  /** « Mode discret » is on — see {@link MONEY_HIDDEN_HREFS}. Defaults to shown, so `zones.ts`' icon map stays complete. */
  moneyHidden = false,
  /** The cabinet has secretary congés switched on — adds {@link LEAVE_NAV_ITEM} for a secretary. */
  leaveRequests = false,
  /** This account pointe (its clock status says `tracked`) — adds {@link MY_ATTENDANCE_NAV_ITEM}, whatever the role. */
  attendanceTracked = false,
): NavSection[] {
  const ownItems = [
    ...(leaveRequests && role === "secretary" ? [LEAVE_NAV_ITEM] : []),
    ...(attendanceTracked ? [MY_ATTENDANCE_NAV_ITEM] : []),
  ]
  const visible = baseSections
    .map((section) => ({
      ...section,
      items: [
        ...section.items,
        ...(section.title === DAILY_SECTION_TITLE ? ownItems : []),
      ].filter((i) => isNavItemVisible(i.href, role, moneyHidden)),
    }))
    .filter((section) => section.items.length > 0)

  // Through the same filter as the sections above, or a hidden Configuration row would still render.
  const config = buildConfigItems(role, showSubscription).filter((i) =>
    isNavItemVisible(i.href, role, moneyHidden),
  )

  return [...visible, ...(config.length > 0 ? [{ title: "Configuration", items: config }] : [])]
}

/**
 * Auth / onboarding routes that render no chrome. A path check is needed on top of the session check: on
 * /setup and /join a Cloud user IS authenticated (Auth0 session, no clinic yet), and /change-password is a
 * forced interstitial.
 */
export const HIDDEN_PATHS = [
  "/login",
  "/setup",
  "/join",
  "/change-password",
  // `clinic-self-signup`'s two public routes, added by `clinic-subscription` Part D. They belong on this list on
  // their own merits — a visitor with no clinic and no session must be offered no app chrome at all — and the
  // subscription banner reads the same answer, so « no banner on /signup » needs no second list.
  // ⚠️ One entry, not two: `isChromeLessPath` matches a prefix, so `/signup` already covers `/signup/verifier`.
  "/signup",
  // demo-cabinet: the entry screen is the one page of the demo with no app around it.
  "/demo",
  // pointage-borne: a reception device nobody is meant to be signed in on — no chat, banner or bottom bar over it.
  "/pointage",
]

/** True on a route that deliberately renders without the app chrome. */
export function isChromeLessPath(pathname: string | null): boolean {
  if (!pathname) return false
  return HIDDEN_PATHS.some((p) => pathname === p || pathname.startsWith(`${p}/`))
}
