'use client';

import React from 'react';
import { Alert, Stack, TextField } from '@mui/material';
import { ToolPropertyEditorProps } from './types';
import { SecretBindingInput } from './SecretBindingInput';

export const MqttToolProperties: React.FC<ToolPropertyEditorProps> = ({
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
        Connect to an industrial MQTT broker for publishing telemetry or receiving trigger messages.
      </Alert>

      <TextField
        size="small"
        label="Broker URL"
        required
        value={safeConfig.broker_url || ''}
        onChange={(e) => setField('broker_url', e.target.value)}
        error={Boolean(safeErrors.broker_url)}
        helperText={safeErrors.broker_url || 'Host address or hostname (e.g. broker.emqx.io or 192.168.1.50)'}
        placeholder="mqtt.local"
      />

      <TextField
        size="small"
        label="Port"
        type="number"
        value={safeConfig.port ?? 1883}
        onChange={(e) => setField('port', Number(e.target.value) || 1883)}
        inputProps={{ min: 1, max: 65535 }}
        helperText="Standard MQTT: 1883, TLS/SSL: 8883"
      />

      <SecretBindingInput
        label="Username"
        value={safeConfig.username || ''}
        onChange={(val) => setField('username', val)}
        placeholder="mqtt_user or ${MQTT_USER}"
      />

      <SecretBindingInput
        label="Password"
        value={safeConfig.password || ''}
        onChange={(val) => setField('password', val)}
        placeholder="${MQTT_PASSWORD}"
        helperText="Secret binding recommended"
      />

      <TextField
        size="small"
        label="Default Topic Prefix"
        value={safeConfig.topic || ''}
        onChange={(e) => setField('topic', e.target.value)}
        placeholder="factory/line-1/inspection"
        helperText="Optional namespace prefix for MQTT topics"
      />
    </Stack>
  );
};
