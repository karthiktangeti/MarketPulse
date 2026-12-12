import { useEffect } from 'react';
import { useDispatch } from 'react-redux';
import { restoreSession } from './authThunks.js';

export function AuthSessionInitializer() {
  const dispatch = useDispatch();
  useEffect(() => { dispatch(restoreSession()); }, [dispatch]);
  return null;
}
