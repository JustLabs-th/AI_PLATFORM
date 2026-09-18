import Image from "next/image";
import { LoginForm } from "@/components/auth/LoginForm";
import { VisionScanScene } from "@/components/three/VisionScanScene";

export default function LoginPage() {
  return (
    <main className="flex min-h-full flex-1 flex-col md:flex-row">
      {/* Branding side: very light purple surface + a subtle industrial/AI
          visual — a 3D vision-scan piece, restyled purple for this theme.
          Hidden on small screens: a WebGL canvas fighting a phone keyboard
          for viewport is a worse login experience than no hero at all. */}
      <div className="relative hidden flex-1 overflow-hidden bg-primary/5 md:block">
        <div className="absolute inset-0 [background-image:linear-gradient(rgba(109,40,217,0.06)_1px,transparent_1px),linear-gradient(90deg,rgba(109,40,217,0.06)_1px,transparent_1px)] [background-size:56px_56px]" />
        <VisionScanScene />
        <div className="pointer-events-none absolute inset-x-0 bottom-0 p-10">
          <Image src="/logo.png" alt="" width={48} height={48} className="mb-4" />
          <h2 className="text-2xl font-bold text-base-content">
            Industrial Vision &amp; Edge AI
          </h2>
          <p className="mt-2 max-w-sm text-base font-medium text-base-content/70">
            Model training, workflow deployment, and live inspection in one
            operational platform.
          </p>
        </div>
      </div>

      {/* Form panel */}
      <div className="flex flex-1 items-center justify-center bg-base-100 p-8">
        <LoginForm />
      </div>
    </main>
  );
}
