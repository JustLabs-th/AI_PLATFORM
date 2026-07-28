"use client";
import React, { useState, useRef, useEffect } from "react";
import {
  Paper,
  Typography,
  Button,
  Box,
  Stack,
  useTheme,
  TextField,
  Autocomplete,
  FormControl,
  InputLabel,
  Select,
  MenuItem,
  Table,
  TableHead,
  TableBody,
  TableRow,
  TableCell,
  Chip,
  IconButton,
  LinearProgress,
  Avatar,
  Pagination,
  Dialog,
  DialogTitle,
  DialogContent,
} from "@mui/material";
import FolderIcon from "@mui/icons-material/Folder";
import { aiFetch } from "@/lib/aiAuth";
import { subscribeToJobProgress } from "@/lib/jobProgressStream";
import { Play, Square, Terminal, Database, RefreshCw, Eye, X } from "lucide-react";
import { showSnackbar } from "@/components/snackbar";
import { CenteredSpinner } from "@/components/CenteredSpinner";
import { useDatasetOptions, formatDatasetBytes } from "../ai-initiative/useDatasetOptions";
import { Cpu } from "lucide-react";
import {
  LineChart,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip as ChartTooltip,
} from "recharts";
// ── AI Service API job-based training — picks an already-labeled dataset
// from this project and queues a real training job on the AI Service's GPU
// worker fleet. Uploading a zip is handled on the Datasets tab instead (as
// a way to bulk-import images into a dataset) — this tab only ever trains
// against a dataset that already exists in the project.
interface TrainingJob {
  id: string;
  status: string; // queued | running | completed | failed
  progress: number;
  progress_msg?: string;
  error?: string;
}

// Full shape from GET /v1/projects/{key}/jobs (list-training-jobs) — used
// for the history table below the console, separate from the trimmed
// TrainingJob type above (which is only what the polling loop reads).
interface JobListItem {
  id: string;
  dataset_id: string;
  job_type: string;
  status: string;
  progress: number;
  progress_msg?: string;
  error?: string;
  metrics?: unknown;
  metrics_reported?: unknown;
  created_at: string;
  started_at?: string;
  completed_at?: string;
}

function parseReportedMetrics(raw: unknown): Record<string, unknown> | null {
  if (!raw) return null;
  if (typeof raw === "object" && !Array.isArray(raw)) {
    return raw as Record<string, unknown>;
  }
  if (typeof raw !== "string") return null;
  for (const candidate of [raw, (() => {
    try { return atob(raw); } catch { return ""; }
  })()]) {
    try {
      const parsed = JSON.parse(candidate);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) return parsed;
    } catch {}
  }
  return null;
}

function formatReportedMetric(value: unknown): string {
  if (typeof value === "number") {
    return Number.isInteger(value) ? String(value) : value.toFixed(4).replace(/0+$/, "").replace(/\.$/, "");
  }
  if (typeof value === "string" || typeof value === "boolean") return String(value);
  return JSON.stringify(value);
}

interface MetricPoint {
  epoch: number;
  mAP50?: number;
  mAP5095?: number;
  precision?: number;
  recall?: number;
  loss?: number;
}

function metricPointFromEvent(metrics: unknown, fallbackEpoch: number): MetricPoint | null {
  const parsed = parseReportedMetrics(metrics);
  if (!parsed) return null;
  const numeric = (key: string) =>
    typeof parsed[key] === "number" ? parsed[key] as number : undefined;
  const point: MetricPoint = {
    epoch: numeric("epoch") ?? fallbackEpoch,
    mAP50: numeric("mAP50"),
    mAP5095: numeric("mAP5095") ?? numeric("mAP50-95"),
    precision: numeric("precision"),
    recall: numeric("recall"),
    loss: numeric("loss") ?? numeric("val_loss"),
  };
  return Object.values(point).some((value, index) => index > 0 && value !== undefined)
    ? point
    : null;
}

const STATUS_COLORS: Record<string, "default" | "info" | "success" | "error" | "warning"> = {
  queued: "default",
  running: "info",
  completed: "success",
  failed: "error",
};

// The worker trains with Ultralytics' own verbose console output disabled
// (see train_yolo.py) — it only ever reports one summary line per epoch,
// not raw per-batch terminal output. This turns that summary's `metrics`
// object (loss/mAP50/mAP50-95/precision/recall/val_loss — whichever the
// worker happened to have on hand for that epoch) into one dense line, so
// the console reads closer to a real training log instead of just a bare
// percentage.
function formatMetrics(metrics: unknown): string {
  if (!metrics || typeof metrics !== "object") return "";
  const m = metrics as Record<string, unknown>;
  const parts: string[] = [];
  const push = (label: string, key: string) => {
    const v = m[key];
    if (typeof v === "number") parts.push(`${label}: ${v}`);
  };
  push("loss", "loss");
  push("mAP50", "mAP50");
  push("mAP50-95", "mAP5095");
  push("precision", "precision");
  push("recall", "recall");
  push("val_loss", "val_loss");
  return parts.length > 0 ? ` — ${parts.join(", ")}` : "";
}

function formatRelativeTime(iso: string): string {
  try {
    const d = new Date(iso).getTime();
    const diffSec = Math.max(0, Math.floor((Date.now() - d) / 1000));
    if (diffSec < 60) return "just now";
    if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`;
    if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h ago`;
    return `${Math.floor(diffSec / 86400)}d ago`;
  } catch {
    return iso;
  }
}
interface DeviceInfo {
  device: string;
  cuda_available: boolean;
  gpu_name?: string;
  gpu_count: number;
  torch_version: string;
  base_model?: string;
  worker_id?: string;
}
const ModelTrainingTab: React.FC<{ projectKey: string }> = ({ projectKey }) => {
  const theme = useTheme();
  const [training, setTraining] = useState(false);
  const [logs, setLogs] = useState<string[]>([]);
  const terminalRef = useRef<HTMLDivElement>(null);
  const isTrainingCompleteRef = useRef(false);
  const [deviceInfo, setDeviceInfo] = useState<DeviceInfo | null>(null);
  const { datasets, loading: datasetsLoading } = useDatasetOptions(projectKey);
  const [selectedDatasetId, setSelectedDatasetId] = useState("");
  const [epochs, setEpochs] = useState(100);
  const [modelSize, setModelSize] = useState<"n" | "s" | "m" | "l" | "x">("n");
  const [jobId, setJobId] = useState<string | null>(null);
  const [jobStatus, setJobStatus] = useState<string | null>(null);
  const [metricsByJob, setMetricsByJob] = useState<Record<string, MetricPoint[]>>({});
  const [expandedMetricsJobId, setExpandedMetricsJobId] = useState<string | null>(null);

  // Live progress — polls the external AI Service job endpoint.
  // /v1/jobs/{id}) every 1.5s while a job is in flight. An earlier version
  // connected straight from the browser to the AI Service's job WebSocket
  // stream instead, but that stream turned out to only push at most a
  // handful of events (never a steady stream of per-batch/per-epoch
  // progress) — the Training Jobs history table below, which has always
  // polled this same endpoint, showed real progress the whole time the
  // live console sat frozen at 0%. Polling is what that table already
  // proved reliable, so the console now uses the same source of truth.
  //
  // Why this can never look like a raw terminal, confirmed 2026-07-24:
  // GET /v1/jobs/{id} returns the job's flat CURRENT state (TrainingJob
  // schema: single `progress`/`progress_msg` string fields, no log array,
  // no `metrics` field despite the worker sending one in its progress POST
  // — see train_yolo.py's report() calls). There is no accumulated-history
  // endpoint to fall back to either: unauthenticated route probes against
  // the live API confirm /v1/jobs/{id}/logs, /events, /history, and /log
  // all 404 ("page not found" — unregistered), while a deliberately-bogus
  // path also 404s as a control (proving those 404s mean "route doesn't
  // exist", not "exists but needs auth"). /v1/jobs/{id}/progress does
  // exist but only for POST (GET -> 405) — it's the worker's write-only
  // ingest, not something the frontend can read. /v1/jobs/{id}/stream
  // (the WS endpoint) IS registered (GET -> 401 "missing token", not 404)
  // but per the empirical test noted above, never actually broadcast a
  // progress event during a real run. Net effect: every report() call
  // from the worker (as often as every 0.15-0.4s) overwrites the previous
  // one server-side, so each 1.5s poll can only ever show whatever single
  // message happened to be the last one written — most intermediate lines
  // are permanently lost before any client ever polls. This is a real
  // ceiling of the current backend contract, not a bug in this polling
  // loop. Fixing it for real needs one of: (a) the Go backend adding a
  // retained log-history field/endpoint, or (b) re-verifying the /stream
  // WS with a live authenticated DevTools session to get a definitive
  // yes/no on whether it broadcasts under different conditions than the
  // earlier test. Do not "fix" this by redirecting stdout on the worker
  // (breaks concurrent threads' logging — already caused a regression
  // once) or by silently re-adding direct WS usage without that evidence.
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const lastPolledRef = useRef<{ jobId: string | null; msg: string; status: string | null }>({
    jobId: null,
    msg: "",
    status: null,
  });

  useEffect(() => {
    if (!jobId || !training) return;
    return subscribeToJobProgress(jobId, (event) => {
      if (event.type === "progress") {
        const point = metricPointFromEvent(event.metrics, 0);
        if (point) {
          setMetricsByJob((prev) => {
            const history = prev[jobId] || [];
            const nextPoint = point.epoch === 0
              ? { ...point, epoch: history.length + 1 }
              : point;
            const last = history[history.length - 1];
            const next = last?.epoch === nextPoint.epoch
              ? [...history.slice(0, -1), nextPoint]
              : [...history, nextPoint];
            return { ...prev, [jobId]: next };
          });
        }
        setJobStatus("running");
        setLogs((prev) => [
          ...prev,
          `[RUNNING] ${event.progress}% ${event.message}${formatMetrics(event.metrics)}`.trim(),
        ]);
      } else if (event.type === "complete") {
        setJobStatus("completed");
        setTraining(false);
        isTrainingCompleteRef.current = true;
        setLogs((prev) => [...prev, "TRAINING COMPLETED SUCCESSFULLY!"]);
        fetchJobs();
      } else {
        setJobStatus("failed");
        setTraining(false);
        setLogs((prev) => [...prev, `ERROR: ${event.error}`]);
        fetchJobs();
      }
    });
    // REST polling below remains active as a fallback/source of truth.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [jobId, training]);

  // โหลดข้อมูล Device — GET /v1/system/device-info returns one entry per
  // registered GPU worker; this badge only ever shows a single device, so
  // just take the first one.
  useEffect(() => {
    aiFetch('/system/device-info')
      .then((res) => res.json())
      .then((body) => {
        const list: DeviceInfo[] = Array.isArray(body?.data) ? body.data : [];
        setDeviceInfo(list[0] || null);
      })
      .catch((err) => console.error("Failed to load device info:", err));
  }, []);
  // ── Training Jobs history — GET /v1/projects/{key}/jobs, listed newest
  // first below the console. Auto-refreshes while anything is queued/running
  // so it doubles as a lightweight fleet-wide progress view even for jobs
  // this tab instance didn't itself start (e.g. someone else queued one, or
  // this page was reloaded mid-training).
  const [jobs, setJobs] = useState<JobListItem[]>([]);
  const [jobsLoading, setJobsLoading] = useState(true);
  const jobsListPollRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const JOBS_PER_PAGE = 10;
  const [jobsPage, setJobsPage] = useState(1);
  const visibleHistoryJobIds = jobs
    .slice((jobsPage - 1) * JOBS_PER_PAGE, jobsPage * JOBS_PER_PAGE)
    .filter((job) => job.job_type.startsWith("train"))
    .map((job) => job.id)
    .join(",");

  const fetchJobs = async () => {
    try {
      const res = await aiFetch(`/projects/${projectKey}/jobs`);
      const body = await res.json();
      if (!res.ok) return;
      setJobs(Array.isArray(body?.data) ? body.data : []);
    } catch {
      // best-effort — table just keeps showing whatever it last had
    } finally {
      setJobsLoading(false);
    }
  };

  useEffect(() => {
    setJobsLoading(true);
    setJobsPage(1);
    fetchJobs();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectKey]);

  // Restore the complete per-epoch series after a refresh. Only request
  // history for the current table page; live WS/poll points are merged in
  // rather than replaced so an in-flight epoch cannot disappear in a race.
  useEffect(() => {
    if (!visibleHistoryJobIds) return;
    let cancelled = false;
    const ids = visibleHistoryJobIds.split(",");
    void Promise.all(
      ids.map(async (id) => {
        try {
          const res = await aiFetch(`/jobs/${id}/metrics`);
          const body = await res.json();
          if (!res.ok) return null;
          const entries: { epoch?: number; metrics?: unknown }[] =
            Array.isArray(body?.data) ? body.data : [];
          const points = entries
            .map((entry: { epoch?: number; metrics?: unknown }) => {
              const point = metricPointFromEvent(entry.metrics, Number(entry.epoch) || 0);
              return point && point.epoch > 0 ? point : null;
            })
            .filter((point: MetricPoint | null): point is MetricPoint => point !== null);
          return { id, points };
        } catch {
          return null;
        }
      })
    ).then((results) => {
      if (cancelled) return;
      setMetricsByJob((prev) => {
        const next = { ...prev };
        results.forEach((result) => {
          if (!result || result.points.length === 0) return;
          const byEpoch = new Map<number, MetricPoint>();
          result.points.forEach((point) => byEpoch.set(point.epoch, point));
          (prev[result.id] || []).forEach((point) => byEpoch.set(point.epoch, point));
          next[result.id] = Array.from(byEpoch.values()).sort((a, b) => a.epoch - b.epoch);
        });
        return next;
      });
    });
    return () => {
      cancelled = true;
    };
  }, [visibleHistoryJobIds]);

  // Keep the table live while any job is still in flight, without hammering
  // the API once everything has settled.
  useEffect(() => {
    const hasActive = jobs.some((j) => j.status === "queued" || j.status === "running");
    if (!hasActive) {
      if (jobsListPollRef.current) { clearInterval(jobsListPollRef.current); jobsListPollRef.current = null; }
      return;
    }
    if (jobsListPollRef.current) return;
    jobsListPollRef.current = setInterval(fetchJobs, 5000);
    return () => {
      if (jobsListPollRef.current) { clearInterval(jobsListPollRef.current); jobsListPollRef.current = null; }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [jobs]);

  useEffect(() => () => { if (jobsListPollRef.current) clearInterval(jobsListPollRef.current); }, []);

  // Auto-scroll terminal เมื่อมี log ใหม่
  useEffect(() => {
    if (terminalRef.current) {
      terminalRef.current.scrollTop = terminalRef.current.scrollHeight;
    }
  }, [logs]);

  // Polls the single-job endpoint while jobId is set, turning each tick into
  // a log line (or a completion/failure side effect). Guarded by
  // lastPolledRef so an unchanged tick doesn't append a duplicate line or
  // re-fire the completion effects twice. Stops its own interval once the
  // job reaches a terminal state.
  useEffect(() => {
    if (!jobId) return;
    let cancelled = false;

    const poll = async () => {
      try {
        // The gateway currently returns 401 for GET /v1/jobs/{id} even with
        // the same valid admin JWT that can list/create project jobs. Poll
        // the authorized project list and select this job until that
        // backend route's auth middleware is corrected.
        const res = await aiFetch(`/projects/${projectKey}/jobs`);
        if (!res.ok || cancelled) return;
        const body = await res.json();
        const job = (Array.isArray(body?.data)
          ? body.data.find((item: TrainingJob) => item.id === jobId)
          : null) as (TrainingJob & { metrics?: unknown }) | null;
        if (!job) return;
        const polledMetricPoint = metricPointFromEvent(job.metrics, 0);
        if (polledMetricPoint) {
          setMetricsByJob((prev) => {
            const history = prev[jobId] || [];
            const nextPoint = polledMetricPoint.epoch === 0
              ? { ...polledMetricPoint, epoch: history.length + 1 }
              : polledMetricPoint;
            const existingIndex = history.findIndex((point) => point.epoch === nextPoint.epoch);
            const next = existingIndex >= 0
              ? history.map((point, index) => index === existingIndex ? nextPoint : point)
              : [...history, nextPoint].sort((a, b) => a.epoch - b.epoch);
            return { ...prev, [jobId]: next };
          });
        }
        const status = job.status;
        const statusLc = (status || "").toLowerCase();
        // Case/spelling-defensive: match by substring rather than requiring
        // an exact "queued"/"running"/"completed"/"failed" literal — this
        // single-job GET endpoint's status casing/wording isn't guaranteed
        // to match the separate jobs-LIST endpoint's, and a mismatch here
        // previously left `training` stuck true forever (job genuinely
        // finished server-side, but none of the exact-string branches ever
        // matched, so setTraining(false) never ran and the button never
        // reverted from "Cancel Training" back to "Start Training").
        const isInProgress = statusLc === "queued" || statusLc === "running" || statusLc === "cancelling";
        const isFailed = !isInProgress && (statusLc.includes("fail") || statusLc.includes("cancel") || statusLc.includes("error"));
        const isTerminal = !isInProgress;

        if (isInProgress) {
          const msg = `[${statusLc.toUpperCase()}] ${job.progress ?? 0}% ${job.progress_msg || ""}${formatMetrics(job.metrics)}`.trim();
          if (lastPolledRef.current.jobId === jobId && lastPolledRef.current.msg === msg) return;
          lastPolledRef.current = { jobId, msg, status: statusLc };
          setJobStatus(statusLc);
          setLogs((prev) => [...prev, msg]);
        } else if (isTerminal && isFailed) {
          if (lastPolledRef.current.jobId === jobId && lastPolledRef.current.status === "failed") return;
          lastPolledRef.current = { jobId, msg: "", status: "failed" };
          setJobStatus("failed");
          setTraining(false);
          setLogs((prev) => [...prev, `ERROR: ${job.error || job.progress_msg || `Training job ${status}`}`]);
          fetchJobs();
          if (pollRef.current) { clearInterval(pollRef.current); pollRef.current = null; }
        } else if (isTerminal) {
          if (lastPolledRef.current.jobId === jobId && lastPolledRef.current.status === "completed") return;
          lastPolledRef.current = { jobId, msg: "", status: "completed" };
          setJobStatus("completed");
          setTraining(false);
          isTrainingCompleteRef.current = true;
          setLogs((prev) => [...prev, "─".repeat(70), "TRAINING COMPLETED SUCCESSFULLY!", "Check the Model Versions tab for the new model."]);
          fetchJobs();
          if (pollRef.current) { clearInterval(pollRef.current); pollRef.current = null; }
        }
      } catch {
        // best-effort — try again next tick
      }
    };

    poll();
    pollRef.current = setInterval(poll, 1500);
    return () => {
      cancelled = true;
      if (pollRef.current) { clearInterval(pollRef.current); pollRef.current = null; }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [jobId]);

  // Resume watching a job from the history table — e.g. after a page reload
  // lost the live console for a job that's still queued/running.
  const handleWatchJob = (job: JobListItem) => {
    const dataset = datasets.find((d) => d.id === job.dataset_id);
    setSelectedDatasetId(job.dataset_id);
    setTraining(job.status === "queued" || job.status === "running");
    isTrainingCompleteRef.current = job.status === "completed";
    setJobStatus(job.status);
    setLogs([
      `[INFO] Watching job ${job.id} — dataset "${dataset?.name || job.dataset_id}"...`,
      `[${job.status.toUpperCase()}] ${job.progress}% ${job.progress_msg || ""}`.trim(),
    ]);
    lastPolledRef.current = { jobId: job.id, msg: "", status: null };
    setJobId(job.id); // triggers the polling effect above
  };

  const handleStartDatasetTraining = async () => {
    if (!selectedDatasetId) {
      showSnackbar("Please select a dataset", "warning");
      return;
    }
    setTraining(true);
    isTrainingCompleteRef.current = false;
    setJobId(null);
    setJobStatus(null);
    const datasetName = datasets.find((d) => d.id === selectedDatasetId)?.name || selectedDatasetId;
    setLogs([`[INFO] Queuing training job — dataset "${datasetName}", ${epochs} epochs, model size "${modelSize}"...`]);
    try {
      const res = await aiFetch(`/projects/${projectKey}/jobs`, {
        method: "POST",
        body: { job_type: "train_detect", dataset_id: selectedDatasetId, epochs, model_size: modelSize },
      });
      const body = await res.json();
      if (!res.ok) throw new Error(body?.detail || body?.title || "Failed to create training job");
      const job: TrainingJob = body.data;
      setJobStatus(job.status);
      setLogs((prev) => [...prev, `[INFO] Job queued (id: ${job.id}). Waiting for a GPU worker to pick it up...`]);
      fetchJobs();
      lastPolledRef.current = { jobId: job.id, msg: "", status: null };
      setJobId(job.id); // triggers the polling effect
    } catch (err: any) {
      setTraining(false);
      setLogs((prev) => [...prev, `Error: ${err?.message || "Failed to start training"}`]);
    }
  };

  const handleStopTraining = async () => {
    if (!jobId || jobStatus === "cancelling") return;
    const prevStatus = jobStatus;
    setJobStatus("cancelling"); // disables the button immediately — avoids a spam of duplicate cancel calls on repeated clicks
    setLogs((prev) => [...prev, `[INFO] Cancelling job ${jobId}...`]);
    try {
      const res = await aiFetch(`/jobs/${jobId}/cancel`, { method: "POST" });
      if (!res.ok) {
        const body = await res.json().catch(() => (({}) as any));
        throw new Error(body?.detail || body?.title || "Cancel failed");
      }
      setLogs((prev) => [...prev, `[INFO] Cancel requested — the worker will stop within ~5-10s.`]);
      // The polling effect above keeps running and will pick up the
      // resulting "failed" (error: cancelled) status on its own.
    } catch (err: any) {
      setJobStatus(prevStatus); // re-enable the button so the user can retry
      setLogs((prev) => [...prev, `Error: ${err?.message || "Failed to cancel job"}`]);
    }
  };

  const handleReset = () => {
    setLogs([]);
    setTraining(false);
    isTrainingCompleteRef.current = false;
    setJobId(null); // clears the polling effect's dep, stopping it
    setJobStatus(null);
    setSelectedDatasetId("");
  };

  const expandedMetricHistory = expandedMetricsJobId
    ? metricsByJob[expandedMetricsJobId] || []
    : [];
  const expandedChartData = expandedMetricHistory.map((point) => ({
    ...point,
    lossScaled: point.loss === undefined ? undefined : point.loss / 100,
  }));
  const expandedJob = jobs.find((job) => job.id === expandedMetricsJobId);

  return (
    <Box>
      <Box
        sx={{
          display: "grid",
          gridTemplateColumns: { xs: "1fr", md: "400px 1fr" },
          gap: 1.5,
        }}
      >
        {/* Left Column — dataset/hyperparameter picker. flex column so the
            Paper below can stretch (flex:1) to match the right column's
            height (header + fixed-height console) instead of just sizing to
            its own short content and leaving empty space beneath it. */}
        <Box sx={{ display: "flex", flexDirection: "column" }}>
          <Paper
            elevation={0}
            sx={{
              p: 3,
              flex: 1,
              border: `1px solid ${theme.palette.divider}`,
              borderRadius: 2,
            }}
          >
            <Stack direction="row" alignItems="center" spacing={1} mb={0.5}>
              <Database size={20} color={theme.palette.warning.main} />
              <Typography variant="h6" fontWeight="600">
                Train from a Dataset
              </Typography>
            </Stack>
            <Typography color="text.secondary" variant="body2" mb={3}>
              Uses a dataset already created and labeled in this project's Datasets/Image Labeling tabs.
            </Typography>

            <Stack spacing={2.5}>
              <Autocomplete
                fullWidth
                size="small"
                disabled={training || datasetsLoading}
                loading={datasetsLoading}
                options={datasets}
                getOptionLabel={(d) => d.name}
                isOptionEqualToValue={(a, b) => a.id === b.id}
                value={datasets.find((d) => d.id === selectedDatasetId) || null}
                onChange={(_e, value) => setSelectedDatasetId(value ? value.id : "")}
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
                renderInput={(params) => <TextField {...params} label="Dataset" />}
              />

              <TextField
                label="Epochs"
                type="number"
                size="small"
                fullWidth
                disabled={training}
                value={epochs}
                onChange={(e) => setEpochs(Math.max(1, Number(e.target.value) || 1))}
              />
              <FormControl fullWidth size="small" disabled={training}>
                <InputLabel id="train-model-size-label">Model size</InputLabel>
                <Select
                  labelId="train-model-size-label"
                  label="Model size"
                  value={modelSize}
                  onChange={(e) => setModelSize(e.target.value as typeof modelSize)}
                >
                  <MenuItem value="n">Nano (n)</MenuItem>
                  <MenuItem value="s">Small (s)</MenuItem>
                  <MenuItem value="m">Medium (m)</MenuItem>
                  <MenuItem value="l">Large (l)</MenuItem>
                  <MenuItem value="x">X-Large (x)</MenuItem>
                </Select>
              </FormControl>

              {!training ? (
                <Button
                  variant="contained"
                  color="success"
                  size="large"
                  startIcon={<Play size={20} />}
                  disabled={!selectedDatasetId}
                  onClick={handleStartDatasetTraining}
                  sx={{ borderRadius: 2, textTransform: "none", fontWeight: 600, py: 1.25 }}
                >
                  Start Training
                </Button>
              ) : (
                <Button
                  variant="outlined"
                  color="error"
                  size="large"
                  startIcon={<Square size={18} />}
                  onClick={handleStopTraining}
                  disabled={jobStatus === "cancelling"}
                  sx={{ borderRadius: 2, textTransform: "none", fontWeight: 600, py: 1.25 }}
                >
                  {jobStatus === "cancelling" ? "Cancelling…" : "Cancel Training"}
                </Button>
              )}

              {jobStatus === "completed" && (
                <Button
                  variant="outlined"
                  size="small"
                  onClick={handleReset}
                  sx={{ borderRadius: 2, textTransform: "none", fontWeight: 600 }}
                >
                  Train New
                </Button>
              )}
            </Stack>
          </Paper>
        </Box>

        {/* Right Column — console */}
        <Box>
{/*           <Stack direction="row" alignItems="center" spacing={1} mb={2}>
            <Terminal size={20} color={theme.palette.success.main} />
            <Typography variant="h6" fontWeight="600" sx={{ flexGrow: 1 }}>
              Training Console
            </Typography>
          </Stack> */}

          <Paper
            ref={terminalRef}
            sx={{
              p: 3,
              bgcolor: "#000000",
              color: "#e6edf3",
              fontSize: "13px",
              fontFamily: '"Fira Code", "Consolas", monospace',
              minHeight: 470,
              maxHeight: 470,
              overflowY: "auto",
              border: `1px solid ${
                theme.palette.mode === "dark" ? "#30363d" : "#d0d7de"
              }`,
              whiteSpace: "pre-wrap",
              wordBreak: "break-word",
              "&::-webkit-scrollbar": { width: "8px" },
              "&::-webkit-scrollbar-track": {
                background:
                  theme.palette.mode === "dark" ? "#161b22" : "#f6f8fa",
              },
              "&::-webkit-scrollbar-thumb": {
                background:
                  theme.palette.mode === "dark" ? "#30363d" : "#bbc0c4",
                borderRadius: "4px",
              },
              "&::-webkit-scrollbar-thumb:hover": {
                background:
                  theme.palette.mode === "dark" ? "#484f58" : "#9ea4a8",
              },
            }}
          >
            {logs.length === 0 && (
              <Typography sx={{ color: theme.palette.mode === "dark" ? "#6e7681" : "#9198a1", fontSize: "13px" }}>
                Select a dataset and click "Start Training" to begin.
              </Typography>
            )}
            {logs.map((log, i) => (
              <div
                key={i}
                style={{
                  marginBottom: "4px",
                  color: log.includes("ERROR") || log.includes("❌")
                    ? "#ff6b6b"
                    : log.includes("SUCCESS") || log.includes("✅")
                    ? "#51cf66"
                    : log.includes("WARNING") || log.includes("⚠️")
                    ? "#ffd43b"
                    : log.includes("INFO") ||
                      log.includes("📋") ||
                      log.includes("📦")
                    ? "#74c0fc"
                    : log.includes("QUEUED") || log.includes("RUNNING")
                    ? "#ffd43b"
                    : log.includes("COMPLETED")
                    ? "#51cf66"
                    // The console's background is always black regardless
                    // of the app's light/dark theme (see bgcolor above), so
                    // this default color shouldn't switch with theme either
                    // — a single vivid green reads clearly against black in
                    // both modes.
                    : "#39ff14",
                }}
              >
                {log}
              </div>
            ))}
            {training && (
              <span style={{ animation: "blink 1s infinite" }}>▊</span>
            )}
          </Paper>
        </Box>
      </Box>

      {/* Training Jobs history — GET /v1/projects/{key}/jobs */}
      <Box sx={{ mt: 3 }}>
        <Stack direction="row" alignItems="center" spacing={1} mb={2}>
          <Typography variant="h6" fontWeight="600" sx={{ flexGrow: 1 }}>
            Training Jobs
          </Typography>
          <IconButton size="small" onClick={fetchJobs} title="Refresh">
            <RefreshCw size={16} />
          </IconButton>
          {deviceInfo ? (
              <Chip
                icon={<Cpu size={15} />}
                label={
                  <Box display="flex" alignItems="center" gap={0.85}>
                    <span>
                      {deviceInfo.device === 'cuda'
                        ? deviceInfo.gpu_name
                        : 'CPU Mode'}
                    </span>
                    {/* จุดไฟสถานะกระพริบ Online (สีเขียว) */}
                    <Box
                      component="span"
                      sx={{
                        width: 7,
                        height: 7,
                        borderRadius: '50%',
                        bgcolor: 'success.main',
                        boxShadow: (theme) => `0 0 0 2px ${theme.palette.background.paper}`,
                        position: 'relative',
                        display: 'inline-block',
                        '&::after': {
                          content: '""',
                          position: 'absolute',
                          width: '100%',
                          height: '100%',
                          borderRadius: '50%',
                          bgcolor: 'success.main',
                          animation: 'ripple 1.6s infinite ease-in-out',
                        },
                        '@keyframes ripple': {
                          '0%': { transform: 'scale(0.8)', opacity: 1 },
                          '100%': { transform: 'scale(2.4)', opacity: 0 },
                        },
                      }}
                    />
                  </Box>
                }
                sx={{
                  height: 28,
                  fontSize: '0.78rem',
                  fontWeight: 700,
                  bgcolor: (theme) =>
                    theme.palette.mode === 'dark'
                      ? 'rgba(255, 255, 255, 0.08)'
                      : 'rgba(0, 0, 0, 0.06)',
                  color: 'text.primary',
                  border: '1px solid',
                  borderColor: (theme) =>
                    theme.palette.mode === 'dark'
                      ? 'rgba(255, 255, 255, 0.12)'
                      : 'rgba(0, 0, 0, 0.08)',
                  '& .MuiChip-icon': {
                    color: 'text.primary',
                    ml: 1,
                  },
                }}
              />
            ) : (
              <Chip
                icon={<Cpu size={15} />}
                label={
                  <Box display="flex" alignItems="center" gap={0.85}>
                    <span>Offline</span>
                    {/* จุดไฟสถานะกระพริบ Offline (สีแดง) */}
                    <Box
                      component="span"
                      sx={{
                        width: 7,
                        height: 7,
                        borderRadius: '50%',
                        bgcolor: 'error.main',
                        position: 'relative',
                        display: 'inline-block',
                        '&::after': {
                          content: '""',
                          position: 'absolute',
                          width: '100%',
                          height: '100%',
                          borderRadius: '50%',
                          bgcolor: 'error.main',
                          animation: 'ripple 1.6s infinite ease-in-out',
                        },
                      }}
                    />
                  </Box>
                }
                sx={{
                  height: 28,
                  fontSize: '0.78rem',
                  fontWeight: 700,
                  bgcolor: (theme) =>
                    theme.palette.mode === 'dark'
                      ? 'rgba(244, 67, 54, 0.15)'
                      : 'error.50',
                  color: 'error.main',
                  border: '1px solid',
                  borderColor: (theme) =>
                    theme.palette.mode === 'dark'
                      ? 'rgba(244, 67, 54, 0.3)'
                      : 'error.200',
                  '& .MuiChip-icon': {
                    color: 'error.main',
                    ml: 1,
                  },
                }}
              />
            )}

        </Stack>
          {jobsLoading ? (
            <CenteredSpinner size={24} />
          ) : jobs.length === 0 ? (
            <Box sx={{ py: 4, textAlign: "center" }}>
              <Typography color="text.secondary" sx={{ fontSize: "0.85rem" }}>
                No training jobs yet for this project.
              </Typography>
            </Box>
          ) : (
            <Table size="small">
              <TableHead>
                <TableRow>
                  <TableCell>Status</TableCell>
                  <TableCell>Dataset</TableCell>
                  <TableCell>Type</TableCell>
                  <TableCell>Progress</TableCell>
                  <TableCell>Metrics reported</TableCell>
                  <TableCell>Created</TableCell>
                  <TableCell align="right">Action</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {jobs.slice((jobsPage - 1) * JOBS_PER_PAGE, jobsPage * JOBS_PER_PAGE).map((job) => {
                  const dataset = datasets.find((d) => d.id === job.dataset_id);
                  const isActive = job.status === "queued" || job.status === "running";
                  const showProgressBar = isActive || job.status === "completed";
                  const reportedMetrics = parseReportedMetrics(job.metrics_reported ?? job.metrics);
                  const persistedPoint = metricPointFromEvent(reportedMetrics, job.progress || 0);
                  const metricHistory = metricsByJob[job.id] || (persistedPoint ? [persistedPoint] : []);
                  const chartData = metricHistory.map((point) => ({
                    ...point,
                    lossScaled: point.loss === undefined ? undefined : point.loss / 100,
                  }));
                  return (
                    <TableRow key={job.id} hover onClick={() => handleWatchJob(job)} sx={{cursor:'pointer'}}>
                      <TableCell>
                        <Typography
                          variant="caption"
                          sx={{
                            color: `${STATUS_COLORS[job.status] || "text.secondary"}.main`, 
                            textTransform: "capitalize",
                            fontWeight: 600,
                            fontSize: "0.75rem",
                          }}
                        >
                          {job.status}
                        </Typography>
                      </TableCell>
                      <TableCell sx={{ fontSize: "0.82rem" }}>{dataset?.name || job.dataset_id}</TableCell>
                      <TableCell sx={{ fontSize: "0.82rem" }}>{job.job_type}</TableCell>
                      <TableCell sx={{ minWidth: 140 }}>
                        {showProgressBar ? (
                          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.5, width: '100%' }}>
                            <Box sx={{ flexGrow: 1 }}>
                              <LinearProgress
                                variant="determinate"
                                value={job.status === "completed" ? 100 : job.progress}
                                color="success"
                                sx={{
                                  height: 9,
                                  borderRadius: 0
                                }}
                              />
                            </Box>

                            <Typography
                              variant="body2"
                              sx={{
                                fontWeight: 'bold',
                                color: 'success.main',
                                minWidth: '45px',
                                textAlign: 'right'
                              }}
                            >
                              {job.status === "completed" ? 100 : job.progress}%
                            </Typography>
                          </Box>
                        ) : (
                          <Typography sx={{ fontSize: "0.78rem", color: job.status === "failed" ? "error.main" : "text.secondary" }}>
                            {job.status === "failed" ? (job.error || "Failed") : "—"}
                          </Typography>
                        )}
                      </TableCell>
                      <TableCell sx={{ width: 270, minWidth: 270, height: 100 }}>
                        {metricHistory.length > 0 ? (
                          <Box
                            role="button"
                            tabIndex={0}
                            title="Click to expand metrics chart"
                            onClick={(event) => {
                              event.stopPropagation();
                              setExpandedMetricsJobId(job.id);
                            }}
                            onKeyDown={(event) => {
                              if (event.key === 'Enter' || event.key === ' ') {
                                event.preventDefault();
                                event.stopPropagation();
                                setExpandedMetricsJobId(job.id);
                              }
                            }}
                            sx={{ width: 250, cursor: 'zoom-in', borderRadius: 1, '&:hover': { bgcolor: 'action.hover' } }}
                          >
                              <LineChart width={250} height={82} data={chartData} margin={{ top: 5, right: 5, bottom: 0, left: -20 }}>
                                <CartesianGrid strokeDasharray="2 2" opacity={0.18} />
                                <XAxis dataKey="epoch" tick={{ fontSize: 9 }} minTickGap={20} />
                                <YAxis tick={{ fontSize: 9 }} domain={[0, 1]} />
                                <ChartTooltip
                                  labelFormatter={(epoch) => `Epoch ${epoch}`}
                                  contentStyle={{ fontSize: 11, padding: '6px 8px' }}
                                  formatter={(value, name) => [
                                    typeof value === 'number' ? formatReportedMetric(value) : value,
                                    name,
                                  ]}
                                />
                                <Line type="monotone" dataKey="mAP50" name="mAP50" stroke="#00c853" strokeWidth={2} dot={{ r: 2 }} connectNulls />
                                <Line type="monotone" dataKey="precision" name="Precision" stroke="#2979ff" strokeWidth={1.5} dot={{ r: 2 }} connectNulls />
                                <Line type="monotone" dataKey="recall" name="Recall" stroke="#aa00ff" strokeWidth={1.5} dot={{ r: 2 }} connectNulls />
                                <Line type="monotone" dataKey="lossScaled" name="Loss ÷ 100" stroke="#ff6d00" strokeWidth={1.5} dot={{ r: 2 }} connectNulls />
                              </LineChart>
                            <Stack direction="row" spacing={1} sx={{ mt: 0.25 }}>
                              {[
                                ['#00c853', 'mAP50'],
                                ['#2979ff', 'P'],
                                ['#aa00ff', 'R'],
                                ['#ff6d00', 'Loss ÷100'],
                              ].map(([color, label]) => (
                                <Typography key={label} sx={{ fontSize: '0.58rem', color }}>
                                  ● {label}
                                </Typography>
                              ))}
                            </Stack>
                          </Box>
                        ) : (
                          <Typography sx={{ fontSize: "0.75rem", color: "text.secondary" }}>—</Typography>
                        )}
                      </TableCell>
                      <TableCell sx={{ fontSize: "0.78rem", color: "text.secondary" }}>{formatRelativeTime(job.created_at)}</TableCell>
                      <TableCell align="right">
                        <Button
                          size="small"
                          startIcon={<Eye size={14} />}
                          onClick={() => handleWatchJob(job)}
                          sx={{ textTransform: "none", fontWeight: 600, fontSize: "0.75rem" }}
                        >
                          Watch
                        </Button>
                      </TableCell>
                    </TableRow>
                  );
                })}
                {/* Pad the last (short) page out to a full page of rows so the
                    table stays the same height across pages — otherwise
                    Pagination visibly jumps up right under a half-empty last
                    page instead of staying put where a full page would end. */}
                {jobsPage === Math.ceil(jobs.length / JOBS_PER_PAGE) &&
                  Array.from({ length: Math.max(0, JOBS_PER_PAGE - (jobs.length - (jobsPage - 1) * JOBS_PER_PAGE)) }).map((_, i) => (
                    <TableRow key={`filler-${i}`}>
                      <TableCell colSpan={7} sx={{ border: 0, py: 1.55 }}>&nbsp;</TableCell>
                    </TableRow>
                  ))}
              </TableBody>
            </Table>
          )}

        {Math.ceil(jobs.length / JOBS_PER_PAGE) > 1 && (
          <Box display="flex" justifyContent="center" mt={2}>
            <Pagination
              page={jobsPage}
              count={Math.ceil(jobs.length / JOBS_PER_PAGE)}
              onChange={(_e, page) => setJobsPage(page)}
              color="primary"
              shape="rounded"
              size="small"
            />
          </Box>
        )}
      </Box>

      <Dialog
        open={Boolean(expandedMetricsJobId)}
        onClose={() => setExpandedMetricsJobId(null)}
        maxWidth="md"
        fullWidth
        PaperProps={{ sx: { borderRadius: 2, backgroundImage: 'none' } }}
      >
        <DialogTitle sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', pr: 1.5 }}>
          <Box>
            <Typography component="div" variant="h6" fontWeight={700}>
              Training Metrics
            </Typography>
            <Typography component="div" variant="caption" color="text.secondary">
              Job {expandedMetricsJobId}
              {expandedJob ? ` · ${expandedJob.status} · ${expandedMetricHistory.length} epochs reported` : ''}
            </Typography>
          </Box>
          <IconButton onClick={() => setExpandedMetricsJobId(null)} aria-label="Close metrics chart">
            <X size={18} />
          </IconButton>
        </DialogTitle>
        <DialogContent dividers sx={{ overflowX: 'auto' }}>
          {expandedChartData.length > 0 ? (
            <Box sx={{ minWidth: 760 }}>
              <LineChart width={820} height={430} data={expandedChartData} margin={{ top: 20, right: 35, bottom: 30, left: 10 }}>
                <CartesianGrid strokeDasharray="3 3" opacity={0.25} />
                <XAxis
                  dataKey="epoch"
                  label={{ value: 'Epoch', position: 'insideBottom', offset: -18 }}
                  tick={{ fontSize: 12 }}
                />
                <YAxis
                  domain={[0, 1]}
                  label={{ value: 'Metric value', angle: -90, position: 'insideLeft' }}
                  tick={{ fontSize: 12 }}
                />
                <ChartTooltip
                  labelFormatter={(epoch) => `Epoch ${epoch}`}
                  formatter={(value, name) => [
                    typeof value === 'number' ? formatReportedMetric(value) : value,
                    name,
                  ]}
                />
                <Line type="monotone" dataKey="mAP50" name="mAP50" stroke="#00c853" strokeWidth={2.5} dot={{ r: 3 }} activeDot={{ r: 5 }} connectNulls />
                <Line type="monotone" dataKey="precision" name="Precision" stroke="#2979ff" strokeWidth={2} dot={{ r: 3 }} activeDot={{ r: 5 }} connectNulls />
                <Line type="monotone" dataKey="recall" name="Recall" stroke="#aa00ff" strokeWidth={2} dot={{ r: 3 }} activeDot={{ r: 5 }} connectNulls />
                <Line type="monotone" dataKey="lossScaled" name="Loss ÷ 100" stroke="#ff6d00" strokeWidth={2} dot={{ r: 3 }} activeDot={{ r: 5 }} connectNulls />
              </LineChart>
              <Stack direction="row" justifyContent="center" spacing={3}>
                {[
                  ['#00c853', 'mAP50'],
                  ['#2979ff', 'Precision'],
                  ['#aa00ff', 'Recall'],
                  ['#ff6d00', 'Loss ÷ 100'],
                ].map(([color, label]) => (
                  <Typography key={label} sx={{ fontSize: '0.75rem', color }}>
                    ● {label}
                  </Typography>
                ))}
              </Stack>
            </Box>
          ) : (
            <Typography color="text.secondary">No metrics reported for this job.</Typography>
          )}
        </DialogContent>
      </Dialog>

      <style>{`
        @keyframes blink {
          0%, 50% { opacity: 1; }
          51%, 100% { opacity: 0; }
        }
      `}</style>
    </Box>
  );
};

export default ModelTrainingTab;
