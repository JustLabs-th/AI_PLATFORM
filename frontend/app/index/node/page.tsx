"use client";

import React, { useState, useEffect, useCallback} from 'react';
import { Button, Box, Typography, Menu, MenuItem, Dialog, DialogTitle, DialogContent,CircularProgress, useTheme } from '@mui/material';
import { Handle, Position, NodeResizer, useReactFlow } from '@xyflow/react';
import { CheckHealth, controlModules, getCaptureStatus } from '../../callback/index';
import AlignHorizontalCenterIcon from '@mui/icons-material/AlignHorizontalCenter';
import { showSnackbar } from "@/components/snackbar";
import { useAlertDialog } from "@/components/AlertDialog";
import { subscribeMqtt } from "../../hooks/mqttSharedConnection";
import { ValveIcon, ValveVariant, ValveState } from "./valve"; 

// ==================== INTERFACES ====================
interface BaseNodeProps {
  data: any;
  selected?: boolean;
  id?: string;
}

interface NodeMode {
  isViewMode?: boolean;
}

// ==================== SERVER RACK ICON ====================
interface ServerRackIconProps extends React.SVGProps<SVGSVGElement> {
  size?: number | string;
  color?: string;
  stat?: boolean;
}


export const UniversalValveNode: React.FC<BaseNodeProps & NodeMode> = ({
  data, selected, id, isViewMode = false,
}) => {
  const theme = useTheme();
  const isDark = theme.palette.mode === "dark";
  const [isHovered, setIsHovered] = React.useState(false);

  const color = isViewMode
    ? data.isOnline === false ? "#f44336" : "#9c27b0"
    : "#888";

  const normalizedRot = (((data.rotation as number) || 0) % 360 + 360) % 360;
  const isVertical = normalizedRot === 90 || normalizedRot === 270;

  // Handle ที่ active ตาม rotation — border blends with the canvas background,
  // so it must follow the theme instead of assuming a dark canvas.
  const activeHandleStyle = {
    width: 10, height: 10,
    background: "#ccc",
    border: `2px solid ${isDark ? "#121212" : "#f2f3f5"}`,
    opacity: isViewMode ? 0 : isHovered ? 1 : 0,
    transition: "opacity 0.2s",
    zIndex: 20,
  };

  const inactiveHandleStyle = {
    width: 10, height: 10,
    background: "transparent",
    border: "none",
    opacity: 0,
    pointerEvents: "none" as const,
  };

  const hiddenHandleStyle = {
    visibility: "hidden" as const,
    background: "transparent",
    border: "none",
  };

  return (
    <Box
      onMouseEnter={() => !isViewMode && setIsHovered(true)}
      onMouseLeave={() => !isViewMode && setIsHovered(false)}
      sx={{
        width: 30, height: 30,
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        position: "relative",
        cursor: isHovered && !isViewMode ? "all-scroll" : "default",
        filter: selected && !isViewMode ? `drop-shadow(0 0 8px ${data.color || "#888"})` : "none",
      }}
    >
    {/* Left */}
    <Handle
      type="target"
      position={Position.Left}
      id="in-h"
      style={isViewMode ? hiddenHandleStyle : (!isVertical ? { ...activeHandleStyle, left: 2 } : inactiveHandleStyle)}
    />
    <Handle
      type="source"
      position={Position.Left}
      id="out-h-left"
      style={isViewMode ? hiddenHandleStyle : (!isVertical ? { ...activeHandleStyle, background: "transparent", border: "none", left: 2 } : inactiveHandleStyle)}
    />

    {/* Right */}
    <Handle
      type="source"
      position={Position.Right}
      id="out-h"
      style={isViewMode ? hiddenHandleStyle : (!isVertical ? { ...activeHandleStyle, right: 2 } : inactiveHandleStyle)}
    />
    <Handle
      type="target"
      position={Position.Right}
      id="in-h-right"
      style={isViewMode ? hiddenHandleStyle : (!isVertical ? { ...activeHandleStyle, background: "transparent", border: "none", right: 2 } : inactiveHandleStyle)}
    />

    {/* Top */}
    <Handle
      type="target"
      position={Position.Top}
      id="in-v"
      style={isViewMode ? hiddenHandleStyle : (isVertical ? { ...activeHandleStyle, top: 2 } : inactiveHandleStyle)}
    />
    <Handle
      type="source"
      position={Position.Top}
      id="out-v-top"
      style={isViewMode ? hiddenHandleStyle : (isVertical ? { ...activeHandleStyle, background: "transparent", border: "none", top: 2 } : inactiveHandleStyle)}
    />

    {/* Bottom */}
    <Handle
      type="source"
      position={Position.Bottom}
      id="out-v"
      style={isViewMode ? hiddenHandleStyle : (isVertical ? { ...activeHandleStyle, bottom: 2 } : inactiveHandleStyle)}
    />
    <Handle
      type="target"
      position={Position.Bottom}
      id="in-v-bot"
      style={isViewMode ? hiddenHandleStyle : (isVertical ? { ...activeHandleStyle, background: "transparent", border: "none", bottom: 2 } : inactiveHandleStyle)}
    />

      <Box sx={{
        transform: `rotate(${(data.rotation as number) || 0}deg)`,
        transition: "transform 0.15s ease",
        lineHeight: 0,
        pointerEvents: "none",
      }}>
        <ValveIcon
          variant={(data.variant as ValveVariant) || "ball"}
          state={(data.valveState as ValveState) || "open"}
          color={color}
          size={40}
        />
      </Box>
      <Typography sx={{
        position: "absolute",
        bottom: -14,
        fontSize: "8px",
        color: data.valveState === "open" ? "#4caf50"
            : data.valveState === "closed" ? "#f44336"
            : "#ff9800",
        fontWeight: 700,
        letterSpacing: 0.5,
        whiteSpace: "nowrap",
      }}>
        {(data.valveState as string || "open").toUpperCase()}
      </Typography>
          {data.label && (
        <Typography sx={{
          position: "absolute",
          top: -17,
          fontSize: "8px",
          color: isDark ? "#ccc" : "#444",
          fontWeight: 600,
          letterSpacing: 0.5,
          whiteSpace: "nowrap",
          textAlign: "center",
          width: "max-content",
          left: "50%",
          transform: "translateX(-50%)",
        }}>
          {data.label as string}
        </Typography>
      )}

    </Box>
  );
};

export const MqttBrokerNode: React.FC<BaseNodeProps & NodeMode> = ({ data, id, isViewMode = false }) => {
  const theme = useTheme();
  const isDark = theme.palette.mode === "dark";
  const allMessagesRef = React.useRef<any[]>([]);
  const [displayedMessages, setDisplayedMessages] = useState<any[]>([]);
  const detectionResetTimer = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const [msgPerSec, setMsgPerSec] = useState(0);
  const [isOnline,  setIsOnline]  = useState<boolean | null>(null);
  const [hasDetection, setHasDetection] = useState(false);
  const [openPanel, setOpenPanel] = useState(false);
  const [clickPosition, setClickPosition] = useState<{ x: number; y: number } | null>(null);
  const [isHovered, setIsHovered] = useState(false);
  const logBoxRef = React.useRef<HTMLDivElement>(null);

  const isPausedRef = React.useRef(false);
  const [isPausedUI, setIsPausedUI] = useState(false);

  const togglePause = () => {
    const next = !isPausedRef.current;
    isPausedRef.current = next;
    setIsPausedUI(next);
    if (!next) {
      setDisplayedMessages([...allMessagesRef.current]);
      setTimeout(() => {
        if (logBoxRef.current) {
          logBoxRef.current.scrollTop = logBoxRef.current.scrollHeight;
        }
      }, 50);
    }
  };

  const { getNodes, getEdges } = useReactFlow();

  const getServiceAiIp = useCallback((): string | null => {
    const allEdges = getEdges();
    const allNodes = getNodes();
    const edge = allEdges.find(e => e.source === id || e.target === id);
    if (!edge) return null;
    const otherId = edge.source === id ? edge.target : edge.source;
    const other = allNodes.find(n => n.id === otherId);
    return other?.type === "serviceAi"
      ? (other.data?.ipAddress as string) ?? null
      : null;
  }, [id, getEdges, getNodes]);

  const ip = getServiceAiIp() ?? (data.ipAddress as string | undefined);

  const color = hasDetection
    ? "#4caf50"
    : isOnline === true  ? "#888"
    : isOnline === false ? "#f44336"
    : "#757575";

useEffect(() => {
  if (!isViewMode || !ip) return;

  const unsubscribe = subscribeMqtt(
    ip,
    (d: any) => {
      const hasAny = Array.isArray(d.detections) && d.detections.length > 0;
      if (hasAny) {
        setHasDetection(true);
        if (detectionResetTimer.current) clearTimeout(detectionResetTimer.current);
        detectionResetTimer.current = setTimeout(() => setHasDetection(false), 2000);
      }
      allMessagesRef.current = [...allMessagesRef.current.slice(-99), d];
      if (!isPausedRef.current) {
        setDisplayedMessages([...allMessagesRef.current]);
      }
    },
    (rate: number) => setMsgPerSec(rate)  // ← เพิ่มตรงนี้
  );

  setIsOnline(true);
  return () => unsubscribe();
}, [isViewMode, ip]);

  useEffect(() => {
    if (logBoxRef.current) {
      logBoxRef.current.scrollTop = logBoxRef.current.scrollHeight;
    }
  }, [displayedMessages]);

  const handleStyle = {
    width: 9, height: 9,
    background: "#ccc",
    border: `2px solid ${isDark ? "#121212" : "#f2f3f5"}`,
    opacity: isHovered ? 1 : 0,
    transition: "opacity 0.2s",
    zIndex: 20,
  };

  const hiddenHandleStyle = {
    visibility: "hidden" as const,
    background: "transparent",
    border: "none",
  };

  // ── EDIT MODE ──────────────────────────────────────────────────────────────
if (!isViewMode) {
  return (
    <Box
      onMouseEnter={() => setIsHovered(true)}
      onMouseLeave={() => setIsHovered(false)}
      sx={{ display: "flex", flexDirection: "column", alignItems: "center", position: "relative", cursor: isHovered ? "all-scroll" : "pointer" }}
    >
      <Box sx={{ width: 55, height: 55, display: "flex", justifyContent: "center", alignItems: "center", position: "relative" }}>
        <AlignHorizontalCenterIcon sx={{ fontSize: 35, color: "#888" }} />
        <Handle type="target" position={Position.Top}    id="t-t" style={{ ...handleStyle, top: "30%", left: "50%", transform: "translate(-50%, -50%)" }} />
        <Handle type="source" position={Position.Top}    id="t-s" style={{ ...handleStyle, top: "30%", left: "50%", transform: "translate(-50%, -50%)", background: "transparent", border: "none" }} />
        <Handle type="target" position={Position.Bottom} id="b-t" style={{ ...handleStyle, bottom: "30%", left: "50%", transform: "translate(-50%, 50%)" }} />
        <Handle type="source" position={Position.Bottom} id="b-s" style={{ ...handleStyle, bottom: "30%", left: "50%", transform: "translate(-50%, -50%)", background: "transparent", border: "none" }} />
        <Handle type="target" position={Position.Left}   id="l-t" style={{ ...handleStyle, left: "25%", top: "50%", transform: "translate(-50%, -50%)" }} />
        <Handle type="source" position={Position.Left}   id="l-s" style={{ ...handleStyle, left: "25%", top: "50%", transform: "translate(-50%, -50%)", background: "transparent", border: "none" }} />
        <Handle type="target" position={Position.Right}  id="r-t" style={{ ...handleStyle, right: "25%", top: "50%", transform: "translate(50%, -50%)" }} />
        <Handle type="source" position={Position.Right}  id="r-s" style={{ ...handleStyle, right: "25%", top: "50%", transform: "translate(50%, -50%)", background: "transparent", border: "none" }} />
      </Box>
    </Box>
  );
}

  // ── VIEW MODE ──────────────────────────────────────────────────────────────
  return (
    <>
      <Box
        onClick={(e) => {
          setClickPosition({ x: e.clientX, y: e.clientY });
          setOpenPanel(true);
        }}
        sx={{ display: "flex", flexDirection: "column", alignItems: "center", cursor: "pointer", position: "relative" }}
      >
        <Handle type="target" position={Position.Top}    id="t-t" style={{ ...hiddenHandleStyle, top: "35%" }} />
        <Handle type="source" position={Position.Top}    id="t-s" style={{ ...hiddenHandleStyle, top: "35%" }} />
        <Handle type="target" position={Position.Bottom} id="b-t" style={{ ...hiddenHandleStyle, bottom: "35%" }} />
        <Handle type="source" position={Position.Bottom} id="b-s" style={{ ...hiddenHandleStyle, bottom: "35%" }} />
        <Handle type="target" position={Position.Left}   id="l-t" style={{ ...hiddenHandleStyle, left: "35%" }} />
        <Handle type="source" position={Position.Left}   id="l-s" style={{ ...hiddenHandleStyle, left: "35%" }} />
        <Handle type="target" position={Position.Right}  id="r-t" style={{ ...hiddenHandleStyle, right: "35%" }} />
        <Handle type="source" position={Position.Right}  id="r-s" style={{ ...hiddenHandleStyle, right: "35%" }} />

        <Typography sx={{ fontSize: "9px", color: isDark ? "#fff" : "#222", fontWeight: 700 }}>
          {data.brokerName || "MQTT Broker"}
        </Typography>
        <Typography sx={{ fontSize: "9px",
          color,
          transition: "color 0.1s, filter 0.3s",
          animation: hasDetection ? "mqttDetPulse 0.6s infinite" : "none",
          "@keyframes mqttDetPulse": {
            "0%,100%": { opacity: 1 },
            "50%":     { opacity: 0.2 },
          } }}>
          {msgPerSec} msg/s
        </Typography>
        <AlignHorizontalCenterIcon sx={{  fontSize: 26, color: isOnline === false ? "#f44336" : color}} />
      </Box>

      <Dialog
        open={openPanel}
        hideBackdrop
        onClose={() => setOpenPanel(false)}
        PaperProps={{
          sx: {
            position: "fixed",
            left: clickPosition?.x || "50%",
            top:  clickPosition?.y || "50%",
            transform: clickPosition ? "none" : "translate(-50%, -50%)",
            m: 0, width: 800, maxWidth: "95vw",
            bgcolor: "#FFE8BF", color: "#000",
            borderRadius: 0, border: "3px solid #5C5C5C",
            boxShadow: "4px 4px 8px rgba(0,0,0,0.25)",
          },
        }}
      >
        <DialogTitle sx={{ borderBottom: "3px solid #5C5C5C", bgcolor: "#FFE8BF", color: "#000", py: 1, px: 2 }}>
          <Box sx={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
            <Typography sx={{ fontSize: "14px", fontWeight: "bold" }}>Node Information</Typography>
            
            <Box sx={{ display: "flex", alignItems: "center", gap: 1 }}>
              <Box sx={{
                width: 8, height: 8, borderRadius: "50%",
                bgcolor: isOnline === true ? "#4caf50" : isOnline === false ? "#f44336" : "#757575",
                boxShadow: isOnline === true ? "0 0 6px #4caf50" : "none",
              }} />
              <Typography sx={{
                fontSize: "11px", fontWeight: 700,
                color: isOnline === true ? "#2e7d32" : "#c62828",
                bgcolor: isOnline === true ? "rgba(76,175,80,0.15)" : "rgba(244,67,54,0.12)",
                px: 0.8, py: 0.2, borderRadius: "4px",
              }}>
                {msgPerSec} msg/s
              </Typography>
              <Box
                onClick={togglePause}
                sx={{
                  fontSize: "10px", fontWeight: 700, cursor: "pointer",
                  color: isPausedUI ? "#1565c0" : "#555",
                  bgcolor: isPausedUI ? "rgba(21,101,192,0.12)" : "rgba(0,0,0,0.06)",
                  border: isPausedUI ? "1px solid #1565c0" : "1px solid #bbb",
                  px: 0.8, py: 0.2, borderRadius: "3px",
                  userSelect: "none",
                  "&:hover": { opacity: 0.75 },
                }}
              >
                {isPausedUI ? "▶ Resume" : "⏸ Pause"}
              </Box>
              <Typography
                onClick={() => {
                  allMessagesRef.current = [];
                  setDisplayedMessages([]);
                }}
                sx={{ fontSize: "10px", color: "#c62828", cursor: "pointer", "&:hover": { opacity: 0.7 } }}
              >
                Clear
              </Typography>
            </Box>
          </Box>
        </DialogTitle>

        <DialogContent sx={{ bgcolor: "#FFECCC", p: 0,mt:1 }}>
          {/* Log box */}
          <Box
            ref={logBoxRef}
            sx={{
              height: 300, overflowY: "auto",
              mx: 2, mb: 2,
              bgcolor: "#1a1a1a",
              border: isPausedUI ? "2px solid #1565c0" : "2px solid #5C5C5C",
              borderRadius: "2px", px: 1.5, py: 1,
              transition: "border-color 0.2s",
              "&::-webkit-scrollbar": { width: "4px" },
              "&::-webkit-scrollbar-thumb": { bgcolor: "#444", borderRadius: "2px" },
            }}
          >
            {displayedMessages.length === 0 ? (
              <Typography sx={{ fontSize: "16px", color: "#fa0606", textAlign: "center", mt: 2 }}>
                No signal...
              </Typography>
            ) : (
              displayedMessages.map((msg, i) => (
                <Box key={i} sx={{ borderBottom: "1px solid #222", pb: 0.4, mb: 0.4 }}>
                  {msg.detections?.length > 0 ? (
                      <Typography key={i} sx={{ fontSize: "10px", color: "#34DE31", lineHeight: 1.6 }}>
                        {JSON.stringify(msg.detections).slice(0, 160)}
                      </Typography>
                  ) : (
                    <Typography sx={{ fontSize: "10px", color: "#ffffff", wordBreak: "break-all" }}>
                      {JSON.stringify(msg).slice(0, 160)}
                    </Typography>
                  )}
                </Box>
              ))
            )}
          </Box>
        </DialogContent>
      </Dialog>
    </>
  );
};

export const TenServerRackIcon: React.FC<ServerRackIconProps> = ({
  size = 200,
  color = "#888",
  stat = false,
  ...props
}) => {
  const racks = Array.from({ length: 10 });
  const rackWidth = 6;
  const gap = 1.5;

  return (
    <Box component="span" sx={{ display: 'inline-block', lineHeight: 0 }}>
      <style>
        {`
          @keyframes blueBlink {
            0%, 85% { 
              opacity: 1; 
              fill: #00d2ff; 
              filter: drop-shadow(0 0 2px #00d2ff); 
            }
            92% { 
              opacity: 0.2; 
              fill: #006080; 
              filter: none; 
            }
            100% { 
              opacity: 1; 
              fill: #00d2ff; 
              filter: drop-shadow(0 0 2px #00d2ff); 
            }
          }
          
          @keyframes powerBlink {
            0%, 50% { opacity: 1; }
            51%, 100% { opacity: 0.3; }
          }
          
          .server-stat-active {
            animation: blueBlink 5s infinite;
          }
          
          .power-led {
            animation: powerBlink 2s infinite;
          }
        `}
      </style>

      <svg
        width={size}
        height={typeof size === 'number' ? size / 3.3 : 'auto'}
        viewBox="0 0 75 24"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        {...props}
      >
        
        {/* Metal frame effect */}
        <rect x="0" y="0" width="75" height="24" fill="url(#metalGradient)" rx="1.5" opacity="0.1" />
        
        {/* Ventilation holes at top */}
        {Array.from({ length: 15 }).map((_, i) => (
          <circle 
            key={`vent-top-${i}`} 
            cx={2.5 + i * 5} 
            cy="1.5" 
            r="0.4" 
            fill="#0a0a0a" 
            opacity="0.5"
          />
        ))}
        
        {/* Ventilation holes at bottom */}
        {Array.from({ length: 15 }).map((_, i) => (
          <circle 
            key={`vent-bottom-${i}`} 
            cx={2.5 + i * 5} 
            cy="22.5" 
            r="0.4" 
            fill="#0a0a0a" 
            opacity="0.5"
          />
        ))}

        {/* Server units */}
        {racks.map((_, index) => {
          const xPos = 2 + index * (rackWidth + gap);
          return (
            <g key={index}>
              {/* Server unit body with gradient */}
              <defs>
                <linearGradient id={`serverGrad-${index}`} x1="0%" y1="0%" x2="0%" y2="100%">
                  <stop offset="0%" stopColor="#2a2a2a" />
                  <stop offset="50%" stopColor="#1f1f1f" />
                  <stop offset="100%" stopColor="#1a1a1a" />
                </linearGradient>
                <linearGradient id="metalGradient" x1="0%" y1="0%" x2="100%" y2="100%">
                  <stop offset="0%" stopColor="#ffffff" stopOpacity="0.1" />
                  <stop offset="50%" stopColor="#ffffff" stopOpacity="0.05" />
                  <stop offset="100%" stopColor="#000000" stopOpacity="0.1" />
                </linearGradient>
              </defs>
              
              {/* Main server body */}
              <rect 
                x={xPos} 
                y="3" 
                width={rackWidth} 
                height="18" 
                rx="0.5" 
                fill={`url(#serverGrad-${index})`}
                stroke="#888"
                strokeWidth="0.3"
              />
              
              {/* Front panel bezel */}
              <rect 
                x={xPos + 0.3} 
                y="3.3" 
                width={rackWidth - 0.6} 
                height="17.4" 
                rx="0.3" 
                fill="#252525"
                opacity="0.8"
              />
              
              {/* LED indicators and drive bays */}
              <g 
                className={stat ? "server-stat-active" : ""}
                style={{ 
                  animationDelay: stat ? `${index * 0.2}s` : '0s' 
                }}
              >
                {/* Drive bay 1 */}
                <rect 
                  x={xPos + 0.8} 
                  y="6" 
                  width={rackWidth - 1.6} 
                  height="1.2" 
                  rx="0.2"
                  fill={stat ? "#00d2ff" : "#1a3a4a"}
                  opacity={stat ? 1 : 0.6}
                />
                <rect 
                  x={xPos + 0.9} 
                  y="6.1" 
                  width={rackWidth - 1.8} 
                  height="0.4" 
                  fill={stat ? "#00f0ff" : "#0a2a3a"}
                  opacity="0.8"
                />
                
                {/* Drive bay 2 */}
                <rect 
                  x={xPos + 0.8} 
                  y="8.5" 
                  width={rackWidth - 1.6} 
                  height="1.2" 
                  rx="0.2"
                  fill={stat ? "#00d2ff" : "#1a3a4a"}
                  opacity={stat ? 0.9 : 0.6}
                />
                <rect 
                  x={xPos + 0.9} 
                  y="8.6" 
                  width={rackWidth - 1.8} 
                  height="0.4" 
                  fill={stat ? "#00f0ff" : "#0a2a3a"}
                  opacity="0.8"
                />
                
                {/* Drive bay 3 */}
                <rect 
                  x={xPos + 0.8} 
                  y="11" 
                  width={rackWidth - 1.6} 
                  height="1.2" 
                  rx="0.2"
                  fill={stat ? "#00d2ff" : "#1a3a4a"}
                  opacity={stat ? 0.85 : 0.6}
                />
                <rect 
                  x={xPos + 0.9} 
                  y="11.1" 
                  width={rackWidth - 1.8} 
                  height="0.4" 
                  fill={stat ? "#00f0ff" : "#0a2a3a"}
                  opacity="0.8"
                />
                
                {/* Drive bay 4 */}
                <rect 
                  x={xPos + 0.8} 
                  y="13.5" 
                  width={rackWidth - 1.6} 
                  height="1.2" 
                  rx="0.2"
                  fill={stat ? "#00d2ff" : "#1a3a4a"}
                  opacity={stat ? 0.8 : 0.6}
                />
                <rect 
                  x={xPos + 0.9} 
                  y="13.6" 
                  width={rackWidth - 1.8} 
                  height="0.4" 
                  fill={stat ? "#00f0ff" : "#0a2a3a"}
                  opacity="0.8"
                />
              </g>
              
              {/* Status LEDs at bottom */}
              <g>
                {/* Power LED */}
                <circle 
                  cx={xPos + 1.5} 
                  cy="17.5" 
                  r="0.3" 
                  fill={stat ? "#00ff00" : "#003300"}
                  className={stat ? "power-led" : ""}
                />
                {stat && (
                  <circle 
                    cx={xPos + 1.5} 
                    cy="17.5" 
                    r="0.5" 
                    fill="#00ff00"
                    opacity="0.3"
                  />
                )}
                
                {/* Activity LED */}
                <circle 
                  cx={xPos + 2.5} 
                  cy="17.5" 
                  r="0.3" 
                  fill={stat ? "#ffaa00" : "#332200"}
                />
                {stat && (
                  <circle 
                    cx={xPos + 2.5} 
                    cy="17.5" 
                    r="0.5" 
                    fill="#ffaa00"
                    opacity="0.2"
                  />
                )}
                
                {/* Network LED */}
                <circle 
                  cx={xPos + 3.5} 
                  cy="17.5" 
                  r="0.3" 
                  fill={stat ? "#0088ff" : "#001133"}
                />
              </g>
              
              {/* Mounting screws */}
              <circle cx={xPos + 0.8} cy="4" r="0.25" fill="#444" />
              <circle cx={xPos + 0.8} cy="20" r="0.25" fill="#444" />
              <circle cx={xPos + rackWidth - 0.8} cy="4" r="0.25" fill="#444" />
              <circle cx={xPos + rackWidth - 0.8} cy="20" r="0.25" fill="#444" />
              
              {/* Screw highlight */}
              <circle cx={xPos + 0.8} cy="4" r="0.15" fill="#666" opacity="0.5" />
              <circle cx={xPos + 0.8} cy="20" r="0.15" fill="#666" opacity="0.5" />
              <circle cx={xPos + rackWidth - 0.8} cy="4" r="0.15" fill="#666" opacity="0.5" />
              <circle cx={xPos + rackWidth - 0.8} cy="20" r="0.15" fill="#666" opacity="0.5" />
            </g>
          );
        })}
        
        {/* Front panel light reflection */}
        <rect 
          x="1" 
          y="2.5" 
          width="73" 
          height="0.5" 
          fill="url(#metalGradient)" 
          opacity="0.15" 
          rx="0.2"
        />
      </svg>
    </Box>
  );
};

// ==================== TAG NODE ====================
export const UniversalTagNode: React.FC<BaseNodeProps & NodeMode> = ({ 
  data, 
  selected, 
  id,
  isViewMode = false 
}) => {
  const theme = useTheme();
  const isDark = theme.palette.mode === "dark";
  const [contextMenu, setContextMenu] = useState<{ x: number; y: number } | null>(null);
  const [showDebug, setShowDebug] = useState(false);
  const [debugInfo, setDebugInfo] = useState<any>(null);
  const [showInfo, setShowInfo] = useState(false);
  const [clickPosition, setClickPosition] = useState<{ x: number; y: number } | null>(null);

  const getStatusColor = () => {
    if (data.isOnline === true) return "#4caf50";
    if (data.isOnline === false) return "#f44336";
    return "#757575";
  };

  // Edit-mode default tag color is drawn straight on the canvas (no chip
  // background), so it must have contrast against whichever canvas color
  // the theme picked instead of assuming a dark one.
  const activeColor = isViewMode ? getStatusColor() : (isDark ? "#ccc" : "#555");

  const handleClick = (e: React.MouseEvent) => {
    if (isViewMode) {
      setClickPosition({ x: e.clientX, y: e.clientY });
      setShowInfo(true);
    }
  };

  const handleContextMenu = (e: React.MouseEvent) => {
    if (isViewMode) {
      e.preventDefault();
      e.stopPropagation();
      setContextMenu({ x: e.clientX, y: e.clientY });
    }
  };

  const handleDebug = async () => {
    const menuPosition = contextMenu;
    setContextMenu(null);
    setClickPosition(menuPosition);
    setShowDebug(true);

    if (data.connectedServiceAI && data.trackNumber) {
      try {
        const payload = {
          serviceAi: data.connectedServiceAI,
          gstream: [data.trackNumber],
        };
        const result = await CheckHealth(payload);
        setDebugInfo({ payload, response: result });
      } catch (error) {
        setDebugInfo({
          payload: {
            serviceAi: data.connectedServiceAI,
            gstream: [data.trackNumber],
          },
          error: String(error),
        });
      }
    }
  };

  return (
    <>
      <Box
        sx={{
          minWidth: 80,
          padding: "4px 8px",
          borderRadius: isViewMode ? "0px" : "2px",
          position: "relative",
          display: "flex",
          alignItems: "center",
          gap: isViewMode ? 1 : 0,
          transition: isViewMode ? "all 0.5s ease" : "none",
          cursor: isViewMode ? "pointer" : "default",
          pointerEvents: isViewMode ? "auto" : "all",
          zIndex: isViewMode ? 10 : 1,
        }}
        onClick={handleClick}
        onContextMenu={handleContextMenu}
      >
        {isViewMode && (
          <Box
            sx={{
              width: 11,
              height: 11,
              borderRadius: "50%",
              bgcolor: activeColor,
              transition: "background-color 0.5s ease",
            }}
          />
        )}
        <Typography
          sx={{
            fontSize: "10px",
            color: activeColor,
            whiteSpace: "nowrap",
            fontWeight: isViewMode ? "bold" : 500,
            letterSpacing: isViewMode ? 1 : 0,
            transition: isViewMode ? "color 0.5s ease" : "none",
          }}
        >
          {data.label || "New Tag"}
        </Typography>
      </Box>

      {/* Context Menu & Dialogs - View Mode Only */}
      {isViewMode && (
        <>
          <Menu
            open={contextMenu !== null}
            onClose={() => setContextMenu(null)}
            anchorReference="anchorPosition"
            anchorPosition={contextMenu ? { top: contextMenu.y, left: contextMenu.x } : undefined}
            PaperProps={{
              sx: {
                bgcolor: "#FFE8BF",
                color: "#222",
                border: "1px solid #999",
                borderRadius: 0,
                boxShadow: "3px 3px 0px rgba(0,0,0,0.15)",
                minWidth: 100,
                fontFamily: "Tahoma, Segoe UI",
              },
            }}
          >
            <MenuItem
              onClick={handleDebug}
              sx={{
                fontSize: "12px",
                py: "2px",
                px: "12px",
                minHeight: "unset",
                "&:hover": { bgcolor: "#2151b6", color: "#fff" },
              }}
            >
              Debug
            </MenuItem>
          </Menu>

          <Dialog
            open={showInfo}
            hideBackdrop
            onClose={() => setShowInfo(false)}
            PaperProps={{
              sx: {
                position: "fixed",
                left: clickPosition?.x || "50%",
                top: clickPosition?.y || "50%",
                transform: clickPosition ? "none" : "translate(-50%, -50%)",
                m: 0,
                maxWidth: "400px",
                bgcolor: "#FFE8BF",
                color: "#000",
                borderRadius: 0,
                border: "3px solid #5C5C5C",
                boxShadow: "4px 4px 8px rgba(0,0,0,0.25)",
              },
            }}
          >
            <DialogTitle sx={{ borderBottom: "3px solid #5C5C5C", bgcolor: "#FFE8BF", color: "#000", py: 1, px: 2 }}>
              <Typography sx={{ fontSize: "14px", fontWeight: "bold" }}>Tag Node Information</Typography>
            </DialogTitle>
            <DialogContent sx={{ bgcolor: "#FFECCC", p: 2, mt: 2 }}>
              <pre style={{ fontSize: "11px", whiteSpace: "pre-wrap", margin: 0, color: "#000" }}>
                {JSON.stringify({ id, data }, null, 2)}
              </pre>
            </DialogContent>
          </Dialog>

          <Dialog
            open={showDebug}
            hideBackdrop
            onClose={() => setShowDebug(false)}
            PaperProps={{
              sx: {
                position: "fixed",
                left: clickPosition?.x || "50%",
                top: clickPosition?.y || "50%",
                transform: clickPosition ? "none" : "translate(-50%, -50%)",
                m: 0,
                maxWidth: "500px",
                bgcolor: "#FFE8BF",
                color: "#000",
                borderRadius: 0,
                border: "3px solid #5C5C5C",
                boxShadow: "4px 4px 8px rgba(0,0,0,0.25)",
              },
            }}
          >
            <DialogTitle sx={{ borderBottom: "3px solid #5C5C5C", bgcolor: "#FFE8BF", color: "#000", py: 1, px: 2 }}>
              <Typography sx={{ fontSize: "14px", fontWeight: "bold" }}>Debug Info - {data.label}</Typography>
            </DialogTitle>
            <DialogContent sx={{ bgcolor: "#FFECCC", p: 2, mt: 2 }}>
              <pre style={{ fontSize: "11px", whiteSpace: "pre-wrap", margin: 0, color: "#000" }}>
                {JSON.stringify(debugInfo, null, 2)}
              </pre>
            </DialogContent>
          </Dialog>
        </>
      )}
    </>
  );
};

// ==================== LINE NODE ====================
// Right/left-pointing triangle via the classic border-trick (transparent
// top/bottom borders + one solid side border) — same idea CSS arrowheads
// always use, no SVG needed for a shape this simple. Positioned to sit
// centered on the line's own end, past the line's own bounding box.
function LineArrowHead({ side, size, color }: { side: "left" | "right"; size: number; color: string }) {
  const half = size / 2;
  return (
    <Box sx={{
      position: "absolute", top: "50%", transform: "translateY(-50%)",
      width: 0, height: 0,
      ...(side === "right"
        ? { right: -size, borderTop: `${half}px solid transparent`, borderBottom: `${half}px solid transparent`, borderLeft: `${size}px solid ${color}` }
        : { left: -size, borderTop: `${half}px solid transparent`, borderBottom: `${half}px solid transparent`, borderRight: `${size}px solid ${color}` }),
    }} />
  );
}

// A circle the same diameter as the line's own thickness, centered exactly
// on the line's endpoint — extends the flat border-bottom edge into a
// rounded "pill" cap, the same visual effect an SVG round line-cap gives a
// stroke, without needing to rewrite the line itself as SVG.
function LineEndCap({ side, thickness, color }: { side: "left" | "right"; thickness: number; color: string }) {
  return (
    <Box sx={{
      position: "absolute", top: "50%", transform: "translateY(-50%)",
      width: thickness, height: thickness, borderRadius: "50%", bgcolor: color,
      ...(side === "right" ? { right: -thickness / 2 } : { left: -thickness / 2 }),
    }} />
  );
}

export const UniversalLineNode: React.FC<BaseNodeProps & NodeMode> = ({
  data,
  selected,
  isViewMode = false
}) => {
  const color = data.color || "#555";
  const thickness = data.thickness ?? 3;
  const borderStyleValue = data.borderStyle === "dashed" ? "dashed" : "solid";
  // "forward"/"backward" are relative to the line's own left→right axis —
  // rotation (below) carries the arrow along with it, so "forward" always
  // reads as "pointing the way the line was drawn," same intuition as an
  // edge's source→target arrow.
  const direction: "none" | "forward" | "backward" | "both" = data.direction || "none";
  const arrowSize = data.arrowSize ?? 14;
  // Edges get Step/Straight/Round/Bezier because they're a routed path
  // between two DIFFERENT nodes with corners to shape. A line node is one
  // fixed segment with nothing to route — the only part of that concept
  // that still means something here is squared vs. rounded ends.
  const capStyle: "straight" | "round" = data.capStyle === "round" ? "round" : "straight";
  const hasForwardArrow = direction === "forward" || direction === "both";
  const hasBackwardArrow = direction === "backward" || direction === "both";
  return (
    <Box
      sx={{
        width: "100%",
        height: "100%",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        transform: `rotate(${data.rotation || 0}deg)`,
        transition: isViewMode ? "none" : "transform 0.2s ease",
      }}
    >
      <Box
        sx={{
          width: "100%",
          height: 0,
          position: "relative",
          // border-bottom (not a filled Box) so "dashed" gets the browser's
          // own even dash spacing — a solid bgcolor fill can't express that.
          borderBottom: `${thickness}px ${borderStyleValue} ${color}`,
          boxShadow: selected && !isViewMode ? `0 0 8px ${color}` : "none",
        }}
      >
        {capStyle === "round" && !hasForwardArrow && <LineEndCap side="right" thickness={thickness} color={color} />}
        {capStyle === "round" && !hasBackwardArrow && <LineEndCap side="left" thickness={thickness} color={color} />}
        {hasForwardArrow && <LineArrowHead side="right" size={arrowSize} color={color} />}
        {hasBackwardArrow && <LineArrowHead side="left" size={arrowSize} color={color} />}
      </Box>

      {!isViewMode && (
        <>
          <Handle type="target" position={Position.Left} style={{ opacity: 0 }} />
          <Handle type="source" position={Position.Right} style={{ opacity: 0 }} />
          <NodeResizer
            minWidth={30}
            minHeight={3}
            isVisible={selected}
            handleStyle={{ width: 8, height: 8, borderRadius: "50%" }}
          />
        </>
      )}
    </Box>
  );
};

// ==================== GROUP NODE ====================
export const UniversalGroupNode: React.FC<BaseNodeProps & NodeMode> = ({ 
  data, 
  selected,
  isViewMode = false 
}) => {
  return (
    <Box
      sx={{
        width: "100%",
        height: "100%",
        border: isViewMode ? "2px solid #555" : `2px solid ${selected ? "#fbc02d" : "#555"}`,
        position: "relative",
        bgcolor: "transparent",
      }}
    >
      {!isViewMode && (
        <NodeResizer
          minWidth={100}
          minHeight={100}
          isVisible={selected}
          lineClassName="border-amber-500"
          handleClassName="bg-amber-500"
        />
      )}
    </Box>
  );
};

// ==================== TEXT NODE ====================
export const UniversalTextNode: React.FC<BaseNodeProps & NodeMode> = ({ 
  data, 
  selected,
  isViewMode = false 
}) => {
  return (
    <Box
      sx={{
        p: 1,
        border: isViewMode ? "none" : (selected ? "2px solid #555" : "1px solid transparent"),
      }}
    >
      <Typography
        sx={{
          color: data.color || "#888",
          fontSize: data.fontSize || "16px",
          textAlign: "center",
          fontWeight: 500,
        }}
      >
        {data.text || (isViewMode ? "" : "Text Input")}
      </Typography>
    </Box>
  );
};

// ==================== ZONE NODE ====================
export const UniversalZoneNode: React.FC<BaseNodeProps & NodeMode> = ({
  data,
  selected,
  isViewMode = false
}) => {
  const zoneColor = data.color || "#fbc02d";

  return (
    <Box
      sx={{
        width: "100%",
        height: "100%",
        bgcolor: `${zoneColor}11`,
        border: `2px solid ${zoneColor}`,
        borderRadius: "2px",
        display: "flex",
        alignItems: "flex-start",
        justifyContent: "flex-start",
        position: "relative",
        pointerEvents: isViewMode ? "none" : "all",
        overflow: "hidden",
      }}
    >
      {!isViewMode && <NodeResizer minWidth={50} minHeight={50} isVisible={selected} />}
      {data.label && (
        <Box
          sx={{
            position: "absolute",
            top: 0,
            left: 0,
            bgcolor: zoneColor,
            px: 1,
            py: 0.25,
            borderBottomRightRadius: "4px",
            lineHeight: 1.4,
          }}
        >
          <Typography
            sx={{
              fontSize: "6px",
              fontWeight: 700,
              color: "#fff",
              whiteSpace: "nowrap",
              textShadow: "0 1px 2px rgba(0,0,0,0.5)",
              userSelect: "none",
            }}
          >
            {data.label}
          </Typography>
        </Box>
      )}
    </Box>
  );
};

// ==================== SHAPE NODE ====================
// Generic drawing shape (rectangle / rounded-rectangle / circle / diamond)
// with editable center text, fill/border color, border width/style, and an
// optional IP-address-driven online/offline/gray status dot — same
// green/red/gray rule as serviceAi/gstream (see ServiceAiNode/GstreamNode in
// scada-ai/page.tsx and applyHealthToNodes there), just reused here instead
// of invented fresh.
export const UniversalShapeNode: React.FC<BaseNodeProps & NodeMode> = ({
  data,
  selected,
  isViewMode = false,
}) => {
  const variant: "rect" | "rounded" | "stadium" | "circle" | "diamond" | "cylinder" = data.shapeVariant || "rect";
  const fillColor = data.fillColor || "rgba(255,255,255,0.04)";
  const borderColor = data.borderColor || "#888";
  const borderWidth = data.borderWidth ?? 2;
  const borderStyleValue = data.borderStyle === "dashed" ? "dashed" : "solid";
  const textColor = data.textColor || "#fff";
  const fontSize = data.fontSize || "13px";

  const hasIp = !!data?.ipAddress;
  // Edit mode never knows live status (no polling here) — shows a neutral
  // gray dot just to indicate "this node is IP-tracked", same convention
  // UniversalBaseNode uses (icon forced gray outside view mode).
  const statusColor = !hasIp ? null : !isViewMode ? "#9e9e9e" : data.isOnline === true ? "#4caf50" : "#f44336";

  const border = `${borderWidth}px ${borderStyleValue} ${borderColor}`;
  const glow = selected && !isViewMode ? `0 0 8px ${borderColor}` : "none";

  const textEl = data.text && (
    <Typography
      sx={{
        color: textColor, fontSize, fontWeight: 600, textAlign: "center",
        whiteSpace: "pre-wrap", wordBreak: "break-word", userSelect: "none",
      }}
    >
      {data.text}
    </Typography>
  );

  // xyflow measures each handle's rendered (post-transform) bounding box and,
  // for Top/Bottom/Left/Right, uses its OUTER edge (not its center) as the
  // edge's connection point — see getHandlePosition() in @xyflow/system. The
  // default handle CSS centers the dot ON the border via
  // top/bottom/left/right: 0 + translate(±50%), which leaves that outer edge
  // sitting half the handle's own size (HANDLE_SIZE/2) past the actual
  // border. Icon-based nodes never notice (their handles are already inset
  // 25–30%), but this plain bordered box has nothing to hide it in, so lines
  // visibly floated off the edge. Insetting by HANDLE_SIZE/2 here cancels
  // that transform shift so the computed connection point lands exactly on
  // the border, flush like every other node.
  const HANDLE_SIZE = 9;
  const HANDLE_INSET = HANDLE_SIZE / 2;
  const handleStyle = {
    width: HANDLE_SIZE, height: HANDLE_SIZE, background: "#ccc",
    border: "2px solid #121212",
    opacity: isViewMode ? 0 : (selected ? 1 : 0.4),
    transition: "opacity 0.2s",
  };

  // Cylinder (DB icon) needs its own two-layer shape — a single border-radius
  // can't express "flat sides, elliptical top and bottom caps" — so it
  // renders separately instead of going through the shared shapeSx path
  // every other variant uses.
  const shapeBody = variant === "cylinder" ? (
    <Box sx={{ width: "100%", height: "100%", position: "relative" }}>
      <Box sx={{
        position: "absolute", top: "16%", left: 0, right: 0, bottom: 0,
        bgcolor: fillColor,
        borderLeft: border, borderRight: border, borderBottom: border,
        borderRadius: "0 0 50% 50% / 0 0 20% 20%",
        transition: "box-shadow 0.2s", boxShadow: glow,
      }} />
      <Box sx={{
        position: "absolute", top: 0, left: 0, right: 0, height: "32%",
        bgcolor: fillColor, border, borderRadius: "50%",
      }} />
      <Box sx={{
        position: "absolute", inset: 0, display: "flex", alignItems: "center",
        justifyContent: "center", textAlign: "center", px: 1.5, pt: "20%",
      }}>
        {textEl}
      </Box>
    </Box>
  ) : variant === "diamond" ? (
    // clip-path can't give a diamond a border — clipping crops a bordered
    // rectangle's rendering, it doesn't redraw the border along the new
    // diagonal outline, so only the corners (where the rectangle's original
    // straight edges happened to touch the clip path) showed any border at
    // all. An SVG polygon draws its own stroke along the actual diagonal
    // edges instead, at any aspect ratio the node gets resized to.
    (<Box sx={{ width: "100%", height: "100%", position: "relative" }}>
      <svg width="100%" height="100%" viewBox="0 0 100 100" preserveAspectRatio="none" style={{ position: "absolute", inset: 0, overflow: "visible" }}>
        <polygon
          points="50,0 100,50 50,100 0,50"
          fill={fillColor}
          stroke={borderColor}
          strokeWidth={borderWidth}
          strokeDasharray={borderStyleValue === "dashed" ? "6 4" : undefined}
          vectorEffect="non-scaling-stroke"
          style={{ filter: glow !== "none" ? `drop-shadow(${glow})` : "none", transition: "filter 0.2s" }}
        />
      </svg>
      <Box sx={{
        position: "absolute", inset: 0, display: "flex", alignItems: "center",
        justifyContent: "center", textAlign: "center", px: 1.5,
      }}>
        {textEl}
      </Box>
    </Box>)
  ) : (() => {
    const shapeSx: any = {
      width: "100%", height: "100%", boxSizing: "border-box",
      bgcolor: fillColor, border,
      display: "flex", alignItems: "center", justifyContent: "center", p: 1,
      boxShadow: glow, transition: "box-shadow 0.2s",
    };
    if (variant === "rounded") shapeSx.borderRadius = "16px";
    else if (variant === "stadium") shapeSx.borderRadius = "999px";
    else if (variant === "circle") shapeSx.borderRadius = "50%";
    return <Box sx={shapeSx}>{textEl}</Box>;
  })();

  return (
    <Box sx={{ width: "100%", height: "100%", position: "relative" }}>
      {shapeBody}

      {statusColor && (
        <Box
          title={isViewMode ? (data.isOnline === true ? "Online" : "Offline") : "IP-tracked"}
          sx={{
            position: "absolute", top: -4, right: -4, width: 10, height: 10,
            borderRadius: "50%", bgcolor: statusColor,
            border: "2px solid #121212", boxShadow: `0 0 4px ${statusColor}`,
          }}
        />
      )}

      {/* 40x30 kept shapes from becoming thin bars/lines — people use
          Rectangle for exactly that (see the connector-bar diagrams this
          drives), so let it shrink down to just past the resize handles
          themselves rather than an arbitrary "shape-sized" minimum. */}
      {!isViewMode && <NodeResizer minWidth={10} minHeight={10} isVisible={selected} />}

      <Handle type="target" position={Position.Top} id="t-t" style={{ ...handleStyle, top: HANDLE_INSET }} />
      <Handle type="source" position={Position.Top} id="t-s" style={{ ...handleStyle, top: HANDLE_INSET, background: "transparent", border: "none" }} />
      <Handle type="target" position={Position.Bottom} id="b-t" style={{ ...handleStyle, bottom: HANDLE_INSET }} />
      <Handle type="source" position={Position.Bottom} id="b-s" style={{ ...handleStyle, bottom: HANDLE_INSET, background: "transparent", border: "none" }} />
      <Handle type="target" position={Position.Left} id="l-t" style={{ ...handleStyle, left: HANDLE_INSET }} />
      <Handle type="source" position={Position.Left} id="l-s" style={{ ...handleStyle, left: HANDLE_INSET, background: "transparent", border: "none" }} />
      <Handle type="target" position={Position.Right} id="r-t" style={{ ...handleStyle, right: HANDLE_INSET }} />
      <Handle type="source" position={Position.Right} id="r-s" style={{ ...handleStyle, right: HANDLE_INSET, background: "transparent", border: "none" }} />
    </Box>
  );
};

// ==================== RACK SERVER NODE ====================
export const UniversalRackServerNode: React.FC<BaseNodeProps & NodeMode> = ({ 
  data, 
  selected,
  isViewMode = false 
}) => {
  const theme = useTheme();
  const isDark = theme.palette.mode === "dark";
  const [isHovered, setIsHovered] = React.useState(false);
  const rackCount = 10;
  const connectionPoints = Array.from({ length: rackCount });

  const handleStyle = (isTarget: boolean, side: 'top' | 'bottom') => ({
    width: 8,
    height: 8,
    background: isTarget ? "#555" : "#fbc02d",
    border: `1px solid ${isDark ? "#121212" : "#f2f3f5"}`,
    opacity: isViewMode ? 0 : (isHovered ? 1 : 0),
    transition: "opacity 0.2s",
    zIndex: 20,
    ...(side === 'top' ? { top: isViewMode ? 8 : 6 } : { bottom: isViewMode ? 8 : 6 }),
  });

  return (
    <Box
      onMouseEnter={() => !isViewMode && setIsHovered(true)}
      onMouseLeave={() => !isViewMode && setIsHovered(false)}
      sx={{
        display: "inline-block",
        position: "relative",
        padding: 0,
        lineHeight: 0,
        filter: selected && !isViewMode ? `drop-shadow(0 0 10px #fbc02d)` : "none",
      }}
    >
      <Box sx={{ position: "relative" }}>
        {connectionPoints.map((_, i) => {
          const positionLeft = `${(6.2 + (i * 7.2)) / 75 * 100}%`;
          return (
            <React.Fragment key={`rack-point-${i}`}>
              <Handle
                type="target"
                position={Position.Top}
                id={`t-t-${i}`}
                style={{ ...handleStyle(true, 'top'), left: positionLeft }}
              />
              <Handle
                type="source"
                position={Position.Top}
                id={`t-s-${i}`}
                style={{ ...handleStyle(false, 'top'), left: positionLeft, background: 'transparent', border: 'none' }}
              />
              <Handle
                type="target"
                position={Position.Bottom}
                id={`b-t-${i}`}
                style={{ ...handleStyle(true, 'bottom'), left: positionLeft }}
              />
              <Handle
                type="source"
                position={Position.Bottom}
                id={`b-s-${i}`}
                style={{ ...handleStyle(false, 'bottom'), left: positionLeft, background: 'transparent', border: 'none' }}
              />
            </React.Fragment>
          );
        })}
        <TenServerRackIcon size={200} color="#888" stat={isViewMode} />
        {data.rackName && isViewMode && (
          <Typography sx={{ fontSize: "10px", color: "#888", textAlign: "center", mt: 0.5 }}>
            {data.rackName}
          </Typography>
        )}
      </Box>
    </Box>
  );
};

// ==================== BASE NODE (สำหรับ WebServer, Database, ServiceAI, etc.) ====================
interface BaseNodeComponentProps extends BaseNodeProps, NodeMode {
  icon: any;
  color: string;
  children?: React.ReactNode;
  type?: string;
}

export const UniversalBaseNode: React.FC<BaseNodeComponentProps> = ({ 
  icon: Icon,
  color,
  selected,
  children,
  data,
  id,
  type,
  isViewMode = false
}) => {
  const theme = useTheme();
  const isDark = theme.palette.mode === "dark";
  const [isHovered, setIsHovered] = React.useState(false);
  const [showInfo, setShowInfo] = useState(false);
  const [contextMenu, setContextMenu] = useState<{ x: number; y: number } | null>(null);
  const [showDebug, setShowDebug] = useState(false);
  const [debugInfo, setDebugInfo] = useState<any>(null);
  const [clickPosition, setClickPosition] = useState<{ x: number; y: number } | null>(null);
  const [checkingStatus, setCheckingStatus] = useState(false);
  const [capturePeriodicEnabled, setCapturePeriodicEnabled] = useState(false);
  const [captureZoneEnabled, setCaptureZoneEnabled]         = useState(false);
  const [streamSrc, setStreamSrc] = useState<string>("");
  const streamIntervalRef = React.useRef<NodeJS.Timeout | null>(null);
  const [openLive, setOpenLive] = useState(false);
  const imgRef = React.useRef<HTMLImageElement>(null);
  const { getNodes, getEdges } = useReactFlow();
  const { showAlert, dialog: alertDialogEl } = useAlertDialog();


  const [isImgLoading, setIsImgLoading] = useState(true);
  const [hasError, setHasError] = useState(false);
  const hiddenInnerFields = ["rtspUrl", "connectedServiceAT", "zonePolygons", "zones", "roi", "color", "text", "fontSize", "zone", "canvas_w", "canvas_h"]
  const handleStyle = {
    width: 9,
    height: 9,
    background: "#ccc",
    border: `2px solid ${isDark ? "#121212" : "#f2f3f5"}`,
    opacity: isViewMode ? 0 : (isHovered ? 1 : 0),
    transition: "opacity 0.2s",
    zIndex: 20,
  };

  const hiddenHandleStyle = {
    visibility: "hidden" as any,
    background: "transparent",
    border: "none",
  };

const closeLiveStream = () => {
  if (imgRef.current) {
    imgRef.current.src = "";
  }
  setStreamSrc("");
  setIsImgLoading(true);
  setHasError(false);
  setOpenLive(false);
};

  useEffect(() => {
    if (!isViewMode || type !== "serviceAi" || !data.ipAddress) return;
    getCaptureStatus(data.ipAddress)
      .then((status) => {
        const vals = Object.values(status.cameras || {});
        setCapturePeriodicEnabled(vals.some((v) => v === "periodic" || v === true));
        setCaptureZoneEnabled(vals.some((v) => v === "zone" || v === true));
      })
      .catch(() => {});
  }, [isViewMode, type, data.ipAddress]);

  const handleTogglePeriodic = async () => {
    try {
      setCheckingStatus(true);
      const endpoint = capturePeriodicEnabled
        ? `${data.ipAddress}:8000/capture/disable_all`
        : `${data.ipAddress}:8000/capture/enable_periodic`;
      await controlModules(endpoint);
      setTimeout(async () => {
        try {
          const s = await getCaptureStatus(data.ipAddress);
          const vals = Object.values(s.cameras || {});
          setCapturePeriodicEnabled(vals.some((v) => v === "periodic" || v === true));
        } finally { setCheckingStatus(false); }
      }, 500);
    } catch { setCheckingStatus(false); }
  };

  // ── handler zone ──
  const handleToggleZone = async () => {
    try {
      setCheckingStatus(true);
      const endpoint = captureZoneEnabled
        ? `${data.ipAddress}:8000/capture/disable_all`
        : `${data.ipAddress}:8000/capture/enable_zone`;
      await controlModules(endpoint);
      setTimeout(async () => {
        try {
          const s = await getCaptureStatus(data.ipAddress);
          const vals = Object.values(s.cameras || {});
          setCaptureZoneEnabled(vals.some((v) => v === "zone" || v === true));
        } finally { setCheckingStatus(false); }
      }, 500);
    } catch { setCheckingStatus(false); }
  };

  const handleClick = (e: React.MouseEvent) => {
    if (isViewMode) {
      // Opt-in override — absent everywhere except scada-ai's single-line-diagram
      // isolation feature, so every other existing view-mode usage of this node
      // (including other node types sharing this same component) keeps opening
      // the raw "Node Information" JSON dialog exactly as before.
      if (typeof (data as any)?.onNodeClick === "function") {
        (data as any).onNodeClick(e);
        return;
      }
      setClickPosition({ x: e.clientX, y: e.clientY });
      setShowInfo(true);
    }
  };

  const handleContextMenu = (e: React.MouseEvent) => {
    if (isViewMode) {
      e.preventDefault();
      e.stopPropagation();
      setContextMenu({ x: e.clientX, y: e.clientY });
    }
  };

  const handleStart = async () => {
    const endpoint = data.ipAddress + ":8000/start";
    try {
      await controlModules(endpoint);
      setTimeout(() => {
        if (data.onRefresh) data.onRefresh();
        setContextMenu(null);
      }, 500);
    } catch (error) {
      console.error("Start error:", error);
    }
  };

  const handleStop = async () => {
    try {
      const endpoint = data.ipAddress + ":8000/stop";
      await controlModules(endpoint);
      setTimeout(() => {
        if (data.onRefresh) data.onRefresh();
        setContextMenu(null);
      }, 500);
    } catch (error) {
      console.error("Stop error:", error);
    }
  };

  const handleViewImage = async () => {
    try {
      const endpoint = "http://" + data.ipAddress + ":8000/view_images";
      window.open(endpoint, "_blank", "noopener,noreferrer");
    } catch (error) {
      console.error("View image error:", error);
    }
  };

  const handleDebug = async () => {
    const menuPosition = contextMenu;
    setContextMenu(null);
    setClickPosition(menuPosition);
    setShowDebug(true);

    if (type === "serviceAi" && data.ipAddress && data.gstreamIps) {
      try {
        const payload = { serviceAi: data.ipAddress, gstream: data.gstreamIps };
        const result = await CheckHealth(payload);
        setDebugInfo({ payload, response: result });
      } catch (error) {
        setDebugInfo({
          payload: { serviceAi: data.ipAddress, gstream: data.gstreamIps },
          error: String(error),
        });
      }
    } else if (type === "gstream" && data.connectedServiceAI && data.ip) {
      try {
        const payload = { serviceAi: data.connectedServiceAI, gstream: [data.ip] };
        const result = await CheckHealth(payload);
        setDebugInfo({ payload, response: result });
      } catch (error) {
        setDebugInfo({
          payload: { serviceAi: data.connectedServiceAI, gstream: [data.ip] },
          error: String(error),
        });
      }
    }
  };

  const menuItemStyle = {
    fontSize: "12px",
    py: "2px",
    px: "12px",
    minHeight: "unset",
    "&:hover": { bgcolor: "#2151b6", color: "#fff" },
  };


  // ปรับฟังก์ชันหา IP ให้ดึงข้อมูลจาก Hook
  const getConnectedServiceAiIp = () => {
    const allEdges = getEdges();
    const allNodes = getNodes();
    
    // หาเส้นที่เชื่อมกับ Node ปัจจุบัน (id)
    const edge = allEdges.find((e) => e.target === id || e.source === id);
    if (!edge) return null;

    const connectedNodeId = edge.source === id ? edge.target : edge.source;
    const connectedNode = allNodes.find((n) => n.id === connectedNodeId);
    
    if (connectedNode?.type === "serviceAi") {
      return connectedNode.data.ipAddress;
    }
    return null;
  };

  const handleOpenLiveStream = () => {
    setHasError(false);
    setIsImgLoading(true);
    const aiIp = getConnectedServiceAiIp();
    if (!aiIp) {
      showSnackbar("ไม่พบการเชื่อมต่อกับ Service AI", "warning");
      return;
    }
    const rtspUrl = data.jetson_ip;
    if (!rtspUrl) {
      showSnackbar("ไม่พบ jetson_ip", "warning");
      return;
    }
    const cameraUrl = `http://${rtspUrl}:8000/stream/${data.cameraName}`;
    setStreamSrc(`http://${aiIp}:8000/rtsp/live?url=${encodeURIComponent(cameraUrl)}`);
    setOpenLive(true);
    setContextMenu(null);
  };

  

  const filteredInnerData = Object.fromEntries(
    Object.entries(data || {}).filter(
      ([key]) => !hiddenInnerFields.includes(key)
    )
  )
  
  const filteredData = {
    type,
    data: filteredInnerData
  }

  return (
    <>
      <Box
        onMouseEnter={() => !isViewMode && setIsHovered(true)}
        onMouseLeave={() => !isViewMode && setIsHovered(false)}
        onClick={handleClick}
        onContextMenu={handleContextMenu}
        sx={{
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          position: "relative",
          cursor: isViewMode ? "pointer" : (isHovered ? "all-scroll" : "pointer"),
          filter: selected && !isViewMode ? `drop-shadow(0 0 10px ${color})` : "none",
          transition: "filter 0.3s ease",
          pointerEvents: isViewMode ? "auto" : "all",
          zIndex: isViewMode ? 10 : 1,
        }}
      >
        <Box
          sx={{
            width: 55,
            height: 55,
            display: "flex",
            justifyContent: "center",
            alignItems: "center",
            position: "relative",
          }}
        >
          <Icon sx={{ color: isViewMode ? color : "#888", fontSize: 35, transition: "0.2s" }} />

          {isViewMode ? (
            <>
              <Handle type="target" position={Position.Top} id="t-t" style={{ ...hiddenHandleStyle, top: "35%" }} />
              <Handle type="source" position={Position.Top} id="t-s" style={{ ...hiddenHandleStyle, top: "35%" }} />
              <Handle type="target" position={Position.Bottom} id="b-t" style={{ ...hiddenHandleStyle, bottom: "35%" }} />
              <Handle type="source" position={Position.Bottom} id="b-s" style={{ ...hiddenHandleStyle, bottom: "35%" }} />
              <Handle type="target" position={Position.Left} id="l-t" style={{ ...hiddenHandleStyle, left: "35%" }} />
              <Handle type="source" position={Position.Left} id="l-s" style={{ ...hiddenHandleStyle, left: "35%" }} />
              <Handle type="target" position={Position.Right} id="r-t" style={{ ...hiddenHandleStyle, right: "35%" }} />
              <Handle type="source" position={Position.Right} id="r-s" style={{ ...hiddenHandleStyle, right: "35%" }} />
            </>
          ) : (
            <>
              <Handle type="target" position={Position.Top} id="t-t" style={{ ...handleStyle, top: "30%", left: "50%", transform: "translate(-50%, -50%)" }} />
              <Handle type="source" position={Position.Top} id="t-s" style={{ ...handleStyle, top: "30%", left: "50%", transform: "translate(-50%, -50%)", background: "transparent", border: "none" }} />
              <Handle type="target" position={Position.Bottom} id="b-t" style={{ ...handleStyle, bottom: "30%", left: "50%", transform: "translate(-50%, 50%)" }} />
              <Handle type="source" position={Position.Bottom} id="b-s" style={{ ...handleStyle, bottom: "30%", left: "50%", transform: "translate(-50%, -50%)", background: "transparent", border: "none" }} />
              <Handle type="target" position={Position.Left} id="l-t" style={{ ...handleStyle, left: "25%", top: "50%", transform: "translate(-50%, -50%)" }} />
              <Handle type="source" position={Position.Left} id="l-s" style={{ ...handleStyle, left: "25%", top: "50%", transform: "translate(-50%, -50%)", background: "transparent", border: "none" }} />
              <Handle type="target" position={Position.Right} id="r-t" style={{ ...handleStyle, right: "25%", top: "50%", transform: "translate(50%, -50%)" }} />
              <Handle type="source" position={Position.Right} id="r-s" style={{ ...handleStyle, right: "25%", top: "50%", transform: "translate(50%, -50%)", background: "transparent", border: "none" }} />
            </>
          )}
        </Box>
        {children && (
          <Box
            sx={{
              color: "#888",
              position: "absolute",
              top: "80%",
              pointerEvents: isViewMode ? "auto" : "none",
            }}
          >
            {children}
          </Box>
        )}
      </Box>

      {/* Context Menu & Dialogs - View Mode Only */}
      {isViewMode && (
        <>
          <Menu
            open={contextMenu !== null}
            onClose={() => setContextMenu(null)}
            anchorReference="anchorPosition"
            anchorPosition={contextMenu ? { top: contextMenu.y, left: contextMenu.x } : undefined}
            PaperProps={{
              sx: {
                bgcolor: "#FFE8BF",
                color: "#222",
                border: "3px solid #5C5C5C",
                borderRadius: 0,
                boxShadow: "3px 3px 0px rgba(0,0,0,0.15)",
                minWidth: 100,
                fontFamily: "Tahoma, Segoe UI",
              },
            }}
          >
            {type === "serviceAi" && (
              <>
                <MenuItem sx={menuItemStyle} onClick={handleStart}>Start process</MenuItem>
                <MenuItem sx={menuItemStyle} onClick={handleStop}>Stop process</MenuItem>
                <MenuItem sx={menuItemStyle} onClick={handleViewImage}>All image in modules</MenuItem>
                <MenuItem
                  sx={{ ...menuItemStyle, color: capturePeriodicEnabled ? "#f44336" : "inherit", fontWeight: capturePeriodicEnabled ? 600 : 400 }}
                  onClick={handleTogglePeriodic}
                  disabled={checkingStatus}
                >
                  {capturePeriodicEnabled ? "Disable capture image" : "Enable capture image (1min)"}
                </MenuItem>
                <MenuItem
                  sx={{ ...menuItemStyle, color: captureZoneEnabled ? "#f44336" : "inherit", fontWeight: captureZoneEnabled ? 600 : 400 }}
                  onClick={handleToggleZone}
                  disabled={checkingStatus}
                >
                    {captureZoneEnabled ? "Disable capture image (Object)" : "Enable capture image (On detect)"}
                </MenuItem>
              </>
            )}
            <MenuItem sx={menuItemStyle} onClick={handleDebug}>Debug</MenuItem>
            {type === "gstream" && (
              <MenuItem 
                sx={menuItemStyle} 
                onClick={() => {
                  //handleOpenLiveStream();
                  showAlert('This feature is not available. If you would like to view the live stream, please contact the administrator.')
                }}
              >
                Live Stream
              </MenuItem>
            )}
          </Menu>

          <Dialog
            open={showInfo}
            hideBackdrop
            onClose={() => setShowInfo(false)}
            PaperProps={{
              sx: {
                position: "fixed",
                left: clickPosition?.x || "50%",
                top: clickPosition?.y || "50%",
                transform: clickPosition ? "none" : "translate(-50%, -50%)",
                m: 0,
                maxWidth: "400px",
                bgcolor: "#FFE8BF",
                color: "#000",
                borderRadius: 0,
                border: "3px solid #5C5C5C",
                boxShadow: "4px 4px 8px rgba(0,0,0,0.25)",
              },
            }}
          >
            <DialogTitle sx={{ borderBottom: "3px solid #5C5C5C", bgcolor: "#FFE8BF", color: "#000", py: 1, px: 2 }}>
              <Typography sx={{ fontSize: "14px", fontWeight: "bold" }}>Node Information</Typography>
            </DialogTitle>
            <DialogContent sx={{ bgcolor: "#FFECCC", p: 2, mt: 2 }}>
            <pre
              style={{
                fontSize: "11px",
                whiteSpace: "pre-wrap",
                margin: 0,
                color: "#000",
              }}
            >
              {JSON.stringify(filteredData, null, 2)}
            </pre>
            </DialogContent>
          </Dialog>

          <Dialog
            open={showDebug}
            hideBackdrop
            onClose={() => setShowDebug(false)}
            PaperProps={{
              sx: {
                position: "fixed",
                left: clickPosition?.x || "50%",
                top: clickPosition?.y || "50%",
                transform: clickPosition ? "none" : "translate(-50%, -50%)",
                m: 0,
                maxWidth: "400px",
                bgcolor: "#FFE8BF",
                color: "#000",
                borderRadius: 0,
                border: "3px solid #5C5C5C",
                boxShadow: "4px 4px 8px rgba(0,0,0,0.25)",
              },
            }}
          >
            <DialogTitle sx={{ borderBottom: "3px solid #5C5C5C", bgcolor: "#FFE8BF", color: "#000", py: 1, px: 2 }}>
              <Typography sx={{ fontSize: "14px", fontWeight: "bold" }}>Debug Info - {type}</Typography>
            </DialogTitle>
            <DialogContent sx={{ bgcolor: "#FFECCC", p: 2, mt: 2 }}>
              <pre style={{ fontSize: "11px", whiteSpace: "pre-wrap", margin: 0, color: "#000" }}>
                {JSON.stringify(debugInfo, null, 2)}
              </pre>
            </DialogContent>
          </Dialog>

        {openLive && (
          <Dialog 
            open={openLive}
            onClose={closeLiveStream}
            maxWidth="sm"
            fullWidth
            PaperProps={{
              sx: { bgcolor: "#1a1a1a", color: "#fff", border: "3px solid #5C5C5C", borderRadius: 0 }
            }}
          >
            <DialogContent sx={{ p: 0, bgcolor: "#000", position: "relative", aspectRatio: "16/9", overflow: "hidden" }}>
              <Box sx={{ position: "relative", width: "100%", height: "100%", bgcolor: "#000", display: "flex", justifyContent: "center", alignItems: "center" }}>
                {!streamSrc ? (
                  <Box sx={{ textAlign: 'center', color: '#ff5252' }}>
                    <Typography variant="h6">Connection Error</Typography>
                    <Typography variant="body2">RTSP URL or Service AI IP is missing.</Typography>
                  </Box>
                ) : hasError ? (
                  <Box sx={{ textAlign: 'center', color: '#ff5252', zIndex: 20 }}>
                    <Typography variant="h6">Stream Unavailable</Typography>
                    <Button size="small" variant="outlined" color="inherit" sx={{ mt: 2 }}
                      onClick={() => { setHasError(false); setIsImgLoading(true); }}>
                      Retry
                    </Button>
                  </Box>
                ) : (
                  <>
                    {isImgLoading && (
                      <Box sx={{ position: "absolute", zIndex: 5, display: "flex", flexDirection: "column", alignItems: "center", gap: 2 }}>
                        <CircularProgress size={40} sx={{ color: "#fff" }} />
                        <Typography sx={{ color: "#fff", fontSize: "14px" }}>Connecting to stream...</Typography>
                      </Box>
                    )}
                    {streamSrc && (
                      <img
                        ref={imgRef}       
                        key={streamSrc}
                        src={streamSrc}
                        onLoad={() => { setIsImgLoading(false); setHasError(false); }}
                        onError={() => { setHasError(true); setIsImgLoading(false); }}
                        style={{
                          width: "95%", height: "100%", objectFit: "contain",
                          display: (isImgLoading || hasError) ? "none" : "block",
                          imageRendering: "pixelated"
                        }}
                        alt="Live Stream"
                      />
                    )}
                  </>
                )}
              </Box>
            </DialogContent>
          </Dialog>
        )}
        </>
      )}
      {alertDialogEl}
    </>
  );
};

export default function ModelPage() {
    return null; 
  }