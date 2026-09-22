'use client';

import React, { useCallback, useEffect, useState } from 'react';
import {
  Alert,
  Box,
  Button,
  Card,
  CardContent,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  IconButton,
  MenuItem,
  Stack,
  TextField,
  Typography,
} from '@mui/material';
import AddIcon from '@mui/icons-material/Add';
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutline';
import GroupOutlinedIcon from '@mui/icons-material/GroupOutlined';
import RefreshIcon from '@mui/icons-material/Refresh';
import { useAlertDialog } from '@/components/AlertDialog';
import { CenteredSpinner } from '@/components/CenteredSpinner';
import {
  projectMembersApi,
  ProjectMembersApiError,
  type ProjectMember,
  type ProjectRole,
} from '@/lib/projectMembersApi';

interface ProjectMembersTabProps {
  projectKey: string;
  visible: boolean;
}

const errorMessage = (err: unknown, fallback: string) =>
  err instanceof ProjectMembersApiError || err instanceof Error ? err.message : fallback;

const ProjectMembersTab: React.FC<ProjectMembersTabProps> = ({ projectKey, visible }) => {
  const { showAlert, showConfirm, dialog } = useAlertDialog();
  const [members, setMembers] = useState<ProjectMember[]>([]);
  const [loading, setLoading] = useState(false);
  const [busyUserId, setBusyUserId] = useState('');
  const [error, setError] = useState('');
  const [addOpen, setAddOpen] = useState(false);
  const [employeeId, setEmployeeId] = useState('');
  const [role, setRole] = useState<ProjectRole>('member');
  const [adding, setAdding] = useState(false);

  const loadMembers = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      setMembers(await projectMembersApi.list(projectKey));
    } catch (err) {
      setError(errorMessage(err, 'Failed to load project members.'));
    } finally {
      setLoading(false);
    }
  }, [projectKey]);

  useEffect(() => {
    if (visible) void loadMembers();
  }, [visible, loadMembers]);

  const addMember = async () => {
    const normalizedEmployeeId = employeeId.trim();
    if (!normalizedEmployeeId) return;
    setAdding(true);
    try {
      await projectMembersApi.add(projectKey, { employeeId: normalizedEmployeeId, role });
      setAddOpen(false);
      setEmployeeId('');
      setRole('member');
      await loadMembers();
    } catch (err) {
      await showAlert(errorMessage(err, 'Failed to add project member.'));
    } finally {
      setAdding(false);
    }
  };

  const updateRole = async (member: ProjectMember, nextRole: ProjectRole) => {
    if (member.role === nextRole) return;
    setBusyUserId(member.user_id);
    try {
      await projectMembersApi.updateRole(projectKey, member.user_id, nextRole);
      await loadMembers();
    } catch (err) {
      await showAlert(errorMessage(err, 'Failed to update member role.'));
    } finally {
      setBusyUserId('');
    }
  };

  const removeMember = async (member: ProjectMember) => {
    const label = member.user_name || member.employee_id || member.user_id;
    if (!(await showConfirm(`Remove ${label} from this project?`))) return;
    setBusyUserId(member.user_id);
    try {
      await projectMembersApi.remove(projectKey, member.user_id);
      await loadMembers();
    } catch (err) {
      await showAlert(errorMessage(err, 'Failed to remove project member.'));
    } finally {
      setBusyUserId('');
    }
  };

  return (
    <Box sx={{ maxWidth: 1000 }}>
      <Stack direction={{ xs: 'column', sm: 'row' }} justifyContent="space-between" spacing={1.5} mb={2}>
        <Stack direction="row" spacing={1.25} alignItems="center">
          <GroupOutlinedIcon color="primary" />
          <Box>
            <Typography variant="h6" fontWeight={700}>Project Members</Typography>
            <Typography variant="body2" color="text.secondary">
              Control who can access this project and who can manage its settings.
            </Typography>
          </Box>
        </Stack>
        <Stack direction="row" spacing={1}>
          <IconButton aria-label="Refresh members" onClick={() => void loadMembers()} disabled={loading}>
            <RefreshIcon />
          </IconButton>
          <Button variant="contained" startIcon={<AddIcon />} onClick={() => setAddOpen(true)}>
            Add member
          </Button>
        </Stack>
      </Stack>

      <Alert severity="info" sx={{ mb: 2 }}>
        Owners can manage project members and settings. Members can use project resources but cannot change access.
      </Alert>
      {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}

      {!loading && members.length === 0 ? (
        <Card variant="outlined" sx={{ borderRadius: 2 }}>
          <CardContent><Typography color="text.secondary">No project members found.</Typography></CardContent>
        </Card>
      ) : (
        <Stack spacing={1}>
          {members.map((member) => (
            <Card key={member.user_id} variant="outlined" sx={{ borderRadius: 2 }}>
              <CardContent sx={{ py: 1.5, '&:last-child': { pb: 1.5 } }}>
                <Stack direction={{ xs: 'column', sm: 'row' }} alignItems={{ sm: 'center' }} spacing={2}>
                  <Box sx={{ flex: 1, minWidth: 0 }}>
                    <Typography fontWeight={700} noWrap>{member.user_name || 'Unknown user'}</Typography>
                    <Typography variant="body2" color="text.secondary" noWrap>
                      Employee ID: {member.employee_id || '—'}
                    </Typography>
                  </Box>
                  <Chip size="small" label={member.role === 'owner' ? 'Project owner' : 'Member'} color={member.role === 'owner' ? 'primary' : 'default'} variant="outlined" />
                  <TextField
                    select
                    size="small"
                    label="Role"
                    value={member.role}
                    disabled={busyUserId === member.user_id}
                    onChange={(event) => void updateRole(member, event.target.value as ProjectRole)}
                    sx={{ width: 130 }}
                  >
                    <MenuItem value="owner">Owner</MenuItem>
                    <MenuItem value="member">Member</MenuItem>
                  </TextField>
                  <IconButton
                    aria-label={`Remove ${member.user_name || member.employee_id || 'member'}`}
                    color="error"
                    disabled={busyUserId === member.user_id}
                    onClick={() => void removeMember(member)}
                  >
                    <DeleteOutlineIcon />
                  </IconButton>
                </Stack>
              </CardContent>
            </Card>
          ))}
        </Stack>
      )}

      {loading && <CenteredSpinner />}
      <Dialog open={addOpen} onClose={() => !adding && setAddOpen(false)} fullWidth maxWidth="xs">
        <DialogTitle>Add project member</DialogTitle>
        <DialogContent>
          <Stack spacing={2} sx={{ pt: 1 }}>
            <TextField
              autoFocus
              required
              fullWidth
              label="Employee ID"
              value={employeeId}
              onChange={(event) => setEmployeeId(event.target.value)}
              onKeyDown={(event) => { if (event.key === 'Enter') void addMember(); }}
              helperText="The employee must already have an active TIANYAN account."
            />
            <TextField select fullWidth label="Role" value={role} onChange={(event) => setRole(event.target.value as ProjectRole)}>
              <MenuItem value="member">Member</MenuItem>
              <MenuItem value="owner">Owner</MenuItem>
            </TextField>
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button color="inherit" onClick={() => setAddOpen(false)} disabled={adding}>Cancel</Button>
          <Button variant="contained" onClick={() => void addMember()} disabled={adding || !employeeId.trim()}>Add member</Button>
        </DialogActions>
      </Dialog>
      {dialog}
    </Box>
  );
};

export default ProjectMembersTab;
