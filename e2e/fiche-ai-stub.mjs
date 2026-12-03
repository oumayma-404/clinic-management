/**
 * A stand-in for the `fiche-ai` worker (llama.cpp's `llama-server`) so the suite can drive « Remplir la fiche »'s
 * suggestions without a 2,5 Go model. Point the API at it and tell the suite where it is:
 *
 *   node e2e/fiche-ai-stub.mjs --port 8089
 *   FicheAi__WorkerUrl=http://localhost:8089    (the API)
 *   CLINIC_FICHE_AI_STUB=http://localhost:8089  (the suite)
 *
 * It answers what a test told it to, never a guess: a test POSTs `/stub/answers` with
 * `{ match, text?, status?, delayMs? }`, and every fragment containing `match` is answered `text` (after `delayMs`),
 * or the whole request is answered `status`. A fragment no answer matches comes back unchanged, which is what the
 * real model is told to do with words it cannot place. `DELETE /stub/answers` forgets them all.
 *
 * ⚠️ It parses the prompt `LlamaServerFicheRewriter.BuildRequest` writes (« N. fragment » lines after « Fragments : »)
 * and answers in its JSON schema, so a change to either side shows up here as a test with no suggestion.
 */
import http from "node:http"

const arg = (name, fallback) => {
  const i = process.argv.indexOf(`--${name}`)
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback
}
const port = Number(arg("port", "8089"))

/** @type {{ match: string, text?: string, status?: number, delayMs?: number }[]} */
let answers = []

const send = (res, status, body) => {
  res.writeHead(status, { "Content-Type": "application/json" })
  res.end(body === undefined ? "" : JSON.stringify(body))
}

const readBody = (req) =>
  new Promise((resolve, reject) => {
    let raw = ""
    req.setEncoding("utf8")
    req.on("data", (chunk) => (raw += chunk))
    req.on("end", () => resolve(raw))
    req.on("error", reject)
  })

/** The numbered fragments of the user message, in order. */
function fragmentsOf(request) {
  const user = (request.messages ?? []).find((m) => m.role === "user")?.content ?? ""
  const tail = user.split("Fragments :\n")[1] ?? ""
  return tail
    .split("\n")
    .map((line) => /^(\d+)\. (.*)$/.exec(line))
    .filter(Boolean)
    .map((m) => ({ index: Number(m[1]), text: m[2] }))
}

const server = http.createServer(async (req, res) => {
  try {
    const path = new URL(req.url ?? "/", "http://stub").pathname

    if (req.method === "GET" && path === "/health") return send(res, 200, { status: "ok" })

    if (path === "/stub/answers") {
      if (req.method === "DELETE") {
        answers = []
        return send(res, 204)
      }
      if (req.method === "POST") {
        const answer = JSON.parse(await readBody(req))
        if (typeof answer.match !== "string" || answer.match.length === 0) return send(res, 400, { error: "match is required" })
        answers.push(answer)
        return send(res, 201, answer)
      }
    }

    if (req.method === "POST" && path === "/v1/chat/completions") {
      const fragments = fragmentsOf(JSON.parse(await readBody(req)))
      const matched = fragments.map((f) => ({ ...f, answer: answers.find((a) => f.text.includes(a.match)) }))

      const delay = Math.max(0, ...matched.map((f) => f.answer?.delayMs ?? 0))
      if (delay > 0) await new Promise((resolve) => setTimeout(resolve, delay))

      const refusal = matched.find((f) => f.answer?.status)
      if (refusal) return send(res, refusal.answer.status, { error: { message: "stub refusal" } })

      const content = JSON.stringify({
        fragments: matched.map((f) => ({ index: f.index, text: f.answer?.text ?? f.text })),
      })
      return send(res, 200, { choices: [{ index: 0, message: { role: "assistant", content } }] })
    }

    send(res, 404, { error: "not found" })
  } catch (e) {
    send(res, 500, { error: String(e) })
  }
})

server.listen(port, () => console.log(`fiche-ai stub on http://localhost:${port}`))
