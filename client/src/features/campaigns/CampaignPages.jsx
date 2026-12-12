import { useCallback, useEffect, useState } from 'react';
import { zodResolver } from '@hookform/resolvers/zod';
import { useForm } from 'react-hook-form';
import { z } from 'zod';
import { Link, Navigate, useNavigate, useParams } from 'react-router-dom';
import { useAppSelector } from '../../app/hooks.js';
import { PrimaryButton } from '../../components/ui/PrimaryButton.jsx';
import { companiesService } from '../companies/companiesService.js';
import { ROLES } from '../companies/roles.js';
import { campaignsService } from './campaignsService.js';

const writers = [ROLES.ADMIN, ROLES.MARKETING_MANAGER];
const statuses = ['Draft', 'Active', 'Completed'];
const schema = z.object({
  name: z.string().trim().min(1).max(200),
  description: z.string().max(4000),
  startDate: z.string(),
  endDate: z.string(),
  status: z.enum(statuses),
  targetIndustry: z.string().max(100),
  targetCity: z.string().max(100),
  targetState: z.string().max(100),
  targetCountry: z.string().max(100),
  minimumIntentScore: z.string().refine((value) => value === '' || (/^\d+$/.test(value) && Number(value) <= 100), 'Use a score from 0 to 100'),
  targetCompanySize: z.enum(['', 'Small', 'Medium', 'Large', 'Enterprise']),
}).superRefine((values, ctx) => {
  if (values.startDate && values.endDate && new Date(values.endDate) < new Date(values.startDate)) {
    ctx.addIssue({ code: 'custom', path: ['endDate'], message: 'End date must be on or after start date' });
  }
});
function apiError(error) { return error?.response?.data?.error || error || { message: 'The request could not be completed.' }; }
function dateValue(value) { return value ? new Date(value).toISOString().slice(0, 10) : ''; }

function CampaignForm({ campaign, onSave, saving, error }) {
  const { register, handleSubmit, formState: { errors, isDirty } } = useForm({
    resolver: zodResolver(schema),
    defaultValues: {
      name: campaign?.name ?? '', description: campaign?.description ?? '', startDate: dateValue(campaign?.startDate), endDate: dateValue(campaign?.endDate), status: campaign?.status ?? 'Draft',
      targetIndustry: campaign?.targetCriteria?.industry ?? '', targetCity: campaign?.targetCriteria?.location?.city ?? '',
      targetState: campaign?.targetCriteria?.location?.state ?? '', targetCountry: campaign?.targetCriteria?.location?.country ?? '',
      minimumIntentScore: campaign?.targetCriteria?.minimumIntentScore == null ? '' : String(campaign.targetCriteria.minimumIntentScore),
      targetCompanySize: campaign?.targetCriteria?.companySize ?? '',
    },
  });
  return <form className="company-form" onSubmit={handleSubmit((values) => onSave({
    name: values.name,
    status: values.status,
    description: values.description.trim() || null,
    startDate: values.startDate ? new Date(`${values.startDate}T00:00:00.000Z`).toISOString() : null,
    endDate: values.endDate ? new Date(`${values.endDate}T00:00:00.000Z`).toISOString() : null,
    targetCriteria: (values.targetIndustry.trim() || values.targetCity.trim() || values.targetState.trim() || values.targetCountry.trim() || values.minimumIntentScore !== '' || values.targetCompanySize)
      ? {
        ...(values.targetIndustry.trim() ? { industry: values.targetIndustry.trim() } : {}),
        ...((values.targetCity.trim() || values.targetState.trim() || values.targetCountry.trim()) ? { location: {
          ...(values.targetCity.trim() ? { city: values.targetCity.trim() } : {}),
          ...(values.targetState.trim() ? { state: values.targetState.trim() } : {}),
          ...(values.targetCountry.trim() ? { country: values.targetCountry.trim() } : {}),
        } } : {}),
        ...(values.minimumIntentScore !== '' ? { minimumIntentScore: Number(values.minimumIntentScore) } : {}),
        ...(values.targetCompanySize ? { companySize: values.targetCompanySize } : {}),
      } : null,
  }))} noValidate>
    <div className="form-grid">
      <div className="company-field"><label htmlFor="campaignName">Campaign name *</label><input id="campaignName" maxLength={200} {...register('name')} aria-invalid={Boolean(errors.name)} />{errors.name && <span className="field-error" role="alert">{errors.name.message}</span>}</div>
      <div className="company-field"><label htmlFor="campaignStatus">Status</label><select id="campaignStatus" {...register('status')}>{statuses.map((status) => <option key={status}>{status}</option>)}</select></div>
      <div className="company-field"><label htmlFor="campaignStart">Start date</label><input id="campaignStart" type="date" {...register('startDate')} aria-invalid={Boolean(errors.startDate)} />{errors.startDate && <span className="field-error" role="alert">{errors.startDate.message}</span>}</div>
      <div className="company-field"><label htmlFor="campaignEnd">End date</label><input id="campaignEnd" type="date" {...register('endDate')} aria-invalid={Boolean(errors.endDate)} />{errors.endDate && <span className="field-error" role="alert">{errors.endDate.message}</span>}</div>
      <div className="company-field"><label htmlFor="targetIndustry">Target industry</label><input id="targetIndustry" maxLength={100} {...register('targetIndustry')} /></div>
      <div className="company-field"><label htmlFor="minimumIntentScore">Minimum intent score</label><input id="minimumIntentScore" inputMode="numeric" {...register('minimumIntentScore')} aria-invalid={Boolean(errors.minimumIntentScore)} />{errors.minimumIntentScore && <span className="field-error" role="alert">{errors.minimumIntentScore.message}</span>}</div>
      <div className="company-field"><label htmlFor="targetCity">Target city</label><input id="targetCity" maxLength={100} {...register('targetCity')} /></div>
      <div className="company-field"><label htmlFor="targetState">Target state / region</label><input id="targetState" maxLength={100} {...register('targetState')} /></div>
      <div className="company-field"><label htmlFor="targetCountry">Target country</label><input id="targetCountry" maxLength={100} {...register('targetCountry')} /></div>
      <div className="company-field"><label htmlFor="targetCompanySize">Target company size</label><select id="targetCompanySize" {...register('targetCompanySize')}><option value="">Any size</option><option>Small</option><option>Medium</option><option>Large</option><option>Enterprise</option></select></div>
      <div className="company-field campaign-description"><label htmlFor="campaignDescription">Description</label><textarea id="campaignDescription" maxLength={4000} rows={5} {...register('description')} /></div>
    </div>
    {error && <p className="form-alert" role="alert">{error.message || 'The campaign could not be saved.'}</p>}
    <div className="form-actions"><Link className="secondary-button" to={campaign ? `/campaigns/${campaign.id}` : '/campaigns'}>Cancel</Link><PrimaryButton type="submit" disabled={saving || (campaign && !isDirty)}>{saving ? 'Saving…' : campaign ? 'Save changes' : 'Create campaign'}</PrimaryButton></div>
  </form>;
}

export function CampaignListPage() {
  const role = useAppSelector((state) => state.auth.user?.role);
  const canWrite = writers.includes(role);
  const [result, setResult] = useState({ items: [], pagination: { page: 1, limit: 25, totalItems: 0, totalPages: 0 } });
  const [status, setStatus] = useState('loading');
  const [error, setError] = useState(null);
  const [filters, setFilters] = useState({ page: 1, limit: 25, search: '', status: '', includeArchived: false });
  const load = useCallback(async () => {
    setStatus('loading'); setError(null);
    try {
      const params = Object.fromEntries(Object.entries(filters).filter(([key, value]) => value !== '' && (key !== 'includeArchived' || value === true)));
      setResult(await campaignsService.list(params));
      setStatus('succeeded');
    }
    catch (failure) { setError(apiError(failure)); setStatus('failed'); }
  }, [filters]);
  useEffect(() => { void load(); }, [load]);
  return <section className="page-content company-page campaign-page">
    <div className="page-heading"><div><p className="eyebrow">MARKETING WORKSPACE</p><h1>Campaigns</h1><p className="muted">Plan and manage company campaign participation.</p></div>{canWrite && <Link className="primary-button" to="/campaigns/new">Create campaign</Link>}</div>
    <form className="company-toolbar" onSubmit={(event) => { event.preventDefault(); setFilters((current) => ({ ...current, page: 1, search: event.currentTarget.elements.search.value.trim() })); }}>
      <div className="search-control"><label className="visually-hidden" htmlFor="campaignSearch">Search campaigns</label><input id="campaignSearch" name="search" maxLength={100} defaultValue={filters.search} placeholder="Search campaign name" /><button className="secondary-button" type="submit">Search</button></div>
      <label>Status<select aria-label="Filter campaigns by status" value={filters.status} onChange={(event) => setFilters((current) => ({ ...current, page: 1, status: event.target.value }))}><option value="">All statuses</option>{statuses.map((value) => <option key={value}>{value}</option>)}</select></label>
      {canWrite && <label>Archive status<select aria-label="Filter archived campaigns" value={String(filters.includeArchived)} onChange={(event) => setFilters((current) => ({ ...current, page: 1, includeArchived: event.target.value === 'true' }))}><option value="false">Active campaigns</option><option value="true">Archived campaigns</option></select></label>}
    </form>
    {status === 'failed' && <div className="company-alert" role="alert"><span>{error?.message || 'Campaigns could not be loaded.'}</span><button className="secondary-button" type="button" onClick={load}>Retry</button></div>}
    <div className="company-table-card" aria-busy={status === 'loading'}>{status === 'loading' && <p className="loading-state" role="status">Loading campaigns…</p>}{status === 'succeeded' && !result.items.length && <div className="empty-state"><h2>No campaigns found</h2><p>Campaigns available to your role will appear here.</p>{canWrite && <Link className="secondary-button" to="/campaigns/new">Create a campaign</Link>}</div>}
      {result.items.length > 0 && <><div className="table-scroll"><table className="company-table"><thead><tr><th>Campaign</th><th>Status</th><th>Start</th><th>End</th><th>Updated</th></tr></thead><tbody>{result.items.map((campaign) => <tr key={campaign.id}><td><Link className="company-name-link" to={`/campaigns/${campaign.id}`}>{campaign.name}</Link><span className="table-secondary">{campaign.description || 'No description'}</span></td><td><span className={`campaign-status campaign-${campaign.status.toLowerCase()}`}>{campaign.status}</span>{campaign.isArchived && <span className="archive-tag">Archived</span>}</td><td>{dateValue(campaign.startDate) || '—'}</td><td>{dateValue(campaign.endDate) || '—'}</td><td>{dateValue(campaign.updatedAt) || '—'}</td></tr>)}</tbody></table></div><div className="pagination-bar"><span>{result.pagination.totalItems} campaigns · Page {result.pagination.page} of {Math.max(result.pagination.totalPages, 1)}</span><div><button className="secondary-button" type="button" disabled={filters.page <= 1 || status === 'loading'} onClick={() => setFilters((current) => ({ ...current, page: current.page - 1 }))}>Previous</button><button className="secondary-button" type="button" disabled={filters.page >= result.pagination.totalPages || status === 'loading'} onClick={() => setFilters((current) => ({ ...current, page: current.page + 1 }))}>Next</button></div></div></>}
    </div>
  </section>;
}

export function CampaignCreatePage() {
  const role = useAppSelector((state) => state.auth.user?.role); const navigate = useNavigate(); const [saving, setSaving] = useState(false); const [error, setError] = useState(null);
  if (!writers.includes(role)) return <Navigate to="/campaigns" replace />;
  async function save(payload) { setSaving(true); setError(null); try { const campaign = await campaignsService.create(payload); navigate(`/campaigns/${campaign.id}`, { state: { notice: 'Campaign created.' } }); } catch (failure) { setError(apiError(failure)); } finally { setSaving(false); } }
  return <section className="page-content company-page"><p className="eyebrow">NEW CAMPAIGN</p><h1>Create campaign</h1><CampaignForm onSave={save} saving={saving} error={error} /></section>;
}

export function CampaignEditPage() {
  const role = useAppSelector((state) => state.auth.user?.role); const { campaignId } = useParams(); const navigate = useNavigate(); const [campaign, setCampaign] = useState(null); const [loading, setLoading] = useState(true); const [saving, setSaving] = useState(false); const [error, setError] = useState(null);
  useEffect(() => { let active = true; campaignsService.get(campaignId).then((value) => { if (active) setCampaign(value); }).catch((failure) => { if (active) setError(apiError(failure)); }).finally(() => { if (active) setLoading(false); }); return () => { active = false; }; }, [campaignId]);
  if (!writers.includes(role)) return <Navigate to="/campaigns" replace />;
  if (loading) return <section className="page-content"><p role="status" className="loading-state">Loading campaign…</p></section>;
  if (error && !campaign) return <section className="page-content"><div role="alert" className="company-alert">{error.message}<button type="button" className="secondary-button" onClick={() => window.location.reload()}>Retry</button></div></section>;
  if (campaign?.isArchived) return <section className="page-content"><h1>{campaign.name}</h1><p role="status" className="archive-notice">Archived campaigns are read-only.</p><Link className="secondary-button" to="/campaigns">Back to campaigns</Link></section>;
  async function save(payload) { setSaving(true); setError(null); try { await campaignsService.update(campaignId, payload); navigate(`/campaigns/${campaignId}`, { state: { notice: 'Campaign updated.' } }); } catch (failure) { setError(apiError(failure)); } finally { setSaving(false); } }
  return <section className="page-content company-page"><p className="eyebrow">EDIT CAMPAIGN</p><h1>{campaign.name}</h1><CampaignForm campaign={campaign} onSave={save} saving={saving} error={error} /></section>;
}

export function CampaignDetailPage() {
  const role = useAppSelector((state) => state.auth.user?.role); const canWrite = writers.includes(role); const { campaignId } = useParams(); const [campaign, setCampaign] = useState(null); const [companies, setCompanies] = useState({ items: [], pagination: { page: 1, limit: 25, totalItems: 0, totalPages: 0 } }); const [available, setAvailable] = useState([]); const [selected, setSelected] = useState(''); const [page, setPage] = useState(1); const [status, setStatus] = useState('loading'); const [error, setError] = useState(null); const [notice, setNotice] = useState('');
  const load = useCallback(async () => { setStatus('loading'); setError(null); try { const [campaignResult, companyResult] = await Promise.all([campaignsService.get(campaignId), campaignsService.listCompanies(campaignId, { page, limit: 25 })]); setCampaign(campaignResult); setCompanies(companyResult); setStatus('succeeded'); } catch (failure) { setError(apiError(failure)); setStatus('failed'); } }, [campaignId, page]);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => { if (canWrite) void companiesService.list({ page: 1, limit: 100, isArchived: false }).then((data) => setAvailable(data.items)).catch(() => setAvailable([])); }, [canWrite]);
  async function add() { if (!selected) return; setError(null); try { await campaignsService.addCompany(campaignId, selected); setSelected(''); setNotice('Company added to campaign.'); await load(); } catch (failure) { setError(apiError(failure)); } }
  async function remove(companyId) { setError(null); try { await campaignsService.removeCompany(campaignId, companyId); setNotice('Company removed from campaign.'); await load(); } catch (failure) { setError(apiError(failure)); } }
  async function archive() { setError(null); try { await campaignsService.archive(campaignId); setNotice('Campaign archived.'); await load(); } catch (failure) { setError(apiError(failure)); } }
  if (status === 'loading' && !campaign) return <section className="page-content"><p role="status" className="loading-state">Loading campaign…</p></section>;
  if (status === 'failed' && !campaign) return <section className="page-content"><div className="company-alert" role="alert"><span>{error?.message || 'Campaign could not be loaded.'}</span><button className="secondary-button" type="button" onClick={load}>Retry</button></div></section>;
  return <section className="page-content company-page campaign-page"><Link className="back-link" to="/campaigns">← Campaigns</Link><div className="page-heading detail-heading"><div><p className="eyebrow">CAMPAIGN</p><h1>{campaign.name}</h1><p className="muted">{campaign.description || 'No description provided.'}</p></div><div className="detail-actions">{canWrite && !campaign.isArchived && <Link className="secondary-button" to={`/campaigns/${campaignId}/edit`}>Edit campaign</Link>}{canWrite && !campaign.isArchived && <button type="button" className="danger-button" onClick={archive}>Archive</button>}</div></div>
    {notice && <p role="status" className="success-notice">{notice}</p>}{campaign.isArchived && <p role="status" className="archive-notice">Archived campaign · Associations are read-only.</p>}{error && <p role="alert" className="company-alert">{error.message}</p>}
    <div className="detail-card"><h2>Campaign details</h2><dl className="detail-grid"><div className="detail-field"><dt>Status</dt><dd><span className={`campaign-status campaign-${campaign.status.toLowerCase()}`}>{campaign.status}</span></dd></div><div className="detail-field"><dt>Start date</dt><dd>{dateValue(campaign.startDate) || '—'}</dd></div><div className="detail-field"><dt>End date</dt><dd>{dateValue(campaign.endDate) || '—'}</dd></div><div className="detail-field"><dt>Target industry</dt><dd>{campaign.targetCriteria?.industry || 'Any'}</dd></div><div className="detail-field"><dt>Target location</dt><dd>{campaign.targetCriteria?.location ? Object.values(campaign.targetCriteria.location).filter(Boolean).join(', ') : 'Any'}</dd></div><div className="detail-field"><dt>Minimum intent</dt><dd>{campaign.targetCriteria?.minimumIntentScore ?? 'Any'}</dd></div><div className="detail-field"><dt>Target company size</dt><dd>{campaign.targetCriteria?.companySize || 'Any'}</dd></div></dl></div>
    <div className="detail-card"><div className="campaign-company-heading"><h2>Associated companies</h2><span>{companies.pagination.totalItems} companies</span></div>{canWrite && !campaign.isArchived && <div className="campaign-add-company"><label htmlFor="campaignCompany">Add company</label><select id="campaignCompany" value={selected} onChange={(event) => setSelected(event.target.value)}><option value="">Select an active company</option>{available.filter((company) => !companies.items.some((item) => item.id === company.id)).map((company) => <option key={company.id} value={company.id}>{company.name}</option>)}</select><PrimaryButton type="button" disabled={!selected} onClick={add}>Add company</PrimaryButton></div>}
      {status === 'loading' && <p role="status" className="loading-state">Loading companies…</p>}{status === 'succeeded' && !companies.items.length && <p className="empty-note">No associated companies.</p>}{companies.items.length > 0 && <div className="table-scroll"><table className="company-table"><thead><tr><th>Company</th><th>Industry</th><th>Status</th><th>Added</th>{canWrite && !campaign.isArchived && <th>Action</th>}</tr></thead><tbody>{companies.items.map((company) => <tr key={company.id}><td><Link className="company-name-link" to={`/companies/${company.id}`}>{company.name}</Link></td><td>{company.industry || '—'}</td><td>{company.status}</td><td>{dateValue(company.addedAt)}</td>{canWrite && !campaign.isArchived && <td><button className="text-button" type="button" onClick={() => remove(company.id)}>Remove</button></td>}</tr>)}</tbody></table></div>}
      {companies.pagination.totalPages > 1 && <div className="pagination-bar"><span>Page {page} of {companies.pagination.totalPages}</span><div><button className="secondary-button" disabled={page <= 1} onClick={() => setPage((value) => value - 1)}>Previous</button><button className="secondary-button" disabled={page >= companies.pagination.totalPages} onClick={() => setPage((value) => value + 1)}>Next</button></div></div>}</div>
  </section>;
}
