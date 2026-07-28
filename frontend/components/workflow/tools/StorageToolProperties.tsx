'use client';

import React from 'react';
import { Alert, Stack, TextField } from '@mui/material';
import { ToolPropertyEditorProps } from './types';
import { SecretBindingInput } from './SecretBindingInput';

export const StorageToolProperties: React.FC<ToolPropertyEditorProps> = ({
  config,
  onChange,
  errors,
}) => {
  const safeConfig = config || {};
  const safeErrors = errors || {};

  const setField = (field: string, value: any) => {
    onChange({
      ...safeConfig,
      [field]: value,
    });
  };

  return (
    <Stack gap={2} sx={{ pt: 0.5 }}>
      <Alert severity="info">
        Upload or download image artifacts, defect cropped images, and report files to S3 or local MinIO storage.
      </Alert>

      <TextField
        size="small"
        label="Storage Bucket Name"
        value={safeConfig.bucket || ''}
        onChange={(e) => setField('bucket', e.target.value)}
        error={Boolean(safeErrors.bucket)}
        placeholder="defect-inspection-images"
        helperText="Target S3 / MinIO bucket"
      />

      <TextField
        size="small"
        label="Endpoint URL (Optional)"
        value={safeConfig.endpoint_url || ''}
        onChange={(e) => setField('endpoint_url', e.target.value)}
        placeholder="http://minio.local:9000"
        helperText="Leave empty for standard AWS S3, or specify for local MinIO / Ceph"
      />

      <SecretBindingInput
        label="Access Key ID"
        value={safeConfig.access_key || ''}
        onChange={(val) => setField('access_key', val)}
        placeholder="${AWS_ACCESS_KEY_ID}"
        helperText="Storage credentials secret binding"
      />

      <SecretBindingInput
        label="Secret Access Key"
        value={safeConfig.secret_key || ''}
        onChange={(val) => setField('secret_key', val)}
        placeholder="${AWS_SECRET_ACCESS_KEY}"
        helperText="Storage credentials secret binding"
      />
    </Stack>
  );
};
