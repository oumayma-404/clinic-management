import { ReplyScreen } from "@/components/patient-reply/reply-screen"

/**
 * `/r/{code}` — the page a reminder SMS links to (`patient-replies`). Public: nobody is signed in, the code is the
 * credential, and the screen talks to the API through `lib/public/patient-reply.ts` only.
 */
export default async function PatientReplyPage({ params }: { params: Promise<{ code: string }> }) {
  const { code } = await params
  return <ReplyScreen code={code} />
}
