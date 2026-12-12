import { useEffect, useState } from 'react';
import { zodResolver } from '@hookform/resolvers/zod';
import { useForm } from 'react-hook-form';
import { useNavigate } from 'react-router-dom';
import { useAppDispatch, useAppSelector } from '../../app/hooks.js';
import { clearCredentials } from '../auth/authSlice.js';
import { ROLES } from '../companies/roles.js';
import { fetchUsers } from './usersSlice.js';
import { usersService } from './usersService.js';
import { UserForm } from './UserForm.jsx';
import { changeUserRoleSchema, resetUserPasswordSchema } from './userSchema.js';

const PAGE_LIMIT = 25;
const emptyPagination = { page: 1, limit: PAGE_LIMIT, totalItems: 0, totalPages: 0 };

function safeMessage(error) {
  if (error?.code === 'EMAIL_ALREADY_EXISTS') return 'A user with this email already exists.';
  if (error?.code === 'LAST_ACTIVE_ADMIN') return 'At least one active Admin must remain.';
  if (error?.code === 'SELF_ROLE_CHANGE_FORBIDDEN') return 'You cannot change your own Admin role.';
  if (error?.code === 'SELF_DEACTIVATION_FORBIDDEN') return 'You cannot deactivate your own account.';
  if (error?.code === 'INVALID_INPUT') return 'Check the submitted values and try again.';
  return error?.message || 'The request could not be completed. Please try again.';
}

export function UsersPage() {
  const sessionGeneration = useAppSelector((state) => state.users.sessionGeneration);
  return <UsersPageSession key={sessionGeneration} />;
}

function UsersPageSession() {
  const dispatch = useAppDispatch();
  const navigate = useNavigate();
  const currentUser = useAppSelector((state) => state.auth.user);
  const { items, pagination, status, error } = useAppSelector((state) => state.users);
  const [filters, setFilters] = useState({ page: 1, limit: PAGE_LIMIT, search: '', role: '', status: '' });
  const [searchInput, setSearchInput] = useState('');
  const [panel, setPanel] = useState(null);
  const [success, setSuccess] = useState('');
  const [operationError, setOperationError] = useState('');
  const [busy, setBusy] = useState(false);
  const [busyUserId, setBusyUserId] = useState(null);

  useEffect(() => { void dispatch(fetchUsers(filters)); }, [dispatch, filters]);

  function setFilter(field, value) { setFilters((current) => ({ ...current, [field]: value, page: field === 'page' ? value : 1 })); }
  function submitSearch(event) {
    event.preventDefault();
    setFilters((current) => ({ ...current, search: searchInput.trim(), page: 1 }));
  }
  function clearFilters() {
    setSearchInput('');
    setFilters({ page: 1, limit: PAGE_LIMIT, search: '', role: '', status: '' });
  }
  function openPanel(next) {
    setOperationError('');
    setSuccess('');
    setPanel(next);
  }

  async function refresh() { await dispatch(fetchUsers(filters)); }

  async function mutate(operation, message, { userId = null, signOutAfter = false } = {}) {
    setBusy(true);
    setBusyUserId(userId);
    setOperationError('');
    setSuccess('');
    try {
      await operation();
      setPanel(null);
      if (signOutAfter) {
        dispatch(clearCredentials());
        navigate('/login', { replace: true });
        return;
      }
      setSuccess(message);
      void dispatch(fetchUsers(filters));
    } catch (error) {
      setOperationError(safeMessage(error));
    } finally {
      setBusy(false);
      setBusyUserId(null);
    }
  }

  function submitUser(payload) {
    return mutate(
      () => panel.type === 'create' ? usersService.create(payload) : usersService.update(panel.user.id, payload),
      panel.type === 'create' ? 'User created. They must change the temporary password at first sign-in.' : 'User details updated.',
      { userId: panel.user?.id },
    );
  }

  async function submitRole(values) {
    const parsed = changeUserRoleSchema.safeParse(values);
    if (!parsed.success) { setOperationError('Select one of the four available roles.'); return; }
    await mutate(() => usersService.changeRole(panel.user.id, parsed.data.role), 'User role updated.', { userId: panel.user.id });
  }

  async function submitReset(values, resetForm) {
    setOperationError('');
    const target = panel.user;
    try {
      await mutate(
        () => usersService.resetPassword(target.id, values.temporaryPassword),
        'Password reset. The user must change the temporary password at next login.',
        { userId: target.id, signOutAfter: target.id === currentUser?.id },
      );
    } finally { resetForm(); }
  }

  async function setActive(user, active) {
    await mutate(
      () => active ? usersService.reactivate(user.id) : usersService.deactivate(user.id),
      active ? 'User reactivated.' : 'User deactivated.',
      { userId: user.id },
    );
  }

  const canPrevious = pagination.page > 1;
  const canNext = pagination.page < pagination.totalPages;

  return (
    <section className="page-content company-page users-page">
      <div className="page-heading"><div><p className="eyebrow">ADMINISTRATION</p><h1>Users</h1><p className="muted">Manage workspace accounts, roles, and access.</p></div><button type="button" className="primary-button" onClick={() => openPanel({ type: 'create' })}>Create user</button></div>
      {success && <p className="success-notice" role="status">{success}</p>}
      {operationError && <div className="company-alert" role="alert"><p>{operationError}</p><button type="button" className="text-button" onClick={() => setOperationError('')}>Dismiss</button></div>}

      <form className="company-toolbar" onSubmit={submitSearch}>
        <div className="search-control"><label className="visually-hidden" htmlFor="userSearch">Search users</label><input id="userSearch" type="search" maxLength={100} placeholder="Search name or email" value={searchInput} onChange={(event) => setSearchInput(event.target.value)} /><button type="submit" className="secondary-button">Search</button></div>
        <div className="filter-row">
          <label>Role<select aria-label="Filter users by role" value={filters.role} onChange={(event) => setFilter('role', event.target.value)}><option value="">All roles</option>{Object.values(ROLES).map((role) => <option key={role}>{role}</option>)}</select></label>
          <label>Status<select aria-label="Filter users by status" value={filters.status} onChange={(event) => setFilter('status', event.target.value)}><option value="">All statuses</option><option value="active">Active</option><option value="inactive">Inactive</option></select></label>
          <button type="button" className="text-button" onClick={clearFilters}>Clear filters</button>
        </div>
      </form>

      {panel?.type === 'create' && <section className="detail-card users-panel"><div className="detail-section-heading"><h2>Create user</h2></div><UserForm mode="create" submitting={busy} error={operationError} onSubmit={submitUser} onCancel={() => setPanel(null)} /></section>}
      {panel?.type === 'edit' && <section className="detail-card users-panel"><div className="detail-section-heading"><h2>Edit {panel.user.firstName} {panel.user.lastName}</h2></div><UserForm mode="edit" user={panel.user} submitting={busy} error={operationError} onSubmit={submitUser} onCancel={() => setPanel(null)} /></section>}
      {panel?.type === 'role' && <section className="detail-card users-panel"><div className="detail-section-heading"><h2>Change role for {panel.user.firstName} {panel.user.lastName}</h2></div><form className="company-form" onSubmit={(event) => { event.preventDefault(); void submitRole({ role: new FormData(event.currentTarget).get('role') }); }}><div className="company-field"><label htmlFor="userRoleChange">Role</label><select id="userRoleChange" name="role" defaultValue={panel.user.role}>{Object.values(ROLES).map((role) => <option key={role}>{role}</option>)}</select></div><div className="form-actions"><button type="button" className="secondary-button" onClick={() => setPanel(null)}>Cancel</button><button type="submit" className="primary-button" disabled={busy}>Save role</button></div></form></section>}
      {panel?.type === 'reset' && <section className="detail-card users-panel"><div className="detail-section-heading"><h2>Reset password for {panel.user.firstName} {panel.user.lastName}</h2></div><p className="muted">The user will be required to change this temporary password at their next sign-in. The password is not returned by the server.</p><ResetPasswordForm submitting={busy} onCancel={() => setPanel(null)} onSubmit={submitReset} /></section>}

      {status === 'failed' && <div className="company-alert" role="alert"><p>{error?.status === 403 ? 'Admin access is required to manage users.' : error?.message || 'Users could not be loaded.'}</p><button type="button" className="secondary-button" onClick={() => void refresh()}>Try again</button></div>}
      <div className="company-table-card" aria-busy={status === 'loading'}>
        {status === 'loading' && <p className="loading-state" role="status">Loading users…</p>}
        {status === 'succeeded' && items.length === 0 && <div className="empty-state"><h2>No users found</h2><p>{filters.search || filters.role || filters.status ? 'Try changing the search or filters.' : 'Create a user account to get started.'}</p></div>}
        {items.length > 0 && <div className="table-scroll"><table className="company-table"><thead><tr><th>Name</th><th>Email</th><th>Role</th><th>Status</th><th>Actions</th></tr></thead><tbody>{items.map((user) => {
          const isCurrentUser = user.id === currentUser?.id;
          return <tr key={user.id}><td>{user.firstName} {user.lastName}{isCurrentUser && <span className="table-secondary">You</span>}</td><td>{user.email}</td><td>{user.role}</td><td><span className={`company-status ${user.isActive ? '' : 'status-inactive'}`}>{user.isActive ? 'Active' : 'Inactive'}</span></td><td><div className="user-row-actions"><button type="button" className="row-action" onClick={() => openPanel({ type: 'edit', user })}>Edit</button>{!isCurrentUser && <button type="button" className="row-action" onClick={() => openPanel({ type: 'role', user })}>Change role</button>}{!isCurrentUser && <button type="button" className="row-action" disabled={busyUserId === user.id} onClick={() => void setActive(user, !user.isActive)}>{user.isActive ? 'Deactivate' : 'Reactivate'}</button>}<button type="button" className="row-action" onClick={() => openPanel({ type: 'reset', user })}>Reset password</button></div></td></tr>;
        })}</tbody></table></div>}
        {items.length > 0 && <div className="pagination-bar"><span>{pagination.totalItems} users · Page {pagination.page} of {Math.max(1, pagination.totalPages)}</span><div><button type="button" className="secondary-button" disabled={!canPrevious || status === 'loading'} onClick={() => setFilter('page', pagination.page - 1)}>Previous</button><button type="button" className="secondary-button" disabled={!canNext || status === 'loading'} onClick={() => setFilter('page', pagination.page + 1)}>Next</button></div></div>}
      </div>
    </section>
  );
}

function ResetPasswordForm({ submitting, onCancel, onSubmit }) {
  const { register, handleSubmit, reset, formState: { errors } } = useForm({ resolver: zodResolver(resetUserPasswordSchema), defaultValues: { temporaryPassword: '', confirmPassword: '' } });
  async function submit(values) {
    try { await onSubmit(values, reset); }
    finally { reset(); }
  }
  return <form className="company-form" onSubmit={handleSubmit(submit)} noValidate>
    <div className="form-grid">
      <PasswordField id="temporaryPassword" label="Temporary password" register={register} name="temporaryPassword" error={errors.temporaryPassword} />
      <PasswordField id="confirmPassword" label="Confirm temporary password" register={register} name="confirmPassword" error={errors.confirmPassword} />
    </div>
    <div className="form-actions"><button type="button" className="secondary-button" onClick={onCancel}>Cancel</button><button type="submit" className="primary-button" disabled={submitting}>Reset password</button></div>
  </form>;
}

function PasswordField({ id, label, register, name, error }) {
  const errorId = `${id}-error`;
  return <div className="company-field"><label htmlFor={id}>{label}</label><input id={id} type="password" autoComplete="new-password" aria-invalid={Boolean(error)} aria-describedby={error ? errorId : undefined} {...register(name)} />{error && <span id={errorId} className="field-error" role="alert">{error.message}</span>}</div>;
}
