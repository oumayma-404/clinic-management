"use client"

import { useEffect, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { PasswordInput } from '@/components/ui/password-input'
import { Label } from '@/components/ui/label'
import { DemoRefusalNotice, FormErrorBanner } from '@/components/ui/form-error-banner'
import { TotpCodeField } from '@/components/security/totp-code-field'
import { securityApi } from '@/lib/api/security'
import { getErrorMessage } from '@/lib/errors'
import { useDemo } from '@/lib/demo/demo-context'

interface StepUpDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** What the confirmation will authorise. A token minted for one action does not open another. */
  action: string
  /** Shown above the fields, so the user knows what they are confirming. */
  purpose: string
  /**
   * A first guess at whether this account holds a factor, shown until the dialog's own read lands — it re-reads on
   * every open, since the factor may have been turned off after the caller read it. Only decides which proof is
   * offered FIRST: the password is always accepted (`sign-in-without-authenticator`).
   */
  hasTotp?: boolean
  onConfirmed: (confirmationToken: string) => void
  /** For an action that deletes something: the confirm is red and says what it does (§ 13). */
  destructiveLabel?: string
}

/**
 * Re-authenticates for one sensitive action (`hosted-security-hardening` FR-1.8).
 *
 * ⚠️ **A bottom sheet below `md:` and a dialog above it — from ONE `Dialog`** (§ 5). That shape is
 * `DialogContent`'s `mobile="bottom"` default, not something this component builds; see the note above the
 * return. It is sized in `dvh`, never `vh`: a `vh` cap does not shrink when the on-screen keyboard opens, so
 * the confirm button ends up underneath it, on a surface whose only purpose is to be confirmed.
 *
 * ⚠️ **Focus lands on the field and returns to the trigger on close**, and `Escape` closes — Radix gives the
 * last two, and the first is explicit because this surface has exactly one thing to do.
 *
 * ⚠️ **It says up front that failing costs nothing but this action.** Three wrong attempts refuse on the
 * step-up's own counter with the session untouched, and a user who thinks they are about to lock their account
 * out will not attempt it at all.
 *
 * ⚠️ **The password is always on offer** (`sign-in-without-authenticator`: the authenticator is optional, and
 * every action accepts either proof). An account holding a code sees the code first, with « Utiliser mon mot de
 * passe » beside it; an account without one — or one whose state could not be read — sees the password only.
 * Unknown used to mean « show the code », which asked people with no authenticator for a code they did not have.
 */
export function StepUpDialog({
  open,
  onOpenChange,
  action,
  purpose,
  hasTotp,
  onConfirmed,
  destructiveLabel,
}: StepUpDialogProps) {
  const [password, setPassword] = useState('')
  const [totpCode, setTotpCode] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  // Re-read on EVERY open; a caller's `hasTotp` is only a first guess until then — it was read when that caller
  // mounted, and a page left open across an opt-out would otherwise ask for a code the account no longer has.
  const [readHasTotp, setReadHasTotp] = useState<boolean | null>(null)
  const accountHasTotp = readHasTotp ?? hasTotp ?? false
  // Which proof is on screen: the code when the account has one, until « Utiliser mon mot de passe ».
  const [usePassword, setUsePassword] = useState(false)
  const showCode = accountHasTotp && !usePassword
  const fieldRef = useRef<HTMLInputElement>(null)
  const { isDemo } = useDemo()

  useEffect(() => {
    if (!open) {
      setPassword('')
      setTotpCode('')
      setError(null)
      setBusy(false)
      setUsePassword(false)
      setReadHasTotp(null)
    }
  }, [open])

  useEffect(() => {
    if (!open || isDemo) return
    let cancelled = false
    securityApi
      .getTotpState()
      .then((state) => {
        if (!cancelled) setReadHasTotp(state.isEnrolled)
      })
      .catch(() => {
        /* left at « password only » — the one proof every account has */
      })
    return () => {
      cancelled = true
    }
  }, [open, isDemo])

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    setError(null)
    setBusy(true)
    try {
      const proof = showCode ? { totpCode } : { password }
      const { confirmationToken } = await securityApi.stepUp(action, proof)
      onConfirmed(confirmationToken)
      onOpenChange(false)
    } catch (err) {
      // The form stays open with its input intact — § 13.
      setError(getErrorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  // The demo dentist has no password or authenticator: the action is refused before any prompt (demo-cabinet FR-4).
  const demoBody = (
    <div className="space-y-4">
      <DemoRefusalNotice />
      <div className="flex justify-end">
        <Button type="button" variant="outline" className="min-h-11" onClick={() => onOpenChange(false)}>
          Fermer
        </Button>
      </div>
    </div>
  )

  const body = isDemo ? demoBody : (
    <form onSubmit={submit} className="space-y-4">
      <FormErrorBanner message={error} />

      {showCode ? (
        <TotpCodeField
          value={totpCode}
          onChange={setTotpCode}
          autoFocus
          disabled={busy}
          hint="Saisissez le code affiché par votre application d'authentification."
        />
      ) : (
        <div className="space-y-2">
          <Label htmlFor="stepup-password">Mot de passe</Label>
          <PasswordInput
            id="stepup-password"
            ref={fieldRef}
            autoComplete="current-password"
            autoFocus
            required
            disabled={busy}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </div>
      )}

      {accountHasTotp && (
        <Button
          type="button"
          variant="link"
          className="h-auto min-h-11 px-0"
          disabled={busy}
          onClick={() => {
            setUsePassword((current) => !current)
            setError(null)
          }}
        >
          {showCode ? 'Utiliser mon mot de passe' : 'Utiliser un code de vérification'}
        </Button>
      )}

      <p className="text-sm text-muted-foreground">
        Votre session reste ouverte : une erreur ici n&apos;affecte que cette action.
      </p>

      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        <Button
          type="button"
          variant="outline"
          className="min-h-11"
          onClick={() => onOpenChange(false)}
          disabled={busy}
        >
          Annuler
        </Button>
        <Button
          type="submit"
          variant={destructiveLabel ? 'destructive' : 'default'}
          className="min-h-11"
          disabled={busy}
        >
          {busy ? 'Vérification…' : (destructiveLabel ?? 'Confirmer')}
        </Button>
      </div>
    </form>
  )

  /*
   * ⚠️ ONE Dialog, and the responsive half is `DialogContent`'s job — not a pair of wrappers.
   *
   * This used to render a `Sheet` inside `<div className="md:hidden">` and a `Dialog` inside
   * `<div className="hidden md:block">`. Both Radix primitives render their content through a PORTAL onto
   * `document.body`, so the content never sits inside those wrapper divs and the Tailwind visibility classes
   * reached nothing at all. Both mounted, at every viewport width: a centred dialog AND a bottom sheet on
   * screen together, asking the same question twice. It read as « double modal » and it was.
   *
   * `DialogContent` already owns this decision — `mobile="bottom"` is its DEFAULT and is exactly the shape
   * that was being hand-rolled: bottom edge, `max-h-[90dvh]`, and the safe-area padding for the home
   * indicator that the hand-rolled Sheet did not have. So the correct fix removes code rather than adding a
   * `useMediaQuery`: one Dialog, and the breakpoint lives in the one place the whole app shares.
   */
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="md:max-w-md">
        <DialogHeader>
          <DialogTitle>Confirmer votre identité</DialogTitle>
          <DialogDescription>{purpose}</DialogDescription>
        </DialogHeader>
        {body}
      </DialogContent>
    </Dialog>
  )
}
