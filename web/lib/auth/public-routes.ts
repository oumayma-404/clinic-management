/**
 * **The routes a visitor reaches with no session, by definition** — and the one list that says so.
 *
 * <p>It lived inside `middleware.ts` and was therefore known to exactly one consumer: the server-side route
 * gate. The client had its own idea of the same question, hand-written as `pathname.startsWith("/login")` in
 * three guards in `lib/auth/session.tsx`, and the two disagreed about every door but that one — which is what
 * took public signup down in production. Any anonymous call from `/signup` 401s the token exchange (the API
 * refuses it correctly: no cookie, no token), the exchange fires `onSessionExpired`, and the visitor is told
 * « Session expirée » and dropped on the login screen — about a session they never had, three fields into
 * creating their cabinet. `/setup`, `/join` and both password-reset doors sit on the same fault line.</p>
 *
 * <p>⚠️ **Matched by EXACT path**, which is what `middleware.ts` has always enforced: a route with a child needs
 * both entries. `/signup/verifier` is where the emailed link lands and is reached with no session by
 * definition, which is the whole point of it.</p>
 *
 * <p>⚠️ **The two password-reset routes belong here for that same reason, and omitting them is a
 * self-cancelling bug**: somebody who has forgotten their password has no session by definition, so gating
 * « mot de passe oublié » on one sends them to the login screen they just failed at — and the reset link in
 * their inbox lands on `/login?returnTo=…` instead of the form, quietly spending nothing and explaining
 * nothing. Neither page reads clinic data and neither issues a session; the emailed single-use token is the
 * only credential either one has.</p>
 */
export const PUBLIC_ROUTES = [
  '/login',
  '/setup',
  '/join',
  '/signup',
  '/signup/verifier',
  '/mot-de-passe-oublie',
  '/reinitialiser-mot-de-passe',
  // guided-first-days C: a colleague invited by e-mail chooses her first password — she has no session yet.
  '/invitation',
  // clinic-pc-copy AC-1.5: « Installer le PC de secours ici… » — an admin's own proof, whoever is signed in, or nobody.
  '/pc-de-secours',
  // demo-cabinet: the public demo's entry screen — a visitor has no account, by design.
  '/demo',
  // pointage-borne: the reception borne — nobody is signed in on it; the device's own cookie proves it.
  '/pointage',
] as const;

/**
 * **Doors whose path carries a value**, matched by prefix — and kept apart from the exact list above on purpose: a
 * wildcard written into that list would quietly widen every guard that reads it.
 *
 * <p>`/r/{code}` (`patient-replies`): the page a reminder SMS links to. A patient has no account by definition; the
 * code in the path is the only credential, and the page never reads clinic data with a session.</p>
 */
export const PUBLIC_ROUTE_PREFIXES = [
  '/r/',
] as const;

/**
 * Whether this path is one of the doors above.
 *
 * <p>Exact match for the list, mirroring the middleware's own `includes` — a path the list does not name is
 * guarded, and a guarded path is one where an absent session really is worth reporting. A prefix door must carry
 * something after its prefix: `/r/` alone is no page.</p>
 */
export function isPublicRoute(pathname: string): boolean {
  return (
    (PUBLIC_ROUTES as readonly string[]).includes(pathname) ||
    PUBLIC_ROUTE_PREFIXES.some((prefix) => pathname.startsWith(prefix) && pathname.length > prefix.length)
  );
}
