import { Navbar } from "@/components/layout/Navbar";
import { Sidebar } from "@/components/layout/Sidebar";
import { RouteGuard } from "@/components/auth/RouteGuard";

/**
 * Shared shell for every authenticated route: a full-width Navbar on top,
 * then a daisyUI drawer (permanently open from `lg` up, a slide-in overlay
 * below it — pure CSS via the checkbox at #app-drawer) holding Sidebar +
 * page content. The Sidebar sits *below* the Navbar, not beside it full
 * height.
 *
 * daisyUI's mobile drawer overlay is `position: fixed; top: 0`, covering
 * the whole viewport by default — overridden below (`top-16` / `h-[calc(...)]`)
 * to start under the Navbar instead of covering it. That height (4rem) must
 * match Navbar's own `h-16`. The `lg:drawer-open` desktop sidebar is
 * `position: sticky` instead; `lg:h-full` stretches it to the drawer's full
 * height instead of shrinking to its own content.
 *
 * This root div uses `min-h-screen` (not `min-h-full`) and `flex-1`
 * deliberately: a chain of `min-h-full` (min-height: 100% of parent) does
 * NOT reliably give descendants a definite height to resolve their own
 * `h-full` against — `min-height` is a floor, not the "this box has a real
 * height now" signal percentage children need. `min-h-screen` (100vh) is
 * viewport-relative and definite regardless of ancestors; combined with
 * `flex-1` up the chain (see app/layout.tsx's body), every descendant here
 * gets a real resolved height, which is what let the Sidebar actually
 * stretch to the bottom instead of stopping at its own content height.
 *
 * The public Login page ("/") sits outside this group and renders neither.
 */
export default function AppLayout({ children }: { children: React.ReactNode }) {
  return (
    <RouteGuard>
      <div className="flex min-h-screen flex-1 flex-col">
        <Navbar />

        <div className="drawer flex-1 lg:drawer-open">
          <input id="app-drawer" type="checkbox" className="drawer-toggle" />

          <div className="drawer-content flex flex-1 flex-col">
            <main className="flex flex-1 flex-col">{children}</main>
          </div>

          <div className="drawer-side top-16 z-20 h-[calc(100dvh-4rem)] lg:top-0 lg:h-full">
            <label
              htmlFor="app-drawer"
              aria-label="Close sidebar"
              className="drawer-overlay"
            />
            <Sidebar />
          </div>
        </div>
      </div>
    </RouteGuard>
  );
}
