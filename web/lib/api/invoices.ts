import { apiGet, apiGetBlob, apiPost, apiPut, apiDelete } from './client';
import type { CreditNoteDto, InvoiceDto, InvoiceRevenueDto } from './types';
import { unwrapPaged, type PagedResponse, type PageParams } from './paging';

export interface InvoiceLineInput {
  designation: string;
  quantity: number;
  unitPriceHt: number;
  dentalRecordId?: string | null;
  /**
   * The catalog act this line bills (drives the server's reimbursable split); omit for free text. ⚠️ Nothing
   * attaches one any more, but the form must keep round-tripping it — see `InvoiceLineDto`.
   */
  dentalActCodeId?: string | null;
  codeActe?: string | null;
}

export interface CreateInvoiceRequest {
  patientId: string;
  dentalRecordId?: string | null;
  appointmentId?: string | null;
  lines: InvoiceLineInput[];
  /** Who the note is credited to (cabinet de groupe A6). Omitted: the visit's dentist, else the caller's record. */
  doctorId?: string | null;
}

export interface RecordPaymentRequest {
  amount: number;
  /** Cash | Cheque | Card | Transfer */
  method: string;
  paidOn: string;
  /**
   * Cheque identity (L8) — only for `method: "Cheque"`; the server **refuses** them on any other method.
   * Build them with `chequePaymentFields()` rather than by hand, which is what guarantees that.
   */
  chequeNumber?: string;
  /** @see chequeNumber */
  chequeBankName?: string;
  /**
   * A bare `YYYY-MM-DD` calendar day, **not** an ISO instant: the day a cheque may be banked is a fact about a
   * paper document, and `toISOString()` would shift it a day for the Tunisian offset.
   */
  chequeDueDate?: string;
}

export const invoicesApi = {
  list: async (params?: {
    from?: string;
    to?: string;
    patientId?: string;
    status?: string;
  }): Promise<InvoiceDto[]> => unwrapPaged(await apiGet<PagedResponse<InvoiceDto>>('/invoices', params)),

  /**
   * One page of notes d'honoraires. `search` matches the invoice number **and the patient's name**, server-side
   * over the whole clinic — the patient half is an EXISTS against Patients, because the names shown on the rows
   * are resolved after the page is cut and so cannot be filtered here.
   */
  listPaged: async (
    params: PageParams & {
      from?: string
      to?: string
      patientId?: string
      status?: string
      /**
       * L9 — only the notes attributed to this practitioner. Applied server-side; ⚠️ an **unattributed** note is
       * excluded when it is supplied, which is what keeps two practitioners' filtered lists from overlapping the
       * clinic's total. Historical rows are unattributed, so a practice that has just upgraded will see fewer rows
       * under a filter than it expects — that is the truth, not a bug.
       */
      doctorId?: string
    },
  ): Promise<PagedResponse<InvoiceDto>> => apiGet<PagedResponse<InvoiceDto>>('/invoices', params),

  get: async (id: string): Promise<InvoiceDto> => apiGet<InvoiceDto>(`/invoices/${id}`),

  /** `doctorId`: the list's « Praticien » filter, with the list's own semantics. */
  revenue: async (params?: { from?: string; to?: string; doctorId?: string }): Promise<InvoiceRevenueDto> =>
    apiGet<InvoiceRevenueDto>('/invoices/revenue', params),

  create: async (data: CreateInvoiceRequest): Promise<InvoiceDto> =>
    apiPost<InvoiceDto>('/invoices', data),

  // Devis→facture bridge: create a draft invoice from an accepted treatment plan (seeds lines + links back).
  createFromPlan: async (planId: string): Promise<InvoiceDto> =>
    apiPost<InvoiceDto>(`/invoices/from-plan/${planId}`, {}),

  /**
   * Bill a fiche de soins: the server prices the session's acts, **issues** the note (consuming a number) and,
   * when `paidNow` is supplied, records that payment — atomically.
   *
   * ⚠️ Unlike `createFromPlan` this does NOT produce a draft. A payment can only exist on an issued invoice, so
   * a mis-keyed amount is corrected with an avoir, not an edit — confirm before calling.
   *
   * The line pricing (per-tooth acts bill as quantity × unit price) is deliberately **server-side**: it used to
   * be computed in the patient page to seed a form, which made the browser a second authority over how recorded
   * work becomes money.
   */
  createFromDentalRecord: async (
    dentalRecordId: string,
    paidNow: {
      amount: number
      method: string
      paidOn: string
      chequeNumber?: string
      chequeBankName?: string
      chequeDueDate?: string
    } | null,
    /** « Encaisser » on a séance whose note is a draft: the fiche's note replaces it (`seance-au-fauteuil`). */
    replacesDraftInvoiceId?: string | null,
  ): Promise<InvoiceDto> =>
    apiPost<InvoiceDto>(
      `/invoices/from-dental-record/${dentalRecordId}${
        replacesDraftInvoiceId ? `?replacesDraft=${encodeURIComponent(replacesDraftInvoiceId)}` : ""
      }`,
      paidNow,
    ),

  update: async (
    id: string,
    data: CreateInvoiceRequest & { version?: number },
  ): Promise<InvoiceDto> => apiPut<InvoiceDto>(`/invoices/${id}`, data),

  /**
   * Correct who the note is credited to (cabinet de groupe A6) — attribution only, on any status, never printed.
   * `null` clears it. Refused with `practitioner_not_found` for a dentist outside this cabinet.
   */
  setDoctor: async (id: string, doctorId: string | null, version?: number): Promise<InvoiceDto> =>
    apiPut<InvoiceDto>(`/invoices/${id}/doctor`, { doctorId, version }),

  issue: async (id: string): Promise<InvoiceDto> =>
    apiPost<InvoiceDto>(`/invoices/${id}/issue`, {}),

  recordPayment: async (id: string, data: RecordPaymentRequest): Promise<InvoiceDto> =>
    apiPost<InvoiceDto>(`/invoices/${id}/payments`, data),

  /**
   * Void a recorded payment — "this was never received". The row is kept and marked with a motif, the actor
   * and the moment; the collected total is recomputed and the invoice status walks back. Not reversible: to
   * correct a correction, record the right payment again. AdminOrDoctor only.
   *
   * A void is a correction, not a refund — money actually returned to the patient is an avoir.
   */
  voidPayment: async (id: string, paymentId: string, reason: string): Promise<InvoiceDto> =>
    apiPost<InvoiceDto>(`/invoices/${id}/payments/${paymentId}/void`, { reason }),

  /**
   * Mark a cheque payment as taken to the bank, or clear the mark. Moves no money — it is a tracking state, so
   * the invoice's collected total and status are unchanged — and is reversible, for a cheque that bounced.
   */
  setPaymentBanked: async (id: string, paymentId: string, banked: boolean): Promise<InvoiceDto> =>
    apiPost<InvoiceDto>(`/invoices/${id}/payments/${paymentId}/banked`, { banked }),

  cancel: async (id: string, reason: string): Promise<InvoiceDto> =>
    apiPost<InvoiceDto>(`/invoices/${id}/cancel`, { reason }),

  /**
   * Open a correction on an issued note: returns a DRAFT copy to edit, then issue.
   *
   * Not an avoir, and the two are not interchangeable — an avoir records money handed back to the patient,
   * a correction records that the note was wrong. The original keeps its number, status and payments until
   * the replacement is issued, so nothing leaves la caisse while the correction is being typed.
   */
  correct: async (id: string, reason: string): Promise<InvoiceDto> =>
    apiPost<InvoiceDto>(`/invoices/${id}/correct`, { reason }),

  /**
   * Move the day a payment was received. Touches no document — money reads attribute a payment by its own date
   * while the note keeps the day it was written — so this needs neither an avoir nor a correction.
   * Refused once a cheque is banked.
   */
  amendPaymentDate: async (id: string, paymentId: string, paidOn: string): Promise<InvoiceDto> =>
    apiPost<InvoiceDto>(`/invoices/${id}/payments/${paymentId}/date`, { paidOn }),

  // Establish an avoir (credit note) against an issued invoice with collected money — the lawful correction
  // path for cash already received (a void says "never received"; an avoir says "given back").
  createAvoir: async (
    id: string,
    data: { amount: number; reason: string; method?: string; refundedOn?: string },
  ): Promise<CreditNoteDto> => apiPost<CreditNoteDto>(`/invoices/${id}/avoir`, data),

  // The avoirs established against an invoice, newest first. `invoicesApi.get` already embeds these; this
  // exists for callers that hold an invoice id but not the aggregate.
  listAvoirs: async (id: string): Promise<CreditNoteDto[]> =>
    apiGet<CreditNoteDto[]>(`/invoices/${id}/avoirs`),

  delete: async (id: string): Promise<void> => apiDelete<void>(`/invoices/${id}`),

  // The avoir's own PDF — the patient's proof of the refund. Note the route is keyed by the AVOIR's id,
  // not the invoice's.
  downloadAvoirPdf: async (creditNoteId: string): Promise<Blob> =>
    apiGetBlob(`/invoices/avoirs/${creditNoteId}/pdf`),

  downloadPdf: async (id: string): Promise<Blob> => apiGetBlob(`/invoices/${id}/pdf`),
};
