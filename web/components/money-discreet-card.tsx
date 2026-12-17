"use client"

import { useState } from "react"
import { toast } from "sonner"
import { Eye, EyeOff } from "lucide-react"

import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { StepUpDialog } from "@/components/security/step-up-dialog"
import { clinicsApi, SHOW_MONEY_STEP_UP_ACTION } from "@/lib/api/clinics"
import { showErrorToast } from "@/lib/errors"
import { useMoneyVisibility } from "@/lib/money-visibility/money-visibility-context"
import { ZONES, zoneChipClass } from "@/lib/zones"

/**
 * « Mode discret » — the admin's one button that hides the cabinet's money screens on every device, and brings them
 * back with the admin's password, or the authenticator code for an account holding one (`sign-in-without-authenticator`:
 * it used to be the code only, and hiding was refused without one). Mounted at the bottom of Paramètres for an admin
 * only (`POST /clinics/money/*` is `AdminOnly`).
 */
export function MoneyDiscreetCard() {
  const { visibility, setVisibility } = useMoneyVisibility()
  const [busy, setBusy] = useState(false)
  const [stepUpOpen, setStepUpOpen] = useState(false)

  const hidden = visibility === "hidden"

  const hide = async () => {
    setBusy(true)
    try {
      const result = await clinicsApi.hideMoney()
      setVisibility(result.isMoneyHidden ? "hidden" : "shown")
      toast.success("Mode discret activé.")
    } catch (err) {
      showErrorToast(err, "Le mode discret n'a pas pu être activé.")
    } finally {
      setBusy(false)
    }
  }

  const show = async (confirmationToken: string) => {
    setBusy(true)
    try {
      const result = await clinicsApi.showMoney(confirmationToken)
      setVisibility(result.isMoneyHidden ? "hidden" : "shown")
      toast.success("Mode discret désactivé.")
    } catch (err) {
      showErrorToast(err, "Le mode discret n'a pas pu être désactivé.")
    } finally {
      setBusy(false)
    }
  }

  return (
    <Card>
      <CardContent className="flex flex-wrap items-center justify-between gap-3 p-4">
        {/* No description, on the owner's call. */}
        <div className="flex min-w-0 basis-40 grow items-center gap-2.5">
          <span
            aria-hidden="true"
            className={`flex size-8 shrink-0 items-center justify-center rounded-lg ${zoneChipClass(ZONES.config)}`}
          >
            {hidden ? <EyeOff className="size-4" strokeWidth={1.75} /> : <Eye className="size-4" strokeWidth={1.75} />}
          </span>
          <div className="min-w-0 space-y-0.5">
            <p className="text-sm font-medium">Mode discret</p>
          </div>
        </div>

        <Button
          variant={hidden ? "default" : "outline"}
          size="sm"
          className="w-full coarse:min-h-11 sm:w-auto"
          disabled={busy || visibility === "unknown"}
          onClick={hidden ? () => setStepUpOpen(true) : () => void hide()}
        >
          {hidden ? <Eye className="me-1.5 size-4" /> : <EyeOff className="me-1.5 size-4" />}
          {hidden ? "Afficher" : "Masquer"}
        </Button>
      </CardContent>

      <StepUpDialog
        open={stepUpOpen}
        onOpenChange={setStepUpOpen}
        action={SHOW_MONEY_STEP_UP_ACTION}
        purpose="Désactiver le mode discret."
        onConfirmed={(confirmationToken) => void show(confirmationToken)}
      />
    </Card>
  )
}
