"use client"

import Link from "next/link"
import { useEffect, useState } from "react"
import { FlaskConical } from "lucide-react"
import { toast } from "sonner"
import { labOrderStatusLabel, labOrdersApi } from "@/lib/api/lab-orders"
import type { AppointmentLabOrderDto } from "@/lib/api/types"
import { showErrorToast } from "@/lib/errors"
import { cn } from "@/lib/utils"

interface AppointmentLabOrdersProps {
  /** The visit's « RDV de pose » bons — `AppointmentDto.labOrders`. */
  orders: AppointmentLabOrderDto[] | undefined
  /** The visit has started, so the prothèse can have been fitted at it. */
  started: boolean
  /** The search the link lands on: the patient finds their bons on « Laboratoire », a work name finds everyone's. */
  patientName?: string | null
}

/**
 * « Prothèse : Couronne · dent 14 (Reçu) » — the bons this visit is the pose of, in the RDV window.
 *
 * <p>One line per bon, linking to it on « Laboratoire ». « Marquer posé » appears once the visit has started and
 * the work is back (`Received` is the only stage `Fitted` may follow): « Posé » stays a human answer (D4), and
 * the chair is where it is known.</p>
 *
 * <p>A posé marked here is kept locally so the line updates at once; the lab screen hears it through its own
 * realtime key.</p>
 */
export function AppointmentLabOrders({ orders, started, patientName }: AppointmentLabOrdersProps) {
  const [fitted, setFitted] = useState<Set<string>>(() => new Set())
  const [busyId, setBusyId] = useState<string | null>(null)

  // Another visit, or a re-read of this one: the server's statuses are the truth again.
  useEffect(() => {
    setFitted(new Set())
  }, [orders])

  if (!orders || orders.length === 0) return null

  const markFitted = async (order: AppointmentLabOrderDto) => {
    try {
      setBusyId(order.id)
      await labOrdersApi.updateStatus(order.id, "Fitted")
      setFitted((prev) => new Set(prev).add(order.id))
      toast.success("Prothèse marquée posée")
    } catch (err) {
      showErrorToast(err, "Échec de la mise à jour du bon")
    } finally {
      setBusyId(null)
    }
  }

  return (
    <ul className="space-y-1">
      {orders.map((order) => {
        const status = fitted.has(order.id) ? "Fitted" : order.status
        const label = order.toothNumber
          ? `${order.workDescription} · dent ${order.toothNumber}`
          : order.workDescription
        const canMark = started && status === "Received"
        return (
          <li key={order.id} className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
            <FlaskConical className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
            <Link
              href={`/lab-orders?search=${encodeURIComponent(patientName?.trim() || order.workDescription)}`}
              className="min-w-0 flex-1 basis-48 underline-offset-4 hover:underline coarse:py-3"
            >
              <span className="text-muted-foreground">Prothèse&nbsp;:</span>&nbsp;
              <span className="font-medium">{label}</span>{" "}
              <span className="text-muted-foreground">({labOrderStatusLabel(status)})</span>
            </Link>
            {canMark && (
              <button
                type="button"
                disabled={busyId === order.id}
                onClick={() => markFitted(order)}
                aria-label={`Marquer posé : ${label}`}
                className={cn(
                  "inline-flex items-center font-semibold text-primary underline-offset-4 hover:underline coarse:min-h-11",
                  "disabled:opacity-50",
                )}
              >
                Marquer posé
              </button>
            )}
          </li>
        )
      })}
    </ul>
  )
}
