'use client';

import { Container, Box } from '@mui/material';
import React from 'react';

interface AuthLayoutProps {
  children: React.ReactNode;
  isLoginPage?: boolean; 
}

const AuthLayout: React.FC<AuthLayoutProps> = ({ children, isLoginPage = false }) => {
  if (isLoginPage) {
    return <>{children}</>;
  }
  return (
    <Container maxWidth="sm">
      <Box sx={{ 
        mt: 8, 
        p: 4, 
        boxShadow: "none",   
        borderRadius: 0,    
        bgcolor: 'background.paper'
      }}>
        {children}
      </Box>
    </Container>
  );
}

export default AuthLayout;