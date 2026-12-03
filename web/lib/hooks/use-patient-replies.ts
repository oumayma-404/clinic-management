"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import { patientRepliesApi, type PatientReplySummaryDto } from "@/lib/api/patient-replies"
import { RealtimeResource } from "@/lib/realtime/clinic-hub"
import { useClinicRealtime } from "@/lib/realtime/use-clinic-realtime"

/** The server's own ceiling on one read; a longer window is cut there rather than refused. */
const MAX_SPAN_MS = 62 * 24 * 60 * 60 * 1000

/**
 * What patients answered for the visits starting in [from, to), keyed by appointment id (`patient-replies`).
 *
 * <p>`replies` is **null** until read and after a failure — never an empty map, which would claim that nobody
 * answered. Refreshed by a patient's answer and by « Garder » (`patientreplies`), and by any appointment change, since
 * a visit the desk cancels closes its open request.</p>
 */
export function usePatientReplies(from: Date | null, to: Date | null, enabled = true) {
  const [replies, setReplies] = useState<Map<string, PatientReplySummaryDto> | null>(null)
  const [failed, setFailed] = useState(false)
  const ticket = useRef(0)
  const fromMs = from?.getTime() ?? null
  const toMs = to?.getTime() ?? null

  const load = useCallback(async () => {
    if (!enabled || fromMs === null || toMs === null || toMs <= fromMs) return
    const mine = ++ticket.current
    try {
      const rows = await patientRepliesApi.list(new Date(fromMs), new Date(Math.min(toMs, fromMs + MAX_SPAN_MS)))
      if (mine !== ticket.current) return
      setReplies(new Map(rows.map((row) => [row.appointmentId, row])))
      setFailed(false)
    } catch {
      if (mine !== ticket.current) return
      setReplies(null)
      setFailed(true)
    }
  }, [enabled, fromMs, toMs])

  useEffect(() => {
    void load()
  }, [load])

  useClinicRealtime([RealtimeResource.PatientReplies, RealtimeResource.Appointments], () => void load())

  return { replies, failed, reload: load }
}
