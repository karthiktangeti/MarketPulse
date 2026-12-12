import { Navigate, Outlet, useLocation } from 'react-router-dom';
import { useAppSelector } from '../../app/hooks.js';
import { useDispatch } from 'react-redux';
import { restoreSession } from './authThunks.js';

export function ProtectedRoute() {
  const accessToken = useAppSelector((state) => state.auth.accessToken);
  const status = useAppSelector((state) => state.auth.status ?? (state.auth.accessToken ? 'authenticated' : 'anonymous'));
  const passwordChangeRequired = useAppSelector((state) => state.auth.passwordChangeRequired === true);
  const dispatch = useDispatch();
  const location = useLocation();
  if (status === 'idle' || status === 'restoring') return <section className="page-content"><p role="status" className="loading-state">Restoring your workspace session…</p></section>;
  if (status === 'error') return <section className="page-content"><div role="alert" className="company-alert"><p>Your session could not be checked. Check your connection and retry.</p><button type="button" className="secondary-button" onClick={() => dispatch(restoreSession())}>Retry session check</button></div></section>;
  if (status !== 'authenticated' && !accessToken) return <Navigate to="/login" replace state={{ from: location }} />;
  if (passwordChangeRequired && location.pathname !== '/change-password') return <Navigate to="/change-password" replace />;
  if (!passwordChangeRequired && location.pathname === '/change-password') return <Navigate to="/dashboard" replace />;
  return <Outlet />;
}
