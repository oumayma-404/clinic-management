/**
 * Role predicates for UI gating.
 *
 * Every client-side gate in this app compared against `"admin"` alone, which meant **a doctor — the primary
 * user — was denied by all of them**. The four financial-reversal actions also disagreed with each other about
 * whether to hide the control or call the endpoint and surface the 403. These helpers make the rule explicit
 * and shared so the UI and the API's `AdminOrDoctor` policy cannot drift.
 *
 * The gate is a UX affordance, never a security boundary — the server re-checks every one of these.
 */

/** Admin only: the journal d'activité, « mode discret », « Premiers pas », and anything about an admin account. */
export function isAdmin(role: string | null | undefined): boolean {
  return role === "admin"
}

/**
 * Admin or « Gestionnaire »: clinic settings, users, catalogues, team, backup, PC de secours. Mirrors the server's
 * `AdminOrManager` policy. A gestionnaire never sees the money screens, the journal, or an admin's account controls.
 */
export function runsTheClinic(role: string | null | undefined): boolean {
  return role === "admin" || role === "manager"
}

/**
 * May reverse or alter an issued financial document — cancel an invoice, establish an avoir, void a payment,
 * cancel or amend a devis. Mirrors the server's `AdminDoctorOrManager` policy exactly.
 */
export function canReverseFinancials(role: string | null | undefined): boolean {
  return role === "admin" || role === "doctor" || role === "manager"
}

/** Any clinic role: the devis, the patient record, the patients and the catalogues (owner's call, 2026-11-28). */
export function isClinicMember(role: string | null | undefined): boolean {
  return role === "admin" || role === "doctor" || role === "secretary" || role === "manager"
}

/** May change any practitioner's congé — a doctor only their own (the server's rule in `DoctorLeaveRules`). */
export function canEditAnyLeave(role: string | null | undefined): boolean {
  return role === "admin" || role === "secretary" || role === "manager"
}

/** Shown on a disabled control so the user knows who to ask rather than assuming the feature is missing. */
export const REVERSAL_FORBIDDEN_HINT = "Réservé au praticien, au gestionnaire ou à l'administrateur"
