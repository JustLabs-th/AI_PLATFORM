import React from "react";
import scada from "../public/scada.png";
import model_testing from "../public/model_testing.png";
import traing from "../public/traing.png";
import vision_ai from "../public/vision-ai.jpg";
import deploy from "../public/deploy.png";

export const EachApp = [
  {
    svg: (
      <svg xmlns="http://www.w3.org/2000/svg" x="0px" y="0px" width="24" height="24" viewBox="0 0 48 48">
        <path fill="#1e88e5" d="M40.69,35.42c-9.15,11.88-21.41,8.8-26.23,6.1 c-7.35-4.11-12.5-13.68-9.44-23.25c0.9-2.82,2.27-5.23,3.98-7.23c1.67,0.13,3.65,0.13,6-0.04c14-1,18,11,17,14 c-0.51,1.53-2.32,2.02-3.97,2.13c0.16-0.22,0.36-0.54,0.64-1.02c0.87-1.54,0.98-4.49-1.73-6.27c-2.61-1.7-5.43-0.65-6.88,1.28 c-1.45,1.92-0.88,4.81-0.37,6.09c2.2,5.52,6.26,6.95,9.02,7.78c2.76,0.83,6.86,0.71,9.05-0.19c2.18-0.91,2.8-1.43,3.22-0.97 C41.41,34.29,41.11,34.82,40.69,35.42z"/>
        <path fill="#0d47a1" d="M40.732,35.42c-3.48,4.52-7.41,6.87-11.21,7.91c-0.03,0.01-0.06,0.01-0.08,0.02c-2.2,0.42-3.95,0.08-5.85-0.29c-3.09-0.6-7.35-4.01-8.38-10.18c-0.88-5.31,1.63-9.81,5.59-12.54c-0.26,0.24-0.49,0.5-0.7,0.78c-1.45,1.92-0.88,4.81-0.37,6.09c2.2,5.52,6.26,6.95,9.02,7.78c2.76,0.83,6.86,0.71,9.05-0.19c2.18-0.91,2.8-1.43,3.22-0.97C41.452,34.29,41.152,34.82,40.732,35.42z"/>
        <path fill="#00e5ff" d="M26.94,4.25c0.02,0.26,0.03,0.54,0.03,0.81c0,3.78-1.75,7.14-4.48,9.32c-1.02-0.52-2.21-0.94-3.65-1.22c-4.07-0.78-10.63,1.1-13.3,5.77c-0.88,1.53-1.25,3.1-1.41,4.55c0.04-1.71,0.33-3.46,0.89-5.21C8.31,8.01,17.86,3.05,26.94,4.25z"/>
        <path fill="#00e676" d="M41.4,27.89c-2.76,2.78-6.27,2.86-8.67,2.73c-2.41-0.12-3.59-0.82-4.69-1.5c-1.11-0.69-0.48-1.37-0.37-1.52c0.11-0.15,0.38-0.41,1-1.49c0.29-0.51,0.5-1.18,0.54-1.91c4.62-3.43,7.96-8.49,9.16-14.34c2.92,2.95,4.3,6.21,4.79,7.61C44.04,19.99,44.71,24.56,41.4,27.89z"/>
        <path fill="#1de9b6" d="M38.37,9.85v0.01c-1.2,5.85-4.54,10.91-9.16,14.34c0.03-0.42,0-0.87-0.1-1.32c0-0.02-0.01-0.04-0.01-0.05c-0.25-1.47-0.99-3.33-2.22-4.77c-1.22-1.44-2.52-2.73-4.39-3.68c2.73-2.18,4.48-5.54,4.48-9.32c0-0.27-0.01-0.55-0.03-0.81c0.4,0.05,0.79,0.11,1.19,0.19C32.74,5.33,36.04,7.49,38.37,9.85z"/>
      </svg>
    ),
    label: "Edge",
  },
  {
    svg: (
      <svg xmlns="http://www.w3.org/2000/svg" x="0px" y="0px" width="24" height="24" viewBox="0 0 48 48">
        <path fill="#4caf50" d="M44,24c0,11.044-8.956,20-20,20S4,35.044,4,24S12.956,4,24,4S44,12.956,44,24z"/>
        <path fill="#ffc107" d="M24,4v20l8,4l-8.843,16c0.317,0,0.526,0,0.843,0c11.053,0,20-8.947,20-20S35.053,4,24,4z"/>
        <path fill="#4caf50" d="M44,24c0,11.044-8.956,20-20,20S4,35.044,4,24S12.956,4,24,4S44,12.956,44,24z"/>
        <path fill="#ffc107" d="M24,4v20l8,4l-8.843,16c0.317,0,0.526,0,0.843,0c11.053,0,20-8.947,20-20S35.053,4,24,4z"/>
        <path fill="#f44336" d="M41.84,15H24v13l-3-1L7.16,13.26H7.14C10.68,7.69,16.91,4,24,4C31.8,4,38.55,8.48,41.84,15z"/>
        <path fill="#dd2c00" d="M7.158,13.264l8.843,14.862L21,27L7.158,13.264z"/>
        <path fill="#558b2f" d="M23.157,44l8.934-16.059L28,25L23.157,44z"/>
        <path fill="#f9a825" d="M41.865,15H24l-1.579,4.58L41.865,15z"/>
        <path fill="#fff" d="M33,24c0,4.969-4.031,9-9,9s-9-4.031-9-9s4.031-9,9-9S33,19.031,33,24z"/>
        <path fill="#2196f3" d="M31,24c0,3.867-3.133,7-7,7s-7-3.133-7-7s3.133-7,7-7S31,20.133,31,24z"/>
      </svg>
    ),
    label: "Chrome",
  },
  {
    svg: (
      <svg xmlns="http://www.w3.org/2000/svg" x="0px" y="0px" width="24" height="24" viewBox="0 0 48 48">
        <path fill="#cfd8dc" d="M44,24c0,11.044-8.956,20-20,20S4,35.044,4,24S12.956,4,24,4S44,12.956,44,24z"/>
        <path fill="#448aff" d="M41,24c0,9.391-7.609,17-17,17S7,33.391,7,24S14.609,7,24,7S41,14.609,41,24z"/>
        <path fill="#ff3d00" d="M21.898,21.898l4.203,4.203l9.199-13.402L21.898,21.898z"/>
        <path fill="#bf360c" d="M24,24l11.301-11.301l-9.199,13.402L24,24z"/>
        <path fill="#fff" d="M21.898,21.898l-9.199,13.402l13.402-9.199L21.898,21.898z"/>
        <path fill="#bdbdbd" d="M24,24L12.699,35.301l13.402-9.199L24,24z"/>
      </svg>
    ),
    label: "Safari",
  },
];

export const features = [
  {
    image: deploy,
    tag: "ONE-CLICK DEPLOYMENT",
    title: "Centralized Model Deployment",
    description:
      "A deployment control panel designed for system administrators to push the latest model version to all edge devices on the production floor with a single click. Version history is tracked automatically — administrators can roll back to any previous release instantly, with zero downtime and full audit logging across every connected machine.",
    stats: [
      { label: "Deploy Time", value: "< 10s" },
      { label: "Rollback", value: "Instant" },
      { label: "Devices", value: "All Edge" },
    ],
  },
  {
    image: vision_ai,
    tag: "AI VISION INSPECTION",
    title: "Intelligent Visual Inspection",
    description:
      "A computer vision system trained on real production-line imagery to detect defects, misalignments, and anomalies in real time. Each frame is analyzed by a deep learning model and classified within milliseconds — replacing manual inspection with consistent, fatigue-free accuracy across every shift.",
    stats: [
      { label: "Detection Speed", value: "< 30ms" },
      { label: "Accuracy", value: "99.2%" },
      { label: "Shifts", value: "24 / 7" },
    ],
  },
  {
    image: scada,
    tag: "SCADA / MIMIC DIAGRAM",
    title: "Real-Time Operation Control Center",
    description:
      "A full-scale Mimic Diagram displaying live system status across all production lines. Operators can monitor and control machine states directly from a single monitor — with automatic alerts triggered on anomaly detection and complete event logging for traceability.",
    stats: [
      { label: "Monitoring", value: "24 / 7" },
      { label: "Response Time", value: "< 50ms" },
      { label: "Uptime", value: "99.9%" },
    ],
  },
  {
    image: model_testing,
    tag: "MODEL VALIDATION",
    title: "Precision Testing Before Production",
    description:
      "Every model is rigorously evaluated on diverse test datasets before deployment. Accuracy, Precision, Recall, and F1-Score are measured against production-grade thresholds — ensuring the model performs reliably under real-world manufacturing conditions.",
    stats: [
      { label: "Accuracy", value: "99.2%" },
      { label: "False Positive", value: "< 0.1%" },
      { label: "Test Cases", value: "1,000+" },
    ],
  },
  {
    image: traing,
    tag: "DEEP LEARNING PIPELINE",
    title: "Custom Model Training at Scale",
    description:
      "Models are trained on datasets collected directly from the production floor. The pipeline supports Transfer Learning from leading base models, automated Hyperparameter tuning, and real-time Loss / Accuracy tracking across every training epoch via a live dashboard.",
    stats: [
      { label: "Training Images", value: "50K+" },
      { label: "Augmentation", value: "Auto" },
      { label: "Compute", value: "GPU NVIDIA" },
    ],
  },
];

export const hardwareCards = [
  {
    type: "gpu",
    badge: "BLACKWELL · RTX 50 SERIES",
    model: "RTX 5060",
    subtitle: "GeForce RTX 5060 · 8 GB GDDR7",
    accentColor: "#76b900",
    glowColor: "rgba(118,185,0,0.35)",
    role: "Training Server",
    specs: [
      { label: "CUDA Cores", value: "3,840" },
      { label: "VRAM", value: "8 GB GDDR7" },
      { label: "Memory BW", value: "448 GB/s" },
      { label: "AI TOPS", value: "614" },
      { label: "TDP", value: "150 W" },
      { label: "Arch", value: "Blackwell" },
    ],
    workloads: [
      { label: "Model Training", pct: 88 },
      { label: "Inference", pct: 72 },
      { label: "VRAM Util", pct: 61 },
    ],
    tags: ["DLSS 4", "AV1 Encode", "NVLink", "CUDA 12"],
  },
  {
    type: "jetson",
    badge: "JETSON · EDGE AI MODULE",
    model: "Jetson Orin NX",
    subtitle: "NVIDIA Jetson Orin NX 16 GB",
    accentColor: "#00c8ff",
    glowColor: "rgba(0,200,255,0.35)",
    role: "Edge Inference Node",
    specs: [
      { label: "CPU", value: "8-core A78AE" },
      { label: "GPU", value: "1024 CUDA" },
      { label: "Memory", value: "16 GB LPDDR5" },
      { label: "AI Perf", value: "100 TOPS" },
      { label: "Power", value: "10–25 W" },
      { label: "OS", value: "JetPack 6" },
    ],
    workloads: [
      { label: "Vision AI", pct: 94 },
      { label: "SCADA Feed", pct: 55 },
      { label: "RAM Util", pct: 48 },
    ],
    tags: ["DLA x2", "MIPI CSI", "GigE", "TensorRT"],
  },
  {
    type: "jetson",
    badge: "JETSON · EDGE AI MODULE",
    model: "Jetson Orin Nano",
    subtitle: "NVIDIA Jetson Orin Nano 8 GB",
    accentColor: "#ff9500",
    glowColor: "rgba(255,149,0,0.35)",
    role: "Compact Edge Node",
    specs: [
      { label: "CPU", value: "6-core A78AE" },
      { label: "GPU", value: "512 CUDA" },
      { label: "Memory", value: "8 GB LPDDR5" },
      { label: "AI Perf", value: "40 TOPS" },
      { label: "Power", value: "7–15 W" },
      { label: "OS", value: "JetPack 6" },
    ],
    workloads: [
      { label: "Vision AI", pct: 78 },
      { label: "SCADA Feed", pct: 42 },
      { label: "RAM Util", pct: 60 },
    ],
    tags: ["DLA x1", "MIPI CSI", "USB 3.2", "TensorRT"],
  },
];
