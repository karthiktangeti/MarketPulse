import { useEffect } from 'react';
import { zodResolver } from '@hookform/resolvers/zod';
import { useForm } from 'react-hook-form';
import { Link } from 'react-router-dom';
import { PrimaryButton } from '../../components/ui/PrimaryButton.jsx';
import { companyFormSchema, companyFormToPayload, emptyCompanyForm } from './companySchema.js';

function defaultsFromCompany(company) {
  return {
    ...emptyCompanyForm,
    name: company.name || '', website: company.website || '', industry: company.industry || '',
    city: company.location?.city || '', state: company.location?.state || '', country: company.location?.country || '',
    employeeCount: company.employeeCount == null ? '' : String(company.employeeCount),
    annualRevenue: company.annualRevenue == null ? '' : String(company.annualRevenue),
    companySize: company.companySize || '', status: company.status || 'Prospect',
  };
}

function Field({ label, name, register, error, ...props }) {
  const errorId = `${name}-error`;
  return (
    <div className="company-field">
      <label htmlFor={name}>{label}</label>
      <input id={name} {...register(name)} aria-invalid={Boolean(error)} aria-describedby={error ? errorId : undefined} {...props} />
      {error && <span className="field-error" id={errorId} role="alert">{error.message}</span>}
    </div>
  );
}

export function CompanyForm({ mode, company, submitting, error, onSubmit }) {
  const { register, handleSubmit, reset, formState: { errors, dirtyFields, isDirty } } = useForm({
    resolver: zodResolver(companyFormSchema),
    defaultValues: mode === 'edit' ? defaultsFromCompany(company) : emptyCompanyForm,
  });

  useEffect(() => {
    if (mode === 'edit' && company) reset(defaultsFromCompany(company));
  }, [mode, company, reset]);

  function submit(values) {
    return onSubmit(companyFormToPayload(values, { mode, dirtyFields }));
  }

  return (
    <form className="company-form" onSubmit={handleSubmit(submit)} noValidate>
      <div className="form-grid">
        <Field label="Company name *" name="name" register={register} error={errors.name} maxLength={200} autoComplete="organization" />
        <Field label="Website" name="website" register={register} error={errors.website} maxLength={2048} type="url" placeholder="https://example.com" />
        <Field label="Industry" name="industry" register={register} error={errors.industry} maxLength={100} />
        <div className="company-field">
          <label htmlFor="companySize">Company size</label>
          <select id="companySize" {...register('companySize')} aria-invalid={Boolean(errors.companySize)}>
            <option value="">Not specified</option><option>Small</option><option>Medium</option><option>Large</option><option>Enterprise</option>
          </select>
          {errors.companySize && <span className="field-error" role="alert">{errors.companySize.message}</span>}
        </div>
        <div className="company-field">
          <label htmlFor="status">Status</label>
          <select id="status" {...register('status')}><option>Prospect</option><option>Customer</option><option>Inactive</option></select>
        </div>
        <Field label="Employee count" name="employeeCount" register={register} error={errors.employeeCount} inputMode="numeric" />
        <Field label="Annual revenue" name="annualRevenue" register={register} error={errors.annualRevenue} inputMode="decimal" />
        <Field label="City" name="city" register={register} error={errors.city} maxLength={100} />
        <Field label="State / region" name="state" register={register} error={errors.state} maxLength={100} />
        <Field label="Country" name="country" register={register} error={errors.country} maxLength={100} />
      </div>
      {error && <p className="form-alert" role="alert">{error.message || 'The company could not be saved. Please try again.'}</p>}
      <div className="form-actions">
        <Link className="secondary-button" to={mode === 'edit' ? `/companies/${company.id}` : '/companies'}>Cancel</Link>
        <PrimaryButton type="submit" disabled={submitting || (mode === 'edit' && !isDirty)}>{submitting ? 'Saving…' : mode === 'edit' ? 'Save changes' : 'Create company'}</PrimaryButton>
      </div>
    </form>
  );
}
