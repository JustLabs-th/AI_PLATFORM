"use client";

// Edit-mode node rendering + the drag-and-drop sidebar palette for the SCADA
// diagram editor (scada.tsx). Split out verbatim from scada.tsx — no
// behavior change, just moved so the editor's main file isn't also the home
// for every node type's icon/color wiring.
import React from "react";
import { Typography, Box } from "@mui/material";
import CloudIcon from "@mui/icons-material/Cloud";
import LinkedCameraIcon from "@mui/icons-material/LinkedCamera";
import { Storage, Memory, BugReport, TextFields, CropFree, Layers } from "@mui/icons-material";
import PrecisionManufacturingIcon from "@mui/icons-material/PrecisionManufacturing";
import LocalOfferIcon from "@mui/icons-material/LocalOffer";
import AlignHorizontalCenterIcon from "@mui/icons-material/AlignHorizontalCenter";
import HorizontalRuleIcon from "@mui/icons-material/HorizontalRule";
import CropSquareIcon from "@mui/icons-material/CropSquare";
import RoundedCornerIcon from "@mui/icons-material/RoundedCorner";
import CircleIcon from "@mui/icons-material/RadioButtonUnchecked";
import {
  UniversalTagNode, UniversalLineNode, UniversalGroupNode, UniversalTextNode,
  UniversalZoneNode, UniversalRackServerNode, UniversalBaseNode, TenServerRackIcon, MqttBrokerNode,
  UniversalValveNode, UniversalShapeNode
} from "../node/page";
import { ValveIcon } from "../node/valve";

// Palette-sized versions of the hand-drawn shapes ShapeConfigPanel also
// uses for its variant picker — MUI has no plain rhombus/stadium icon.
// border uses currentColor so the sidebar's forced `color: item.color`
// override (see the "& svg, & *" selector on the palette icon box) tints
// these the same way it tints every MUI SVG icon there.
function PaletteDiamondIcon() {
  return <Box sx={{ width: 16, height: 16, border: "2px solid currentColor", transform: "rotate(45deg)" }} />;
}
function PaletteStadiumIcon() {
  return <Box sx={{ width: 24, height: 13, border: "2px solid currentColor", borderRadius: "999px" }} />;
}
// Mirrors UniversalShapeNode's own two-layer cylinder rendering (a body cap
// can't express "flat sides, elliptical top" with one border-radius) so the
// palette icon actually looks like what dragging it produces, instead of
// MUI's unrelated Storage/server icon.
function PaletteCylinderIcon() {
  return (
    <Box sx={{ width: 19, height: 18, position: "relative" }}>
      <Box sx={{
        position: "absolute", top: "24%", left: 0, right: 0, bottom: 0,
        border: "2px solid currentColor", borderTop: "none",
        borderRadius: "0 0 50% 50% / 0 0 35% 35%",
      }} />
      <Box sx={{
        position: "absolute", top: 0, left: 0, right: 0, height: "46%",
        border: "2px solid currentColor", borderRadius: "50%",
      }} />
    </Box>
  );
}

// ==================== EDIT MODE - nodeTypes Configuration ====================
// Every entry is React.memo'd — scada.tsx's config dialog calls setTempData()
// on every keystroke/drag (e.g. the native color picker in ShapeConfigPanel
// fires its input event continuously while dragging), which re-renders the
// whole editor. Without memoization every node on the canvas — icon SVGs and
// all — re-renders on every one of those events too, which is what made
// dragging the color picker (and, more subtly, typing in any text field)
// feel stuttery. Mirrors the same fix already applied to the view-mode
// nodeTypes in scada-ai/page.tsx.
const LineNodeEdit       = React.memo((props: any) => <UniversalLineNode {...props} isViewMode={false} />);
const GroupNodeEdit      = React.memo((props: any) => <UniversalGroupNode {...props} isViewMode={false} />);
const ZoneNodeEdit       = React.memo((props: any) => <UniversalZoneNode {...props} isViewMode={false} />);
const TextNodeEdit       = React.memo((props: any) => <UniversalTextNode {...props} isViewMode={false} />);
const TagNodeEdit        = React.memo((props: any) => <UniversalTagNode {...props} isViewMode={false} />);
const RackServerEdit     = React.memo((props: any) => <UniversalRackServerNode {...props} isViewMode={false} />);
const WebServerEdit      = React.memo((props: any) => (
  <UniversalBaseNode {...props} icon={CloudIcon} color="#1976d2" isViewMode={false}>
    <Typography sx={{ fontSize: "8px", textAlign: "center" }}>{props.data.ipAddress || ""}</Typography>
  </UniversalBaseNode>
));
const DatabaseEdit       = React.memo((props: any) => (
  <UniversalBaseNode {...props} icon={Storage} color="#2e7d32" isViewMode={false}>
    <Typography sx={{ fontSize: "8px", textAlign: "center" }}>{props.data.dbName || ""}</Typography>
  </UniversalBaseNode>
));
const ServiceAiEdit      = React.memo((props: any) => (
  <UniversalBaseNode {...props} icon={Memory} color="#ed6c02" isViewMode={false}>
    <Typography sx={{ fontSize: "8px", textAlign: "center", whiteSpace: "nowrap", bgcolor: "#000000", px: 0.5, mt: 0.5, borderRadius: "2px" }}>
      {props.data.modelName || ""}
    </Typography>
  </UniversalBaseNode>
));
const GstreamEdit        = React.memo((props: any) => (
  <UniversalBaseNode {...props} icon={LinkedCameraIcon} color="#9c27b0" isViewMode={false}>
    <Typography sx={{ fontSize: "8px", textAlign: "center" }}>{props.data.cameraName || ""}</Typography>
  </UniversalBaseNode>
));
const DebugEdit          = React.memo((props: any) => <UniversalBaseNode {...props} icon={BugReport} color="#d32f2f" isViewMode={false} />);
const PrecisionMfgEdit   = React.memo((props: any) => (
  <UniversalBaseNode {...props} icon={PrecisionManufacturingIcon} color="#4caf50" isViewMode={false}>
    <Typography sx={{ fontSize: "8px", textAlign: "center", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
      {props.data.machineName || ""}
    </Typography>
  </UniversalBaseNode>
));
const MqttBrokerEdit     = React.memo((props: any) => <MqttBrokerNode {...props} isViewMode={false} />);
const ValveEdit          = React.memo((props: any) => <UniversalValveNode {...props} isViewMode={false} />);
const ShapeNodeEdit      = React.memo((props: any) => <UniversalShapeNode {...props} isViewMode={false} />);

export const nodeTypes = {
  lineNode: LineNodeEdit,
  groupNode: GroupNodeEdit,
  zoneNode: ZoneNodeEdit,
  textNode: TextNodeEdit,
  tagNode: TagNodeEdit,
  rackServer: RackServerEdit,
  webServer: WebServerEdit,
  database: DatabaseEdit,
  serviceAi: ServiceAiEdit,
  gstream: GstreamEdit,
  debug: DebugEdit,
  precisionMfg: PrecisionMfgEdit,
  mqttBroker: MqttBrokerEdit,
  "valve-twoway": ValveEdit,
  "valve-gate": ValveEdit,
  shapeNode: ShapeNodeEdit,
};

// ==================== Sidebar palette (drag-and-drop) ====================
export const nodeItems = [
  { type: "webServer",    label: "Web Server",    icon: <CloudIcon />,                  color: "#1976d2" },
  { type: "groupNode",    label: "Group Box",     icon: <CropFree />,                   color: "#0288d1" },
  { type: "zoneNode",     label: "Color Zone",    icon: <Layers />,                     color: "#00897b" },
  { type: "database",     label: "Database",      icon: <Storage />,                    color: "#2e7d32" },
  { type: "precisionMfg", label: "Manufacturing", icon: <PrecisionManufacturingIcon />, color: "#4caf50" },
  { type: "serviceAi",    label: "AI Service (Run time)",    icon: <Memory />,                     color: "#ed6c02" },
  { type: "tagNode",      label: "System Tag",    icon: <LocalOfferIcon />,             color: "#f57f17" },
  { type: "gstream",      label: "GStream Cam",   icon: <LinkedCameraIcon />,           color: "#9c27b0" },
  { type: "mqttBroker",  label: "MQTT Broker",    icon: <AlignHorizontalCenterIcon />,  color: "#7c4dff" },
  { type: "textNode",     label: "Text Label",    icon: <TextFields />,                 color: "#455a64" },
  { type: "valve-twoway", label: "Gateway", icon: <ValveIcon variant="two-way" state="closed" color="#888" size={32}/>, color: "#888" },
  { type: "lineNode",     label: "Straight Line", icon: <HorizontalRuleIcon />,         color: "#546e7a" },
  { type: "rackServer",   label: "Rack Server",   icon: <TenServerRackIcon size={50} />,color: "#37474f" },
  { type: "shapeNode", variant: "rect",     label: "Rectangle",         icon: <CropSquareIcon />,    color: "#90a4ae" },
  { type: "shapeNode", variant: "rounded",  label: "Rounded Rectangle", icon: <RoundedCornerIcon />, color: "#90a4ae" },
  { type: "shapeNode", variant: "stadium",  label: "Stadium",           icon: <PaletteStadiumIcon />,color: "#90a4ae" },
  { type: "shapeNode", variant: "circle",   label: "Circle",            icon: <CircleIcon />,        color: "#90a4ae" },
  { type: "shapeNode", variant: "diamond",  label: "Diamond",           icon: <PaletteDiamondIcon />,color: "#90a4ae" },
  { type: "shapeNode", variant: "cylinder", label: "Cylinder",          icon: <PaletteCylinderIcon />,color: "#90a4ae" },
  
  //{ type: "valve-gate",   label: "Gateway",  icon: <ValveIcon variant="gate"   state="closed" color="#888" size={35}/>, color: "#888" },
];
