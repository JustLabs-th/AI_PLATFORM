"use client";

import React, { useState, useEffect, useRef } from "react";
import { subscribeToJobProgress } from "@/lib/jobProgressStream";
import {
  Box,
  Button,
  Typography,
  Paper,
  Stack,
  Grid,
  CircularProgress,
  Card,
  IconButton,
  Tooltip,
  Chip,
  Divider,
  alpha,
  useTheme,
  Slider,
  CardMedia,
  Autocomplete,
  TextField,
  Avatar,
} from "@mui/material";
import {
  PlayArrow,
  FolderSpecial,
  Folder as FolderIcon,
  CloudUpload,
  Videocam,
  ModelTraining as ModelTrainingIcon,
} from "@mui/icons-material";
import { useAlertDialog } from "@/components/AlertDialog";
import { aiFetch } from "@/lib/aiAuth";
import { useDatasetOptions, formatDatasetBytes } from "../ai-initiative/useDatasetOptions";

// ── AI Service API model testing (predict job against a project dataset) —
// there is no ad-hoc "run this one uploaded photo through this model"
// endpoint in the AI Service API; the only inference path is a `predict`
// job that runs a chosen model version over an entire dataset and writes
// the results back as annotations on that dataset's images. So "select a
// model from the project" necessarily means picking a dataset to test it
// against too, not testing arbitrary uploaded files.
interface ProjectModelVersion {
  id: string;
  name?: string;
  version_num: number;
  is_pretrained: boolean;
  created_at?: string;
  metrics?: string; // base64-encoded JSON, same shape as ModelVersionsTab.tsx
}

function formatModelVersionDate(iso?: string): string {
  if (!iso) return "";
  try {
    return new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
  } catch {
    return "";
  }
}
interface PredictJob {
  id: string;
  status: string;
  progress: number;
  progress_msg?: string;
  error?: string;
}
interface ResultImage {
  id: string;
  filename?: string;
  width?: number;
  height?: number;
  annotation_count: number;
}
interface ResultAnnotation {
  id: string;
  image_id: string;
  job_id?: string | null;
  label_name?: string;
  bbox?: { x: number; y: number; w: number; h: number } | null;
  polygon?: { x: number; y: number }[] | null;
}

const ModelTesting: React.FC<{ projectKey: string; visible?: boolean }> = ({ projectKey, visible }) => {
  const theme = useTheme();
  const { showAlert, dialog: alertDialogEl } = useAlertDialog();

  const [projectModels, setProjectModels] = useState<ProjectModelVersion[]>([]);
  const { datasets: projectDatasets, loading: datasetsLoading } = useDatasetOptions(projectKey);
  const [projectModelsLoading, setProjectModelsLoading] = useState(false);
  const projectOptionsLoading = projectModelsLoading || datasetsLoading;
  const [selectedModelVersionId, setSelectedModelVersionId] = useState("");
  const [selectedTestDatasetId, setSelectedTestDatasetId] = useState("");
  const [confidence, setConfidence] = useState(0.5);

  const [predictJobId, setPredictJobId] = useState<string | null>(null);
  const [predictStatus, setPredictStatus] = useState<string | null>(null);
  const [predictLog, setPredictLog] = useState<string[]>([]);
  const [predictRunning, setPredictRunning] = useState(false);
  const predictPollRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const predictStreamCleanupRef = useRef<(() => void) | null>(null);

  const [resultImages, setResultImages] = useState<ResultImage[]>([]);
  const [resultUrls, setResultUrls] = useState<Record<string, string>>({});
  const [resultDims, setResultDims] = useState<Record<string, { width: number; height: number }>>({});
  const [resultAnnotations, setResultAnnotations] = useState<Record<string, ResultAnnotation[]>>({});
  const resultObjectUrlsRef = useRef<string[]>([]);
  useEffect(() => () => { resultObjectUrlsRef.current.forEach((u) => URL.revokeObjectURL(u)); }, []);

  // POST /v1/projects/{key}/videos/predict — separate from the dataset
  // predict job above: synchronous (no job queue/polling), takes one video
  // file directly and returns the annotated mp4 in the response body.
  const [videoFile, setVideoFile] = useState<File | null>(null);
  const [videoPredictRunning, setVideoPredictRunning] = useState(false);
  const [videoResultUrl, setVideoResultUrl] = useState<string | null>(null);
  const videoResultUrlRef = useRef<string | null>(null);
  useEffect(() => () => { if (videoResultUrlRef.current) URL.revokeObjectURL(videoResultUrlRef.current); }, []);

  useEffect(() => {
    if (!projectKey || visible === false) return;
    setProjectModelsLoading(true);
    aiFetch(`/projects/${projectKey}/models`)
      .then((r) => r.json())
      .then((modelsBody) => setProjectModels(Array.isArray(modelsBody?.data) ? modelsBody.data : []))
      .catch(() => {})
      .finally(() => setProjectModelsLoading(false));
  }, [projectKey, visible]);

  const stopPredictPolling = () => {
    if (predictPollRef.current) {
      clearInterval(predictPollRef.current);
      predictPollRef.current = null;
    }
    predictStreamCleanupRef.current?.();
    predictStreamCleanupRef.current = null;
  };
  useEffect(() => () => stopPredictPolling(), []);

  // Loads the tested dataset's images + the annotations the predict job just
  // wrote, so results show as real boxes on the actual images — same
  // bbox/polygon math as DatasetsTab.tsx's overlay (center-based, normalized
  // 0-1 relative to each image's own pixel size).
  const loadPredictResults = async (datasetId: string, jobId: string) => {
    try {
      const [res, annotationsRes] = await Promise.all([
        aiFetch(`/projects/${projectKey}/datasets/${datasetId}/images?limit=30&offset=0`),
        aiFetch(`/jobs/${jobId}/annotations`),
      ]);
      const [body, annotationsBody] = await Promise.all([res.json(), annotationsRes.json()]);
      if (!res.ok) throw new Error(body?.detail || "Failed to load result images");
      if (!annotationsRes.ok) {
        throw new Error(annotationsBody?.detail || "Failed to load prediction annotations");
      }
      const rows: ResultImage[] = body.data || [];
      setResultImages(rows);

      resultObjectUrlsRef.current.forEach((u) => URL.revokeObjectURL(u));
      resultObjectUrlsRef.current = [];
      setResultUrls({});
      setResultDims({});
      const groupedAnnotations = (Array.isArray(annotationsBody?.data) ? annotationsBody.data : [])
        .reduce((grouped: Record<string, ResultAnnotation[]>, annotation: ResultAnnotation) => {
          if (!annotation.image_id) return grouped;
          (grouped[annotation.image_id] ||= []).push(annotation);
          return grouped;
        }, {});
      setResultAnnotations(groupedAnnotations);

      await Promise.all(
        rows.map(async (img) => {
          try {
            const imgRes = await aiFetch(`/images/${img.id}/data`);
            if (!imgRes.ok) return;
            const blob = await imgRes.blob();
            const url = URL.createObjectURL(blob);
            resultObjectUrlsRef.current.push(url);
            setResultUrls((prev) => ({ ...prev, [img.id]: url }));
            const probe = new Image();
            probe.onload = () => setResultDims((prev) => ({ ...prev, [img.id]: { width: probe.naturalWidth, height: probe.naturalHeight } }));
            probe.src = url;
          } catch {}
        })
      );
    } catch (error: any) {
      await showAlert(error?.message || "Failed to load test results.");
    }
  };

  const pollPredictJob = (id: string, datasetId: string) => {
    stopPredictPolling();
    predictStreamCleanupRef.current = subscribeToJobProgress(id, (event) => {
      if (event.type === "progress") {
        setPredictStatus("running");
        setPredictLog((prev) => [...prev, `[RUNNING] ${event.progress}% ${event.message}`]);
      } else if (event.type === "complete") {
        stopPredictPolling();
        setPredictStatus("completed");
        setPredictRunning(false);
        setPredictLog((prev) => [...prev, "Detection complete — loading results..."]);
        void loadPredictResults(datasetId, id);
      } else {
        stopPredictPolling();
        setPredictStatus("failed");
        setPredictRunning(false);
        setPredictLog((prev) => [...prev, `ERROR: ${event.error}`]);
      }
    });
    let lastMsg = "";
    let consecutiveFailures = 0;
    // A predict job on a tiny dataset can finish in well under a second
    // (confirmed via worker logs: job_started -> job_success in <1s) —
    // faster than this poll's own interval. A single transient/early fetch
    // failure used to kill the whole loop immediately (stopPredictPolling
    // on the very first caught error), meaning the loop could die before
    // it ever got a chance to see "completed" and load the results — the
    // job succeeded server-side but the frontend never found out. Now it
    // only gives up after several consecutive failures, matching the more
    // resilient pattern already used for training-job polling.
    const MAX_CONSECUTIVE_FAILURES = 5;
    predictPollRef.current = setInterval(async () => {
      try {
        // Work around the gateway's current 401 on GET /v1/jobs/{id};
        // project-scoped list uses the same JWT and is authorized.
        const res = await aiFetch(`/projects/${projectKey}/jobs`);
        const body = await res.json();
        if (!res.ok) throw new Error(body?.detail || body?.title || "Failed to fetch job status");
        consecutiveFailures = 0;
        const job = (Array.isArray(body?.data)
          ? body.data.find((item: PredictJob) => item.id === id)
          : null) as PredictJob | null;
        if (!job) return;
        const statusLc = (job.status || "").toLowerCase();
        setPredictStatus(statusLc);
        const isInProgress = statusLc === "queued" || statusLc === "running";
        const isFailed = !isInProgress && (statusLc.includes("fail") || statusLc.includes("error") || statusLc.includes("cancel"));

        if (isInProgress) {
          const msg = `[${statusLc.toUpperCase()}] ${job.progress}% ${job.progress_msg || ""}`.trim();
          if (msg !== lastMsg) {
            lastMsg = msg;
            setPredictLog((prev) => [...prev, msg]);
          }
        } else if (isFailed) {
          stopPredictPolling();
          setPredictRunning(false);
          setPredictLog((prev) => [...prev, `ERROR: ${job.error || `Predict job ${job.status}`}`]);
        } else {
          // Terminal and not a failure -> treat as completed, regardless of
          // the exact status string (see training.tsx's poll effect for the
          // same defensive reasoning).
          stopPredictPolling();
          setPredictRunning(false);
          setPredictLog((prev) => [...prev, "Detection complete — loading results..."]);
          await loadPredictResults(datasetId, id);
        }
      } catch (err: any) {
        consecutiveFailures += 1;
        if (consecutiveFailures >= MAX_CONSECUTIVE_FAILURES) {
          stopPredictPolling();
          setPredictRunning(false);
          setPredictLog((prev) => [...prev, `ERROR: ${err?.message || "Failed to poll job status"}`]);
        }
        // otherwise: best-effort, try again next tick
      }
    }, 1500);
  };

  const handleRunProjectPredict = async () => {
    if (!selectedModelVersionId || !selectedTestDatasetId) {
      await showAlert("Please select both a model and a dataset to test against.");
      return;
    }
    setPredictRunning(true);
    setPredictJobId(null);
    setPredictStatus(null);
    setResultImages([]);
    setResultAnnotations({});
    setVideoResultUrl(null); // switching back to the image-grid result view
    setPredictLog(["Queuing predict job..."]);
    try {
      const res = await aiFetch(`/projects/${projectKey}/jobs`, {
        method: "POST",
        body: {
          job_type: "predict",
          dataset_id: selectedTestDatasetId,
          model_version_id: selectedModelVersionId,
          confidence,
        },
      });
      const body = await res.json();
      if (!res.ok) throw new Error(body?.detail || body?.title || "Failed to start predict job");
      const job: PredictJob = body.data;
      setPredictJobId(job.id);
      setPredictStatus(job.status);
      setPredictLog((prev) => [...prev, `Job queued (id: ${job.id}). Waiting for a GPU worker...`]);
      pollPredictJob(job.id, selectedTestDatasetId);
    } catch (error: any) {
      setPredictRunning(false);
      setPredictLog((prev) => [...prev, `Error: ${error?.message || "Failed to start predict job"}`]);
    }
  };

  const handleRunVideoPredict = async () => {
    if (!selectedModelVersionId || !videoFile) {
      await showAlert("Please select a model version and a video file.");
      return;
    }
    setVideoPredictRunning(true);
    setVideoResultUrl(null);
    setResultImages([]); // switching to the video result view
    try {
      const formData = new FormData();
      formData.append("model_version_id", selectedModelVersionId);
      formData.append("confidence", String(confidence));
      formData.append("video", videoFile);
      const res = await aiFetch(`/projects/${projectKey}/videos/predict`, {
        method: "POST",
        body: formData,
      });
      if (!res.ok) {
        const body = await res.json().catch(() => null);
        throw new Error(body?.detail || body?.title || "Video prediction failed");
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      if (videoResultUrlRef.current) URL.revokeObjectURL(videoResultUrlRef.current);
      videoResultUrlRef.current = url;
      setVideoResultUrl(url);
    } catch (error: any) {
      await showAlert(error?.message || "Failed to run video prediction.");
    } finally {
      setVideoPredictRunning(false);
    }
  };

  return (
    <Box>
      {/* Note Card */}
      {/*       <Paper
              elevation={0}
              sx={{
                p: 2,
                mb: 4,
                borderRadius: 2,
                bgcolor: alpha(theme.palette.error.main, 0.05),
                border: `1px solid ${alpha(theme.palette.error.main, 0.25)}`,
              }}
            >
              <Stack direction="row" spacing={1.5} alignItems="flex-start">
                <Box
                  sx={{
                    width: 20,
                    height: 20,
                    minWidth: 20,
                    borderRadius: "50%",
                    bgcolor: "error.main",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    mt: 0.2,
                  }}
                >
                  <Typography sx={{ fontSize: "0.65rem", fontWeight: 900, color: "#000", lineHeight: 1 }}>
                    !
                  </Typography>
                </Box>
                <Box>
                  <Typography
                    variant="caption"
                    sx={{
                      fontWeight: 700,
                      display: "block",
                      mb: 0.75,
                      letterSpacing: "0.04em",
                      textTransform: "uppercase",
                    }}
                  >
                    Important Notice
                  </Typography>
                  <Typography
                    variant="caption"
                    sx={{ color: "text.secondary", lineHeight: 1.75, display: "block" }}
                  >
                    Models must pass the minimum validation threshold of{" "}
                    <Box component="span" sx={{ color: "error.main", fontWeight: 700 }}>
                      85% accuracy
                    </Box>{" "}
                    before being considered production-ready.
                  </Typography>
                  <Divider sx={{ my: 1, borderColor: alpha(theme.palette.warning.main, 0.15) }} />
                  <Typography
                    variant="caption"
                    sx={{ color: "text.secondary", lineHeight: 1.75, display: "block" }}
                  >
                    Any deployment of models that have not been formally validated and approved
                    by the DX-FA team — or that do not meet the required threshold — falls
                    outside the scope of DX-FA responsibility. The DX-FA team bears no
                    liability for outcomes arising from such deployments in a live production
                    environment.
                  </Typography>
                </Box>
              </Stack>
            </Paper> */}
      <Grid container spacing={3} sx={{ height: "100%" }}>
          <Grid
            sx={{ display: "flex" }}
            size={{
              xs: 12,
              md: 4
            }}>
            <Stack spacing={3} sx={{ width: "100%", height: "100%" }}>
              <Paper
                elevation={0}
                sx={{ p: 3, flex: 1, borderRadius: 2, borderTopLeftRadius: { md: 0 }, border: `1px solid ${alpha(theme.palette.divider, 0.1)}`, bgcolor: theme.palette.background.paper }}
              >
                <Typography variant="subtitle2" sx={{ fontWeight: 600, mb: 2, textTransform: "uppercase", letterSpacing: 0.5 }}>
                  Step 1: Model &amp; Dataset
                </Typography>
                <Stack spacing={2.5}>
                  <Autocomplete
                    fullWidth
                    size="small"
                    disabled={predictRunning || projectModelsLoading}
                    loading={projectModelsLoading}
                    options={projectModels}
                    getOptionLabel={(m) => m.name || `v${m.version_num}`}
                    isOptionEqualToValue={(a, b) => a.id === b.id}
                    value={projectModels.find((m) => m.id === selectedModelVersionId) || null}
                    onChange={(_e, value) => setSelectedModelVersionId(value ? value.id : "")}
                    noOptionsText={projectModelsLoading ? "Loading models..." : "No model versions in this project yet"}
                    renderOption={(props, m) => (
                      <li {...props} key={m.id}>
                        <Stack direction="row" spacing={1.5} alignItems="center" width="100%">
                          <Avatar sx={{ width: 32, height: 32, bgcolor: "action.selected" }}>
                            <ModelTrainingIcon fontSize="small" color="primary" />
                          </Avatar>
                          <Box flex={1} minWidth={0}>
                            <Typography variant="body2" noWrap>{m.name || `v${m.version_num}`}</Typography>
                            <Typography variant="caption" color="text.secondary" noWrap component="div">
                              Version {m.version_num}
                              {m.created_at ? ` · ${formatModelVersionDate(m.created_at)}` : ""}
                            </Typography>
                          </Box>
                          {m.is_pretrained && <Chip label="Pretrained" size="small" variant="outlined" sx={{ flexShrink: 0 }} />}
                        </Stack>
                      </li>
                    )}
                    // Scroll still works — just hides the visible scrollbar
                    // chrome (Chrome/Edge via ::-webkit-scrollbar, Firefox
                    // via scrollbar-width) so the long version list doesn't
                    // show a thick track next to it.
                    ListboxProps={{
                      sx: {
                        scrollbarWidth: "none",
                        "&::-webkit-scrollbar": { display: "none" },
                      },
                    }}
                    renderInput={(params) => <TextField {...params} label="Model version" />}
                  />

                  <Autocomplete
                    fullWidth
                    size="small"
                    disabled={predictRunning || datasetsLoading}
                    loading={datasetsLoading}
                    options={projectDatasets}
                    getOptionLabel={(d) => d.name}
                    isOptionEqualToValue={(a, b) => a.id === b.id}
                    value={projectDatasets.find((d) => d.id === selectedTestDatasetId) || null}
                    onChange={(_e, value) => setSelectedTestDatasetId(value ? value.id : "")}
                    noOptionsText={datasetsLoading ? "Loading datasets..." : "No datasets in this project yet"}
                    renderOption={(props, d) => (
                      <li {...props} key={d.id}>
                        <Stack direction="row" spacing={1.5} alignItems="center" width="100%">
                          <Avatar sx={{ width: 32, height: 32, bgcolor: "action.selected" }}>
                            <FolderIcon fontSize="small" sx={{ color: "#FFC107" }} />
                          </Avatar>
                          <Box flex={1} minWidth={0}>
                            <Typography variant="body2" noWrap>
                              {d.name}
                            </Typography>
                            <Typography variant="caption" color="text.secondary" noWrap component="div">
                              {d.image_count} {d.image_count === 1 ? "image" : "images"}
                              {d.size_bytes !== undefined ? ` · ${formatDatasetBytes(d.size_bytes)}` : ""}
                              {d.description ? ` · ${d.description}` : ""}
                            </Typography>
                          </Box>
                        </Stack>
                      </li>
                    )}
                    renderInput={(params) => <TextField {...params} label="Dataset to test against" />}
                  />

                  <Box>
                    <Typography variant="caption" color="text.secondary">
                      Confidence threshold: <strong>{confidence.toFixed(2)}</strong>
                    </Typography>
                    <Slider
                      value={confidence}
                      onChange={(_, v) => setConfidence(v as number)}
                      min={0.1}
                      max={0.95}
                      step={0.05}
                      disabled={predictRunning}
                      size="small"
                      // เพิ่ม Property sx เข้าไปที่นี่
                      sx={{
                        // ปรับแต่งความสูงของหลอด (ทั้ง Track และ Rail)
                        '& .MuiSlider-track, & .MuiSlider-rail': {
                          height: 6, // ปรับค่านี้ตามความเหมาะสม (เช่น 6px หรือ 8px) เพื่อให้ดู "เท่า" หรือสมดุลกับปุ่ม
                          borderRadius: 3, // ปรับ Border Radius ให้ครึ่งหนึ่งของ Height เพื่อให้ปลายมนสมบูรณ์
                        },
                        // ปรับแต่งขนาดของปุ่ม (Thumb) ให้เข้ากัน (หากต้องการ)
                        '& .MuiSlider-thumb': {
                          width: 14, // ปรับขนาดปุ่มเล็กน้อยถ้าจำเป็น
                          height: 14,
                          // ปรับแต่งสไตล์ปุ่มตามต้องการ เช่น เพิ่มเงา
                          boxShadow: '0 2px 4px rgba(0,0,0,0.2)',
                          '&:focus, &:hover, &.Mui-active': {
                            // ปรับแต่งสไตล์เมื่อโฟกัส ฮูเวอร์ หรือแอคทีฟ
                            boxShadow: '0 0 0 8px rgba(25, 118, 210, 0.16)', // MUI default example
                          },
                        },
                      }}
                    />
                  </Box>
                </Stack>

                <Divider sx={{ my: 2.5 }} />

                <Button
                  variant="contained"
                  fullWidth
                  size="large"
                  disabled={predictRunning || !selectedModelVersionId || !selectedTestDatasetId}
                  onClick={handleRunProjectPredict}
                  startIcon={predictRunning ? <CircularProgress size={20} color="inherit" /> : <PlayArrow />}
                  sx={{ py: 2, borderRadius: 2, fontSize: "1rem", fontWeight: 600 }}
                >
                  {predictRunning ? "Running..." : "Run Detection"}
                </Button>

                <Divider sx={{ my: 2.5 }}>
                  <Typography variant="caption" color="text.secondary">OR TEST A VIDEO</Typography>
                </Divider>

                <Stack spacing={2}>
                  <Button
                    component="label"
                    variant="outlined"
                    fullWidth
                    disabled={videoPredictRunning}
                    startIcon={<CloudUpload />}
                    sx={{
                      py: 1.5,
                      borderStyle: "dashed",
                      borderWidth: "2px",
                      borderRadius: 1.5,
                      textTransform: "none",
                      fontWeight: 600,
                      color: "text.secondary",
                      borderColor: alpha(theme.palette.primary.main, 0.3),
                      bgcolor: alpha(theme.palette.primary.main, 0.03),
                      "&:hover": { borderColor: "primary.main", bgcolor: alpha(theme.palette.primary.main, 0.06) },
                    }}
                  >
                    {videoFile ? videoFile.name : "Upload video (.mp4, .avi, .mov)"}
                    <input
                      type="file"
                      hidden
                      accept="video/*"
                      onChange={(e) => setVideoFile(e.target.files?.[0] || null)}
                    />
                  </Button>

                  <Button
                    variant="contained"
                    fullWidth
                    size="large"
                    disabled={videoPredictRunning || !selectedModelVersionId || !videoFile}
                    onClick={handleRunVideoPredict}
                    startIcon={videoPredictRunning ? <CircularProgress size={20} color="inherit" /> : <Videocam />}
                    sx={{ py: 2, borderRadius: 2, fontSize: "1rem", fontWeight: 600 }}
                  >
                    {videoPredictRunning ? "Processing video..." : "Run Video Detection"}
                  </Button>
                </Stack>
              </Paper>

              {predictLog.length > 0 && (
                <Paper
                  elevation={0}
                  sx={{
                    p: 2,
                    borderRadius: 2,
                    bgcolor: theme.palette.mode === "dark" ? "#000" : "#0a0a0a",
                    color: "#e6edf3",
                    fontFamily: '"Fira Code", "Consolas", monospace',
                    fontSize: "0.75rem",
                    maxHeight: 200,
                    overflowY: "auto",
                  }}
                >
                  {predictLog.map((l, i) => (
                    <div key={i} style={{ marginBottom: 4 }}>{l}</div>
                  ))}
                </Paper>
              )}
            </Stack>
          </Grid>

          <Grid
            size={{
              xs: 12,
              md: 8
            }}>
            {videoResultUrl ? (
              <Card
                elevation={0}
                sx={{
                  border: `1px solid ${alpha(theme.palette.divider, 0.1)}`,
                  borderRadius: 2,
                  bgcolor: "#000",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  overflow: "hidden",
                }}
              >
                <video controls src={videoResultUrl} style={{ width: "100%", maxHeight: 600 }} />
              </Card>
            ) : resultImages.length === 0 ? (
              <Card
                elevation={0}
                sx={{
                  border: `1px solid ${alpha(theme.palette.divider, 0.1)}`,
                  borderRadius: 2,
                  height: "600px",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                }}
              >
                <Stack alignItems="center" spacing={2}>
                  <FolderSpecial sx={{ fontSize: 64, color: "text.disabled" }} />
                  <Typography variant="h6" sx={{ fontWeight: 500 }}>
                    {predictRunning
                      ? "Running detection..."
                      : videoPredictRunning
                      ? "Processing video..."
                      : "Select a model and dataset, then run detection"}
                  </Typography>
                  <Typography variant="caption" color="text.secondary">
                    Results will show as boxes drawn on the dataset's images, or an annotated video
                  </Typography>
                </Stack>
              </Card>
            ) : (
              <Grid container spacing={1}>
                {resultImages.map((img) => {
                  const dims = resultDims[img.id];
                  const anns = resultAnnotations[img.id];
                  return (
                    <Grid
                      key={img.id}
                      size={{
                        xs: 12,
                        sm: 6,
                        lg: 4
                      }}>
                      <Card elevation={0} sx={{ position: "relative", borderRadius: 1.5, overflow: "hidden", height: 200, bgcolor: "#000", border: `1px solid ${alpha(theme.palette.divider, 0.1)}` }}>
                        {resultUrls[img.id] ? (
                          <CardMedia
                            component="img"
                            image={resultUrls[img.id]}
                            sx={{ height: "100%", width: "100%", objectFit: "contain" }}
                          />
                        ) : (
                          <Box sx={{ height: "100%", display: "flex", alignItems: "center", justifyContent: "center" }}>
                            <CircularProgress size={22} />
                          </Box>
                        )}
                        {anns && dims && (
                          <Box
                            component="svg"
                            viewBox={`0 0 ${dims.width} ${dims.height}`}
                            preserveAspectRatio="xMidYMid meet"
                            sx={{ position: "absolute", inset: 0, height: "100%", width: "100%", pointerEvents: "none" }}
                          >
                            {anns.map((a) => {
                              const strokeW = Math.max(1, dims.width * 0.004);
                              if (a.polygon && a.polygon.length > 0) {
                                const pts = a.polygon.map((p) => `${p.x * dims.width},${p.y * dims.height}`).join(" ");
                                return <polygon key={a.id} points={pts} fill="none" stroke="#00e676" strokeWidth={strokeW} />;
                              }
                              if (a.bbox) {
                                const w = a.bbox.w * dims.width;
                                const h = a.bbox.h * dims.height;
                                const x = a.bbox.x * dims.width - w / 2;
                                const y = a.bbox.y * dims.height - h / 2;
                                return <rect key={a.id} x={x} y={y} width={w} height={h} fill="none" stroke="#00e676" strokeWidth={strokeW} />;
                              }
                              return null;
                            })}
                          </Box>
                        )}
                        <Box sx={{ position: "absolute", bottom: 0, left: 0, right: 0, bgcolor: "rgba(0,0,0,0.55)", px: 1, py: 0.5 }}>
                          <Typography sx={{ fontSize: "0.72rem", color: "#fff" }} noWrap>
                            {img.filename || img.id} · {anns?.length || 0} detection{anns?.length === 1 ? "" : "s"}
                          </Typography>
                        </Box>
                      </Card>
                    </Grid>
                  );
                })}
              </Grid>
            )}
          </Grid>
        </Grid>
      {alertDialogEl}
    </Box>
  );
};

export default ModelTesting;
