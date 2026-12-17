import { ApiError, ApiErrorCode } from "@/lib/api/client"

/**
 * A read or write of the « Vérifier ce qui manque » check, tried again after a lost answer — the import's own pauses
 * (3 s → 60 s, about two minutes in all), and a server asking to slow down is waited out. What stays refused after
 * that, or a refusal that says nothing about the connection (rights, a business rule), is thrown as it came.
 *
 * ⚠️ Safe for a write too: `client.ts` keeps a write's `Idempotency-Key` when its answer is lost, so the identical
 * call sent again is answered by the server instead of being done twice.
 */
const PAUSES_S = [3, 8, 15, 30, 60]

function isTransient(error: unknown): boolean {
  return (
    error instanceof ApiError &&
    ([0, 408, 429, 500, 502, 503, 504].includes(error.status) || error.code === ApiErrorCode.IdempotencyInProgress)
  )
}

export async function withRetries<T>(fn: () => Promise<T>, signal?: AbortSignal, onPause?: (seconds: number) => void): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await fn()
    } catch (error) {
      if (!isTransient(error) || attempt >= PAUSES_S.length || signal?.aborted) throw error
      const seconds = PAUSES_S[attempt]
      onPause?.(seconds)
      await new Promise((resolve) => setTimeout(resolve, seconds * 1000))
      if (signal?.aborted) throw error
    }
  }
}

/** The failure is the connection's (still lost after every pause), not a refusal of the request itself. */
export const isConnectionLoss = isTransient
