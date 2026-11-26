import { useQueryClient } from '@tanstack/react-query';
import React, { createContext, useContext, useState, useEffect, useRef } from 'react';
import { AuthAPI, UserAPI } from '../api';

const AuthContext = createContext(null);

export const AuthProvider = ({ children }) => {
  const queryClient = useQueryClient();
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);
  const [authError, setAuthError] = useState(null);
  const [authNotice, setAuthNotice] = useState('');
  const authRequest = useRef(0);
  const [showAuthModal, setShowAuthModal] = useState(false);

  const checkAuth = async () => {
    const requestId = ++authRequest.current;
    setLoading(true);
    setAuthError(null);
    const token = AuthAPI.getToken();
    if (!token) {
      setLoading(false);
      return;
    }
    try {
      const profile = await UserAPI.getProfile();
      if (requestId === authRequest.current) setUser(profile);
    } catch (err) {
      if (requestId !== authRequest.current) return;
      if ([401, 403].includes(err.status)) {
        void AuthAPI.logout();
        setUser(null);
      } else {
        setAuthError(err.message || 'Unable to verify your session. Please retry.');
      }
    } finally {
      if (requestId === authRequest.current) setLoading(false);
    }
  };

  useEffect(() => {
    void checkAuth();
    const expired = () => { ++authRequest.current; setUser(null); setLoading(false); setAuthError(null); queryClient.clear(); };
    window.addEventListener('ridersync:logout', expired);
    const external = () => { expired(); void checkAuth(); };
    window.addEventListener('ridersync:external-session', external);
    return () => {
      ++authRequest.current;
      window.removeEventListener('ridersync:logout', expired);
      window.removeEventListener('ridersync:external-session', external);
    };
  }, []);

  const handleLogout = () => {
    ++authRequest.current;
    setLoading(false);
    setAuthError(null);
    queryClient.clear();
    AuthAPI.logout();
    setUser(null);
  };

  const handleAuthSuccess = (authenticatedUser) => {
    ++authRequest.current;
    if (user?.id !== authenticatedUser?.id) queryClient.clear();
    setLoading(false);
    setAuthError(null);
    setAuthNotice('');
    setUser(authenticatedUser);
  };

  const value = {
    user,
    setUser,
    loading,
    authError,
    authNotice,
    setAuthNotice,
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
