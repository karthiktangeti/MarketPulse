import { useEffect, useState } from 'react';
import { zodResolver } from '@hookform/resolvers/zod';
import { useForm } from 'react-hook-form';
import { Link } from 'react-router-dom';
import { PrimaryButton } from '../../components/ui/PrimaryButton.jsx';
import { AccessibleCompanyPicker } from '../shared/AssociationPickers.jsx';
import { blankContact, contactFormSchema, contactPayload } from './contactSchema.js';

export function ContactForm({ mode, contact, initialCompany, cancelTo, onCancel, submitting, error, onSubmit }) {
  const [companyId, setCompanyId] = useState(initialCompany?.id || contact?.companyId || '');
  const { register, handleSubmit, reset, formState: { errors, dirtyFields, isDirty } } = useForm({ resolver: zodResolver(contactFormSchema), defaultValues: mode === 'edit' ? { ...blankContact, ...contact } : blankContact });
  useEffect(() => {
    if (mode === 'edit' && contact) { reset({ ...blankContact, ...contact }); setCompanyId(contact.companyId); }
    if (mode === 'create' && initialCompany?.id) setCompanyId(initialCompany.id);
  }, [contact, initialCompany?.id, mode, reset]);
  function submit(values) { return onSubmit(contactPayload(values, { mode, dirtyFields, companyId })); }
  return <form className="company-form" noValidate onSubmit={handleSubmit(submit)}>
    <div className="form-grid">
      {['firstName', 'lastName', 'email', 'phone', 'designation'].map((field) => <div className="company-field" key={field}><label htmlFor={`contact-${field}`}>{({ firstName: 'First name *', lastName: 'Last name *', email: 'Email', phone: 'Phone', designation: 'Designation' })[field]}</label><input id={`contact-${field}`} type={field === 'email' ? 'email' : 'text'} maxLength={({ firstName: 100, lastName: 100, email: 254, phone: 50, designation: 100 })[field]} {...register(field)} aria-invalid={Boolean(errors[field])} />{errors[field] && <span className="field-error" role="alert">{errors[field].message}</span>}</div>)}
      {mode === 'create' && !initialCompany ? <AccessibleCompanyPicker value={companyId} onChange={setCompanyId} required /> : <div className="company-field"><label>Company</label><p className="readonly-association">{initialCompany?.name || contact?.companyName || contact?.companyId} <span>{initialCompany ? 'This contact will be added to the selected company.' : 'Company association cannot be changed.'}</span></p></div>}
    </div>
    {error && <p className="form-alert" role="alert">{error.status === 404 ? 'This contact or its company is no longer available.' : error.status === 409 ? 'The record changed. Reload and try again.' : error.status === 400 ? 'Check the highlighted fields and try again.' : error.message || 'The contact could not be saved.'}</p>}
    <div className="form-actions">{onCancel ? <button type="button" className="secondary-button" onClick={onCancel}>Cancel</button> : <Link className="secondary-button" to={cancelTo || (mode === 'edit' ? `/contacts/${contact.id}` : '/contacts')}>Cancel</Link>}<PrimaryButton type="submit" disabled={submitting || (mode === 'create' && !companyId) || (mode === 'edit' && !isDirty)}>{submitting ? 'Saving…' : mode === 'edit' ? 'Save changes' : 'Create contact'}</PrimaryButton></div>
  </form>;
}
