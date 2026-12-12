import { useEffect } from 'react';
import { zodResolver } from '@hookform/resolvers/zod';
import { useForm } from 'react-hook-form';
import { PrimaryButton } from '../../components/ui/PrimaryButton.jsx';
import { ROLES } from '../companies/roles.js';
import { createUserSchema, editUserSchema } from './userSchema.js';

const emptyUser = { firstName: '', lastName: '', email: '', role: ROLES.SALES_REPRESENTATIVE, temporaryPassword: '', confirmPassword: '' };

export function UserForm({ mode = 'create', user, submitting, error, onSubmit, onCancel }) {
  const schema = mode === 'create' ? createUserSchema : editUserSchema;
  const { register, handleSubmit, reset, setValue, formState: { errors, isDirty } } = useForm({
    resolver: zodResolver(schema),
    defaultValues: mode === 'edit' ? { firstName: user.firstName, lastName: user.lastName, email: user.email } : emptyUser,
  });

  useEffect(() => {
    if (mode === 'edit' && user) reset({ firstName: user.firstName, lastName: user.lastName, email: user.email });
    if (mode === 'create') reset(emptyUser);
  }, [mode, user, reset]);

  async function submit(values) {
    if (mode === 'edit') return onSubmit({ firstName: values.firstName, lastName: values.lastName, email: values.email });
    const payload = { firstName: values.firstName, lastName: values.lastName, email: values.email, role: values.role, temporaryPassword: values.temporaryPassword };
    try { await onSubmit(payload); }
    finally {
      setValue('temporaryPassword', '', { shouldDirty: false });
      setValue('confirmPassword', '', { shouldDirty: false });
    }
  }

  return (
    <form className="company-form users-form" onSubmit={handleSubmit(submit)} noValidate>
      <div className="form-grid">
        <UserField label="First name" name="firstName" register={register} error={errors.firstName} autoComplete="given-name" />
        <UserField label="Last name" name="lastName" register={register} error={errors.lastName} autoComplete="family-name" />
        <UserField label="Email" name="email" register={register} error={errors.email} type="email" autoComplete="email" />
        {mode === 'create' && <div className="company-field"><label htmlFor="newUserRole">Role</label><select id="newUserRole" {...register('role')} aria-invalid={Boolean(errors.role)}>{Object.values(ROLES).map((role) => <option key={role} value={role}>{role}</option>)}</select>{errors.role && <span role="alert" className="field-error">{errors.role.message}</span>}</div>}
        {mode === 'create' && <>
          <UserField label="Temporary password" name="temporaryPassword" register={register} error={errors.temporaryPassword} type="password" autoComplete="new-password" />
          <UserField label="Confirm temporary password" name="confirmPassword" register={register} error={errors.confirmPassword} type="password" autoComplete="new-password" />
        </>}
      </div>
      {mode === 'create' && <p className="field-help">The new user must change this password at first sign-in. It will not be shown again.</p>}
      {error && <p className="form-alert" role="alert">{error}</p>}
      <div className="form-actions">
        <button type="button" className="secondary-button" onClick={onCancel}>Cancel</button>
        <PrimaryButton type="submit" disabled={submitting || (mode === 'edit' && !isDirty)}>{submitting ? 'Saving…' : mode === 'edit' ? 'Save details' : 'Create user'}</PrimaryButton>
      </div>
    </form>
  );
}

function UserField({ label, name, register, error, ...props }) {
  const errorId = `user-${name}-error`;
  return <div className="company-field"><label htmlFor={`user-${name}`}>{label}</label><input id={`user-${name}`} {...register(name)} aria-invalid={Boolean(error)} aria-describedby={error ? errorId : undefined} {...props} />{error && <span id={errorId} role="alert" className="field-error">{error.message}</span>}</div>;
}
