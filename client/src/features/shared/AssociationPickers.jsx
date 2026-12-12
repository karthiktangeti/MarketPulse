import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useAppSelector } from '../../app/hooks.js';
import { companiesService } from '../companies/companiesService.js';
import { contactService } from '../contacts/contactService.js';

const emptyCompanyResult = () => ({ items: [], pagination: { page: 1, totalPages: 0 } });

export function AccessibleCompanyPicker({ value, onChange, label = 'Company *', required = false, includeArchived = false }) {
  const sessionGeneration = useAppSelector((state) => state.companies?.sessionGeneration ?? 0);
  const sessionRef = useRef(sessionGeneration);
  sessionRef.current = sessionGeneration;
  const [stateGeneration, setStateGeneration] = useState(sessionGeneration);
  const [query, setQuery] = useState(''); const [term, setTerm] = useState(''); const [page, setPage] = useState(1);
  const [reload, setReload] = useState(0);
  const [data, setData] = useState(emptyCompanyResult); const [status, setStatus] = useState('idle'); const [error, setError] = useState(null); const [selectedCompany, setSelectedCompany] = useState(null);
  const sessionCurrent = stateGeneration === sessionGeneration;

  useLayoutEffect(() => {
    if (sessionCurrent) return;
    setData(emptyCompanyResult()); setStatus('loading'); setError(null); setSelectedCompany(null);
    setPage(1); setQuery(''); setTerm(''); setReload(0); onChange('');
    setStateGeneration(sessionGeneration);
  }, [sessionCurrent, sessionGeneration]);

  useEffect(() => {
    if (!sessionCurrent) return undefined;
    let active = true; const requestGeneration = sessionGeneration;
    setStatus('loading'); setError(null);
    companiesService.list({ page, limit: 25, search: term || undefined, sortBy: 'name', sortOrder: 'asc', isArchived: includeArchived ? undefined : false })
      .then((result) => { if (active && sessionRef.current === requestGeneration) { setData(result); setStatus('succeeded'); } })
      .catch((reason) => { if (active && sessionRef.current === requestGeneration) { setError(reason); setStatus('failed'); } });
    return () => { active = false; };
  }, [page, term, reload, sessionGeneration, stateGeneration, sessionCurrent, includeArchived]);

  useEffect(() => {
    if (!sessionCurrent) return;
    if (!value) setSelectedCompany(null);
    else { const found = data.items.find((item) => item.id === value); if (found) setSelectedCompany(found); }
  }, [value, data.items, sessionCurrent]);

  const visibleData = sessionCurrent ? data : emptyCompanyResult();
  const visiblePage = sessionCurrent ? page : 1;
  const visibleStatus = sessionCurrent ? status : 'loading';
  const visibleSelected = sessionCurrent ? selectedCompany : null;
  const companies = visibleSelected && visibleSelected.id === value && !visibleData.items.some((item) => item.id === value) ? [visibleSelected, ...visibleData.items] : visibleData.items;
  return <div className="association-picker"><label htmlFor="associated-company">{label}</label>
    <div className="association-search"><input id="associated-company-search" aria-label="Search companies" maxLength={100} value={sessionCurrent ? query : ''} onChange={(e) => setQuery(e.target.value)} placeholder="Search accessible companies" /><button type="button" className="secondary-button" disabled={!sessionCurrent} onClick={() => { setPage(1); setTerm(query.trim()); }}>Search</button></div>
    {visibleStatus === 'loading' && <p role="status" className="field-help">Loading companies…</p>}{visibleStatus === 'failed' && <p className="inline-error" role="alert">{error?.status === 404 ? 'Company is unavailable.' : error?.message || 'Could not load companies.'} <button type="button" onClick={() => setReload((x) => x + 1)}>Retry</button></p>}
    <select id="associated-company" value={sessionCurrent ? (value || '') : ''} onChange={(e) => { const company = visibleData.items.find((item) => item.id === e.target.value); if (company) setSelectedCompany(company); onChange(e.target.value); }} aria-label={label} required={required}><option value="">Select a company</option>{companies.map((company) => <option key={company.id} value={company.id}>{company.name}</option>)}</select>
    {visibleData.pagination.totalPages > 1 && <div className="picker-pagination"><button type="button" disabled={visiblePage <= 1 || visibleStatus === 'loading'} onClick={() => setPage((p) => p - 1)}>Previous</button><span>Page {visiblePage} of {visibleData.pagination.totalPages}</span><button type="button" disabled={visiblePage >= visibleData.pagination.totalPages || visibleStatus === 'loading'} onClick={() => setPage((p) => p + 1)}>Next</button></div>}
    {visibleStatus === 'succeeded' && visibleData.items.length === 0 && <p className="field-help">No accessible {includeArchived ? '' : 'active '}companies found.</p>}
  </div>;
}

export function ContactPicker({ companyId, value, onChange }) {
  const sessionGeneration = useAppSelector((state) => state.companies?.sessionGeneration ?? 0);
  const sessionRef = useRef(sessionGeneration);
  sessionRef.current = sessionGeneration;
  const [stateGeneration, setStateGeneration] = useState(sessionGeneration);
  const [page, setPage] = useState(1); const [items, setItems] = useState([]); const [pages, setPages] = useState(0); const [status, setStatus] = useState('idle'); const [error, setError] = useState(null); const [reload, setReload] = useState(0); const [selectedContact, setSelectedContact] = useState(null);
  const sessionCurrent = stateGeneration === sessionGeneration;

  useLayoutEffect(() => {
    if (sessionCurrent) return;
    setPage(1); setItems([]); setPages(0); setStatus(companyId ? 'loading' : 'idle'); setError(null); setReload(0); setSelectedContact(null); onChange('');
    setStateGeneration(sessionGeneration);
  }, [sessionCurrent, sessionGeneration]);
  useEffect(() => { setPage(1); }, [companyId]);
  useEffect(() => {
    if (!sessionCurrent) return undefined;
    if (!value || items.some((item) => item.id === value)) { setSelectedContact(null); return undefined; }
    let active = true; const requestGeneration = sessionGeneration;
    contactService.get(value).then((contact) => { if (active && sessionRef.current === requestGeneration && contact.companyId === companyId) setSelectedContact(contact); })
      .catch(() => { if (active && sessionRef.current === requestGeneration) setSelectedContact(null); });
    return () => { active = false; };
  }, [value, companyId, items, sessionGeneration, stateGeneration, sessionCurrent]);
  useEffect(() => {
    if (!sessionCurrent) return undefined;
    if (!companyId) { setItems([]); setPages(0); setStatus('idle'); setError(null); return undefined; }
    let active = true; const requestGeneration = sessionGeneration; setStatus('loading'); setError(null);
    contactService.list({ companyId, page, limit: 25, sortBy: 'firstName', sortOrder: 'asc' })
      .then((result) => { if (active && sessionRef.current === requestGeneration) { setItems(result.items); setPages(result.pagination.totalPages); setStatus('succeeded'); } })
      .catch((reason) => { if (active && sessionRef.current === requestGeneration) { setError(reason); setStatus('failed'); } });
    return () => { active = false; };
  }, [companyId, page, reload, sessionGeneration, stateGeneration, sessionCurrent]);
  const visibleItems = sessionCurrent ? items : [];
  const visibleSelected = sessionCurrent ? selectedContact : null;
  const visiblePages = sessionCurrent ? pages : 0; const visiblePage = sessionCurrent ? page : 1; const visibleStatus = sessionCurrent ? status : companyId ? 'loading' : 'idle';
  const visibleContacts = visibleSelected && !visibleItems.some((item) => item.id === visibleSelected.id) ? [visibleSelected, ...visibleItems] : visibleItems;
  return <div className="association-picker"><label htmlFor="lead-contact">Contact (optional)</label><select id="lead-contact" value={sessionCurrent ? (value || '') : ''} disabled={!companyId || visibleStatus === 'loading'} onChange={(e) => onChange(e.target.value)}><option value="">No contact</option>{visibleContacts.map((contact) => <option key={contact.id} value={contact.id}>{contact.firstName} {contact.lastName}{contact.email ? ` · ${contact.email}` : ''}</option>)}</select>
    {visibleStatus === 'loading' && <p className="field-help" role="status">Loading contacts…</p>}{visibleStatus === 'failed' && <p className="inline-error" role="alert">{error?.message || 'Could not load contacts.'}<button type="button" onClick={() => setReload((x) => x + 1)}>Retry</button></p>}
    {visiblePages > 1 && <div className="picker-pagination"><button type="button" disabled={visiblePage <= 1} onClick={() => setPage((p) => p - 1)}>Previous</button><span>Page {visiblePage} of {visiblePages}</span><button type="button" disabled={visiblePage >= visiblePages} onClick={() => setPage((p) => p + 1)}>Next</button></div>}
  </div>;
}

export function AssigneePicker({ value, onChange, required = false, currentAssignee = null }) {
  const sessionGeneration = useAppSelector((state) => state.companies?.sessionGeneration ?? 0);
  const sessionRef = useRef(sessionGeneration);
  sessionRef.current = sessionGeneration;
  const [stateGeneration, setStateGeneration] = useState(sessionGeneration);
  const [page, setPage] = useState(1); const [result, setResult] = useState({ items: [], pagination: { page: 1, totalPages: 0 } }); const [status, setStatus] = useState('loading'); const [error, setError] = useState(null); const [reload, setReload] = useState(0);
  const [selectedPerson, setSelectedPerson] = useState(currentAssignee);
  const sessionCurrent = stateGeneration === sessionGeneration;
  useLayoutEffect(() => {
    if (sessionCurrent) return;
    setPage(1); setResult({ items: [], pagination: { page: 1, totalPages: 0 } }); setStatus('loading'); setError(null); setReload(0); setSelectedPerson(null); onChange('');
    setStateGeneration(sessionGeneration);
  }, [sessionCurrent, sessionGeneration]);
  useEffect(() => {
    if (!sessionCurrent) return undefined;
    let active = true; const requestGeneration = sessionGeneration; setStatus('loading'); setError(null);
    companiesService.eligibleSalesRepresentatives({ page, limit: 100 }).then((data) => { if (active && sessionRef.current === requestGeneration) { setResult(data); setStatus('succeeded'); } })
      .catch((reason) => { if (active && sessionRef.current === requestGeneration) { setError(reason); setStatus('failed'); } });
    return () => { active = false; };
  }, [page, reload, sessionGeneration, stateGeneration, sessionCurrent]);
  useEffect(() => {
    if (!sessionCurrent) return;
    if (!value) setSelectedPerson(null);
    else { const found = result.items.find((person) => person.id === value); if (found) setSelectedPerson(found); else if (currentAssignee?.id === value) setSelectedPerson(currentAssignee); }
  }, [value, result.items, currentAssignee, sessionCurrent]);
  const visibleResult = sessionCurrent ? result : { items: [], pagination: { page: 1, totalPages: 0 } };
  const visibleSelected = sessionCurrent ? selectedPerson : null; const visiblePage = sessionCurrent ? page : 1; const visibleStatus = sessionCurrent ? status : 'loading';
  const visible = visibleSelected && visibleSelected.id === value && !visibleResult.items.some((person) => person.id === value) ? [visibleSelected, ...visibleResult.items] : visibleResult.items;
  return <div className="association-picker"><label htmlFor="lead-assignee">Primary sales representative{required ? ' *' : ''}</label><select id="lead-assignee" value={sessionCurrent ? (value || '') : ''} onChange={(e) => { const person = visibleResult.items.find((item) => item.id === e.target.value); if (person) setSelectedPerson(person); onChange(e.target.value); }} required={required}><option value="">Select representative</option>{visible.map((person) => <option key={person.id} value={person.id}>{person.firstName} {person.lastName}</option>)}</select>
    {visibleStatus === 'loading' && <p role="status" className="field-help">Loading eligible representatives…</p>}{visibleStatus === 'failed' && <p role="alert" className="inline-error">{error?.message || 'Could not load representatives.'} <button type="button" onClick={() => setReload((x) => x + 1)}>Retry</button></p>}{visibleStatus === 'succeeded' && visibleResult.items.length === 0 && <p className="field-help">No active Sales Representatives found.</p>}
    {visibleResult.pagination.totalPages > 1 && <div className="picker-pagination"><button type="button" disabled={visiblePage <= 1} onClick={() => setPage((p) => p - 1)}>Previous</button><span>Page {visiblePage} of {visibleResult.pagination.totalPages}</span><button type="button" disabled={visiblePage >= visibleResult.pagination.totalPages} onClick={() => setPage((p) => p + 1)}>Next</button></div>}
  </div>;
}
