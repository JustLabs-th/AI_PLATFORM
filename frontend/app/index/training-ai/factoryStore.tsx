/**
 * factoryStore.ts
 * Shared state for Factory Mapping using Zustand.
 * Persists to /public/factory/markers.json via API route instead of localStorage.
 */

import { create } from "zustand";
import { getAuthHeaders } from "../../callback/index";

// ─── Types ────────────────────────────────────────────────────────────────────

export interface MarkerData {
  label: string;
  projectName: string;
  ipAddress: string;
  location: string;
  // Department this marker belongs to — stamped server-side from the
  // creator's own EMP_PROCESS on save, so it doesn't need to be set here.
  process?: string;
}

export interface FactoryMarker {
  id: string;
  position: { x: number; y: number };
  data: MarkerData;
}

// ─── API helpers ──────────────────────────────────────────────────────────────

const API_URL = "/api/factory-markers";

async function fetchMarkers(): Promise<FactoryMarker[]> {
  const res = await fetch(API_URL, { headers: getAuthHeaders() });
  if (!res.ok) return [];
  return res.json();
}

async function saveMarkers(markers: FactoryMarker[]): Promise<void> {
  await fetch(API_URL, {
    method: "POST",
    headers: getAuthHeaders(),
    body: JSON.stringify(markers),
  });
}

// ─── Store ────────────────────────────────────────────────────────────────────

interface FactoryStore {
  markers: FactoryMarker[];
  hydrated: boolean;
  hydrate: () => Promise<void>;
  addMarker: (marker: FactoryMarker) => void;
  updateMarker: (id: string, data: Partial<MarkerData>) => void;
  removeMarker: (id: string) => void;
}

export const useFactoryStore = create<FactoryStore>()((set, get) => ({
  markers: [],
  hydrated: false,

  // โหลด markers จาก JSON file ผ่าน API
  hydrate: async () => {
    const markers = await fetchMarkers();
    set({ markers, hydrated: true });
  },

  addMarker: (marker) => {
    const next = [...get().markers, marker];
    set({ markers: next });
    saveMarkers(next);
  },

  updateMarker: (id, data) => {
    const next = get().markers.map((m) =>
      m.id === id ? { ...m, data: { ...m.data, ...data } } : m
    );
    set({ markers: next });
    saveMarkers(next);
  },

  removeMarker: (id) => {
    const next = get().markers.filter((m) => m.id !== id);
    set({ markers: next });
    saveMarkers(next);
  },
}));