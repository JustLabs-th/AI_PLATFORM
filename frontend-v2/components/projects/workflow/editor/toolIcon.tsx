import { Camera, Database, Globe, Ruler, ScrollText, Shapes, Wrench } from "lucide-react";

export function toolIcon(type = "") {
  const k = type.toLowerCase();
  if (k.includes("camera")) return <Camera size={15} />;
  if (k.includes("model")) return <Shapes size={15} />;
  if (k.includes("measure")) return <Ruler size={15} />;
  if (k.includes("http")) return <Globe size={15} />;
  if (k.includes("db") || k.includes("database") || k.includes("storage")) return <Database size={15} />;
  if (k.includes("log") || k.includes("event")) return <ScrollText size={15} />;
  return <Wrench size={15} />;
}
