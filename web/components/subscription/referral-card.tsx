"use client"

import { useCallback, useEffect, useId, useRef, useState } from "react"
import { Check, Copy, Gift, Link2, MessageCircle } from "lucide-react"
import { toast } from "sonner"

import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { LoadFailureNotice } from "@/components/ui/load-failure"
import { statusToneClass, type StatusTone } from "@/components/ui/status-tone"
import { ApiError } from "@/lib/api/client"
import {
  subscriptionApi,
  type ReferralItemDto,
  type ReferralStatus,
  type ReferralSummaryDto,
} from "@/lib/api/subscription"
import { getErrorMessage, showErrorToast } from "@/lib/errors"
import { formatCalendarDay } from "@/lib/format"
import { normalizeReferralCode, REFERRAL_CODE_LENGTH, referralShareMessage } from "@/lib/referral"
import { EXTERNAL_LINK_REL, whatsAppShareUrl } from "@/lib/whatsapp"
import { ZONES, zoneChipClass } from "@/lib/zones"

/**
 * « Parrainage » (`clinic-referral`) — the cabinet's code, the colleagues it invited, and the remises waiting for its
 * next payment. Admin only: the page mounts it for an administrator and the endpoint refuses anyone else.
 *
 * <p>Every number on it is the server's — the 20 % and the 5 arrive on the DTO — so changing the offer is a change to
 * `ReferralRewardPolicy` alone. The remises are counted by the same fold the vendor's payment sheet reads, so the
 * figure the dentist sees here is the figure applied when the payment is recorded.</p>
 *
 * <p>A failed read is « Réessayer », never an empty card: « aucun confrère invité » and « je n'ai pas pu lire » are
 * opposite facts with the same picture.</p>
 */
export function ReferralCard() {
  const [summary, setSummary] = useState<ReferralSummaryDto | null>(null)
  const [error, setError] = useState<string | null>(null)
  const requestRef = useRef(0)

  const load = useCallback(async () => {
    const id = ++requestRef.current
    setError(null)
    try {
      const result = await subscriptionApi.referrals()
      if (requestRef.current === id) setSummary(result)
    } catch (err) {
      if (requestRef.current === id) setError(getErrorMessage(err))
    }
  }, [])

  useEffect(() => {
    void load()
    return () => {
      requestRef.current = -1
    }
  }, [load])

  return (
    <section aria-labelledby="parrainage-titre">
      <Card>
        <CardHeader className="gap-2">
          <div className="flex items-center gap-3">
            <span
              aria-hidden="true"
              className={`flex size-8 shrink-0 items-center justify-center rounded-lg ${zoneChipClass(ZONES.config)}`}
            >
              <Gift className="size-4" />
            </span>
            <CardTitle id="parrainage-titre">Parrainage</CardTitle>
          </div>
        </CardHeader>
        <CardContent className="space-y-5">
          {error && !summary ? (
            <LoadFailureNotice message="Le parrainage n'a pas pu être chargé." onRetry={() => void load()} />
          ) : !summary ? (
            <div className="space-y-3" aria-busy="true">
              <div className="h-8 w-40 animate-pulse rounded bg-muted/60" />
              <div className="h-10 w-full animate-pulse rounded bg-muted/60 sm:w-2/3" />
              <div className="h-4 w-1/2 animate-pulse rounded bg-muted/60" />
            </div>
          ) : (
            <ReferralBody summary={summary} onChanged={setSummary} />
          )}
        </CardContent>
      </Card>
    </section>
  )
}

function ReferralBody({
  summary,
  onChanged,
}: {
  summary: ReferralSummaryDto
  onChanged: (next: ReferralSummaryDto) => void
}) {
  const earned = summary.usedCount + summary.availableCount

  return (
    <>
      {summary.referredByName && (
        <p className="text-sm text-muted-foreground">
          Parrainé par <span className="font-medium text-foreground">{summary.referredByName}</span>
        </p>
      )}

      {summary.canEnterCode && <EnterCodeForm onApplied={onChanged} />}

      {summary.code && <ShareRow code={summary.code} shareUrl={summary.shareUrl} />}

      <div className="space-y-2">
        <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
          <p className="text-sm font-medium text-foreground">
            {earned} remise{earned > 1 ? "s" : ""} gagnée{earned > 1 ? "s" : ""} sur {summary.maxRewards}
          </p>
          <span className="text-sm text-muted-foreground">
            −{summary.percentPerReward} % par confrère abonné
          </span>
        </div>
        <RewardDots used={summary.usedCount} available={summary.availableCount} max={summary.maxRewards} />
        {summary.availablePercent > 0 && (
          <p role="status" className="rounded-lg bg-success-wash p-3 text-sm font-medium text-success">
            −{summary.availablePercent} % sur votre prochain paiement
          </p>
        )}
      </div>

      <div className="space-y-2">
        <h3 className="text-sm font-medium text-foreground">Confrères invités</h3>
        {summary.items.length === 0 ? (
          <p className="text-sm text-muted-foreground">Aucun confrère inscrit avec votre code pour l&apos;instant.</p>
        ) : (
          <ul className="divide-y rounded-lg border">
            {summary.items.map((item, index) => (
              <ReferralRow key={`${item.clinicName}-${item.signedUpOn}-${index}`} item={item} />
            ))}
          </ul>
        )}
      </div>
    </>
  )
}

/** The code, large, with the two ways to send it. The code alone works where no public address is configured. */
function ShareRow({ code, shareUrl }: { code: string; shareUrl: string | null }) {
  const [copied, setCopied] = useState<"code" | "link" | null>(null)
  const codeRef = useRef<HTMLSpanElement>(null)

  const copy = async (what: "code" | "link", text: string) => {
    try {
      await navigator.clipboard.writeText(text)
      setCopied(what)
      toast.success(what === "code" ? "Code copié" : "Lien copié")
      window.setTimeout(() => setCopied((current) => (current === what ? null : current)), 2000)
    } catch {
      // Some app views refuse the clipboard: select the code so a long-press copies it.
      const node = codeRef.current
      if (node) {
        const range = document.createRange()
        range.selectNodeContents(node)
        const selection = window.getSelection()
        selection?.removeAllRanges()
        selection?.addRange(range)
      }
      toast.error("Copie impossible ici : le code est sélectionné, copiez-le à la main.")
    }
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-3">
        <span className="text-sm text-muted-foreground">Votre code</span>
        <span
          ref={codeRef}
          className="rounded-lg border bg-muted/40 px-3 py-1.5 font-mono text-2xl font-semibold tracking-[0.18em] text-foreground select-all"
        >
          {code}
        </span>
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="coarse:min-h-11"
          onClick={() => void copy("code", code)}
          aria-label={`Copier le code de parrainage ${code}`}
        >
          {copied === "code" ? <Check className="size-4" aria-hidden="true" /> : <Copy className="size-4" aria-hidden="true" />}
          Copier
        </Button>
      </div>
      <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
        <Button asChild className="w-full bg-success text-white hover:bg-success/90 sm:w-auto coarse:min-h-11">
          <a href={whatsAppShareUrl(referralShareMessage(code, shareUrl))} target="_blank" rel={EXTERNAL_LINK_REL}>
            <MessageCircle className="size-4" aria-hidden="true" />
            Partager sur WhatsApp
          </a>
        </Button>
        {shareUrl && (
          <Button
            type="button"
            variant="outline"
            className="w-full sm:w-auto coarse:min-h-11"
            onClick={() => void copy("link", shareUrl)}
          >
            {copied === "link" ? <Check className="size-4" aria-hidden="true" /> : <Link2 className="size-4" aria-hidden="true" />}
            Copier le lien
          </Button>
        )}
      </div>
    </div>
  )
}

/** Five marks: spent, available, still to earn. Decoration only — the sentence above carries the count. */
function RewardDots({ used, available, max }: { used: number; available: number; max: number }) {
  return (
    <div className="flex gap-1.5" aria-hidden="true">
      {Array.from({ length: max }).map((_, i) => (
        <span
          key={i}
          className={`h-2 flex-1 rounded-full sm:max-w-12 ${
            i < used ? "bg-primary/60" : i < used + available ? "bg-success" : "bg-muted"
          }`}
        />
      ))}
    </div>
  )
}

const STATUS_TONE: Record<ReferralStatus, StatusTone> = {
  Trial: "neutral",
  Earned: "positive",
  Used: "accepted",
  BeyondLimit: "neutral",
}

function ReferralRow({ item }: { item: ReferralItemDto }) {
  // `apiGet` validates no shape, so a status added server-side ahead of this build falls back to neutral.
  const tone = STATUS_TONE[item.status] ?? "neutral"
  const label =
    item.status === "Used" && item.usedOn ? `${item.statusLabel} le ${formatCalendarDay(item.usedOn)}` : item.statusLabel

  return (
    <li className="flex flex-col gap-2 p-3 sm:flex-row sm:items-center sm:justify-between">
      <div className="min-w-0">
        <p className="font-medium text-foreground [overflow-wrap:anywhere]">{item.clinicName}</p>
        <p className="text-sm text-muted-foreground">
          {item.city ? `${item.city} · ` : ""}inscrit le {formatCalendarDay(item.signedUpOn)}
        </p>
      </div>
      <Badge variant="secondary" className={`self-start sm:self-auto ${statusToneClass(tone)}`}>
        {label}
      </Badge>
    </li>
  )
}

/** « Vous avez un code de parrainage ? » — shown only while nobody invited the cabinet and it has not paid yet. */
function EnterCodeForm({ onApplied }: { onApplied: (next: ReferralSummaryDto) => void }) {
  const inputId = useId()
  const [code, setCode] = useState("")
  const [saving, setSaving] = useState(false)
  const [refusal, setRefusal] = useState<string | null>(null)

  const normalized = normalizeReferralCode(code)

  const submit = async (event: React.FormEvent) => {
    event.preventDefault()
    if (saving || normalized.length !== REFERRAL_CODE_LENGTH) return
    setSaving(true)
    setRefusal(null)
    try {
      const next = await subscriptionApi.applyReferralCode(normalized)
      toast.success(next.referredByName ? `Parrainage enregistré : ${next.referredByName}` : "Parrainage enregistré")
      onApplied(next)
    } catch (err) {
      // A refusal with a code is a fact about the code — shown under the field. Anything else is a failed request.
      if (err instanceof ApiError && err.code?.startsWith("referral_")) setRefusal(getErrorMessage(err))
      else showErrorToast(err)
    } finally {
      setSaving(false)
    }
  }

  return (
    <form onSubmit={submit} className="space-y-2 rounded-lg border border-dashed p-3">
      <Label htmlFor={inputId}>Vous avez un code de parrainage ?</Label>
      <div className="flex flex-col gap-2 sm:flex-row">
        <Input
          id={inputId}
          value={code}
          onChange={(e) => {
            setCode(e.target.value)
            setRefusal(null)
          }}
          maxLength={12}
          autoComplete="off"
          autoCapitalize="characters"
          spellCheck={false}
          className="font-mono uppercase tracking-[0.12em] sm:max-w-48"
          aria-invalid={refusal ? true : undefined}
          aria-describedby={refusal ? `${inputId}-refus` : undefined}
        />
        <Button
          type="submit"
          variant="outline"
          className="w-full sm:w-auto coarse:min-h-11"
          disabled={saving || normalized.length !== REFERRAL_CODE_LENGTH}
        >
          Valider
        </Button>
      </div>
      {refusal && (
        <p id={`${inputId}-refus`} role="alert" className="text-sm text-destructive">
          {refusal}
        </p>
      )}
    </form>
  )
}
