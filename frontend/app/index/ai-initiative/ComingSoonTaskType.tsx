'use client';

import React from 'react';
import { Box, Typography } from '@mui/material';
import ProtectedRoute from '../../../components/ProtectedRoute';

interface ComingSoonTaskTypeProps {
  title: string;
  icon: React.ReactNode;
}

// Object Detection is the only task type the AI Service API currently
// models projects around (see app/index/ai-initiative/page.tsx) — Pose
// Estimation / Classification / OBB are new sidebar entries with nowhere
// to route real project data yet, so this is an honest "not available yet"
// placeholder rather than pretending these list/filter real projects.
const ComingSoonTaskType: React.FC<ComingSoonTaskTypeProps> = ({ title, icon }) => {
  return (
    <ProtectedRoute>
      <Typography
        variant="h5"
        fontWeight={800}
        sx={{ fontSize: { xs: '1.15rem', sm: '1.4rem' }, lineHeight: 1.2, letterSpacing: '0.01em', mb: 2.5 }}
      >
        {title}
      </Typography>

      <Box
        sx={{
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'center',
          minHeight: 'calc(90vh - 64px)',
          textAlign: 'center',
        }}
      >
        <Box
          sx={{
            width: 72,
            height: 72,
            borderRadius: 4,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            border: '1px solid',
            borderColor: 'divider',
            mb: 2,
            color: 'text.secondary',
          }}
        >
          {icon}
        </Box>
        <Typography variant="h6" fontWeight={700} sx={{ mb: 0.5 }}>
          {title} — Coming Soon
        </Typography>
        <Typography color="text.secondary" sx={{ fontSize: '0.85rem', maxWidth: 360 }}>
          This project type isn&apos;t available yet. Object Detection projects can be managed today under AI Project Manage.
        </Typography>
      </Box>
    </ProtectedRoute>
  );
};

export default ComingSoonTaskType;
