import { useEffect, useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import { useAppDispatch, useAppSelector } from '../../app/hooks.js';
import { PrimaryButton } from '../../components/ui/PrimaryButton.jsx';
import { createContact, clearContactOperationFeedback } from '../contacts/contactsSlice.js';
import { ContactForm } from '../contacts/ContactForm.jsx';
import { contactService } from '../contacts/contactService.js';
import { leadService } from '../leads/leadService.js';
import { companyDetailsService, COMPANY_ACTIVITY_EVENT_TYPES } from './companyDetailsService.js';
import { ROLES } from './roles.js';
import {
  archiveCompany, assignCompany, clearCompanySelection, clearOperationFeedback, fetchCompany,
} from './companiesSlice.js';
import { EligibleRepresentativePicker } from './EligibleRepresentativePicker.jsx';

const managerRoles = [ROLES.ADMIN, ROLES.SALES_MANAGER];
const editorRoles = [...managerRoles, ROLES.SALES_REPRESENTATIVE];
const emptyResource = { status: 'idle', data: null, error: null };

function locationText(location) {
  return location ? [location.city, location.state, location.country].filter(Boolean).join(', ') || '—' : '—';
}

function DetailField({ label, value }) {
  return <div className="detail-field"><dt>{label}</dt><dd>{value === undefined || value === null || value === '' ? '—' : value}</dd></div>;
}

function ResourceError({ error, onRetry }) {
  return <div className="company-alert" role="alert"><span>{error?.status === 404 ? 'This information is not available for your account.' : error?.message || 'This information could not be loaded.'}</span><button className="secondary-button" type="button" onClick={onRetry}>Retry</button></div>;
}

function IntentScoreCard({ company }) {
  const score = company.intentScore;
  const hasScore = typeof score === 'number' && Number.isFinite(score) && score >= 0 && score <= 100;
  const band = company.intentClassification;
  return <section className="detail-card intent-detail-card" aria-labelledby="company-intent-heading">
    <div className="intent-detail-copy"><p className="eyebrow">BUYING INTENT</p><h2 id="company-intent-heading">Intent score</h2><p className="muted">Calculated by the backend from persisted, Company-associated activity.</p></div>
    {hasScore ? <div className="intent-detail-value">
      <div className="intent-detail-number"><strong>{score}</strong><span>/ 100</span><span className={`intent-score intent-${String(band || 'unclassified').toLowerCase()}`}>{band || 'Unclassified'}</span></div>
      <div className="intent-progress" role="progressbar" aria-label="Buying intent score" aria-valuemin="0" aria-valuemax="100" aria-valuenow={score}>
        <span className={`intent-progress-fill intent-progress-${String(band || '').toLowerCase()}`} style={{ width: `${score}%` }} />
      </div>
    </div> : <span className="intent-unscored">Not scored</span>}
  </section>;
}

function ActivityContributionChart({ resource, page, setPage, reload }) {
  if (resource.status === 'loading') return <section className="detail-card"><h2>Website activity contribution</h2><p role="status" className="loading-state">Loading website activity…</p></section>;
  if (resource.status === 'failed') return <section className="detail-card"><h2>Website activity contribution</h2><ResourceError error={resource.error} onRetry={reload}/></section>;
  const data = resource.data;
  const activities = data?.items || [];
  const rows = COMPANY_ACTIVITY_EVENT_TYPES.map((event) => {
    const count = activities.filter((activity) => activity.eventType === event.type).length;
    return { ...event, count, contribution: count * event.points };
  });
  const maxContribution = Math.max(...rows.map((row) => row.contribution), 0);
  const hasActivity = activities.length > 0;
  return <section className="detail-card activity-contribution-card" aria-labelledby="activity-contribution-heading">
    <div className="detail-section-heading"><div><p className="eyebrow">WEBSITE ENGAGEMENT</p><h2 id="activity-contribution-heading">Activity contribution by event type</h2><p className="muted">Weighted contribution from the returned activity records. This is not historical score progression.</p></div>
      {data?.pagination?.totalItems > 0 && <span className="activity-page-count">Latest records · page {data.pagination.page} of {Math.max(data.pagination.totalPages, 1)}</span>}
    </div>
    {!hasActivity ? <div className="empty-state compact-empty"><span className="empty-icon" aria-hidden="true">↗</span><h3>No website activity yet</h3><p>No Company-associated activity was returned for this page.</p></div> : <div className="activity-contribution-list">
      {rows.map((row) => <div className="activity-contribution-row" key={row.type}>
        <div className="activity-contribution-label"><span>{row.label}</span><small>{row.count} {row.count === 1 ? 'event' : 'events'} × {row.points}</small></div>
        <div className="activity-contribution-track" aria-hidden="true"><span style={{ width: maxContribution ? `${(row.contribution / maxContribution) * 100}%` : '0%' }} /></div>
        <strong aria-label={`${row.contribution} contribution points`}>{row.contribution}</strong>
      </div>)}
    </div>}
    {data?.pagination?.totalPages > 1 && <div className="pagination-bar activity-pagination"><span>{data.pagination.totalItems} matching activity records</span><div><button className="secondary-button" type="button" disabled={page <= 1} onClick={() => setPage((value) => value - 1)}>Previous activity</button><button className="secondary-button" type="button" disabled={page >= data.pagination.totalPages} onClick={() => setPage((value) => value + 1)}>Next activity</button></div></div>}
  </section>;
}

export function CompanyDetailPage() {
  const { companyId } = useParams();
  const dispatch = useAppDispatch();
  const navigate = useNavigate();
  const location = useLocation();
  const role = useAppSelector((state) => state.auth.user?.role);
  const sessionGeneration = useAppSelector((state) => state.companies.sessionGeneration);
  const { selected: company, detailStatus, detailError, operationStatus, operationError } = useAppSelector((state) => state.companies);
  const contactOperation = useAppSelector((state) => state.contacts?.operationStatus || 'idle');
  const contactOperationError = useAppSelector((state) => state.contacts?.operationError || null);
  const [selectedAssignee, setSelectedAssignee] = useState('');
  const [contactPage, setContactPage] = useState(1);
  const [activityPage, setActivityPage] = useState(1);
  const [leadPage, setLeadPage] = useState(1);
  const [reloadKey, setReloadKey] = useState(0);
  const [contactFormOpen, setContactFormOpen] = useState(false);
  const [contactNotice, setContactNotice] = useState('');
  const [related, setRelated] = useState({ contacts: emptyResource, activities: emptyResource, leads: emptyResource });
  const isManager = managerRoles.includes(role);
  const canEdit = editorRoles.includes(role);
  const isMarketing = role === ROLES.MARKETING_MANAGER;

  useEffect(() => {
    dispatch(clearOperationFeedback());
    dispatch(clearCompanySelection());
    dispatch(fetchCompany(companyId));
    dispatch(clearContactOperationFeedback());
  }, [dispatch, companyId]);

  useEffect(() => {
    setSelectedAssignee(company?.assignedTo?.id || '');
  }, [company?.id, company?.assignedTo?.id]);

  const currentCompany = company?.id === companyId ? company : null;

  useEffect(() => {
    if (!currentCompany) return undefined;
    let active = true;
    const loading = { status: 'loading', data: null, error: null };
    setRelated({ contacts: loading, activities: loading, leads: isMarketing ? emptyResource : loading });
    const companyFilter = { companyId: currentCompany.id };
    const requests = [
      contactService.list({ ...companyFilter, page: contactPage, limit: 25, sortBy: 'firstName', sortOrder: 'asc' }, role)
        .then((data) => ({ key: 'contacts', data: { ...data, items: data.items.filter((item) => item.companyId === currentCompany.id) } })),
      companyDetailsService.listActivity({ ...companyFilter, page: activityPage, limit: 100, sortBy: 'occurredAt', sortOrder: 'desc' })
        .then((data) => ({ key: 'activities', data: { ...data, items: data.items.filter((item) => item.companyId === currentCompany.id) } })),
    ];
    if (!isMarketing) {
      requests.push(leadService.list({ ...companyFilter, page: leadPage, limit: 10, sortBy: 'updatedAt', sortOrder: 'desc' })
        .then((data) => ({ key: 'leads', data: { ...data, items: data.items.filter((item) => item.companyId === currentCompany.id) } })));
    }
    Promise.allSettled(requests).then((results) => {
      if (!active) return;
      const next = { contacts: emptyResource, activities: emptyResource, leads: emptyResource };
      results.forEach((result, index) => {
        const key = ['contacts', 'activities', ...(!isMarketing ? ['leads'] : [])][index];
        next[key] = result.status === 'fulfilled'
          ? { status: 'succeeded', data: result.value.data, error: null }
          : { status: 'failed', data: null, error: result.reason };
      });
      setRelated(next);
    });
    return () => { active = false; };
  }, [currentCompany?.id, role, sessionGeneration, contactPage, activityPage, leadPage, reloadKey, isMarketing]);

  async function saveAssignment(event) {
    event.preventDefault();
    const assignedTo = selectedAssignee === '__unassigned__' || selectedAssignee === '' ? null : selectedAssignee;
    await dispatch(assignCompany({ id: companyId, assignedTo }));
  }

  async function archive() {
    const confirmed = window.confirm(`Archive ${currentCompany.name}? The record will be retained and can still be viewed by Admins and Sales Managers.`);
    if (!confirmed) return;
    const result = await dispatch(archiveCompany(companyId));
    if (archiveCompany.fulfilled.match(result)) navigate('/companies', { replace: true, state: { notice: 'Company archived. The record has been retained.' } });
  }

  async function submitContact(payload) {
    const result = await dispatch(createContact({ payload }));
    if (createContact.fulfilled.match(result)) {
      setContactFormOpen(false);
      setContactPage(1);
      setContactNotice('Contact added to this company.');
      setReloadKey((value) => value + 1);
    }
  }

  function retryRelated() {
    setReloadKey((value) => value + 1);
  }

  if (detailStatus === 'failed') {
    return <section className="page-content"><Link className="back-link" to="/companies">← Companies</Link><div className="company-alert" role="alert"><h1>Company unavailable</h1><p>{detailError?.status === 404 ? 'This company was not found or is not available to your role.' : detailError?.message || 'The company could not be loaded.'}</p><button className="secondary-button" type="button" onClick={() => dispatch(fetchCompany(companyId))}>Try again</button></div></section>;
  }
  if (detailStatus === 'loading' || !currentCompany) {
    return <section className="page-content"><p className="loading-state" role="status">Loading company…</p></section>;
  }

  const fields = isMarketing ? [
    ['Company name', currentCompany.name], ['Website', currentCompany.website], ['Industry', currentCompany.industry],
    ['Location', locationText(currentCompany.location)], ['Company size', currentCompany.companySize], ['Status', currentCompany.status],
  ] : [
    ['Company name', currentCompany.name], ['Website', currentCompany.website], ['Industry', currentCompany.industry],
    ['Location', locationText(currentCompany.location)], ['Company size', currentCompany.companySize], ['Status', currentCompany.status],
    ['Employee count', currentCompany.employeeCount], ['Annual revenue', currentCompany.annualRevenue],
    ...(!isMarketing ? [['Primary representative', currentCompany.assignedTo ? `${currentCompany.assignedTo.firstName} ${currentCompany.assignedTo.lastName}` : 'Unassigned']] : []),
    ...(isManager ? [['Archived', currentCompany.isArchived ? 'Yes' : 'No'], ['Created by', currentCompany.createdBy], ['Created', currentCompany.createdAt], ['Last updated', currentCompany.updatedAt]] : []),
  ];
  const isArchived = currentCompany.isArchived === true;
  const canCreateContact = canEdit && !isArchived;
  const contacts = related.contacts.data;
  const activities = related.activities.data;
  const leads = related.leads.data;

  return (
    <section className="page-content company-page company-detail-page">
      <Link className="back-link" to="/companies">← Companies</Link>
      <div className="page-heading detail-heading">
        <div><p className="eyebrow">COMPANY ACCOUNT</p><h1>{currentCompany.name}</h1><p className="muted">{currentCompany.website || 'No website provided'}</p></div>
        <div className="detail-actions">
          {canEdit && !isArchived && <Link className="secondary-button" to={`/companies/${companyId}/edit`}>Edit company</Link>}
          {isManager && !isArchived && <button type="button" className="danger-button" onClick={archive} disabled={operationStatus === 'loading'}>Archive</button>}
        </div>
      </div>
      {location.state?.notice && <p className="success-notice" role="status">{location.state.notice}</p>}
      {isArchived && <p className="archive-notice" role="status">Archived company · This record is retained and read-only.</p>}
      {operationError && <p className="company-alert" role="alert">{operationError.message}</p>}
      {operationStatus === 'succeeded' && <p className="success-notice" role="status">Company assignment updated.</p>}

      {!isMarketing && <IntentScoreCard company={currentCompany} />}
      <div className="detail-card"><h2>Company information</h2><dl className="detail-grid">{fields.map(([label, value]) => <DetailField key={label} label={label} value={value} />)}</dl></div>

      {isManager && !isArchived && <form className="detail-card assignment-card" onSubmit={saveAssignment}>
        <div><h2>Primary sales representative</h2><p className="muted">Only active Sales Representatives can be assigned. Later account deactivation does not clear an existing assignment.</p></div>
        <EligibleRepresentativePicker value={selectedAssignee} onChange={setSelectedAssignee} currentAssignee={currentCompany.assignedTo} />
        <div className="form-actions"><PrimaryButton type="submit" disabled={operationStatus === 'loading'}>{operationStatus === 'loading' ? 'Saving…' : 'Save assignment'}</PrimaryButton></div>
      </form>}

      <section className="detail-card company-related-section" aria-labelledby="company-contacts-heading">
        <div className="detail-section-heading"><div><p className="eyebrow">RELATIONSHIPS</p><h2 id="company-contacts-heading">Contacts</h2><p className="muted">Contacts associated with {currentCompany.name}.</p></div>
          {canCreateContact && !contactFormOpen && <button className="primary-button" type="button" onClick={() => { setContactNotice(''); dispatch(clearContactOperationFeedback()); setContactFormOpen(true); }}>Add contact +</button>}
        </div>
        {contactNotice && <p className="success-notice" role="status">{contactNotice}</p>}
        {contactFormOpen && canCreateContact && <div className="inline-contact-form"><h3>Add a contact</h3><ContactForm mode="create" initialCompany={{ id: currentCompany.id, name: currentCompany.name }} onCancel={() => setContactFormOpen(false)} submitting={contactOperation === 'loading'} error={contactOperationError} onSubmit={submitContact}/></div>}
        {related.contacts.status === 'loading' && <p className="loading-state" role="status">Loading company contacts…</p>}
        {related.contacts.status === 'failed' && <ResourceError error={related.contacts.error} onRetry={retryRelated}/>}
        {related.contacts.status === 'succeeded' && !contacts?.items.length && <div className="empty-state compact-empty"><h3>No contacts for this company</h3><p>{isMarketing ? 'Contacts will appear here when available.' : 'Add a contact to keep this account’s relationships together.'}</p></div>}
        {related.contacts.status === 'succeeded' && contacts?.items.length > 0 && <>
          <div className="table-scroll"><table className="company-table"><thead><tr><th>Name</th><th>Email</th>{!isMarketing && <th>Phone</th>}<th>Designation</th><th>Action</th></tr></thead><tbody>{contacts.items.map((contact) => <tr key={contact.id}><td><Link className="company-name-link" to={`/contacts/${contact.id}`}>{contact.firstName} {contact.lastName}</Link></td><td>{contact.email ? <a className="row-action" href={`mailto:${contact.email}`}>{contact.email}</a> : '—'}</td>{!isMarketing && <td>{contact.phone ? <a className="row-action" href={`tel:${contact.phone}`}>{contact.phone}</a> : '—'}</td>}<td>{contact.designation || '—'}</td><td><Link className="row-action" to={`/contacts/${contact.id}`}>View contact</Link></td></tr>)}</tbody></table></div>
          {contacts.pagination.totalPages > 1 && <div className="pagination-bar"><span>{contacts.pagination.totalItems} contacts · Page {contacts.pagination.page} of {contacts.pagination.totalPages}</span><div><button type="button" className="secondary-button" disabled={contactPage <= 1} onClick={() => setContactPage((value) => value - 1)}>Previous contacts</button><button type="button" className="secondary-button" disabled={contactPage >= contacts.pagination.totalPages} onClick={() => setContactPage((value) => value + 1)}>Next contacts</button></div></div>}
        </>}
      </section>

      <ActivityContributionChart resource={related.activities} page={activityPage} setPage={setActivityPage} reload={retryRelated}/>

      {!isMarketing && <section className="detail-card company-related-section" aria-labelledby="company-leads-heading">
        <div className="detail-section-heading"><div><p className="eyebrow">SALES PIPELINE</p><h2 id="company-leads-heading">Related Leads</h2><p className="muted">Leads associated with this company.</p></div><Link className="secondary-button" to="/leads">Open Leads</Link></div>
        {related.leads.status === 'loading' && <p className="loading-state" role="status">Loading company Leads…</p>}
        {related.leads.status === 'failed' && <ResourceError error={related.leads.error} onRetry={retryRelated}/>}
        {related.leads.status === 'succeeded' && !leads?.items.length && <div className="empty-state compact-empty"><h3>No Leads for this company</h3><p>Related opportunities will appear here when available.</p></div>}
        {related.leads.status === 'succeeded' && leads?.items.length > 0 && <>
          <div className="table-scroll"><table className="company-table"><thead><tr><th>Lead</th><th>Stage</th><th>Estimated value</th><th>Assignee</th></tr></thead><tbody>{leads.items.map((lead) => <tr key={lead.id}><td><Link className="company-name-link" to={`/leads/${lead.id}`}>{lead.title}</Link></td><td><span className="company-status">{lead.status}</span></td><td>{lead.estimatedValue == null ? '—' : new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 }).format(lead.estimatedValue)}</td><td>{lead.assignedTo ? `${lead.assignedTo.firstName} ${lead.assignedTo.lastName}` : '—'}</td></tr>)}</tbody></table></div>
          {leads.pagination.totalPages > 1 && <div className="pagination-bar"><span>{leads.pagination.totalItems} Leads · Page {leads.pagination.page} of {leads.pagination.totalPages}</span><div><button type="button" className="secondary-button" disabled={leadPage <= 1} onClick={() => setLeadPage((value) => value - 1)}>Previous Leads</button><button type="button" className="secondary-button" disabled={leadPage >= leads.pagination.totalPages} onClick={() => setLeadPage((value) => value + 1)}>Next Leads</button></div></div>}
        </>}
      </section>}
    </section>
  );
}
