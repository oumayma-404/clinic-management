"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import Link from "next/link"
import { AlertCircle, CheckCircle2, Loader2, WifiOff } from "lucide-react"

import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { authApi } from "@/lib/api/auth"
import { deviceName } from "@/lib/auth/device-name"
import { getErrorMessage, isNetworkError } from "@/lib/errors"
import { replaceUrl } from "@/lib/history"
import { appSurface } from "@/lib/shell"

type VerificationState =
  | { kind: "verifying" }
  | { kind: "opening"; clinicName: string }
  | { kind: "done"; clinicName: string }
  | { kind: "refused"; message: string }
  | { kind: "offline"; message: string }

/** The single French refusal the server sends for expired / unknown / malformed / now-taken. */
const FALLBACK_REFUSAL =
  "Ce lien de vérification n'est plus valable. Recommencez l'inscription pour en recevoir un nouveau."

/**
 * The token arrives in the URL **fragment**, not the query string: a fragment is never sent to the server, so the
 * live single-use credential stays out of the reverse proxy's access log and every intermediate hop — all of which
 * outlive the 24 h the token is bounded by. Read once on mount, then erased from the address bar so it does not
 * survive in history or session restore either.
 */
function takeTokenFromFragment(): string | null {
  if (typeof window === "undefined") return null

  const hash = window.location.hash.startsWith("#") ? window.location.hash.slice(1) : window.location.hash
  const token = new URLSearchParams(hash).get("token")
  if (token) {
    replaceUrl(window.location.pathname)
  }

  return token
}

export default function SignUpVerifierPage() {
  const [state, setState] = useState<VerificationState>({ kind: "verifying" })

  // The token is single-use, and React 18's development StrictMode mounts every effect twice — without this the
  // second run would spend the token the first one just consumed and the page would render its own success as a
  // refusal. A ref rather than a state flag because it must be read synchronously, before the first await.
  const attempted = useRef(false)
  const token = useRef<string | null>(null)

  const verify = useCallback(async () => {
    const raw = token.current
    if (!raw) {
      setState({ kind: "refused", message: FALLBACK_REFUSAL })
      return
    }

    setState({ kind: "verifying" })
    try {
      const result = await authApi.verifySignUp(raw, { deviceLabel: deviceName(), clientSurface: appSurface() })
      if (result.signedIn) {
        // The link opened the session in this browser: straight into the cabinet. A full navigation so the new
        // cookie is picked up by the middleware and the providers, the login screen's own way.
        setState({ kind: "opening", clinicName: result.clinicName })
        window.location.href = "/"
        return
      }
      setState({ kind: "done", clinicName: result.clinicName })
    } catch (err) {
      // A lost connection is not a refused link: collapsing the two told a visitor on a weak mobile signal that a
      // still-valid single-use link was dead. Only a real 4xx says « ce lien ne vaut plus rien ».
      if (isNetworkError(err)) {
        setState({
          kind: "offline",
          message: "Vérifiez votre connexion, puis réessayez. Votre lien reste valable.",
        })
        return
      }
      setState({ kind: "refused", message: getErrorMessage(err, FALLBACK_REFUSAL) })
    }
  }, [])

  useEffect(() => {
    if (attempted.current) return
    attempted.current = true

    token.current = takeTokenFromFragment()
    void verify()
  }, [verify])

  return (
    // One centred status panel at every width — there is nothing here to reflow. `my-auto` on the child rather
    // than `items-center` on the parent, so a landscape phone can still reach the top of the card.
    <div className="flex min-h-dvh justify-start overflow-y-auto bg-background p-4 sm:p-6">
      <div className="mx-auto my-auto w-full max-w-md">
        {state.kind === "verifying" && (
          <Panel
            icon={<Loader2 className="size-8 animate-spin text-primary" aria-hidden="true" />}
            title="Vérification en cours…"
            description="Nous créons votre cabinet. Ne fermez pas cette page."
          />
        )}

        {state.kind === "offline" && (
          <Panel
            icon={<WifiOff className="size-8 text-muted-foreground" aria-hidden="true" />}
            title="Connexion interrompue"
            description={state.message}
          >
            <Button className="w-full" onClick={() => void verify()}>
              Réessayer
            </Button>
          </Panel>
        )}

        {state.kind === "refused" && (
          <Panel
            icon={<AlertCircle className="size-8 text-destructive" aria-hidden="true" />}
            title="Lien non valable"
            description={state.message}
          >
            <Button asChild className="w-full">
              <Link href="/signup">Recommencer l&apos;inscription</Link>
            </Button>
          </Panel>
        )}

        {state.kind === "opening" && (
          <Panel
            icon={<Loader2 className="size-8 animate-spin text-primary" aria-hidden="true" />}
            title={`${state.clinicName} est prêt`}
            description="Ouverture de votre cabinet…"
          />
        )}

        {/* The cabinet exists but no session came back: the visitor signs in with the password they chose. */}
        {state.kind === "done" && (
          <Panel
            icon={<CheckCircle2 className="size-8 text-primary" aria-hidden="true" />}
            title="Votre cabinet est prêt"
            description={`${state.clinicName} est créé. Connectez-vous avec votre e-mail et votre mot de passe.`}
          >
            <Button asChild className="min-h-11 w-full">
              <Link href="/login">Se connecter</Link>
            </Button>
          </Panel>
        )}
      </div>
    </div>
  )
}

function Panel({
  icon,
  title,
  description,
  children,
}: {
  icon: React.ReactNode
  title: string
  description: string
  children?: React.ReactNode
}) {
  return (
    <Card className="border-primary/20 shadow-lg">
      <CardHeader className="space-y-4 text-center">
        <div className="mx-auto inline-flex size-16 items-center justify-center rounded-full bg-accent/20">
          {icon}
        </div>
        <div>
          {/* `break-words`: the success title carries the clinic's own name, and one typed without spaces is an
              unbreakable run wider than the 240 px content box at 320 px — which nothing up the tree clips, so the
              document itself gains horizontal scroll. */}
          <CardTitle className="text-2xl break-words text-accent-foreground">{title}</CardTitle>
          <CardDescription className="mt-2" role="status">
            {description}
          </CardDescription>
        </div>
      </CardHeader>
      {children && <CardContent>{children}</CardContent>}
    </Card>
  )
}
