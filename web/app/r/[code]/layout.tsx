import type { Metadata } from "next"

/**
 * The patient's reply page (`patient-replies`). Never indexed, and the code in the address never leaves as a
 * referrer: it is the only credential the page has.
 */
export const metadata: Metadata = {
  title: "Votre rendez-vous",
  description: "Confirmer, annoncer un retard ou demander l'annulation de votre rendez-vous.",
  robots: { index: false, follow: false, nocache: true },
  referrer: "no-referrer",
}

export default function PatientReplyLayout({ children }: { children: React.ReactNode }) {
  return children
}
