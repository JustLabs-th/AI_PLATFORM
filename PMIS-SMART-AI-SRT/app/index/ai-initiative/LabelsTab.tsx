'use client';

import React, { useEffect, useState } from 'react';
import { useAlertDialog } from '@/components/AlertDialog';
import { aiFetch } from '@/lib/aiAuth';
import { ColorSwatchInput } from '@/components/ColorSwatchInput';
import {
  Box,
  Typography,
  Button,
  IconButton,
  Dialog,
  DialogTitle,
  DialogContent,
  DialogActions,
  TextField,
  useTheme,
} from '@mui/material';
import { CenteredSpinner } from '@/components/CenteredSpinner';
import AddIcon from '@mui/icons-material/Add';
import DeleteIcon from '@mui/icons-material/Delete';
import EditIcon from '@mui/icons-material/Edit';

interface Label {
  id: string;
  project_id: string;
  name: string;
  color?: string;
  created_at: string;
}

const DEFAULT_COLOR = '#3B82F6';

interface LabelsTabProps {
  projectKey: string;
}

const LabelsTab: React.FC<LabelsTabProps> = ({ projectKey }) => {
  const theme = useTheme();
  const { showAlert, showConfirm, dialog: alertDialogEl } = useAlertDialog();

  const [labels, setLabels] = useState<Label[]>([]);
  const [loading, setLoading] = useState(true);

  const [openDialog, setOpenDialog] = useState(false);
  const [editingLabel, setEditingLabel] = useState<Label | null>(null);
  const [formName, setFormName] = useState('');
  const [formColor, setFormColor] = useState(DEFAULT_COLOR);
  const [saving, setSaving] = useState(false);

  const fetchLabels = async () => {
    try {
      setLoading(true);
      const res = await aiFetch(`/projects/${projectKey}/labels`);
      const body = await res.json();
      if (!res.ok) throw new Error(body?.detail || body?.title || 'Failed to load labels');
      setLabels(body.data || []);
    } catch (error: any) {
      console.error('Fetch labels error:', error);
      await showAlert(error?.message || 'Failed to load labels.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchLabels();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectKey]);

  const handleOpenCreate = () => {
    setEditingLabel(null);
    setFormName('');
    setFormColor(DEFAULT_COLOR);
    setOpenDialog(true);
  };

  const handleOpenEdit = (label: Label) => {
    setEditingLabel(label);
    setFormName(label.name);
    setFormColor(label.color || DEFAULT_COLOR);
    setOpenDialog(true);
  };

  const handleSave = async () => {
    if (!formName.trim()) return;
    setSaving(true);
    try {
      const res = editingLabel
        ? await aiFetch(`/projects/${projectKey}/labels/${editingLabel.id}`, {
            method: 'PATCH',
            body: { name: formName.trim(), color: formColor },
          })
        : await aiFetch(`/projects/${projectKey}/labels`, {
            method: 'POST',
            body: { name: formName.trim(), color: formColor },
          });
      const body = await res.json();
      if (!res.ok) throw new Error(body?.detail || body?.title || 'Failed to save label');
      if (editingLabel) {
        setLabels((prev) => prev.map((l) => (l.id === editingLabel.id ? (body.data as Label) : l)));
      } else {
        setLabels((prev) => [...prev, body.data as Label]);
      }
      setOpenDialog(false);
    } catch (error: any) {
      console.error('Save label error:', error);
      await showAlert(error?.message || 'Failed to save label.');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (label: Label) => {
    if (
      !(await showConfirm(
        `Delete label "${label.name}"? Existing annotations that used it are not automatically cleaned up or reassigned. This cannot be undone.`
      ))
    )
      return;
    try {
      const res = await aiFetch(`/projects/${projectKey}/labels/${label.id}`, { method: 'DELETE' });
      if (!res.ok && res.status !== 204) {
        const body = await res.json().catch(() => null);
        throw new Error(body?.detail || body?.title || 'Delete failed');
      }
      setLabels((prev) => prev.filter((l) => l.id !== label.id));
    } catch (error: any) {
      console.error('Delete label error:', error);
      await showAlert(error?.message || 'Failed to delete label.');
    }
  };

  return (
    <Box>
      <Box display="flex" justifyContent="space-between" alignItems="center" mb={2}>
        <Typography fontWeight={700} sx={{ fontSize: '0.95rem' }}>
          Labels
        </Typography>
        <Button
          variant="contained"
          size="small"
          startIcon={<AddIcon sx={{ fontSize: '1rem' }} />}
          onClick={handleOpenCreate}
          sx={{ borderRadius: 1.5, textTransform: 'none', fontWeight: 600, fontSize: '0.8rem', boxShadow: 'none', '&:hover': { boxShadow: 'none' } }}
        >
          New Label
        </Button>
      </Box>

      {loading ? (
        <CenteredSpinner size={28} />
      ) : labels.length === 0 ? (
        <Typography color="text.secondary" sx={{ fontSize: '0.85rem', py: 4, textAlign: 'center' }}>
          No labels yet — create your first annotation class.
        </Typography>
      ) : (
        <Box display="flex" flexDirection="column" gap={1}>
          {labels.map((label) => (
            <Box
              key={label.id}
              display="flex"
              alignItems="center"
              gap={1.5}
              sx={{
                p: 1.25,
                px: 1.75,
                borderRadius: 1.5,
                border: '1px solid',
                borderColor: theme.palette.divider,
              }}
            >
              <Box sx={{ width: 16, height: 16, borderRadius: '50%', bgcolor: label.color || DEFAULT_COLOR, flexShrink: 0 }} />
              <Typography sx={{ fontSize: '0.85rem', fontWeight: 600, flex: 1 }}>{label.name}</Typography>
              <IconButton size="small" onClick={() => handleOpenEdit(label)}>
                <EditIcon sx={{ fontSize: '1rem' }} />
              </IconButton>
              <IconButton size="small" color="error" onClick={() => handleDelete(label)}>
                <DeleteIcon sx={{ fontSize: '1rem' }} />
              </IconButton>
            </Box>
          ))}
        </Box>
      )}

      <Dialog
        open={openDialog}
        onClose={() => !saving && setOpenDialog(false)}
        maxWidth="xs"
        fullWidth
        PaperProps={{ sx: { borderRadius: '5px', border: '1px solid', borderColor: 'divider', backgroundImage: 'none' } }}
      >
        <DialogTitle sx={{ pb: 0.5, pt: 3, px: 3 }}>
          <Typography component="div" variant="h6" fontWeight={800} sx={{ fontSize: '1.15rem' }}>
            {editingLabel ? 'Edit Label' : 'New Label'}
          </Typography>
        </DialogTitle>
        <DialogContent sx={{ px: 3, '& .MuiOutlinedInput-root': { borderRadius: '10px' } }}>
          <Box display="flex" flexDirection="column" gap={2.5} sx={{ mt: 0.5 }}>
            <TextField label="Name" size="small" fullWidth required autoFocus value={formName} onChange={(e) => setFormName(e.target.value)} />
            <ColorSwatchInput label="Color" value={formColor} onChange={setFormColor} />
          </Box>
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2.5, pt: 1, gap: 1 }}>
          <Button onClick={() => setOpenDialog(false)} color="error" variant="outlined" size="small" disabled={saving} sx={{ borderRadius: '8px', textTransform: 'none', fontWeight: 600 }}>
            Cancel
          </Button>
          <Button
            onClick={handleSave}
            variant="contained"
            size="small"
            disabled={!formName.trim() || saving}
            sx={{ borderRadius: '8px', textTransform: 'none', fontWeight: 600, boxShadow: 'none', '&:hover': { boxShadow: 'none' } }}
          >
            {editingLabel ? 'Save' : 'Create'}
          </Button>
        </DialogActions>
      </Dialog>

      {saving && <CenteredSpinner />}
      {alertDialogEl}
    </Box>
  );
};

export default LabelsTab;
