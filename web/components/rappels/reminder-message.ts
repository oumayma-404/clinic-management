import type { ReminderSettingsDto } from "@/lib/api/reminder-settings"

/** `/rappels#rappels-sms` opens the message sheet — the empty log's « Activer » and older links land on it. */
export const REMINDER_SMS_ANCHOR = "rappels-sms"

/** The send-time chips in the sheet. */
export const LEAD_TIME_LABELS: Record<number, string> = {
  48: "2 jours avant",
  24: "La veille",
  12: "12 h avant",
  6: "6 h avant",
  3: "3 h avant",
  2: "2 h avant",
}

/** The same send times inside a sentence (« Envoyés la veille (24 h avant) »). */
const LEAD_TIME_PHRASES: Record<number, string> = {
  48: "2 jours avant",
  24: "la veille (24 h avant)",
  12: "12 h avant",
  6: "6 h avant",
  3: "3 h avant",
  2: "2 h avant",
}

export const VARIABLE_LABELS: Record<string, string> = {
  "{patient}": "Patient",
  "{date}": "Date et heure",
  "{acte}": "Acte",
  "{clinic}": "Cabinet",
}

/** A new opt-in starts on one SMS the day before. */
export const DEFAULT_LEAD_TIMES = [24]

/** Where the vendor switched the option on, an unset switch means ON — the server reads it the same way. */
export function savedSmsEnabled(dto: ReminderSettingsDto): boolean {
  return dto.smsEnabled ?? dto.remindersIncluded === true
}

export function savedLeadTimes(dto: ReminderSettingsDto): number[] {
  return dto.leadTimeHours?.length ? dto.leadTimeHours : DEFAULT_LEAD_TIMES
}

/** The default wording is stored as « nothing », so the saved text is the default until somebody changes it. */
export function savedMessage(dto: ReminderSettingsDto): string {
  return dto.messageTemplateBody ?? dto.defaultMessageTemplate
}

/** The cabinet's name as the SMS states it now: the SMS name if one was saved, else the cabinet's own. */
export function savedClinicName(dto: ReminderSettingsDto): string {
  return dto.smsClinicName ?? dto.clinicName ?? ""
}

/** « Lien de réponse dans le SMS » as saved — on unless the cabinet turned it off. */
export function savedReplyLink(dto: ReminderSettingsDto): boolean {
  return dto.replyLinkEnabled ?? true
}

/** « la veille (24 h avant) » · « 2 jours avant et la veille (24 h avant) ». */
export function leadTimesPhrase(hours: number[]): string {
  return hours.map((h) => LEAD_TIME_PHRASES[h] ?? `${h} h avant`).join(" et ")
}

/** « 1 SMS par rendez-vous » / « 2 SMS par rendez-vous » — one send per chosen time. */
export function smsPerVisit(hours: number[]): string {
  return `${hours.length} SMS par rendez-vous`
}
