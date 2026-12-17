"use client"

import { useEffect, useRef, useState } from "react"
import { CheckCircle2, Loader2 } from "lucide-react"

import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { authApi } from "@/lib/api/auth"
import { ApiError } from "@/lib/api/client"
import { normalizeReferralCode, REFERRAL_CODE_LENGTH } from "@/lib/referral"

/**
 * What the field knows about the code typed, so the wizard can hold « Continuer » on a code that names no cabinet.
 * `unchecked` covers both « nothing typed » and « the check could not run » — the server re-checks on submit.
 */
export type ReferralCodeCheck = "unchecked" | "checking" | "known" | "unknown" | "incomplete"

/**
 * « Code de parrainage (facultatif) » on the public sign-up (`clinic-referral`). A complete code is looked up as it
 * is typed, and the inviting cabinet is named under the field — the visitor sees the link from their colleague
 * worked. A failed lookup says nothing: the sign-up's own check is the guard, and blocking the form on a network
 * blip would refuse a code that is fine.
 */
export function ReferralCodeField({
  value,
  onChange,
  onCheck,
}: {
  value: string
  onChange: (next: string) => void
  onCheck: (check: ReferralCodeCheck) => void
}) {
  const [referrer, setReferrer] = useState<string | null>(null)
  const [check, setCheck] = useState<ReferralCodeCheck>("unchecked")
  const requestRef = useRef(0)
  const onCheckRef = useRef(onCheck)
  onCheckRef.current = onCheck

  const code = normalizeReferralCode(value)

  useEffect(() => {
    const report = (next: ReferralCodeCheck) => {
      setCheck(next)
      onCheckRef.current(next)
    }

    const id = ++requestRef.current
    setReferrer(null)

    if (code.length === 0) {
      report("unchecked")
      return
    }

    if (code.length !== REFERRAL_CODE_LENGTH) {
      report("incomplete")
      return
    }

    report("checking")
    const timer = window.setTimeout(async () => {
      try {
        const found = await authApi.lookupReferralCode(code)
        if (requestRef.current !== id) return
        setReferrer(found.referrerName)
        report("known")
      } catch (err) {
        if (requestRef.current !== id) return
        report(err instanceof ApiError && err.code === "referral_code_unknown" ? "unknown" : "unchecked")
      }
    }, 300)

    return () => window.clearTimeout(timer)
  }, [code])

  return (
    <div className="space-y-2">
      <Label htmlFor="referralCode" className="text-sm font-medium">
        Code de parrainage (facultatif)
      </Label>
      <Input
        id="referralCode"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        maxLength={12}
        autoComplete="off"
        autoCapitalize="characters"
        spellCheck={false}
        className="font-mono uppercase tracking-[0.12em] sm:max-w-56"
        aria-invalid={check === "unknown" ? true : undefined}
        aria-describedby="referralCode-status"
      />
      <p id="referralCode-status" role="status" className="min-h-5 text-sm">
        {check === "checking" && (
          <span className="inline-flex items-center gap-1.5 text-muted-foreground">
            <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
            Vérification du code…
          </span>
        )}
        {check === "known" && referrer && (
          <span className="inline-flex items-center gap-1.5 font-medium text-success">
            <CheckCircle2 className="size-4 shrink-0" aria-hidden="true" />
            <span className="[overflow-wrap:anywhere]">Invité par {referrer}</span>
          </span>
        )}
        {check === "unknown" && <span className="text-destructive">Code inconnu. Vérifiez-le auprès de votre confrère.</span>}
        {check === "incomplete" && (
          <span className="text-muted-foreground">Un code compte {REFERRAL_CODE_LENGTH} caractères.</span>
        )}
      </p>
    </div>
  )
}
