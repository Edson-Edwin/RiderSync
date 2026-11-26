import React from 'react';
import { renderHook, act, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { beforeEach, expect, it, vi } from 'vitest';
import { AuthProvider, useAuth } from '../context/AuthContext';
import { AuthAPI, UserAPI } from '../api';

vi.mock('../api', () => ({ AuthAPI: { getToken: vi.fn(), logout: vi.fn() }, UserAPI: { getProfile: vi.fn() } }));
const wrapper = ({ children }) => <QueryClientProvider client={new QueryClient()}><AuthProvider>{children}</AuthProvider></QueryClientProvider>;
beforeEach(() => { vi.clearAllMocks(); AuthAPI.getToken.mockReturnValue('saved-token'); });

it('keeps a saved session when the profile service fails', async () => {
  UserAPI.getProfile.mockRejectedValue({ status: 503, message: 'Service unavailable' });
  const { result } = renderHook(useAuth, { wrapper });
  await waitFor(() => expect(result.current.loading).toBe(false));
  expect(result.current.authError).toBe('Service unavailable');
  expect(AuthAPI.logout).not.toHaveBeenCalled();
});

it('ignores a pending profile response after logout', async () => {
  let finish;
  UserAPI.getProfile.mockImplementation(() => new Promise(resolve => { finish = resolve; }));
  const { result } = renderHook(useAuth, { wrapper });
  act(() => result.current.handleLogout());
  await act(async () => { finish({ id: 'old-user' }); });
  expect(result.current.user).toBeNull();
  expect(result.current.loading).toBe(false);
});

it('clears private query data when a different account signs in and ignores the previous profile read', async () => {
  const client = new QueryClient();
  const withClient = ({ children }) => <QueryClientProvider client={client}><AuthProvider>{children}</AuthProvider></QueryClientProvider>;
  let finish;
  UserAPI.getProfile.mockImplementation(() => new Promise(resolve => { finish = resolve; }));
  const { result } = renderHook(useAuth, { wrapper: withClient });
  client.setQueryData(['rent', 'owner', 'dashboard'], { businessName: 'Previous private agency' });
  act(() => result.current.handleAuthSuccess({ id: 'new-owner', full_name: 'New Owner' }));
  await act(async () => finish({ id: 'old-owner' }));
  expect(result.current.user.id).toBe('new-owner');
  expect(client.getQueryData(['rent', 'owner', 'dashboard'])).toBeUndefined();
});

it('drops private data and the old profile on a session change from another tab', async () => {
  const client = new QueryClient();
  const withClient = ({children}) => <QueryClientProvider client={client}><AuthProvider>{children}</AuthProvider></QueryClientProvider>;
  UserAPI.getProfile.mockResolvedValue({id:'old'});
  const {result} = renderHook(useAuth, {wrapper:withClient});
  await waitFor(() => expect(result.current.user?.id).toBe('old'));
  client.setQueryData(['private'], 'only for old');
  AuthAPI.getToken.mockReturnValue(null);
  act(() => window.dispatchEvent(new Event('ridersync:external-session')));
  expect(result.current.user).toBeNull();
  expect(client.getQueryData(['private'])).toBeUndefined();
});
