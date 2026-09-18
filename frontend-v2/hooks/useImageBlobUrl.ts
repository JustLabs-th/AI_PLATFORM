"use client";

import { useEffect, useState } from "react";
import { fetchImageBlobUrl } from "@/lib/imagesApi";

/**
 * Fetches one image's bytes (JWT-gated, so not a plain <img src>) and hands
 * back an object URL — revoked automatically when imageId changes or this
 * unmounts, so browsing many images in a session doesn't leak blob memory.
 */
export function useImageBlobUrl(imageId: string | null) {
  const [url, setUrl] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    let cancelled = false;
    let objectUrl: string | null = null;

    // Deferred to a microtask so the reset below runs in a callback rather
    // than synchronously in the effect body (react-hooks/set-state-in-effect)
    // — same house pattern as hooks/useProjects.ts's refresh() call.
    Promise.resolve().then(() => {
      if (cancelled) return;
      if (!imageId) {
        setUrl(null);
        return;
      }
      setLoading(true);
      fetchImageBlobUrl(imageId)
        .then((blobUrl) => {
          if (cancelled) {
            URL.revokeObjectURL(blobUrl);
            return;
          }
          objectUrl = blobUrl;
          setUrl(blobUrl);
        })
        .catch(() => {
          if (!cancelled) setUrl(null);
        })
        .finally(() => {
          if (!cancelled) setLoading(false);
        });
    });

    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [imageId]);

  return { url, loading };
}
