import { apiGet, apiGetBlob, apiPost, apiPostBlob, apiPut, apiDelete, apiPostFormData, apiPutFormData } from './client';
import type { MedicalDocumentDto } from './types';

export interface CreateMedicalDocumentRequest {
  patientId: string;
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
  pdfFile?: File;
  /** Optional link to the documented appointment — filling the record marks it Completed (post-visit review). */
  appointmentId?: string;
  /**
   * The practitioner the document is issued in the name of — the id behind `doctorName`. The server resolves the
   * cachet + n° d'ordre CNOMDT from **this** rather than from the caller, so a document typed by reception carries
   * the identity of the practitioner named on it. A *selector*: it is checked against the caller's own clinic
   * roster, and the cachet key itself is always server-resolved and stripped from the payload.
   */
  issuingDoctorId?: string;
}

export interface UpdateMedicalDocumentRequest {
  documentDate: string;
  recipientDoctorName?: string;
  recipientDoctorSpecialty?: string;
  contentJson: string;
  fileId?: string;
  pdfFile?: File;
  /** See `CreateMedicalDocumentRequest.issuingDoctorId`. Omitted, the stored snapshot is preserved. */
  issuingDoctorId?: string;
  /**
   * The version read from the server. Omitted (or 0) the server skips the check — see `PatientDto.version`.
   * ⚠️ The background `PdfGenerationJob` legitimately omits it: it is not a person editing a form.
   */
  version?: number;
}

export const medicalDocumentsApi = {
  list: async (patientId?: string, documentType?: string): Promise<MedicalDocumentDto[]> => {
    const params: Record<string, string> = {};
    if (patientId) params.patientId = patientId;
    if (documentType) params.documentType = documentType;
    return apiGet<MedicalDocumentDto[]>('/medical-documents', params);
  },

  get: async (id: string): Promise<MedicalDocumentDto> => {
    return apiGet<MedicalDocumentDto>(`/medical-documents/${id}`);
  },

  create: async (data: CreateMedicalDocumentRequest): Promise<MedicalDocumentDto> => {
    // If PDF file is provided, use FormData
    if (data.pdfFile) {
      const formData = new FormData();
      formData.append('patientId', data.patientId);
      formData.append('documentType', data.documentType);
      formData.append('documentDate', data.documentDate);
      if (data.recipientDoctorName) formData.append('recipientDoctorName', data.recipientDoctorName);
      if (data.recipientDoctorSpecialty) formData.append('recipientDoctorSpecialty', data.recipientDoctorSpecialty);
      formData.append('contentJson', data.contentJson);
      formData.append('clinicName', data.clinicName);
      formData.append('clinicAddress', data.clinicAddress);
      formData.append('clinicPhone', data.clinicPhone);
      formData.append('doctorName', data.doctorName);
      formData.append('doctorSpecialty', data.doctorSpecialty);
      if (data.appointmentId) formData.append('appointmentId', data.appointmentId);
      if (data.issuingDoctorId) formData.append('issuingDoctorId', data.issuingDoctorId);
      formData.append('pdfFile', data.pdfFile);
      const result = await apiPostFormData<MedicalDocumentDto>('/medical-documents', formData);
      return result;
    }
    // Otherwise, use JSON
    return apiPost<MedicalDocumentDto>('/medical-documents', data);
  },

  update: async (id: string, data: UpdateMedicalDocumentRequest): Promise<MedicalDocumentDto> => {
    // If PDF file is provided, use FormData
    if (data.pdfFile) {
      const formData = new FormData();
      formData.append('documentDate', data.documentDate);
      if (data.recipientDoctorName) formData.append('recipientDoctorName', data.recipientDoctorName);
      if (data.recipientDoctorSpecialty) formData.append('recipientDoctorSpecialty', data.recipientDoctorSpecialty);
      formData.append('contentJson', data.contentJson);
      if (data.fileId) formData.append('fileId', data.fileId);
      if (data.issuingDoctorId) formData.append('issuingDoctorId', data.issuingDoctorId);
      // Multipart carries no numbers: an omitted version must arrive as 0 (« not supplied »), never as "undefined".
      formData.append('version', String(data.version ?? 0));
      formData.append('pdfFile', data.pdfFile);
      return apiPutFormData<MedicalDocumentDto>(`/medical-documents/${id}`, formData);
    }
    // Otherwise, use JSON
    return apiPut<MedicalDocumentDto>(`/medical-documents/${id}`, data);
  },

  delete: async (id: string): Promise<void> => {
    return apiDelete<void>(`/medical-documents/${id}`);
  },

  /**
   * The PDF of a document that already exists. The server renders it from the stored `contentJson`, so the
   * bytes are the ones the background job attaches and the e-mail sends — nothing about the layout is
   * composed here.
   *
   * ⚠️ Prefer this over `generatePdfForDownload` whenever the document is saved. That one exists for the
   * editor's unsaved draft and needs the whole document in the body, which means a second copy of the
   * server's `FlattenContent` in whichever component calls it.
   */
  getPdf: async (id: string): Promise<Blob> => apiGetBlob(`/medical-documents/${id}/pdf`),

  generatePdf: async (id: string): Promise<{ jobId: string; message: string }> => {
    return apiPost<{ jobId: string; message: string }>(`/medical-documents/${id}/generate-pdf`, {});
  },

  generatePdfForDownload: async (documentData: {
    documentType: string;
    documentDate: string;
    patientName: string;
    patientAge?: string;
    clinicName: string;
    clinicAddress: string;
    clinicPhone: string;
    doctorName: string;
    doctorSpecialty: string;
    /** See `CreateMedicalDocumentRequest.issuingDoctorId` — whose cachet the rendered PDF carries. */
    issuingDoctorId?: string;
    recipientDoctorName?: string;
    recipientDoctorSpecialty?: string;
    content: Record<string, string>;
  }): Promise<Blob> => apiPostBlob('/medical-documents/generate-pdf-download', documentData),

  /**
   * The PDF of the ordonnance a fiche de soins is **about to** emit. Nothing is saved, and no document id is
   * needed — on a first save there is no fiche yet, which is exactly when « montre-moi l'ordonnance » is asked
   * at the chair.
   *
   * ⚠️ **Notice what this does NOT send**: no `clinicName`, no `doctorName`, no `content`. Unlike
   * `generatePdfForDownload` above — which composes the whole document in the browser and posts it, literal
   * `"[Nom du cabinet]"` fallbacks included — this sends only what the practitioner typed. The server composes
   * the sheet through the emitter's own code path, so the aperçu is the bytes the save will produce rather
   * than a rendering that resembles them.
   */
  previewFicheOrdonnance: async (request: {
    patientId: string;
    /** The practitioner the séance attributes the work to. The sheet is issued in their name, not the caller's. */
    doctorId?: string | null;
    /** The visit the fiche documents — resolved like the save: the picker's dentist › the visit's › the caller. */
    appointmentId?: string | null;
    interventionDate: string;
    /** `medicament` | `examen` — which of the two sheets to render. */
    kind: string;
    prescription: {
      lines: {
        kind?: string;
        name: string;
        dosage?: string;
        timesPerDay?: string;
        route?: string;
        quantity?: string;
        duration?: string;
        medicationId?: string;
        dci?: string[];
      }[];
    };
  }): Promise<Blob> => apiPostBlob('/medical-documents/fiche-ordonnance-preview', request),
};

