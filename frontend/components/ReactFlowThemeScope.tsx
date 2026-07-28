'use client';

import type { ReactNode } from 'react';
import { alpha, Box, type SxProps, type Theme, useTheme } from '@mui/material';

interface ReactFlowThemeScopeProps {
  children: ReactNode;
  sx?: SxProps<Theme>;
}

export function ReactFlowThemeScope({ children, sx }: ReactFlowThemeScopeProps) {
  const theme = useTheme();
  const isDark = theme.palette.mode === 'dark';

  return (
    <Box
      sx={[
        {
          width: '100%',
          height: '100%',
          '& .react-flow__controls': {
            overflow: 'hidden',
            border: '1px solid',
            borderColor: 'divider',
            borderRadius: 1,
            boxShadow: theme.shadows[4],
          },
          '& .react-flow__controls-button': {
            width: 30,
            height: 30,
            color: 'text.primary',
            bgcolor: 'background.paper',
            border: 0,
            borderBottom: '1px solid',
            borderBottomColor: 'divider',
            transition: theme.transitions.create(['background-color', 'color']),
            '&:last-of-type': { borderBottom: 0 },
            '&:hover': {
              color: 'primary.main',
              bgcolor: 'action.hover',
            },
            '& svg': {
              fill: 'currentColor',
            },
          },
          '& .react-flow__minimap': {
            overflow: 'hidden',
            bgcolor: 'background.paper',
            border: '1px solid',
            borderColor: 'divider',
            borderRadius: 1,
            boxShadow: theme.shadows[4],
          },
          '& .react-flow__minimap-mask': {
            fill: alpha(theme.palette.background.default, isDark ? 0.72 : 0.58),
          },
          '& .react-flow__minimap-node': {
            fill: isDark ? theme.palette.grey[600] : theme.palette.grey[400],
            stroke: theme.palette.divider,
          },
        },
        ...(Array.isArray(sx) ? sx : [sx]),
      ]}
    >
      {children}
    </Box>
  );
}
