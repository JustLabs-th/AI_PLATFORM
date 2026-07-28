"use client";

import { useEffect, useId, useState } from "react";
import Box from "@mui/material/Box";
import Typography from "@mui/material/Typography";
import { useTheme } from "@mui/material/styles";
import mermaid from "mermaid";

interface MermaidDiagramProps {
  code: string;
}

// Renders one ```mermaid code block as an inline SVG. Re-renders when the
// diagram source or the app's light/dark mode changes (mermaid bakes colors
// into the SVG at render time, so a theme toggle needs a fresh render).
export default function MermaidDiagram({ code }: MermaidDiagramProps) {
  const theme = useTheme();
  const rawId = useId().replace(/[:]/g, "-");
  const [svg, setSvg] = useState<string>("");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    mermaid.initialize({
      startOnLoad: false,
      theme: theme.palette.mode === "dark" ? "dark" : "default",
      securityLevel: "strict",
      fontFamily: "inherit",
      // Without this, a failed render still resolves — mermaid draws its own
      // "Syntax error..." graphic and injects a stray element straight into
      // document.body (outside React's tree, so it survives client-side nav
      // between tabs). This makes render() reject cleanly instead, so our
      // own .catch() below is the only error path and nothing leaks into body.
      suppressErrorRendering: true,
    });
    mermaid
      .render(`mermaid-${rawId}`, code)
      .then(({ svg }) => {
        if (!cancelled) {
          setSvg(svg);
          setError(null);
        }
      })
      .catch((e) => {
        if (!cancelled) setError(e?.message || String(e));
      });
    return () => {
      cancelled = true;
    };
  }, [code, rawId, theme.palette.mode]);

  if (error) {
    return (
      <Box
        sx={{
          p: 2,
          my: 2,
          border: "1px solid",
          borderColor: "error.main",
          borderRadius: 1,
          bgcolor: "rgba(244,67,54,0.06)",
        }}
      >
        <Typography sx={{ color: "error.main", fontSize: 12.5, fontWeight: 600, mb: 0.5 }}>
          Mermaid diagram failed to render
        </Typography>
        <Typography
          component="pre"
          sx={{ color: "text.secondary", fontSize: 11.5, whiteSpace: "pre-wrap", m: 0, fontFamily: "monospace" }}
        >
          {error}
        </Typography>
      </Box>
    );
  }

  if (!svg) {
    return (
      <Box sx={{ py: 3, textAlign: "center", color: "text.secondary", fontSize: 13 }}>
        Rendering diagram…
      </Box>
    );
  }

  return (
    <Box
      sx={{ my: 2, overflowX: "auto", "& svg": { maxWidth: "100%", height: "auto" } }}
      dangerouslySetInnerHTML={{ __html: svg }}
    />
  );
}
