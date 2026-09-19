import React from 'react';
import { useAuth } from '../context/AuthContext';
export default function TestAuth() {
  const { user } = useAuth();
  return <pre>{JSON.stringify(user, null, 2)}</pre>;
}
