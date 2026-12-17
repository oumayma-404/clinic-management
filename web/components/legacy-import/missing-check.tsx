"use client"

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react"
import { FolderOpen, Loader2 } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Label } from "@/components/ui/label"
import { LoadFailureNotice } from "@/components/ui/load-failure"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import type { UploadPolicy } from "@/lib/api/upload-policy"
import { refuseInDemo } from "@/lib/demo/refuse-in-demo"
import { getErrorMessage, showErrorToast } from "@/lib/errors"
import { quoteFr } from "@/lib/format"
import { runCheck, sameStatus, type CheckedDossier, type CheckProgress, type CheckResult, type PatientRef } from "@/lib/legacy-import/check"
import { CLOSE_NAME_SCORE, nameScore } from "@/lib/legacy-import/match"
import { withoutNumber } from "@/lib/legacy-import/parse-record"
import {
  applyDecisions,
  attachmentFolders,
  buildPlan,
  dossierUnits,
  type ImportPlan,
  type PlanDecision,
  type PlanProgress,
} from "@/lib/legacy-import/plan"
import { splitDossier, type RadioFolder } from "@/lib/legacy-import/split"

/**
 * « Vérifier ce qui manque » — the old software's folder against the cabinet, in seconds, then only what is missing
 * goes through the import. Nothing is written by the check itself; every write (« Préparer l'import », « Séparer »)
 * re-runs it first and refuses when the answer changed since it was shown.
 */

type Choice = { do: "create" } | { do: "send" } | { do: "attach"; patientId: string } | { do: "skip" } | { do: "same" }

/** What a row starts at: work that is certain is ticked, anything a person must judge waits for them. */
function defaultChoice(d: CheckedDossier): Choice | undefined {
  if (d.status.kind === "missing") return { do: "create" }
  if (d.status.kind === "pdf-missing") return { do: "send" }
  return undefined
}

const TO_DO = new Set(["missing", "pdf-missing"])
const TO_CHECK = new Set(["namesake", "shared", "attached"])
const FOR_INFO = new Set(["created-twice", "pdf-on-two"])

export function MissingCheck({
  records,
  attachments,
  onPickAttachments,
  policy,
  isDemo,
  onImport,
  onClose,
}: {
  records: File[]
  attachments: File[]
  onPickAttachments: (files: File[]) => void
  policy: UploadPolicy | null
  isDemo: boolean | null
  onImport: (plan: ImportPlan) => void
  onClose: () => void
}) {
  const [result, setResult] = useState<CheckResult | null>(null)
  const [progress, setProgress] = useState<CheckProgress | null>(null)
  const [failure, setFailure] = useState<string | null>(null)
  const [choices, setChoices] = useState<Record<string, Choice | undefined>>({})
  const [notice, setNotice] = useState<string | null>(null)
  const [preparing, setPreparing] = useState<PlanProgress | null>(null)
  const [splitting, setSplitting] = useState<CheckedDossier | null>(null)
  const run = useRef(0)
  const startedAt = useRef(0)
  const [took, setTook] = useState<number | null>(null)

  /** One check; an older one finishing late is ignored. Never a partial result: a failure leaves the last one shown. */
  const check = useCallback(async (): Promise<CheckResult | null> => {
    const mine = ++run.current
    setFailure(null)
    startedAt.current = performance.now()
    setProgress({ stage: "reading" })
    try {
      const next = await runCheck(records, undefined, (p) => mine === run.current && setProgress(p))
      if (mine !== run.current) return null
      setResult(next)
      setTook(Math.round((performance.now() - startedAt.current) / 100) / 10)
      return next
    } catch (error) {
      if (mine === run.current) setFailure(failureSentence(error))
      return null
    } finally {
      if (mine === run.current) setProgress(null)
    }
  }, [records])

  useEffect(() => {
    void check()
  }, [check])

  // A row's choice, its default until a person sets one.
  const choiceOf = useCallback((d: CheckedDossier) => (d.unit.key in choices ? choices[d.unit.key] : defaultChoice(d)), [choices])
  const choose = useCallback((key: string, choice: Choice | undefined) => setChoices((c) => ({ ...c, [key]: choice })), [])

  const groups = useMemo(() => {
    const rows = result?.dossiers ?? []
    return {
      imported: rows.filter((d) => d.status.kind === "imported"),
      toDo: rows.filter((d) => TO_DO.has(d.status.kind)),
      toCheck: rows.filter((d) => TO_CHECK.has(d.status.kind) && choiceOf(d)?.do !== "same"),
      forInfo: rows.filter((d) => FOR_INFO.has(d.status.kind)),
      sameAnswered: rows.filter((d) => TO_CHECK.has(d.status.kind) && choiceOf(d)?.do === "same"),
    }
  }, [result, choiceOf])

  const toSend = (result?.dossiers ?? []).filter((d) => {
    const c = choiceOf(d)
    return c && (c.do === "create" || c.do === "send" || c.do === "attach")
  })

  const busy = !!progress || !!preparing

  /** Re-checks, then hands the import the chosen dossiers only — with each decision pinned, never re-guessed. */
  const prepare = async () => {
    if (refuseInDemo(isDemo)) return
    setNotice(null)
    const shown = new Map((result?.dossiers ?? []).map((d) => [d.unit.key, d]))
    const fresh = await check()
    if (!fresh) return
    const changed = toSend.filter((d) => {
      const now = fresh.dossiers.find((x) => x.unit.key === d.unit.key)
      return !now || !sameStatus(shown.get(d.unit.key)!.status, now.status)
    })
    if (changed.length) {
      setChoices((c) => {
        const next = { ...c }
        for (const d of changed) delete next[d.unit.key]
        return next
      })
      setNotice(
        `La vérification a changé pour ${changed.length} dossier${changed.length > 1 ? "s" : ""} depuis l'affichage : relisez-${changed.length > 1 ? "les" : "le"} avant d'importer.`,
      )
      return
    }
    const decisions = new Map<string, PlanDecision>()
    for (const d of toSend) {
      const c = choiceOf(d)!
      if (c.do === "create") {
        const namesake = d.status.kind === "namesake" ? d.status.candidates[0] : undefined
        decisions.set(d.unit.key, { kind: "create", namesake: namesake ? { id: namesake.id, label: namesake.label } : null })
      } else if (c.do === "send" && d.status.kind === "pdf-missing") {
        decisions.set(d.unit.key, { kind: "attach", patient: { id: d.status.patient.id, label: d.status.patient.label } })
      } else if (c.do === "attach" && d.status.kind === "namesake") {
        const target = d.status.candidates.find((p) => p.id === c.patientId)
        if (target) decisions.set(d.unit.key, { kind: "attach", patient: { id: target.id, label: target.label } })
      }
    }
    const files = toSend.flatMap((d) => (d.unit.record ? [d.unit.record, ...d.unit.others] : d.unit.others))
    setPreparing({ done: 0, total: 0 })
    try {
      onImport(applyDecisions(await buildPlan(files, [], policy, setPreparing), decisions))
    } catch (error) {
      showErrorToast(error)
    } finally {
      setPreparing(null)
    }
  }

  const imported = groups.imported
  const how = (h: string) => imported.filter((d) => d.status.kind === "imported" && d.status.how === h).length
  const archived = imported.filter((d) => d.status.kind === "imported" && d.status.patient.archived).length

  return (
    <div className="space-y-6">
      {failure && (
        <LoadFailureNotice
          message={failure}
          detail={result ? "Le résultat affiché est celui de la vérification précédente." : "Rien n'a été écrit."}
          onRetry={busy ? undefined : () => void check()}
        />
      )}

      {!result && !failure && (
        <p className="flex items-center gap-2 text-sm text-muted-foreground" role="status">
          <Loader2 className="size-4 animate-spin" aria-hidden="true" />
          {progressSentence(progress)}
        </p>
      )}

      {result && (
        <>
          <ul className="grid gap-px overflow-hidden rounded-lg border bg-border sm:grid-cols-2 xl:grid-cols-4">
            <Figure label="Déjà importés" value={imported.length} />
            <Figure label="À importer" value={groups.toDo.length} />
            <Figure label="À vérifier" value={groups.toCheck.length} />
            <Figure label="Pour information" value={groups.forInfo.length} />
          </ul>

          <div className="space-y-1 text-sm">
            <p className="text-muted-foreground">
              {result.dossiers.length} dossier{result.dossiers.length > 1 ? "s" : ""} dans ce dossier · {result.importedInCabinet}{" "}
              patient{result.importedInCabinet > 1 ? "s" : ""} importé{result.importedInCabinet > 1 ? "s" : ""} dans le cabinet
              {took !== null && ` · vérifié en ${String(took).replace(".", ",")} s`}
            </p>
            {result.absentFromFolder > 0 && (
              <p className="text-warning-ink">
                {result.absentFromFolder} patient{result.absentFromFolder > 1 ? "s" : ""} importé{result.absentFromFolder > 1 ? "s" : ""} n&apos;
                {result.absentFromFolder > 1 ? "ont" : "a"} pas de dossier ici : ce dossier est peut-être incomplet, ou ce n&apos;est pas le bon.
              </p>
            )}
            {(how("renamed") + how("newer-pdf") + how("attached") + archived > 0) && (
              <p className="text-muted-foreground">
                Parmi les importés :{" "}
                {[
                  archived && `${archived} archivé${archived > 1 ? "s" : ""}`,
                  how("renamed") && `${how("renamed")} PDF renommé${how("renamed") > 1 ? "s" : ""} dans le logiciel`,
                  how("newer-pdf") && `${how("newer-pdf")} PDF différent${how("newer-pdf") > 1 ? "s" : ""} de celui importé`,
                  how("attached") && `${how("attached")} rattaché${how("attached") > 1 ? "s" : ""} à une fiche existante (même date de naissance)`,
                ]
                  .filter(Boolean)
                  .join(" · ")}
                .
              </p>
            )}
          </div>

          {notice && (
            <p className="rounded-md border border-warning bg-warning-wash p-3 text-sm text-warning-ink" role="alert">
              {notice}
            </p>
          )}

          {groups.toDo.length + groups.toCheck.length + groups.forInfo.length === 0 && (
            <p className="rounded-md border bg-card p-4 text-sm" role="status">
              Tous les dossiers de ce dossier sont dans le cabinet. Rien ne manque.
            </p>
          )}

          <Section id="mc-todo" title="À importer" rows={groups.toDo}>
            {(d) => <ToDoRow key={d.unit.key} dossier={d} choice={choiceOf(d)} onChoose={choose} disabled={busy} />}
          </Section>

          <Section id="mc-check" title="À vérifier" rows={groups.toCheck}>
            {(d) => (
              <CheckRow
                key={d.unit.key}
                dossier={d}
                choice={choiceOf(d)}
                onChoose={choose}
                onSplit={() => {
                  if (refuseInDemo(isDemo)) return
                  setSplitting(d)
                }}
                disabled={busy}
              />
            )}
          </Section>

          <Section id="mc-info" title="Pour information" rows={groups.forInfo}>
            {(d) => <InfoRow key={d.unit.key} dossier={d} />}
          </Section>

          {groups.sameAnswered.length > 0 && (
            <p className="text-sm text-muted-foreground">
              {groups.sameAnswered.length} dossier{groups.sameAnswered.length > 1 ? "s" : ""} confirmé{groups.sameAnswered.length > 1 ? "s" : ""} « même personne » : rien à faire.
            </p>
          )}

          <div className="sticky -bottom-4 z-20 -mx-4 -mb-4 border-t border-border bg-card/95 px-4 py-3 backdrop-blur-sm md:-bottom-6 md:-mx-6 md:-mb-6 md:px-6">
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
              <p className="min-w-0 text-sm" role="status">
                {preparing
                  ? preparing.total
                    ? `Lecture des dossiers choisis… ${preparing.done} sur ${preparing.total}`
                    : "Nouvelle vérification avant l'import…"
                  : progress
                    ? progressSentence(progress)
                    : failure
                      ? (
                          // Said HERE too: « Revérifier » is pressed in this footer, and the notice at the top of a long
                          // list is out of view — the old result would read as a fresh one (QA run 2, F-3).
                          <span className="font-medium text-destructive">
                            La vérification n&apos;a pas abouti{result ? " : le résultat affiché est celui d'avant" : ""}.
                          </span>
                        )
                      : toSend.length
                      ? `${toSend.length} dossier${toSend.length > 1 ? "s" : ""} à importer.`
                      : "Rien à importer pour l'instant."}
              </p>
              <div className="flex flex-wrap gap-2">
                <Button type="button" variant="outline" className="coarse:min-h-11" disabled={busy} onClick={onClose}>
                  Changer de dossiers
                </Button>
                <Button type="button" variant="outline" className="coarse:min-h-11" disabled={busy} onClick={() => void check()}>
                  Revérifier
                </Button>
                <Button
                  type="button"
                  className="gap-2 coarse:min-h-11"
                  disabled={busy || toSend.length === 0}
                  onClick={() => void prepare()}
                >
                  {preparing && <Loader2 className="size-4 animate-spin" aria-hidden="true" />}
                  Préparer l&apos;import
                </Button>
              </div>
            </div>
          </div>
        </>
      )}

      {splitting && (
        <SplitDialog
          dossier={splitting}
          records={records}
          attachments={attachments}
          onPickAttachments={onPickAttachments}
          policy={policy}
          recheck={check}
          onDone={() => {
            setSplitting(null)
            void check()
          }}
          onCancel={() => setSplitting(null)}
        />
      )}
    </div>
  )
}

/** « 07/08/1988 » from « 1988-08-07 » — a calendar day, never through a `Date`. */
const frenchDay = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`

function failureSentence(error: unknown): string {
  const message = getErrorMessage(error)
  return `La vérification n'a pas abouti : ${message.charAt(0).toLowerCase()}${message.slice(1)}`
}

function progressSentence(p: CheckProgress | null): string {
  if (p?.pausedFor) return `Connexion perdue : nouvel essai dans ${p.pausedFor} s.`
  if (p?.stage === "births") return "Lecture des dates de naissance de quelques dossiers…"
  return "Vérification en cours…"
}

function Figure({ label, value }: { label: string; value: number }) {
  return (
    <li className="space-y-0.5 bg-card p-3">
      <p className="text-sm text-muted-foreground">{label}</p>
      <p className="text-2xl font-semibold tabular-nums">{value}</p>
    </li>
  )
}

function Section({
  id,
  title,
  rows,
  children,
}: {
  id: string
  title: string
  rows: CheckedDossier[]
  children: (d: CheckedDossier) => ReactNode
}) {
  if (!rows.length) return null
  return (
    <section className="space-y-3" aria-labelledby={id}>
      <h2 id={id} className="text-base font-semibold">
        {title} <span className="text-sm font-normal text-muted-foreground">({rows.length})</span>
      </h2>
      <ul className="space-y-3">{rows.map(children)}</ul>
    </section>
  )
}

function RowShell({ dossier, children }: { dossier: CheckedDossier; children: ReactNode }) {
  return (
    <li className="min-w-0 space-y-2 rounded-lg border bg-card p-3 sm:p-4">
      <p className="break-words text-sm text-muted-foreground">Dossier {quoteFr(dossier.unit.key)}</p>
      {children}
    </li>
  )
}

/** A one-of-two choice as real buttons with `aria-pressed`, grown on a coarse pointer (they sit side by side). */
function ChoiceButtons({
  options,
  value,
  onChange,
  disabled,
  label,
}: {
  options: Array<{ value: string; label: string }>
  value: string | undefined
  onChange: (v: string) => void
  disabled: boolean
  label: string
}) {
  return (
    <div className="flex flex-wrap gap-2" role="group" aria-label={label}>
      {options.map((o) => (
        <Button
          key={o.value}
          type="button"
          size="sm"
          variant={value === o.value ? "default" : "outline"}
          aria-pressed={value === o.value}
          className="h-auto min-h-8 min-w-0 shrink whitespace-normal py-1.5 text-start coarse:min-h-11"
          disabled={disabled}
          onClick={() => onChange(o.value)}
        >
          {o.label}
        </Button>
      ))}
    </div>
  )
}

function ToDoRow({
  dossier,
  choice,
  onChoose,
  disabled,
}: {
  dossier: CheckedDossier
  choice: Choice | undefined
  onChoose: (key: string, c: Choice | undefined) => void
  disabled: boolean
}) {
  const s = dossier.status
  if (s.kind === "missing") {
    return (
      <RowShell dossier={dossier}>
        <p className="font-medium">Absent du cabinet</p>
        <ChoiceButtons
          label={`Dossier ${dossier.unit.key}`}
          options={[
            { value: "create", label: "Créer le patient" },
            { value: "skip", label: "Ne pas importer" },
          ]}
          value={choice?.do}
          onChange={(v) => onChoose(dossier.unit.key, { do: v as "create" | "skip" })}
          disabled={disabled}
        />
      </RowShell>
    )
  }
  if (s.kind !== "pdf-missing") return null
  return (
    <RowShell dossier={dossier}>
      <p className="break-words font-medium">Patient créé, sans son PDF : {s.patient.label}</p>
      <ChoiceButtons
        label={`Dossier ${dossier.unit.key}`}
        options={[
          { value: "send", label: "Envoyer le PDF et l'historique" },
          { value: "skip", label: "Ne pas importer" },
        ]}
        value={choice?.do}
        onChange={(v) => onChoose(dossier.unit.key, { do: v as "send" | "skip" })}
        disabled={disabled}
      />
    </RowShell>
  )
}

function CheckRow({
  dossier,
  choice,
  onChoose,
  onSplit,
  disabled,
}: {
  dossier: CheckedDossier
  choice: Choice | undefined
  onChoose: (key: string, c: Choice | undefined) => void
  onSplit: () => void
  disabled: boolean
}) {
  const s = dossier.status
  if (s.kind === "namesake") {
    const value = choice?.do === "attach" ? `attach:${choice.patientId}` : choice?.do
    return (
      <RowShell dossier={dossier}>
        <p className="font-medium">Aucun patient ne vient de ce dossier, mais le cabinet a un nom proche.</p>
        {s.dossierBirth !== undefined && (
          <p className="text-sm text-muted-foreground">
            {s.dossierBirth ? `D'après le dossier : né(e) le ${frenchDay(s.dossierBirth)}.` : "Le dossier ne donne pas de date de naissance."}
          </p>
        )}
        <ChoiceButtons
          label={`Dossier ${dossier.unit.key}`}
          options={[
            ...s.candidates.map((p) => ({ value: `attach:${p.id}`, label: `C'est ${p.label}` })),
            { value: "create", label: "Une autre personne : créer" },
            { value: "skip", label: "Ne pas importer" },
          ]}
          value={value}
          onChange={(v) =>
            onChoose(dossier.unit.key, v.startsWith("attach:") ? { do: "attach", patientId: v.slice(7) } : { do: v as "create" | "skip" })
          }
          disabled={disabled}
        />
      </RowShell>
    )
  }
  if (s.kind !== "shared" && s.kind !== "attached") return null
  return (
    <RowShell dossier={dossier}>
      <p className="break-words font-medium">
        {s.kind === "shared"
          ? `Son PDF est sur la fiche de ${s.patient.label}${s.ownerDossier ? `, qui vient du dossier ${s.ownerDossier}` : ""}.`
          : `Son PDF est sur ${s.patient.label}, une fiche créée à la main : la date de naissance ne permet pas de confirmer.`}
      </p>
      <p className="text-sm text-muted-foreground">Même personne, ou deux patients que l&apos;import a réunis ?</p>
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          size="sm"
          variant="outline"
          className="h-auto min-h-8 min-w-0 shrink whitespace-normal py-1.5 text-start coarse:min-h-11"
          disabled={disabled}
          onClick={() => onChoose(dossier.unit.key, { do: "same" })}
        >
          Même personne
        </Button>
        <Button type="button" size="sm" className="h-auto min-h-8 min-w-0 shrink whitespace-normal py-1.5 text-start coarse:min-h-11" disabled={disabled} onClick={onSplit}>
          Deux patients : séparer…
        </Button>
      </div>
    </RowShell>
  )
}

function InfoRow({ dossier }: { dossier: CheckedDossier }) {
  const s = dossier.status
  if (s.kind !== "created-twice" && s.kind !== "pdf-on-two") return null
  const people = s.patients.map((p) => p.label).join(" · ")
  return (
    <RowShell dossier={dossier}>
      <p className="break-words">
        {s.kind === "created-twice"
          ? `Créé ${s.patients.length} fois : ${people}. À corriger à la main (garder une fiche).`
          : `Son PDF est sur ${s.patients.length} fiches : ${people}.`}
      </p>
    </RowShell>
  )
}

function SplitDialog({
  dossier,
  records,
  attachments,
  onPickAttachments,
  policy,
  recheck,
  onDone,
  onCancel,
}: {
  dossier: CheckedDossier
  records: File[]
  attachments: File[]
  onPickAttachments: (files: File[]) => void
  policy: UploadPolicy | null
  recheck: () => Promise<CheckResult | null>
  onDone: () => void
  onCancel: () => void
}) {
  const from = (dossier.status.kind === "shared" || dossier.status.kind === "attached" ? dossier.status.patient : null) as PatientRef
  const [step, setStep] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [owners, setOwners] = useState<Record<string, "keep" | "new" | "none">>({})
  const picker = useRef<HTMLInputElement>(null)
  const controller = useRef<AbortController | null>(null)

  // The radios folders that could be either person's: those whose name is close to this dossier's.
  const folders: RadioFolder[] = useMemo(() => {
    const name = withoutNumber(dossier.unit.key)
    return [...attachmentFolders(attachments).byFolder]
      .filter(([folder]) => nameScore(folder, name) >= CLOSE_NAME_SCORE)
      .map(([folder, files]) => ({ name: folder, files }))
      .sort((a, b) => a.name.localeCompare(b.name))
  }, [attachments, dossier.unit.key])

  const running = step !== null

  const start = async () => {
    setError(null)
    const abort = new AbortController()
    controller.current = abort
    try {
      setStep("Nouvelle vérification…")
      const fresh = await recheck()
      const now = fresh?.dossiers.find((d) => d.unit.key === dossier.unit.key)
      if (!fresh || !now || !sameStatus(now.status, dossier.status)) {
        setError(fresh ? "Ce dossier a changé depuis l'affichage : fermez et relisez-le." : "Vérification impossible : rien n'a été écrit.")
        return
      }
      const result = await splitDossier({
        dossier: now,
        from,
        folderUnits: dossierUnits(records),
        radiosToNew: folders.filter((f) => owners[f.name] === "new"),
        radiosToFrom: folders.filter((f) => (owners[f.name] ?? "keep") === "keep"),
        policy,
        signal: abort.signal,
        onStep: setStep,
      })
      toast.success(
        `Dossier séparé : nouveau patient créé · PDF ${result.pdfMoved ? "déplacé" : "déjà en place"} · ${result.historyMoved + result.historyAdded} ligne${result.historyMoved + result.historyAdded > 1 ? "s" : ""} d'historique · ${result.radiosMoved} radio${result.radiosMoved > 1 ? "s" : ""}.`,
      )
      if (result.radiosNotFound > 0) {
        toast.message(
          `${result.radiosNotFound} radio${result.radiosNotFound > 1 ? "s" : ""} de ce patient ne sont dans aucune fiche : importez-les avec « Radios et photos ».`,
        )
      }
      onDone()
    } catch (e) {
      setError(`${getErrorMessage(e)} Rien n'est perdu : « Séparer » reprend où il s'est arrêté.`)
    } finally {
      controller.current = null
      setStep(null)
    }
  }

  return (
    <Dialog open onOpenChange={(open) => !open && !running && onCancel()}>
      <DialogContent mobile="sheet" className="md:max-w-lg">
        <DialogHeader>
          <DialogTitle>Séparer le dossier {quoteFr(dossier.unit.key)}</DialogTitle>
          <DialogDescription>De la fiche de {from.label}</DialogDescription>
        </DialogHeader>
        <DialogBody className="space-y-4 text-sm">
          <ul className="list-disc space-y-1 ps-5">
            <li>Un nouveau patient est créé depuis ce dossier.</li>
            <li>Son PDF et son historique quittent la fiche de {from.label}.</li>
            <li>Ce que le dossier de {from.label} contient aussi reste sur sa fiche.</li>
          </ul>

          <div className="space-y-2">
            <p className="font-medium">Radios et photos</p>
            {attachments.length === 0 ? (
              <div className="space-y-2">
                <p className="text-muted-foreground">Pour déplacer aussi ses radios, choisissez le dossier des radios.</p>
                <Button type="button" variant="outline" className="gap-2 coarse:min-h-11" disabled={running} onClick={() => picker.current?.click()}>
                  <FolderOpen className="size-4" aria-hidden="true" />
                  Choisir le dossier des radios
                </Button>
                <input
                  ref={picker}
                  type="file"
                  multiple
                  className="sr-only"
                  tabIndex={-1}
                  aria-hidden="true"
                  {...{ webkitdirectory: "" }}
                  onChange={(event) => {
                    const picked = Array.from(event.currentTarget.files ?? [])
                    event.currentTarget.value = ""
                    if (picked.length) onPickAttachments(picked)
                  }}
                />
              </div>
            ) : folders.length === 0 ? (
              <p className="text-muted-foreground">Aucun dossier de radios ne porte un nom proche.</p>
            ) : (
              <ul className="space-y-3">
                {folders.map((f, i) => (
                  <li key={f.name} className="space-y-1">
                    <Label htmlFor={`split-radio-${i}`} className="break-words">
                      {quoteFr(f.name)} · {f.files.length} fichier{f.files.length > 1 ? "s" : ""}
                    </Label>
                    <Select
                      value={owners[f.name] ?? "keep"}
                      onValueChange={(v) => setOwners((o) => ({ ...o, [f.name]: v as "keep" | "new" | "none" }))}
                      disabled={running}
                    >
                      <SelectTrigger id={`split-radio-${i}`} className="w-full">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="keep">Reste à {from.name}</SelectItem>
                        <SelectItem value="new">Au nouveau patient</SelectItem>
                        <SelectItem value="none">Ni l&apos;un ni l&apos;autre</SelectItem>
                      </SelectContent>
                    </Select>
                  </li>
                ))}
              </ul>
            )}
          </div>

          {step && (
            <p className="flex items-center gap-2" role="status">
              <Loader2 className="size-4 animate-spin" aria-hidden="true" />
              {step}
            </p>
          )}
          {error && (
            <p className="text-destructive" role="alert">
              {error}
            </p>
          )}
        </DialogBody>
        <DialogFooter>
          <Button type="button" variant="outline" className="coarse:min-h-11" disabled={running} onClick={onCancel}>
            Annuler
          </Button>
          <Button type="button" className="gap-2 coarse:min-h-11" disabled={running} onClick={() => void start()}>
            {running && <Loader2 className="size-4 animate-spin" aria-hidden="true" />}
            Séparer
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
