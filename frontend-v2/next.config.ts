import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Next.js blocks cross-origin requests to dev-only assets/endpoints
  // (including the HMR websocket) by default — only `localhost` is allowed
  // out of the box. Viewing the dev server from this machine's own LAN IP
  // (http://192.168.89.222:3000/3001, e.g. to test from another device, or
  // just because "localhost" wasn't typed) trips that block, which is what
  // caused the `ws://192.168.89.222:.../\_next/hmr` connection failure —
  // the page itself still loads fine, only hot-reload is silently disabled.
  allowedDevOrigins: ["192.168.89.222"],
};

export default nextConfig;
