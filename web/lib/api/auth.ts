import { ApiError, apiGet, apiPost } from './client';

/**
 * What `GET /api/auth/mode` answers about this deployment. Anonymous — it is read before anyone has a session.
 */
export interface AuthModeDto {
  /**
   * `Local` when the product issues its own email+password tokens, `Cloud` when Auth0 does.
   *
   * ⚠️ **Capitalised, because that is what the wire carries.** `AuthController.GetMode` returns
   * `LocalAuthConfig.LocalMode`/`CloudMode`, whose values are the strings `"Local"`/`"Cloud"` — the camelCase JSON
   * policy renames *properties*, never string values. This was declared lowercase, which no consumer had caught
   * because both read `selfRegistrationEnabled` only: the next `if (dto.mode === 'local')` would have been `false`
   * for ever, and TypeScript would have accepted it. Not to be confused with `useSession().mode`, which is
   * genuinely lowercase — it comes from Next's own `AUTH_MODE`, not from this endpoint.
   */
  mode: 'Local' | 'Cloud';
  /**
   * Whether staff may mint their own account with the clinic's join code (`POST /api/auth/register`).
   *
   * ⚠️ **Not derivable from `mode`, which is exactly why the server answers it.** The browser learns the mode from
   * the Next server's `AUTH_MODE`, and that reads `local` on a clinic's own PC *and* on the hosted multi-tenant
   * backend — but only the first is a LAN, where reaching the endpoint at all means being inside the surgery. On
   * the internet the six-character code is a password everyone who ever worked there knows, so the hosted profile
   * closes self-registration and an admin creates the accounts instead.
   */
  selfRegistrationEnabled: boolean;
  /**
   * Whether a visitor may create their **own** clinic and admin account from the public internet
   * (`POST /api/auth/signup`, then an emailed verification link).
   *
   * ⚠️ **The opposite question from `selfRegistrationEnabled`, not a rename of it.** That one is « may a stranger
   * join an *existing* clinic by typing its shared six-character code? » — closed on the hosted backend precisely
   * because that code is a password everyone who ever worked at the practice knows. This one hands out no shared
   * secret at all: the gate is a single-use token emailed to an address the visitor has to control, and what it
   * creates is a brand-new clinic with exactly one member. So on the hosted profile the first is `false` and the
   * second is `true`, and reading either as the other would be a real security decision made by accident.
   *
   * ⚠️ **Optional, and read as `=== true`.** `web` and `api` are separate containers in the hosted topology, so a
   * rolling deploy legitimately serves this page from a build newer than the API answering it — and `apiGet` does
   * no shape validation, so a required `boolean` here would simply be `undefined` asserting a type it does not
   * have.
   */
  publicSignupEnabled?: boolean;
  /**
   * Whether a cabinet's right to record new work is a dated entitlement here (`clinic-subscription`, FR-11).
   *
   * ⚠️ **This is what the client mounts the « Abonnement » screen and the banner from — never a probe of
   * `GET /api/subscription`.** That endpoint's 404 stays as the server-side guarantee, but a network failure and a
   * genuine 404 are indistinguishable to a probe, and EC-13 requires a failed read to be *retryable* rather than
   * read as « aucun abonnement ».
   *
   * ⚠️ **Optional, and read as `=== true`**, following `publicSignupEnabled`'s convention: `web` and `api` are
   * separate containers in the hosted topology, so a rolling deploy legitimately serves this page from a build newer
   * than the API answering it. A required `boolean` here would be `undefined` asserting a type it does not have —
   * and the safe direction is « no subscription », which is how the two unaffected deployment kinds already behave.
   */
  requiresSubscription?: boolean;
  /**
   * Free days a cabinet created here starts with, or `null`/absent where nothing expires (`clinic-subscription`
   * AC-1.3).
   *
   * ⚠️ **Served rather than written into the wizard's copy.** The duration is operator configuration
   * (`Subscription:TrialDays`) and `ISubscriptionPolicy.TrialDays` is its one authority; a literal « 30 jours » in
   * the signup form would be a second one, and this product's own landing copy already says « 2 semaines ». The
   * form falls back to the spec's figure when the field is absent, so an older API still states *something* true
   * for a default deployment rather than nothing at all.
   */
  trialDays?: number | null;
  /**
   * The minimum length a **new** password must have (`hosted-security-hardening` FR-1.9).
   *
   * ⚠️ **Served rather than restated, and that is the whole point of the field.** Four screens that collect a new
   * password each carried their own `8`, so raising `PasswordPolicy.MinLength` server-side would have left them
   * refusing at one number while the API refused at another — and quoting the stale one in a French sentence to
   * the user. `PasswordFloorSingleSourceTests` fails the build on a re-introduced literal in `web/` or `console/`.
   *
   * ⚠️ **Optional, and an absent value means « do not pre-check »** rather than a fallback number, following
   * `publicSignupEnabled`'s rolling-deploy convention. A hardcoded default here would be exactly the second
   * authority this field deletes; the server enforces the floor on every one of the five set-paths regardless, so
   * an unknown floor costs a courtesy check and never a wrong refusal.
   */
  passwordMinLength?: number;
  /**
   * Whether an **administrator** on this deployment must present a second factor to obtain a session
   * (`hosted-security-hardening` FR-1.1).
   *
   * ⚠️ **Read as `=== true`**, and never used to decide whether to *send* a code — the login ladder is the
   * server's, and the client learns what is required from the refusal's `code`. This exists so the login screen
   * can say what is coming before the first refusal rather than after it.
   */
  requiresSecondFactor?: boolean;
  /**
   * Whether a person who has forgotten their password may replace it themselves, behind a single-use link mailed
   * to the address their account is registered under (`POST /api/auth/password-reset`).
   *
   * ⚠️ **Not derivable from `mode`, which is exactly why the server answers it** — `selfRegistrationEnabled`'s
   * reason, verbatim. The browser learns the mode from Next's own `AUTH_MODE`, which reads `local` on a clinic's
   * own PC *and* on the hosted backend; only the second has SMTP credentials and an internet connection. A surgery
   * PC gets no « Mot de passe oublié ? » link because there is nothing behind it, and the login screen names the
   * administrator instead.
   *
   * ⚠️ **Optional, and read as `=== true`**, following `publicSignupEnabled`'s rolling-deploy convention. The safe
   * direction is « no self-service »: an older API answering `undefined` shows the « contactez votre
   * administrateur » sentence, which is true on every deployment, rather than a link that would 404.
   */
  passwordResetEnabled?: boolean;
  /** clinic-pc-copy: this server publishes a change log, so its clinics can have a PC de secours (`=== true`). */
  relayFeedEnabled?: boolean;
  /** clinic-pc-copy: this server IS a PC de secours (`=== true`). */
  isClinicRelay?: boolean;
  /**
   * guided-first-days C: an admin adds a colleague by e-mail — the colleague chooses her own password behind a
   * one-time link — instead of being handed a temporary password. Online version only; read `=== true`.
   */
  invitesStaffByLink?: boolean;
  /**
   * Whether the vendor's console can clear a lost second factor here — the way back for a sole administrator
   * whose authenticator and recovery codes are both gone. `false` means the server PC's `reset-user-totp` verb is.
   *
   * ⚠️ **Three-valued on the client**: absent (an older API) must show only the sentence true everywhere, never
   * the LAN one, which would send a hosted dentist to a command on a PC they do not have.
   */
  vendorResetsSecondFactor?: boolean;
  /** The vendor's support number, served only where `vendorResetsSecondFactor` is true. */
  supportPhone?: string | null;
  /** demo-cabinet: this is the public demo — nothing is saved, and a band says so on every screen (`=== true`). */
  isDemo?: boolean;
  /** demo-cabinet: where a demo visitor creates a real cabinet; set only on the demo. */
  demoSignupUrl?: string | null;
}

/** What the invitation page greets with (`POST /api/auth/invitation/preview`). */
export interface StaffInvitationPreviewDto {
  /** As the admin typed it (« Dr Ross Geller ») — the e-mail greets with the same name. May be empty. */
  fullName: string;
  email: string;
  clinicName: string;
}

/** What `POST /api/auth/signup` requests. Mirrors the backend `ClinicSignUpRequest`. */
export interface ClinicSignUpRequest {
  clinicName: string;
  fullName: string;
  email: string;
  password: string;
  phone?: string;
  address?: string;
  city?: string;
  /**
   * ⚠️ No `phone`. The form has one phone field and it is the **clinic's**; sending it here persisted it on
   * `Doctor` as the practitioner's own contact, which the visitor never typed. An empty field they can fill from
   * « Mon profil » is easier to notice than a wrong one.
   */
  doctorInfo?: {
    firstName: string;
    lastName: string;
    specialty: string;
  };
  /**
   * The onboarding wizard's « Horaires » step, in `Clinic.workingHoursJson`'s own shape. Sent because signup **is**
   * that wizard now: the visitor answers all three steps in one sitting and the emailed link only confirms, so a
   * field collected and not sent is a step silently discarded between the form and the clinic.
   */
  workingHoursJson?: string;
  /**
   * clinic-referral: the parrainage code typed, or carried by `?parrain=`. Refused with `referral_code_unknown` when
   * it names no cabinet — a fact about what was typed, so it reveals nothing about the address.
   */
  referralCode?: string;
}

/** « Invité par … » under the code field: the inviting cabinet's name, and nothing else. */
export interface ReferralCodeLookupDto {
  referrerName: string;
}

/**
 * The 202 body. One neutral sentence and nothing else — deliberately identical whether the address was free,
 * already an account, or already had a pending signup, so the page cannot become an enumeration oracle by
 * rendering a difference the server took care not to send.
 */
export interface ClinicSignUpResultDto {
  message: string;
}

/**
 * What the sign-up link's verification answers once it went through `/bff/auth/signup/verify`.
 * `signedIn` is true when the session cookies were written; false means the cabinet exists and the visitor signs in.
 */
export interface ClinicSignUpVerificationDto {
  message: string;
  clinicName: string;
  signedIn: boolean;
}

/** The device facts every session-opening door sends, the way the login screen sends them. */
export interface SessionDeviceFields {
  deviceLabel?: string;
  clientSurface?: string;
}

/**
 * Posts to one of the `/bff/auth/*` doors that open a session (sign-up link, invitation, reset) — same-origin, so
 * the route can write the HttpOnly cookies (`sign-in-without-authenticator`). A refusal is thrown as an `ApiError`
 * carrying the server's status, sentence and `code`, so the pages keep branching on 410 exactly as before.
 */
async function postSessionDoor<T>(path: string, body: Record<string, unknown>): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify({ ...body, trustDevice: true }),
    });
  } catch (err) {
    throw new ApiError(0, 'Impossible de joindre le serveur du cabinet. Vérifiez votre connexion.', err);
  }
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    throw new ApiError(
      res.status,
      (typeof data?.error === 'string' && data.error) || 'La demande n’a pas abouti. Veuillez réessayer.',
      undefined,
      typeof data?.code === 'string' ? data.code : undefined,
    );
  }
  return data as T;
}

/**
 * The 202 body of a reset request. One neutral sentence and nothing else — deliberately identical whether the
 * address is a live account, a disabled one, or has never existed, so the page cannot become an enumeration oracle
 * by rendering a difference the server took care not to send.
 */
export interface PasswordResetRequestedDto {
  message: string;
}

export const authApi = {
  /**
   * Reads the deployment's auth capabilities. `null` skips the bearer token: this is the one call made before a
   * session exists, and attaching a stale one would fail the request rather than the auth.
   */
  getMode: async (): Promise<AuthModeDto> => apiGet<AuthModeDto>('/auth/mode', undefined, null),

  /** Anonymous, like every other call on this module — a visitor signing up has no session by definition. */
  signUp: async (request: ClinicSignUpRequest): Promise<ClinicSignUpResultDto> =>
    apiPost<ClinicSignUpResultDto>('/auth/signup', request, null),

  /** Spends the sign-up link and, on success, opens the cabinet in this browser (through the BFF: it writes cookies). */
  verifySignUp: async (token: string, device: SessionDeviceFields = {}): Promise<ClinicSignUpVerificationDto> =>
    postSessionDoor<ClinicSignUpVerificationDto>('/bff/auth/signup/verify', { token, ...device }),

  /**
   * clinic-referral: who a parrainage code belongs to. Anonymous like the sign-up it serves; a 404 carrying
   * `referral_code_unknown` is « Code inconnu », any other failure is « couldn't check » — never the same picture.
   */
  lookupReferralCode: async (code: string): Promise<ReferralCodeLookupDto> =>
    apiGet<ReferralCodeLookupDto>(`/auth/referral-codes/${encodeURIComponent(code)}`, undefined, null),

  /**
   * Asks for a reset link. Anonymous by definition — whoever calls this cannot sign in.
   *
   * ⚠️ **Goes straight to the API, not through a `/bff/auth/*` route**: it writes no cookie. Its sibling
   * `completePasswordReset` does go through one, because spending the link now opens the session.
   */
  requestPasswordReset: async (email: string): Promise<PasswordResetRequestedDto> =>
    apiPost<PasswordResetRequestedDto>('/auth/password-reset', { email }, null),

  /**
   * Spends the link, sets the new password and opens the session in this browser. `signedIn` is false for an
   * account holding a second factor: holding the e-mail is not holding the code, so that person signs in at
   * `/login`, where the code is asked.
   */
  completePasswordReset: async (
    token: string,
    newPassword: string,
    device: SessionDeviceFields = {},
  ): Promise<{ signedIn: boolean }> =>
    postSessionDoor<{ signedIn: boolean }>('/bff/auth/password-reset/complete', { token, newPassword, ...device }),

  /**
   * guided-first-days C: who the invitation is for. A POST so the token never sits in a URL; a used, expired,
   * re-sent or unknown link is a 410 carrying the server's one sentence.
   */
  previewInvitation: async (token: string): Promise<StaffInvitationPreviewDto> =>
    apiPost<StaffInvitationPreviewDto>('/auth/invitation/preview', { token }, null),

  /** Sets the colleague's first password, spends the link and opens her session in this browser. */
  acceptInvitation: async (
    token: string,
    password: string,
    device: SessionDeviceFields = {},
  ): Promise<{ signedIn: boolean }> =>
    postSessionDoor<{ signedIn: boolean }>('/bff/auth/invitation/accept', { token, password, ...device }),
};
