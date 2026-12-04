/**
 * A stand-in for the `speech` worker (whisper.cpp's `whisper-server`) so the suite can drive « Dicter » without a
 * model. Point the API at it and tell the suite where it is:
 *
 *   node e2e/speech-stub.mjs --port 8091
 *   Dictation__WorkerUrl=http://localhost:8091    (the API)
 *   CLINIC_SPEECH_STUB=http://localhost:8091      (the suite)
 *
 * It answers what a test told it to, never a guess: a test POSTs `/stub/transcript` with `{ text }` (or `{ status }`),
 * and every recording is answered with it. `GET /stub/requests` lists what each `/inference` call carried — its
 * `language` and `prompt`, never the audio — so a test can check the words the worker was primed with.
 * `DELETE /stub/transcript` forgets the answer and the requests.
 *
 * ⚠️ It reads the multipart form `WhisperServerTranscriber` writes (`file`, `language`, `prompt`) and answers in
 * whisper-server's `{ text }`, so a change to either side shows up here as a dictation that never becomes a draft.
 */
import http from "node:http"

const arg = (name, fallback) => {
  const i = process.argv.indexOf(`--${name}`)
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback
}
const port = Number(arg("port", "8091"))

/** @type {{ text?: string, status?: number } | null} */
let answer = null
/** @type {{ language: string | null, prompt: string | null, audioBytes: number }[]} */
let requests = []

const send = (res, status, body) => {
  res.writeHead(status, { "Content-Type": "application/json" })
  res.end(body === undefined ? "" : JSON.stringify(body))
}

const readBody = (req) =>
  new Promise((resolve, reject) => {
    const chunks = []
    req.on("data", (chunk) => chunks.push(chunk))
    req.on("end", () => resolve(Buffer.concat(chunks)))
    req.on("error", reject)
  })

/** The text fields and the file's size of one multipart body. */
function formOf(body, contentType) {
  const boundary = /boundary="?([^";]+)"?/i.exec(contentType ?? "")?.[1]
  const fields = {}
  let audioBytes = 0
  if (!boundary) return { fields, audioBytes }
  // latin1 keeps one char per byte, so the audio survives the split and each text field is decoded as UTF-8 after.
  for (const part of body.toString("latin1").split(`--${boundary}`)) {
    const split = part.indexOf("\r\n\r\n")
    if (split < 0) continue
    const head = part.slice(0, split)
    const value = part.slice(split + 4).replace(/\r\n$/, "")
    const name = /name="?([^";\r\n]+)"?/i.exec(head)?.[1]
    if (!name) continue
    if (/filename=/i.test(head)) audioBytes = value.length
    else fields[name] = Buffer.from(value, "latin1").toString("utf8")
  }
  return { fields, audioBytes }
}

const server = http.createServer(async (req, res) => {
  try {
    const path = new URL(req.url ?? "/", "http://stub").pathname

    // `DictationAvailability` asks « reachable? » with a GET on the worker's root.
    if (req.method === "GET" && path === "/") return send(res, 200, { status: "ok" })

    if (path === "/stub/transcript") {
      if (req.method === "DELETE") {
        answer = null
        requests = []
        return send(res, 204)
      }
      if (req.method === "POST") {
        answer = JSON.parse((await readBody(req)).toString("utf8") || "{}")
        return send(res, 201, answer)
      }
    }

    if (req.method === "GET" && path === "/stub/requests") return send(res, 200, requests)

    if (req.method === "POST" && path === "/inference") {
      const { fields, audioBytes } = formOf(await readBody(req), req.headers["content-type"])
      requests.push({ language: fields.language ?? null, prompt: fields.prompt ?? null, audioBytes })
      if (!answer) return send(res, 500, { error: "no transcript registered" })
      if (answer.status) return send(res, answer.status, { error: "stubbed failure" })
      return send(res, 200, { text: answer.text ?? "" })
    }

    send(res, 404, { error: "not found" })
  } catch (err) {
    send(res, 500, { error: String(err) })
  }
})

server.listen(port, "0.0.0.0", () => console.log(`speech stub on :${port}`))
