import { aiFetch } from "@/lib/aiAuth";

// Ported from frontend/app/index/admin/python-packages/page.tsx —
// `/admin/python-packages*` + `/admin/package-settings` contract.
export interface PythonPackage {
  name: string;
  display_name: string;
  description: string;
  version_constraint?: string;
  allowed: boolean;
  added_by?: string;
  created_at: string;
  updated_at: string;
}

export interface PackageSettings {
  max_packages_per_workflow: number;
  allow_unlisted: boolean;
}

export interface PythonPackageFile {
  id: string;
  package_name: string;
  filename: string;
  size_bytes: number;
  sha256: string;
  uploaded_by: string;
  created_at: string;
}

export interface PackageInput {
  display_name: string;
  description: string;
  version_constraint: string;
  allowed: boolean;
}

function unwrap<T>(body: unknown): T {
  return (body as { data?: T })?.data ?? (body as T);
}

async function adminRequest<T>(path: string, init?: { method?: string; body?: unknown }): Promise<T> {
  const response = await aiFetch(path, init);
  const text = await response.text();
  let body: Record<string, unknown> = {};
  try {
    body = text ? JSON.parse(text) : {};
  } catch {
    body = { detail: text };
  }
  if (!response.ok) {
    const errors = body?.errors;
    const fields = Array.isArray(errors)
      ? errors
          .map((item: { location?: string; message?: string }) => [item.location, item.message].filter(Boolean).join(": "))
          .join(" · ")
      : "";
    throw new Error(
      fields ||
        (body?.detail as string) ||
        (body?.title as string) ||
        (body?.message as string) ||
        `Request failed (${response.status})`
    );
  }
  return unwrap<T>(body);
}

export function listPythonPackages(): Promise<PythonPackage[]> {
  return adminRequest<PythonPackage[]>("/admin/python-packages");
}

export function getPackageSettings(): Promise<PackageSettings> {
  return adminRequest<PackageSettings>("/admin/package-settings");
}

export function updatePackageSettings(input: PackageSettings): Promise<PackageSettings> {
  return adminRequest<PackageSettings>("/admin/package-settings", { method: "PUT", body: input });
}

export function createPythonPackage(input: PackageInput & { name: string }): Promise<PythonPackage> {
  return adminRequest<PythonPackage>("/admin/python-packages", { method: "POST", body: input });
}

export function updatePythonPackage(name: string, input: PackageInput): Promise<PythonPackage> {
  return adminRequest<PythonPackage>(`/admin/python-packages/${encodeURIComponent(name)}`, {
    method: "PUT",
    body: input,
  });
}

export function deletePythonPackage(name: string): Promise<void> {
  return adminRequest(`/admin/python-packages/${encodeURIComponent(name)}`, { method: "DELETE" });
}

export function listPackageFiles(name: string): Promise<PythonPackageFile[]> {
  return adminRequest<PythonPackageFile[]>(`/admin/python-packages/${encodeURIComponent(name)}/files`);
}

export function uploadPackageFile(name: string, file: File): Promise<PythonPackageFile> {
  const body = new FormData();
  body.append("file", file);
  return adminRequest<PythonPackageFile>(`/admin/python-packages/${encodeURIComponent(name)}/files`, {
    method: "POST",
    body,
  });
}

/** Downloads the prebuilt wheel(s) for this package straight from PyPI — no manual download/upload. */
export function fetchPackageFromPyPI(name: string, version: string): Promise<PythonPackageFile[]> {
  return adminRequest<PythonPackageFile[]>(`/admin/python-packages/${encodeURIComponent(name)}/fetch`, {
    method: "POST",
    body: version.trim() ? { version: version.trim() } : {},
  });
}

export function deletePackageFile(name: string, fileId: string): Promise<void> {
  return adminRequest(`/admin/python-packages/${encodeURIComponent(name)}/files/${encodeURIComponent(fileId)}`, {
    method: "DELETE",
  });
}
