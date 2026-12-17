import type {
  ApicalDiagnosis,
  ColdResponse,
  EndoCanalState,
  EndoIncident,
  IntracanalMedication,
  Irrigant,
  ObturationTechnique,
  PulpDiagnosis,
} from "@/lib/endo/endo-vocabulary"

/** One received lot of a stock item (AC-P4.3), soonest-expiry first in `StockItemDto.batches`. */
export interface StockBatchDto {
  id: string;
  receivedQuantity: number;
  remainingQuantity: number;
  expiryDate?: string | null;
  batchNumber?: string | null;
  receivedAt: string;
  /** At or past its expiry date, and still holding stock. */
  isExpired: boolean;
}

export interface StockItemDto {
  id: string;
  name: string;
  description?: string | null;
  category: string;
  unit: string;
  currentStock: number;
  minimumStockLevel: number;
  maximumStockLevel: number;
  unitPrice?: number | null;
  /** The linked fournisseur, or null — the common case (AC-5). Replaced a free-text `supplier` string. */
  supplierId?: string | null;
  /** That fournisseur's nom, resolved at read time from the current link. */
  supplierName?: string | null;
  /** Its deliverable Tunisian E.164 number, or null — decides whether the row gets a WhatsApp action (AC-3). */
  supplierPhoneE164?: string | null;
  isLowStock: boolean;
  /**
   * The lots on the shelf (AC-P4.1/4.3). Replaces the single scalar expiry the item used to carry, which
   * showed whatever arrived LAST rather than the date that actually matters.
   */
  batches: StockBatchDto[];
  /** The soonest expiry still holding stock — the lot that is actually expiring (AC-P4.3). */
  earliestExpiry?: string | null;
  /** A lot on the shelf is at or past its expiry (AC-P4.5). Drives the row highlight. */
  hasExpiredStock: boolean;
  /** A lot expires inside the clinic's configured lead time (AC-P4.6). */
  isExpiringSoon: boolean;
  /** Concurrency token, echoed back on update so a concurrent consume 409s (AC-P4.18). */
  version: number;
  createdAt: string;
  updatedAt?: string;
}

/**
 * One page of stock items plus the three clinic-wide figures the stockroom screen shows around them.
 *
 * ⚠️ `lowStockCount`, `expiringCount` and `categories` are clinic-wide and ignore the active filters/search — they
 * are the chips telling staff how much is wrong in the stockroom. Never derive them from `items`: over a page that
 * becomes "the low-stock items among these 25" and a dropdown missing most categories.
 */
export interface StockPageDto {
  items: StockItemDto[];
  lowStockCount: number;
  expiringCount: number;
  categories: string[];
  page: number;
  pageSize: number;
  totalCount: number;
  totalPages: number;
}

/**
 * A fournisseur — any outside contact the cabinet orders from or sends work to: a laboratoire de prothèse, a
 * laboratoire d'analyses, a dépôt dentaire, a maintenance technician.
 */
export interface SupplierDto {
  id: string;
  name: string;
  category?: string | null;
  /** What was typed, verbatim — a foreign number is stored and shown as entered (EC-1). */
  phoneNumber?: string | null;
  /**
   * The same number as deliverable Tunisian E.164, or null. Resolved server-side and NOT re-derived here: this
   * is what decides whether a WhatsApp action exists (AC-3), and a second client-side rule would make a number
   * callable on one screen and not on another.
   */
  phoneE164?: string | null;
  address?: string | null;
  notes?: string | null;
  isActive: boolean;
  /** Stock articles pointing here. Part of AC-4's refusal, and the list's « N articles liés ». */
  linkedItemCount: number;
  /** Bons de prothèse pointing here — counted apart so a refusal can name where to look. */
  linkedLabOrderCount: number;
  version: number;
  createdAt: string;
  updatedAt?: string | null;
}

export interface SupplierPageDto {
  items: SupplierDto[];
  /** The canonical suggestions unioned with the clinic's own — clinic-wide, never narrowed by the filters. */
  categories: string[];
  /**
   * Only the catégories this cabinet has actually filed a fournisseur under — what the **filter** offers.
   *
   * ⚠️ Not `categories`. That list carries the twelve canonical labels whether or not the practice has ever used
   * one, which is right for the form and wrong for a filter: rendered as chips it produced twelve controls, nine of
   * which could only answer « aucun résultat », and ten rows of chrome above the first supplier at 390 px.
   */
  categoriesInUse: string[];
  page: number;
  pageSize: number;
  totalCount: number;
  totalPages: number;
}

export interface NotificationDto {
  id: string;
  /** AppointmentCreated | AppointmentCancelled | AppointmentRescheduled | Reminder | LowStock */
  category: string;
  title: string;
  message: string;
  /** Effective feed time (ISO) — creation time for immediate categories, due time for reminders. */
  createdAt: string;
  isRead: boolean;
  /** Appointment | StockItem | Recall | BackupSettings | Subscription | MessagingAllowance | Security | Patient | RelaySettings | StaffLeaveRequest | Attendance */
  targetKind: string;
  appointmentId?: string | null;
  stockItemId?: string | null;
  /** The patient a `PatientImportedNeedsReview` row opens; null on every other category. */
  patientId?: string | null;
  /**
   * Who to contact about this row — populated for `LowStock` only, and only while the article still names a
   * fournisseur (AC-6). Resolved server-side at READ time from the article's current link, never frozen into
   * `message`, so an alert fired before anybody filed the supplier becomes actionable the moment they do (AC-7).
   */
  supplierName?: string | null;
  /** That supplier's deliverable Tunisian E.164 number, or null — decides whether the row gets a WhatsApp button. */
  supplierPhoneE164?: string | null;
}

/** A due, unread post-visit review surfaced by the popup (GET /notifications/pending-reviews). */
export interface PendingReviewDto {
  id: string;
  title: string;
  message: string;
  appointmentId?: string | null;
  /** Effective feed time (ISO) — the appointment end, i.e. when the review became due. */
  visibleAt: string;
}

/** Which window the dashboard is read over. Mirrors the backend `DashboardPeriodKey`. */
export type DashboardPeriodKey = 'Today' | 'Week' | 'Month';

/**
 * One dashboard figure over the current period and the preceding equivalent one.
 *
 * `current` is null when the figure is undefined (a rate whose denominator was zero — « — », never « 0 % »).
 * `deltaPercent` is null when no meaningful percentage exists (a zero baseline).
 */
export interface PeriodComparison {
  current: number | null;
  previous: number | null;
  deltaPercent: number | null;
}

/**
 * The resolved window, echoed back by the API so drill-through links are built from the SAME bounds the figures
 * were computed over rather than recomputed client-side.
 */
export interface DashboardPeriodDto {
  key: DashboardPeriodKey;
  from: string;
  toInclusive: string;
  previousFrom: string;
  previousToInclusive: string;
  /** The last 7 / 30 days rather than the calendar week / month — the public demo only. */
  rolling?: boolean;
}

export interface DashboardActivityDto {
  completedAppointments: PeriodComparison;
  newPatients: PeriodComparison;
  /** (NoShow + Cancelled) ÷ total, as a percentage. */
  absenceRate: PeriodComparison;
  acceptedPlans: PeriodComparison;
}

export interface DashboardMoneyDto {
  /** **Gross** encaissements — refunds are `refunds`, not netted in here. */
  collected: PeriodComparison;
  invoiced: PeriodComparison;

  /**
   * L9 — true when a practitioner filter is active, in which case **Dépenses, Net and Créances remain clinic-wide**.
   * An expense has no practitioner (rent and salaries belong to the practice), so a narrowed « Net » would be one
   * dentist's income minus everybody's costs. The UI must label those lines, never present them as that person's.
   */
  clinicWideOutgoings?: boolean;

  /**
   * L9 — true when `collected` counts **invoice payments only**, because a practitioner filter is active and
   * échéance collections are not attributable in this slice. Stated rather than silently mixed.
   */
  collectedInvoicesOnly?: boolean;
  /** Avoirs refunded in the window. */
  refunds: PeriodComparison;
  expenses: PeriodComparison;
  /** `collected - refunds - expenses`. */
  net: PeriodComparison;
}

/** Point-in-time — deliberately not a PeriodComparison. A live balance has no "last month". */
export interface DashboardReceivablesDto {
  total: number;
}

export interface DashboardAlertsDto {
  waitingList: number;
  draftPlans: number;
  patientsToRecall: number;
  overdueLabOrders: number;
  lowStock: number;
  expiringStock: number;
  /** False when the clinic switched the approaching-expiry alert off — the figure is hidden, not shown as 0. */
  expiryAlertEnabled: boolean;
  /**
   * Séances past their slot still owing a presence, a fiche or a money document — counted through the same rule
   * the « À clôturer » worklist itself uses, so the chip and the page it opens can never disagree.
   */
  visitsToClose: number;
}

/** The one question a still-open séance is asking. They cascade: a row shows the next, never all three. */
export type VisitClosureStep = 'Presence' | 'Fiche' | 'Billing';

/**
 * One row of « À clôturer ».
 *
 * Carries all three answers **and** the single next question. The booleans draw the progress; `nextStep` is what
 * the row may *ask*. Never re-derive the cascade in the browser — a second copy of « ask presence before the
 * fiche » is how one surface starts nagging about a fiche for a visit nobody has confirmed happened.
 */
export interface VisitToCloseDto {
  appointmentId: string;
  /**
   * Null for a « créneau occupé ». Only ever null in the **retirées** half — a blocked slot has nothing to close,
   * so it never reaches the worklist, but « Supprimer (créé par erreur) » can retire one from the agenda and this
   * list is the only way back. Never build a `/patients/{id}` link from it without testing it first.
   */
  patientId: string | null;
  /** The patient's name, or « Créneau occupé » when `patientId` is null. */
  patientName: string;
  /** Slot start, UTC. */
  appointmentDateTime: string;
  durationMinutes: number;
  doctorId?: string | null;
  doctorName?: string | null;
  /** The acts the séance was booked for. Empty for a booking with none — a real state, not a missing one. */
  procedures: string[];
  /** The acts its fiche RECORDED once there is one (J3) — shown « Réalisé », the booked ones « Prévu ». */
  recordedProcedures?: string[];
  /** The visit's own status, so a row can say « En cours » rather than only « à confirmer ». */
  status: string;
  presenceAnswered: boolean;
  ficheRecorded: boolean;
  billingSettled: boolean;
  nextStep: VisitClosureStep;
  /** A fiche already recorded for this visit, so the action can open it rather than offer to create a second. */
  dentalRecordId?: string | null;
  invoiceId?: string | null;
  invoiceNumber?: string | null;
  /** Present when a colleague recorded that this séance raises no document — a fact about a person, not the work. */
  nothingToBillReason?: string | null;
  nothingToBillAtUtc?: string | null;
}

export interface MonthlyCollectedPointDto {
  /** Clinic-local calendar month as `yyyy-MM`. */
  month: string;
  collected: number;
  /**
   * True when the month is not over yet.
   *
   * The figure is correct; it is the *comparison* with the five whole months beside it that is not — on the 3rd
   * of a month the last point holds three days of takings and draws a collapse in revenue that is not real. The
   * server owns the flag because the browser would have to re-derive the clinic's today, and Tunisia is UTC+1.
   */
  isPartial: boolean;
}

/**
 * One act type's share of the period — the dashboard's only figure counted over **acts**.
 *
 * A séance routinely carries several, so `actCount` sums above the appointment count and every surface says
 * « actes ». `procedureTypeId` and `colorHex` are null for a hand-typed devis line, which has no catalogue act
 * behind it: real work, so it is listed under its own name with a neutral swatch rather than dropped.
 */
export interface ProcedureMixPointDto {
  procedureTypeId?: string | null;
  name: string;
  colorHex?: string | null;
  actCount: number;
  /** Total booked minutes. `0` is a real answer — a link-only devis line contributes none. */
  minutes: number;
}

/**
 * One user's dashboard layout choices.
 *
 * `availableKpis` is the set the server validates writes against, sent so the customiser never has to hold its own
 * copy of what the dashboard contains — a second list would drift, and the first block added without updating it
 * would be visible on the page but absent from the panel, i.e. impossible to hide.
 */
/** One « Premiers pas » step (`GettingStartedKeys` server-side; `lib/getting-started.ts` here). */
export interface GettingStartedStepDto {
  key: string;
  done: boolean;
  /** Done only because the person ticked it — the card offers to untick it. */
  doneByHand?: boolean;
}

/** One account and its first sign-in from the phone app — « Déjà fait » in « Votre téléphone ». */
export interface PhoneAppPersonDto {
  name: string;
  role: string;
  /** `android` · `ios-home-screen` · `ios`; null until that person has signed in from a phone app. */
  platform: string | null;
  firstSignInAt: string | null;
  /** The reader's own row (« Vous »). */
  isYou: boolean;
}

/** « Premiers pas » for the signed-in administrator's cabinet. `visible: false` ⇒ both lists are empty. */
export interface GettingStartedDto {
  visible: boolean;
  steps: GettingStartedStepDto[];
  phoneApp: PhoneAppPersonDto[];
  /** Hidden because every step is done (not because the first 30 days are over). */
  completed?: boolean;
}

export interface DashboardPreferencesDto {
  hiddenKpis: string[];
  availableKpis: string[];
  /**
   * Whether this user has ever saved a layout.
   *
   * ⚠️ **This is what makes « Tout afficher » stick.** An empty `hiddenKpis` used to mean both « never customised »
   * and « customised to hide nothing », and the client applies a default hidden set to a fresh account — so
   * pressing « Tout afficher » wrote the empty set successfully and the next load put the defaults straight back
   * over it. Only the server can tell the two apart: it is the side that can see whether the row exists.
   */
  isCustomised: boolean;
}

/** One month of « Rendez-vous — 6 derniers mois ». Carries both measures so the card's toggle costs no round trip. */
export interface MonthlyAppointmentPointDto {
  /** Clinic-local calendar month as `yyyy-MM`. */
  month: string;
  /** Every séance in the book that month, whatever became of it. */
  total: number;
  /** The `Completed` ones only — same method and bounds as « Rendez-vous honorés », so the two cannot disagree. */
  completed: number;
  /**
   * True when the month is not over yet.
   *
   * The client draws such a point with a hollow marker and says how far through the month the figure goes —
   * without it, the current month holds a few days beside five full ones and reads as a collapse in bookings.
   * A fact about the window, so the server owns it: the browser would have to re-derive the clinic's today.
   */
  isPartial: boolean;
}

/** How wide one column of « Rendez-vous par statut » is. Mirrors the backend `AppointmentBucketGranularity`. */
export type AppointmentBucketGranularity = 'Day' | 'Week' | 'Month';

/**
 * One column of « Rendez-vous par statut ».
 *
 * The five class counts are the server's fold of the seven appointment statuses — see
 * `AppointmentStatusClass` on the backend for which status goes where, and why five rather than seven. Never
 * re-derive that mapping here: a second copy is how a chart and a badge start disagreeing about the same visit.
 */
export interface AppointmentStatusBucketDto {
  /** Inclusive first clinic-local day of the bucket, `yyyy-MM-dd`. */
  start: string;
  /**
   * Inclusive last clinic-local day, `yyyy-MM-dd`.
   *
   * Sent rather than derived so the browser holds no copy of the Monday-based week rule or the month-length rule,
   * and so a clamped first/last bucket is labelled as the days actually counted.
   */
  endInclusive: string;
  done: number;
  upcoming: number;
  toClose: number;
  cancelled: number;
  absent: number;
  /** The five summed — sent so a column height never needs re-adding. */
  total: number;
}

export interface AppointmentStatusMixDto {
  /** Inclusive first clinic-local day of the window, `yyyy-MM-dd`. */
  from: string;
  /** Inclusive last clinic-local day of the window, `yyyy-MM-dd`. */
  toInclusive: string;
  granularity: AppointmentBucketGranularity;
  /** Oldest first, gaps filled with zero, first and last clamped to the window. */
  buckets: AppointmentStatusBucketDto[];
  total: number;
  /**
   * The same count over the immediately preceding window of the **same length** — not the previous calendar
   * unit, because a free range has none. The card says so in words.
   */
  previousTotal: number;
  /** Of `upcoming` across the window, how many the patient confirmed — the legend's « dont N confirmés ». */
  confirmedUpcoming: number;
}

export interface DashboardDto {
  period: DashboardPeriodDto;
  activity: DashboardActivityDto;
  /** Null while « Mode discret » is on: the server reads no money figure at all. */
  money: DashboardMoneyDto | null;
  receivables: DashboardReceivablesDto | null;
  alerts: DashboardAlertsDto;
  trend: MonthlyCollectedPointDto[];
  /** Busiest act types of the period, already ordered and capped server-side. */
  procedureMix: ProcedureMixPointDto[];
  /** Six months of appointment counts, oldest first. Fixed window — owes nothing to either period control. */
  appointmentTrend: MonthlyAppointmentPointDto[];
}

export interface InvoiceLineDto {
  id: string;
  designation: string;
  quantity: number;
  unitPriceHt: number;
  lineTotalHt: number;
  dentalRecordId?: string | null;
  /**
   * The catalog act this line bills, which the server uses for its reimbursable split; null = free text.
   *
   * ⚠️ **Nothing renders these and nothing attaches one — but the invoice form must keep round-tripping them.**
   * That form is the only writer of the field in the whole product, so dropping it from the payload would
   * silently strip the code from every line of any note somebody reopens. See
   * `features/cnam-ui-withdrawal/notes.md`.
   */
  dentalActCodeId?: string | null;
  codeActe?: string | null;
}

/** The unified per-patient balance (« Solde patient ») across invoices + installments. */
/**
 * A patient's answer about automated SMS/WhatsApp reminders.
 *
 * Tri-state on purpose: « refusé » and « jamais demandé » are different facts, and a boolean cannot hold both —
 * the cabinet needs to see who still owes an answer.
 */
export type ReminderConsent = "NotRecorded" | "Granted" | "Refused";

export interface PatientBillingSummaryDto {
  invoiceOutstanding: number;
  installmentOutstanding: number;
  totalOutstanding: number;
  oldestOverdueDate: string | null;
  /**
   * The server's reimbursable / out-of-pocket split. ⚠️ **No screen reads either one**, and with no act code
   * reaching an invoice line any more `cnamReimbursable` is structurally 0. Kept as a wire declaration only.
   */
  cnamReimbursable: number;
  patientOutOfPocket: number;
  /**
   * Total refunded to this patient through avoirs. Informational — an avoir returns the cash *and* cancels
   * the fee, so it does not move `totalOutstanding`.
   */
  creditedTotal: number;
  /**
   * What `totalOutstanding` is made of — one row per document that still owes, and the whole of it.
   *
   * ⚠️ **Served, never derived here.** Only the server can apply `PlanBillingRules.BilledPlanIds`, so summing
   * the invoice and plan lists this page happens to have loaded would count a bridged devis on both tracks —
   * measured once already on the plan side: 4 of 4 bridged plans reported the whole devis as unpaid, two of
   * them fully settled. Render these rows; never `.reduce()` your own total from them.
   */
  lines: PatientDebtLineDto[];
}

/** @see PatientBillingSummaryDto.lines */
export interface PatientDebtLineDto {
  /**
   * ⚠️ Branch on this, never on `label` — a `Contains("devis")` once made rewording a sentence change
   * behaviour.
   */
  kind: 'Invoice' | 'TreatmentPlan';
  /** The note or the devis. Re-read it before opening a payment dialog, never trust this page's snapshot. */
  documentId: string;
  /** « 2026-0042 ». Never null in practice — an un-numbered document carries no debt. */
  number: string | null;
  /** « Note d'honoraires » / « Devis ». */
  label: string;
  /**
   * The acts the document bills, comma-joined and capped with a « +N autre(s) » tail. The honest granularity:
   * a payment is recorded against a document and never against a line, so this names the work without
   * claiming which act of it is unpaid.
   */
  covers: string;
  total: number;
  collected: number;
  outstanding: number;
  /** When the debt started. Null when the document carries no date to say it with — then state no age. */
  since: string | null;
  /**
   * ⚠️ **A devis échéance only**, from `InstallmentLateness`. A note d'honoraires is payable on issue, so
   * « en retard » would be true of every unpaid note the day after it was raised. A note carries its age.
   */
  isOverdue: boolean;
  /**
   * A devis only: the oldest unpaid échéance, which is what « Encaisser » targets. **Null means the devis has
   * no échéance able to take the money** — offer the devis itself, never a payment dialog with no target.
   */
  payableInstallmentId: string | null;
  /**
   * What the échéancier can actually accept. Equal to `outstanding` in the ordinary case; **less** when the
   * schedule no longer sums to the plan total, and then the row must say so — `Installment.RecordPayment` is
   * bounded by one échéance's own room, so offering `outstanding` produces a refusal for the figure shown.
   */
  payableRoom: number;
  /**
   * The other document of the same treatment — « suite de la note n° 2026-0019 » on a continuation devis,
   * « suite du devis n° 2026-0012 » on the note it continues. Null on every ordinary row.
   *
   * ⚠️ **Two rows, and the pairing is a sentence rather than a merge.** Collapsing them was the obvious reading
   * of « je devrais voir une seule ligne » and it is wrong twice: a note is per-*fiche*, so one billing a
   * détartrage beside the continued act would drag that détartrage into the treatment; and each row is a
   * settlement surface with its own « Encaisser », reaching la caisse by a different ledger.
   */
  partOfTreatment?: string | null;
  /** The part of `outstanding` due now (« À relancer ») — a whole note, a devis's late échéances. Served, never derived. */
  dueNow: number;
  /** « Note du 14/08 non soldée » / « Échéance du 15/09 dépassée ». Null when nothing is due. */
  dueReason: string | null;
  dueSince: string | null;
  /** « 2 actes faits sur 3 » / « Prochaine échéance le 15/10 ». Null when nothing is left once `dueNow` is paid. */
  runningReason: string | null;
  nextInstallmentDue: string | null;
  /** The acts this document covers, dated ones oldest first, not-started ones last. */
  acts: PatientDebtActDto[];
}

/** One act under a debt line. `progress` counts a stepped act's done séances, never the next one. */
export interface PatientDebtActDto {
  date: string | null;
  designation: string;
  teeth: number[];
  amount: number;
  done: boolean;
  progress: string | null;
}

/** « Reste à payer » (À clôturer) — one page of patients who owe, with both lists' totals over every match. */
export interface ResteAPayerPageDto {
  items: ResteAPayerRowDto[];
  dueTotal: number;
  dueCount: number;
  runningTotal: number;
  runningCount: number;
  page: number;
  pageSize: number;
  totalCount: number;
  totalPages: number;
}

/** One patient who owes. `dueAmount + runningAmount` equals their « Solde dû ». */
export interface ResteAPayerRowDto {
  patientId: string;
  patientName: string;
  phoneNumber: string | null;
  /** The stored dialable form; null hides « Appeler » and « WhatsApp ». */
  phoneE164: string | null;
  dueAmount: number;
  runningAmount: number;
  dueReason: string | null;
  dueDocument: string | null;
  dueDocumentCount: number;
  dueSince: string | null;
  dueDays: number | null;
  runningReason: string | null;
  runningDocument: string | null;
  runningDocumentCount: number;
  runningActsDone: number | null;
  runningActsTotal: number | null;
  nextVisit: string | null;
  nextInstallmentDue: string | null;
}

/** One row of the clinic-wide « Créances » (accounts-receivable) list. */
export interface ReceivableDto {
  patientId: string;
  patientName: string;
  totalOutstanding: number;
  oldestOverdueDate: string | null;
  daysOverdue: number | null;
}

export interface PaymentDto {
  id: string;
  amount: number;
  /** Cash | Cheque | Card | Transfer */
  method: string;
  paidOn: string;
  createdAt: string;
  /**
   * A voided payment was never really received. The row is kept and shown struck through with its motif, so
   * the correction leaves a trail rather than silently disappearing. Voided payments are excluded from every
   * cash read server-side.
   */
  isVoided: boolean;
  voidedAt?: string | null;
  voidReason?: string | null;
  voidedByName?: string | null;
  /** Set when this payment was carried onto the invoice from a treatment-plan installment. */
  sourceInstallmentPaymentId?: string | null;
}

export interface InvoiceDto {
  /**
   * Optimistic-concurrency token (PostgreSQL `xmin`). Send it back on the matching update so the save is
   * checked against the copy this user was shown; a peer's change in between then yields a 409 instead of
   * silently discarding their work.
   */
  version: number;
  id: string;
  patientId: string;
  patientName?: string | null;
  dentalRecordId?: string | null;
  appointmentId?: string | null;
  /**
   * L9 — which practitioner earned this note. **Null is a real answer** (a historical row, or one raised with no
   * practitioner in scope) and must render as « non attribué », never as the clinic.
   */
  doctorId?: string | null;
  /** The practitioner's name, resolved server-side beside the id — the row must not do a lookup per invoice. */
  doctorName?: string | null;
  /** The devis this note was bridged from (devis→facture), or null for a standalone note. */
  treatmentPlanId?: string | null;
  number?: string | null;
  issueDate?: string | null;
  /** Draft | Issued | PartiallyPaid | Paid | Cancelled */
  status: string;
  vatApplicable: boolean;
  vatRate: number;
  stampDutyAmount: number;
  cancellationReason?: string | null;
  totalHt: number;
  totalVat: number;
  totalTtc: number;
  amountCollected: number;
  outstanding: number;
  createdAt: string;
  updatedAt?: string | null;
  /**
   * Server-computed. Do NOT re-derive these from status + amountCollected: that is exactly how the table
   * ended up offering « Annuler » on invoices the API refuses — after a full void the status is Issued and
   * collected is 0, but the voided payment rows are still there.
   */
  canCancel: boolean;
  canCreateAvoir: boolean;
  /** Server-computed. The route for a MISTAKE — replace the note — as opposed to `canCreateAvoir`, which is
   *  the route for money actually handed back. */
  canBeCorrected: boolean;
  /** The note that replaced this one, so a cancelled note is never a dead end. */
  supersededByInvoiceId?: string | null;
  /** The note this one corrects. Set on a correction draft and on the note it becomes. */
  supersedesInvoiceId?: string | null;
  /**
   * Sum of the avoirs established against this invoice — always present, 0 when there are none. Present on
   * the list too, so a row can show that money was credited back without fetching the avoirs themselves.
   */
  creditedTotal: number;
  lines: InvoiceLineDto[];
  payments: PaymentDto[];
  /** Only populated by `invoicesApi.get` (the detail modal); the list carries `creditedTotal` alone. */
  creditNotes: CreditNoteDto[];
}

/** An avoir: the lawful correction for cash already collected on an invoice. */
export interface CreditNoteDto {
  id: string;
  invoiceId: string;
  /** Own per-clinic-per-year sequence, AAAA-NNNN — not the invoice's. */
  number: string;
  issueDate: string;
  amount: number;
  reason: string;
  /** Cash | Cheque | Card | Transfer, or null when the means of refund was not recorded. */
  method?: string | null;
  /** When the money went back — the date la caisse nets it against. */
  refundedOn: string;
}

export interface InvoiceRevenueDto {
  totalInvoiced: number;
  totalCollected: number;
  outstanding: number;
  /**
   * How much of `totalCollected` came in on a **devis échéance** rather than on a note d'honoraires — real
   * money, in la caisse, with **no row on the invoices screen**.
   *
   * ⚠️ A **component of** `totalCollected`, never an addition to it: a caller that sums the two double-counts.
   * Absent on an older response, which reads as zero — and zero is the ordinary case, for a practice that
   * raises a note for everything.
   */
  collectedOnTreatmentPlans?: number;
}

/** One act booked into a séance. */
export interface AppointmentProcedureDto {
  id: string;
  /** The catalog act, or null once that procedure was retired (`name` still stands). */
  procedureTypeId?: string | null;
  /** Live catalog name when the link resolves, else the snapshot taken at booking. */
  name?: string | null;
  durationMinutes?: number | null;
  colorHex?: string | null;
  /** The devis act this line carries out — how a grouped séance reports each of its steps. */
  treatmentPlanItemId?: string | null;
  /**
   * Which **step** of that devis act this séance carries out — « la préparation », « le scellement ». Null for
   * an act done in one sitting.
   *
   * ⚠️ Never set without `treatmentPlanItemId`; the server refuses the pair. The id only — the surfaces that
   * show a step (this dialog, the devis workspace, « Traitements en cours ») all hold the plan already, so a
   * label here would be a second copy of a string the client can resolve.
   */
  treatmentPlanItemStepId?: string | null;
  /**
   * The price agreed for this act at this visit — a **forfait**, not a per-tooth rate — or null when nothing was
   * negotiated and the catalogue tarif stands. What the fiche de soins prices the act at.
   */
  agreedCost?: number | null;
  sequenceNumber: number;
}

/**
 * One row of « À encaisser » (`seance-au-fauteuil`). `kind`: `Unbilled` (fiche saved, no note — « Facturer et
 * encaisser »), `NoteBalance` (an issued note with money still owed — « Encaisser »), `DraftNote` (a draft note exists:
 * it holds no money and no number, so « Encaisser » bills the FICHE and replaces it — `amountDue` is the fiche's, and
 * `draftTotal` is what the draft held, stated in the dialog before the desk confirms).
 */
export interface SeanceToCollectDto {
  appointmentId: string;
  patientId: string;
  patientName: string;
  startUtc: string;
  practitionerName?: string | null;
  dentalRecordId: string;
  kind: "Unbilled" | "NoteBalance" | "DraftNote" | "Treatment";
  amountDue: number;
  invoiceId?: string | null;
  invoiceNumber?: string | null;
  /** A `DraftNote` row: the total the draft held. */
  draftTotal?: number | null;
  /** The devis a `Treatment` row collects on — an échéance of it is due now. */
  treatmentPlanId?: string | null;
  treatmentPlanNumber?: string | null;
}

export interface AppointmentDto {
  /**
   * Optimistic-concurrency token (PostgreSQL `xmin`). Send it back on the matching update so the save is
   * checked against the copy this user was shown; a peer's change in between then yields a 409 instead of
   * silently discarding their work.
   */
  version: number;
  id: string;
  patientId: string | null;
  patientName: string;
  /** The practitioner (Doctor) this appointment is booked with (FK; null = unassigned). */
  doctorId?: string | null;
  appointmentDateTime: string;
  duration: string; // TimeSpan format from backend (e.g., "00:30:00")
  doctorName?: string;
  notes?: string;
  status: string;
  /**
   * The statuses this appointment may legally move to, from the domain's transition table (AC-P1.6). The status
   * Select offers exactly these, and « Annuler » derives its disabled state from whether `Cancelled` is present
   * — instead of the client re-deriving rules that could disagree with the server (and did: the button was
   * disabled on a completed appointment, which is now a legal cancellation).
   */
  allowedNextStatuses?: string[];
  createdAt: string;
  /** The visit's **lead** act — the first of `procedures`. What paints the agenda card. */
  procedureTypeId?: string;
  procedureTypeName?: string;
  procedureColorHex?: string;
  /**
   * Every act booked into this séance, in the dentist's order. A visit is routinely several
   * (« détartrage + deux obturations »); before this existed the second one could only go in the notes.
   *
   * Empty on a « créneau occupé » or a visit booked with no act — a real state, not a missing one. Older
   * responses may omit the key entirely, so read it as `procedures ?? []`.
   */
  procedures?: AppointmentProcedureDto[];
  /**
   * The treatment-plan step this appointment schedules, if any — the **first** one when a séance groups several
   * devis acts. Each act's own link is on its `procedures` entry.
   */
  treatmentPlanItemId?: string | null;
  /**
   * The note d'honoraires raised against this visit, if any (AC-P6.13). Null = not billed yet. A cancelled invoice
   * does not count as billing the visit.
   */
  invoiceId?: string | null;
  /** The billing invoice's number, or null while it is still a draft (a draft consumes no number). */
  invoiceNumber?: string | null;
  /** « Retard » — minutes the patient arrived after the booked start; null/absent when nobody recorded one. */
  lateArrivalMinutes?: number | null;
  /**
   * The visit on the « Salle d'attente » board (`salle-attente`): its lane and its presence times. Absent on a
   * server that predates the feature, which reads exactly as « nobody marked this visit arrived ».
   */
  waitingRoom?: AppointmentWaitingRoomDto | null;
  /** True when the appointment is reflected in Google Calendar (derived server-side from the event id). */
  isSyncedToGoogle: boolean;
  /**
   * The bons de prothèse whose « RDV de pose » is this visit (`lab-order-fitting-booking`). Empty for almost every
   * visit; absent on an older server, read as `labOrders ?? []`.
   */
  labOrders?: AppointmentLabOrderDto[];
}

/** A bon de prothèse to be fitted at this visit — what the RDV window says and what « Marquer posé » needs. */
export interface AppointmentLabOrderDto {
  id: string;
  workDescription: string;
  toothNumber?: number | null;
  /** Sent | InProgress | Received | Fitted. */
  status: string;
  /** The bon's own token, for « Marquer posé » from the RDV window. */
  version: number;
}

/** What a day offers to a booking — the server's `FreeDayState` member names. */
export type FreeDayState = 'Open' | 'Full' | 'Closed' | 'Leave' | 'Unrestricted';

/** One clinic-local day of a practitioner's free starts (`GET /appointments/{id}/free-slots`, `GET /appointments/free-slots`). */
export interface FreeDayDto {
  /** `YYYY-MM-DD`, clinic-local. */
  date: string;
  state: FreeDayState;
  /** `HH:mm`, clinic-local, in order — each one accepted by the save without an override. */
  starts: string[];
}

export interface FreeSlotsDto {
  days: FreeDayDto[];
}

// A medication catalog entry (DB-backed, global reference data from GET /api/medications). Used by the
// ordonnance editor to pick a drug (fills the line name + snapshots the DCI molecules onto it) and by the
// admin catalog screen. Writes are admin-only. `dcis` holds the active ingredient molecules (one or more).
export interface MedicationDto {
  id: string;
  brandName: string;
  form: string;
  strength: string;
  dcis: string[];
  isActive: boolean;
  isProvisional: boolean;
  /** Optimistic-concurrency token — see `PatientDto.version`. Round-trip it on the matching update. */
  version: number;
}

/**
 * « Tabac » on the wire — the storage keys, never the French labels.
 *
 * `lib/tobacco.ts` holds the display map, on the repo's standing English-key/French-display convention
 * (`lib/specialties.ts`, `components/appointment-labels.ts`). ⚠️ Never rename a member: these strings are what
 * the database holds.
 */
export type SmokingStatus = "NonSmoker" | "Smoker" | "FormerSmoker";

/** What a smoker's daily figure counts. Never converted — « un paquet » is not « vingt cigarettes ». */
export type TobaccoUnit = "Cigarettes" | "Packs";

export interface TobaccoUse {
  status: SmokingStatus;
  /** Only ever set alongside `"Smoker"` — the server drops it for the other two statuses. */
  perDay?: number | null;
  /** Null whenever `perDay` is. */
  unit?: TobaccoUnit | null;
}

/** One of a patient's additional numbers, as a screen reads it. Mirror of `PatientPhoneDto`. */
export interface PatientPhoneDto {
  /** The number as reception typed it. This is what is DISPLAYED. */
  value: string;
  /** The dialable form — what a `tel:` link and a WhatsApp action use. Never null, unlike `phoneE164`. */
  e164: string;
}

/**
 * One additional number as a WRITE carries it. Mirror of `PatientPhoneInputDto`.
 *
 * ⚠️ Carries its own `region` — the row's own country selector. A patient's mobile may be Tunisian and their
 * son's French, so one region for the whole record would be wrong exactly where this feature earns its place.
 */
export interface PatientPhoneInput {
  value: string;
  region?: string | null;
}

export interface PatientDto {
  /**
   * Optimistic-concurrency token (PostgreSQL `xmin`). Send it back on the matching update so the save is
   * checked against the copy this user was shown; a peer's change in between then yields a 409 instead of
   * silently discarding their work.
   */
  version: number;
  id: string;
  /** « N° patient » — 1, 2, 3… per cabinet, given by the server, read-only. Print it with `formatPatientNumber`. */
  number: number;
  firstName: string;
  lastName: string;
  /**
   * Optional — a walk-in registered with nothing but a name has none, and the server no longer substitutes
   * « thirty years ago » to keep a NOT NULL column happy. Every age helper already returns null for a falsy value;
   * render « âge inconnu » rather than an age computed from a date nobody gave us.
   */
  dateOfBirth?: string | null;
  gender: string;
  /**
   * Which teeth this patient is charted on — `"Child"` or `"Adult"`. Asked once here instead of by a toggle on the
   * odontogram and another in the fiche editor. See `lib/dentition.ts` for the labels and the known mixed-dentition
   * limitation.
   */
  dentition: string;
  /**
   * Has a human ever answered « quelle denture ? » for this patient?
   *
   * ⚠️ **`dentition` cannot answer that**, which is why this is served separately: the column is NOT NULL with a
   * default of `Adult`, so a deliberate « Définitive » and « nobody ever asked » are the same value. The
   * odontogramme's prompt fires only when nothing can seed the chart (no date of birth, nothing charted) and
   * used to have no way to know it had already been answered — so it came back on every reload. False on every
   * patient recorded before the column shipped: nothing was backfilled, so they are asked once.
   */
  dentitionAnswered?: boolean;
  /** Null when the patient gave none — never a placeholder address. */
  email?: string | null;
  /** Null when the patient gave none. Such a patient receives no reminder and no relance. */
  phoneNumber?: string | null;
  /**
   * The same number in E.164, or null when it is not a deliverable Tunisian one — the server's answer, and what
   * decides whether the patient row offers a WhatsApp action. Never re-derive it here: `lib/phone.ts` holds a
   * mirror of the rule, and a second copy is how a patient becomes contactable on one screen and not another.
   */
  phoneE164?: string | null;
  /**
   * The patient's OTHER numbers, in the order the practice entered them — empty for almost every patient.
   *
   * ⚠️ `phoneNumber` above stays the primary and is unaffected: it is what the rappels dispatch to and what the
   * duplicate check folds. These are the numbers a human dials when the first one does not answer.
   */
  additionalPhones?: PatientPhoneDto[];
  /**
   * Chronic conditions and known allergies — free text, and the two most safety-critical strings on the record.
   *
   * ⚠️ On update these are **tri-state like `notes`**: omit to leave unchanged, send `""` to clear. The edit dialog
   * used to send `.trim() || undefined` for both while its neighbours three lines above sent `.trim()`, and
   * `JSON.stringify` drops `undefined` — so an allergy typed on the wrong patient could not be removed by anyone.
   * Send `""`, never `undefined`, when the intent is to clear.
   */
  medicalHistory?: string;
  /** @see medicalHistory — same tri-state, same reason. */
  allergies?: string;
  /**
   * « Médicaments » — what the patient is currently taking. @see medicalHistory for the tri-state.
   *
   * ⚠️ The third of the three free-text health lists, and the newest. An absent key means « unchanged » on
   * update, so a caller that does not know this field cannot wipe it.
   */
  medications?: string;
  emergencyContactName?: string;
  emergencyContactPhone?: string;
  /**
   * « Adressé par » — who referred the patient. Free text (the referrer is usually outside this clinic).
   * On update: omit to leave unchanged, send `""` to clear.
   */
  referredBy?: string | null;
  /** « Profession ». Free text; on update omit to leave unchanged, `""` to clear. */
  occupation?: string | null;
  /**
   * « Situation familiale ». The stored value IS the French word (« Marié(e) ») — the form offers
   * `MARITAL_STATUS_OPTIONS`, and an imported word outside them is kept and shown as written.
   */
  maritalStatus?: string | null;
  /** « Pays d'origine » — nationality, deliberately not `address.country` (where the patient lives). */
  countryOfOrigin?: string | null;
  /**
   * Whether the patient agreed to automated SMS/WhatsApp reminders.
   *
   * ⚠️ `NotRecorded` **still receives reminders** — it means « nobody has asked yet », not « no ». Every patient
   * on file before this existed is in that state, and treating it as a refusal would have muted every cabinet
   * on the day it shipped. Only `Refused` stops a message.
   */
  reminderConsent?: ReminderConsent;
  /** When the answer was taken, and by whom. Null while `reminderConsent` is `NotRecorded`. */
  reminderConsentRecordedAtUtc?: string | null;
  reminderConsentRecordedBy?: string | null;
  /**
   * Patient-level notes — what to be reminded of on every visit, as opposed to a dental record's notes, which
   * describe one séance. On update: omit to leave unchanged, send `""` to clear.
   */
  notes?: string | null;
  /** Same as `notes` but rendered highlighted at the top of the patient's file. */
  importantNotes?: string | null;
  /**
   * The postal address. ⚠️ Tri-state on update, and `null` is **not** the same as omitting the key: send `null` to
   * clear the stored address, omit it to leave it alone. `undefined` used to be sent for both, so emptying the four
   * address boxes silently did nothing.
   */
  address?: {
    street?: string;
    city?: string;
    state?: string;
    zipCode?: string;
    country?: string;
  } | null;
  /**
   * « Motif de consultation » — why the patient came in the first place, in their own terms.
   *
   * Read beside their name on the patient page, so it is a one-line fact rather than a paragraph. Unbounded on
   * the wire; the display clamps. On update: omit to leave unchanged, send `""` to clear.
   */
  consultationReason?: string | null;
  /**
   * « Tabac ».
   *
   * ⚠️ **Absent means nobody has asked**, which is a different clinical fact from an answered `"NonSmoker"` —
   * never send a `NonSmoker` block to mean « non renseigné ». On update the key is tri-state: omit it to leave
   * the stored answer alone, send an explicit `null` to un-record it.
   */
  tobaccoUse?: TobaccoUse | null;
  /**
   * Archived patients are hidden from lists, search, recall and every picker, but keep every record and stay
   * reachable by direct URL — so a detail page that loads one must be able to say so.
   */
  isArchived: boolean;
  archivedAt?: string | null;
  archiveReason?: string | null;
  /**
   * Set when the Google Calendar import created this record from an event title alone and nobody has confirmed it.
   * Drives the fiche's « à compléter » banner and the patients list's own filter.
   */
  calendarImportPendingReviewSince?: string | null;
  /**
   * « S'agit-il de ce patient ? » — the existing record this imported fiche is probably a duplicate of, resolved
   * server-side. Absent for almost every patient, and absent too when the suggested record no longer exists: an
   * expired question must read as no question.
   */
  suggestedDuplicate?: SuggestedDuplicateDto | null;
  createdAt: string;
}

/**
 * The patient a calendar import resembles closely enough to ask about.
 *
 * Carries the birth date and the phone because the *names* are near-identical by construction — that is what made
 * them a suggestion — so the name alone cannot separate « Imen Nasri » from « Iman Nasri », and « Oui » deletes a
 * record. `phoneMatches` is the strongest confirmation available; a *different* phone never reaches here, it
 * suppresses the suggestion at import.
 */
export interface SuggestedDuplicateDto {
  id: string;
  fullName: string;
  dateOfBirth?: string | null;
  phone?: string | null;
  phoneMatches: boolean;
}

/** What blocks a patient's deletion, read when the confirm dialog opens rather than after clicking. */
export interface PatientDeletionCheckDto {
  patientId: string;
  patientName: string;
  canDelete: boolean;
  isArchived: boolean;
  canArchive: boolean;
  /** French, ready to display. Null when archiving is available. */
  archiveBlockedReason?: string | null;
  blockers: PatientDeletionBlockerDto[];
}

export interface PatientDeletionBlockerDto {
  /** Stable machine key (e.g. `invoices`) — key off this, never the label. */
  kind: string;
  /** French, already pluralised for `count` (e.g. « factures »). */
  label: string;
  count: number;
  /** Patient-detail tab this record kind lives on, so the dialog can link to it. */
  tab?: string | null;
}

export interface PatientMedicalHistoryDto {
  id: string;
  patientId: string;
  description: string;
  date?: string;
  notes?: string;
  createdAt: string;
}

export interface PatientFamilyHistoryDto {
  id: string;
  patientId: string;
  relationship: string;
  condition: string;
  notes?: string;
  createdAt: string;
}

/**
 * One diagnosis an act treats. `rank` orders the options for that diagnosis, least invasive first — and a plan
 * line is pre-filled from rank 0 **only when exactly one act holds it**, because two acts on the same rung (a
 * simple and a surgical extraction) is a clinical judgement, not a tie to break.
 */
export interface ProcedureTreatsDto {
  /** A `ToothCondition` name — « Carie », « Fracture »… */
  condition: string;
  rank: number;
}

export interface ProcedureTypeDto {
  id: string;
  name: string;
  defaultDurationMinutes: number;
  defaultCost?: number;
  colorHex: string;
  description?: string;
  /**
   * Clinical discipline the act is filed under (« Endodontie », « Prothèse fixe »); null/absent = unfiled, which
   * the catalogue and both act pickers group last under « Sans catégorie ».
   *
   * ⚠️ This is what `description` used to carry: the backend catalog seed had nowhere to put a category, so it
   * wrote each act's discipline into the description slot. Anything reading `description` as a grouping key is
   * looking at the old workaround — read `category`.
   */
  category?: string | null;
  /** ToothCondition name this procedure produces on the odontogram, or null. */
  resultingCondition?: string | null;
  /**
   * The charted diagnoses this act treats, each with its rank among that diagnosis' options (0 = first choice,
   * least invasive). The **inverse** of `resultingCondition` and not derivable from it: no act ends in « Carie »,
   * so inverting that field leaves every pathology with nothing to offer — which is why the odontogram used to
   * seed a blank, costless plan line for the most common diagnosis there is.
   *
   * ⚠️ Absent on an older response. Treat that as « this act treats nothing », never as « treats everything ».
   */
  treats?: ProcedureTreatsDto[];
  isActive: boolean;
  /**
   * AC-P4.9/4.14 — the stock this act consumes each time it is performed. Empty means the act has opted out
   * and consumes nothing (AC-P4.11), which is the default.
   */
  materials: ProcedureTypeMaterialDto[];
  /**
   * The clinical steps this act is **proposed** as when added to a devis — « Préparation, Empreinte,
   * Scellement définitif » for a bridge. Empty for an act done in one séance, which is the default and sixteen
   * of the nineteen seeded acts.
   *
   * A suggestion the plan line then owns and edits per case, never a constraint: the catalogue *proposes*, the
   * devis *possesses*. Editing it here touches no devis already under way.
   *
   * ⚠️ Absent on an older response — read that as « none proposed ».
   */
  defaultSteps?: ProcedureStepTemplateDto[];
  /** Optimistic-concurrency token — see `PatientDto.version`. Round-trip it on the matching update. */
  version: number;
  createdAt: string;
  updatedAt?: string;
}

/** One line of an act's material list. */
export interface ProcedureTypeMaterialDto {
  stockItemId: string;
  quantityPerAct: number;
}

/**
 * One suggested step of a catalogue act. Order is the list's own — there is no rank field, because the template
 * is read whole and copied whole onto the plan line, which is where ranks become real.
 */
export interface ProcedureStepTemplateDto {
  label: string;
  /**
   * Chair time for this step, or null when the practice has not estimated it.
   *
   * ⚠️ Never summed into the act's own `defaultDurationMinutes` — the steps happen on different days, so adding
   * them up would treble a bridge's agenda block.
   */
  durationMinutes: number | null;
  /**
   * Calendar days that must elapse after the previous step, or null when the interval is clinically free.
   *
   * ⚠️ A different quantity from the chair time above: that one sizes the appointment, this one decides when it
   * is due. Holding only the first is what made the worklist alarm on a flat fortnight whatever the protocol —
   * osseointegration is eight to twelve weeks, so a correctly-progressing implant read as abandoned.
   */
  minDaysAfterPrevious?: number | null;
}

/**
 * One act the cabinet has started and not finished — the row of « Traitements en cours ».
 *
 * ⚠️ Carries **no money figure at all**, and that is what lets the screen be open to the whole team: booking the
 * next séance is reception's job. A « reste à payer » here would move it behind the practitioner policy.
 */
/**
 * One act of a past fiche that could turn out to need another séance — the rows behind « C'est la suite d'une
 * séance précédente ? ».
 *
 * ⚠️ The money fields describe **the note that already bills it**, not the devis the continuation will create.
 * An act invoiced at 1 000 DT with 800 collected leaves 200 owed on that note; the new devis is attached to it
 * and owes nothing, which is what keeps « Solde patient » from counting the work twice.
 */
export interface ContinuableActDto {
  dentalRecordId: string;
  actId: string;
  /** When the séance took place — how the dentist recognises it in the list. */
  interventionDate: string;
  procedureName: string;
  procedureTypeId: string | null;
  toothNumbers: number[];
  cost: number;
  /**
   * The dentist ticked « Acte non terminé » when charting the séance.
   *
   * ⚠️ It moves the row to the TOP of the list and never removes any other row. A fiche records what was
   * carried out and never what remains, so the tick is the only thing that knows an act was left unfinished —
   * and it is also the easiest thing to forget, being one checkbox at the end of a séance. Filtering on it
   * would turn the one gesture that helps into the one you cannot recover from having skipped.
   */
  isUnfinished: boolean;
  /** The note already billing that fiche, or null when the séance was never billed. THE fork of the feature. */
  invoiceId: string | null;
  invoiceNumber: string | null;
  /** Still owed on that note. 0 when there is no note, or when it is settled. */
  invoiceOutstanding: number;
  /**
   * The note's WHOLE total, not this act's share — what the plan read sums once the devis exists, so the
   * booking card can state « total des deux séances » before it does. 0 when there is no note.
   */
  invoiceTotal: number;
}

export interface TreatmentInProgressDto {
  planId: string;
  /** The devis number (`AAAA-NNNN`). */
  planNumber: string | null;
  patientId: string;
  /** Resolved server-side in one batched read. Null when the patient record has since been deleted. */
  patientName: string | null;
  itemId: string;
  designationFr: string;
  /**
   * The act's 1-based place in its devis, over the acts that still count (a parked one is excluded).
   *
   * ⚠️ The row is about one **act** while its loudest identifier is the devis number, and only the acts
   * carrying a protocol are listed — so a devis of three acts whose stepped one is the third shows a single
   * line reading « 2026-0015 · Retraitement endodontique », and that is read as the devis being *called* that.
   *
   * ⚠️ A position, never a ratio: « acte 3 sur 3 » is the shape N31 bans, and it would announce « les 3 actes
   * sont faits » about a devis with nothing done.
   */
  planActRank: number;
  /** How many acts the devis still counts — the rank is printed only past one. */
  planActCount: number;
  stepsTotal: number;
  stepsDone: number;
  /** Which séances are done, 1-based (H9) — the dots read each séance, not the first `stepsDone` of them. */
  doneStepNumbers?: number[];
  nextStepId: string | null;
  nextStepLabel: string | null;
  /** 1-based for display — « étape 3 sur 3 ». The stored rank is 0-based. */
  nextStepNumber: number | null;
  nextStepEstimatedDurationMinutes: number | null;
  /** When the most recent carried-out step happened — what the list is ordered by, oldest first. */
  lastStepDoneOn: string | null;
  /**
   * The appointment already booked for the **next** step, when there is one — so the row reads « prochaine
   * séance le 3 octobre » instead of offering to book what is booked.
   *
   * ⚠️ Rows are **not** filtered on this: a treatment under way belongs on the list either way, and filtering
   * after the page was cut would make `totalCount` describe a different set than the rows do.
   */
  nextStepAppointmentId: string | null;
  nextStepAppointmentAt: string | null;
  /**
   * The earliest day the next séance should happen, from the protocol's own interval and the previous step's
   * date. Null where the protocol states no interval — « no opinion », and most acts.
   *
   * ⚠️ This is what makes « pas encore due » sayable. Without it the list alarmed on a flat fortnight whatever
   * the act was, so an implant waiting the eight to twelve weeks of ostéointégration its own protocol specifies
   * looked exactly like a treatment the practice had forgotten — and a list that flags correct clinical waiting
   * as overdue stops being read, which is when it also stops catching the bridge that really was abandoned.
   */
  nextStepDueFrom: string | null;
}

// A single act line on a dental record. A record can carry many acts.
export interface DentalRecordActDto {
  id: string;
  procedureTypeId?: string | null;
  procedureName: string;
  /** The act's total fee (authoritative). */
  cost: number;
  /** Per-unit price `cost` was built from; null when never captured (records created before per-tooth pricing). */
  unitCost?: number | null;
  /** True when `cost` is `unitCost` × treated teeth; false = flat session fee. */
  isPerTooth: boolean;
  toothNumbers: number[];
  /** The subset of `toothNumbers` that are pontiques — see `DentalActInput.ponticToothNumbers`. */
  ponticToothNumbers?: number[];
  /** The subset that are piliers on an implant — see `DentalActInput.implantPilierToothNumbers`. */
  implantPilierToothNumbers?: number[];
  /**
   * « Acte non terminé » — the dentist's own statement that this act needs another séance.
   *
   * ⚠️ Read back and sent back on every save. `SetActs` rebuilds the whole act list server-side, so an editor
   * that cannot see the tick sends it back false and an ordinary re-save of the fiche marks the act finished —
   * no gesture, no toast, and the act simply leaves « Suites à planifier ». Same trap as
   * `ponticToothNumbers`, one field over and quieter.
   */
  isUnfinished?: boolean;
  /** The endodontic record (canals, LT, séance), read back and sent back WHOLE — null for every other act. */
  endo?: EndoRecordDto | null;
  /** ToothCondition name this act results in on the odontogram, or null. */
  resultingCondition?: string | null;
  surfaces?: string | null;
  note?: string | null;
}

/** One canal of an endodontic act (features/endo-canal-record). */
export interface EndoCanalDto {
  name: string;
  /** Longueur de travail, mm, one decimal. */
  workingLengthMm?: number | null;
  referencePoint?: string | null;
  masterFileIso?: number | null;
  taperPercent?: number | null;
  masterConeIso?: number | null;
  state: EndoCanalState;
  /** Client-only, never sent: the row's React key, so a removal never moves a draft onto the next canal. */
  clientKey?: string;
  /** Client-only, never sent: the text typed into a number that could not be read — the save is refused while any is left. */
  unreadable?: Partial<Record<EndoNumberField, string>>;
}

/** The typed numbers of a canal. */
export type EndoNumberField = "workingLengthMm" | "masterFileIso" | "taperPercent" | "masterConeIso";

/** Pulp tests; null = not done. */
export interface EndoTestsDto {
  cold?: ColdResponse | null;
  percussion?: boolean | null;
  palpation?: boolean | null;
}

/** One tooth of an endodontic act. */
export interface EndoToothDto {
  tooth: number;
  pulp?: PulpDiagnosis | null;
  apical?: ApicalDiagnosis | null;
  tests?: EndoTestsDto | null;
  canals: EndoCanalDto[];
}

/** What the séance did, for the whole act. */
export interface EndoSessionDto {
  rubberDam?: boolean | null;
  irrigants: Irrigant[];
  medication?: IntracanalMedication | null;
  temporaryFilling?: boolean | null;
  obturation?: ObturationTechnique | null;
  sealer?: string | null;
  incidents: EndoIncident[];
}

/** An act's endodontic record — per tooth, plus the séance. */
export interface EndoRecordDto {
  teeth: EndoToothDto[];
  session?: EndoSessionDto | null;
}

/**
 * One act a dentist marked « non terminé » that no devis has picked up yet — a row of « Suites à planifier ».
 *
 * ⚠️ This list is a STATEMENT where {@link ContinuableActDto}'s is a question: that one offers every recent act
 * because nothing can know which was unfinished, this one carries only what a human ticked. So the same flag is
 * a sort there and a filter here, and neither is the other's bug.
 *
 * ⚠️ The money is stated and never moved. An act billed 1 000 with 800 collected still owes 200 on ITS NOTE,
 * where la caisse, « Créances » and « Solde patient » already carry it.
 */
export interface UnfinishedActDto {
  dentalRecordId: string;
  actId: string;
  patientId: string;
  /** The dentist the fiche attributes the séance to — what « Planifier » pre-picks (cabinet de groupe A5). */
  doctorId?: string | null;
  /** Null when the patient could not be read — « je ne sais pas », never a nameless row. */
  patientName: string | null;
  interventionDate: string;
  procedureName: string;
  procedureTypeId: string | null;
  toothNumbers: number[];
  cost: number;
  /** The note already billing the fiche, or null. Branch on the ID: a DRAFT note collects and has no number. */
  invoiceId: string | null;
  invoiceNumber: string | null;
  invoiceOutstanding: number;
  /**
   * A séance already in the diary for this PATIENT, or null.
   *
   * ⚠️ Per patient and never per act — nothing links a booking to an act with no treatment behind it, which is
   * exactly what these acts are. The row must say « un rendez-vous est déjà prévu », never « cet acte est
   * planifié »: claiming the stronger of the two is how a worklist starts lying.
   */
  nextAppointmentAt: string | null;
}

/** Fiche de soins or saisie libre (`DentalRecordKind` on the server — `SaisieLibreTests` holds the pair). */
export type DentalRecordKind = "Fiche" | "Libre";

export interface DentalRecordDto {
  /**
   * Optimistic-concurrency token (PostgreSQL `xmin`). Send it back on the matching update so the save is
   * checked against the copy this user was shown; a peer's change in between then yields a 409 instead of
   * silently discarding their work.
   */
  version: number;
  id: string;
  patientId: string;
  /**
   * The appointment this fiche documents, or null when it was entered outside the agenda. Lets a screen answer
   * « cette séance a-t-elle déjà une fiche ? » — nothing could before, because the column was never populated.
   */
  appointmentId?: string | null;
  interventionDate: string;
  /** Derived summary string over the acts (read-only). */
  procedureType: string;
  /** A libre has no act: its total is what was collected, and it prints as « Soins dentaires ». */
  kind: DentalRecordKind;
  /** Derived sum of act costs (read-only). */
  cost: number;
  amountPaid: number;
  /**
   * How `amountPaid` was settled — `Cash` | `Cheque` | `Card` | `Transfer`, or null/absent when nothing was
   * recorded, which every read takes as cash. The payment this fiche produces carries it, so a séance settled by
   * cheque finally reaches « Chèques à encaisser » instead of being counted under « dont espèces ».
   */
  paymentMethod?: string | null;
  /** The cheque's identity — null for any other method (the server refuses details on one). */
  chequeNumber?: string | null;
  chequeBankName?: string | null;
  /** A bare `YYYY-MM-DD` calendar day. Never round-trip it through `toISOString()`. */
  chequeDueDate?: string | null;
  balance: number;
  notes: string[];
  importantNotes: string[];
  isAdultTeeth: boolean;
  /** Derived union of all act teeth (read-only). */
  toothNumbers: number[];
  acts: DentalRecordActDto[];
  createdAt: string;
  updatedAt?: string;
  /**
   * What saving this fiche did about its « Montant payé » — present on the create/update responses only, since
   * it is the outcome of a post-commit side effect rather than stored state (a later GET leaves it undefined).
   *
   * The billing is best-effort for the *record* but must never be silent about the *cash*: a swallowed failure
   * would leave the user believing money was recorded when it was not, which is the very defect this replaced.
   */
  billing?: DentalRecordBillingDto | null;
  /**
   * What saving this fiche did about money collected for the **treatment** it carries out — the second, separate
   * figure, present on the create/update responses only for `billing`'s reason.
   *
   * ⚠️ Two fields because they are two quantities, and no arithmetic is ever done between them: « Payé » settles
   * this séance's own acts on a note d'honoraires, « Encaissé sur le traitement » draws down a multi-séance act
   * priced once on its devis. A mixed fiche — a devis act plus a filling done the same day — legitimately has
   * both. Undefined when the séance carries no treatment act at all, which is not the same as « collected 0 ».
   */
  treatmentCollection?: TreatmentCollectionDto | null;
  /**
   * What this séance actually collected onto the treatment it carries out — read back from the échéancier
   * ledger, present on every read (unlike `treatmentCollection`, which reports one save).
   *
   * ⚠️ A séance of a multi-séance act is priced 0 on its fiche, so `cost` and `amountPaid` are both 0 and the
   * history printed « 0,000 DT » for three séances that had taken 1 000 DT between them. Derived from the
   * ledger, never stored beside it, so voiding a payment corrects the history with it.
   */
  collectedOnTreatment?: number | null;
  /**
   * What the séance's note has collected for this fiche — the chair's « Payé » and the desk's payments alike. Null
   * when no issued note bills it. « Payé » reopens on this figure (`seance-au-fauteuil`): the desk's money is never
   * written back onto the fiche.
   */
  collectedOnNote?: number | null;
  /**
   * The devis act's own **id**, so a reopened fiche can re-establish « Acte planifié ».
   *
   * ⚠️ Without it an edited fiche of a devis-carried act read as un-carried — no « Suivi comme traitement »
   * notice, no « Encaissé sur le traitement » field, and the act card announcing its locked 0 against the
   * catalogue tarif as « geste de 500,000 DT » with a « remettre au tarif » link, i.e. a discount nobody
   * granted, one press from re-charging the devis. Cleared server-side when the money read names a different
   * plan from the clinical link, so it never points at an act of another treatment.
   */
  treatmentPlanItemId?: string | null;
  /** Every act of that devis this fiche carries, the lead included (C4b) — so a reopened fiche marks them all. */
  treatmentPlanItemIds?: string[];
  /** The devis act this séance carries out — see `DentalRecordDto.TreatmentActDesignation`. */
  treatmentActDesignation?: string | null;
  /** The step it carried out, with its rank («  Pose de l'implant », 3 of 6). Null for an act booked whole. */
  treatmentStepLabel?: string | null;
  treatmentStepNumber?: number | null;
  treatmentStepTotal?: number | null;
  /** The treatment that money went to, so the row can name it. */
  treatmentPlanId?: string | null;
  /** @see treatmentPlanId */
  treatmentPlanNumber?: string | null;

  /**
   * The ordonnance this séance produced (a `MedicalDocument` of type `prescription`), or null when nothing was
   * prescribed.
   *
   * ⚠️ It is what lets a REOPENED fiche edit the ordonnance it already issued instead of writing a second one —
   * and the modal reads that document (and its own `version`) fresh from this id rather than trusting the
   * history row it was opened from, because the same document is editable from `/documents/prescription` and a
   * stale copy round-tripped from a list read would silently overwrite whatever that door wrote.
   */
  prescriptionDocumentId?: string | null;

  /**
   * Row-sized labels of what was prescribed — « Augmentin Comprimé 1 g », « Radiographie panoramique ».
   * Empty when nothing was.
   *
   * ⚠️ **Served, never re-derived here.** The printed sentence has one owner
   * (`PrescriptionContent.FormatLine`) and a séance row has no business reimplementing it; what a row shows is
   * a deliberately shorter label, and the server's `PrescriptionLines.ShortLabel` is the one that decides it.
   */
  prescriptionSummary?: string[];

  /**
   * The **demande d'examens** this seance produced (a `MedicalDocument` of type `examens`), or null when no
   * examen was requested.
   *
   * ⚠️ **Independent of `prescriptionDocumentId`, not an alternative to it.** A medicament and an examen may
   * not share a sheet, so a visit that prescribes an antibiotic and a panoramique produces TWO papers with two
   * ids, and both doors have to be offered. See `DocumentTypes.Examens`.
   */
  examensDocumentId?: string | null;
  /**
   * The two ordonnances' versions after the save that returned this fiche (0 = none, or not from a save). A fiche
   * kept open after « Enregistrer » sends them back on its next save, so it never 409s against its own last save.
   */
  prescriptionDocumentVersion?: number;
  examensDocumentVersion?: number;

  /**
   * Row-sized labels of the examens requested. Served, for `prescriptionSummary`'s reasons.
   */
  examensSummary?: string[];

  /**
   * The practitioner the seance attributes the work to. Served so the fiche's ordonnance APERCU is composed
   * in the same name as the document the save emits - without it the preview falls back to the caller's own
   * doctor record, which is right on a new fiche and quietly wrong on a colleague's reopened one.
   */
  doctorId?: string | null;
}

/** What saving a fiche did about the treatment it carries out. Mirrors the backend `TreatmentCollectionOutcome`. */
export type TreatmentCollectionOutcome =
  /** Nothing was offered towards the treatment — the ordinary séance where the patient pays nothing today. */
  | 'NotCollected'
  /** Money went onto the treatment's échéancier. */
  | 'Collected'
  /** The séance's figure was already on the échéancier — an ordinary re-save. */
  | 'AlreadyCollected'
  /** A rule said no, and `message` names it. */
  | 'Refused';

export interface TreatmentCollectionDto {
  outcome: TreatmentCollectionOutcome;
  treatmentPlanId?: string | null;
  /** The devis number — possibly minted by this very save; see `devisIssued`. */
  planNumber?: string | null;
  /** What this save put on the échéancier — the increment, never the cumulative figure. */
  amountCollected?: number | null;
  /** What the patient still owes on the treatment afterwards — what the next séance prefills from. */
  outstanding?: number | null;
  /**
   * True when this save is what gave the treatment its devis number. The UI must say so: a gapless number was
   * consumed and can only be released by a cancellation carrying a motif.
   */
  devisIssued: boolean;
  /** The note d'honoraires the money went onto, when the treatment is billed on one — `outstanding` is then its. */
  noteNumber?: string | null;
  /** The French reason, for `Refused`. */
  message?: string | null;
}

/** The money outcome of a fiche save. Mirrors the backend `DentalRecordBillingOutcome`. */
export type DentalRecordBillingOutcome =
  /** No payment on the fiche, so nothing was billed. Not an error. */
  | 'NotCollected'
  /** A note d'honoraires was issued and the payment recorded. */
  | 'Billed'
  /** The fiche was already on a live note with nothing to add — the expected outcome of re-saving one. */
  | 'AlreadyBilled'
  /**
   * « Montant payé » was raised on an already-billed fiche, and the difference was recorded as an additional
   * payment on the **same** note. `amountCollected` is what this save put in the till, not the note's new total.
   */
  | 'ToppedUp'
  /**
   * A rule said no — the amount was lowered, the acts changed after issue, or the note is annulée/créditée.
   * Distinct from `Failed`: nothing went wrong, and `message` names the next step (an avoir).
   */
  | 'Refused'
  /** The record saved, the billing did not. The user has to be told. */
  | 'Failed';

export interface DentalRecordBillingDto {
  outcome: DentalRecordBillingOutcome;
  invoiceId?: string | null;
  invoiceNumber?: string | null;
  amountCollected?: number | null;
  /** French reason, for `Failed`, `Refused` and `AlreadyBilled`. */
  message?: string | null;
}

// Per-act input when creating/updating a dental record (used for both create and update).
export interface DentalActInput {
  procedureTypeId?: string | null;
  procedureName: string;
  /** The act's total fee. The server stores it as sent — never recomputed from the unit price. */
  cost: number;
  /** Optional per-unit price the total was built from (pricing provenance for the editor + invoice). */
  unitCost?: number | null;
  /** Whether `cost` is per treated tooth (else a flat session fee). Ignored when the act has no teeth. */
  isPerTooth: boolean;
  toothNumbers: number[];
  /**
   * The teeth of this act that are **pontiques** (suspended, no root) rather than **piliers** (crowned, rooted).
   * Always a subset of `toothNumbers`, and meaningful only when `resultingCondition` is a bridge unit.
   *
   * ⚠️ Omit it or send `[]` and the act charts exactly as it always did — one condition across all its teeth.
   * The split is opt-in per act, so no existing caller changes behaviour by not knowing about this.
   */
  ponticToothNumbers?: number[];
  /**
   * The subset of `toothNumbers` that are piliers carried by an **implant** rather than a natural tooth.
   *
   * ⚠️ Same contract as `ponticToothNumbers`, and the server makes the two **disjoint** with pontique
   * winning. Omitting both is what keeps an act charting one condition across all its teeth, exactly as before.
   */
  implantPilierToothNumbers?: number[];
  /**
   * « Acte non terminé » — the dentist's own statement that this act needs another séance.
   *
   * ⚠️ Optional so every older caller keeps working, and **always sent by the fiche's own editor**: `SetActs`
   * rebuilds the whole act list, so omitting the key on a re-save marks the act finished. That is a clinical
   * claim nobody made, and its only symptom is the act quietly leaving « Suites à planifier ».
   */
  isUnfinished?: boolean;
  /** The endodontic record; absent or null = none. The fiche always sends it, whole. */
  endo?: EndoRecordDto | null;
  resultingCondition?: string | null;
  surfaces?: string | null;
  note?: string | null;
}

// Practitioner document identity (FR-2.5 / FR-3.1): CNOMDT ordre number + whether a cachet image is on file.
export interface DoctorProfileDto {
  id: string;
  fullName: string;
  specialty: string;
  ordreNumberCnomdt?: string | null;
  hasCachet: boolean;
  cachetContentType?: string | null;
  /** Optimistic-concurrency token — see `PatientDto.version`. Round-trip it on the matching update. */
  version: number;
}

export interface PatientFileDto {
  id: string;
  patientId: string;
  folderId?: string;
  fileName: string;
  contentType: string;
  fileSize: number;
  fileType: string;
  description?: string;
  uploadedAt: string;
  uploadedBy?: string;
  /**
   * Where the bytes are. `Hosted` — the server can serve them, as it always could. `Vault` — they are in the
   * cabinet's own coffre and never reached the server, so this machine can open the original only if it holds
   * that folder. Never infer it from a null; the server states it.
   */
  residency: 'Hosted' | 'Vault';
  /** Lower-case hex SHA-256 of a coffre original. Null for a hosted file, whose store vouches for itself. */
  contentHash?: string | null;
  /** Whether a stand-in image exists for a coffre original that is out of reach on this machine. */
  hasPreview: boolean;
  /** Optimistic-concurrency token — see `PatientDto.version`. Round-trip it on the matching update. */
  version: number;
  /**
   * `Camera` for a photo filed by « Importer les photos » (`features/camera-photo-import`); `Upload` for every
   * other file. Optional because a server older than the feature does not send it.
   */
  origin?: 'Upload' | 'Camera';
  /** When a camera photo was taken (UTC ISO), or null. */
  capturedAt?: string | null;
  /** « Canon EOS 250D » — a display snapshot of the camera. */
  cameraModel?: string | null;
  /** The PC holding this photo's full-size original — « Original : PC ACCUEIL » — or null when none was kept. */
  originalHeldBy?: string | null;
  originalSizeBytes?: number | null;
}

/**
 * An upload in flight — what a client needs to send the next part, and to find out where it got to.
 *
 * ⚠️ **`receivedParts` is the server's count, never the browser's.** The two disagree exactly when it matters:
 * a part whose response was lost is stored here and unknown there, and a client trusting its own tally would
 * either re-send eight megabytes or, worse, skip a part and assemble a file with a hole in it.
 */
export interface FileUploadSessionDto {
  uploadId: string;
  fileName: string;
  /** The size of every part but the last — the unit all the resume arithmetic is done in. */
  chunkSize: number;
  declaredLength: number;
  totalParts: number;
  receivedParts: number;
  receivedBytes: number;
  /** The only part this upload will accept next. What a resuming client reads. */
  nextPart: number;
  expiresAtUtc: string;
}

export interface PatientFolderDto {
  id: string;
  patientId: string;
  parentFolderId?: string;
  name: string;
  fileCount: number;
  subFolderCount: number;
  createdAt: string;
  updatedAt?: string;
}

/**
 * One card of the « Fichiers » directory (`/fichiers`) — a patient plus the state of their own file drawer.
 *
 * `lastUploadedAt` is null for an empty drawer, and the card says « Aucun fichier » rather than rendering a date
 * it does not have. `totalBytes` is 0 in that case: `fileCount` is what tells « rien » from « des fichiers
 * vides », so a nullable size would be a second way to ask the same question.
 */
export interface PatientFileSummaryDto {
  patientId: string;
  firstName: string;
  lastName: string;
  /** The stored number, exactly as typed. Null when the patient gave none. */
  phoneNumber?: string | null;
  fileCount: number;
  totalBytes: number;
  lastUploadedAt?: string | null;
}

export interface MedicalDocumentDto {
  id: string;
  patientId: string;
  patientName: string;
  patientAge?: string;
  documentType: string;
  documentDate: string;
  recipientDoctorName?: string;
  recipientDoctorSpecialty?: string;
  contentJson: string;
  clinicName: string;
  clinicAddress: string;
  clinicPhone: string;
  doctorName: string;
  doctorSpecialty: string;
  isDraft: boolean;
  fileId?: string;
  appointmentId?: string | null;
  /**
   * The fiche de soins that emitted this document, when one did.
   *
   * ⚠️ **Not the same fact as `appointmentId`.** The appointment is null on every fiche charted outside the
   * agenda, so the Documents tab's « Seance » column printed « — » for exactly those rows. It also decides
   * which door « Modifier » offers: a document a fiche owns must be edited IN that fiche, because the next
   * fiche save recomposes its `contentJson` and would silently overwrite a standalone edit.
   */
  dentalRecordId?: string | null;
  /** The dentist the document is issued by — what the editor reopens « Émis par » on. Null on older documents. */
  issuingDoctorId?: string | null;
  /** Optimistic-concurrency token — see `PatientDto.version`. Round-trip it on the matching update. */
  version: number;
  createdAt: string;
  updatedAt?: string;
}

// A recorded tooth-condition entry on a patient's odontogram (GET /patients/{id}/odontogram). A tooth can
// have MANY entries — one per recorded treatment. `condition` is a ToothCondition enum name: Sain | Carie |
// Obturation | Couronne | TraitementDeCanal | Bridge | Implant | ExtraitAbsent | ATraiter. `surfaces` is a
// compact string like "MOD" (M/O/D/V/L). Conditions are captured when adding/editing a dental record, so
// each entry links back to its source record via `dentalRecordId`.
export interface ToothStateDto {
  id: string;
  toothNumber: number;
  condition: string;
  /** "Diagnosis" (charted directly) or "Treatment" (from a dental record). */
  source: string;
  surfaces: string | null;
  note: string | null;
  treatmentDate: string;
  dentalRecordId: string | null;
  /**
   * Which bridge this tooth belongs to, or null — see `ToothState.BridgeGroupId`.
   *
   * ⚠️ `bridge-runs.ts` is the only reader. A **null** is not an absence of information but a first-class
   * case: it means « ungrouped », which the chart answers with the legacy adjacency scan rather than by
   * drawing nothing.
   */
  bridgeGroupId: string | null;
  createdAt: string;
}

// A single act line on a treatment plan / devis. Either a catalog act (procedureTypeId set) or
// a free-text designation. `status` is Planned | Done.
export interface TreatmentPlanItemDto {
  id: string;
  /**
   * The clinic's own procedure this act is performed as, when it was chosen from « Mes actes ». Drives the
   * procedure prefill when the act is booked. Null for CNAM-only lines, hand-typed lines, and any act created
   * before the column existed (those fall back to a name match).
   */
  procedureTypeId: string | null;
  designationFr: string;
  toothNumbers: number[];
  /**
   * The teeth this act has actually been carried out on, from the fiches its séances produced — **derived**,
   * and distinct from `toothNumbers`, which is what the devis LINE says (very often nothing: « acte général »).
   * See `TreatmentPlanItemDto.TreatedToothNumbers` for why the odontogram fix made this load-bearing.
   */
  treatedToothNumbers?: number[];
  /** The act's tarif, before any remise. Never what the patient owes — read `netCost`. */
  plannedCost: number;
  /**
   * The remise granted on this act (S2), 0 on an ordinary line.
   *
   * ⚠️ A surface printing money for this act reads `netCost`. Both figures are here so the row can show
   * « 400,000 − 50,000 » rather than a 350 nobody can account for — which is the whole reason a remise is a
   * field instead of a lower price typed over the tarif. Absent on an older response = no remise.
   */
  discountAmount?: number;
  /**
   * What this act costs the patient: `plannedCost − discountAmount`. **Served, never subtracted here** — a
   * second implementation of a money rule is this repo's dominant defect shape. Fall back to `plannedCost`
   * when absent (an older response carries no remise either).
   */
  netCost?: number;
  /**
   * The note d'honoraires that already collects this act's fee, when the devis deliberately holds it at **0**.
   * Null on every ordinary line.
   *
   * ⚠️ **This is what lets the act row withhold the price and name the note instead.** A bare « 0,000 DT » on a
   * line whose fee the patient has already part-paid is exactly what was reported as a money gap — the figure
   * was right everywhere, but the treatment screen showed the *devis'* money as the treatment's. The rule was
   * already written one file over, in `act-card.tsx`'s « Aucun honoraire sur cette séance ».
   *
   * ⚠️ Absent (not just null) on an older response — treat that as « nothing carries it » and print the cost.
   */
  billedOnInvoiceId?: string | null;
  /** @see billedOnInvoiceId */
  billedOnInvoiceNumber?: string | null;
  /**
   * What that note bills for **this act** — the figure the row states in place of the 0. `0` where it could not
   * be recovered (a séance that billed several acts), and then the row names the note without a figure.
   */
  billedOnInvoiceAmount?: number;
  /** What is still owed on that note, so the row can send the reader to the right door. */
  billedOnInvoiceOutstanding?: number;
  status: string;
  doneDate: string | null;
  linkedDentalRecordId: string | null;
  /** Clinical order within the plan (0-based). The API returns acts already sorted by it. */
  sequenceNumber: number;
  /**
   * Derived read-back (query paths only): the appointment that currently speaks for this act — the earliest
   * upcoming live one, else the most recent past live one. Null when nothing is booked, *including* when the
   * only linked appointment was cancelled or a no-show, so the act returns to « À planifier » and can be
   * booked again. See `plan-next-action.ts` for the état mapping.
   */
  scheduledAppointmentId?: string | null;
  scheduledAt?: string | null;
  scheduledAppointmentStatus?: string | null;
  /**
   * The act's clinical steps in order — « Préparation, Empreinte, Scellement ». **Empty for an act done in one
   * séance**, which is every line written before steps existed and most written after, so a surface that
   * ignores this field behaves exactly as it did.
   *
   * ⚠️ Absent on an older response. Treat that as « no steps », never as « unknown »: `plan-next-action` keys
   * the row's état off `nextStepId`, and an undefined list must read as a one-sitting act.
   */
  steps?: TreatmentPlanItemStepDto[];
  /** How many of `steps` are carried out. Derived server-side from the rows. */
  stepsDone?: number;
  /**
   * The next step still to carry out, or null when there is none (or the act has no steps). This is what the
   * row's single primary action names — « Planifier le scellement » — and what its badge answers for.
   */
  nextStepId?: string | null;
  /**
   * The earliest day the next step should be carried out, from the protocol's interval and the previous step's
   * date. Null when the act has no next step, states no interval, or has nothing delivered to count from —
   * which is « no opinion » and the ordinary case.
   */
  nextStepDueFrom?: string | null;
  /**
   * Parked by « Arrêter le traitement »: not part of the treatment any more, contributing to no total and no
   * progress count, and keeping every step, date and fiche link it had. Restored by « Reprendre ».
   */
  isWithdrawn?: boolean;
}

/**
 * One clinical step of a planned act. Carries **no money**: the fee lives once on the act's `plannedCost`, and
 * a step that could be priced would put one act on several invoice lines — which the CNAM ceiling read, applying
 * no per-line cap, would then count once per line.
 */
export interface TreatmentPlanItemStepDto {
  id: string;
  label: string;
  /** Clinical order within the act (0-based, dense). Steps arrive already sorted. */
  sequenceNumber: number;
  doneDate: string | null;
  /**
   * The fiche de soins that evidences this step. **Per step** — which is the whole point: the act-level link is
   * refused a second, different record, so before steps a bridge charted across three séances was refused on
   * the second.
   */
  linkedDentalRecordId: string | null;
  estimatedDurationMinutes: number | null;
  /**
   * Calendar days to wait after the previous séance, when the protocol states one — a different quantity from
   * the chair time above. Null means the interval is clinically free, never zero.
   */
  minDaysAfterPrevious?: number | null;
  /**
   * The earliest day this step should be carried out — `minDaysAfterPrevious` counted from the PREVIOUS step's
   * own date (S5). Null when either is unknown, which is the ordinary case on a fresh devis and means « no
   * opinion »: a step whose predecessor has not happened has no earliest day at all.
   *
   * ⚠️ **Served, never derived here.** The rule is `TreatmentPlanItemStep.DueFrom(previousStepDoneOn)` and it
   * needs the SIBLING's date, which a step on the wire does not carry — a browser-side `previous.doneDate + N`
   * would be a second implementation of a domain method. `plan-act-row.tsx` carried a TODO saying exactly this.
   *
   * ⚠️ It is a « pas avant », never a « pas après ». A date that has passed breaks no promise, so no surface
   * may call the step late — the error `InstallmentLateness` was rewritten to stop making about an auto-raised
   * échéance.
   */
  earliestOn?: string | null;
  /**
   * Derived read-back: the appointment that currently speaks for **this step**. Null when the step is not
   * booked, including when its only linked visit was cancelled.
   *
   * ⚠️ Deliberately separate from the act's own `scheduledAppointmentId`: an act with one of three séances
   * booked is « planifié » as an act *and* has two unbooked steps, and one field cannot say both.
   */
  scheduledAppointmentId?: string | null;
  scheduledAt?: string | null;
  scheduledAppointmentStatus?: string | null;
}

// A payment installment (échéance) on an accepted treatment plan. `lastMethod` is a PaymentMethod enum
// name: Cash | Cheque | Card | Transfer.
export interface InstallmentDto {
  id: string;
  dueDate: string;
  amount: number;
  /** Derived from the payment ledger — no longer monotonic, since a payment can be voided. */
  amountPaid: number;
  outstanding: number;
  isPaid: boolean;
  /**
   * Whether this échéance is genuinely late — **computed server-side** by `InstallmentLateness.IsLate`.
   *
   * ⚠️ Never re-derive it from `dueDate`. The rule also needs the plan's status, whether a note d'honoraires
   * already represents it, whether any act is still unrealised, and whether the date was ever agreed — and the
   * two surfaces that answered it locally both wrote `isBeforeToday(dueDate)`, which gave a different answer on
   * 25 of 27 unpaid rows in the dev database, flagging even cancelled and already-invoiced devis.
   */
  isOverdue: boolean;
  /**
   * True when nobody agreed this date — the row the server raises so a payment has somewhere to live. See
   * `Installment.IsAutoRaised`; it is why « Modifier l'échéancier » is the offer beside such a row.
   */
  isAutoRaised: boolean;
  /** Derived: the most recent LIVE payment's method/date. */
  lastMethod: string | null;
  lastPaidOn: string | null;
  /** Every payment received against this échéance, each on its own date. Newest last. */
  payments: InstallmentPaymentDto[];
}

export interface InstallmentPaymentDto {
  id: string;
  /** Negative for a « rendu » — money given back to the patient that day. */
  amount: number;
  isRefund?: boolean;
  /** Cash | Cheque | Card | Transfer */
  method: string;
  paidOn: string;
  createdAt: string;
  /** A voided payment was never really received; the row is kept and shown struck through with its motif. */
  isVoided: boolean;
  voidedAt?: string | null;
  voidReason?: string | null;
  voidedByName?: string | null;
  /**
   * The fiche this money was handed over at, when it was collected chairside. Null for the till and échéancier
   * routes, and for every row written before the column existed.
   *
   * ⚠️ It is what lets the échéancier say WHICH séance a payment came from. A treatment is collected a visit at
   * a time, so one lump-sum échéance now routinely holds several payments, and a column of identical amounts
   * that cannot be told apart is what a dentist has to reconcile against the fiche history by hand.
   */
  dentalRecordId?: string | null;
}

// ---- Clinical-workflow-depth DTOs ----------------------------------------------------------------

/** A clinic expense / caisse cash-out. `method` is a PaymentMethod name: Cash | Cheque | Card | Transfer. */
export interface ExpenseDto {
  id: string;
  clinicId: string;
  expenseDate: string;
  category: string;
  amount: number;
  method: string;
  description?: string | null;
  /** Set when a monthly series posted this row — la caisse marks it « mensuelle ». */
  recurringExpenseId?: string | null;
  createdAt: string;
  updatedAt?: string | null;
  /** Optimistic-concurrency token — see `PatientDto.version`. Round-trip it on the matching update. */
  version: number;
}

/**
 * A dépense that repeats every month — a loyer, a salaire, a credit instalment.
 *
 * ⚠️ It is a **standing instruction**, not period data: it carries no date and no window, and « Modifier »
 * changes what FUTURE months will post. The occurrences already in la caisse are ordinary `ExpenseDto` rows that
 * keep the figure they were recorded with.
 */
export interface RecurringExpenseDto {
  id: string;
  category: string;
  amount: number;
  method: string;
  description?: string | null;
  /** 1–31. A 29–31 is clamped to a shorter month's last day when the row is posted. */
  dayOfMonth: number;
  /** `AAAA-MM` — the last month posted. */
  lastPostedMonth: string;
  /** `AAAA-MM` — the month the next occurrence is owed for. Derived server-side, so the client does no month maths. */
  nextMonth: string;
  /** Optimistic-concurrency token — see `PatientDto.version`. Round-trip it on the matching update. */
  version: number;
}

/**
 * The caisse (daily cash) summary. `cashIn` is **gross** — refunds are their own figure, not a subtraction hidden
 * inside it, because the « extrait » below shows a refund as money leaving and the lines have to sum to the totals.
 * `net === cashIn - refunds - cashOut`.
 */
export interface CaisseSummaryDto {
  fromDate: string;
  toDate: string;
  cashIn: number;
  /** Avoirs refunded in the window — money out, reported apart from expenses. */
  refunds: number;
  cashOut: number;
  net: number;
  /**
   * `cashIn` split by payment method (L8 slice B) — la caisse's « dont espèces », so the drawer can be separated
   * from a post-dated cheque nobody has banked.
   *
   * ⚠️ **Σ `amount` === `cashIn`**, held by construction server-side (the breakdown is a `GROUP BY` sibling of the
   * very SUM that produces `cashIn`, not a grouping of the « extrait »'s rows — those include voided payments).
   * All four methods are always present in enum order, zeros included: « Espèces 0,000 » is a true statement about
   * the drawer, and an absent row is not a statement at all.
   */
  cashInByMethod: CaisseMethodTotalDto[];
}

/** One line of `CaisseSummaryDto.cashInByMethod`. */
export interface CaisseMethodTotalDto {
  /** The storage key — also the value `caisseLedger`'s `method` filter takes, so there is one spelling of « Cheque ». */
  method: string;
  /** The French label, built server-side so the client holds no second copy of it. */
  label: string;
  amount: number;
}

/** Which ledger a caisse movement came from. Mirrors the backend `CaisseMovementKind`. */
export type CaisseMovementKind = 'InvoicePayment' | 'InstallmentPayment' | 'Refund' | 'Expense';

/** Which way the money went. Explicit rather than inferred from the sign of `amount`. */
export type CaisseMovementDirection = 'In' | 'Out';

/**
 * One line of the « extrait de caisse ». Derived server-side from the rows the totals sum — there is no
 * movement table, which is what lets Σ(movements) be asserted equal to the summary above it.
 *
 * A **voided** row is present with its motif and actor (§ 1 keeps a void visible and struck through) and is
 * excluded from `runningBalance` and from every total.
 */
export interface CaisseMovementDto {
  id: string;
  kind: CaisseMovementKind;
  direction: CaisseMovementDirection;
  /** The date the movement is attributed to (paidOn / refundedOn / expenseDate) — never its creation time. */
  occurredOn: string;
  /** Always positive; `direction` carries the sign. */
  amount: number;
  method?: string | null;
  /** French one-line description, built server-side so the four kinds share one wording. */
  label: string;
  /** The document number, when the movement has one (a draft invoice does not). */
  reference?: string | null;
  patientId?: string | null;
  patientName?: string | null;
  /** The aggregate to open — invoice / devis / the invoice an avoir credits / the expense. */
  targetId?: string | null;
  isVoided: boolean;
  voidReason?: string | null;
  voidedByName?: string | null;
  /**
   * Cheque identity (L8) — present only when the movement was paid by cheque, and null for a cheque recorded
   * before the fields existed. What turns « Chèque · 450,000 » into a line naming the paper somebody still has to
   * take to the bank.
   */
  chequeNumber?: string | null;
  /** @see chequeNumber */
  chequeBankName?: string | null;
  /**
   * The day the cheque may be presented — ⚠️ **not** `occurredOn`. A post-dated cheque is received (and appears in
   * the till) on the day it is handed over; the money only arrives on this date.
   */
  chequeDueDate?: string | null;
  /** Cumulative net **across the shown window only** — it opens at zero, it is not an account balance. */
  runningBalance: number;
}

/** The statement plus the window it covers. Carries no totals: those live in `CaisseSummaryDto`. */
/**
 * « Créances »: one page of debtors plus the clinic-wide total the header shows.
 *
 * ⚠️ `totalOutstanding` covers **every** matching debtor, not `items`. Never sum `items` for the header — that is
 * the total of one page, and it would be presented as the clinic's receivables.
 */
export interface ReceivablesPageDto {
  items: ReceivableDto[];
  totalOutstanding: number;
  page: number;
  pageSize: number;
  totalCount: number;
  totalPages: number;
}

export interface CaisseLedgerDto {
  fromDate: string;
  toDate: string;
  /** The movements on the requested page (or all of them when no paging was asked for). */
  movements: CaisseMovementDto[];

  /**
   * Page metadata for `movements`, inlined rather than wrapping the response in a `PagedResponse`: the statement
   * is not a list, it is a period (`fromDate`/`toDate`) that happens to contain one.
   *
   * ⚠️ Each movement keeps the `runningBalance` it had in the **unfiltered, unpaged** window — « Solde de la
   * période » is a fact about where the till stood after that movement, not about the current page or search.
   */
  page: number;
  pageSize: number;
  totalCount: number;
  totalPages: number;

  /**
   * The **period's** closing balance — the newest movement's running balance over the whole window.
   *
   * ⚠️ Read this, never `movements[0].runningBalance`. The phone layout has no balance column and states the figure
   * once in a footer; it used to take the first row *of the current page*, so under a label reading « de la
   * période » it said 18 287,500 DT on page 1 and 7 507,500 DT on page 2 of the same period.
   */
  closingBalance: number;
}

/** Which ledger a held cheque came from. Same two names as `CaisseMovementKind`'s money-in kinds, on purpose. */
export type ChequeSourceKind = 'InvoicePayment' | 'InstallmentPayment';

/**
 * Which bucket a cheque falls into, as of the clinic's own today. Computed **server-side** and carried on the row,
 * so a cheque cannot be listed under one heading and counted under another.
 */
export type ChequeBucket = 'Overdue' | 'DueSoon' | 'Later' | 'Undated';

/** One cheque the clinic is holding, from either payment ledger. */
export interface ChequeDto {
  /** The payment row's id — a `Payment` or an `InstallmentPayment`, per `kind`. */
  id: string;
  kind: ChequeSourceKind;
  bucket: ChequeBucket;
  amount: number;
  /** The day the cheque was handed over — **not** the day it can be banked. */
  receivedOn: string;
  /** The day it may be presented. Null when nobody recorded one: a counted case, never a dropped row. */
  dueDate?: string | null;
  chequeNumber?: string | null;
  bankName?: string | null;
  /** The note d'honoraires or devis number the cheque paid, when it has one. */
  reference?: string | null;
  patientId?: string | null;
  patientName?: string | null;
  /**
   * The aggregate to open — the invoice, or the devis for an échéance. Also the id the « encaissé » routes are
   * addressed by, which is why an échéance additionally carries `installmentId`.
   */
  targetId: string;
  /**
   * The échéance this payment sits on, for an `InstallmentPayment`; null for an invoice payment.
   *
   * An installment payment is only addressable as {plan, installment, payment}, so this is what lets the plan
   * half of the list be acted on at all — and it is how the client picks which of the two routes to call.
   */
  installmentId?: string | null;
  /** Whether this cheque has been taken to the bank. False = still held by the clinic. */
  banked: boolean;
  /** When it was marked, and by whom — null while the cheque is still held. */
  bankedOn?: string | null;
  bankedByName?: string | null;
}

export interface ChequeBucketDto {
  count: number;
  amount: number;
}

/**
 * Counts and totals per bucket, over **every** matching cheque rather than over the current page — the same rule
 * `ReceivablesPageDto.totalOutstanding` follows. The four buckets partition the set, so their counts sum to
 * `totalCount` and their amounts sum to `total.amount`.
 */
export interface ChequeGroupsDto {
  overdue: ChequeBucketDto;
  dueSoon: ChequeBucketDto;
  later: ChequeBucketDto;
  /** No due date recorded — its own counted group, because it is the cheque nobody would ever chase. */
  undated: ChequeBucketDto;
  total: ChequeBucketDto;
}

/**
 * « Chèques à encaisser » (L8 slice B) — every cheque the clinic holds, over both payment ledgers, soonest-due
 * first with undated ones last.
 *
 * ⚠️ **The default view is what the clinic still holds.** A cheque marked « encaissé en banque » leaves it unless
 * `banked` asks for the other side; the other exit is a void, which removes it from both. Marking moves **no**
 * figure — la caisse still counts a cheque on the day it was received — and is reversible, because a cheque
 * returned unpaid is the ordinary case.
 *
 * ⚠️ `groups` always describes the **outstanding** set, whichever side is being viewed: « combien me reste-t-il à
 * encaisser ? » is one question, and a header that changed meaning with the filter would be unreadable.
 */
export interface ChequesDueDto {
  items: ChequeDto[];
  groups: ChequeGroupsDto;
  page: number;
  pageSize: number;
  totalCount: number;
  totalPages: number;
}

/** A salle-d'attente entry. `priority` is Low|Normal|High; `status` is Waiting|Promoted|Cancelled. */
export interface WaitingListEntryDto {
  id: string;
  clinicId: string;
  patientId: string;
  patientName?: string | null;
  preferredDoctorId?: string | null;
  priority: string;
  desiredTimeframe?: string | null;
  note?: string | null;
  status: string;
  resultingAppointmentId?: string | null;
  /** Optimistic-concurrency token — see `PatientDto.version`. Round-trip it on the matching update. */
  version: number;
  createdAt: string;
  updatedAt?: string | null;
}

/** A bon's « RDV de pose » state — the server's `LabFittingState` member names. */
export type LabFittingState = 'ToSchedule' | 'Booked' | 'Passed' | 'Fitted';

/** A dental-lab work order. `status` is Sent|InProgress|Received|Fitted. */
export interface LabWorkOrderDto {
  id: string;
  clinicId: string;
  patientId: string;
  patientName?: string | null;
  /**
   * The séance this prothèse belongs to, or null (AC-23) — the visit at which the impression was taken or the
   * piece fitted. Optional because plenty of lab work is ordered between visits.
   */
  appointmentId?: string | null;
  toothNumber?: number | null;
  /** The laboratory's name as printed on the bon — free text, always present. */
  prosthetist: string;
  /** The linked fournisseur, or null when this bon names a laboratory nobody has filed. */
  supplierId?: string | null;
  /**
   * The linked fournisseur's nom. Carried BESIDE `prosthetist` rather than replacing it: the bon prints the name
   * it was raised with, and a supplier renamed since must not rewrite what was sent to the laboratory.
   */
  supplierName?: string | null;
  /** The laboratory's deliverable Tunisian E.164 number, or null — decides the row's « Relancer » action. */
  supplierPhoneE164?: string | null;
  /**
   * The caisse dépense this bon produced on arrival, or null when none was posted — because the bon is not in
   * yet, or because it carries no coût. Read only to say which of the two happened.
   */
  expenseId?: string | null;
  workDescription: string;
  sentDate?: string | null;
  expectedDate?: string | null;
  receivedDate?: string | null;
  cost?: number | null;
  status: string;
  /**
   * The stages this order may legally move to from its current one, derived server-side from
   * `LabWorkOrder`'s transition table. The status control offers exactly these, so the client never
   * re-implements the rules — and a legacy row in a state the table cannot produce simply gets an empty list
   * and no transitions offered, rather than failing to load.
   */
  allowedNextStatuses?: string[];
  notes?: string | null;
  /**
   * Still at the laboratory past the day it was expected back. Served, not re-derived here: the dashboard's
   * « Prothèses en retard : N » card and the rows wearing the badge read the same server rule
   * (`LabOrderOverdue`), so the N someone clicks is the N they then see.
   */
  isOverdue: boolean;
  /**
   * Where the bon stands about its « RDV de pose » — derived server-side from `appointmentId` and that visit
   * (`LabOrderFitting.StateOf`), never stored. `Passed` means the visit is over and nobody has marked the bon
   * « Posé »: a pose can fail, so the screen asks rather than claims.
   */
  fittingState: LabFittingState;
  /** The pose visit's start, when one is linked and still counts (`Booked` / `Passed`). */
  fittingAppointmentAt?: string | null;
  /**
   * The patient's next booked visit, offered as « Rattacher au RDV du … » — only while nothing is booked
   * (`ToSchedule` / `Passed`), and never the pose visit itself.
   */
  patientNextAppointmentId?: string | null;
  patientNextAppointmentAt?: string | null;
  /** Optimistic-concurrency token — see `PatientDto.version`. Round-trip it on the matching update. */
  version: number;
  createdAt: string;
  updatedAt?: string | null;
}

/** One patient due/overdue for a recall (« à relancer »). */
/** Why a patient is on the « à rappeler » worklist. English enum name; French label mapped at display time. */
export type RecallReasonKind =
  | 'OverdueInstallment'
  | 'StalledPlan'
  | 'UnansweredDevis'
  | 'OverdueVisit';

export interface RecallReasonDto {
  kind: RecallReasonKind | string;
  dueSince: string;
  daysOverdue: number;
  /** Factual context only — a devis number, an amount. Never a sentence. */
  detail?: string | null;
}

/**
 * One patient worth calling, with EVERY reason to call them.
 *
 * The list used to answer only "not seen for the recall interval". It now aggregates four reasons, because for a
 * perio/implant practice that one is the least informative: a patient seen last week who stopped halfway through an
 * accepted devis is both lost revenue and an unfinished surgical case.
 *
 * One row per patient, not per reason — snooze state lives on the patient, so a per-reason row would let « Reporter »
 * on one reason silently hide another.
 */
export interface RecallDto {
  patientId: string;
  patientName: string;
  phoneNumber?: string | null;
  lastVisitDate?: string | null;
  /** The headline (most urgent) reason's date. */
  dueDate: string;
  daysOverdue: number;
  primaryReason: RecallReasonKind | string;
  /** Every reason, most urgent first. Never empty. */
  reasons: RecallReasonDto[];
  /** Free-text note staff attached when snoozing / marking contacted (was `reason`). */
  note?: string | null;
  lastContactedAt?: string | null;
}

export interface RecallSettingsDto {
  intervalMonths: number;
}

/** A recurring appointment series template. `recurrencePattern` is Daily|Weekly|Monthly. */
export interface RecurringAppointmentDto {
  id: string;
  clinicId: string;
  patientId: string;
  patientName?: string | null;
  doctorId?: string | null;
  doctorName?: string | null;
  procedureTypeId?: string | null;
  startDate: string;
  endDate?: string | null;
  occurrenceCount?: number | null;
  recurrencePattern: string;
  interval: number;
  notes?: string | null;
  isActive: boolean;
  appointmentCount: number;
  createdAt: string;
}

/** The outcome of creating a recurring series. */
export interface RecurringSeriesResultDto {
  recurringAppointmentId: string;
  createdCount: number;
  skippedPastCount: number;
  conflicts: string[];
  /** Occurrences skipped because they fell outside the practitioner's working hours (AC-P1.28/1.36). */
  outsideWorkingHours?: string[];
}

// A treatment plan / devis for a patient. `status` is a TreatmentPlanStatus enum name: Draft | Accepted |
// InProgress | Completed | Stopped | Cancelled.
//
// ⚠️ `Stopped` is what « Arrêter le traitement » writes. It used to write `Completed`, so a stopped treatment
// was indistinguishable from a finished one — ask `isPlanLive` / `isPlanStopped` (plan-next-action.ts) rather
// than comparing the string, and never test it as « not Completed and not Cancelled ».
export interface TreatmentPlanDto {
  /**
   * Optimistic-concurrency token (PostgreSQL `xmin`). Send it back on the matching update so the save is
   * checked against the copy this user was shown; a peer's change in between then yields a 409 instead of
   * silently discarding their work.
   */
  version: number;
  id: string;
  patientId: string;
  patientName: string | null;
  number: string | null;
  status: string;
  title: string;
  notes: string | null;
  acceptedDate: string | null;
  cancellationReason: string | null;
  /**
   * Why this devis' créance was abandoned, and how much of it — null / 0 on every plan not written off (S4).
   * See `TreatmentPlan.WriteOff`: the unpaid balance is given up, the cash already collected is not.
   */
  writeOffReason?: string | null;
  /** @see writeOffReason */
  writeOffAmount?: number;
  /**
   * The praticien this devis is attributed to — who the next note d'honoraires raised from it credits. Null on
   * a plan created before the field existed, and on one nobody has attributed.
   */
  doctorId?: string | null;
  /** @see doctorId — resolved server-side, like `patientName`, so a rename shows up without a backfill. */
  doctorName?: string | null;
  /** What the patient owes — the acts' **net** total, after any remise. */
  totalPlanned: number;
  /**
   * The acts' tarifs before remise, and what the cabinet gave away (S2). `totalGross === totalPlanned` and
   * `totalDiscount === 0` on every devis that grants none, which is what lets a surface render the remise
   * lines only when there is one. Absent on an older response — treat that as « no remise », never as unknown.
   */
  totalGross?: number;
  /** @see totalGross */
  totalDiscount?: number;
  amountPaid: number;
  outstanding: number;
  createdAt: string;
  /** Backend sends a nullable DateTime? — null for a plan never touched since creation. */
  updatedAt?: string | null;
  /**
   * Post-acceptance amendments so far (0 = never amended). Shown as « · révision N » only when > 0, so a
   * patient holding an earlier printout can tell which version they signed.
   */
  revisionNumber: number;
  /** Derived clinical progress — always populated. */
  itemsDone: number;
  itemsTotal: number;
  /** Derived (query paths only): earliest still-upcoming séance across the plan's acts. */
  nextAppointmentAt?: string | null;
  /**
   * Derived (query paths only): the non-cancelled invoice this devis was billed into. Once set, the plan is
   * represented by that invoice in « Solde patient » — and it can no longer be re-billed.
   */
  linkedInvoiceId?: string | null;
  linkedInvoiceNumber?: string | null;
  linkedInvoiceStatus?: string | null;
  /**
   * What the linked note is worth and what is still owed **on it** — the figures that replace this plan's own
   * `outstanding` wherever a balance is printed for a bridged devis. Null when no note bills it.
   *
   * ⚠️ Read them through `displayedOutstanding`, never directly: a bridged plan's own `outstanding` counts an
   * auto-raised échéance that will never see a payment, so it reports the whole devis as unpaid about a patient
   * who owes nothing.
   */
  linkedInvoiceTotal?: number | null;
  linkedInvoiceOutstanding?: number | null;
  /**
   * The notes d'honoraires that already collect an act this devis holds at **0** — empty for every ordinary
   * plan.
   *
   * ⚠️ **The opposite arrangement from `linkedInvoice*`, and never to be confused with it.** A *linked* note
   * **represents** the devis: every money read drops the plan and « Encaisser » disappears from its échéancier.
   * A *carried* note collects one act while the devis stays live and collectable — the two documents are
   * deliberately disjoint and **both** are read, which is why the patient owes the sum of the two.
   */
  carriedInvoices?: PlanCarriedInvoiceDto[];
  /**
   * What the whole treatment is worth across every document it touches — this devis plus each carried note — or
   * **null/absent** when nothing is carried, which is every ordinary plan and leaves the money card unchanged.
   *
   * ⚠️ **Served, never derived here**, on `displayedOutstanding`'s precedent: only the server can apply
   * `PlanBillingRules`, and the one client-side attempt reported 4 of 4 bridged plans as wholly unpaid.
   */
  treatmentTotal?: number | null;
  /** @see treatmentTotal */
  treatmentCollected?: number | null;
  /** @see treatmentTotal */
  treatmentOutstanding?: number | null;
  items: TreatmentPlanItemDto[];
  installments: InstallmentDto[];
  /**
   * Acts of this devis another debt-bearing devis of the same patient also quotes (S7) — **empty** on every
   * ordinary plan, and a **notice**, never a refusal: a second opinion legitimately re-quotes.
   *
   * ⚠️ Served on the single-plan read only (the workspace). The list would need one extra read per row, and
   * the answer is only actionable where the other document can be named and opened.
   */
  duplicateActs?: DuplicateActDto[];
}

/** One act quoted on two live devis at once — see `DuplicateActDetection` server-side. */
export interface DuplicateActDto {
  /** The act on THIS devis, so the notice sits on its own row. */
  itemId: string;
  designationFr: string;
  toothNumbers: number[];
  otherPlanId: string;
  /** The other devis' number, or null when it has none; its title is the fallback name. */
  otherPlanNumber: string | null;
  otherPlanTitle: string;
}

/** A note d'honoraires collecting an act that a live, un-bridged devis carries at 0. */
export interface PlanCarriedInvoiceDto {
  invoiceId: string;
  number: string | null;
  status: string;
  /** The note's own figures — what the patient settles **on that document**. */
  total: number;
  /** @see total */
  collected: number;
  /** @see total */
  outstanding: number;
  /** The share of that note which is this treatment's act(s). `0` when it could not be recovered. */
  billedActAmount: number;
  /**
   * True when the note bills more than this treatment's acts — a détartrage done in the same séance, say. Said
   * out loud rather than letting « le traitement » quietly absorb somebody else's filling.
   */
  billsOtherWork: boolean;
}

/**
 * A marker dropped on the surface of a 3D model (`mesh-interactive-viewer`).
 *
 * ⚠️ **The coordinates are in the FILE's own units, which is to say in no unit at all** — STL, PLY and OBJ
 * record none. Nothing here is named « millimetres », because the server has no basis for that claim; the
 * viewer chooses how to read them and says which it chose.
 */
export interface PatientFileAnnotationDto {
  id: string
  x: number
  y: number
  z: number
  normalX: number
  normalY: number
  normalZ: number
  label: string
  createdAt: string
  createdBy?: string | null
}

// ── Salle d'attente (`salle-attente`) ───────────────────────────────────────────────────────────────────────────

/** A lane of the board. `Left` is « Parti sans être vu », shown under « Terminé ». */
export type WaitingRoomLane = 'None' | 'Upcoming' | 'Waiting' | 'InChair' | 'Done' | 'Left';

/** Where a visit sits on the board, as `AppointmentDto.waitingRoom` carries it. */
export interface AppointmentWaitingRoomDto {
  lane: WaitingRoomLane;
  arrivedAtUtc?: string | null;
  calledInAtUtc?: string | null;
  leftChairAtUtc?: string | null;
  isWalkIn: boolean;
  /** The booked start while the RDV shows the real chair time (round 2, Q1) — the agenda prints « prévu 10:00 ». */
  plannedStartUtc?: string | null;
  plannedDurationMinutes?: number | null;
}

export interface WaitingRoomDentistDto {
  doctorId: string;
  name: string;
  /** On congé today: no « quel praticien ? » offers him (round 2, C10). */
  absentToday?: boolean;
  /** « Plusieurs fauteuils » (round 2, Q3): « Patient suivant » ends nobody, any number may be seated. */
  worksTwoChairs?: boolean;
}

/** Why a visit's dentist cannot see him today: on congé, or no longer in the team (round 2, C10). */
export type WaitingRoomDoctorUnavailable = 'OnLeave' | 'NotInTeam';

/** One visit on the board. */
export interface WaitingRoomVisitDto {
  appointmentId: string;
  patientId: string;
  patientName: string;
  /** The patient's number as recorded — « Qui arrive ? » finds today's RDV by phone too (round 2, C5). */
  patientPhone?: string | null;
  doctorId?: string | null;
  doctorName?: string | null;
  /** Set when this visit's dentist cannot see him today (round 2, C10). */
  doctorUnavailable?: WaitingRoomDoctorUnavailable | null;
  /** The chair this visit belongs to: its dentist, or the only one when it names none. */
  chairDoctorId?: string | null;
  appointmentDateTime: string;
  durationMinutes: number;
  lane: WaitingRoomLane;
  status: string;
  isWalkIn: boolean;
  arrivedAtUtc?: string | null;
  calledInAtUtc?: string | null;
  leftChairAtUtc?: string | null;
  /** When a « parti sans être vu » left. */
  leftAtUtc?: string | null;
  /** « Passer en premier » (round 2, E2): set while he goes before the queue. */
  urgentAtUtc?: string | null;
  /** « Pas là » (round 2, E1): when he was called and was not there; cleared at his next call. */
  callSkippedAtUtc?: string | null;
  /** The acts booked, joined — « Détartrage + Composite ». */
  acts?: string | null;
  /** 1-based place in the queue (waiting lane only). */
  position?: number | null;
}

/** Today's board. The waiting lane comes ordered — the browser never re-sorts it. */
export interface WaitingRoomDto {
  /** What every wait timer counts from: cabinet PCs drift, so the browser offsets its clock by this. */
  serverNowUtc: string;
  dentists: WaitingRoomDentistDto[];
  callerDoctorId?: string | null;
  canCallNext: boolean;
  /**
   * « Attente moyenne » (round 2, Q2): arrival → called in, whole minutes, over today's patients already called in.
   * Null when nobody has been called in with both times known. Never recomputed in the browser.
   */
  averageWaitMinutes?: number | null;
  upcoming: WaitingRoomVisitDto[];
  waiting: WaitingRoomVisitDto[];
  inChair: WaitingRoomVisitDto[];
  done: WaitingRoomVisitDto[];
}

/**
 * A visit's board state at one instant — the unit an « Annuler » restores, and (as `after`) what it checks first.
 * Opaque to the browser: sent back exactly as received.
 */
export interface WaitingRoomSnapshotDto {
  appointmentId: string;
  lane: WaitingRoomLane;
  arrivedAtUtc?: string | null;
  calledInAtUtc?: string | null;
  leftChairAtUtc?: string | null;
  leftUnseenAtUtc?: string | null;
  urgentAtUtc?: string | null;
  callSkippedAtUtc?: string | null;
  doctorId?: string | null;
  appointmentDateTime: string;
  durationMinutes: number;
  plannedStartUtc?: string | null;
  plannedDurationMinutes?: number | null;
  bookedWithOverlap: boolean;
}

/** A patient's next RDV on another day — « Le recevoir aujourd'hui » (round 2, C6). */
export interface WaitingRoomOtherDayVisitDto {
  patientId: string;
  appointmentId: string;
  appointmentDateTime: string;
  doctorName?: string | null;
  acts?: string | null;
}

/** What a board action did — posted back unchanged by its « Annuler ». */
export interface WaitingRoomChangeDto {
  changed: boolean;
  before: WaitingRoomSnapshotDto[];
  /** Every visit as the action left it: « Annuler » is refused when one has moved since (round 2, C9). */
  after: WaitingRoomSnapshotDto[];
  removeWalkInIds: string[];
  appointmentId?: string | null;
  patientName?: string | null;
  lane?: WaitingRoomLane | null;
  /** A « Sans RDV » that found the patient's RDV of the day and marked it arrived instead. */
  usedTodaysAppointment: boolean;
}
