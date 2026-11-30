"use client"
import { isClinicMember } from "@/lib/auth/can"

import { useState } from "react"
import { useRouter } from "next/navigation"
import { AppShell } from "@/components/app-shell"
import { ClinicGuard } from "@/components/clinic-guard"
import { MedicationCatalogTable } from "@/components/medication-catalog-table"
import { MedicationFormModal } from "@/components/medication-form-modal"
import { PageHeader } from "@/components/ui/page-header"
import { AppLoader } from "@/components/ui/app-loader"
import { useSession } from "@/lib/auth/session"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Lock, ArrowLeft } from "lucide-react"
import type { MedicationDto } from "@/lib/api/types"
import { useClinicRealtime } from "@/lib/realtime/use-clinic-realtime"
import { RealtimeResource } from "@/lib/realtime/clinic-hub"

export default function MedicationsPage() {
  const { user, isLoading } = useSession()
  const router = useRouter()
  const canEdit = isClinicMember(user?.role)

  const [modalOpen, setModalOpen] = useState(false)
  const [editingMedication, setEditingMedication] = useState<MedicationDto | null>(null)
  const [refreshKey, setRefreshKey] = useState(0)

  const handleAdd = () => {
    setEditingMedication(null)
    setModalOpen(true)
  }

  const handleEdit = (medication: MedicationDto) => {
    setEditingMedication(medication)
    setModalOpen(true)
  }

  const handleSuccess = () => setRefreshKey((prev) => prev + 1)

  // Real-time: refetch when a catalog edit is broadcast (own clinic's session; global data).
  useClinicRealtime(RealtimeResource.Medications, handleSuccess)

  return (
    <ClinicGuard>
      {/*
        The admin view uses the shell's own `max-w-7xl` + gutter now; it used to pass `width="none"` and then
        re-declare `mx-auto max-w-7xl` inside. `width="none"` survives for the refusal card alone, whose
        `min-h-full` centring resolves against `<main>` and collapses under an auto-height wrapper.
      */}
      <AppShell width={canEdit ? "7xl" : "none"} gutter={canEdit} contentClassName={canEdit ? "space-y-6" : undefined}>
        {isLoading ? (
          <AppLoader />
        ) : canEdit ? (
          <>
            {/* The route had no page title at all. No `zone` prop — derived from the route. */}
            <PageHeader
              title="Médicaments"
              subtitle="Le catalogue qui alimente le sélecteur de l'ordonnance : nom commercial, forme, dosage et molécules."
            />
            <MedicationCatalogTable
              onEdit={handleEdit}
              onAdd={handleAdd}
              onChanged={handleSuccess}
              reloadToken={refreshKey}
            />
          </>
        ) : (
          // The medication catalog management screen is only reachable by an admin.
          <div className="flex min-h-full items-center justify-center p-6">
            <Card className="w-full max-w-md">
              <CardHeader className="space-y-3 text-center">
                {/* Tokens, not `red-*` literals — and no hand-maintained `dark:` twin, since
                    `--destructive-wash` / `--destructive` already carry both themes. */}
                <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-destructive-wash">
                  <Lock className="h-7 w-7 text-destructive" />
                </div>
                <CardTitle>Réservé aux administrateurs</CardTitle>
                <CardDescription>
                  La gestion du catalogue des médicaments est réservée aux administrateurs du cabinet.
                </CardDescription>
              </CardHeader>
              <CardContent>
                <Button variant="outline" className="w-full gap-2" onClick={() => router.push("/")}>
                  <ArrowLeft className="h-4 w-4" />
                  Retour au tableau de bord
                </Button>
              </CardContent>
            </Card>
          </div>
        )}

        <MedicationFormModal
          open={modalOpen}
          onOpenChange={setModalOpen}
          editingMedication={editingMedication}
          onSuccess={handleSuccess}
        />
      </AppShell>
    </ClinicGuard>
  )
}
