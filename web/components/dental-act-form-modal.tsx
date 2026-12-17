"use client"

import type React from "react"
import { useState, useEffect } from "react"
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
  DialogDescription,
} from "@/components/ui/dialog"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { Label } from "@/components/ui/label"
import { FormErrorBanner } from "@/components/ui/form-error-banner"
import { DiscardChangesDialog } from "@/components/ui/discard-changes-dialog"
import { useFreshVersion } from "@/lib/hooks/use-fresh-version"
import { useConflict } from "@/lib/hooks/use-conflict"
import { useDirtyGuard } from "@/lib/hooks/use-dirty-guard"
import { Checkbox } from "@/components/ui/checkbox"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { dentalActsApi, type DentalActInput } from "@/lib/api/dental-acts"
import type { DentalActDto } from "@/lib/api/types"
import { parseAmountInput } from "@/lib/format"
import { CNAM_ACT_SECTIONS, cnamSectionTitle } from "@/lib/cnam-sections"

const DEFAULT_DENTAL_ACT_CATEGORY = "Soins conservateurs"

interface DentalActFormModalProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  editingAct?: DentalActDto | null
  onSuccess?: () => void
}

export function DentalActFormModal({ open, onOpenChange, editingAct, onSuccess }: DentalActFormModalProps) {
  const [codeActe, setCodeActe] = useState("")
  const [designationFr, setDesignationFr] = useState("")
  const [lettreCle, setLettreCle] = useState("")
  const [coefficient, setCoefficient] = useState("")
  const [category, setCategory] = useState(DEFAULT_DENTAL_ACT_CATEGORY)
  const [defaultFee, setDefaultFee] = useState("")
  const [requiresAccordPrealable, setRequiresAccordPrealable] = useState(false)
  const [loading, setLoading] = useState(false)
  const conflict = useConflict()
  const guard = useDirtyGuard(open, onOpenChange)
  /*
   * Band B — the version this form saves with, re-read on open rather than taken from the clicked row. ⚠️ The
   * VERSION only: the read lands after the fields hydrate below, so its values would replace what was typed.
   */
  const { source: freshAct, resync } = useFreshVersion(
    open,
    editingAct?.id,
    editingAct,
    async () =>
      (await dentalActsApi.list(editingAct!.codeActe, undefined, true))
        .find((a) => a.id === editingAct!.id) ?? null,
  )

  const fillFrom = (act: DentalActDto) => {
    setCodeActe(act.codeActe)
    setDesignationFr(act.designationFr)
    setLettreCle(act.lettreCle)
    setCoefficient(act.coefficient != null ? String(act.coefficient) : "")
    setCategory(CNAM_ACT_SECTIONS.includes(act.category) ? act.category : DEFAULT_DENTAL_ACT_CATEGORY)
    setDefaultFee(act.defaultFee != null ? String(act.defaultFee) : "")
    setRequiresAccordPrealable(act.requiresAccordPrealable)
  }

  useEffect(() => {
    if (editingAct) {
      fillFrom(editingAct)
    } else {
      setCodeActe("")
      setDesignationFr("")
      setLettreCle("")
      setCoefficient("")
      setCategory(DEFAULT_DENTAL_ACT_CATEGORY)
      setDefaultFee("")
      setRequiresAccordPrealable(false)
    }
    conflict.reset()
  }, [editingAct, open])

  // « Recharger » after a 409: the colleague's version replaces the form, and the next save carries its token.
  const reloadFromServer = async () => {
    if (!editingAct) return
    setLoading(true)
    try {
      const row = (await dentalActsApi.list(editingAct.codeActe, undefined, true)).find((a) => a.id === editingAct.id)
      if (row) fillFrom(row)
      await resync()
      conflict.clearMessage()
      onSuccess?.()
    } catch {
      conflict.setError("Impossible de recharger ce code. Vérifiez votre connexion.")
    } finally {
      setLoading(false)
    }
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    conflict.clearMessage()
    const setError = conflict.setError

    if (!codeActe.trim()) return setError("Le code acte est obligatoire.")
    if (!designationFr.trim()) return setError("La désignation est obligatoire.")
    if (!lettreCle.trim()) return setError("La lettre clé est obligatoire.")

    let coef: number | null = null
    if (coefficient.trim() !== "") {
      coef = parseAmountInput(coefficient)
      if (!Number.isFinite(coef) || coef <= 0) return setError("Le coefficient doit être strictement positif.")
    }

    let fee: number | null = null
    if (defaultFee.trim() !== "") {
      fee = parseAmountInput(defaultFee)
      if (!Number.isFinite(fee) || fee < 0) return setError("Le tarif par défaut doit être positif.")
    }

    const payload: DentalActInput = {
      codeActe: codeActe.trim(),
      designationFr: designationFr.trim(),
      lettreCle: lettreCle.trim().toUpperCase(),
      coefficient: coef,
      category,
      defaultFee: fee,
      requiresAccordPrealable,
    }

    try {
      setLoading(true)
      if (editingAct) {
        await dentalActsApi.update(editingAct.id, {
          ...payload,
          version: freshAct?.version ?? editingAct.version,
        })
      } else {
        await dentalActsApi.create(payload)
      }
      guard.markClean()
      onSuccess?.()
      onOpenChange(false)
    } catch (err) {
      // A real 409 is left alone: resyncing would let the retry overwrite the colleague who caused it.
      if (!conflict.capture(err, "Échec de l'enregistrement de l'acte.")) await resync()
    } finally {
      setLoading(false)
    }
  }

  return (
    <>
    <Dialog open={open} onOpenChange={guard.onOpenChange}>
      {/* No `max-h-[90dvh] overflow-y-auto` here: `ui/dialog.tsx`'s base already declares both (and the `md:`
          counterparts). Repeating them unprefixed meant this call site would silently override the primitive
          the day it changes. */}
      <DialogContent className="md:max-w-lg">
        <DialogHeader>
          <DialogTitle>{editingAct ? "Modifier le code CNAM" : "Ajouter un code CNAM"}</DialogTitle>
          <DialogDescription>
            Code CNAM du bulletin de soins (code, désignation, lettre clé, coefficient, catégorie, tarif).
          </DialogDescription>
        </DialogHeader>

        <DialogBody>
        <form id="dental-act-form" onSubmit={handleSubmit} className="space-y-4">
          {/* The shared refusal banner, on `--destructive-wash` / `--destructive`. It replaces a hand-written
              `border-red-200 bg-red-50 … dark:` copy — one of ~18 that each maintained dark mode themselves. */}
          <FormErrorBanner
            message={conflict.error}
            action={conflict.isConflict ? { label: "Recharger", onClick: () => void reloadFromServer(), disabled: loading } : undefined}
          />

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="codeActe" className="text-sm">
                Code acte <span className="text-destructive">*</span>
              </Label>
              <Input
                id="codeActe"
                placeholder="ex. DCH010010"
                value={codeActe}
                onChange={(e) => setCodeActe(e.target.value)}
                disabled={loading}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="lettreCle" className="text-sm">
                Lettre clé <span className="text-destructive">*</span>
              </Label>
              <Input
                id="lettreCle"
                placeholder="ex. D"
                value={lettreCle}
                onChange={(e) => setLettreCle(e.target.value)}
                disabled={loading}
              />
            </div>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="designationFr" className="text-sm">
              Désignation (FR) <span className="text-destructive">*</span>
            </Label>
            {/* A textarea: official designations run to ~170 characters. Line breaks are folded to spaces — the
                designation is one line on the bulletin. */}
            <Textarea
              id="designationFr"
              rows={3}
              placeholder="ex. Obturation deux faces"
              value={designationFr}
              onChange={(e) => setDesignationFr(e.target.value.replace(/\s*\n\s*/g, " "))}
              disabled={loading}
            />
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="coefficient" className="text-sm">
                Coefficient
              </Label>
              {/* `text` + `inputMode="decimal"`, never `type="number"` (J8). The `.replace(",", ".")` this
                    field's handler already carried was **dead code**: a number input never yields a comma, it
                    returns an EMPTY value for the rejected keystroke. Parsing now goes through the shared
                    `parseAmountInput`. */}
              <Input
                id="coefficient"
                type="text"
                inputMode="decimal"
                placeholder="Facultatif"
                value={coefficient}
                onChange={(e) => setCoefficient(e.target.value)}
                disabled={loading}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="category" className="text-sm">
                Catégorie <span className="text-destructive">*</span>
              </Label>
              <Select value={category} onValueChange={setCategory} disabled={loading}>
                {/* `w-full`: `ui/select.tsx`'s trigger ships `w-fit`, so with no width the control rendered
                    narrower than the « Coefficient » input beside it in the same grid row. */}
                <SelectTrigger id="category" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {CNAM_ACT_SECTIONS.map((c) => (
                    <SelectItem key={c} value={c}>
                      {cnamSectionTitle(c)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="defaultFee" className="text-sm">
              Tarif par défaut (DT)
            </Label>
            {/* Same conversion (J8) — and this one is money: a tarif par défaut in millimes. */}
            <Input
              id="defaultFee"
              type="text"
              inputMode="decimal"
              placeholder="Facultatif"
              value={defaultFee}
              onChange={(e) => setDefaultFee(e.target.value)}
              disabled={loading}
            />
          </div>

          <div className="flex items-center gap-2">
            <Checkbox
              id="requiresAccordPrealable"
              checked={requiresAccordPrealable}
              onCheckedChange={(checked) => setRequiresAccordPrealable(checked === true)}
              disabled={loading}
            />
            <Label htmlFor="requiresAccordPrealable" className="text-sm font-normal">
              Accord préalable requis
            </Label>
          </div>

        </form>
        </DialogBody>
        <DialogFooter className="gap-2">
          <Button type="button" variant="outline" onClick={() => guard.onOpenChange(false)} disabled={loading}>
            Annuler
          </Button>
          <Button type="submit" form="dental-act-form" disabled={loading}>
            {loading ? "Enregistrement…" : editingAct ? "Enregistrer" : "Ajouter"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
    <DiscardChangesDialog guard={guard} />
    </>
  )
}
