import { useState } from 'react';
import { zodResolver } from '@hookform/resolvers/zod';
import { useForm } from 'react-hook-form';
import { useDispatch } from 'react-redux';
import { Navigate, useLocation, useNavigate } from 'react-router-dom';
import { useAppSelector } from '../app/hooks.js';
import { setCredentials } from '../features/auth/authSlice.js';
import { login } from '../features/auth/authService.js';
import { loginSchema } from '../features/auth/loginSchema.js';
import { Brand } from '../components/ui/Brand.jsx';
import { PrimaryButton } from '../components/ui/PrimaryButton.jsx';

function loginErrorMessage(error) {
  if (error?.code === 'INVALID_CREDENTIALS') return 'Invalid email or password';
  if (error?.code === 'INVALID_AUTH_INPUT') return 'A valid email and password are required';
  if (error?.code === 'RATE_LIMITED') return 'Too many login attempts. Please try again later.';
  if (error?.code === 'INVALID_LOGIN_RESPONSE') return 'The server returned an unexpected sign-in response.';
  return 'Unable to sign in. Please check your connection and try again.';
}

export function LoginPage() {
  const dispatch = useDispatch();
  const navigate = useNavigate();
  const location = useLocation();
  const authStatus = useAppSelector((state) => state.auth.status ?? (state.auth.accessToken ? 'authenticated' : 'anonymous'));
  const authenticated = authStatus === 'authenticated';
  const passwordChangeRequired = useAppSelector((state) => state.auth.passwordChangeRequired === true);
  const [serverError, setServerError] = useState('');
  const { register, handleSubmit, formState: { errors, isSubmitting } } = useForm({ resolver: zodResolver(loginSchema) });

  if (authenticated) return <Navigate to={passwordChangeRequired ? '/change-password' : location.state?.from?.pathname || '/dashboard'} replace />;
  if (authStatus === 'idle' || authStatus === 'restoring') return <main className="login-page"><p role="status" className="loading-state">Restoring your workspace session…</p></main>;

  async function submit(values) {
    setServerError('');
    try {
      const result = await login(values);
      dispatch(setCredentials({ accessToken: null, csrfToken: result.csrfToken, user: result.user, passwordChangeRequired: result.passwordChangeRequired }));
      navigate(result.passwordChangeRequired ? '/change-password' : location.state?.from?.pathname || '/dashboard', { replace: true });
    } catch (error) {
      setServerError(loginErrorMessage(error));
    }
  }

  return (
    <main className="login-page">
      <section className="login-panel">
        <Brand to="/login" className="brand-login" />
        <p className="eyebrow">WORKSPACE ACCESS</p>
        <h1>Welcome back</h1>
        <p className="muted">Sign in to continue to your workspace.</p>
        <form className="login-form" onSubmit={handleSubmit(submit)} noValidate>
          <label htmlFor="email">Work email</label>
          <input id="email" type="email" autoComplete="username" placeholder="you@company.com" aria-invalid={errors.email ? 'true' : 'false'} aria-describedby={errors.email ? 'email-error' : undefined} {...register('email')} />
          {errors.email && <span id="email-error" className="field-error" role="alert">{errors.email.message}</span>}
          <label htmlFor="password">Password</label>
          <input id="password" type="password" autoComplete="current-password" aria-invalid={errors.password ? 'true' : 'false'} aria-describedby={errors.password ? 'password-error' : undefined} {...register('password')} />
          {errors.password && <span id="password-error" className="field-error" role="alert">{errors.password.message}</span>}
          {serverError && <p className="form-alert" role="alert">{serverError}</p>}
          <PrimaryButton className="login-button" type="submit" disabled={isSubmitting}>{isSubmitting ? 'Signing in…' : 'Sign in'}<span aria-hidden="true">→</span></PrimaryButton>
        </form>
        <p className="login-footnote">Access is provided by your MarketPulse administrator.</p>
      </section>
      <aside className="login-aside"><div className="aside-orb" /><p className="eyebrow">SALES INTELLIGENCE, IN FOCUS</p><h2>See every signal.<br />Move with clarity.</h2><p>One focused workspace for the relationships and activity that move your business forward.</p><div className="aside-decoration"><span /><span /><span /><span /><span /></div></aside>
    </main>
  );
}
