/**
 * Where an Edge's local display page lives. The Edge agent serves it at :9090/display (the local status
 * server), behind its own sign-in, so a link here carries no credentials: the browser asks for them.
 */
export const EDGE_LOCAL_PORT = 9090;

export type DisplayTarget = "network" | "location" | "loopback";

const IPV4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;
const IPV6 = /^[0-9a-fA-F:]+$/;
// A host name as the browser reports it for the current page: letters, digits, dots and dashes, or [ipv6].
const HOST = /^(?:[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?)*|\[[0-9a-fA-F:]+\])$/;

/** The address an Edge reported, as a URL host; null unless it really is an IP address (it is untrusted input). */
function ipHost(value: string | null | undefined): string | null {
  const text = (value ?? "").trim();
  const v4 = IPV4.exec(text);
  if (v4) return v4.slice(1).every((part) => Number(part) <= 255) ? text : null;
  if (text.includes(":") && text.length <= 45 && IPV6.test(text)) return `[${text}]`;
  return null;
}

/**
 * The display URL for one of the three ways to reach it, or null when that way is not available:
 * - network: the Edge's own address from its heartbeat;
 * - location: the host this page was opened from (for a browser on the Edge, or a host that also serves :9090);
 * - loopback: 127.0.0.1, for a browser running on the Edge itself.
 */
export function edgeDisplayUrl(
  target: DisplayTarget,
  edgeAddress: string | null | undefined,
  locationHostname: string
): string | null {
  const host =
    target === "network"
      ? ipHost(edgeAddress)
      : target === "location"
        ? HOST.test(locationHostname)
          ? locationHostname
          : null
        : "127.0.0.1";
  return host ? `http://${host}:${EDGE_LOCAL_PORT}/display` : null;
}

/** A dashboard's "Show on Edge" setting (definition.edge_display). */
export interface EdgeDisplayMapping {
  enabled?: boolean;
  edge_ids?: string[];
}

/**
 * The Edges that show a dashboard, by the rule the backend uses to decide what an Edge pulls
 * (ai-service `ShownOnEdge`): not enabled shows on none; enabled with no Edge picked shows on every Edge of the
 * project; otherwise only the picked ones.
 */
export function edgesShowingDashboard<E extends { id: string }>(edges: E[], mapping: EdgeDisplayMapping | undefined): E[] {
  if (!mapping?.enabled) return [];
  const picked = mapping.edge_ids ?? [];
  return picked.length === 0 ? edges : edges.filter((edge) => picked.includes(edge.id));
}
