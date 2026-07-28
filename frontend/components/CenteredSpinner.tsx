'use client';

import React from 'react';
import { Box, CircularProgress } from '@mui/material';

// Floats a spinner in the exact center of the viewport (position: fixed),
// regardless of where it's rendered in the tree — used across
// /index/ai-initiative so every loading state (page content, dialogs,
// per-card fetches) lands in the same visual spot instead of wherever its
// local container happens to be. pointerEvents: "none" so it never blocks
// clicks on whatever's underneath.
export function CenteredSpinner({ size = 32 }: { size?: number }) {
  return (
    <Box
      sx={{
        position: 'fixed',
        inset: 0,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        zIndex: (theme) => theme.zIndex.modal + 1,
        pointerEvents: 'none',
      }}
    >
      <CircularProgress size={size} />
    </Box>
  );
}
