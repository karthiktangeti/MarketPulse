import { useEffect, useState } from 'react';
import { Navigate, useNavigate } from 'react-router-dom';
import { useAppSelector } from '../../app/hooks.js';
import { companiesService } from '../companies/companiesService.js';
import { ROLES } from '../companies/roles.js';
import { contactService } from '../contacts/contactService.js';
import { trackingClient } from './trackingClient.js';

const eligibleRoles = [ROLES.ADMIN, ROLES.SALES_MANAGER, ROLES.SALES_REPRESENTATIVE];

export function DemoContactSelectPage() {
  const navigate = useNavigate();
  const user = useAppSelector((state) => state.auth.user);
  const sessionGeneration = useAppSelector((state) => state.contacts.sessionGeneration);
  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [reloadKey, setReloadKey] = useState(0);
  const [startingContactId, setStartingContactId] = useState(null);
  const [result, setResult] = useState({ status: 'loading', items: [], pagination: null, error: null });
  const [companies, setCompanies] = useState({});

  useEffect(() => {
    if (!eligibleRoles.includes(user?.role)) return undefined;
    let active = true;
    setResult({ status: 'loading', items: [], pagination: null, error: null });
    setCompanies({});
    contactService.list({ page, limit: 25, sortBy: 'firstName', sortOrder: 'asc', ...(search ? { search } : {}) }, user?.role)
      .then(async (data) => {
        const ids = [...new Set(data.items.map((contact) => contact.companyId).filter(Boolean))];
        const companyEntries = await Promise.all(ids.map(async (id) => {
          try { return [id, await companiesService.get(id)]; }
          catch { return [id, null]; }
        }));
        if (!active) return;
        setCompanies(Object.fromEntries(companyEntries));
        setResult({ status: 'succeeded', ...data, error: null });
      })
      .catch((error) => {
        if (active) setResult({ status: 'failed', items: [], pagination: null, error });
      });
    return () => { active = false; };
  }, [page, search, reloadKey, sessionGeneration, user?.id, user?.role]);

  if (!eligibleRoles.includes(user?.role)) return <Navigate to="/dashboard" replace />;

  function applySearch(event) {
    event.preventDefault();
    setPage(1);
    setSearch(searchInput.trim());
  }

  async function startDemo(contact) {
    const company = companies[contact.companyId];
    if (!contact.email || !company || company.isArchived === true) return;
    setStartingContactId(contact.id);
    try {
      await trackingClient.prepareContactDemo(contact.id);
      navigate('/demo', { state: {
        contactId: contact.id,
        contactName: `${contact.firstName} ${contact.lastName}`.trim(),
        companyName: company.name,
      } });
    } finally {
      setStartingContactId(null);
    }
  }

  return <section className="page-content company-page demo-contact-select-page">
    <div className="page-heading"><div><p className="eyebrow">WEBSITE DEMO</p><h1>Select a contact</h1><p className="muted">Choose an existing contact to simulate a consented website visit for its associated Company.</p></div></div>
    <div className="demo-selection-notice"><strong>Demonstration only</strong><span>Activity is simulated for the selected contact and is not proof that the real person performed these actions. Their email is used only to select their existing MarketPulse record; it is never sent with tracking events.</span></div>
    <form className="company-toolbar" onSubmit={applySearch}><div className="search-control"><label htmlFor="demo-contact-search" className="visually-hidden">Search contacts</label><input id="demo-contact-search" type="search" maxLength={100} value={searchInput} onChange={(event) => setSearchInput(event.target.value)} placeholder="Search name, email, or phone"/><button className="secondary-button" type="submit">Search</button></div></form>
    <div className="company-table-card" aria-busy={result.status === 'loading'}>
      {result.status === 'loading' && <p role="status" className="loading-state">Loading accessible contacts…</p>}
      {result.status === 'failed' && <div className="company-alert" role="alert"><span>{result.error?.message || 'Contacts could not be loaded.'}</span><button type="button" className="secondary-button" onClick={() => setReloadKey((value) => value + 1)}>Retry</button></div>}
      {result.status === 'succeeded' && result.items.length === 0 && <div className="empty-state"><h2>No contacts found</h2><p>{search ? 'Try another search.' : 'Add a contact with an email address before starting a Website Demo.'}</p></div>}
      {result.status === 'succeeded' && result.items.length > 0 && <>
        <div className="table-scroll"><table className="company-table"><thead><tr><th>Contact</th><th>Email</th><th>Company</th><th>Action</th></tr></thead><tbody>
          {result.items.map((contact) => {
            const company = companies[contact.companyId];
            const available = Boolean(contact.email && company && company.isArchived !== true);
            return <tr key={contact.id}><td>{contact.firstName} {contact.lastName}</td><td>{contact.email || 'Email required'}</td><td>{company?.name || (company === null ? 'Company unavailable' : 'Loading company…')}</td><td><button type="button" className="row-action demo-start-contact" disabled={!available || startingContactId !== null} onClick={() => startDemo(contact)}>{startingContactId === contact.id ? 'Preparing…' : 'Start demo'}</button></td></tr>;
          })}
        </tbody></table></div>
        {result.pagination?.totalPages > 1 && <div className="pagination-bar"><span>{result.pagination.totalItems} contacts · Page {page} of {result.pagination.totalPages}</span><div><button className="secondary-button" type="button" disabled={page <= 1} onClick={() => setPage((value) => value - 1)}>Previous</button><button className="secondary-button" type="button" disabled={page >= result.pagination.totalPages} onClick={() => setPage((value) => value + 1)}>Next</button></div></div>}
      </>}
    </div>
  </section>;
}
