"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import { appointmentsApi } from "@/lib/api/appointments"
import type { FreeDayDto } from "@/lib/api/types"

export interface FreeSlotsState {
  /** Null until read, and after a failed read — never an empty list standing in for « je n'ai pas pu lire ». */
  days: FreeDayDto[] | null
  loading: boolean
  failed: boolean
  reload: () => void
}

/**
 * Where a visit can move to, from the server's free-slot read (the save's own rules). `from` is a clinic-local
 * `YYYY-MM-DD` (default: the clinic's today). Read on open and on a window change only: the save re-checks anyway,
 * and a grid refreshed by every minute-job broadcast would move under the user's finger.
 */
export function useFreeSlots(appointmentId: string | null, from?: string): FreeSlotsState {
  const [days, setDays] = useState<FreeDayDto[] | null>(null)
  const [loading, setLoading] = useState(Boolean(appointmentId))
  const [failed, setFailed] = useState(false)
  const sequence = useRef(0)

  const reload = useCallback(() => {
    const ticket = ++sequence.current
    if (!appointmentId) {
      setDays(null)
      setLoading(false)
      setFailed(false)
      return
    }
    setLoading(true)
    setFailed(false)
    appointmentsApi
      .freeSlots(appointmentId, from ? { from } : undefined)
      .then((response) => {
        if (ticket === sequence.current) setDays(response.days)
      })
      .catch(() => {
        if (ticket !== sequence.current) return
        setDays(null)
        setFailed(true)
      })
      .finally(() => {
        if (ticket === sequence.current) setLoading(false)
      })
  }, [appointmentId, from])

  useEffect(() => {
    reload()
  }, [reload])

  return { days, loading, failed, reload }
}

/**
 * Free starts for a visit NOT booked yet — the booking dialog's strip (`lab-order-fitting-booking`). Keyed on the
 * dialog's own practitioner and length, so changing either re-reads. `enabled: false` reads nothing and holds
 * nothing (a dialog opened on an agenda click already chose its time).
 */
export function useBookingFreeSlots(args: {
  doctorId?: string
  durationMinutes: number
  from?: string
  enabled: boolean
}): FreeSlotsState {
  const { doctorId, durationMinutes, from, enabled } = args
  const [days, setDays] = useState<FreeDayDto[] | null>(null)
  const [loading, setLoading] = useState(enabled)
  const [failed, setFailed] = useState(false)
  const sequence = useRef(0)
  const valid = enabled && durationMinutes >= 5 && durationMinutes <= 480

  const reload = useCallback(() => {
    const ticket = ++sequence.current
    if (!valid) {
      setDays(null)
      setLoading(false)
      setFailed(false)
      return
    }
    setLoading(true)
    setFailed(false)
    appointmentsApi
      .freeSlotsForBooking({ durationMinutes, doctorId: doctorId || undefined, from })
      .then((response) => {
        if (ticket === sequence.current) setDays(response.days)
      })
      .catch(() => {
        if (ticket !== sequence.current) return
        setDays(null)
        setFailed(true)
      })
      .finally(() => {
        if (ticket === sequence.current) setLoading(false)
      })
  }, [valid, durationMinutes, doctorId, from])

  // Debounced: typing « 45 » in the duration passes through « 4 », and every act ticked changes the sum.
  useEffect(() => {
    const timer = setTimeout(reload, 250)
    return () => clearTimeout(timer)
  }, [reload])

  return { days, loading, failed, reload }
}
