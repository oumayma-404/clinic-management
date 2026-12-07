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
 * ⚠️ A cut it did not ask for — the microphone gone or muted, the page sent to the background — stops it the same way
 * and hands over what was said, with `interrupted` saying why: a strip counting over a silent recording is worse.
 * ⚠️ Leaving the screen mid-dictation stops it WITHOUT throwing it away: only « Abandonner la dictée » discards.
 */

export type RecorderError = "denied" | "no-device" | "unsupported" | "failed"

/** Why a dictation stopped without « Terminer ». */
export type RecorderInterruption = "hidden" | "microphone"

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

export const RECORDER_INTERRUPTED_FR: Record<RecorderInterruption, string> = {
  hidden: "La dictée s'est arrêtée : l'application est passée en arrière-plan. Ce qui a été dit est envoyé.",
  microphone: "La dictée s'est arrêtée : le micro s'est coupé. Ce qui a été dit est envoyé.",
}

export function useDictationRecorder(maxSeconds: number, onRecorded: (recorded: RecordedDictation) => void) {
  const [recording, setRecording] = useState(false)
  const [elapsed, setElapsed] = useState(0)
  const [error, setError] = useState<RecorderError | null>(null)
  const [interrupted, setInterrupted] = useState<RecorderInterruption | null>(null)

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

  /** « Abandonner la dictée »: stops and throws the audio away. */
  const cancel = useCallback(() => {
    cancelledRef.current = true
    stop()
  }, [stop])

  /** A cut nobody asked for: stop, keep what was said, and say why. */
  const interrupt = useCallback(
    (reason: RecorderInterruption) => {
      const recorder = recorderRef.current
      if (!recorder || recorder.state === "inactive") return
      setInterrupted(reason)
      stop()
    },
    [stop],
  )

  const start = useCallback(async () => {
    setError(null)
    setInterrupted(null)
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

    const onCut = () => interrupt("microphone")
    for (const track of stream.getAudioTracks()) {
      track.addEventListener("ended", onCut)
      track.addEventListener("mute", onCut)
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
  }, [interrupt, maxSeconds, release, stop])

  // A tablet that sleeps mid-dictation cuts the microphone: the screen is kept on while recording.
  useEffect(() => {
    if (!recording || typeof navigator === "undefined" || !("wakeLock" in navigator)) return
    let lock: WakeLockSentinel | null = null
    let active = true
    const giveBack = async (held: WakeLockSentinel | null) => {
      try {
        await held?.release()
      } catch {
        // Already released by the browser (the page was hidden).
      }
    }
    const acquire = async () => {
      if (document.visibilityState !== "visible") return
      try {
        const granted = await navigator.wakeLock.request("screen")
        if (active) lock = granted
        else await giveBack(granted)
      } catch {
        // Refused (battery saver, a policy): the dictation runs the same.
      }
    }
    void acquire()
    return () => {
      active = false
      void giveBack(lock)
    }
  }, [recording])

  // A page sent to the background stops hearing on most phones: stop there and hand over what was said.
  useEffect(() => {
    if (!recording) return
    const onVisibility = () => {
      if (document.visibilityState === "hidden") interrupt("hidden")
    }
    document.addEventListener("visibilitychange", onVisibility)
    return () => document.removeEventListener("visibilitychange", onVisibility)
  }, [recording, interrupt])

  // Leaving the fiche mid-dictation stops it and still hands the audio over; the red dot must not outlive the screen.
  useEffect(
    () => () => {
      const recorder = recorderRef.current
      if (recorder && recorder.state !== "inactive") recorder.stop()
      streamRef.current?.getTracks().forEach((track) => track.stop())
      if (tickRef.current !== null) window.clearInterval(tickRef.current)
    },
    [],
  )

  return {
    recording,
    elapsed,
    error,
    interrupted,
    start,
    stop,
    cancel,
    clearError: () => {
      setError(null)
      setInterrupted(null)
    },
  }
}

/** « 1:05 » */
export function formatElapsed(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds))
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`
}
