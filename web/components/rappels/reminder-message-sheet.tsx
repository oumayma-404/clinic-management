"use client"

import { useEffect, useRef, useState } from "react"
import { toast } from "sonner"
import { Loader2 } from "lucide-react"

import { Button } from "@/components/ui/button"
import { DiscardChangesDialog } from "@/components/ui/discard-changes-dialog"
import { FormErrorBanner } from "@/components/ui/form-error-banner"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet"
import { Switch } from "@/components/ui/switch"
import { Textarea } from "@/components/ui/textarea"
import {
  reminderSettingsApi,
  updateRequestFrom,
  type ReminderPreviewDto,
  type ReminderSettingsDto,
} from "@/lib/api/reminder-settings"
import { useConflict } from "@/lib/hooks/use-conflict"
import { useDirtyGuard } from "@/lib/hooks/use-dirty-guard"
import { cn } from "@/lib/utils"
import {
  LEAD_TIME_LABELS,
  VARIABLE_LABELS,
  savedClinicName,
  savedLeadTimes,
  savedMessage,
  savedReplyLink,
  savedSmsEnabled,
} from "./reminder-message"

interface ReminderMessageSheetProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  onSaved: (dto: ReminderSettingsDto) => void
}

/**
 * « Message de rappel » — the switch, the send time and the text, in a side sheet (full screen on a phone).
 *
 * <p>It used to be a card in the page's right-hand column, open at all times: a form nobody edits more than once a
 * month taking a third of the screen beside the log that is read every day (owner, 2026-12-01: « super
 * unbalanced »). The page now STATES the message in its band and edits it here.</p>
 *
 * <p>The text is counted by the server with the same renderer that sends it, so « 92 / 157 » is what the patient is
 * billed for: one SMS is 157 characters and the save refuses a wording that could exceed it once a long name and
 * the acts are filled in.</p>
 *
 * <p>⚠️ The PUT replaces every field it is given, so the save starts from `updateRequestFrom(base)` and overrides only
 * the three fields this sheet owns. ⚠️ `base` is READ when the sheet opens, never taken from the page: a colleague's
 * later save reaches the user as a 409 with « Recharger », never as their typing replaced.</p>
 */
export function ReminderMessageSheet({ open, onOpenChange, onSaved }: ReminderMessageSheetProps) {
  const [base, setBase] = useState<ReminderSettingsDto | null>(null)
  const [loadFailed, setLoadFailed] = useState(false)
  const [enabled, setEnabled] = useState(false)
  const [leadTimes, setLeadTimes] = useState<number[]>([])
  const [message, setMessage] = useState("")
  const [clinicName, setClinicName] = useState("")
  const [replyLink, setReplyLink] = useState(true)
  const [preview, setPreview] = useState<ReminderPreviewDto | null>(null)
  const [previewFailed, setPreviewFailed] = useState(false)
  const [saving, setSaving] = useState(false)
  const conflict = useConflict()
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const titleRef = useRef<HTMLHeadingElement>(null)

  const hydrate = (dto: ReminderSettingsDto) => {
    setBase(dto)
    setEnabled(savedSmsEnabled(dto))
    setLeadTimes(savedLeadTimes(dto))
    setMessage(savedMessage(dto))
    setClinicName(savedClinicName(dto))
    setReplyLink(savedReplyLink(dto))
  }

  // A fresh read per opening — never the page's copy, which is as old as its last refetch — and the version the
  // save sends is the one this read returned. Dropped on close, so the next opening reads again.
  const load = async () => {
    setLoadFailed(false)
    try {
      hydrate(await reminderSettingsApi.get())
      conflict.reset()
    } catch {
      setLoadFailed(true)
    }
  }

  useEffect(() => {
    if (open) {
      void load()
      return
    }
    setBase(null)
    setPreview(null)
    conflict.reset()
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `load` and `conflict` are read, not watched
  }, [open])

  // Choices made with buttons fire no `input` event, so the guard is told about them by comparison.
  const changed =
    base !== null &&
    (enabled !== savedSmsEnabled(base) ||
      message !== savedMessage(base) ||
      clinicName.trim() !== savedClinicName(base) ||
      replyLink !== savedReplyLink(base) ||
      leadTimes.join(",") !== savedLeadTimes(base).join(","))
  const guard = useDirtyGuard(open, onOpenChange, changed)

  // The count and the sample come from the server, debounced, so the sheet restates none of the rules.
  useEffect(() => {
    if (!open || !base) return
    let cancelled = false
    const handle = window.setTimeout(async () => {
      try {
        // `""` asks for the cabinet's own name — what an emptied field saves as.
        const result = await reminderSettingsApi.preview(message, clinicName.trim(), replyLink)
        if (!cancelled) {
          setPreview(result)
          setPreviewFailed(false)
        }
      } catch {
        if (!cancelled) setPreviewFailed(true)
      }
    }, 300)
    return () => {
      cancelled = true
      window.clearTimeout(handle)
    }
  }, [message, clinicName, replyLink, open, base])

  const toggleLeadTime = (hours: number) =>
    setLeadTimes((current) =>
      current.includes(hours) ? current.filter((h) => h !== hours) : [...current, hours].sort((a, b) => b - a),
    )

  // Inserted as a word: a space before it unless the caret follows a space or a line break, and one after it
  // unless what follows already separates it — « …en avance.{acte} » read « …en avance.Détartrage ».
  const insertVariable = (variable: string) => {
    const field = textareaRef.current
    const start = field?.selectionStart ?? message.length
    const end = field?.selectionEnd ?? message.length
    const before = message.slice(0, start)
    const after = message.slice(end)
    const lead = before.length > 0 && !/\s$/.test(before) ? " " : ""
    const trail = after.length > 0 && !/^[\s.,;:!?)]/.test(after) ? " " : ""
    setMessage(before + lead + variable + trail + after)
    const caret = start + lead.length + variable.length
    requestAnimationFrame(() => {
      field?.focus()
      field?.setSelectionRange(caret, caret)
    })
  }

  const save = async () => {
    if (!base) return
    setSaving(true)
    conflict.clearMessage()
    try {
      const wording = message.trim()
      const name = clinicName.trim().replace(/\s+/g, " ")
      const updated = await reminderSettingsApi.update({
        ...updateRequestFrom(base),
        version: base.version,
        smsEnabled: enabled,
        leadTimeHours: leadTimes,
        // The default wording is stored as « nothing », so a later improvement of the default reaches this cabinet.
        messageTemplateBody: wording === base.defaultMessageTemplate ? null : wording || null,
        // The cabinet's own name is saved as « nothing » ("" clears), so a later rename of the cabinet reaches it.
        smsClinicName: name === "" || name === (base.clinicName ?? "") ? "" : name,
        // Sent only where the deployment offers the link, so a save elsewhere cannot flip a switch it never showed.
        ...(preview?.replyLinkOffered ? { replyLinkEnabled: replyLink } : {}),
      })
      onSaved(updated)
      toast.success(enabled ? "Message de rappel enregistré" : "Rappels SMS désactivés")
      guard.markClean()
      onOpenChange(false)
    } catch (error) {
      conflict.capture(error, "L'enregistrement a échoué.")
    } finally {
      setSaving(false)
    }
  }

  const max = base?.smsMaxLength ?? 0
  const maxLeadTimes = base?.maxLeadTimes ?? 2
  const overLimit = preview !== null && preview.usedLength > preview.maxLength
  const refusal = preview?.refusal ?? null
  const isDefaultWording = base !== null && message.trim() === base.defaultMessageTemplate

  return (
    <>
      <Sheet open={open} onOpenChange={guard.onOpenChange}>
        <SheetContent
          side="right"
          className="w-full gap-0 sm:max-w-lg"
          // § 5: focus the title, not the switch — on a phone a focused field raises the keyboard over the sheet.
          onOpenAutoFocus={(event) => {
            event.preventDefault()
            titleRef.current?.focus()
          }}
        >
          <SheetHeader className="border-b pe-14">
            <SheetTitle ref={titleRef} tabIndex={-1} className="text-lg outline-none">
              Message de rappel
            </SheetTitle>
            <SheetDescription className="sr-only">
              Le SMS envoyé à vos patients avant leur rendez-vous : quand il part et ce qu&apos;il dit.
            </SheetDescription>
          </SheetHeader>

          {/* ⚠️ The scroll belongs to this inner box, never to `SheetContent`: the ✕ is pinned against the content
              element, and the footer below must stay on screen when the keyboard is open. */}
          <div className="min-h-0 flex-1 overflow-y-auto px-4 py-5 sm:px-6">
            {loadFailed ? (
              <div role="alert" className="flex flex-wrap items-center gap-3 text-sm">
                <span>Les réglages des rappels n&apos;ont pas pu être chargés.</span>
                <Button variant="outline" size="sm" onClick={() => void load()} className="coarse:min-h-11">
                  Réessayer
                </Button>
              </div>
            ) : !base ? (
              <Loader2 className="size-5 animate-spin text-muted-foreground" aria-label="Chargement" />
            ) : (
              <div className="flex flex-col gap-6">
                <div className="flex items-center justify-between gap-4">
                  <Label htmlFor="sms-reminders-enabled" className="text-sm font-medium leading-snug">
                    Envoyer un SMS aux patients avant leur rendez-vous
                  </Label>
                  <Switch
                    id="sms-reminders-enabled"
                    checked={enabled}
                    onCheckedChange={setEnabled}
                    disabled={saving}
                    className="coarse:scale-125"
                  />
                </div>

                <fieldset className="space-y-2.5" disabled={saving}>
                  <legend className="mb-2.5 text-sm font-medium">
                    Quand l&apos;envoyer{" "}
                    {maxLeadTimes > 1 && (
                      <span className="font-normal text-muted-foreground">({maxLeadTimes} au plus)</span>
                    )}
                  </legend>
                  <div className="flex flex-wrap gap-2">
                    {base.allowedLeadTimeHours.map((hours) => {
                      const selected = leadTimes.includes(hours)
                      const atMax = !selected && leadTimes.length >= maxLeadTimes
                      return (
                        <Button
                          key={hours}
                          type="button"
                          size="sm"
                          variant={selected ? "default" : "outline"}
                          aria-pressed={selected}
                          disabled={atMax}
                          onClick={() => toggleLeadTime(hours)}
                          className="coarse:min-h-11"
                        >
                          {LEAD_TIME_LABELS[hours] ?? `${hours} h avant`}
                        </Button>
                      )
                    })}
                  </div>
                  {leadTimes.length === 0 && (
                    <p role="alert" className="text-xs text-destructive">
                      Choisissez au moins un moment d&apos;envoi.
                    </p>
                  )}
                  {leadTimes.length > 1 && (
                    <p className="text-xs text-muted-foreground">
                      {leadTimes.length} envois : chaque rendez-vous compte pour {leadTimes.length} messages.
                    </p>
                  )}
                </fieldset>

                <div className="space-y-2.5">
                  <Label htmlFor="sms-reminder-clinic-name" className="text-sm font-medium">
                    Nom du cabinet
                  </Label>
                  {/* What « chez {clinic} » says. Empty, or the cabinet's own name, saves as « use the cabinet's
                      name », so renaming the cabinet later reaches the SMS. */}
                  <Input
                    id="sms-reminder-clinic-name"
                    value={clinicName}
                    onChange={(event) => setClinicName(event.target.value)}
                    maxLength={base.smsClinicNameMaxLength}
                    placeholder={base.clinicName ?? ""}
                    disabled={saving}
                    autoComplete="organization"
                    className="md:text-sm"
                  />
                </div>

                <div className="space-y-2.5">
                  <div className="flex flex-wrap items-end justify-between gap-2">
                    <Label htmlFor="sms-reminder-message" className="text-sm font-medium">
                      Message
                    </Label>
                    {!isDefaultWording && (
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="h-auto px-1.5 py-1 text-xs coarse:min-h-11"
                        onClick={() => setMessage(base.defaultMessageTemplate)}
                        disabled={saving}
                      >
                        Message par défaut
                      </Button>
                    )}
                  </div>

                  <div className="flex flex-wrap gap-1.5" role="group" aria-label="Insérer une information">
                    {base.messageVariables.map((variable) => (
                      <Button
                        key={variable}
                        type="button"
                        variant="secondary"
                        size="sm"
                        className="h-8 px-2.5 text-xs coarse:min-h-11"
                        onClick={() => insertVariable(variable)}
                        disabled={saving}
                        aria-label={`Insérer ${VARIABLE_LABELS[variable] ?? variable}`}
                      >
                        + {VARIABLE_LABELS[variable] ?? variable}
                      </Button>
                    ))}
                  </div>

                  <Textarea
                    id="sms-reminder-message"
                    ref={textareaRef}
                    value={message}
                    onChange={(event) => setMessage(event.target.value)}
                    maxLength={max}
                    rows={4}
                    disabled={saving}
                    aria-invalid={refusal !== null}
                    aria-describedby="sms-reminder-count"
                    className="md:text-sm"
                  />

                  <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-1">
                    <p role="alert" className={cn("min-w-0 flex-1 text-xs", refusal ? "text-destructive" : "sr-only")}>
                      {refusal ?? ""}
                    </p>
                    <p
                      id="sms-reminder-count"
                      className={cn(
                        "ms-auto shrink-0 font-mono text-xs tabular-nums",
                        overLimit ? "text-destructive" : "text-muted-foreground",
                      )}
                    >
                      {preview
                        ? `${preview.usedLength} / ${preview.maxLength} caractères${overLimit ? "" : " · 1 SMS"}`
                        : `… / ${max} caractères`}
                    </p>
                  </div>
                </div>

                {/* `patient-replies`: the link to confirm, announce a retard or ask to cancel. The phone below shows
                    its line, so the switch needs no sentence of its own. */}
                {preview?.replyLinkOffered && (
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between gap-4">
                      <Label htmlFor="sms-reminder-reply-link" className="text-sm font-medium leading-snug">
                        Lien pour répondre : confirmer, retard, annuler
                      </Label>
                      <Switch
                        id="sms-reminder-reply-link"
                        checked={replyLink}
                        onCheckedChange={setReplyLink}
                        disabled={saving}
                        className="coarse:scale-125"
                      />
                    </div>
                    {replyLink && !preview.replyLinkFits && (
                      <p className="text-xs text-warning-ink">
                        Avec un nom ou un acte long, le SMS partira sans le lien.
                      </p>
                    )}
                  </div>
                )}

                {/* Drawn as a phone screen: the one thing checked here is « does it read right on a phone ». */}
                <div className="space-y-2.5">
                  <p className="text-sm font-medium" id="sms-reminder-preview-label">
                    Ce que reçoit le patient
                  </p>
                  <div className="mx-auto w-full max-w-72 rounded-[1.75rem] border-[6px] border-foreground/85 bg-muted/40 px-3.5 pt-4 pb-6">
                    <p className="mb-2.5 text-center text-2xs text-muted-foreground">SMS · maintenant</p>
                    <div
                      role="status"
                      aria-labelledby="sms-reminder-preview-label"
                      className="rounded-2xl rounded-es-sm bg-card px-3.5 py-2.5 text-sm leading-relaxed whitespace-pre-line break-words shadow-xs"
                    >
                      {previewFailed && !preview ? "Aperçu indisponible." : (preview?.text ?? "…")}
                    </div>
                  </div>
                </div>

                <FormErrorBanner
                  message={conflict.error}
                  action={conflict.isConflict ? { label: "Recharger", onClick: () => void load() } : undefined}
                />
              </div>
            )}
          </div>

          <SheetFooter className="flex-row justify-end gap-2 border-t">
            <Button
              type="button"
              variant="outline"
              onClick={() => guard.onOpenChange(false)}
              disabled={saving}
              className="coarse:min-h-11"
            >
              Annuler
            </Button>
            <Button
              type="button"
              onClick={() => void save()}
              disabled={!base || saving || refusal !== null || leadTimes.length === 0}
              className="coarse:min-h-11"
            >
              {saving && <Loader2 className="size-4 animate-spin" aria-hidden="true" />}
              Enregistrer
            </Button>
          </SheetFooter>
        </SheetContent>
      </Sheet>
      <DiscardChangesDialog guard={guard} />
    </>
  )
}
