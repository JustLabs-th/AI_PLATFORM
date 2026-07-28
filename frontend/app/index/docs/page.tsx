"use client";

import * as React from "react";
import ProtectedRoute from "@/components/ProtectedRoute";
import MermaidDiagram from "@/components/MermaidDiagram";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import Box from "@mui/material/Box";
import Paper from "@mui/material/Paper";
import Tabs from "@mui/material/Tabs";
import Tab from "@mui/material/Tab";
import Typography from "@mui/material/Typography";
import CircularProgress from "@mui/material/CircularProgress";
import Alert from "@mui/material/Alert";
import Link from "@mui/material/Link";
import { useTheme, Theme } from "@mui/material/styles";
import MenuBookIcon from "@mui/icons-material/MenuBook";
import { getAuthHeaders } from "@/app/callback/index";

interface DocMeta {
  key: string;
  label: string;
}

// Renders the ```mermaid fenced block that react-markdown/remark-gfm hands
// us as <pre><code class="language-mermaid">...</code></pre> — everything
// else falls back to a GitHub-flavored <pre> block.
function makeMarkdownComponents(theme: Theme) {
  const borderColor = theme.palette.divider;

  return {
    h1: (p: any) => (
      <Typography component="h1" sx={{ fontSize: "1.9rem", fontWeight: 700, mt: 3, mb: 1.5, pb: 1, borderBottom: "1px solid", borderColor }} {...p} />
    ),
    h2: (p: any) => (
      <Typography component="h2" sx={{ fontSize: "1.5rem", fontWeight: 700, mt: 3.5, mb: 1.5, pb: 0.75, borderBottom: "1px solid", borderColor }} {...p} />
    ),
    h3: (p: any) => (
      <Typography component="h3" sx={{ fontSize: "1.25rem", fontWeight: 700, mt: 3, mb: 1 }} {...p} />
    ),
    h4: (p: any) => (
      <Typography component="h4" sx={{ fontSize: "1.05rem", fontWeight: 700, mt: 2.5, mb: 1 }} {...p} />
    ),
    p: (p: any) => <Typography component="p" sx={{ fontSize: "0.95rem", lineHeight: 1.7, mb: 1.75 }} {...p} />,
    a: (p: any) => <Link {...p} sx={{ color: "primary.main" }} target={p.href?.startsWith("http") ? "_blank" : undefined} rel="noreferrer" />,
    ul: (p: any) => <Box component="ul" sx={{ pl: 3, mb: 1.75, fontSize: "0.95rem", lineHeight: 1.7 }} {...p} />,
    ol: (p: any) => <Box component="ol" sx={{ pl: 3, mb: 1.75, fontSize: "0.95rem", lineHeight: 1.7 }} {...p} />,
    li: (p: any) => <Box component="li" sx={{ mb: 0.5 }} {...p} />,
    blockquote: (p: any) => (
      <Box component="blockquote" sx={{ m: 0, mb: 1.75, pl: 2, borderLeft: "3px solid", borderColor, color: "text.secondary" }} {...p} />
    ),
    hr: () => <Box component="hr" sx={{ border: "none", borderTop: "1px solid", borderColor, my: 3 }} />,
    table: (p: any) => (
      <Box sx={{ overflowX: "auto", mb: 2 }}>
        <Box component="table" sx={{ borderCollapse: "collapse", width: "100%", fontSize: "0.88rem" }} {...p} />
      </Box>
    ),
    thead: (p: any) => <Box component="thead" {...p} />,
    th: (p: any) => (
      <Box component="th" sx={{ border: "1px solid", borderColor, px: 1.5, py: 0.75, textAlign: "left", fontWeight: 700, bgcolor: "action.hover" }} {...p} />
    ),
    td: (p: any) => <Box component="td" sx={{ border: "1px solid", borderColor, px: 1.5, py: 0.75 }} {...p} />,
    code: ({ className, children, ...rest }: any) => {
      // Inline code (no language- className) only — fenced blocks are
      // handled by the `pre` override below so they never reach here as
      // a bare <code>.
      if (!className) {
        return (
          <Box
            component="code"
            sx={{
              fontFamily: "monospace",
              fontSize: "0.85em",
              bgcolor: "action.hover",
              px: "5px",
              py: "1px",
              borderRadius: "4px",
            }}
            {...rest}
          >
            {children}
          </Box>
        );
      }
      return (
        <code className={className} {...rest}>
          {children}
        </code>
      );
    },
    pre: ({ children }: any) => {
      const child = Array.isArray(children) ? children[0] : children;
      const codeProps = React.isValidElement(child) ? (child.props as any) : null;
      const className: string = codeProps?.className || "";
      const match = /language-(\w+)/.exec(className);
      const text = codeProps ? String(codeProps.children ?? "").replace(/\n$/, "") : "";

      if (match?.[1] === "mermaid") {
        return <MermaidDiagram code={text} />;
      }

      return (
        <Box
          component="pre"
          sx={{
            bgcolor: "action.hover",
            border: "1px solid",
            borderColor,
            borderRadius: 1.5,
            p: 1.75,
            mb: 2,
            overflowX: "auto",
            fontSize: "0.82rem",
            lineHeight: 1.6,
          }}
        >
          {children}
        </Box>
      );
    },
  };
}

export default function SystemDocsPage() {
  const theme = useTheme();
  const [docs, setDocs] = React.useState<DocMeta[]>([]);
  const [active, setActive] = React.useState<string>("root");
  const [content, setContent] = React.useState<string>("");
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    fetch("/api/system-docs", { headers: getAuthHeaders() })
      .then((r) => r.json())
      .then((data) => setDocs(data.docs || []))
      .catch(() => {});
  }, []);

  React.useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    fetch(`/api/system-docs?doc=${encodeURIComponent(active)}`, { headers: getAuthHeaders() })
      .then((r) => r.json())
      .then((data) => {
        if (cancelled) return;
        if (data.error) setError(data.message || data.error);
        else setContent(data.content || "");
      })
      .catch((e) => {
        if (!cancelled) setError(String(e?.message || e));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [active]);

  const markdownComponents = React.useMemo(() => makeMarkdownComponents(theme), [theme]);

  return (
    <ProtectedRoute>
      <Box >
        <Box sx={{ display: "flex", alignItems: "center", gap: 1.25, mb: 2 }}>
          
          <Typography variant="h5" fontWeight={700}>System Architecture</Typography>
        </Box>

        <Tabs
          value={active}
          onChange={(_, v) => setActive(v)}
          variant="scrollable"
          scrollButtons="auto"
          sx={{
            mb: 1.5,
            minHeight: 42,
            borderBottom: "1px solid",
            borderColor: "divider",
            "& .MuiTabs-indicator": { height: 2, borderRadius: 2 },
            "& .MuiTab-root": {
              minHeight: 42,
              py: 1,
              px: 1.5,
              fontSize: "0.82rem",
              minWidth: 0,
            },
          }}
        >
          {docs.map((d) => (
            <Tab key={d.key} value={d.key} label={d.label} />
          ))}
        </Tabs>

        {loading && (
          <Box sx={{ display: "flex", justifyContent: "center", py: 8 }}>
            <CircularProgress />
          </Box>
        )}

        {!loading && error && <Alert severity="error">{error}</Alert>}

        {!loading && !error && (
          <Paper
            elevation={0}
            sx={{
              p: { xs: 2, sm: 4 },
              border: "1px solid",
              borderColor: "divider",
              borderRadius: 2,
              bgcolor: "background.paper",
            }}
          >
            <ReactMarkdown remarkPlugins={[remarkGfm]} components={markdownComponents as any}>
              {content}
            </ReactMarkdown>
          </Paper>
        )}
      </Box>
    </ProtectedRoute>
  );
}
