"use client"

import { useEffect, useState } from "react"
import { toast } from "sonner"
import { SaisieLibreSheet } from "@/components/record/saisie-libre-sheet"
import { appointmentsApi } from "@/lib/api/appointments"
import { dentalRecordsApi } from "@/lib/api/dental-records"
import { treatmentPlansApi } from "@/lib/api/treatment-plans"
import type { AppointmentDto, DentalRecordDto, TreatmentPlanDto, VisitToCloseDto } from "@/lib/api/types"
import { showErrorToast } from "@/lib/errors"
import { isTreatmentStepVisit } from "@/lib/visits/undocumented-visits"

interface Loaded {
  visit: AppointmentDto
  records: DentalRecordDto[]
  plans: TreatmentPlanDto[]
}

/**
 * « Saisie libre » opened ON the worklist (« À clôturer »), so the row leaves the list on save and the secretary
 * keeps her place. Reads the patient's visit, records and treatments the sheet needs, then hands over.
 */
export function SaisieLibreForVisit({
  visit,
  onClose,
  onSaved,
}: {
  /** The row pressed; null closes. */
  visit: VisitToCloseDto | null
  onClose: () => void
  onSaved: () => void
}) {
  const [loaded, setLoaded] = useState<Loaded | null>(null)

  useEffect(() => {
    setLoaded(null)
    if (!visit?.patientId) return
    let cancelled = false
    const patientId = visit.patientId
    Promise.all([
      appointmentsApi.get(visit.appointmentId),
      dentalRecordsApi.list(patientId),
      treatmentPlansApi.list({ patientId }),
    ])
      .then(([appointment, records, plans]) => {
        if (cancelled) return
        if (isTreatmentStepVisit(appointment)) {
          toast.error("Ce rendez-vous est une séance d'un traitement : remplissez sa fiche de soins.")
          onClose()
          return
        }
        setLoaded({ visit: appointment, records, plans })
      })
      .catch((err) => {
        if (cancelled) return
        showErrorToast(err, "Impossible d'ouvrir la saisie libre.")
        onClose()
      })
    return () => {
      cancelled = true
    }
  }, [visit?.appointmentId, visit?.patientId])

  if (!visit?.patientId || !loaded) return null

  return (
    <SaisieLibreSheet
      open
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
      patientId={visit.patientId}
      patientName={visit.patientName}
      record={null}
      appointmentId={visit.appointmentId}
      appointments={[loaded.visit]}
      records={loaded.records}
      treatmentPlans={loaded.plans}
      onSuccess={onSaved}
    />
  )
}
