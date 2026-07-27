import { useEffect, useState } from "react";

export interface PdfBackgroundResult {
  dataUrl: string | null;
  width: number;
  height: number;
  loading: boolean;
  error: string | null;
}

// ── Module-level cache ──
const pdfCache = new Map<string, { dataUrl: string; width: number; height: number }>();

export function usePdfBackground(pdfUrl: string, scale = 2): PdfBackgroundResult {
  const cacheKey = `${pdfUrl}@${scale}`;
  const cached = pdfCache.get(cacheKey);

  const [result, setResult] = useState<PdfBackgroundResult>({
    dataUrl: cached?.dataUrl ?? null,
    width: cached?.width ?? 0,
    height: cached?.height ?? 0,
    loading: !cached,
    error: null,
  });

  useEffect(() => {
    if (pdfCache.has(cacheKey)) return;

    let cancelled = false;

    async function load() {
      try {
        const pdfjsLib = await import("pdfjs-dist");
        pdfjsLib.GlobalWorkerOptions.workerSrc = "/pdf.worker.min.mjs";

        const pdf = await pdfjsLib.getDocument(pdfUrl).promise;
        const page = await pdf.getPage(1);
        const viewport = page.getViewport({ scale });

        const canvas = document.createElement("canvas");
        canvas.width = viewport.width;
        canvas.height = viewport.height;
        const ctx = canvas.getContext("2d")!;

        ctx.fillStyle = "#ffffff";
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        await page.render({ canvasContext: ctx, viewport, canvas: canvas }).promise;

        if (cancelled) return;

        const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
        const d = imageData.data;

        for (let i = 0; i < d.length; i += 4) {
          const r = d[i];
          const g = d[i + 1];
          const b = d[i + 2];
          const brightness = (r * 299 + g * 587 + b * 114) / 1000;

          if (brightness >= 220) {
            d[i + 3] = 0;
          } else {
            const t = 1 - brightness / 220;
            const grey = Math.round(140 + t * 60);
            d[i] = grey;
            d[i + 1] = grey;
            d[i + 2] = grey;
            d[i + 3] = Math.round(180 + t * 75);
          }
        }

        ctx.putImageData(imageData, 0, 0);

        if (cancelled) return;

        const dataUrl = canvas.toDataURL("image/png");
        const entry = { dataUrl, width: viewport.width, height: viewport.height };

        pdfCache.set(cacheKey, entry);

        setResult({ dataUrl, width: viewport.width, height: viewport.height, loading: false, error: null });
      } catch (err) {
        if (!cancelled) {
          setResult((prev) => ({ ...prev, loading: false, error: String(err) }));
        }
      }
    }

    load();
    return () => { cancelled = true; };
  }, [cacheKey]);

  return result;
}