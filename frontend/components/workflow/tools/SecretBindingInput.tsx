import React from 'react';
import {
  TextField,
  InputAdornment,
  IconButton,
  Tooltip,
  Box,
  Typography,
} from '@mui/material';
import LockIcon from '@mui/icons-material/Lock';
import KeyIcon from '@mui/icons-material/Key';

interface SecretBindingInputProps {
  label: string;
  value: string;
  onChange: (val: string) => void;
  error?: string;
  placeholder?: string;
  helperText?: string;
  required?: boolean;
}

export const SecretBindingInput: React.FC<SecretBindingInputProps> = ({
  label,
  value,
  onChange,
  error,
  placeholder,
  helperText,
  required = false,
}) => {
  const isSecretBinding = value ? value.startsWith('${') && value.endsWith('}') : false;

  const toggleSecretRef = () => {
    if (isSecretBinding) {
      // Convert back to normal text
      const raw = value.slice(2, -1);
      onChange(raw);
    } else {
      // Wrap in secret reference syntax ${KEY}
      const keyName = (value || 'SECRET_KEY').toUpperCase().replace(/[^A-Z0-9_]/g, '_');
      onChange(`\${${keyName}}`);
    }
  };

  return (
    <Box sx={{ mb: 2 }}>
      <TextField
        fullWidth
        size="small"
        label={label}
        value={value || ''}
        onChange={(e) => onChange(e.target.value)}
        error={Boolean(error)}
        helperText={error || helperText || (isSecretBinding ? 'Secret binding active' : 'Direct input')}
        required={required}
        InputProps={{
          startAdornment: isSecretBinding ? (
            <InputAdornment position="start">
              <LockIcon color="primary" fontSize="small" />
            </InputAdornment>
          ) : undefined,
          endAdornment: (
            <InputAdornment position="end">
              <Tooltip title={isSecretBinding ? 'Switch to direct value' : 'Bind to environment secret ${KEY}'}>
                <IconButton onClick={toggleSecretRef} size="small" edge="end">
                  <KeyIcon color={isSecretBinding ? 'primary' : 'action'} fontSize="small" />
                </IconButton>
              </Tooltip>
            </InputAdornment>
          ),
        }}
      />
      {isSecretBinding && (
        <Typography variant="caption" color="primary" sx={{ display: 'block', mt: 0.5, fontStyle: 'italic' }}>
          🔒 Resolved securely at deployment runtime on Edge
        </Typography>
      )}
    </Box>
  );
};
