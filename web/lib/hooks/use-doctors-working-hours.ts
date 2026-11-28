"use client"

import { useCallback, useEffect, useState } from "react"
import { doctorsApi } from "@/lib/api/doctors"
import { RealtimeResource } from "@/lib/realtime/clinic-hub"
import { useClinicRealtime } from "@/lib/realtime/use-clinic-realtime"
import type { WorkingDay } from "@/lib/working-hours"

/**
 * Each listed dentist's own working hours — `null` where they have none of their own (the clinic's apply) or the
 * read failed, which is the same fallback: a dashboard figure must never blank over a best-effort read.
 * Nothing is read for an empty list, so a one-dentist cabinet pays for none of it.
 */
export function useDoctorsWorkingHours(doctorIds: readonly string[]): ReadonlyMap<string, WorkingDay[] | null> {
  const key = [...doctorIds].sort().join(",")
  const [hours, setHours] = useState<ReadonlyMap<string, WorkingDay[] | null>>(() => new Map())
  const [generation, setGeneration] = useState(0)

  useEffect(() => {
    const ids = key ? key.split(",") : []
    if (ids.length === 0) {
      setHours(new Map())
      return
    }
    let cancelled = false
    Promise.allSettled(ids.map((id) => doctorsApi.getWorkingHours(id))).then((results) => {
      if (cancelled) return
      setHours(
        new Map(
          ids.map((id, i) => {
            const result = results[i]
            return [id, result.status === "fulfilled" && result.value.length > 0 ? result.value : null]
          }),
        ),
      )
    })
    return () => {
      cancelled = true
    }
  }, [key, generation])

  const reload = useCallback(() => setGeneration((g) => g + 1), [])
  useClinicRealtime(RealtimeResource.Doctors, reload)

  return hours
}
