import { useState } from 'react';
import { zodResolver } from '@hookform/resolvers/zod';
import { useForm } from 'react-hook-form';
import { useDispatch, useSelector } from 'react-redux';
import { useNavigate } from 'react-router-dom';
import { clearCredentials } from './authSlice.js';
import { changePassword, logout } from './authService.js';
import { passwordChangeSchema } from './passwordChangeSchema.js';
import { Brand } from '../../components/ui/Brand.jsx';
import { PrimaryButton } from '../../components/ui/PrimaryButton.jsx';

function messageFor(error) {
  if (error?.code === 'CURRENT_PASSWORD_INVALID') return 'The current or temporary password is incorrect.';
  if (error?.code === 'INVALID_INPUT') return 'Check the password requirements and try again.';
  return 'The password could not be changed. Check your connection and try again.';
}

export function PasswordChangePage() {
  const dispatch = useDispatch();
  const navigate = useNavigate();
  const user = useSelector((state) => state.auth.user);
  const [serverError, setServerError] = useState('');
  const [logoutError, setLogoutError] = useState('');
  const { register, handleSubmit, reset, formState: { errors, isSubmitting } } = useForm({ resolver: zodResolver(passwordChangeSchema) });

  async function submit(values) {
    setServerError('');
    try {
      await changePassword({ currentPassword: values.currentPassword, newPassword: values.newPassword });
      dispatch(clearCredentials());
      navigate('/login', { replace: true });
    } catch (error) {
      if (error?.status === 401) {
        dispatch(clearCredentials());
        navigate('/login', { replace: true });
        return;
      }
      setServerError(messageFor(error));
    } finally {
      reset({ currentPassword: '', newPassword: '', confirmPassword: '' });
    }
  }

  async function signOut() {
    setLogoutError('');
    try {
      await logout();
      dispatch(clearCredentials());
      navigate('/login', { replace: true });
    } catch (error) {
      if (error?.status === 401) {
        dispatch(clearCredentials());
        navigate('/login', { replace: true });
      } else setLogoutError('Could not safely end the session. Check your connection and try again.');
    }
  }

  return (
    <main className="login-page password-change-page">
      <section className="login-panel">
        <Brand to="/change-password" className="brand-login" />
        <p className="eyebrow">ACCOUNT SECURITY</p>
        <h1>Change your password</h1>
        <p className="muted">{user?.firstName ? `Hi ${user.firstName}, ` : ''}set a new password to continue to MarketPulse. You will need to sign in again after it is changed.</p>
        <form className="login-form" onSubmit={handleSubmit(submit)} noValidate>
          <label htmlFor="currentPassword">Temporary or current password</label>
          <input id="currentPassword" type="password" autoComplete="current-password" aria-invalid={Boolean(errors.currentPassword)} aria-describedby={errors.currentPassword ? 'currentPassword-error' : undefined} {...register('currentPassword')} />
          {errors.currentPassword && <span id="currentPassword-error" className="field-error" role="alert">{errors.currentPassword.message}</span>}
          <label htmlFor="newPassword">New password</label>
          <input id="newPassword" type="password" autoComplete="new-password" aria-invalid={Boolean(errors.newPassword)} aria-describedby={errors.newPassword ? 'newPassword-error' : undefined} {...register('newPassword')} />
          {errors.newPassword && <span id="newPassword-error" className="field-error" role="alert">{errors.newPassword.message}</span>}
          <label htmlFor="confirmPassword">Confirm new password</label>
          <input id="confirmPassword" type="password" autoComplete="new-password" aria-invalid={Boolean(errors.confirmPassword)} aria-describedby={errors.confirmPassword ? 'confirmPassword-error' : undefined} {...register('confirmPassword')} />
          {errors.confirmPassword && <span id="confirmPassword-error" className="field-error" role="alert">{errors.confirmPassword.message}</span>}
          {serverError && <p className="form-alert" role="alert">{serverError}</p>}
          <PrimaryButton className="login-button" type="submit" disabled={isSubmitting}>{isSubmitting ? 'Changing password…' : 'Change password'}</PrimaryButton>
        </form>
        <button type="button" className="text-button" onClick={signOut}>Sign out</button>
        {logoutError && <p role="alert" className="form-alert">{logoutError}</p>}
      </section>
      <aside className="login-aside"><div className="aside-orb" /><p className="eyebrow">SECURE WORKSPACE ACCESS</p><h2>One quick step.<br />Then you are in.</h2><p>Your new password is checked securely by MarketPulse. It is not saved in browser storage.</p></aside>
    </main>
  );
}
