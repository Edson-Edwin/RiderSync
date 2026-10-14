import { useQueryClient } from '@tanstack/react-query';
import React, { createContext, useContext, useState, useEffect } from 'react';
import { AuthAPI, UserAPI } from '../api';

const AuthContext = createContext(null);

export const AuthProvider = ({ children }) => {
  const queryClient = useQueryClient();
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);
  const [showAuthModal, setShowAuthModal] = useState(false);

  const checkAuth = async () => {
    const token = AuthAPI.getToken();
    if (!token) {
      setLoading(false);
      if (sessionStorage.getItem('pendingJoinCode')) {
        setShowAuthModal(true);
      }
      return;
    }
    try {
      const profile = await UserAPI.getProfile();
      setUser(profile);
    } catch (err) {
      console.warn('Session expired or backend offline:', err.message);
      AuthAPI.logout();
      setUser(null);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    checkAuth();
  }, []);

  const handleLogout = () => {
    queryClient.clear();
    AuthAPI.logout();
    setUser(null);
  };

  const handleAuthSuccess = (authenticatedUser) => {
    setUser(authenticatedUser);
  };

  const value = {
    user,
    setUser,
    loading,
    showAuthModal,
    setShowAuthModal,
    handleLogout,
    handleAuthSuccess,
    checkAuth,
  };

  return (
    <AuthContext.Provider value={value}>
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = () => {
  const context = useContext(AuthContext);
  if (context === null) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
};
