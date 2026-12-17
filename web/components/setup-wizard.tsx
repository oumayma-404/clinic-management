"use client"

import type React from "react"

import { useEffect, useState } from "react"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { Checkbox } from "@/components/ui/checkbox"
import { Input } from "@/components/ui/input"
import { TimeInput } from "@/components/ui/time-field"
import { PasswordInput } from "@/components/ui/password-input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { FormErrorBanner } from "@/components/ui/form-error-banner"
import { Plus, Trash2, Upload, X, ChevronRight, ChevronLeft, CheckCircle2, ArrowRight } from "lucide-react"
import Image from "next/image"
import { useRouter } from "next/navigation"
import { clinicsApi, type CreateClinicRequest } from "@/lib/api/clinics"
import { authApi } from "@/lib/api/auth"
import { PRODUCT_NAME } from "@/lib/brand"
import { useAuthToken } from "@/lib/hooks/use-auth-token"
import { usePasswordMinLength } from "@/lib/hooks/use-password-policy"
import { useSession } from "@/lib/auth/session"
import { TUNISIAN_GOVERNORATES } from "@/lib/tunisia"
import { DOCTOR_SPECIALTIES, specialtyLabel } from "@/lib/specialties"
import { getErrorMessage } from "@/lib/errors"
import { toast } from "sonner"
import { refusalFor } from "@/lib/api/upload-policy"
import { useUploadPolicy } from "@/lib/hooks/use-upload-policy"
import { useDemo } from "@/lib/demo/demo-context"
import { refuseInDemo } from "@/lib/demo/refuse-in-demo"
import { ApiError } from "@/lib/api/client"
import { normalizeReferralCode } from "@/lib/referral"
import { ReferralCodeField, type ReferralCodeCheck } from "@/components/signup/referral-code-field"
import { USER_ROLE_LABELS_FR } from "@/lib/api/users"

const tunisianGovernorates = TUNISIAN_GOVERNORATES

const weekdays = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"]

// French display labels for the (English-keyed) weekdays — the keys stay English (used as state keys).
const weekdayLabelsFr: Record<string, string> = {
  Monday: "Lundi",
  Tuesday: "Mardi",
  Wednesday: "Mercredi",
  Thursday: "Jeudi",
  Friday: "Vendredi",
  Saturday: "Samedi",
  Sunday: "Dimanche",
}

interface Doctor {
  id: string
  name: string
  specialty: string
  phone?: string
  email?: string
}

interface WorkingHours {
  [key: string]: { from: string; to: string; enabled: boolean }
}

/**
 * Which door this wizard is serving. The **steps, the fields and the resulting clinic are identical** — both
 * end at the backend's one `LocalClinicProvisioning.ProvisionAsync` — and the only differences are the two a
 * public door forces:
 *
 * - `setup` — first-run bootstrap on an install that has no users yet, reached from the server's own machine.
 *   Provisions immediately, because being at the machine on a clinic-less install *is* the proof.
 * - `signup` — anyone, over the internet. There is no such proof, so the answers are held as a pending
 *   `ClinicSignup` and an emailed single-use token provisions them. It also drops the logo step: blobs are
 *   keyed `clinics/{clinicId}/…` and there is no clinic to own one yet.
 *
 * One component rather than two, deliberately: a second copy is how « what a new clinic is asked » grows two
 * answers, and the offline install is the copy nobody would remember to update.
 */
export type SetupWizardFlow = "setup" | "signup"

interface SetupWizardProps {
  onComplete: () => void
  flow?: SetupWizardFlow
  /** clinic-referral: a parrainage code carried by the link (`/signup?parrain=`). Sign-up flow only. */
  initialReferralCode?: string
}

/**
 * What AC-1.3 promises when the deployment has not said otherwise. It is a **fallback**, not the source: the real
 * figure is `Subscription:TrialDays`, served on `GET /api/auth/mode`. It exists so an older API — or a probe that
 * could not answer — still states something true of a default deployment rather than leaving the promise unmade.
 */
const DEFAULT_TRIAL_DAYS = 30

export default function SetupWizard({ onComplete, flow = "setup", initialReferralCode }: SetupWizardProps) {
  const isSignup = flow === "signup"
  // clinic-referral: the code from the link, editable; and what its lookup said, so a code that names no cabinet
  // holds « Suivant » on step 1 rather than being refused after the whole form has been filled.
  const [referralCode, setReferralCode] = useState(initialReferralCode ?? "")
  const [referralCheck, setReferralCheck] = useState<ReferralCodeCheck>("unchecked")
  // The server's own neutral sentence, shown verbatim once a signup is accepted. Non-null IS the success state.
  const [signupAcknowledgement, setSignupAcknowledgement] = useState<string | null>(null)
  const router = useRouter()
  /*
   * ⚠️ `null` on the public door, and this is the line that took production down.
   *
   * The logo step is dropped for `signup` (see the render below), so this read served nothing there — but
   * `GET /api/meta/upload-policy` is authenticated, and a visitor at `/signup` has no session by construction.
   * The 401 went to the token exchange, the exchange reported the session refused, and every attempt to create
   * a cabinet ended on `/login?returnTo=%2Fsignup` under « Session expirée ». Gated on the same `isSignup` that
   * decides whether the picker is rendered at all, so the fetch and its only consumer cannot drift apart.
   */
  const policy = useUploadPolicy(isSignup ? null : "profile-image")
  const { isDemo } = useDemo()
  const [currentStep, setCurrentStep] = useState(1)
  const [isLoading, setIsLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const { accessToken } = useAuthToken()
  const { mode } = useSession()
  const isLocalMode = mode === "local"
  /*
   * Does step 2 collect an administrator account (name + e-mail + password)?
   *
   * ⚠️ **`isSignup` is ORed in deliberately, and it is what makes the password rule safe.** `isLocalMode` comes
   * from `useSession()`, whose context default is `mode: "cloud"` until `LocalSessionProvider` is in scope — so
   * on the public signup route, which always collects an admin account whatever the session says, keying the
   * rule on the deployment alone leaves a window where step 2 is validated against the Cloud branch and the
   * password is not checked at all. `flow` is a prop and is therefore correct on the very first render.
   */
  const collectsAdminAccount = isLocalMode || isSignup
  /*
   * The public sign-up asks two steps, not three (`sign-in-without-authenticator`): no « Horaires » (the cabinet
   * starts with no working-hours restriction, set later in « Paramètres »), and no « Confirmer le mot de passe » —
   * the field has an eye.
   * A clinic's own PC (`/setup`) keeps all three steps and the confirmation, unchanged.
   */
  const lastStep = isSignup ? 2 : 3
  const asksPasswordTwice = !isSignup
  // The server's floor. `null` = not known yet or the probe failed, in which case nothing is pre-checked here.
  const minLength = usePasswordMinLength()

  /*
   * AC-1.3: the trial is stated **before the visitor submits anything**, so this is read on mount and shown in the
   * header — visible on all three steps rather than tucked beside the final button.
   *
   * `null` until the probe answers and where the deployment grants no trial; `/setup` (first-run on a clinic's own
   * PC) never asks, because nothing expires there and promising free days would be a sentence with no meaning.
   */
  const [trialDays, setTrialDays] = useState<number | null>(null)

  useEffect(() => {
    if (!isSignup) return
    let cancelled = false
    authApi
      .getMode()
      .then((m) => {
        if (cancelled || m.requiresSubscription !== true) return
        setTrialDays(m.trialDays ?? DEFAULT_TRIAL_DAYS)
      })
      .catch(() => undefined)
    return () => {
      cancelled = true
    }
  }, [isSignup])

  // Local (offline) first-run: the first user is the clinic admin (email + password).
  const [adminFullName, setAdminFullName] = useState("")
  const [adminEmail, setAdminEmail] = useState("")
  const [adminPassword, setAdminPassword] = useState("")
  const [adminPasswordConfirm, setAdminPasswordConfirm] = useState("")
  // Single-dentist cabinet: the admin is usually also the practitioner. When on, a linked Doctor is created
  // (with the specialty below) so their cachet / CNOMDT ordre + "Mon profil" work. Off → admin-only account.
  const [adminIsPractitioner, setAdminIsPractitioner] = useState(true)
  const [adminSpecialty, setAdminSpecialty] = useState("")

  // Clinic Information State
  const [clinicName, setClinicName] = useState("")
  const [address, setAddress] = useState("")
  const [governorate, setGovernorate] = useState("")
  const [phone, setPhone] = useState("")
  const [email, setEmail] = useState("")
  const [logoPreview, setLogoPreview] = useState<string | null>(null)
  const [logoFile, setLogoFile] = useState<File | null>(null)

  // Role and Personal Info State
  const [role, setRole] = useState<"doctor" | "secretary">("doctor")
  const [firstName, setFirstName] = useState("")
  const [lastName, setLastName] = useState("")
  const [specialty, setSpecialty] = useState("")
  const [personalPhone, setPersonalPhone] = useState("")

  // Working Hours State
  const [workingHours, setWorkingHours] = useState<WorkingHours>(
    weekdays.reduce(
      (acc, day) => ({
        ...acc,
        [day]: { from: "09:00", to: "17:00", enabled: day !== "Sunday" },
      }),
      {},
    ),
  )

  // Additional Doctors State (optional, for adding other doctors)
  const [doctors, setDoctors] = useState<Doctor[]>([{ id: "1", name: "", specialty: "", phone: "", email: "" }])

  const handleLogoUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    // Cleared first, or a logo refused below cannot be re-picked: the element still holds it and choosing the
    // same file fires no `change` event.
    e.target.value = ""
    if (!file) return
    if (refuseInDemo(isDemo)) return

    // ⚠️ The served policy, not `image/*`. The server's door takes PNG and JPEG only and caps them well below the
    // patient drawer's ceiling, so a WebP or an oversized logo was accepted here and refused there — after the
    // whole file had been sent.
    const refusal = policy ? refusalFor(policy, file) : null
    if (refusal) {
      toast.error(refusal)
      return
    }

    setLogoFile(file)
    const reader = new FileReader()
    reader.onloadend = () => {
      setLogoPreview(reader.result as string)
    }
    reader.readAsDataURL(file)
  }

  const addDoctor = () => {
    setDoctors([...doctors, { id: Date.now().toString(), name: "", specialty: "", phone: "", email: "" }])
  }

  const removeDoctor = (id: string) => {
    if (doctors.length > 1) {
      setDoctors(doctors.filter((d) => d.id !== id))
    }
  }

  const updateDoctor = (id: string, field: keyof Doctor, value: string) => {
    setDoctors(doctors.map((d) => (d.id === id ? { ...d, [field]: value } : d)))
  }

  const toggleWorkingDay = (day: string) => {
    setWorkingHours((prev) => ({
      ...prev,
      [day]: { ...prev[day], enabled: !prev[day].enabled },
    }))
  }

  const updateWorkingHours = (day: string, field: "from" | "to", value: string) => {
    setWorkingHours((prev) => ({
      ...prev,
      [day]: { ...prev[day], [field]: value },
    }))
  }

  const isStep1Valid = () => {
    // A code typed on the public sign-up must be complete and must name a cabinet (a failed check does not block).
    if (isSignup && (referralCheck === "unknown" || referralCheck === "incomplete" || referralCheck === "checking")) {
      return false
    }
    // Local first-run: the admin account email (step 2) is the clinic's contact email, so a separate
    // clinic email isn't collected here (it would otherwise be dropped on submit).
    if (isLocalMode) {
      return clinicName.trim() !== "" && governorate !== "" && phone.trim() !== ""
    }
    return clinicName.trim() !== "" && governorate !== "" && phone.trim() !== "" && email.trim() !== ""
  }

  const isStep2Valid = () => {
    // ⚠️ Gated on « this step collects a password », never on the deployment. `useSession()` returns
    // `mode: "cloud"` until its provider is in scope, and this same component serves the **public signup**
    // flow — so keying the account rules on `isLocalMode` alone means that during that window step 2 falls
    // through to the Cloud branch below and the password is never checked at all. `isSignup` comes from a
    // prop, so it is right on the first render.
    if (collectsAdminAccount) {
      // Admin account (full name + email + a password meeting the served floor, confirmed). When the admin is
      // also the practitioner, a specialty is required (it seeds the linked Doctor record).
      return (
        adminFullName.trim() !== "" &&
        /\S+@\S+\.\S+/.test(adminEmail) &&
        // An unknown floor does not block « Continuer »: the server refuses a short password with its own
        // sentence, and stalling the wizard on a metadata read would remove a working capability.
        (minLength === null || adminPassword.length >= minLength) &&
        (!asksPasswordTwice || adminPassword === adminPasswordConfirm) &&
        (!adminIsPractitioner || adminSpecialty !== "")
      )
    }
    if (role === "secretary") {
      return true // Secretary doesn't need personal info
    }
    // Doctor needs firstName, lastName, and specialty
    return firstName.trim() !== "" && lastName.trim() !== "" && specialty !== ""
  }


  /**
   * Move between steps, clearing any submit refusal on the way.
   *
   * ⚠️ **The banner used to survive the correction it asked for.** `setError` was cleared only inside
   * `handleComplete`, so a server refusal raised on the last step — « Le mot de passe doit contenir au moins N
   * caractères », whose field lives on step 2 — stayed on screen while the user went back, fixed the password and
   * came forward again. A refusal that outlives its cause reads as « it failed again », which is the one thing a
   * form must never say when the user has just done what it asked.
   */
  const goToStep = (step: number) => {
    setError(null)
    setCurrentStep(step)
  }

  const handleComplete = async () => {
    setIsLoading(true)
    setError(null)

    try {
      // Combine address and governorate
      const fullAddress = address ? `${address}, ${governorate}` : governorate

      // Serialize the working hours collected in step 3 into the same JSON shape the settings page +
      // backend expect ([{ day, enabled, from, to }]) so onboarding no longer discards them (finding #16).
      const workingHoursJson = JSON.stringify(
        weekdays.map((day) => ({
          day,
          enabled: workingHours[day]?.enabled ?? false,
          from: workingHours[day]?.from ?? "09:00",
          to: workingHours[day]?.to ?? "17:00",
        })),
      )

      // The admin-is-also-the-practitioner block, shared by the signup and first-run branches below: both
      // collect it in step 2 and both hand it to the same `LocalClinicRequest.DoctorInfo`.
      const adminDoctorInfo = (() => {
        if (!adminIsPractitioner || !adminSpecialty) return undefined
        const parts = adminFullName.trim().split(/\s+/)
        const first = parts[0] || adminFullName.trim()
        return {
          firstName: first,
          lastName: parts.slice(1).join(" ") || first,
          specialty: adminSpecialty,
          phone: phone || undefined,
        }
      })()

      // Public signup: nothing is created here. The answers become one pending row and the emailed link
      // provisions them — so this branch ends on the server's sentence, never on a redirect into an app the
      // visitor cannot enter yet.
      if (isSignup) {
        const result = await authApi.signUp({
          clinicName,
          fullName: adminFullName.trim(),
          email: adminEmail.trim(),
          password: adminPassword,
          phone: phone || undefined,
          address: fullAddress || undefined,
          city: governorate || undefined,
          // ⚠️ Name + specialty only, no `phone`. The wizard's one phone field is the **clinic's**, and sending
          // it here would persist it on `Doctor` as the practitioner's own contact — a number the visitor never
          // typed as theirs. `ClinicSignUpRequest.doctorInfo` omits the field for exactly this reason.
          doctorInfo: adminDoctorInfo && {
            firstName: adminDoctorInfo.firstName,
            lastName: adminDoctorInfo.lastName,
            specialty: adminDoctorInfo.specialty,
          },
          // No « Horaires » step on the public flow, so no hours are sent: the cabinet starts with no restriction
          // and sets them in « Paramètres ».
          referralCode: normalizeReferralCode(referralCode) || undefined,
        })
        setSignupAcknowledgement(result.message)
        setIsLoading(false)
        return
      }

      // Local (offline) first-run: create clinic + admin, then go to the login screen.
      if (isLocalMode) {
        await clinicsApi.setup({
          clinicName: clinicName,
          email: adminEmail.trim(),
          password: adminPassword,
          fullName: adminFullName.trim(),
          phone: phone || undefined,
          address: fullAddress || undefined,
          city: governorate || undefined,
          // The same block signup sends — derived once above, so the two doors cannot disagree about when a
          // Doctor record is created for the admin.
          doctorInfo: adminDoctorInfo,
          workingHoursJson,
        })
        window.location.href = "/login"
        return
      }

      const clinicData: CreateClinicRequest & { logoFile?: File } = {
        name: clinicName,
        address: fullAddress,
        city: governorate || undefined,
        phone: phone,
        email: email,
        generateCode: true,
        role: role,
        doctorInfo: role === "doctor" ? {
          firstName: firstName.trim(),
          lastName: lastName.trim(),
          specialty: specialty.trim(),
          phone: personalPhone.trim() || undefined,
        } : undefined,
        logoFile: logoFile || undefined,
        workingHoursJson,
      }

      await clinicsApi.create(clinicData)

      // Redirect to app immediately after successful creation
      window.location.href = "/"
    } catch (err) {
      // clinic-referral: the server refused the code (it can stop naming a cabinet between the check and the
      // submit). Its field is on step 1, so the refusal goes there, beside it, rather than on the last step.
      if (err instanceof ApiError && err.code === "referral_code_unknown") {
        setCurrentStep(1)
        setReferralCheck("unknown")
        setError(getErrorMessage(err))
        setIsLoading(false)
        return
      }
      // Single formatting point (lib/errors): keeps the French fallback when the thrown value carries
      // no usable message, instead of rendering a bare `undefined`/transport string.
      setError(getErrorMessage(err, "La création du cabinet a échoué. Veuillez réessayer."))
      console.error("Error creating clinic:", err)
      setIsLoading(false)
    }
  }

  /*
   * ⚠️ **Step 2's label follows what step 2 actually asks**, which is not the same question on both branches.
   * The rail was hardcoded to the Cloud branch's « Votre rôle », while on the signup and Local first-run paths
   * — the only two that reach this wizard as a *new* clinic — the card renders « Compte administrateur » and
   * offers no role choice at all: the creator is the admin by construction. So the rail named a step something
   * it is not, on the flow a clinic meets first, and the same `collectsAdminAccount` that decides the card's
   * content decides its label here. One condition, so the two cannot drift apart again.
   */
  const steps = [
    { number: 1, title: "Cabinet", description: "Informations de base" },
    collectsAdminAccount
      ? { number: 2, title: "Administrateur", description: "Votre compte et vos identifiants" }
      : { number: 2, title: "Votre rôle", description: "Rôle et infos personnelles" },
    { number: 3, title: "Horaires", description: "Définir les horaires (facultatif)" },
  ].filter((step) => step.number <= lastStep)

  return (
    /*
     * `bg-background`, not a two-stop gradient with a hand-written `dark:` pair. This is the very first screen
     * a clinic ever sees; the gradient it carried was the app's own theme being ignored on the one page that
     * sets the impression for everything after it.
     */
    signupAcknowledgement ? (
      /*
        The end of the public flow. It renders the server's sentence **verbatim** — that sentence is identical
        whether the address was free, already an account, or already had a pending signup, and rewording it here
        is how a page grows the « adresse déjà utilisée » distinction the API took care never to send.
        `role="status"` because it replaces the form the user just submitted.
      */
      <div className="min-h-dvh bg-background flex items-center justify-center p-6">
        <Card className="w-full max-w-lg border-primary/20">
          <CardContent className="p-8 text-center space-y-4">
            <div className="inline-flex items-center justify-center w-16 h-16 rounded-full bg-primary/10">
              <CheckCircle2 className="w-8 h-8 text-primary" />
            </div>
            <h1 className="text-2xl font-bold text-accent-foreground">Vérifiez votre boîte mail</h1>
            <p className="text-muted-foreground" role="status">{signupAcknowledgement}</p>
            <p className="text-sm text-muted-foreground">
              Ouvrez l&apos;e-mail et cliquez sur « Ouvrir mon cabinet ». Pensez à regarder vos courriers
              indésirables.
            </p>
            {/* The link may be opened on the phone: this PC then signs in with the address just typed. */}
            <p className="text-sm text-muted-foreground">
              Déjà confirmé sur un autre appareil ?{" "}
              <a
                href={`/login?email=${encodeURIComponent(adminEmail.trim())}`}
                className="text-primary hover:underline"
              >
                Se connecter
              </a>
            </p>
          </CardContent>
        </Card>
      </div>
    ) : (
    <div className="min-h-dvh bg-background flex items-center justify-center p-6">
      <div className="w-full max-w-4xl">
        {/* Header */}
        <div className="text-center space-y-3 mb-8">
          {/*
            The APEXA lockup, where a generic `Building2` glyph in a grey circle used to sit. This is the first
            screen a new cabinet ever sees — on `/signup` it is reached from the website, minutes after the
            visitor read the brand there — and an office-block icon identified no product at all.

            ⚠️ Two files swapped by theme, and the wordmark reads `PEXA` because the tile's `Λ` is the A. Both
            filenames must stay in `middleware.ts`'s matcher; `check:responsive`'s `public-asset-not-guarded`
            fails the build if one is missing. See `app/login/page.tsx` for the full reasoning — this is the
            second consumer of the same lockup, not a second lockup.
          */}
          <img
            src="/apexa-lockup.svg"
            alt={PRODUCT_NAME}
            width={199}
            height={60}
            className="mx-auto mb-2 h-14 w-auto dark:hidden"
          />
          <img
            src="/apexa-lockup-dark.svg"
            alt=""
            width={199}
            height={60}
            className="mx-auto mb-2 hidden h-14 w-auto dark:block"
          />
          <h1 className="text-3xl font-bold text-accent-foreground">
            {isSignup ? "Créez votre cabinet" : "Bienvenue dans la gestion de votre cabinet"}
          </h1>
          <p className="text-muted-foreground">Configurons votre cabinet en {lastStep} étapes simples</p>
          {/* AC-1.3. `flex-wrap` + `[overflow-wrap:anywhere]` so it stays one readable line at 320 px instead of
              pushing the first field below a second scroll on the product's first screen. */}
          {trialDays !== null && (
            <p
              role="status"
              className="inline-flex max-w-full flex-wrap items-center justify-center gap-2 rounded-full bg-success-wash px-4 py-1.5 text-sm text-foreground"
            >
              <CheckCircle2 className="size-4 shrink-0 text-success" aria-hidden="true" />
              <span className="[overflow-wrap:anywhere]">
                {trialDays} jours d&apos;essai gratuit, sans carte bancaire.
              </span>
            </p>
          )}
          <div className="pt-2">
            {/*
              On the public door the way back is « I already have an account », not « join with a clinic code »:
              `AllowsPublicClinicSignup` and `AllowsSelfRegistration` are opposite questions and the hosted
              profile answers no to the second, so /join there renders « non disponible ».
            */}
            {/*
              `whitespace-normal` + `h-auto`: the Button base is `whitespace-nowrap` and `h-9`, so this sentence
              — the longest string on the screen — rendered as a single 329 px line inside a 320 px viewport and
              was the *other* half of the sideways scroll. Unprefixed, so it wins the tailwind-merge group at
              every width; the base has no `sm:` twin that could survive it.
            */}
            <Button
              variant="ghost"
              onClick={() => router.push(isSignup ? "/login" : "/join")}
              className="h-auto max-w-full whitespace-normal py-2 text-center text-muted-foreground hover:text-primary"
            >
              {isSignup
                ? "Vous avez déjà un compte ? Se connecter"
                : "Vous avez déjà un code de cabinet ? Rejoindre un cabinet"}
              <ArrowRight className="w-4 h-4 ml-2" />
            </Button>
          </div>
        </div>

        {/* Progress Steps */}
        <div className="flex items-center justify-center gap-4 mb-8">
          {steps.map((step, index) => (
            <div key={step.number} className="flex items-center">
              <div className="flex flex-col items-center">
                <div
                  className={`w-12 h-12 rounded-full flex items-center justify-center border-2 transition-all ${
 currentStep > step.number
                      ? "bg-primary border-primary text-primary-foreground"
                      : currentStep === step.number
                        ? "bg-accent border-primary text-primary ring-4 ring-primary/20"
                        : "bg-card border-border text-muted-foreground"
                  }`}
                >
                  {currentStep > step.number ? <CheckCircle2 className="w-6 h-6" /> : step.number}
                </div>
                {/*
                  ⚠️ **Below `sm:` the rail is numbered circles alone**, and that is § 11 rather than taste: three
                  titles plus three descriptions cannot fit 272 px, so the row pushed the *document* to a
                  scrollWidth of 354 px — the whole page scrolling sideways on the product's first screen, at the
                  width an iPad in Split View renders. Nothing is lost by hiding them, because the step the user
                  is on is named in full by the card's own heading directly underneath; what the circles carry is
                  « three steps, you are on the second », which a label cannot state better than a filled dot.
                */}
                <div className="mt-2 hidden text-center sm:block">
                  <p
                    className={`text-sm font-medium ${currentStep >= step.number ? "text-accent-foreground" : "text-muted-foreground"}`}
                  >
                    {step.title}
                  </p>
                  <p className="text-xs text-muted-foreground">{step.description}</p>
                </div>
              </div>
              {index < steps.length - 1 && (
                // `mb-12` centres the connector against the circle *when the labels are showing*; with them
                // hidden it would hang the line above the row, so the offset is prefixed too.
                <div
                  className={`h-0.5 w-6 mx-1 sm:mb-12 sm:w-16 sm:mx-2 ${currentStep > step.number ? "bg-primary" : "bg-border"}`}
                />
              )}
            </div>
          ))}
        </div>

        {/* Step Content */}
        <Card className="border-primary/20 shadow-lg">
          <CardContent className="p-8">
            {/* Step 1: Clinic Information */}
            {currentStep === 1 && (
              <div className="space-y-6">
                <div>
                  <h2 className="text-2xl font-semibold text-accent-foreground mb-2">Informations du cabinet</h2>
                  <p className="text-muted-foreground">Parlez-nous de votre cabinet</p>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                  <div className="space-y-2">
                    <Label htmlFor="clinic-name" className="text-sm font-medium">
                      Nom du cabinet <span className="text-destructive">*</span>
                    </Label>
                    <Input
                      id="clinic-name"
                      placeholder="Saisir le nom du cabinet"
                      value={clinicName}
                      onChange={(e) => setClinicName(e.target.value)}
                      required
                    />
                  </div>

                  <div className="space-y-2">
                    <Label htmlFor="governorate" className="text-sm font-medium">
                      Ville / Gouvernorat <span className="text-destructive">*</span>
                    </Label>
                    <Select value={governorate} onValueChange={setGovernorate}>
                      <SelectTrigger id="governorate" className="w-full">
                        <SelectValue placeholder="Sélectionner le gouvernorat" />
                      </SelectTrigger>
                      <SelectContent>
                        {tunisianGovernorates.map((gov) => (
                          <SelectItem key={gov} value={gov}>
                            {gov}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                </div>

                <div className="space-y-2">
                  <Label htmlFor="address" className="text-sm font-medium">
                    Adresse
                  </Label>
                  <Textarea
                    id="address"
                    placeholder="Saisir l'adresse complète"
                    value={address}
                    onChange={(e) => setAddress(e.target.value)}
                    rows={3}
                  />
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                  <div className="space-y-2">
                    <Label htmlFor="phone" className="text-sm font-medium">
                      Numéro de téléphone <span className="text-destructive">*</span>
                    </Label>
                    <Input
                      id="phone"
                      type="tel"
                      placeholder="+216 12 345 678"
                      value={phone}
                      onChange={(e) => setPhone(e.target.value)}
                      required
                    />
                  </div>

                  {/* In Local mode the admin account email (step 2) doubles as the clinic contact,
                      so this separate field is hidden to avoid collecting data that is dropped. */}
                  {!isLocalMode && (
                    <div className="space-y-2">
                      <Label htmlFor="email" className="text-sm font-medium">
                        E-mail professionnel <span className="text-destructive">*</span>
                      </Label>
                      <Input
                        id="email"
                        type="email"
                        placeholder="ex. : contact@moncabinet.tn"
                        value={email}
                        onChange={(e) => setEmail(e.target.value)}
                        required
                      />
                    </div>
                  )}
                </div>

                {isSignup && (
                  <ReferralCodeField value={referralCode} onChange={setReferralCode} onCheck={setReferralCheck} />
                )}

                {/*
                  No logo on the public door. Blobs are keyed `clinics/{clinicId}/…` and the clinic does not
                  exist until the emailed link is opened — often on a different device from the one that filled
                  this form, which is where a browser-held file would silently be lost. It is added in
                  « Paramètres » after the first login, where the upload already works. (§ 0: the capability is
                  not removed, it is moved to where it can succeed.)
                */}
                {!isSignup && (
                <div className="space-y-2">
                  <Label className="text-sm font-medium">Logo du cabinet (facultatif)</Label>
                  <div className="flex items-center gap-4">
                    {logoPreview ? (
                      <div className="relative w-24 h-24 rounded-lg border-2 border-primary/25 overflow-hidden">
                        <Image
                          // Not `logoPreview || "/placeholder.svg"`: this branch is already inside
                          // `logoPreview ? …`, so the fallback was unreachable — and it named a file that has
                          // never existed in `public/`, so had it ever been reached it would have rendered a
                          // broken image. `clinic-settings.tsx`'s equivalent is plain `src={logoPreview}`.
                          src={logoPreview}
                          alt="Aperçu du logo"
                          fill
                          className="object-cover"
                        />
                        {/*
                          `type="button"` because this sits in a form-shaped step and an untyped button
                          submits; `touch-target` because the painted control is 20×20 and it is the ONLY way
                          to undo a mis-picked logo; `aria-label` because the icon is its whole content.
                          `clinic-settings.tsx`'s equivalent already does all three — this one is the copy
                          that never got them.
                        */}
                        <button
                          type="button"
                          onClick={() => {
                            setLogoPreview(null)
                            setLogoFile(null)
                          }}
                          aria-label="Supprimer le logo"
                          className="touch-target absolute top-1 right-1 p-1 bg-destructive rounded-full text-destructive-foreground hover:bg-destructive/90"
                        >
                          <X className="w-3 h-3" />
                        </button>
                      </div>
                    ) : (
                      <label className="w-24 h-24 flex flex-col items-center justify-center border-2 border-dashed border-primary/40 rounded-lg cursor-pointer hover:border-primary hover:bg-accent/20 transition-colors">
                        <Upload className="w-6 h-6 text-primary mb-1" />
                        <span className="text-xs text-muted-foreground">Téléverser</span>
                        <input type="file" accept={policy?.accept} onChange={handleLogoUpload} className="hidden" />
                      </label>
                    )}
                  </div>
                </div>
                )}
              </div>
            )}

            {/* Step 2: Role Selection and Personal Info */}
            {currentStep === 2 && (
              <div className="space-y-6">
                <div>
                  <h2 className="text-2xl font-semibold text-accent-foreground mb-2">{isLocalMode ? "Compte administrateur" : "Votre rôle et vos informations"}</h2>
                  <p className="text-muted-foreground">{isLocalMode ? "Créez le compte administrateur du cabinet" : "Parlez-nous de vous"}</p>
                </div>

                {isLocalMode && (
                  <div className="space-y-4">
                    <div className="space-y-2">
                      <Label htmlFor="admin-full-name" className="text-sm font-medium">
                        Nom complet <span className="text-destructive">*</span>
                      </Label>
                      <Input
                        id="admin-full-name"
                        placeholder="Dr Jean Dupont"
                        value={adminFullName}
                        onChange={(e) => setAdminFullName(e.target.value)}
                        required
                      />
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor="admin-email" className="text-sm font-medium">
                        E-mail <span className="text-destructive">*</span>
                      </Label>
                      <Input
                        id="admin-email"
                        type="email"
                        placeholder="admin@cabinet.tn"
                        value={adminEmail}
                        onChange={(e) => setAdminEmail(e.target.value)}
                        required
                      />
                    </div>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                      <div className="space-y-2">
                        <Label htmlFor="admin-password" className="text-sm font-medium">
                          Mot de passe <span className="text-destructive">*</span>
                        </Label>
                        <PasswordInput
                          id="admin-password"
                          // The floor was hardcoded here too, so the placeholder went on promising 8 while the
                          // server refused at 12. Falls back to a sentence with no number when it is unknown.
                          placeholder={
                            minLength !== null ? `Au moins ${minLength} caractères` : "Choisissez un mot de passe"
                          }
                          value={adminPassword}
                          onChange={(e) => setAdminPassword(e.target.value)}
                          required
                        />
                      </div>
                      {asksPasswordTwice && (
                        <div className="space-y-2">
                          <Label htmlFor="admin-password-confirm" className="text-sm font-medium">
                            Confirmer le mot de passe <span className="text-destructive">*</span>
                          </Label>
                          <PasswordInput
                            id="admin-password-confirm"
                            placeholder="Ressaisir le mot de passe"
                            value={adminPasswordConfirm}
                            onChange={(e) => setAdminPasswordConfirm(e.target.value)}
                            required
                          />
                        </div>
                      )}
                    </div>
                    {minLength !== null && adminPassword.length > 0 && adminPassword.length < minLength && (
                      <p className="text-xs text-destructive">
                        Le mot de passe doit contenir au moins {minLength} caractères.
                      </p>
                    )}
                    {asksPasswordTwice && adminPasswordConfirm.length > 0 && adminPassword !== adminPasswordConfirm && (
                      <p className="text-xs text-destructive">Les mots de passe ne correspondent pas.</p>
                    )}

                    {/* Single-dentist cabinet: the admin is usually the practitioner too. When enabled, a
                        linked Doctor record is created so their cachet / CNOMDT ordre + "Mon profil" work. */}
                    {/*
                      `ui/checkbox.tsx`, not a raw `<input type="checkbox">`. The coarse-pointer floor in
                      `globals.css` deliberately EXCLUDES `[type=checkbox]` because the primitive is supposed
                      to carry `touch-target` itself — so hand-rolling one gets neither, leaving a 16×16 tap
                      target. A `<Label htmlFor>` replaces the wrapping `<label>` for the same reason the rest
                      of this wizard uses one.
                    */}
                    <div className="pt-4 border-t space-y-4">
                      <div className="flex items-center gap-3">
                        <Checkbox
                          id="admin-is-practitioner"
                          checked={adminIsPractitioner}
                          onCheckedChange={(checked) => setAdminIsPractitioner(checked === true)}
                        />
                        <Label htmlFor="admin-is-practitioner" className="text-sm font-medium cursor-pointer">
                          Je suis aussi le praticien (dentiste) de ce cabinet
                        </Label>
                      </div>

                      {adminIsPractitioner && (
                        <div className="space-y-2">
                          <Label htmlFor="admin-specialty" className="text-sm font-medium">
                            Spécialité <span className="text-destructive">*</span>
                          </Label>
                          <Select value={adminSpecialty} onValueChange={setAdminSpecialty}>
                            <SelectTrigger id="admin-specialty" className="w-full">
                              <SelectValue placeholder="Sélectionnez votre spécialité" />
                            </SelectTrigger>
                            <SelectContent>
                              {/* Value = the English storage key, label = French (AC-P2.42/2.43). */}
                              {DOCTOR_SPECIALTIES.map((spec) => (
                                <SelectItem key={spec} value={spec}>
                                  {specialtyLabel(spec)}
                                </SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                          <p className="text-xs text-muted-foreground">
                            Crée votre profil praticien (cachet, numéro d&apos;ordre) accessible via « Mon profil ».
                          </p>
                        </div>
                      )}
                    </div>
                  </div>
                )}

                {!isLocalMode && (
                <div className="space-y-4">
                  <div className="space-y-2">
                    <Label htmlFor="role" className="text-sm font-medium">
                      Votre rôle <span className="text-destructive">*</span>
                    </Label>
                    <Select value={role} onValueChange={(value: "doctor" | "secretary") => setRole(value)}>
                      <SelectTrigger id="role" className="w-full">
                        <SelectValue placeholder="Sélectionnez votre rôle" />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="doctor">{USER_ROLE_LABELS_FR.doctor}</SelectItem>
                        <SelectItem value="secretary">{USER_ROLE_LABELS_FR.secretary}</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>

                  {role === "doctor" && (
                    <div className="space-y-4 pt-4 border-t">
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                        <div className="space-y-2">
                          <Label htmlFor="first-name" className="text-sm font-medium">
                            Prénom <span className="text-destructive">*</span>
                          </Label>
                          <Input
                            id="first-name"
                            placeholder="Saisir votre prénom"
                            value={firstName}
                            onChange={(e) => setFirstName(e.target.value)}
                            required
                          />
                        </div>

                        <div className="space-y-2">
                          <Label htmlFor="last-name" className="text-sm font-medium">
                            Nom <span className="text-destructive">*</span>
                          </Label>
                          <Input
                            id="last-name"
                            placeholder="Saisir votre nom"
                            value={lastName}
                            onChange={(e) => setLastName(e.target.value)}
                            required
                          />
                        </div>
                      </div>

                      <div className="space-y-2">
                        <Label htmlFor="specialty" className="text-sm font-medium">
                          Spécialité <span className="text-destructive">*</span>
                        </Label>
                        <Select value={specialty} onValueChange={setSpecialty}>
                          <SelectTrigger id="specialty" className="w-full">
                            <SelectValue placeholder="Sélectionnez votre spécialité" />
                          </SelectTrigger>
                          <SelectContent>
                            {/* Value = the English storage key, label = French (AC-P2.42/2.43). */}
                            {DOCTOR_SPECIALTIES.map((spec) => (
                              <SelectItem key={spec} value={spec}>
                                {specialtyLabel(spec)}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </div>

                      <div className="space-y-2">
                        <Label htmlFor="personal-phone" className="text-sm font-medium">
                          Numéro de téléphone (facultatif)
                        </Label>
                        <Input
                          id="personal-phone"
                          type="tel"
                          placeholder="+216 12 345 678"
                          value={personalPhone}
                          onChange={(e) => setPersonalPhone(e.target.value)}
                        />
                      </div>
                    </div>
                  )}

                  {role === "secretary" && (
                    <div className="p-4 bg-accent/20 rounded-lg border border-primary/25">
                      <p className="text-sm text-primary">
                        En tant que secrétaire/assistant(e), vous n&apos;avez pas besoin de fournir d&apos;informations
                        personnelles supplémentaires. L&apos;email de votre compte sera utilisé.
                      </p>
                    </div>
                  )}
                </div>
                )}
              </div>
            )}

            {/* Step 3: Working Hours */}
            {currentStep === 3 && (
              <div className="space-y-6">
                <div>
                  <h2 className="text-2xl font-semibold text-accent-foreground mb-2">Définir les horaires</h2>
                  <p className="text-muted-foreground">Configurez les horaires d&apos;ouverture de votre cabinet (facultatif)</p>
                </div>

                <div className="space-y-3">
                  {/*
                    `flex-wrap` + no fixed width on the time pair. The row is a `w-32` day column plus two
                    `w-36` fields with no wrap: on a 390px phone the content box is ~246px, so both fields
                    were squeezed to ~33px — of which `px-3` takes 24 — and the opening and closing hours
                    became unreadable on the LAST step of first-run setup, seven rows over. Wrapping lets the
                    pair drop onto its own full-width line instead of shrinking.

                    `bg-muted/40`: the class here was `bg-accent/30/10`, a double opacity modifier that
                    Tailwind does not parse — so the row has in fact been painting nothing at all.
                  */}
                  {weekdays.map((day) => (
                    <div key={day} className="flex flex-wrap items-center gap-4 p-4 rounded-lg bg-muted/40">
                      <div className="flex items-center gap-3 w-32">
                        <Checkbox
                          id={`day-${day}`}
                          checked={workingHours[day].enabled}
                          onCheckedChange={() => toggleWorkingDay(day)}
                        />
                        <Label htmlFor={`day-${day}`} className="text-sm font-medium cursor-pointer">
                          {weekdayLabelsFr[day] ?? day}
                        </Label>
                      </div>
                      {workingHours[day].enabled && (
                        <div className="flex w-full items-center gap-3 sm:w-auto sm:flex-1">
                          <Label htmlFor={`day-${day}-from`} className="sr-only">
                            {`Heure d'ouverture — ${weekdayLabelsFr[day] ?? day}`}
                          </Label>
                          <TimeInput
                            id={`day-${day}-from`}
                            value={workingHours[day].from}
                            onChange={(next) => updateWorkingHours(day, "from", next)}
                          />
                          <span className="text-muted-foreground text-sm">à</span>
                          <Label htmlFor={`day-${day}-to`} className="sr-only">
                            {`Heure de fermeture — ${weekdayLabelsFr[day] ?? day}`}
                          </Label>
                          <TimeInput
                            id={`day-${day}-to`}
                            value={workingHours[day].to}
                            onChange={(next) => updateWorkingHours(day, "to", next)}
                          />
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Navigation Buttons */}
            <div className="mt-8 pt-6 border-t">
              {/*
                The refusal belongs here, beside the button that produced it — it used to render at the top of
                the page, above the progress rail, where step 3's seven weekday rows push it off screen and a
                rejected « Terminer » reads as a dead button.
              */}
              <FormErrorBanner message={error} className="mb-4" />
              {/* Stacked below `sm`: two buttons that cannot shrink overflowed a 320 px screen on one row. */}
              <div className="flex flex-col-reverse gap-3 sm:flex-row sm:items-center sm:justify-between">
                <Button
                  variant="outline"
                  onClick={() => goToStep(currentStep - 1)}
                  disabled={currentStep === 1 || isLoading}
                  className="w-full border-primary/25 sm:w-auto"
                >
                  <ChevronLeft className="w-4 h-4 mr-2" />
                  Précédent
                </Button>

                {currentStep < lastStep ? (
                  <Button
                    onClick={() => goToStep(currentStep + 1)}
                    disabled={
                      currentStep === 1 ? !isStep1Valid()
                      : currentStep === 2 ? !isStep2Valid()
                      : false
                    }
                    className="w-full bg-primary hover:bg-primary/90 sm:w-auto"
                  >
                    Suivant
                    <ChevronRight className="w-4 h-4 ml-2" />
                  </Button>
                ) : (
                  /*
                    The default (primary) fill, not `bg-green-600`. There is deliberately no solid-success
                    token: `--success` is an INK meant for `--success-wash`, and at its dark-mode step
                    (L 0.70) white type on it measures ~2.6:1 — so "convert the green button to `bg-success`"
                    would have shipped an unreadable CTA. The completion signal is carried by the check icon
                    and « Terminer la configuration », which is where it belongs.
                  */
                  <Button onClick={handleComplete} disabled={isLoading} className="w-full sm:w-auto">
                    {isLoading ? (
                      isSignup ? "Envoi…" : "Création…"
                    ) : (
                      <>
                        <CheckCircle2 className="w-4 h-4 mr-2" />
                        {isSignup ? "Créer mon cabinet" : "Terminer la configuration"}
                      </>
                    )}
                  </Button>
                )}
              </div>
            </div>
          </CardContent>
        </Card>

        {/*
          ⚠️ **There is deliberately no « Passer pour l'instant » here.** It called `handleComplete` — the *same*
          function, with the same arguments, as the button above it — so two controls performed one action while
          one of them promised to skip it. What it actually submitted was the seven weekday rows already on
          screen at their defaults, i.e. it created the cabinet with those hours; a visitor taking it at its word
          would believe no hours had been saved. The step is optional because its defaults are sensible and every
          value is editable afterwards in « Paramètres », which is a fact about the step, not a second button.
        */}
      </div>
    </div>
    )
  )
}

