"use client";

import { useCallback, useState } from "react";
import type { CameraPoint } from "@/components/three/FactoryMapScene";
import { randomId } from "@/lib/uuid";

/**
 * Owns the placed-camera-point list for the Factory Mapping page. In-memory
 * only for now — there is no backend endpoint yet to persist camera survey
 * points against a project/Edge, so a page refresh clears it. See plan.md
 * Phase 14 "Left" before wiring this to a real API.
 */
export function useFactoryMapPoints() {
  const [points, setPoints] = useState<CameraPoint[]>([]);

  const addPoint = useCallback((point: { x: number; z: number }) => {
    setPoints((current) => [
      ...current,
      { id: randomId(), x: point.x, z: point.z },
    ]);
  }, []);

  const removePoint = useCallback((id: string) => {
    setPoints((current) => current.filter((point) => point.id !== id));
  }, []);

  const clearPoints = useCallback(() => setPoints([]), []);

  return { points, addPoint, removePoint, clearPoints };
}
