import {
  Bot,
  Box,
  Camera,
  Gpu,
  Cpu,
  MonitorSmartphone,
  Network,
  Router,
  Server,
  Share2,
  Wifi,
  Zap,
} from "lucide-react";
import type { AssetType } from "@/lib/monitoringDiagram";

const ICONS: Record<AssetType, typeof Server> = {
  server: Server,
  switch: Share2,
  hub: Network,
  ups: Zap,
  access_point: Wifi,
  gateway: Router,
  edge: Cpu,
  camera: Camera,
  worker: Gpu,
  agent: Bot,
  custom: Box,
};

export function assetIcon(type: AssetType, size = 16) {
  const Icon = ICONS[type] ?? MonitorSmartphone;
  return <Icon size={size} />;
}
