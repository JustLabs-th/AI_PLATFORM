"use client";

import React, { useState, useEffect } from "react";
import { Box, Typography, Chip, Divider } from "@mui/material";
import { useInView } from "../../hooks/useInView";
import { hardwareCards } from "../../constants/loginData";

const GPUCardVisual = ({ accent, glow, active }: { accent: string; glow: string; active: boolean }) => (
  <Box
    sx={{
      position: "relative",
      width: "100%",
      height: 110,
      borderRadius: 2,
      overflow: "hidden",
      background: "linear-gradient(145deg,#0e0e0e 0%,#161616 60%,#101010 100%)",
      border: `1px solid ${active ? accent + "88" : "rgba(255,255,255,0.07)"}`,
      boxShadow: active ? `0 0 28px ${glow}, 0 4px 32px rgba(0,0,0,0.7)` : "0 4px 20px rgba(0,0,0,0.6)",
      transition: "box-shadow 0.4s ease, border-color 0.4s ease",
      "@keyframes scan": {
        "0%": { top: "-10%" },
        "100%": { top: "110%" },
      },
    }}
  >
    {/* PCB grid */}
    <Box sx={{
      position: "absolute", inset: 0,
      backgroundImage: "linear-gradient(rgba(255,255,255,0.012) 1px,transparent 1px),linear-gradient(90deg,rgba(255,255,255,0.012) 1px,transparent 1px)",
      backgroundSize: "10px 10px",
    }} />

    {/* GPU die */}
    <Box sx={{
      position: "absolute", left: 14, top: "50%", transform: "translateY(-50%)",
      width: 58, height: 58, borderRadius: 1,
      background: "linear-gradient(135deg,#1c1c1c,#252525)",
      border: `1px solid ${accent}44`,
      display: "flex", alignItems: "center", justifyContent: "center",
      boxShadow: active ? `0 0 16px ${glow}` : "none",
      transition: "box-shadow 0.4s ease",
      overflow: "hidden",
    }}>
      <Box sx={{
        width: 36, height: 36, borderRadius: "2px",
        background: `linear-gradient(135deg,${accent}18,${accent}35)`,
        border: `1px solid ${accent}55`,
        display: "flex", alignItems: "center", justifyContent: "center",
        position: "relative", overflow: "hidden",
      }}>
        {/* scanline */}
        {active && (
          <Box sx={{
            position: "absolute", left: 0, right: 0, height: "2px",
            background: `linear-gradient(90deg,transparent,${accent},transparent)`,
            animation: "scan 1.8s linear infinite",
          }} />
        )}
        <Typography sx={{ fontSize: "7px", color: accent, fontFamily: "monospace", fontWeight: 700, opacity: 0.9, letterSpacing: "0.05em" }}>
          GB206
        </Typography>
      </Box>
    </Box>

    {/* VRAM chips */}
    {[0, 1, 2, 3].map(i => (
      <Box key={i} sx={{
        position: "absolute", left: 90, top: 10 + i * 22,
        width: 22, height: 14, borderRadius: "2px",
        background: active ? `${accent}22` : "rgba(255,255,255,0.04)",
        border: `1px solid ${active ? accent + "44" : "rgba(255,255,255,0.06)"}`,
        transition: `all 0.25s ease ${i * 40}ms`,
        boxShadow: active ? `0 0 5px ${glow}` : "none",
      }} />
    ))}

    {/* heatsink fins */}
    <Box sx={{ position: "absolute", top: 0, left: 130, right: 32, height: 5, display: "flex", gap: "1px" }}>
      {Array.from({ length: 18 }).map((_, i) => (
        <Box key={i} sx={{ flex: 1, background: "rgba(255,255,255,0.05)", borderRight: "1px solid rgba(0,0,0,0.3)" }} />
      ))}
    </Box>

    {/* VRM caps */}
    <Box sx={{ position: "absolute", right: 12, bottom: 12, display: "flex", gap: "4px" }}>
      {[0, 1, 2].map(i => (
        <Box key={i} sx={{
          width: 10, height: 16, borderRadius: "2px",
          background: active ? `${accent}1a` : "rgba(255,255,255,0.03)",
          border: `1px solid ${active ? accent + "33" : "rgba(255,255,255,0.06)"}`,
          transition: `all 0.3s ease ${i * 50}ms`,
        }} />
      ))}
    </Box>

    {/* PCIe edge connector */}
    <Box sx={{
      position: "absolute", bottom: 0, left: 0, right: 0, height: 11,
      background: "linear-gradient(180deg,#0c0c0c,#181818)",
      borderTop: "1px solid rgba(255,255,255,0.05)",
      display: "flex", alignItems: "center", px: "8px", gap: "2px",
    }}>
      {Array.from({ length: 30 }).map((_, i) => (
        <Box key={i} sx={{ width: "3px", height: "6px", borderRadius: "1px", background: i % 2 === 0 ? "rgba(255,255,255,0.1)" : "rgba(255,255,255,0.03)" }} />
      ))}
    </Box>

    {/* Label */}
    <Box sx={{ position: "absolute", right: 10, top: "50%", transform: "translateY(-60%)", textAlign: "right" }}>
      <Typography sx={{ fontSize: "8px", color: accent, letterSpacing: "0.12em", fontWeight: 700, lineHeight: 1.2, opacity: 0.85 }}>
        GeForce
      </Typography>
      <Typography sx={{ fontSize: "15px", fontWeight: 900, color: "#fff", letterSpacing: "-0.02em", lineHeight: 1 }}>
        RTX 5060
      </Typography>
      <Box sx={{ width: "100%", height: "2px", background: `linear-gradient(90deg,transparent,${accent})`, mt: "3px", borderRadius: "1px" }} />
    </Box>
  </Box>
);

const JetsonBoardVisual = ({ accent, glow, active, nano }: { accent: string; glow: string; active: boolean; nano?: boolean }) => (
  <Box
    sx={{
      position: "relative",
      width: "100%",
      height: 110,
      borderRadius: 2,
      overflow: "hidden",
      background: "linear-gradient(145deg,#071510 0%,#0d1f18 60%,#081410 100%)",
      border: `1px solid ${active ? accent + "88" : "rgba(255,255,255,0.07)"}`,
      boxShadow: active ? `0 0 28px ${glow}, 0 4px 32px rgba(0,0,0,0.7)` : "0 4px 20px rgba(0,0,0,0.6)",
      transition: "box-shadow 0.4s ease, border-color 0.4s ease",
      "@keyframes scanJ": {
        "0%": { top: "-10%" },
        "100%": { top: "110%" },
      },
    }}
  >
    {/* PCB grid - green tint */}
    <Box sx={{
      position: "absolute", inset: 0,
      backgroundImage: "linear-gradient(rgba(0,255,100,0.015) 1px,transparent 1px),linear-gradient(90deg,rgba(0,255,100,0.015) 1px,transparent 1px)",
      backgroundSize: "10px 10px",
    }} />

    {/* SoC die */}
    <Box sx={{
      position: "absolute", left: 14, top: "50%", transform: "translateY(-50%)",
      width: 52, height: 52, borderRadius: 1,
      background: "linear-gradient(135deg,#111f16,#1a2e20)",
      border: `1px solid ${accent}55`,
      display: "flex", alignItems: "center", justifyContent: "center",
      boxShadow: active ? `0 0 14px ${glow}` : "none",
      overflow: "hidden", transition: "box-shadow 0.4s ease",
    }}>
      <Box sx={{
        width: 32, height: 32, borderRadius: "2px",
        background: `linear-gradient(135deg,${accent}20,${accent}3a)`,
        border: `1px solid ${accent}60`,
        display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: "2px",
        position: "relative", overflow: "hidden",
      }}>
        {active && (
          <Box sx={{
            position: "absolute", left: 0, right: 0, height: "2px",
            background: `linear-gradient(90deg,transparent,${accent},transparent)`,
            animation: "scanJ 2s linear infinite",
          }} />
        )}
        <Typography sx={{ fontSize: "5px", color: accent, fontFamily: "monospace", fontWeight: 700, letterSpacing: "0.03em", opacity: 0.9 }}>
          ORIN
        </Typography>
        <Typography sx={{ fontSize: "5px", color: accent, fontFamily: "monospace", opacity: 0.6 }}>
          {nano ? "NANO" : "NX"}
        </Typography>
      </Box>
    </Box>

    {/* RAM chips */}
    {[0, 1].map(i => (
      <Box key={i} sx={{
        position: "absolute", left: 82, top: 14 + i * 34,
        width: 28, height: 18, borderRadius: "2px",
        background: active ? `${accent}1a` : "rgba(255,255,255,0.04)",
        border: `1px solid ${active ? accent + "44" : "rgba(255,255,255,0.06)"}`,
        boxShadow: active ? `0 0 6px ${glow}` : "none",
        transition: `all 0.25s ease ${i * 60}ms`,
        display: "flex", alignItems: "center", justifyContent: "center",
      }}>
        <Typography sx={{ fontSize: "5px", color: accent, opacity: 0.5, fontFamily: "monospace" }}>
          LPDDR5
        </Typography>
      </Box>
    ))}

    {/* Connector ports right side */}
    <Box sx={{ position: "absolute", right: 8, top: 10, display: "flex", flexDirection: "column", gap: "4px" }}>
      {["USB", "CSI", "GbE"].map((label, i) => (
        <Box key={i} sx={{
          width: 26, height: 12, borderRadius: "1px",
          background: active ? `${accent}15` : "rgba(255,255,255,0.03)",
          border: `1px solid ${active ? accent + "40" : "rgba(255,255,255,0.06)"}`,
          display: "flex", alignItems: "center", justifyContent: "center",
          transition: `all 0.3s ease ${i * 50}ms`,
        }}>
          <Typography sx={{ fontSize: "5px", color: accent, opacity: 0.7, fontFamily: "monospace", letterSpacing: "0.04em" }}>
            {label}
          </Typography>
        </Box>
      ))}
    </Box>

    {/* 40-pin GPIO header */}
    <Box sx={{
      position: "absolute", bottom: 11, left: 120, right: 44,
      display: "flex", gap: "2px",
    }}>
      {Array.from({ length: 20 }).map((_, i) => (
        <Box key={i} sx={{
          width: "3px", height: "8px", borderRadius: "1px",
          background: active ? `${accent}55` : "rgba(255,255,255,0.07)",
          transition: `background 0.2s ease ${i * 15}ms`,
        }} />
      ))}
    </Box>

    {/* PCB bottom edge */}
    <Box sx={{
      position: "absolute", bottom: 0, left: 0, right: 0, height: 9,
      background: "linear-gradient(180deg,#081410,#0f1f16)",
      borderTop: "1px solid rgba(255,255,255,0.04)",
    }} />

    {/* Label */}
    <Box sx={{ position: "absolute", right: 40, top: "50%", transform: "translateY(-60%)", textAlign: "right" }}>
      <Typography sx={{ fontSize: "7px", color: accent, letterSpacing: "0.1em", fontWeight: 700, opacity: 0.8 }}>
        NVIDIA JETSON
      </Typography>
      <Typography sx={{ fontSize: "13px", fontWeight: 900, color: "#fff", letterSpacing: "-0.015em", lineHeight: 1 }}>
        {nano ? "Orin Nano" : "Orin NX"}
      </Typography>
      <Box sx={{ width: "100%", height: "2px", background: `linear-gradient(90deg,transparent,${accent})`, mt: "3px", borderRadius: "1px" }} />
    </Box>
  </Box>
);

const HardwareCard = ({ card, active, onClick }: { card: typeof hardwareCards[0]; active: boolean; onClick: () => void }) => {
  const isGpu = card.type === "gpu";
  const isNano = card.model.includes("Nano");
  return (
    <Box
      onClick={onClick}
      sx={{
        flex: 1,
        borderRadius: 2.5,
        border: `1px solid ${active ? card.accentColor + "55" : "rgba(255,255,255,0.07)"}`,
        background: active
          ? `linear-gradient(145deg,${card.accentColor}0d,rgba(0,0,0,0))`
          : "rgba(255,255,255,0.02)",
        p: 2,
        cursor: "pointer",
        transition: "all 0.35s ease",
        boxShadow: active ? `0 0 32px ${card.glowColor}` : "none",
        "&:hover": { borderColor: card.accentColor + "44", background: `linear-gradient(145deg,${card.accentColor}08,rgba(0,0,0,0))` },
      }}
    >
      {/* Board/Card visual */}
      {isGpu
        ? <GPUCardVisual accent={card.accentColor} glow={card.glowColor} active={active} />
        : <JetsonBoardVisual accent={card.accentColor} glow={card.glowColor} active={active} nano={isNano} />
      }

      {/* Model name + role */}
      <Box sx={{ mt: 1.5, mb: 1 }}>
        <Typography sx={{ fontSize: "9px", color: card.accentColor, letterSpacing: "0.15em", fontWeight: 700, opacity: 0.8, textTransform: "uppercase" }}>
          {card.badge}
        </Typography>
        <Box sx={{ display: "flex", alignItems: "baseline", gap: 1, mt: 0.4 }}>
          <Typography sx={{ fontSize: "16px", fontWeight: 900, color: "#fff", letterSpacing: "-0.02em", lineHeight: 1 }}>
            {card.model}
          </Typography>
          <Chip
            label={card.role}
            size="small"
            sx={{
              fontSize: "9px", height: 16, borderRadius: "4px",
              background: `${card.accentColor}22`, color: card.accentColor,
              border: `1px solid ${card.accentColor}44`,
              "& .MuiChip-label": { px: "5px", fontWeight: 600, letterSpacing: "0.05em" },
            }}
          />
        </Box>
        <Typography sx={{ fontSize: "10px", color: "rgba(255,255,255,0.3)", mt: 0.3 }}>
          {card.subtitle}
        </Typography>
      </Box>

      {/* Specs grid */}
      <Box sx={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 0.8, mb: 1.5 }}>
        {card.specs.map(s => (
          <Box key={s.label} sx={{
            background: "rgba(255,255,255,0.03)",
            border: "1px solid rgba(255,255,255,0.05)",
            borderRadius: 1, p: "5px 7px",
          }}>
            <Typography sx={{ fontSize: "11px", fontWeight: 700, color: active ? card.accentColor : "#ccc", lineHeight: 1, letterSpacing: "-0.01em" }}>
              {s.value}
            </Typography>
            <Typography sx={{ fontSize: "8px", color: "rgba(255,255,255,0.28)", letterSpacing: "0.06em", textTransform: "uppercase", mt: "2px" }}>
              {s.label}
            </Typography>
          </Box>
        ))}
      </Box>

      {/* Workload bars */}
      <Box sx={{ display: "flex", flexDirection: "column", gap: 0.7, mb: 1.5 }}>
        {card.workloads.map(w => (
          <Box key={w.label}>
            <Box sx={{ display: "flex", justifyContent: "space-between", mb: "3px" }}>
              <Typography sx={{ fontSize: "9px", color: "rgba(255,255,255,0.38)", letterSpacing: "0.05em" }}>
                {w.label}
              </Typography>
              <Typography sx={{ fontSize: "9px", color: card.accentColor, fontWeight: 600 }}>
                {w.pct}%
              </Typography>
            </Box>
            <Box sx={{ height: 3, background: "rgba(255,255,255,0.05)", borderRadius: 2, overflow: "hidden" }}>
              <Box sx={{
                height: "100%", width: `${w.pct}%`,
                background: `linear-gradient(90deg,${card.accentColor},${card.accentColor}88)`,
                borderRadius: 2,
                transition: "width 0.6s ease, background 0.4s ease",
              }} />
            </Box>
          </Box>
        ))}
      </Box>

      {/* Tags */}
      <Box sx={{ display: "flex", flexWrap: "wrap", gap: 0.5 }}>
        {card.tags.map(t => (
          <Typography key={t} sx={{
            fontSize: "8px", color: "rgba(255,255,255,0.3)",
            border: "1px solid rgba(255,255,255,0.08)",
            borderRadius: "4px", px: "6px", py: "2px", letterSpacing: "0.06em",
          }}>
            {t}
          </Typography>
        ))}
      </Box>
    </Box>
  );
};

export const HardwareShowcase = () => {
  const [activeIdx, setActiveIdx] = useState(0);
  const { ref, inView } = useInView(0.1);

  useEffect(() => {
    const t = setInterval(() => setActiveIdx(p => (p + 1) % hardwareCards.length), 5000);
    return () => clearInterval(t);
  }, []);

  return (
    <Box ref={ref} sx={{ 
        width: "100%", 
        py: 12, px: { md: 8, lg: 14 },
        overflowX: "auto", 
        overflowY: "visible", 
        "&::-webkit-scrollbar": { display: "none" } 
      }}>
      <Divider sx={{ borderColor: "rgba(255,255,255,0.06)", mb: 10 }} />

      {/* Section header */}
      <Box sx={{ mb: 7 }}>
        <Box sx={{ display: "flex", alignItems: "center", gap: 1.5, mb: 2 }}>
          {/* NVIDIA logomark */}
          <Box sx={{
            width: 22, height: 15, background: "#76b900", borderRadius: "2px", flexShrink: 0,
            clipPath: "polygon(0 0,75% 0,100% 50%,75% 100%,0 100%,25% 50%)",
          }} />
          <Typography sx={{
            fontSize: "10px", color: "#76b900", letterSpacing: "0.2em",
            fontWeight: 700, textTransform: "uppercase",
          }}>
            NVIDIA Certified Hardware
          </Typography>
        </Box>
        <Typography variant="h3" sx={{ fontWeight: 900, color: "#fff", letterSpacing: "-0.03em", lineHeight: 1.1, mb: 1.5 }}>
          Powered by
          <Box component="span" sx={{
            background: "linear-gradient(90deg,#76b900,#00c8ff)",
            backgroundClip: "text", WebkitBackgroundClip: "text", WebkitTextFillColor: "transparent",
          }}>
            {" "}AI Hardware
          </Box>
        </Typography>
        <Typography variant="body1" sx={{ color: "rgba(255,255,255,0.38)", maxWidth: 540, lineHeight: 1.8 }}>
          EdgeVision AI Platform runs on NVIDIA's latest GPU and Edge AI hardware stack —
          RTX 5060 for model training, Jetson Orin for real-time on-device inference.
        </Typography>
      </Box>

      {/* Cards row */}
      <Box sx={{ display: "flex", gap: 2.5, alignItems: "stretch" }}>
        {hardwareCards.map((card, i) => (
          <HardwareCard
            key={card.model}
            card={card}
            active={i === activeIdx}
            onClick={() => setActiveIdx(i)}
          />
        ))}
      </Box>

      {/* Progress dots */}
      <Box sx={{ display: "flex", gap: 1, mt: 3, justifyContent: "center" }}>
        {hardwareCards.map((c, i) => (
          <Box
            key={i}
            onClick={() => setActiveIdx(i)}
            sx={{
              cursor: "pointer",
              width: i === activeIdx ? 28 : 8, height: 4, borderRadius: 2,
              background: i === activeIdx ? c.accentColor : "rgba(255,255,255,0.12)",
              transition: "all 0.5s cubic-bezier(0.4,0,0.2,1)",
            }}
          />
        ))}
      </Box>
    </Box>
  );
};
