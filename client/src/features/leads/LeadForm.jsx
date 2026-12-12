import { useEffect, useState } from 'react';
import { zodResolver } from '@hookform/resolvers/zod';
import { useForm } from 'react-hook-form';
import { Link } from 'react-router-dom';
import { PrimaryButton } from '../../components/ui/PrimaryButton.jsx';
import { AssigneePicker, AccessibleCompanyPicker, ContactPicker } from '../shared/AssociationPickers.jsx';
import { blankLead, leadFormSchema, leadPayload, LEAD_STATUSES } from './leadSchema.js';

function localDate(value) { if (!value) return ''; const date = new Date(value); const offset = date.getTimezoneOffset(); return new Date(date.getTime() - offset * 60000).toISOString().slice(0, 16); }
export function LeadForm({ mode, lead, role, submitting, error, onSubmit }) {
  const [companyId, setCompanyId] = useState(lead?.companyId || ''); const [contactId, setContactId] = useState(lead?.contactId || ''); const [assignedTo, setAssignedTo] = useState(lead?.assignedTo?.id || '');
  const { register, handleSubmit, reset, setValue, formState: { errors, dirtyFields, isDirty } } = useForm({ resolver: zodResolver(leadFormSchema), defaultValues: mode === 'edit' ? { title: lead?.title || '', status: lead?.status || 'New', estimatedValue: lead?.estimatedValue == null ? '' : String(lead.estimatedValue), nextFollowUpAt: localDate(lead?.nextFollowUpAt), contactId: lead?.contactId || '' } : blankLead });
  useEffect(() => { if (mode === 'edit' && lead) { reset({ title: lead.title, status: lead.status, estimatedValue: lead.estimatedValue == null ? '' : String(lead.estimatedValue), nextFollowUpAt: localDate(lead.nextFollowUpAt), contactId: lead.contactId || '' }); setCompanyId(lead.companyId); setContactId(lead.contactId || ''); setAssignedTo(lead.assignedTo?.id || ''); } }, [lead, mode, reset]);
  function changeCompany(id) { setCompanyId(id); setContactId(''); setValue('contactId', '', { shouldDirty: true }); }
  function changeContact(id) { setContactId(id); setValue('contactId', id, { shouldDirty: true }); }
  function submit(values) { return onSubmit(leadPayload(values, { mode, dirtyFields, companyId, contactId, assignedTo })); }
  return <form className="company-form" noValidate onSubmit={handleSubmit(submit)}><div className="form-grid">
    <div className="company-field"><label htmlFor="lead-title">Title *</label><input id="lead-title" maxLength={200} {...register('title')} aria-invalid={Boolean(errors.title)}/>{errors.title && <span className="field-error" role="alert">{errors.title.message}</span>}</div>
    <div className="company-field"><label htmlFor="lead-status">Stage</label><select id="lead-status" {...register('status')}>{LEAD_STATUSES.map((status) => <option key={status}>{status}</option>)}</select></div>
    {mode === 'create' ? <AccessibleCompanyPicker value={companyId} onChange={changeCompany} required/> : <div className="company-field"><label>Company</label><p className="readonly-association">{lead?.companyName || lead?.companyId}<span>Company association cannot be changed.</span></p></div>}
    <ContactPicker companyId={companyId} value={contactId} onChange={changeContact}/>
    <div className="company-field"><label htmlFor="lead-value">Estimated value</label><input id="lead-value" type="number" min="0" step="any" {...register('estimatedValue')} aria-invalid={Boolean(errors.estimatedValue)}/>{errors.estimatedValue && <span className="field-error" role="alert">{errors.estimatedValue.message}</span>}</div>
    <div className="company-field"><label htmlFor="lead-follow-up">Next follow-up</label><input id="lead-follow-up" type="datetime-local" {...register('nextFollowUpAt')} /></div>
    {mode === 'create' && role !== 'Sales Representative' && <AssigneePicker value={assignedTo} onChange={setAssignedTo} required/>}
    {mode === 'create' && role === 'Sales Representative' && <p className="field-help">This Lead will be assigned to you automatically.</p>}
  </div>
  {error && <p className="form-alert" role="alert">{error.status === 404 ? 'The selected record is no longer available to your role.' : error.status === 409 ? 'The record changed while you were editing. Reload and try again.' : error.status === 400 ? 'Check the highlighted fields and selected associations.' : error.message || 'The Lead could not be saved.'}</p>}
  <div className="form-actions"><Link className="secondary-button" to={mode === 'edit' ? `/leads/${lead.id}` : '/leads'}>Cancel</Link><PrimaryButton type="submit" disabled={submitting || (mode === 'create' && (!companyId || (role !== 'Sales Representative' && !assignedTo))) || (mode === 'edit' && !isDirty)}>{submitting ? 'Saving…' : mode === 'edit' ? 'Save changes' : 'Create Lead'}</PrimaryButton></div></form>;
}
