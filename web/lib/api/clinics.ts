import { apiDelete, apiGet, apiGetBlob, apiPost, apiPostFormData, apiPostFormDataBlob, apiPut, apiPutFormData } from './client';
import type { WorkingDay } from '@/lib/working-hours';

export interface DoctorDto {
  id?: string;
  // Auth0 sub / local user id this doctor is linked to (Doctor.LinkToUser). Lets the client resolve the
  // current user's own doctor authoritatively, regardless of their role (e.g. single-dentist admin).
  userId?: string;
  name: string;
  specialty: string;
  phone?: string;
  email?: string;
  codeProfessionnelSante?: string | null;
  // Part B/C: CNOMDT ordre + cachet presence, projected by GetUserStatusQuery. Used to pre-fill the
  // certificat ordre (FR-2.5) from the current doctor's profile.
  ordreNumberCnomdt?: string | null;
  hasCachet?: boolean;
  /** False once retired from the roster (I3): off every picker, still named on history. */
  isActive?: boolean;
  /** When the practitioner joined the roster — the agenda tints dentists in this order (cabinet-de-groupe D7). */
  createdAt?: string | null;
  /** The colour the agenda paints this dentist's RDV at 2+ dentists — chosen, else automatic (`DoctorAgendaColor`). */
  agendaColorHex?: string | null;
  /** True while nobody has picked a colour for this dentist. */
  agendaColorIsAutomatic?: boolean;
}

export interface UserStatusDto {
  hasClinic: boolean;
  clinicId?: string;
  clinicName?: string;
  role?: string;
  user?: {
    id: string;
    clinicId: string;
    role: string;
    email?: string;
    fullName?: string;
    createdAt: string;
  };
  clinic?: ClinicDto;
  doctors?: DoctorDto[];
}

export interface ClinicDto {
  id: string;
  name: string;
  address?: string;
  city?: string;
  phone?: string;
  email?: string;
  code?: string;
  logoUrl?: string;
  /** « Mode discret »: the clinic-wide money screens are hidden on every device. Read through `useMoneyVisibility`. */
  isMoneyHidden?: boolean;
  /** Secretaries may ask for a congé (Paramètres → « Équipe »). */
  leaveRequestsEnabled?: boolean;
  /** The secretaries pointe at the cabinet's borne (Paramètres → « Équipe »). */
  attendanceEnabled?: boolean;
  /** « Bloquer l'app tant que l'arrivée n'est pas pointée » — meaningful only while the pointage is on. */
  attendanceLockEnabled?: boolean;
  // Billing / note-d'honoraires settings.
  matriculeFiscal?: string | null;
  vatApplicable?: boolean;
  vatRate?: number;
  stampDutyEnabled?: boolean;
  stampDutyAmount?: number;
  // Working hours (AC-7). Null/absent = no saved hours (the UI falls back to a default).
  workingHours?: WorkingDay[] | null;
  createdAt: string;
  /**
   * Optimistic-concurrency token. Sent back as a FORM field on update (this endpoint is multipart because
   * of the logo), so a peer's settings change during editing is a 409 rather than a silent overwrite.
   */
  version: number;
}

export interface ClinicMoneyMaskDto {
  isMoneyHidden: boolean;
}

export interface TeamModulesDto {
  leaveRequestsEnabled: boolean;
  attendanceEnabled: boolean;
  attendanceLockEnabled: boolean;
  version: number;
}

/** The step-up action « Afficher l'argent » spends. Mirrors `ClinicMoneyMask.ShowStepUpAction`. */
export const SHOW_MONEY_STEP_UP_ACTION = 'show-money';

export interface DoctorPersonalInfo {
  firstName: string;
  lastName: string;
  specialty: string;
  phone?: string;
}

export interface CreateClinicRequest {
  name: string;
  address?: string;
  city?: string;
  phone?: string;
  email?: string;
  generateCode?: boolean;
  role: "doctor" | "secretary";
  doctorInfo?: DoctorPersonalInfo; // Required if role is "doctor"
  doctors?: Array<{
    name: string;
    specialty: string;
    phone?: string;
    email?: string;
  }>; // Legacy: additional doctors (not the creator)
  workingHoursJson?: string; // Optional onboarding working hours (finding #16)
}

export interface JoinClinicRequest {
  code: string;
  role: "doctor" | "secretary";
  doctorInfo?: DoctorPersonalInfo; // Required if role is "doctor"
}

interface Result<T> {
  isSuccess: boolean;
  value: T | null;
  error: string | null;
}

export const clinicsApi = {
  getUserStatus: async (): Promise<UserStatusDto> => {
    // Add cache-busting parameter to ensure fresh data
    const timestamp = Date.now();
    const result = await apiGet<Result<UserStatusDto>>('/clinics/user-status', { _t: timestamp });
    if (!result.isSuccess || !result.value) {
      throw new Error(result.error || 'Failed to get user status');
    }
    return result.value;
  },

  create: async (data: CreateClinicRequest & { logoFile?: File }): Promise<ClinicDto> => {
    // If logo is provided, use FormData, otherwise use JSON
    if (data.logoFile) {
      const formData = new FormData();
      formData.append('name', data.name);
      if (data.address) formData.append('address', data.address);
      if (data.city) formData.append('city', data.city);
      if (data.phone) formData.append('phone', data.phone);
      if (data.email) formData.append('email', data.email);
      formData.append('generateCode', data.generateCode?.toString() || 'true');
      formData.append('role', data.role);
      if (data.logoFile) formData.append('logo', data.logoFile);
      if (data.workingHoursJson) formData.append('workingHoursJson', data.workingHoursJson);
      if (data.doctorInfo) {
        formData.append('doctorInfoJson', JSON.stringify(data.doctorInfo));
      }

      const result = await apiPostFormData<Result<ClinicDto>>('/clinics', formData);
      if (!result.isSuccess || !result.value) {
        throw new Error(result.error || 'Failed to create clinic');
      }
      return result.value;
    } else {
      const result = await apiPost<Result<ClinicDto>>('/clinics', data);
      if (!result.isSuccess || !result.value) {
        throw new Error(result.error || 'Failed to create clinic');
      }
      return result.value;
    }
  },

  // Local (offline) first-run: create the clinic + first admin (email+password).
  // Anonymous + must hit the .NET API directly from the browser so the server's
  // localhost gate (AC-1.2a) sees the real client IP. `null` token skips auth.
  setup: async (data: {
    clinicName: string;
    email: string;
    password: string;
    fullName: string;
    phone?: string;
    address?: string;
    city?: string;
    // When set, the first admin is also the cabinet practitioner: a linked Doctor is created so their
    // document identity (cachet / CNOMDT ordre) and "Mon profil" work.
    doctorInfo?: DoctorPersonalInfo;
    workingHoursJson?: string; // Optional onboarding working hours (finding #16)
  }): Promise<ClinicDto> => {
    const result = await apiPost<Result<ClinicDto>>('/auth/setup', data, null);
    if (!result.isSuccess || !result.value) {
      throw new Error(result.error || 'Failed to complete setup');
    }
    return result.value;
  },

  // Local (offline) staff self-registration: join a clinic by code with credentials.
  // Anonymous (no session yet) — the clinic code is the gate. `null` token skips auth.
  register: async (data: {
    code: string;
    email: string;
    password: string;
    fullName: string;
    role: "doctor" | "secretary";
    doctorInfo?: DoctorPersonalInfo;
  }): Promise<ClinicDto> => {
    const result = await apiPost<Result<ClinicDto>>('/auth/register', data, null);
    if (!result.isSuccess || !result.value) {
      throw new Error(result.error || 'Failed to register');
    }
    return result.value;
  },

  join: async (data: JoinClinicRequest): Promise<ClinicDto> => {
    const result = await apiPost<Result<ClinicDto>>('/clinics/join', data);
    if (!result.isSuccess || !result.value) {
      throw new Error(result.error || 'Failed to join clinic');
    }
    return result.value;
  },

  // AC-4.5: regenerate the clinic's self-registration code (admin-only), invalidating the old one.
  regenerateCode: async (): Promise<ClinicDto> => {
    const result = await apiPost<Result<ClinicDto>>('/clinics/regenerate-code', {});
    if (!result.isSuccess || !result.value) {
      throw new Error(result.error || 'Failed to regenerate clinic code');
    }
    return result.value;
  },

  /** Paramètres → « Équipe »: an omitted switch is left as it is. */
  setTeamModules: async (body: {
    leaveRequests?: boolean;
    attendance?: boolean;
    attendanceLock?: boolean;
  }): Promise<TeamModulesDto> =>
    apiPut<TeamModulesDto>('/clinics/team-modules', body),

  /** « Masquer l'argent » — one click. Refused with `totp_not_enrolled` to an admin with no authenticator. */
  hideMoney: async (): Promise<ClinicMoneyMaskDto> =>
    apiPost<ClinicMoneyMaskDto>('/clinics/money/hide', {}),

  /** « Afficher l'argent » — spends a `show-money` step-up confirmation, which only an authenticator code mints. */
  showMoney: async (confirmationToken: string): Promise<ClinicMoneyMaskDto> =>
    apiPost<ClinicMoneyMaskDto>('/clinics/money/show', { confirmationToken }),

  /**
   * The roster save. `retiredDoctorIds` = the ids the screen loaded and the user removed — the only ones the server
   * retires, so a colleague invited from another tab meanwhile is never retired by not being on this list.
   */
  updateDoctors: async (doctors: DoctorDto[], retiredDoctorIds: string[]): Promise<DoctorDto[]> => {
    const result = await apiPut<Result<DoctorDto[]>>('/clinics/doctors', { doctors, retiredDoctorIds });
    if (!result.isSuccess || !result.value) {
      throw new Error(result.error || 'Failed to update doctors');
    }
    return result.value;
  },

  update: async (data: {
    name: string;
    address?: string;
    city?: string;
    phone?: string;
    email?: string;
    logoFile?: File;
    matriculeFiscal?: string;
    vatApplicable?: boolean;
    vatRate?: number;
    stampDutyEnabled?: boolean;
    stampDutyAmount?: number;
    // Working hours serialized as a JSON array (AC-7). Omit to leave the stored hours unchanged.
    workingHoursJson?: string;
    /**
     * Concurrency token. Travels as a FORM field, not JSON — this endpoint is multipart because it carries
     * the clinic logo. Omit to skip the check.
     */
    version?: number;
  }): Promise<ClinicDto> => {
    const formData = new FormData();
    formData.append('name', data.name);
    // The concurrency token. Blank on the very first save from a screen that never read one — the server
    // treats 0/absent as "no check", which keeps every non-form writer working.
    if (data.version !== undefined) formData.append('version', String(data.version));
    /*
     * ⚠️ Band A — `!== undefined`, never truthiness. `if (data.address)` omitted the key for an EMPTY address, and
     * an omitted key means « leave unchanged » on the server, so clearing the address, the phone or the email
     * reported success and the old value came back on reload. An empty STRING is what clears; only `undefined`
     * means « this save is not about that field ».
     */
    if (data.address !== undefined) formData.append('address', data.address);
    if (data.city !== undefined) formData.append('city', data.city);
    if (data.phone !== undefined) formData.append('phone', data.phone);
    if (data.email !== undefined) formData.append('email', data.email);
    if (data.logoFile) formData.append('logo', data.logoFile);
    // Billing settings (optional). Send the matricule even when blank so it can be cleared.
    if (data.matriculeFiscal !== undefined) formData.append('matriculeFiscal', data.matriculeFiscal);
    if (data.vatApplicable !== undefined) formData.append('vatApplicable', String(data.vatApplicable));
    if (data.vatRate !== undefined) formData.append('vatRate', String(data.vatRate));
    if (data.stampDutyEnabled !== undefined) formData.append('stampDutyEnabled', String(data.stampDutyEnabled));
    if (data.stampDutyAmount !== undefined) formData.append('stampDutyAmount', String(data.stampDutyAmount));
    // Working hours JSON (optional).
    if (data.workingHoursJson !== undefined) formData.append('workingHoursJson', data.workingHoursJson);

    const result = await apiPutFormData<Result<ClinicDto>>('/clinics', formData);
    if (!result.isSuccess || !result.value) {
      throw new Error(result.error || 'Failed to update clinic');
    }
    return result.value;
  },

  getLogo: async (): Promise<Blob> => apiGetBlob('/clinics/logo'),

  getLetterhead: (): Promise<ClinicLetterheadDto> => apiGet<ClinicLetterheadDto>('/clinics/letterhead'),

  /** One band of the current letterhead. `revision` only busts the browser cache when the bands change. */
  getLetterheadBand: (band: LetterheadBand, revision?: string | null): Promise<Blob> =>
    apiGetBlob(`/clinics/letterhead/${band}`, revision ? { r: revision } : undefined),

  saveLetterhead: (bands: LetterheadBands, version: number): Promise<ClinicLetterheadDto> =>
    apiPutFormData<ClinicLetterheadDto>('/clinics/letterhead', letterheadForm(bands, version)),

  removeLetterhead: (version: number): Promise<ClinicLetterheadDto> =>
    apiDelete<ClinicLetterheadDto>(`/clinics/letterhead?version=${version}`),

  /** A sample ordonnance printed on bands that are not saved yet — the server's own renderer. */
  previewLetterhead: (bands: LetterheadBands): Promise<Blob> =>
    apiPostFormDataBlob('/clinics/letterhead/preview', letterheadForm(bands, 0)),
};

export type LetterheadBand = 'header' | 'footer' | 'body';

/** The cabinet's letterhead: whether it has one, and the clinic row's version to round-trip on a change. */
export interface ClinicLetterheadDto {
  hasHeader: boolean;
  hasFooter: boolean;
  /** « Page entière »: the strip between the bands is drawn behind the text. */
  hasBody: boolean;
  revision?: string | null;
  version: number;
}

/** The PNG bands cut from the cabinet's paper; `footer` is null when it has none, `body` outside « Page entière ». */
export interface LetterheadBands {
  header: Blob;
  footer: Blob | null;
  body: Blob | null;
}

// The server keys a file's format on its extension, so each band is named `.png`.
function letterheadForm(bands: LetterheadBands, version: number): FormData {
  const form = new FormData();
  form.append('header', bands.header, 'entete.png');
  if (bands.footer) form.append('footer', bands.footer, 'pied-de-page.png');
  if (bands.body) form.append('body', bands.body, 'page.png');
  form.append('version', String(version));
  return form;
}

