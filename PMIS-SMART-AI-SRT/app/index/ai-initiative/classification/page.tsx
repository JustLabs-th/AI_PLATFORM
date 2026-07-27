'use client';

import React from 'react';
import CategoryIcon from '@mui/icons-material/Category';
import ComingSoonTaskType from '../ComingSoonTaskType';

const ClassificationPage: React.FC = () => (
  <ComingSoonTaskType title="Classification" icon={<CategoryIcon sx={{ fontSize: 32 }} />} />
);

export default ClassificationPage;
