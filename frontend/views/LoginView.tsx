"use client";

import { useState, useEffect } from "react";
import {
  Box,
  Button,
  TextField,
  Typography,
  Stack,
  Collapse,
  Alert,
  useTheme,
  useMediaQuery,
  Divider,
} from "@mui/material";
import Image from "next/image";

import thumbnail_image_d from "../public/thumbnail_image_d.jpg";
import thumbnail_image_f from "../public/thumbnail_image_f.jpg";
import srt_logo from "../public/srt_logo.png";

import { EachApp, features } from "../constants/loginData";
import { HardwareShowcase } from "../components/Login/HardwareShowcase";
import { AnimatedFeatureRow } from "../components/Login/AnimatedFeatureRow";
import { ParticleBackground } from "../components/Login/ParticleBackground";

interface LoginViewProps {
  onLogin: (data: { code: string; password: string }) => void;
  error: string | null;
}

const LoginView: React.FC<LoginViewProps> = ({ onLogin, error }) => {
  const theme = useTheme();
  const isMobile = useMediaQuery(theme.breakpoints.down("md"));
  const [code, setCode] = useState<string>("");
  const [password, setPassword] = useState<string>("");
  const [codeError, setCodeError] = useState(false);
  const [passwordError, setPasswordError] = useState(false);
  const [activeFeature, setActiveFeature] = useState(0);
  const [heroReady, setHeroReady] = useState(false);

  useEffect(() => {
    const t = setTimeout(() => setHeroReady(true), 80);
    return () => clearTimeout(t);
  }, []);

  useEffect(() => {
    const t = setInterval(() => setActiveFeature(p => (p + 1) % features.length), 5000);
    return () => clearInterval(t);
  }, []);

  const handleSubmit = (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    let hasError = false;
    if (!code) { setCodeError(true); hasError = true; setTimeout(() => setCodeError(false), 3000); }
    if (!password) { setPasswordError(true); hasError = true; setTimeout(() => setPasswordError(false), 3000); }
    if (hasError) return;
    onLogin({ code, password });
  };

  const hasError = Boolean(codeError || passwordError || error);

  return (
    <Box sx={{ minHeight: "100vh", bgcolor: "#080c10", color: "#fff" }}>
      {/* ── Hero ── */}
      <Box sx={{ minHeight: "100vh", display: "flex", flexDirection: isMobile ? "column" : "row", position: "relative", overflow: "hidden" }}>
        <ParticleBackground />
        <Box sx={{ position: "absolute", inset: 0, zIndex: 0, backgroundImage: "linear-gradient(rgba(255,255,255,0.02) 1px,transparent 1px),linear-gradient(90deg,rgba(255,255,255,0.02) 1px,transparent 1px)", backgroundSize: "64px 64px" }} />

        {/* Left: Feature showcase */}
        {!isMobile && (
          <Box sx={{
            flex: "0 0 60%", display: "flex", flexDirection: "column", justifyContent: "center",
            p: 7, position: "relative", zIndex: 1,
            opacity: heroReady ? 1 : 0,
            transform: heroReady ? "translateX(0)" : "translateX(-48px)",
            transition: "opacity 0.75s ease, transform 0.75s ease",
          }}>
            <Typography
              variant="h2"
              sx={{
                display: "inline-block",
                fontStyle: "italic",
                fontWeight: 900,
                letterSpacing: "0.12em",
                textTransform: "uppercase",
                fontSize: "3rem",
                color: "common.white",
                filter: "drop-shadow(0 2px 8px rgba(255,255,255,.15))",
                transition: "all .3s ease",
                "&:hover": {
                  transform: "translateY(-1px) scale(1.02)",
                  filter: "drop-shadow(0 4px 12px rgba(255,255,255,.3))",
                },
              }}
            >
              TIANYAN
              <br />
              <Box
                component="span"
                sx={{
                  display: "inline-block",
                  fontStyle: "italic",
                  fontWeight: 900,
                  letterSpacing: "0.12em",
                  textTransform: "uppercase",
                  fontSize: "3rem",
                  background: `linear-gradient(
                    90deg,
                    ${theme.palette.primary.main} 0%,
                    ${theme.palette.info.light} 40%,
                    ${theme.palette.success.main} 100%
                  )`,
                  WebkitBackgroundClip: "text",
                  backgroundClip: "text",
                  WebkitTextFillColor: "transparent",
                  filter: "drop-shadow(0 2px 8px rgba(37,99,235,.25))",
                  transition: "all .3s ease",
                  "&:hover": {
                    transform: "translateY(-1px) scale(1.02)",
                    filter: "drop-shadow(0 4px 12px rgba(37,99,235,.4))",
                  },
                }}
              >
                TIANYAN Industrial Vision & Edge AI Platform
              </Box>
            </Typography>
            <Typography variant="body1" sx={{ color: "rgba(255,255,255,0.45)", maxWidth: 1000, lineHeight: 1.8, mb: 6 }}>
              AI-driven visual inspection and process control — from model training to live production monitoring.
            </Typography>

            <Box sx={{ display: "flex", gap: 1, mb: 4 }}>
              {features.map((_, i) => (
                <Box key={i} onClick={() => setActiveFeature(i)} sx={{ cursor: "pointer", flex: i === activeFeature ? 4 : 1, height: 2, borderRadius: 1, bgcolor: i === activeFeature ? "rgba(255,255,255,0.8)" : "rgba(255,255,255,0.12)", transition: "all 0.6s cubic-bezier(0.4,0,0.2,1)" }} />
              ))}
            </Box>

            {features.map((f, i) => (
              <Box key={i} sx={{ display: i === activeFeature ? "flex" : "none", gap: 4, alignItems: "flex-start" }}>
                <Box sx={{ flex: "0 0 46%", overflow: "hidden", border: "1px solid rgba(255,255,255,0.1)", boxShadow: "0 16px 48px rgba(0,0,0,0.6)", position: "relative", height: 260, animation: "slideFromRight 0.45s ease both", "@keyframes slideFromRight": { from: { opacity: 0, transform: "translateX(32px)" }, to: { opacity: 1, transform: "translateX(0)" } } }}>
                  <Image src={f.image} alt={f.title} style={{ width: "100%", height: "100%", display: "block", objectFit: "cover" }} />
                </Box>
                <Box sx={{ flex: 1, pt: 0.5, animation: "slideFromLeft 0.45s ease both", "@keyframes slideFromLeft": { from: { opacity: 0, transform: "translateX(-32px)" }, to: { opacity: 1, transform: "translateX(0)" } } }}>
                  <Typography variant="overline" sx={{ color: "rgba(255,255,255,0.3)", letterSpacing: "0.14em", fontSize: "0.6rem", display: "block", mb: 1.5 }}>{f.tag}</Typography>
                  <Typography variant="h6" sx={{ fontWeight: 700, color: "#fff", lineHeight: 1.3, mb: 1.5 }}>{f.title}</Typography>
                  <Typography variant="body2" sx={{ color: "rgba(255,255,255,0.5)", lineHeight: 1.8 }}>{f.description}</Typography>
                  <Box sx={{ display: "flex", gap: 3, mt: 3 }}>
                    {f.stats.map((s: any) => (
                      <Box key={s.label}>
                        <Typography variant="h6" sx={{ fontWeight: 700, color: "#fff", lineHeight: 1 }}>{s.value}</Typography>
                        <Typography variant="caption" sx={{ color: "rgba(255,255,255,0.35)", letterSpacing: "0.06em" }}>{s.label}</Typography>
                      </Box>
                    ))}
                  </Box>
                </Box>
              </Box>
            ))}
          </Box>
        )}

        {/* Right: Login */}
        <Box sx={{
          flex: isMobile ? "1" : "0 0 40%",
          display: "flex", alignItems: !isMobile ? "left" : "center", justifyContent: !isMobile ? "left" : "center",
          p: isMobile ? 2 : 4, position: "relative", zIndex: 1,
          opacity: heroReady ? 1 : 0,
          transform: heroReady ? "translateX(0)" : "translateX(48px)",
          transition: "opacity 0.75s ease 0.1s, transform 0.75s ease 0.1s",
        }}>
          <Box display="flex" flexDirection="column" justifyContent="space-between" minHeight="86vh" overflow="hidden" px={2} width="100%" maxWidth="480px">
            <Box width="100%" mx="auto" flexGrow={1} display="flex" flexDirection="column" justifyContent="center" textAlign="center">
              <Typography variant="h5" align="center" gutterBottom>WELCOME TO</Typography>
              <Typography variant="h5" align="center" gutterBottom fontWeight="bold"                 sx={{
                  display: "inline-block",
                  fontStyle: "italic",
                  fontWeight: 900,
                  letterSpacing: "0.12em",
                  textTransform: "uppercase",
                  fontSize: "2rem",
                  background: `linear-gradient(
                    90deg,
                    ${theme.palette.primary.main} 0%,
                    ${theme.palette.info.light} 40%,
                    ${theme.palette.success.main} 100%
                  )`,
                  WebkitBackgroundClip: "text",
                  backgroundClip: "text",
                  WebkitTextFillColor: "transparent",
                  filter: "drop-shadow(0 2px 8px rgba(37,99,235,.25))",
                  transition: "all .3s ease",
                  "&:hover": {
                    transform: "translateY(-1px) scale(1.02)",
                    filter: "drop-shadow(0 4px 12px rgba(37,99,235,.4))",
                  },
                }}>
                TIANYAN
              </Typography>
              <Typography variant="caption" sx={{ display: "block", color: "rgba(255,255,255,0.48)", mb: 2, letterSpacing: "0.08em" }}>
                TIANYAN Industrial Vision & Edge AI Platform · by piepie
              </Typography>

              <form onSubmit={handleSubmit}>
                <Stack spacing={3}>
                  <Collapse in={hasError}>
                    <Alert severity="error">{error || "Please enter your employee ID and password."}</Alert>
                  </Collapse>

                  <TextField
                    size="small" fullWidth label="Employee ID" type="text"
                    value={code} onChange={e => setCode(e.target.value)}
                    onKeyDown={e => e.key === "Enter" && handleSubmit()}
                    placeholder="Employee ID" required variant="outlined" error={codeError}
                    sx={{ "& .MuiOutlinedInput-root": { color: "#fff", "& fieldset": { borderColor: "rgba(255,255,255,0.3)" }, "&:hover fieldset": { borderColor: "rgba(255,255,255,0.6)" }, "&.Mui-focused fieldset": { borderColor: "#fff" } }, "& .MuiInputLabel-root": { color: "rgba(255,255,255,0.5)" }, "& .MuiInputLabel-root.Mui-focused": { color: "#fff" }, "& .MuiInputBase-input::placeholder": { color: "rgba(255,255,255,0.3)" } }}
                  />

                  <TextField
                    size="small" fullWidth label="Password" type="password"
                    value={password} onChange={e => setPassword(e.target.value)}
                    onKeyDown={e => e.key === "Enter" && handleSubmit()}
                    required variant="outlined" error={passwordError}
                    sx={{ "& .MuiOutlinedInput-root": { color: "#fff", "& fieldset": { borderColor: "rgba(255,255,255,0.3)" }, "&:hover fieldset": { borderColor: "rgba(255,255,255,0.6)" }, "&.Mui-focused fieldset": { borderColor: "#fff" } }, "& .MuiInputLabel-root": { color: "rgba(255,255,255,0.5)" }, "& .MuiInputLabel-root.Mui-focused": { color: "#fff" } }}
                  />

                  <Button type="submit" fullWidth variant="contained" size="small" sx={{ py: 1, fontWeight: 500 }}>
                    Sign in
                  </Button>
                  <a
                    href="#"
                    style={{
                      color: "#2563eb",
                      textDecoration: "none",
                      transition: "0.2s",
                    }}
                    onMouseEnter={(e) => {
                      e.currentTarget.style.textDecoration = "underline";
                      e.currentTarget.style.color = "#1d4ed8";
                    }}
                    onMouseLeave={(e) => {
                      e.currentTarget.style.textDecoration = "none";
                      e.currentTarget.style.color = "#2563eb";
                    }}
                  >
                    Don't have an account? Register
                  </a>
                  <Typography component="div" textAlign="center" color="text.secondary" fontFamily="Biryani-Regular, Helvetica" mt={4}>
                    <Box component="span" sx={{ fontWeight: "bold", color: "red" }}>DIGITAL TRANFORMATION</Box>
                    <br />
                    <Typography color="text.secondary" sx={{ whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                      If you encounter any issues, contact Poomkiad (Ext. 3611).
                    </Typography>
                    <Box sx={{ display: "flex", justifyContent: "center", alignItems: "center", gap: 4, flexWrap: "wrap", mt: 4 }}>
                      <Box sx={{ display: "flex", alignItems: "center", justifyContent: "center", flexWrap: "wrap", gap: 2, mt: -4 }}>
                        <Box sx={{ display: "flex", alignItems: "center", gap: 1 }}>
                          <Typography component="div" fontFamily="Biryani-Regular, Helvetica" color="text.secondary">Supports running on</Typography>
                        </Box>
                        {EachApp.map(({ svg, label }, index) => (
                          <Box key={index} sx={{ display: "flex", alignItems: "center", gap: 1 }}>
                            {svg}
                            <Typography variant="body2" color="text.secondary">{label}</Typography>
                          </Box>
                        ))}
                      </Box>
                    </Box>
                  </Typography>

                  <Box display="flex" alignItems="center" justifyContent="center" gap={1} sx={{ pt: 0 }}>
                    {[thumbnail_image_d, thumbnail_image_f, srt_logo].map((src, index) => {
                      const isSrtLogo = src === srt_logo;
                      return (
                        <Box key={index} sx={{ cursor: "pointer" }}>
                          <Image src={src} alt={`logo-${index}`} height={isMobile ? 25 : 35} style={{ objectFit: "contain", filter: isSrtLogo && theme.palette.mode === "dark" ? "invert(1)" : "none" }} onClick={() => window.location.reload()} />
                        </Box>
                      );
                    })}
                  </Box>
                </Stack>
              </form>
            </Box>
          </Box>
        </Box>

        {/* Mobile: feature strip */}
        {isMobile && (
          <Box sx={{ px: 3, pb: 5, position: "relative", zIndex: 1 }}>
            <Typography variant="overline" sx={{ color: "rgba(255,255,255,0.3)", letterSpacing: "0.18em", display: "block", textAlign: "center", mb: 2 }}>Capabilities</Typography>
            <Box sx={{ display: "flex", gap: 2, overflowX: "auto", pb: 1 }}>
              {features.map((f, i) => (
                <Box key={i} sx={{ flex: "0 0 220px", borderRadius: 2, overflow: "hidden", border: "1px solid rgba(255,255,255,0.08)" }}>
                  <Image src={f.image} alt={f.title} style={{ width: "100%", height: 110, objectFit: "cover" }} />
                  <Box sx={{ p: 1.5 }}>
                    <Typography variant="overline" sx={{ color: "rgba(255,255,255,0.3)", fontSize: "0.55rem", letterSpacing: "0.12em" }}>{f.tag}</Typography>
                    <Typography variant="body2" sx={{ fontWeight: 700, color: "#fff", lineHeight: 1.3, mt: 0.5 }}>{f.title}</Typography>
                  </Box>
                </Box>
              ))}
            </Box>
          </Box>
        )}
      </Box>

      {/* ── Feature Detail Sections ── */}
      {!isMobile && (
        <Box sx={{ py: 12, px: { md: 8, lg: 14 } }}>
          <Divider sx={{ borderColor: "rgba(255,255,255,0.06)", mb: 12 }} />
          <Stack divider={<Divider sx={{ borderColor: "rgba(255,255,255,0.06)" }} />} spacing={0}>
            {features.map((f, i) => (
              <AnimatedFeatureRow key={i} f={f} i={i} />
            ))}
          </Stack>
        </Box>
      )}

      {/* ── Hardware Showcase ── */}
      {!isMobile && <HardwareShowcase />}

    </Box>
  );
};

export default LoginView;
