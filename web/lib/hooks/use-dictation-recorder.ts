"use client"

import { useCallback, useEffect, useRef, useState } from "react"

/**
 * The browser's microphone for « Dictée de séance ». Records one dictation with `MediaRecorder` and hands back the
 * audio and its length; it uploads nothing itself.
 *
 * ⚠️ The format is whatever this browser records — WebM/Opus in Chrome, Edge, WebView2 and Android; MP4/AAC in Safari
 * and iOS. The server's dictation door accepts all three, and the speech worker converts.
 * ⚠️ The recorder stops itself at the server's limit, so a forgotten « Terminer » never produces a file the server
 * would refuse after a three-minute upload.
 */

export type RecorderError = "denied" | "no-device" | "unsupported" | "failed"

export interface RecordedDictation {
  blob: Blob
  durationSeconds: number
}

const PREFERRED_TYPES = ["audio/webm;codecs=opus", "audio/webm", "audio/ogg;codecs=opus", "audio/mp4"]

function pickMimeType(): string | undefined {
  if (typeof MediaRecorder === "undefined" || typeof MediaRecorder.isTypeSupported !== "function") return undefined
  return PREFERRED_TYPES.find((type) => MediaRecorder.isTypeSupported(type))
}

/** Whether this browser can record at all — checked before the button is offered. */
export function canRecordAudio(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof MediaRecorder !== "undefined" &&
    !!navigator.mediaDevices?.getUserMedia
  )
}

export const RECORDER_ERROR_FR: Record<RecorderError, string> = {
  denied:
    "Le micro est refusé. Autorisez-le dans les réglages du navigateur ou de l'application, puis réessayez.",
  "no-device": "Aucun micro n'est branché sur cet appareil.",
  unsupported: "Ce navigateur ne permet pas d'enregistrer. Utilisez Chrome, Edge ou l'application APEXA.",
  failed: "L'enregistrement n'a pas pu démarrer. Réessayez.",
}

export function useDictationRecorder(maxSeconds: number, onRecorded: (recorded: RecordedDictation) => void) {
  const [recording, setRecording] = useState(false)
  const [elapsed, setElapsed] = useState(0)
  const [error, setError] = useState<RecorderError | null>(null)

  const recorderRef = useRef<MediaRecorder | null>(null)
  const streamRef = useRef<MediaStream | null>(null)
  const chunksRef = useRef<Blob[]>([])
  const startedAtRef = useRef(0)
  const cancelledRef = useRef(false)
  const tickRef = useRef<number | null>(null)
  const onRecordedRef = useRef(onRecorded)
  onRecordedRef.current = onRecorded

  const release = useCallback(() => {
    if (tickRef.current !== null) window.clearInterval(tickRef.current)
    tickRef.current = null
    streamRef.current?.getTracks().forEach((track) => track.stop())
    streamRef.current = null
    recorderRef.current = null
    setRecording(false)
  }, [])

  const stop = useCallback(() => {
    const recorder = recorderRef.current
    if (recorder && recorder.state !== "inactive") recorder.stop()
  }, [])

  /** « Annuler »: stops and throws the audio away. */
  const cancel = useCallback(() => {
    cancelledRef.current = true
    stop()
  }, [stop])

  const start = useCallback(async () => {
    setError(null)
    if (!canRecordAudio()) {
      setError("unsupported")
      return
    }

    let stream: MediaStream
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, channelCount: 1 },
      })
    } catch (err) {
      const name = err instanceof DOMException ? err.name : ""
      setError(name === "NotAllowedError" || name === "SecurityError" ? "denied" : name === "NotFoundError" ? "no-device" : "failed")
      return
    }

    const mimeType = pickMimeType()
    let recorder: MediaRecorder
    try {
      recorder = new MediaRecorder(stream, mimeType ? { mimeType, audioBitsPerSecond: 32_000 } : undefined)
    } catch {
      stream.getTracks().forEach((track) => track.stop())
      setError("unsupported")
      return
    }

    chunksRef.current = []
    cancelledRef.current = false
    streamRef.current = stream
    recorderRef.current = recorder

    recorder.ondataavailable = (event) => {
      if (event.data.size > 0) chunksRef.current.push(event.data)
    }
    recorder.onstop = () => {
      const seconds = (performance.now() - startedAtRef.current) / 1000
      const type = recorder.mimeType || mimeType || "audio/webm"
      const blob = new Blob(chunksRef.current, { type })
      const cancelled = cancelledRef.current
      chunksRef.current = []
      release()
      if (!cancelled && blob.size > 0) onRecordedRef.current({ blob, durationSeconds: Math.min(seconds, maxSeconds) })
    }

    startedAtRef.current = performance.now()
    setElapsed(0)
    setRecording(true)
    recorder.start(1000)
    tickRef.current = window.setInterval(() => {
      const seconds = (performance.now() - startedAtRef.current) / 1000
      setElapsed(Math.floor(seconds))
      if (seconds >= maxSeconds) stop()
    }, 250)
  }, [maxSeconds, release, stop])

  // Leaving the fiche mid-dictation releases the microphone — the browser's red dot must not outlive the screen.
  useEffect(
    () => () => {
      cancelledRef.current = true
      const recorder = recorderRef.current
      if (recorder && recorder.state !== "inactive") recorder.stop()
      streamRef.current?.getTracks().forEach((track) => track.stop())
      if (tickRef.current !== null) window.clearInterval(tickRef.current)
    },
    [],
  )

  return { recording, elapsed, error, start, stop, cancel, clearError: () => setError(null) }
}

/** « 1:05 » */
export function formatElapsed(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds))
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`
}
