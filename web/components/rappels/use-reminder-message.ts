"use client"

import { useCallback, useEffect, useState } from "react"

import {
  reminderSettingsApi,
  type ReminderPreviewDto,
  type ReminderSettingsDto,
} from "@/lib/api/reminder-settings"
import { useClinicRealtime } from "@/lib/realtime/use-clinic-realtime"
import { RealtimeResource } from "@/lib/realtime/clinic-hub"
import { savedMessage } from "./reminder-message"

export interface ReminderMessageState {
  /** `null` until read, and after a failed read. */
  settings: ReminderSettingsDto | null
  loading: boolean
  loadFailed: boolean
  /** Re-reads and returns the fresh settings, or `null` when the read failed. */
  reload: () => Promise<ReminderSettingsDto | null>
  /** Adopt what a save answered, without a second read. */
  replace: (dto: ReminderSettingsDto) => void
  /** What the patient receives with the SAVED wording — the band shows this, never the sheet's draft. */
  savedPreview: ReminderPreviewDto | null
  previewFailed: boolean
}

/**
 * The cabinet's saved reminder settings, read once for the page: the band states them and the sheet edits them.
 *
 * <p>One read for both, so the band can never describe a message the sheet does not open on. The read is admin
 * only server-side, so `enabled` is false for everyone else and nothing is asked.</p>
 *
 * <p>⚠️ A peer's save refreshes the band through the `clinics` key, and deliberately <b>not</b> the open sheet: the
 * sheet captured its copy when it opened, so a colleague's change reaches it as a 409 with « Recharger », never as
 * typing replaced under the user.</p>
 */
export function useReminderMessage(enabled: boolean): ReminderMessageState {
  const [settings, setSettings] = useState<ReminderSettingsDto | null>(null)
  const [loading, setLoading] = useState(enabled)
  const [loadFailed, setLoadFailed] = useState(false)
  const [savedPreview, setSavedPreview] = useState<ReminderPreviewDto | null>(null)
  const [previewFailed, setPreviewFailed] = useState(false)

  const reload = useCallback(async () => {
    if (!enabled) return null
    try {
      const dto = await reminderSettingsApi.get()
      setSettings(dto)
      setLoadFailed(false)
      return dto
    } catch {
      setLoadFailed(true)
      return null
    } finally {
      setLoading(false)
    }
  }, [enabled])

  useEffect(() => {
    void reload()
  }, [reload])

  useClinicRealtime(RealtimeResource.Clinics, () => {
    if (enabled) void reload()
  })

  // The saved wording rendered by the server's own renderer, so the band shows exactly what goes out. Keyed on
  // the SMS name too: renaming the cabinet in the sheet changes the text with the wording untouched.
  const wording = settings ? savedMessage(settings) : null
  const smsName = settings?.smsClinicName ?? null
  useEffect(() => {
    if (wording === null) return
    let cancelled = false
    reminderSettingsApi
      .preview(wording)
      .then((result) => {
        if (cancelled) return
        setSavedPreview(result)
        setPreviewFailed(false)
      })
      .catch(() => {
        if (!cancelled) setPreviewFailed(true)
      })
    return () => {
      cancelled = true
    }
  }, [wording, smsName])

  return { settings, loading, loadFailed, reload, replace: setSettings, savedPreview, previewFailed }
}
