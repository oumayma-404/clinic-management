import { createHmac } from 'node:crypto'

const A = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'

export function totp(secret, step = Math.floor(Date.now() / 30000)) {
  let bits = ''
  for (const c of secret.replace(/[\s=]/g, '').toUpperCase()) bits += A.indexOf(c).toString(2).padStart(5, '0')
  const bytes = Buffer.from(bits.match(/.{8}/g).map(b => parseInt(b, 2)))
  const msg = Buffer.alloc(8)
  msg.writeBigUInt64BE(BigInt(step))
  const h = createHmac('sha1', bytes).update(msg).digest()
  const o = h[h.length - 1] & 15
  return String(((h.readUInt32BE(o) & 0x7fffffff) % 1_000_000)).padStart(6, '0')
}

const used = new Map()
/** A code from a 30 s window this secret has not used yet in this process — waits for the next window if needed. */
export async function freshCode(secret) {
  for (;;) {
    const step = Math.floor(Date.now() / 30000)
    const left = 30000 - (Date.now() % 30000)
    if (used.get(secret) !== step && left > 4000) { used.set(secret, step); return totp(secret, step) }
    await new Promise(r => setTimeout(r, left + 300))
  }
}

if (process.argv[1] && process.argv[1].endsWith('totp.mjs') && process.argv[2]) console.log(totp(process.argv[2]))
