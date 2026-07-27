"use client";

import React from "react";
import { Box, Typography, useTheme } from "@mui/material";
import Image from "next/image";
import { useInView } from "../../hooks/useInView";

export const AnimatedFeatureRow = ({ f, i }: { f: any, i: number }) => {
  const theme = useTheme();
  const { ref, inView } = useInView(0.15);
  const isEven = i % 2 === 0;
  const imgSlideFrom = isEven ? "-60px" : "60px";
  const txtSlideFrom = isEven ? "60px" : "-60px";

  return (
    <Box
      ref={ref}
      sx={{
        display: "flex",
        flexDirection: isEven ? "row" : "row-reverse",
        gap: 10,
        alignItems: "center",
        py: 10,
      }}
    >
      <Box sx={{
        flex: "0 0 50%", position: "relative",
        opacity: inView ? 1 : 0,
        transform: inView ? "translateX(0)" : `translateX(${imgSlideFrom})`,
        transition: "opacity 0.7s ease, transform 0.7s ease",
      }}>
        <Typography sx={{
          position: "absolute", top: -28,
          left: isEven ? 0 : "auto", right: isEven ? "auto" : 0,
          fontSize: "7rem", fontWeight: 900, lineHeight: 1,
          color: "rgba(255,255,255,0.04)", userSelect: "none", letterSpacing: "-0.05em",
        }}>
          0{i + 1}
        </Typography>
        <Box sx={{ borderRadius: 3, overflow: "hidden", border: "1px solid rgba(255,255,255,0.08)", boxShadow: "0 32px 80px rgba(0,0,0,0.6)", position: "relative", height: 400 }}>
          <Image src={f.image} alt={f.title} style={{ width: "100%", height: "100%", display: "block", objectFit: "cover" }} />
          <Box sx={{ position: "absolute", inset: 0, backgroundImage: "repeating-linear-gradient(0deg,transparent,transparent 3px,rgba(0,0,0,0.04) 3px,rgba(0,0,0,0.04) 4px)", pointerEvents: "none" }} />
        </Box>
      </Box>

      <Box sx={{
        flex: 1,
        opacity: inView ? 1 : 0,
        transform: inView ? "translateX(0)" : `translateX(${txtSlideFrom})`,
        transition: "opacity 0.7s ease 0.15s, transform 0.7s ease 0.15s",
      }}>
        <Typography variant="overline" sx={{ color: "rgba(255,255,255,0.3)", letterSpacing: "0.18em", fontSize: "0.65rem", display: "block", mb: 2 }}>
          {f.tag}
        </Typography>
        <Typography variant="h4" sx={{ fontWeight: 800, color: "#fff", lineHeight: 1.15, letterSpacing: "-0.025em", mb: 2.5 }}>
          {f.title}
        </Typography>
        <Typography variant="body1" sx={{ color: "rgba(255,255,255,0.5)", lineHeight: 1.9, mb: 5 }}>
          {f.description}
        </Typography>
        <Box sx={{ display: "flex", gap: 5 }}>
          {f.stats.map((s: any) => (
            <Box key={s.label}>
              <Typography variant="h5" sx={{ fontWeight: 800, color: "#fff", lineHeight: 1, letterSpacing: "-0.02em" }}>
                {s.value}
              </Typography>
              <Typography variant="caption" sx={{ color: "rgba(255,255,255,0.3)", letterSpacing: "0.08em", textTransform: "uppercase" }}>
                {s.label}
              </Typography>
            </Box>
          ))}
        </Box>
      </Box>
    </Box>
  );
};
