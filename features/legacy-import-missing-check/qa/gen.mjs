// FAKE old-software export for the « Vérifier ce qui manque » QA — invented people, the old software's PDF form
// (the one `parse-record.ts` reads), radios as one folder per patient. See qa/plan.md § The fixture.
// Usage: node gen.mjs <outDir>
import { createRequire } from 'node:module'
import { randomBytes } from 'node:crypto'
import { copyFile, mkdir, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

const { PDFDocument, StandardFonts } = createRequire('C:/dev/clinic-migration/')('pdf-lib')
const sharp = createRequire(new URL('../../../web/', import.meta.url))('sharp')
const out = process.argv[2]
if (!out) throw new Error('usage: node gen.mjs <outDir>')

import { DAYS, MONTHS, dd, person } from './gen-person.mjs'

async function recordPdf(p, { extraLine = false } = {}) {
  const pdf = await PDFDocument.create()
  const page = pdf.addPage([595, 842])
  const font = await pdf.embedFont(StandardFonts.Helvetica)
  const t = (s, x, y) => page.drawText(s, { x, y, size: 9, font })
  const o = p.opened
  t(`Dossier créé le ${DAYS[o.getUTCDay()]} ${o.getUTCDate()} ${MONTHS[o.getUTCMonth()]} ${o.getUTCFullYear()} sous le numéro ${p.numero}`, 150, 800)
  let y = 770
  const row = (l1, v1, l2, v2) => {
    t(`${l1}:`, 38, y); if (v1) t(v1, 140, y)
    if (l2) { t(`${l2}:`, 300, y); if (v2) t(v2, 400, y) }
    y -= 20
  }
  const b = p.birth
  row('Prénom', p.first, 'Nom', p.last.toUpperCase())
  row('Date de naissance', b ? `${dd(b.getUTCDate())}/${dd(b.getUTCMonth() + 1)}/${b.getUTCFullYear()}` : '', 'Sexe', p.n % 2 ? 'F' : 'M')
  row('Situation familiale', 'Marié(e)', 'Profession', 'Enseignant(e)')
  row('Tél 1 Patient', `9${p.n % 10} ${String(100 + (p.n % 900)).padStart(3, '0')} ${String(200 + (p.n % 700)).padStart(3, '0')}`, 'Tél 2 Patient', '')
  row('Gouvernorat', 'Tunis', 'Ville', 'La Marsa')
  row('Adresse', `${p.n} rue de Carthage`, 'Assurances', 'CNAM')
  y -= 10
  const section = (title, lines) => { t(`${title}:`, 36, y); y -= 18; for (const l of lines) { t(l, 40, y); y -= 18 } y -= 6 }
  section('Histoire de la maladie', ['RAS'])
  section('Diagnostic', [`Carie ${p.n % 2 ? '36' : '46'}`])
  const table = (title, headers, entries) => {
    t(`${title}:`, 36, y); y -= 18
    for (const [x, h] of headers) t(h, x, y)
    y -= 22
    for (const e of entries) { for (const [x, s] of e) t(s, x, y); y -= 28 }
    y -= 6
  }
  // Every person's lines are their own (dates from n), except the « Contrôle annuel » line the merged pairs share.
  const own = `${dd(1 + (p.n % 27))}/${dd(1 + (p.n % 12))}/2023`
  const lines = [
    [[40, 'Détartrage'], [160, `Détartrage complet dossier ${p.n}`], [480, own]],
    [[40, 'Obturation'], [160, `Composite ${p.n % 2 ? '36' : '46'} dossier ${p.n}`], [480, own]],
  ]
  if (p.shared) lines.push([[40, 'Contrôle'], [160, 'Contrôle annuel'], [480, '10/10/2022']])
  if (extraLine) lines.push([[40, 'Détartrage'], [160, 'Séance ajoutée après l’import'], [480, '05/05/2025']])
  table('Historique consultations', [[40, 'Actes'], [160, 'Compte Rendu'], [480, 'Date']], lines)
  table('Historique radios', [[40, 'Radio'], [160, 'Note'], [480, 'Date']], [[[40, 'Panoramique'], [160, `Contrôle ${p.n}`], [480, own]]])
  return pdf.save()
}

/** A scanned dossier: one picture, no text at all. */
async function scannedPdf() {
  const pdf = await PDFDocument.create()
  const page = pdf.addPage([595, 842])
  const jpg = await pdf.embedJpg(await sharp(randomBytes(200 * 200 * 3), { raw: { width: 200, height: 200, channels: 3 } }).jpeg().toBuffer())
  page.drawImage(jpg, { x: 50, y: 400, width: 300, height: 300 })
  return pdf.save()
}

const noiseJpg = (w, h) => sharp(randomBytes(w * h * 3), { raw: { width: w, height: h, channels: 3 } }).jpeg({ quality: 80 }).toBuffer()
// Same dimensions ⇒ same size, different bytes: the case « Séparer » must tell apart by content.
const noisePng = (w, h) => sharp(randomBytes(w * h * 3), { raw: { width: w, height: h, channels: 3 } }).png({ compressionLevel: 0 }).toBuffer()

await rm(out, { recursive: true, force: true })
const dir = (...p) => join(out, ...p)
for (const d of ['dossiers-1', 'radios-1', 'dossiers-2', 'dossiers-check', 'dossiers-bulk', 'radios-only']) await mkdir(dir(d), { recursive: true })

const RUN1 = [1001, 1002, 1003, 1004, 1005, 1006, 1007, 1008, 1009, 1010, 1011, 1012, 1013, 1014, 1022]
const CHECK = [...Array.from({ length: 1000 }, (_, i) => i + 1).filter((n) => n !== 999), ...RUN1, 1015, 1016, 1017, 1018, 1019, 1020, 1023]

for (const n of [...CHECK, 999]) {
  const p = person(n)
  const bytes = await recordPdf(p)
  if (n <= 1000) await writeFile(dir('dossiers-bulk', p.file), bytes)
  if (n === 999) continue
  await writeFile(dir('dossiers-check', p.file), n === 1005 ? await recordPdf(p, { extraLine: true }) : bytes)
  if (RUN1.includes(n)) await writeFile(dir('dossiers-1', p.file), bytes)
  if (n === 1023) await writeFile(dir('dossiers-2', p.file), bytes)
}
// The scanned dossier, named with no number.
const scanned = await scannedPdf()
await writeFile(dir('dossiers-1', 'Leila Ayari.pdf'), scanned)
await writeFile(dir('dossiers-check', 'Leila Ayari.pdf'), scanned)

// Radios for run 1: one folder per person; the merged pair's folders share file names, and their
// « retroalveolaire.png » have the same size (different bytes).
for (const n of RUN1) {
  const p = person(n)
  const folder = dir('radios-1', n === 1012 ? 'BEN SALAH Mohamed (2)' : `${p.last.toUpperCase()} ${p.first}`)
  await mkdir(folder, { recursive: true })
  await writeFile(join(folder, 'panoramique.jpg'), await noiseJpg(120 + (n % 7) * 3, 90))
  await writeFile(join(folder, 'retroalveolaire.png'), await noisePng(40, 30))
}
// The radios-only pass (D3): a later folder for 1001, named with its dossier number.
await mkdir(dir('radios-only', '1001 - Riadh Zaouali'), { recursive: true })
await writeFile(dir('radios-only', '1001 - Riadh Zaouali', 'controle-2024.jpg'), await noiseJpg(150, 100))

console.log(`check folder: ${CHECK.length + 1} dossiers · run 1: ${RUN1.length + 1} · run 2: 1`)
