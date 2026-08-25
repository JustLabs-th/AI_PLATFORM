'use client';

import React, { useEffect, useState } from 'react';
import {
  Alert,
  Box,
  Button,
  Card,
  CardContent,
  Chip,
  Divider,
  Stack,
  TextField,
  Typography,
} from '@mui/material';
import ContentCopyIcon from '@mui/icons-material/ContentCopy';
import MemoryIcon from '@mui/icons-material/Memory';
import SettingsEthernetIcon from '@mui/icons-material/SettingsEthernet';

interface ProjectPropertiesTabProps {
  projectKey: string;
  projectName: string;
  onOpenEdgeTab: () => void;
}

const ProjectPropertiesTab: React.FC<ProjectPropertiesTabProps> = ({
  projectKey,
  projectName,
  onOpenEdgeTab,
}) => {
  const [serverUrl, setServerUrl] = useState('/api/ai');
  const [copied, setCopied] = useState('');

  useEffect(() => {
    setServerUrl(`${window.location.origin}/api/ai`);
  }, []);

  const copy = async (label: string, value: string) => {
    await navigator.clipboard.writeText(value);
    setCopied(label);
    window.setTimeout(() => setCopied((current) => current === label ? '' : current), 1800);
  };

  const property = (label: string, value: string, helper: string) => (
    <Box>
      <Typography variant="subtitle2" fontWeight={700} mb={0.75}>{label}</Typography>
      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} alignItems={{ sm: 'flex-start' }}>
        <TextField
          value={value}
          fullWidth
          size="small"
          slotProps={{ input: { readOnly: true } }}
          sx={{ '& input': { fontFamily: 'ui-monospace, SFMono-Regular, Consolas, monospace' } }}
        />
        <Button
          variant="outlined"
          startIcon={<ContentCopyIcon />}
          onClick={() => copy(label, value)}
          sx={{ minWidth: 112, whiteSpace: 'nowrap' }}
        >
          {copied === label ? 'Copied' : 'Copy'}
        </Button>
      </Stack>
      <Typography variant="caption" color="text.secondary">{helper}</Typography>
    </Box>
  );

  return (
    <Box sx={{ maxWidth: 900 }}>
      <Stack direction="row" spacing={1.25} alignItems="center" mb={2}>
        <SettingsEthernetIcon color="primary" />
        <Box>
          <Typography variant="h6" fontWeight={700}>Project Properties</Typography>
          <Typography variant="body2" color="text.secondary">
            Configuration values required when connecting an Edge to {projectName}.
          </Typography>
        </Box>
      </Stack>

      <Alert severity="info" sx={{ mb: 2 }}>
        Copy these values into the Edge Agent UI. Edge Name, Edge Key, and API Token are unique to each registered Edge.
      </Alert>

      <Card variant="outlined" sx={{ borderRadius: 2 }}>
        <CardContent>
          <Stack spacing={2.5}>
            {property('Server URL', serverUrl, 'Edge Agent uses this HTTPS endpoint for heartbeat, deployments, and events.')}
            {property('Project Key', projectKey, 'This value must match exactly, including hyphens and letter case.')}
            <Box>
              <Typography variant="subtitle2" fontWeight={700} mb={0.75}>Recommended heartbeat interval</Typography>
              <Stack direction="row" spacing={1} alignItems="center">
                <Chip label="30 seconds" color="primary" variant="outlined" />
                <Typography variant="caption" color="text.secondary">Production default</Typography>
              </Stack>
            </Box>
          </Stack>
        </CardContent>

        <Divider />

        <CardContent>
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} justifyContent="space-between" alignItems={{ sm: 'center' }}>
            <Stack direction="row" spacing={1.25} alignItems="center">
              <MemoryIcon color="action" />
              <Box>
                <Typography fontWeight={700}>Edge-specific credentials</Typography>
                <Typography variant="body2" color="text.secondary">
                  Register or select an Edge to obtain its Edge Key, Edge Name, and one-time API Token.
                </Typography>
              </Box>
            </Stack>
            <Button variant="contained" onClick={onOpenEdgeTab} sx={{ whiteSpace: 'nowrap' }}>
              Open Edge Devices
            </Button>
          </Stack>
        </CardContent>
      </Card>

      <Alert severity="warning" sx={{ mt: 2 }}>
        API Tokens cannot be displayed again after issuance. Rotate the token from Edge Devices if it was lost or belongs to another Edge.
      </Alert>
    </Box>
  );
};

export default ProjectPropertiesTab;
