import { useCallback, useEffect, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useAppDispatch, useAppSelector } from '../../app/hooks.js';
import { ROLES } from './roles.js';
import { fetchCompanies, fetchEligibleRepresentatives } from './companiesSlice.js';

const initialFilters = {
  page: 1, limit: 25, search: '', status: '', industry: '', companySize: '',
  assignedTo: '', isArchived: false, sortBy: 'updatedAt', sortOrder: 'desc',
};
const managerRoles = [ROLES.ADMIN, ROLES.SALES_MANAGER];
const createRoles = [...managerRoles, ROLES.SALES_REPRESENTATIVE];

function locationText(location) {
  return location ? [location.city, location.state, location.country].filter(Boolean).join(', ') || '—' : '—';
}

export function CompanyListPage() {
  const dispatch = useAppDispatch();
  const navigate = useNavigate();
  const location = useLocation();
  const user = useAppSelector((state) => state.auth.user);
  const { items, pagination, status, error } = useAppSelector((state) => state.companies.list);
  const { items: representatives, pagination: representativePagination, status: representativeStatus, error: representativeError } = useAppSelector((state) => state.companies.representatives);
  const [filters, setFilters] = useState(initialFilters);
  const [searchInput, setSearchInput] = useState('');
  const [representativePage, setRepresentativePage] = useState(1);
  const [selectedRepresentative, setSelectedRepresentative] = useState(null);
  const isManager = managerRoles.includes(user?.role);
  const canCreate = createRoles.includes(user?.role);
  const isMarketing = user?.role === ROLES.MARKETING_MANAGER;
  const hasAppliedFilters = Boolean(filters.search || filters.status || filters.industry || filters.companySize || filters.assignedTo || (isManager && filters.isArchived));

  const load = useCallback(() => {
    const params = { ...filters };
    for (const key of ['status', 'industry', 'companySize', 'assignedTo']) if (!params[key]) delete params[key];
    if (!isManager) delete params.isArchived;
    return dispatch(fetchCompanies({ params }));
  }, [dispatch, filters, isManager]);

  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    if (isManager) dispatch(fetchEligibleRepresentatives({ page: representativePage, limit: 100 }));
  }, [dispatch, isManager, representativePage]);

  function setFilter(name, value) {
    setFilters((current) => ({ ...current, [name]: value, page: 1 }));
  }

  function submitSearch(event) {
    event.preventDefault();
    setFilters((current) => ({ ...current, search: searchInput.trim(), page: 1 }));
  }

  function resetFilters() {
    setSearchInput('');
    setFilters(initialFilters);
  }

  const rows = items.map((company) => (
    <tr key={company.id}>
      <td><Link className="company-name-link" to={`/companies/${company.id}`}>{company.name}</Link><span className="table-secondary">{company.website || 'No website'}</span></td>
      <td>{company.industry || '—'}</td>
      <td>{locationText(company.location)}</td>
      <td>{company.companySize || '—'}</td>
      <td><span className={`company-status status-${company.status?.toLowerCase()}`}>{company.status}</span>{company.isArchived && <span className="archive-tag">Archived</span>}</td>
      {!isMarketing && <td>{company.assignedTo ? `${company.assignedTo.firstName} ${company.assignedTo.lastName}` : 'Unassigned'}</td>}
      {!isMarketing && <td>{company.intentScore === undefined || company.intentScore === null
        ? <span className="intent-unscored">Not scored</span>
        : <span className={`intent-score intent-${String(company.intentClassification || 'unclassified').toLowerCase()}`}><strong>{company.intentScore}</strong><span>{company.intentClassification || 'Unclassified'}</span></span>}</td>}
      <td><Link className="row-action" to={`/companies/${company.id}`}>View</Link></td>
    </tr>
  ));

  return (
    <section className="page-content company-page">
      <div className="page-heading">
        <div><p className="eyebrow">ACCOUNT MANAGEMENT</p><h1>Companies</h1><p className="muted">Manage company accounts and ownership in one place.</p></div>
        {canCreate && <button type="button" className="primary-button" onClick={() => navigate('/companies/new')}>Add company <span aria-hidden="true">＋</span></button>}
      </div>

      <form className="company-toolbar" onSubmit={submitSearch}>
        <div className="search-control"><label className="visually-hidden" htmlFor="companySearch">Search companies</label><input id="companySearch" type="search" maxLength={100} placeholder="Search name or website" value={searchInput} onChange={(event) => setSearchInput(event.target.value)} /><button className="secondary-button" type="submit">Search</button></div>
        <div className="filter-row">
          <label>Status<select aria-label="Filter by status" value={filters.status} onChange={(event) => setFilter('status', event.target.value)}><option value="">All statuses</option><option>Prospect</option><option>Customer</option><option>Inactive</option></select></label>
          <label>Industry<input aria-label="Filter by industry" maxLength={100} value={filters.industry} onChange={(event) => setFilter('industry', event.target.value)} placeholder="Any industry" /></label>
          <label>Size<select aria-label="Filter by company size" value={filters.companySize} onChange={(event) => setFilter('companySize', event.target.value)}><option value="">All sizes</option><option>Small</option><option>Medium</option><option>Large</option><option>Enterprise</option></select></label>
          {isManager && <>
            <div className="representative-filter">
              <label htmlFor="companyRepresentative">Representative</label>
              <select id="companyRepresentative" aria-label="Filter by representative" value={filters.assignedTo} onChange={(event) => {
                const nextValue = event.target.value;
                setSelectedRepresentative(representatives.find((person) => person.id === nextValue)
                  || (nextValue === filters.assignedTo ? selectedRepresentative : null));
                setFilter('assignedTo', nextValue);
              }}>
                <option value="">All representatives</option><option value="unassigned">Unassigned</option>
                {filters.assignedTo && filters.assignedTo !== 'unassigned'
                  && selectedRepresentative?.id === filters.assignedTo
                  && !representatives.some((person) => person.id === filters.assignedTo)
                  && <option value={selectedRepresentative.id}>{selectedRepresentative.firstName} {selectedRepresentative.lastName}</option>}
                {representatives.map((person) => <option key={person.id} value={person.id}>{person.firstName} {person.lastName}</option>)}
              </select>
              {representativeStatus === 'loading' && <span className="field-help" role="status">Loading representatives…</span>}
              {representativeStatus === 'failed' && <span className="inline-error" role="alert">{representativeError?.message || 'Could not load representatives.'} <button type="button" onClick={() => dispatch(fetchEligibleRepresentatives({ page: representativePage, limit: 100 }))}>Retry</button></span>}
              {representativeStatus === 'succeeded' && representativePagination.totalItems === 0 && <span className="field-help">No active Sales Representatives are available.</span>}
              {representativePagination.totalPages > 1 && <span className="picker-pagination">
                <button type="button" disabled={representativePage <= 1 || representativeStatus === 'loading'} onClick={() => setRepresentativePage((current) => current - 1)}>Previous representative page</button>
                <span>Page {representativePage} of {representativePagination.totalPages}</span>
                <button type="button" disabled={representativePage >= representativePagination.totalPages || representativeStatus === 'loading'} onClick={() => setRepresentativePage((current) => current + 1)}>Next representative page</button>
              </span>}
            </div>
            <label>Records<select aria-label="Filter by archive status" value={String(filters.isArchived)} onChange={(event) => setFilter('isArchived', event.target.value === 'true')}><option value="false">Active companies</option><option value="true">Archived companies</option></select></label>
          </>}
          <label>Sort by<select aria-label="Sort companies by" value={filters.sortBy} onChange={(event) => setFilter('sortBy', event.target.value)}><option value="updatedAt">Recently updated</option><option value="name">Name</option><option value="industry">Industry</option><option value="status">Status</option><option value="createdAt">Date created</option></select></label>
          <label>Direction<select aria-label="Sort direction" value={filters.sortOrder} onChange={(event) => setFilter('sortOrder', event.target.value)}><option value="desc">Descending</option><option value="asc">Ascending</option></select></label>
          <button type="button" className="text-button" onClick={resetFilters}>Clear filters</button>
        </div>
      </form>

      {location.state?.notice && <p className="success-notice" role="status">{location.state.notice}</p>}
      {status === 'failed' && <div className="company-alert" role="alert"><p>{error?.message || 'Companies could not be loaded.'}</p><button type="button" className="secondary-button" onClick={load}>Try again</button></div>}
      <div className="company-table-card" aria-busy={status === 'loading'}>
        {status === 'loading' && <p className="loading-state" role="status">Loading companies…</p>}
        {status === 'succeeded' && items.length === 0 && <div className="empty-state"><span className="empty-icon" aria-hidden="true">⌕</span><h2>{hasAppliedFilters ? 'No matching companies' : 'No companies yet'}</h2><p>{canCreate ? 'Create a company to start building your account workspace.' : 'Companies will appear here when they are available to your role.'}</p>{canCreate && <button type="button" className="secondary-button" onClick={() => navigate('/companies/new')}>Create a company</button>}</div>}
        {items.length > 0 && <div className="table-scroll"><table className="company-table"><thead><tr><th>Company</th><th>Industry</th><th>Location</th><th>Size</th><th>Status</th>{!isMarketing && <><th>Representative</th><th>Buying intent</th></>}<th><span className="visually-hidden">Actions</span></th></tr></thead><tbody>{rows}</tbody></table></div>}
        {items.length > 0 && <div className="pagination-bar"><span>{pagination.totalItems} companies · Page {pagination.page} of {Math.max(1, pagination.totalPages)}</span><div><button type="button" className="secondary-button" disabled={pagination.page <= 1 || status === 'loading'} onClick={() => setFilters((current) => ({ ...current, page: current.page - 1 }))}>Previous</button><button type="button" className="secondary-button" disabled={pagination.page >= pagination.totalPages || status === 'loading'} onClick={() => setFilters((current) => ({ ...current, page: current.page + 1 }))}>Next</button></div></div>}
      </div>
    </section>
  );
}
