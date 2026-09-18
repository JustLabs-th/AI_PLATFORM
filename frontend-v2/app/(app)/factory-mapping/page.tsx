"use client";

import { Camera, MapPin, Trash2 } from "lucide-react";
import { FactoryMapScene } from "@/components/three/FactoryMapScene";
import { useFactoryMapPoints } from "@/hooks/useFactoryMapPoints";

/**
 * Simple 3D camera-placement tool over the factory floor plan
 * (public/factory-map/srt-layout.png — the real CAD site layout, background
 * removed). Click the plan to drop a camera marker; the list on the right
 * is the source of truth (see useFactoryMapPoints). Not yet wired to a
 * backend — see plan.md Phase 14.
 */
export default function FactoryMappingPage() {
  const { points, addPoint, removePoint, clearPoints } = useFactoryMapPoints();

  return (
    <main className="flex flex-1 flex-col lg:flex-row">
      <div className="relative flex-1 border-b border-base-300 lg:border-r lg:border-b-0">
        <FactoryMapScene points={points} onPlacePoint={addPoint} />
        <div className="pointer-events-none absolute top-4 left-4 flex items-center gap-2 rounded-field bg-base-100/80 px-3 py-1.5 text-xs text-base-content/70 backdrop-blur">
          <MapPin size={14} className="text-primary" />
          Click the floor plan to place a camera &middot; drag to orbit &middot; scroll to zoom
        </div>
      </div>

      <aside className="flex w-full flex-col lg:w-80">
        <div className="flex items-center justify-between border-b border-base-300 px-4 py-3">
          <h1 className="flex items-center gap-2 text-sm font-semibold">
            <Camera size={16} className="text-primary" />
            Camera points
            <span className="badge badge-ghost badge-sm font-mono">{points.length}</span>
          </h1>
          {points.length > 0 && (
            <button
              type="button"
              onClick={clearPoints}
              className="btn btn-ghost btn-xs text-error"
            >
              Clear all
            </button>
          )}
        </div>

        <ul className="flex-1 overflow-y-auto p-2">
          {points.length === 0 && (
            <li className="px-2 py-6 text-center text-sm text-base-content/40">
              No cameras placed yet.
            </li>
          )}
          {points.map((point, index) => (
            <li
              key={point.id}
              className="mb-1 flex items-center justify-between gap-2 rounded-field px-3 py-2 hover:bg-base-200"
            >
              <div className="min-w-0">
                <p className="text-sm font-medium">Camera {index + 1}</p>
                <p className="font-mono text-xs text-base-content/50">
                  x {point.x.toFixed(2)}, z {point.z.toFixed(2)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => removePoint(point.id)}
                aria-label={`Remove camera ${index + 1}`}
                className="btn btn-ghost btn-square btn-xs text-base-content/50 hover:text-error"
              >
                <Trash2 size={14} />
              </button>
            </li>
          ))}
        </ul>
      </aside>
    </main>
  );
}
