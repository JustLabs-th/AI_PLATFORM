"use client";

import { useState } from "react";
import { edgeUpdatesApi } from "@/lib/edgeUpdatesApi";

interface Props {
  busy: boolean;
  perform: (operation: () => Promise<unknown>) => Promise<boolean>;
}

export function PublishEdgeRelease({ busy, perform }: Props) {
  const [bundle, setBundle] = useState<File | null>(null);
  const [signature, setSignature] = useState<File | null>(null);
  const [message, setMessage] = useState("");
  const publish = async () => {
    if (!bundle || !signature) return;
    setMessage("");
    if (bundle.size > 256 * 1024 * 1024 || signature.size > 512) {
      setMessage("Choose a bundle up to 256 MB and its signature file up to 512 bytes."); return;
    }
    const ok = await perform(async () => edgeUpdatesApi.publish(bundle, (await signature.text()).trim()));
    if (ok) setMessage("Signed release published. Devices with Auto when idle enabled can select this version.");
  };
  return (
    <div className="border-t border-base-300 pt-3">
      <h3 className="text-sm font-semibold">Publish a signed release</h3>
      <p className="mb-2 text-xs text-base-content/60">Upload the release bundle and its signature. Keep the signing private key offline.</p>
      <p className="mb-2 text-xs">Devices set to Auto when idle can install a newly published compatible release.</p>
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        <label className="flex flex-col gap-1 text-xs">Bundle (.tar.gz)
          <input type="file" accept=".gz,.tgz" className="file-input file-input-sm w-full" disabled={busy}
            onChange={(event) => setBundle(event.target.files?.[0] ?? null)} />
        </label>
        <label className="flex flex-col gap-1 text-xs">Signature (.sig)
          <input type="file" accept=".sig" className="file-input file-input-sm w-full" disabled={busy}
            onChange={(event) => setSignature(event.target.files?.[0] ?? null)} />
        </label>
      </div>
      <button type="button" className="btn btn-sm mt-2" disabled={busy || !bundle || !signature} onClick={() => void publish()}>
        Publish release
      </button>
      {message && <p role="status" className="mt-2 text-xs">{message}</p>}
    </div>
  );
}
