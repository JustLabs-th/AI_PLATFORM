'use client';

import React, { useEffect, useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import ProtectedRoute from '../../../../components/ProtectedRoute';
import Loader from '@/components/loader';
import { aiFetch } from '@/lib/aiAuth';
import ModelTrainingTab from '../../training-ai/training';
import ModelTesting from '../../training-ai/test_model';
import LabelingTab from '../../training-ai/LabelingTab';
import DatasetsTab from '../DatasetsTab';
import ModelVersionsTab from '../ModelVersionsTab';
import EdgeTab from '../EdgeTab';
import WorkflowTab from '../WorkflowTab';
import EventHistoryTab from '../EventHistoryTab';
import LiveAIMonitorTab from '../LiveAIMonitorTab';
import ProjectPropertiesTab from '../ProjectPropertiesTab';
import ProjectDashboardsTab from '../ProjectDashboardsTab';
import ProjectMembersTab from '../ProjectMembersTab';
import { useAlertDialog } from '@/components/AlertDialog';
import {
  Box,
  Typography,
  Tabs,
  Tab,
  Chip,
  IconButton,
  Dialog,
  DialogTitle,
  DialogContent,
  DialogActions,
  TextField,
  Button,
  MenuItem,
  useTheme,
} from '@mui/material';
import { CenteredSpinner } from '@/components/CenteredSpinner';
import ArrowBack from '@mui/icons-material/ArrowBackIos';
import EditIcon from '@mui/icons-material/Edit';
import BugReportIcon from '@mui/icons-material/BugReport';
import StorageIcon from '@mui/icons-material/Storage';
import ModelTrainingIcon from '@mui/icons-material/ModelTraining';
import MemoryIcon from '@mui/icons-material/Memory';
import HistoryIcon from '@mui/icons-material/History';
import SettingsIcon from '@mui/icons-material/Settings';
import MonitorHeartIcon from '@mui/icons-material/MonitorHeart';
import DashboardCustomizeOutlinedIcon from '@mui/icons-material/DashboardCustomizeOutlined';
import PeopleAltOutlinedIcon from '@mui/icons-material/PeopleAltOutlined';
import { BrainCircuit, GitBranch, Tag } from 'lucide-react';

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

const STATUS_COLORS: Record<string, 'warning' | 'success' | 'error' | 'default'> = {
  pending: 'warning',
  active: 'success',
  rejected: 'error',
};

const ProjectDetailPage: React.FC = () => {
  const theme = useTheme();
  const router = useRouter();
  const params = useParams();
  const projectKey = String(params?.key ?? '');
  const { showAlert, dialog: alertDialogEl } = useAlertDialog();

  const [project, setProject] = useState<Project | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState(0);
  const [activeModelTab, setActiveModelTab] = useState(0);
  const [eventHistoryFilter, setEventHistoryFilter] = useState<{ eventType?: string; requestId: number }>({ requestId: 0 });
  const [labelingTarget, setLabelingTarget] = useState<{
    datasetId: string;
    datasetName: string;
    imageId: string;
    filename?: string;
    requestId: number;
  } | null>(null);

  const [openEditDialog, setOpenEditDialog] = useState(false);
  const [formName, setFormName] = useState('');
  const [formDescription, setFormDescription] = useState('');
  const [formTaskType, setFormTaskType] = useState<ProjectTaskType>('object_detection');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!projectKey) return;
    (async () => {
      try {
        setLoading(true);
        const res = await aiFetch(`/projects/${projectKey}`);
        const body = await res.json();
        if (!res.ok) throw new Error(body?.detail || body?.title || 'Failed to load project');
        setProject(body.data as Project);
      } catch (err: any) {
        console.error('Fetch project error:', err);
        setError(err?.message || 'Failed to load project.');
      } finally {
        setLoading(false);
      }
    })();
  }, [projectKey]);

  const handleOpenEdit = () => {
    if (!project) return;
    setFormName(project.name);
    setFormDescription(project.description);
    setFormTaskType(project.task_type || 'object_detection');
    setOpenEditDialog(true);
  };

  const handleSaveEdit = async () => {
    if (!formName.trim() || !formDescription.trim()) return;
    setSaving(true);
    try {
      const res = await aiFetch(`/projects/${projectKey}`, {
        method: 'PUT',
        body: {
          name: formName.trim(),
          description: formDescription.trim(),
          task_type: formTaskType,
        },
      });
      const body = await res.json();
      if (!res.ok) throw new Error(body?.detail || body?.title || 'Failed to update project');
      setProject(body.data as Project);
      setOpenEditDialog(false);
    } catch (err: any) {
      console.error('Update project error:', err);
      await showAlert(err?.message || 'Failed to update project.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <ProtectedRoute>
      {loading && <Loader />}

      <Box display="flex" alignItems="center" gap={0.5} mb={1}>
        <IconButton size="small" onClick={() => router.push('/index/ai-initiative')} sx={{ color: 'text.secondary' }}>
          <ArrowBack fontSize="small" />
        </IconButton>
        <Typography
          variant="body2"
          color="text.secondary"
          onClick={() => router.push('/index/ai-initiative')}
          sx={{ fontWeight: 600, fontSize: '0.875rem', cursor: 'pointer' }}
        >
          Back to Artificial Intelligence Initiative
        </Typography>
      </Box>
      <Box flex={1} minWidth={0} mb={1}>
        {loading ? (
          <Typography color="text.secondary" sx={{ fontSize: '0.9rem' }}>
            Loading…
          </Typography>
        ) : error ? (
          <Typography color="error.main" sx={{ fontSize: '0.9rem' }}>
            {error}
          </Typography>
        ) : project ? (
          <>
            <Box display="flex" alignItems="center" gap={1} flexWrap="wrap">
              <Typography variant="h5" fontWeight={800} sx={{ fontSize: { xs: '1.15rem', sm: '1.4rem' }, lineHeight: 1.2 }}>
                {project.name}
              </Typography>
              <Chip
                label={project.status}
                size="small"
                color={STATUS_COLORS[project.status] || 'default'}
                sx={{ height: 20, fontSize: '0.65rem', fontWeight: 700, textTransform: 'capitalize' }}
              />
              <Chip
                label={taskTypeLabel(project.task_type)}
                size="small"
                variant="outlined"
                sx={{ height: 20, fontSize: '0.65rem', fontWeight: 700 }}
              />
              <IconButton size="small" onClick={handleOpenEdit}>
                <EditIcon sx={{ fontSize: '1rem' }} />
              </IconButton>
            </Box>
            <Typography variant="body2" color="text.secondary" sx={{ mt: 0.25 }}>
              {project.description || 'No description.'}
            </Typography>
          </>
        ) : null}
      </Box>
      {project && (
        <>
            <Tabs
              value={activeTab}
              onChange={(_, v) => setActiveTab(v)}
              variant="scrollable"
              scrollButtons="auto"
              sx={{
                mb: 2,
                minHeight: 42,
                borderBottom: '1px solid',
                borderColor: theme.palette.divider,
                '& .MuiTabs-indicator': { height: 2, borderRadius: 2 },
                '& .MuiTab-root': {
                  minHeight: 42,
                  py: 1,
                  px: 0, 
                  fontSize: '0.82rem',
                  minWidth: 0,
                  mr: 2, 
                  justifyContent: 'flex-start', 
                  alignItems: 'center',
                },
                '& .MuiTab-iconWrapper': {
                  marginRight: '6px', 
                },
              }}
            >
              <Tab icon={<StorageIcon sx={{ fontSize: 17 }} />} iconPosition="start" label="Datasets" />
              <Tab icon={<Tag size={17} />} iconPosition="start" label="Image Labeling" />
              <Tab icon={<BrainCircuit size={17} />} iconPosition="start" label="Model" />
              <Tab icon={<MemoryIcon sx={{ fontSize: 17 }} />} iconPosition="start" label="Edge" />
              <Tab icon={<GitBranch size={17} />} iconPosition="start" label="Automation" />
              <Tab icon={<HistoryIcon sx={{ fontSize: 17 }} />} iconPosition="start" label="Event History" />
              <Tab icon={<DashboardCustomizeOutlinedIcon sx={{ fontSize: 17 }} />} iconPosition="start" label="Dashboards" />
              <Tab icon={<MonitorHeartIcon sx={{ fontSize: 17 }} />} iconPosition="start" label="Live AI Monitor" />
              <Tab icon={<PeopleAltOutlinedIcon sx={{ fontSize: 17 }} />} iconPosition="start" label="Project Members" />
              <Tab icon={<SettingsIcon sx={{ fontSize: 17 }} />} iconPosition="start" label="Project Properties" />
            </Tabs>

          {/* Panels use the exact same unchanged components as the old
              training-ai page's tabs — kept mounted-but-hidden (not
              unmounted on tab switch) to match that page's own convention of
              not losing in-progress state (e.g. an unsaved labeling session)
              when flipping tabs.

              key={projectKey} on every panel: Next.js doesn't remount this
              page component just because the [key] dynamic segment changed
              (switching from one project to another), so without this, tabs
              with no projectKey-aware reset of their own (LabelingTab) would
              keep showing whatever was loaded for the PREVIOUS project.
              Forces a clean remount per project.

              Ai Mimic Diagram used to be a 6th tab here — moved to its own
              sidebar entry (see router/index.tsx's trainingAiSubItems),
              unscoped from any single project now. */}
          <Box sx={{ display: activeTab === 0 ? 'block' : 'none' }}>
            <DatasetsTab
              key={projectKey}
              projectKey={projectKey}
              visible={activeTab === 0}
              onOpenInLabeling={(target) => {
                setLabelingTarget({ ...target, requestId: Date.now() });
                setActiveTab(1);
              }}
            />
          </Box>
          <Box sx={{ display: activeTab === 1 ? 'block' : 'none' }}>
            <LabelingTab key={projectKey} projectKey={projectKey} openTarget={labelingTarget} />
          </Box>
          <Box sx={{ display: activeTab === 2 ? 'block' : 'none' }}>
            <Tabs
              value={activeModelTab}
              onChange={(_, value) => setActiveModelTab(value)}
              sx={{
                mb: 2,
                minHeight: 36,
                '& .MuiTab-root': {
                  minHeight: 36,
                  py: 0.75,
                  px: 1.5,
                  fontSize: '0.76rem',
                },
              }}
            >
              <Tab icon={<BrainCircuit size={15} />} iconPosition="start" label="Training" />
              <Tab icon={<BugReportIcon sx={{ fontSize: 15 }} />} iconPosition="start" label="Testing" />
              <Tab icon={<ModelTrainingIcon sx={{ fontSize: 15 }} />} iconPosition="start" label="Versions" />
            </Tabs>

            <Box sx={{ display: activeModelTab === 0 ? 'block' : 'none' }}>
              <ModelTrainingTab key={projectKey} projectKey={projectKey} />
            </Box>
            <Box sx={{ display: activeModelTab === 1 ? 'block' : 'none' }}>
              <ModelTesting
                key={projectKey}
                projectKey={projectKey}
                visible={activeTab === 2 && activeModelTab === 1}
              />
            </Box>
            <Box sx={{ display: activeModelTab === 2 ? 'block' : 'none' }}>
              <ModelVersionsTab
                key={projectKey}
                projectKey={projectKey}
                visible={activeTab === 2 && activeModelTab === 2}
                onGoToTraining={() => setActiveModelTab(0)}
              />
            </Box>
          </Box>
          <Box sx={{ display: activeTab === 3 ? 'block' : 'none' }}>
            <EdgeTab key={projectKey} projectKey={projectKey} visible={activeTab === 3} />
          </Box>
          <Box sx={{ display: activeTab === 4 ? 'block' : 'none' }}>
            <WorkflowTab key={projectKey} projectKey={projectKey} visible={activeTab === 4} />
          </Box>
          <Box sx={{ display: activeTab === 5 ? 'block' : 'none' }}>
            <EventHistoryTab key={projectKey} projectKey={projectKey} visible={activeTab === 5} initialFilter={eventHistoryFilter} />
          </Box>
          <Box sx={{ display: activeTab === 6 ? 'block' : 'none' }}>
            <ProjectDashboardsTab key={projectKey} projectKey={projectKey} visible={activeTab === 6} onDrillDown={(filter) => { setEventHistoryFilter({ ...filter, requestId: Date.now() }); setActiveTab(5); }} />
          </Box>
          <Box sx={{ display: activeTab === 7 ? 'block' : 'none' }}>
            <LiveAIMonitorTab key={projectKey} projectKey={projectKey} visible={activeTab === 7} />
          </Box>
          <Box sx={{ display: activeTab === 8 ? 'block' : 'none' }}>
            <ProjectMembersTab key={projectKey} projectKey={projectKey} visible={activeTab === 8} />
          </Box>
          <Box sx={{ display: activeTab === 9 ? 'block' : 'none' }}>
            <ProjectPropertiesTab
              key={projectKey}
              projectKey={projectKey}
              projectName={project.name}
              onOpenEdgeTab={() => setActiveTab(3)}
            />
          </Box>
        </>
      )}

      <Dialog
        open={openEditDialog}
        onClose={() => !saving && setOpenEditDialog(false)}
        maxWidth="sm"
        fullWidth
        PaperProps={{ sx: { borderRadius: '12px', border: '1px solid', borderColor: 'divider', backgroundImage: 'none' } }}
      >
        <DialogTitle sx={{ pb: 0.5, pt: 3, px: 3 }}>
          <Typography component="div" variant="h6" fontWeight={800} sx={{ fontSize: '1.15rem' }}>
            Edit Project
          </Typography>
          <Typography component="div" variant="body2" color="text.secondary" sx={{ mt: 0.25 }}>
            Update this project's details and task type below.
          </Typography>
        </DialogTitle>
        <DialogContent sx={{ px: 3, '& .MuiOutlinedInput-root': { borderRadius: '8px' } }}>
          <Box display="flex" flexDirection="column" gap={2.5} sx={{ mt: 0.5 }}>
            <TextField label="Project Name" size="small" fullWidth required autoFocus value={formName} onChange={(e) => setFormName(e.target.value)} />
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
          </Box>
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2.5, pt: 2, gap: 0 }}>
          <Button onClick={() => setOpenEditDialog(false)} color="error" size="small" disabled={saving} sx={{ borderRadius: '8px', textTransform: 'none', fontWeight: 600 }}>
            Cancel
          </Button>
          <Button
            onClick={handleSaveEdit}
            variant="contained"
            disableElevation
            size="small"
            disabled={!formName.trim() || !formDescription.trim() || saving}
            sx={{ minWidth: 100, borderRadius: '8px', textTransform: 'none', fontWeight: 700, bgcolor: '#0073EA', '&:hover': { bgcolor: '#005bb8' } }}
          >
            Save
          </Button>
        </DialogActions>
      </Dialog>

      {saving && <CenteredSpinner />}
      {alertDialogEl}
    </ProtectedRoute>
  );
};

export default ProjectDetailPage;
