'use client';

import React from 'react';
import CropRotateIcon from '@mui/icons-material/CropRotate';
import ComingSoonTaskType from '../ComingSoonTaskType';

const ObbPage: React.FC = () => (
  <ComingSoonTaskType title="Oriented Bounding Box" icon={<CropRotateIcon sx={{ fontSize: 32 }} />} />
);

export default ObbPage;
