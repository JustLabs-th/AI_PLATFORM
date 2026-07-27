'use client';

import ProtectedRoute from '../../../components/ProtectedRoute';
import {
  useMediaQuery,
  useTheme,
  Typography,
  Box
} from '@mui/material';

const TestPage:React.FC = () =>  {
  const theme = useTheme();
  const isMobile = useMediaQuery(theme.breakpoints.down('md'));
  const isSmallMobile = useMediaQuery(theme.breakpoints.down('sm'));

  return (
    <ProtectedRoute>
         {/* Header + Add User */}
         <Box display="flex" justifyContent="space-between" alignItems="flex-start" mb={2} flexWrap="wrap" gap={1}>
          <Typography 
            variant={isSmallMobile ? "h6" : "h5"} 
            sx={{ 
              fontSize: { xs: '1.1rem', sm: '1.5rem' },
              lineHeight: 1.2,
              flex: 1,
              minWidth: { xs: '100%', sm: 'auto' }
            }}
          >
            TEST PAGE...
          </Typography>
        </Box>
    </ProtectedRoute>
  );
}

export default TestPage;