'use client';

import React, { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import Image from 'next/image';
import ProtectedRoute from '../../../components/ProtectedRoute';
import { useAlertDialog } from '@/components/AlertDialog';
import { aiFetch, type AiUser } from '@/lib/aiAuth';

import {
  Box,
  Typography,
  Button,
  Card,
  CardContent,
  CardActions,
  Avatar,
  IconButton,
  Dialog,
  DialogTitle,
  DialogContent,
  DialogActions,
  TextField,
  Grid,
  Menu,
  MenuItem,
  Chip,
  useTheme,
  useMediaQuery,
  Divider
} from '@mui/material';
import { CenteredSpinner } from '@/components/CenteredSpinner';

import {
  Add as AddIcon,
  Favorite,
  FavoriteBorder,
  ExpandMore as ExpandMoreIcon,
  MoreVert as MoreVertIcon,
  Delete as DeleteIcon,
  Folder as FolderIcon,
} from '@mui/icons-material';

import { Cpu } from "lucide-react";

interface Project {
  id: string;
  project_key: string;
  name: string;
  description: string;
  task_type: ProjectTaskType;
  status: string;
  department: string;
  created_by: string;
  created_at: string;
  updated_at: string;
}

type ProjectTaskType =
  | 'object_detection'
  | 'classification'
  | 'pose_estimation'
  | 'obb';

const TASK_TYPE_OPTIONS: { value: ProjectTaskType; label: string }[] = [
  { value: 'object_detection', label: 'Object Detection' },
  { value: 'classification', label: 'Classification' },
  { value: 'pose_estimation', label: 'Pose Estimation' },
  { value: 'obb', label: 'Oriented Bounding Box' },
];

const taskTypeLabel = (value?: string) =>
  TASK_TYPE_OPTIONS.find((option) => option.value === value)?.label || 'Object Detection';

const LIKED_KEY = 'aiInitiativeLikedKeys';
const AVATAR_COLORS = ['#EF4444', '#F97316', '#F59E0B', '#22C55E', '#06B6D4', '#3B82F6', '#8B5CF6', '#EC4899'];
const STATUS_STYLES: Record<string, { bg: string; color: string }> = {
  pending: { bg: '#ff9800', color: '#ffffff' },  // ส้มสด
  active: { bg: '#00e676', color: '#000000' },   // เขียวสว่าง (Neon Green)
  rejected: { bg: '#ff1744', color: '#ffffff' }, // แดงสด
  default: { bg: '#e0e0e0', color: '#333333' },
};

function loadLikedKeys(): Set<string> {
  try {
    const raw = localStorage.getItem(LIKED_KEY);
    return new Set(raw ? (JSON.parse(raw) as string[]) : []);
  } catch {
    return new Set();
  }
}

function saveLikedKeys(keys: Set<string>) {
  try {
    localStorage.setItem(LIKED_KEY, JSON.stringify(Array.from(keys)));
  } catch {
    // best-effort — localStorage may be unavailable (private mode, quota)
  }
}

function avatarColor(seed: string): string {
  let hash = 0;
  for (let i = 0; i < seed.length; i++) hash = seed.charCodeAt(i) + ((hash << 5) - hash);
  return AVATAR_COLORS[Math.abs(hash) % AVATAR_COLORS.length];
}

function formatDate(iso: string): string {
  try {
    return new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
  } catch {
    return iso;
  }
}

// project_key must be unique + URL-safe — kept invisible to the user, derived
// from the title they type. Collisions are handled with a retry-with-suffix
// on the API's 409 response (see handleCreate), not by asking the user again.
function slugify(input: string): string {
  const base = input
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  return base || 'project';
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

const AiInitiativePage: React.FC = () => {
  const theme = useTheme();
  const router = useRouter();
  const isSmallMobile = useMediaQuery(theme.breakpoints.down('sm'));
  const { showAlert, showConfirm, dialog: alertDialogEl } = useAlertDialog();
  const [deviceInfo, setDeviceInfo] = useState<DeviceInfo | null>(null);
  const [projects, setProjects] = useState<Project[]>([]);
  const [loading, setLoading] = useState(true);
  // Number of datasets per project — the Project object itself has no such
  // field, so fetched separately (metadata only, one call per project) in
  // the background right after the list loads. Populates progressively.
  const [datasetCounts, setDatasetCounts] = useState<Record<string, number>>({});
  const [usersMap, setUsersMap] = useState<Map<string, string>>(new Map());
  const [likedKeys, setLikedKeys] = useState<Set<string>>(new Set());
  const [expandedKeys, setExpandedKeys] = useState<Set<string>>(new Set());
  const [menuAnchor, setMenuAnchor] = useState<{ el: HTMLElement; key: string } | null>(null);

  const [openDialog, setOpenDialog] = useState(false);
  const [formName, setFormName] = useState('');
  const [formDescription, setFormDescription] = useState('');
  const [formTaskType, setFormTaskType] = useState<ProjectTaskType>('object_detection');
  const [saving, setSaving] = useState(false);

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

  const fetchUsers = async () => {
    try {
      const map = new Map<string, string>();
      const limit = 200;
      let offset = 0;
      // Paginate defensively in case the org ever exceeds one page — cheap
      // no-op in the common case where total <= limit.
      for (let i = 0; i < 10; i++) {
        const res = await aiFetch(`/users?limit=${limit}&offset=${offset}`);
        const body = await res.json();
        if (!res.ok) break;
        const data: AiUser[] = body.data || [];
        data.forEach((u) => map.set(u.id, u.name));
        const total = Number(body.total) || 0;
        offset += limit;
        if (data.length === 0 || offset >= total) break;
      }
      setUsersMap(map);
    } catch {
      // best-effort — cards fall back to "Unknown user" per project if this fails
    }
  };

  // Background, non-blocking: one dataset-list call per project (metadata
  // only) just to get a count — doesn't hold up the initial project list.
  const fetchDatasetCounts = (list: Project[]) => {
    list.forEach((p) => {
      (async () => {
        try {
          const res = await aiFetch(`/projects/${p.project_key}/datasets`);
          if (!res.ok) return;
          const body = await res.json();
          const count = Array.isArray(body.data) ? body.data.length : 0;
          setDatasetCounts((prev) => ({ ...prev, [p.project_key]: count }));
        } catch {
          // best-effort — that card just shows no dataset count
        }
      })();
    });
  };

  const fetchProjects = async () => {
    try {
      setLoading(true);
      const res = await aiFetch('/projects?limit=100&offset=0');
      const body = await res.json();
      if (!res.ok) throw new Error(body?.detail || body?.title || 'Failed to load projects');
      const list: Project[] = body.data || [];
      setProjects(list);
      fetchDatasetCounts(list);
    } catch (error: any) {
      console.error('Fetch projects error:', error);
      await showAlert(error?.message || 'Failed to load projects.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    setLikedKeys(loadLikedKeys());
    fetchUsers();
    fetchProjects();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleOpenDialog = () => {
    setFormName('');
    setFormDescription('');
    setFormTaskType('object_detection');
    setOpenDialog(true);
  };

  const handleCreate = async () => {
    if (!formName.trim() || !formDescription.trim()) return;
    setSaving(true);
    try {
      const baseKey = slugify(formName);
      let key = baseKey;
      let res: Response | null = null;
      let body: any = null;
      for (let attempt = 0; attempt < 3; attempt++) {
        res = await aiFetch('/projects', {
          method: 'POST',
          body: {
            project_key: key,
            name: formName.trim(),
            description: formDescription.trim(),
            task_type: formTaskType,
          },
        });
        body = await res.json();
        if (res.status !== 409) break;
        key = `${baseKey}-${Math.floor(1000 + Math.random() * 9000)}`;
      }
      if (!res || !res.ok) throw new Error(body?.detail || body?.title || 'Failed to create project');
      setProjects((prev) => [body.data as Project, ...prev]);
      setOpenDialog(false);
    } catch (error: any) {
      console.error('Create project error:', error);
      await showAlert(error?.message || 'Failed to create project.');
    } finally {
      setSaving(false);
    }
  };

  const toggleLike = (key: string) => {
    setLikedKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      saveLikedKeys(next);
      return next;
    });
  };

  const toggleExpand = (key: string) => {
    setExpandedKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const handleDelete = async (key: string) => {
    setMenuAnchor(null);
    if (
      !(await showConfirm(
        'Delete this project? This permanently deletes everything under it — datasets, jobs, models, and diagrams. This cannot be undone.'
      ))
    )
      return;
    try {
      const res = await aiFetch(`/projects/${key}`, { method: 'DELETE' });
      if (!res.ok && res.status !== 204) {
        const body = await res.json().catch(() => null);
        throw new Error(body?.detail || body?.title || 'Delete failed');
      }
      setProjects((prev) => prev.filter((p) => p.project_key !== key));
    } catch (error: any) {
      console.error('Delete project error:', error);
      await showAlert(error?.message || 'Failed to delete project.');
    }
  };

  return (
    <ProtectedRoute>
      <Box display="flex" justifyContent="space-between" alignItems="flex-start" mb={2.5} flexWrap="wrap" gap={1}>
        <Box>
          <Typography
            variant={'h5'}
            fontWeight={800}
            sx={{ fontSize: { xs: '1.15rem', sm: '1.4rem' }, lineHeight: 1.2, letterSpacing: '0.01em' }}
          >
            Projects
          </Typography>

          {/* จัดวางข้อความ Subtitle กับ Chip ให้อยู่ในบรรทัดเดียวกัน */}
          <Box display="flex" alignItems="center" gap={1.5} flexWrap="wrap" sx={{ mt: 0.5 }}>
            <Typography variant="body2" color="text.secondary">
              Create and manage deep-learning projects.
            </Typography>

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
          </Box>
        </Box>
        <Button
          variant="contained"
          startIcon={<AddIcon sx={{ fontSize: '1rem' }} />}
          onClick={handleOpenDialog}
          color="success"
          size="small"
          sx={{
            borderRadius: 1.5,
            textTransform: 'none',
            fontWeight: 600,
            fontSize: '0.85rem',
            boxShadow: 'none',
            '&:hover': { boxShadow: 'none' },
          }}
        >
          New Project
        </Button>
      </Box>
      {loading ? (
        <CenteredSpinner size={32} />
      ) : projects.length === 0 ? (
        <Box
          sx={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            minHeight: 'calc(90vh - 64px)',
          }}
        >
          <Box display="flex" flexDirection="column" alignItems="center" justifyContent="center" sx={{ p: 5, borderRadius: 2.5, minWidth: 380 }}>
            <FolderIcon sx={{ fontSize: 64, color: 'warning.main', mb: 2 }} />
            <Typography color="text.secondary">No projects yet — create your first one.</Typography>
          </Box>
        </Box>
      ) : (
        <Grid container spacing={2}>
          {projects.map((project) => {
            const expanded = expandedKeys.has(project.project_key);
            const ownerName = usersMap.get(project.created_by) || 'Unknown user';
            return (
              <Grid
                key={project.project_key}
                size={{
                  xs: 12,
                  sm: 6,
                  md: 4,
                  lg: 3
                }}>
                <Card
                  sx={{
                    borderRadius: 3,
                    boxShadow: '0 1px 3px rgba(0,0,0,0.04), 0 1px 2px rgba(0,0,0,0.06)',
                    border: '1px solid',
                    borderColor: 'rgba(0,0,0,0.06)',
                    overflow: 'hidden',
                    height: '100%',
                    display: 'flex',
                    flexDirection: 'column',
                    position: 'relative',
                    transition: 'box-shadow 0.2s ease, transform 0.2s ease, border-color 0.2s ease',
                    '&:hover': {
                      boxShadow: '0 8px 24px rgba(0,0,0,0.08), 0 2px 8px rgba(0,0,0,0.04)',
                      borderColor: 'rgba(0,0,0,0.1)',
                      transform: 'translateY(-2px)',
                    },
                  }}
                >
                  <Box display="flex" alignItems="center" gap={1.25} sx={{ px: 2, pt: 1.75, pb: 1.25 }}>
                    <Avatar
                      sx={{
                        bgcolor: avatarColor(project.created_by || project.project_key),
                        width: 32,
                        height: 32,
                        fontSize: '0.8rem',
                        fontWeight: 700,
                        boxShadow: '0 2px 6px rgba(0,0,0,0.12)',
                      }}
                    >
                      {ownerName.charAt(0).toUpperCase()}
                    </Avatar>
                    <Box flex={1} minWidth={0}>
                      <Typography
                        variant="subtitle2"
                        fontWeight={700}
                        noWrap
                        sx={{ fontSize: '0.875rem', lineHeight: 1.25, letterSpacing: '-0.01em' }}
                      >
                        {project.name}
                      </Typography>
                      <Typography
                        variant="caption"
                        color="text.secondary"
                        noWrap
                        sx={{ fontSize: '0.7rem', display: 'block', mt: 0.25 }}
                      >
                        {ownerName} · {formatDate(project.created_at)}
                      </Typography>
                    </Box>
                    <IconButton
                      size="small"
                      onClick={(e) => setMenuAnchor({ el: e.currentTarget, key: project.project_key })}
                      sx={{ color: 'text.secondary', '&:hover': { backgroundColor: 'rgba(0,0,0,0.04)' } }}
                    >
                      <MoreVertIcon sx={{ fontSize: '1.1rem' }} />
                    </IconButton>
                  </Box>

                  <Divider sx={{ mx: 2, opacity: 0.6 }} />

                  {/* Only this region navigates — kept separate from the header's 3-dot
                      menu and the footer's like/expand icons so clicks never collide. */}
                  <Box
                    onClick={() => router.push(`/index/ai-initiative/${project.project_key}`)}
                    sx={{ cursor: 'pointer', flex: 1 }}
                  >
                    <CardContent sx={{ py: 1.5, px: 2, '&:last-child': { pb: 1.5 } }}>
                      <Chip
                        label={taskTypeLabel(project.task_type)}
                        size="small"
                        variant="outlined"
                        sx={{
                          height: 20,
                          mb: 1,
                          fontSize: '0.65rem',
                          fontWeight: 700,
                          borderRadius: 1,
                        }}
                      />
                      <Typography
                        variant="body2"
                        color="text.secondary"
                        sx={{
                          fontSize: '0.78rem',
                          lineHeight: 1.55,
                          whiteSpace: 'pre-wrap',
                          ...(expanded
                            ? {}
                            : { display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' }),
                        }}
                      >
                        {project.description || 'No description.'}
                      </Typography>
                    </CardContent>
                  </Box>

                  <CardActions
                    sx={{
                      px: 2,
                      pb: 1.5,
                      pt: 1,
                      justifyContent: 'space-between',
                      mt: 'auto',
                      backgroundColor: 'rgba(0,0,0,0.015)',
                      borderTop: '1px solid rgba(0,0,0,0.05)',
                    }}
                  >
                    <IconButton
                      size="small"
                      onClick={() => toggleLike(project.project_key)}
                      sx={{ '&:hover': { backgroundColor: 'rgba(239,68,68,0.08)' } }}
                    >
                      {likedKeys.has(project.project_key) ? (
                        <Favorite sx={{ fontSize: '1rem', color: '#EF4444' }} />
                      ) : (
                        <FavoriteBorder sx={{ fontSize: '1rem', color: 'text.secondary' }} />
                      )}
                    </IconButton>

                    <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                      <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.4 }}>
                        <FolderIcon sx={{ fontSize: 16, color: 'warning.main', opacity: 0.85 }} />
                        <Typography sx={{ fontSize: '0.7rem', fontWeight: 600, color: 'text.secondary' }}>
                          {datasetCounts[project.project_key] ?? '—'} {datasetCounts[project.project_key] === 1 ? 'dataset' : 'datasets'}
                        </Typography>
                      </Box>
                      <Chip
                        label={project.status}
                        size="small"
                        sx={{
                          height: 20,
                          fontSize: '0.65rem',
                          fontWeight: 700,
                          textTransform: 'capitalize',
                          borderRadius: 1,
                          backgroundColor: (STATUS_STYLES[project.status] || STATUS_STYLES.default).bg,
                          color: (STATUS_STYLES[project.status] || STATUS_STYLES.default).color,
                        }}
                      />
                    </Box>

                    {project.description.length > 90 && (
                      <IconButton
                        size="small"
                        onClick={() => toggleExpand(project.project_key)}
                        sx={{
                          transform: expanded ? 'rotate(180deg)' : 'none',
                          transition: 'transform 0.2s',
                          '&:hover': { backgroundColor: 'rgba(0,0,0,0.04)' },
                        }}
                      >
                        <ExpandMoreIcon sx={{ fontSize: '1.1rem', color: 'text.secondary' }} />
                      </IconButton>
                    )}
                  </CardActions>
                </Card>
              </Grid>
            );
          })}
        </Grid>
      )}
      <Menu anchorEl={menuAnchor?.el} open={!!menuAnchor} onClose={() => setMenuAnchor(null)}>
        <MenuItem onClick={() => menuAnchor && handleDelete(menuAnchor.key)} sx={{ color: 'error.main', fontSize: '0.85rem' }}>
          <DeleteIcon sx={{ fontSize: '1.1rem', mr: 1 }} /> Delete
        </MenuItem>
      </Menu>
      <Dialog
        open={openDialog}
        onClose={() => !saving && setOpenDialog(false)}
        maxWidth="sm"
        fullWidth
        PaperProps={{ sx: { borderRadius: '5px', border: '1px solid', borderColor: 'divider', backgroundImage: 'none' } }}
      >
        <DialogTitle sx={{ pb: 0.5, pt: 3, px: 3 }}>
          <Typography component="div" variant="h6" fontWeight={800} sx={{ fontSize: '1.15rem' }}>
            New Project
          </Typography>
          <Typography component="div" variant="body2" color="text.secondary" sx={{ mt: 0.25 }}>
            Fill in the details to create a new AI initiative project. New projects start pending until an admin approves them.
          </Typography>
        </DialogTitle>
        <DialogContent sx={{ px: 3, '& .MuiOutlinedInput-root': { borderRadius: '10px' } }}>
          <Grid container spacing={2.5} sx={{ mt: 0.5 }}>
            <Grid size={12}>
              <TextField label="Project Name" size="small" fullWidth required autoFocus value={formName} onChange={(e) => setFormName(e.target.value)} />
            </Grid>
            <Grid size={12}>
              <TextField
                select
                label="Task Type"
                size="small"
                fullWidth
                required
                value={formTaskType}
                onChange={(event) => setFormTaskType(event.target.value as ProjectTaskType)}
              >
                {TASK_TYPE_OPTIONS.map((option) => (
                  <MenuItem key={option.value} value={option.value}>
                    {option.label}
                  </MenuItem>
                ))}
              </TextField>
            </Grid>
            <Grid size={12}>
              <TextField
                label="Description"
                size="small"
                fullWidth
                required
                multiline
                minRows={3}
                value={formDescription}
                onChange={(e) => setFormDescription(e.target.value)}
              />
            </Grid>
          </Grid>
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2.5, pt: 1, gap: 0 }}>
          <Button onClick={() => setOpenDialog(false)} color="error" variant="outlined" size="small" disabled={saving} sx={{ borderRadius: '8px', textTransform: 'none', fontWeight: 600 }}>
            Cancel
          </Button>
          <Button
            onClick={handleCreate}
            variant="contained"
            size="small"
            disabled={!formName.trim() || !formDescription.trim() || saving}
            sx={{ borderRadius: '8px', textTransform: 'none', fontWeight: 600, boxShadow: 'none', '&:hover': { boxShadow: 'none' } }}
          >
            Create Project
          </Button>
        </DialogActions>
      </Dialog>
      {saving && <CenteredSpinner />}
      {alertDialogEl}
    </ProtectedRoute>
  );
};

export default AiInitiativePage;
