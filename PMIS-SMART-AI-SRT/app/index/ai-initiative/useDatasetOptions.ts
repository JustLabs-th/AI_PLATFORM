'use client';

// Shared by Model Training's dataset picker and Model Testing's "dataset to
// test against" picker — both need the same thing: a project's datasets
// with description + total size, for a searchable Autocomplete instead of a
// plain <Select> with just a name. Total size isn't a field the API
// returns (see DatasetsTab.tsx's own computeDatasetSizes for the same
// pattern) — it's summed client-side, in the background, from each
// dataset's own image list (metadata only, never image bytes), so the
// picker still opens instantly and sizes fill in as they resolve.
import { useEffect, useRef, useState } from 'react';
import { aiFetch } from '@/lib/aiAuth';

export interface DatasetOption {
  id: string;
  name: string;
  description?: string;
  image_count: number;
  size_bytes?: number; // undefined until the background sum resolves
}

export function useDatasetOptions(projectKey: string) {
  const [datasets, setDatasets] = useState<DatasetOption[]>([]);
  const [loading, setLoading] = useState(true);
  const cancelledRef = useRef(false);

  useEffect(() => {
    cancelledRef.current = false;
    setLoading(true);
    aiFetch(`/projects/${projectKey}/datasets`)
      .then((res) => res.json())
      .then((body) => {
        if (cancelledRef.current) return;
        const list: DatasetOption[] = Array.isArray(body?.data) ? body.data : [];
        setDatasets(list);
        list.forEach((ds) => {
          (async () => {
            try {
              const PAGE = 100;
              let offset = 0;
              let total = 0;
              for (;;) {
                const r = await aiFetch(`/projects/${projectKey}/datasets/${ds.id}/images?limit=${PAGE}&offset=${offset}`);
                if (!r.ok) break;
                const b = await r.json();
                const rows: { size_bytes?: number }[] = b.data || [];
                total += rows.reduce((sum, row) => sum + (row.size_bytes || 0), 0);
                if (rows.length < PAGE) break;
                offset += PAGE;
              }
              if (cancelledRef.current) return;
              setDatasets((prev) => prev.map((d) => (d.id === ds.id ? { ...d, size_bytes: total } : d)));
            } catch {
              // best-effort — that option just shows no size
            }
          })();
        });
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelledRef.current) setLoading(false);
      });
    return () => {
      cancelledRef.current = true;
    };
  }, [projectKey]);

  return { datasets, loading };
}

export function formatDatasetBytes(n?: number): string {
  if (n === undefined) return '';
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}
