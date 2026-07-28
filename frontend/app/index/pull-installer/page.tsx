'use client';

import React, { useState } from 'react';
import ProtectedRoute from '../../../components/ProtectedRoute';
import {
  useMediaQuery,
  useTheme,
  Typography,
  Box,
  Card,
  CardContent,
  Button,
  Stack,
  Chip,
  IconButton,
  Tooltip,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  Paper
} from '@mui/material';
import { 
  Download as DownloadIcon, 
  ContentCopy as CopyIcon, 
  Check as CheckIcon,
  Terminal as TerminalIcon,
  InsertDriveFile as FileIcon
} from '@mui/icons-material';
interface RefItem {
  name: string;
  type: string;
  desc: string;
  code: string;
}

interface RefSection {
  title: string;
  color: 'primary' | 'secondary' | 'success' | 'warning' | 'info' | 'default';
  items: RefItem[];
}

const sections: RefSection[] = [
  {
    title: 'Context Variables',
    color: 'primary',
    items: [
      {
        name: 'payload',
        type: 'dict',
        desc: "this detection's data: camera, object, zone, track_id, duration_sec, source.",
        code: 'zone = payload["zone"]',
      },
      {
        name: 'default_status',
        type: 'str',
        desc: 'decide_status() only. The built-in pipeline\'s own OK/NG verdict — safe fallback.',
        code: 'return default_status',
      },
    ],
  },
  {
    title: 'Framework Helper',
    color: 'secondary',
    items: [
      {
        name: 'get_db_connection',
        type: 'from database.db_manager import get_db_connection',
        desc: "Live pyodbc connection using this project's Database node config — auto-updates if that config changes, no restart needed.",
        code: 'conn = get_db_connection()\ncursor = conn.cursor()\ncursor.execute("SELECT ...")',
      },
    ],
  },
  {
    title: 'Python Standard Library (always available, no install needed)',
    color: 'success',
    items: [
      { name: 'uuid', type: 'module', desc: 'Generate unique IDs.', code: 'import uuid\nuuid.uuid4()' },
      { name: 'datetime', type: 'module', desc: 'Timestamps.', code: 'from datetime import datetime\ndatetime.now()' },
      { name: 'time', type: 'module', desc: 'Delays, elapsed-time math.', code: 'import time\ntime.time()' },
      { name: 'json', type: 'module', desc: 'Encode/decode JSON.', code: 'import json\njson.dumps(payload)' },
      { name: 're', type: 'module', desc: 'Regex matching.', code: 're.match(r"Zone\\d+", zone)' },
      { name: 'math', type: 'module', desc: 'Basic math functions.', code: 'import math\nmath.floor(duration_sec)' },
    ],
  },
  {
    title: 'Installed Packages on This Device',
    color: 'warning',
    items: [
      { name: 'requests', type: 'package', desc: 'HTTP calls — e.g. notify an external system.', code: 'import requests\nrequests.post(url, json={"status": status}, timeout=5)' },
      { name: 'pyodbc', type: 'package', desc: 'Raw DB driver — get_db_connection() already uses this; only import directly for advanced cases.', code: 'import pyodbc' },
      { name: 'numpy', type: 'package', desc: 'Numeric/array math.', code: 'import numpy as np' },
      { name: 'cv2', type: 'opencv-python', desc: 'Image/video processing.', code: 'import cv2' },
      { name: 'yaml', type: 'PyYAML', desc: 'Read/write YAML.', code: 'import yaml' },
    ],
  },
];
// Docker SVG Icon (#2496ed)
const DockerIcon = () => (
<svg xmlns="http://www.w3.org/2000/svg"  viewBox="0 0 48 48" width="48px" height="48px"><path fill="#03A9F4" d="M40,20c0.391-1.735-0.092-3.78-2.5-6c-3.914,3.543-2.795,7.227-1.5,9c0,0-0.166,1-4,1S2,24,2,24S0.167,40,18,40c15.593,0,19.973-12.003,20.828-15.076C39.182,24.972,39.579,25.003,40,25c2.147-0.017,4.93-1.171,6-5.484C43.162,18.533,41.339,18.978,40,20z"/><path fill="#0288D1" d="M2.165,28C2.9,32.739,5.983,40,18,40c12.185,0,17.523-7.33,19.682-12H2.165z"/><path fill="#81D4FA" d="M19.812,39.938C18.892,39.616,14.74,38.848,14,33c-4.209,1.863-7.938,1.375-9.579,1.008C6.583,37.237,10.591,40,18,40C18.623,40,19.224,39.976,19.812,39.938z"/><path fill="#FFF" d="M18 30A2 2 0 1 0 18 34A2 2 0 1 0 18 30Z"/><path fill="#37474F" d="M14.914,33.597c0.224,0.505,0.02,1.162-0.51,1.318c-3.301,0.973-6.146,1.102-8.297,1.102c-0.644-0.619-1.194-1.279-1.656-1.963c2.585,0,6.71-0.12,9.144-0.966C14.117,32.906,14.69,33.09,14.914,33.597z M2,27c0,0,1.875,0.125,3-1c1.875,1.688,5.94,1.088,7,0c1.063,1.688,6.938,1.375,8,0c1.25,1.438,6.625,1.75,8,0c0.479,1.461,6.819,1.874,8,0c1.061,1.088,5.063,1.938,7.311,0C43.875,27.188,46,27,46,27v1H2 M17,32c0,0.552,0.448,1,1,1s1-0.448,1-1s-0.448-1-1-1S17,31.448,17,32z"/><path fill="#01579B" d="M11,24H6v-5h5V24z M21,19h-5v5h5V19z M31,19h-5v5h5V19z M16,14h-5v5h5V14z M26,14h-5v5h5V14z"/><path fill="#0288D1" d="M16,24h-5v-5h5V24z M26,19h-5v5h5V19z M26,9h-5v5h5V9z M21,14h-5v5h5V14z"/></svg>
);

// Mockup: รายการไฟล์ installer สำหรับ Jetson ASUS PE1100n
const installerFiles = [
  { name: 'vision-ai-complete.tar', version: 'v1.0.0-stable', size: '4.2 GB' },
  { name: 'jetson-setup-scripts.tar.gz', version: 'v1.0.0-stable', size: '18 MB' },
  { name: 'docker-compose.yml', version: 'v1.0.0-stable', size: '3 KB' },
  { name: 'model-weights-yolov8.tar', version: 'v0.9.4-beta', size: '890 MB' },
];

const PullInstaller: React.FC = () => {
  const theme = useTheme();
  const isSmallMobile = useMediaQuery(theme.breakpoints.down('sm'));
  
  const [copied, setCopied] = useState(false);
  const dockerCommand = "docker load -i docker_pkgs/vision-ai-complete.tar";

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(dockerCommand);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch (err) {
      console.error('Failed to copy: ', err);
    }
  };

  return (
    <ProtectedRoute>
      {/* Header */}
      <Box display="flex" justifyContent="space-between" alignItems="flex-start" mb={2.5} flexWrap="wrap" gap={1}>
        <Typography 
          variant={isSmallMobile ? "h6" : "h5"}
          fontWeight={800}
          sx={{
            fontSize: { xs: "1.15rem", sm: "1.4rem" },
            lineHeight: 1.2,
            letterSpacing: "0.01em",
          }}
        >
          Pull Installer
        </Typography>
      </Box>

      {/* Card Section */}
      <Box display="flex" justifyContent="flex-start" width="100%">
        <Card 
          sx={{ 
            width: '100%', 
            maxWidth: '100%',
            borderRadius: 0, 
            boxShadow: '0 4px 16px rgba(0,0,0,0.06)',
            border: '1px solid',
            borderColor: theme.palette.divider,
            overflow: 'hidden'
          }}
        >
          <CardContent sx={{ p: 2.5 }}>
            
            {/* Header: Docker Icon + Details */}
            <Stack direction="row" spacing={1.5} alignItems="center" mb={2}>
              <svg
                width={44}
                height={44}
                viewBox="0 0 24 24"
                fill="currentColor" 
                xmlns="http://www.w3.org/2000/svg"
                xmlnsXlink="http://www.w3.org/1999/xlink"
                style={{ color: '#1976d2' }}
              >
                <path d="M12 0c-.556 0-1.111.144-1.61.432l-7.603 4.39a3.217 3.217 0 0 0-1.61 2.788v8.78c0 1.151.612 2.212 1.61 2.788l7.603 4.39a3.217 3.217 0 0 0 3.22 0l7.603-4.39a3.217 3.217 0 0 0 1.61-2.788V7.61a3.217 3.217 0 0 0-1.61-2.788L13.61.432A3.218 3.218 0 0 0 12 0Zm0 2.358c.15 0 .299.039.431.115l7.604 4.39c.132.077.24.187.315.316L12 12v9.642a.863.863 0 0 1-.431-.116l-7.604-4.39a.866.866 0 0 1-.431-.746V7.61c0-.153.041-.302.116-.43L12 12Z"/>
              </svg>
              <Box>
                <Typography variant="subtitle1" fontWeight={700} sx={{ lineHeight: 1.2 }}>
                  AI Installer — ASUS PE1100n (Jetson)
                </Typography>
                <Stack direction="row" spacing={1} mt={0.5} alignItems="center">
                  <Chip 
                    label="Jetson ARM64" 
                    color="primary" 
                    size="small" 
                    sx={{ 
                      fontWeight: 600, 
                      borderRadius: '4px', 
                      fontSize: '0.7rem',
                      height: '20px'
                    }} 
                  />
                  <Typography variant="caption" color="text.secondary" sx={{ fontSize: '0.75rem' }}>
                    v1.0.0-stable
                  </Typography>
                </Stack>
              </Box>
            </Stack>

            {/* Description */}
            <Typography
              variant="body2"
              color="text.secondary"
              mb={2}
              sx={{ lineHeight: 1.4, fontSize: "0.825rem" }}
            >
              For ASUS PE1100n (NVIDIA Jetson, Linux ARM64), download the Docker image and the required files below, then run the following commands to load the image into Docker.
            </Typography>


            {/* Terminal Command Box */}
            <Typography 
              variant="caption" 
              fontWeight={600} 
              color="text.primary" 
              mb={0.5} 
              display="flex" 
              alignItems="center" 
              gap={0.5}
            >
              <TerminalIcon sx={{ fontSize: '1.3rem' }} color="action" /> Command send scp file to jetson
            </Typography>
            
            <Box
              sx={{
                position: "relative",
                bgcolor: "grey.900",
                color: "common.white",
                p: 1,
                px: 1.5,
                borderRadius: 1.5,
                border: "1px solid",
                borderColor: "grey.800",
                mb:2
              }}
            >
              <Box
                sx={{
                  fontFamily: "monospace",
                  fontSize: "0.875rem",
                }}
              >
                  <div>scp "Download/Jetson_Base.zip" jetson@jetson.local:~/Desktop/</div>
              </Box>

              <Tooltip title={copied ? "Copied!" : "Copy"}>
                <IconButton
                  onClick={handleCopy}
                  size="small"
                  sx={{
                    position: "absolute",
                    top: 8,
                    right: 8,
                    color: "grey.400",
                    "&:hover": {
                      color: "common.white",
                      bgcolor: "rgba(255,255,255,0.08)",
                    },
                  }}
                >
                  {copied ? (
                    <CheckIcon fontSize="small" color="success" />
                  ) : (
                    <CopyIcon fontSize="small" />
                  )}
                </IconButton>
              </Tooltip>
            </Box>
            <Typography 
              variant="caption" 
              fontWeight={600} 
              color="text.primary" 
              mb={0.5} 
              display="flex" 
              alignItems="center" 
              gap={0.5}
            >
              <TerminalIcon sx={{ fontSize: '1.3rem' }} color="action" /> Pull Command & Install on Jetson
            </Typography>
            
            <Box
              sx={{
                position: "relative",
                bgcolor: "grey.900",
                color: "common.white",
                p: 1,
                px: 1.5,
                borderRadius: 1.5,
                border: "1px solid",
                borderColor: "grey.800",
                mb:2
              }}
            >
              <Box
                sx={{
                  fontFamily: "monospace",
                  fontSize: "0.875rem",
                }}
              >
                  <div>cd Desktop</div>
                  <div>sudo unzip Jetson_Base -d Jetson_Base</div>
                  <div><span style={{ color: "#2496ed" }}>docker</span> load -i docker_pkgs/vision-ai-complete.tar</div>
                  <div><span style={{ color: "#2496ed" }}>docker</span> images</div>
                  <div>sudo bash install_docker.sh</div>
                  <div>sudo bash install.sh</div>
                  <div>bash run_docker.sh</div>
              </Box>

              <Tooltip title={copied ? "Copied!" : "Copy"}>
                <IconButton
                  onClick={handleCopy}
                  size="small"
                  sx={{
                    position: "absolute",
                    top: 8,
                    right: 8,
                    color: "grey.400",
                    "&:hover": {
                      color: "common.white",
                      bgcolor: "rgba(255,255,255,0.08)",
                    },
                  }}
                >
                  {copied ? (
                    <CheckIcon fontSize="small" color="success" />
                  ) : (
                    <CopyIcon fontSize="small" />
                  )}
                </IconButton>
              </Tooltip>
            </Box>

            {/* Action Button */}
            <Button 
              variant="contained" 
              startIcon={<DownloadIcon sx={{ fontSize: '1rem' }} />} 
              fullWidth
              size="medium"
              sx={{ 
                borderRadius: 1.5, 
                textTransform: 'none',
                fontWeight: 600,
                fontSize: '0.85rem',
                py: 0.8,
                boxShadow: 'none',
                '&:hover': { boxShadow: 'none' }
              }}
            >
              Download Compose File
            </Button>

          </CardContent>
        </Card>
      </Box>

      {/* File List Table (mockup) */}
      <Box mt={3}>
        <Typography variant="subtitle2" fontWeight={700} mb={1.5}>
          Installer Files
        </Typography>
        <TableContainer 
          component={Paper} 
          sx={{ 
            boxShadow: '0 4px 16px rgba(0,0,0,0.06)',
            border: '1px solid',
            borderColor: theme.palette.divider,
            borderRadius:0
          }}
        >
          <Table size="small">
            <TableHead>
              <TableRow sx={{ bgcolor: 'action.hover' }}>
                <TableCell sx={{ fontWeight: 700, fontSize: '0.78rem' }}>File</TableCell>
                <TableCell sx={{ fontWeight: 700, fontSize: '0.78rem' }}>Version</TableCell>
                <TableCell sx={{ fontWeight: 700, fontSize: '0.78rem' }}>Size</TableCell>
                <TableCell align="right" sx={{ fontWeight: 700, fontSize: '0.78rem' }}>Download</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {installerFiles.map((file) => (
                <TableRow key={file.name} hover>
                  <TableCell>
                    <Stack direction="row" spacing={1} alignItems="center">
                      <FileIcon sx={{ fontSize: '1.1rem' }} color="action" />
                        <Typography
                          variant="body2"
                          fontFamily="monospace"
                          fontWeight={600}
                          sx={{
                            fontSize: "0.8rem",
                            color: "primary.main",
                            textDecoration: "underline",
                            cursor: "pointer",
                            "&:hover": {
                              color: "primary.dark",
                            },
                          }}
                        >
                          {file.name}
                        </Typography>
                    </Stack>
                  </TableCell>
                  <TableCell>
                    <Chip
                      label={file.version}
                      size="small"
                      sx={{
                        bgcolor: 'primary.main',
                        color: 'primary.contrastText',
                        fontWeight: 600,
                        fontSize: '0.7rem',
                        height: '20px',
                        borderRadius: '4px'
                      }}
                    />
                  </TableCell>
                  <TableCell>
                    <Typography variant="body2" color="text.secondary" sx={{ fontSize: '0.8rem' }}>
                      {file.size}
                    </Typography>
                  </TableCell>
                  <TableCell align="right">
                    <IconButton size="small" color="primary">
                      <DownloadIcon sx={{ fontSize: '1.1rem' }} />
                    </IconButton>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableContainer>
      </Box>
      
      <Box mt={3}>
      {sections.map((section) => (
        <Box key={section.title} mb={3}>
          <Typography variant="subtitle2" fontWeight={700} mb={1} sx={{ fontSize: '0.85rem' }}>
            {section.title}
          </Typography>
          <TableContainer
            component={Paper}
            sx={{
              boxShadow: '0 4px 16px rgba(0,0,0,0.06)',
              border: '1px solid',
              borderColor: theme.palette.divider,
              borderRadius:0
            }}
          >
            <Table size="small">
              <TableHead>
                <TableRow sx={{ bgcolor: 'action.hover' }}>
                  <TableCell sx={{ fontWeight: 700, fontSize: '0.75rem', width: '18%' }}>Name</TableCell>
                  <TableCell sx={{ fontWeight: 700, fontSize: '0.75rem', width: '18%' }}>Type</TableCell>
                  <TableCell sx={{ fontWeight: 700, fontSize: '0.75rem', width: '30%' }}>Description</TableCell>
                  <TableCell sx={{ fontWeight: 700, fontSize: '0.75rem' }}>Example</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {section.items.map((item) => (
                  <TableRow key={item.name} hover>
                    <TableCell>
                      <Chip
                        label={item.name}
                        size="small"
                        color={section.color === 'default' ? undefined : section.color}
                        sx={{
                          fontFamily: 'monospace',
                          fontWeight: 600,
                          fontSize: '0.7rem',
                          height: '20px',
                          borderRadius: '4px',
                        }}
                      />
                    </TableCell>
                    <TableCell>
                      <Typography variant="body2" fontFamily="monospace" color="text.secondary" sx={{ fontSize: '0.72rem' }}>
                        {item.type}
                      </Typography>
                    </TableCell>
                    <TableCell>
                      <Typography variant="body2" sx={{ fontSize: '0.78rem', lineHeight: 1.4 }}>
                        {item.desc}
                      </Typography>
                    </TableCell>
                    <TableCell>
                      <Box
                        component="pre"
                        sx={{
                          m: 0,
                          bgcolor: 'grey.900',
                          color: 'common.white',
                          p: 1,
                          borderRadius: 1,
                          fontFamily: 'monospace',
                          fontSize: '0.72rem',
                          whiteSpace: 'pre-wrap',
                          overflowX: 'auto',
                        }}
                      >
                        {item.code}
                      </Box>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableContainer>
        </Box>
      ))}
    </Box>
    </ProtectedRoute>
  );
}

export default PullInstaller;