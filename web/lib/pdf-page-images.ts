/**
 * Draws parts of a PDF's pages as PNG images, in the browser — so an official form can be previewed as paper
 * (like every other document) instead of inside the browser's PDF viewer, which also renders blank in an
 * Android WebView.
 */

/** A rectangle of a page, in PDF points with a top-left origin (PdfSharp's space, the one the renderers use). */
export interface PdfRegion {
  x: number
  y: number
  width: number
  height: number
}

export interface PdfPageShot {
  /** Zero-based page index. */
  page: number
  /** Omitted = the whole page. */
  region?: PdfRegion
}

/**
 * Renders each requested page (or region of it) `widthPx` wide. `select` receives the page count, so a caller
 * can ask for pages that only exist on a long document. Throws on an unreadable PDF.
 */
export async function renderPdfShots(
  pdf: Blob,
  select: (pageCount: number) => PdfPageShot[],
  widthPx = 1600,
): Promise<Blob[]> {
  // Lazy, like the letterhead import: pdf.js is ~1 Mo. The legacy build covers the Android WebView shell.
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs")
  // Same-origin worker file from the bundle — a `blob:` worker would be the production-only CSP failure.
  pdfjs.GlobalWorkerOptions.workerSrc = new URL(
    "pdfjs-dist/legacy/build/pdf.worker.min.mjs",
    import.meta.url,
  ).toString()

  const task = pdfjs.getDocument({ data: new Uint8Array(await pdf.arrayBuffer()) })
  try {
    const doc = await task.promise
    const shots = select(doc.numPages).filter((s) => s.page >= 0 && s.page < doc.numPages)
    const images: Blob[] = []
    for (const shot of shots) {
      const page = await doc.getPage(shot.page + 1)
      const full = page.getViewport({ scale: 1 })
      const region = shot.region ?? { x: 0, y: 0, width: full.width, height: full.height }
      const scale = widthPx / region.width
      const viewport = page.getViewport({ scale, offsetX: -region.x * scale, offsetY: -region.y * scale })
      const canvas = document.createElement("canvas")
      canvas.width = Math.round(region.width * scale)
      canvas.height = Math.round(region.height * scale)
      await page.render({ canvas, viewport, background: "#ffffff" }).promise
      images.push(
        await new Promise<Blob>((resolve, reject) =>
          canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("canvas"))), "image/png"),
        ),
      )
      // A canvas keeps its pixels (~14 Mo a page here) until resized; WebKit caps the total, so free them now.
      canvas.width = canvas.height = 0
    }
    return images
  } finally {
    await task.destroy()
  }
}
