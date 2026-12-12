import { useCallback, useEffect, useMemo, useState } from 'react';
import { useAppSelector } from '../../app/hooks.js';
import { analyticsService } from './analyticsService.js';
import { ROLES } from '../companies/roles.js';

const numberFormat = new Intl.NumberFormat();
const metricTitles = { companies: 'Companies', contacts: 'Contacts', leads: 'Leads', campaigns: 'Campaigns' };
const palette = ['#4bb9a7', '#6886d8', '#e1a854', '#d87883', '#8b73c4', '#55a6c9', '#8793a6'];

function MetricCard({ label, value }) {
  return <article className="analytics-metric"><p>{label}</p><strong>{numberFormat.format(value || 0)}</strong></article>;
}

function Distribution({ title, values }) {
  const entries = Object.entries(values || {});
  const total = entries.reduce((sum, [, count]) => sum + (Number(count) || 0), 0);
  return <section className="analytics-card"><h2>{title}</h2>{total === 0 ? <p className="analytics-empty">No data available.</p> : <ul className="analytics-distribution">{entries.map(([name, count], index) => <li key={name}><span><i style={{ background: palette[index % palette.length] }} />{name}</span><strong>{numberFormat.format(count)}</strong><small>{Math.round((count / total) * 100)}%</small></li>)}</ul>}</section>;
}

function TrendChart({ points }) {
  const values = (points || []).map((point) => Number(point.count) || 0);
  const max = Math.max(...values, 1);
  const coords = values.map((value, index) => `${values.length <= 1 ? 50 : 4 + (index / (values.length - 1)) * 92},${94 - (value / max) * 82}`).join(' ');
  return <section className="analytics-card analytics-trend"><h2>Website Activity trend</h2>{values.every((value) => value === 0) ? <p className="analytics-empty">No Activity in this period.</p> : <><svg viewBox="0 0 100 100" role="img" aria-label="Daily website Activity trend" preserveAspectRatio="none"><polyline points={coords} fill="none" stroke="#4bb9a7" strokeWidth="2.5" vectorEffect="non-scaling-stroke" />{values.map((value, index) => <circle key={points[index]?.date} cx={values.length <= 1 ? 50 : 4 + (index / (values.length - 1)) * 92} cy={94 - (value / max) * 82} r="1.5" fill="#4bb9a7" />)}</svg><div className="analytics-trend-labels"><span>{points?.[0]?.date}</span><span>{points?.at(-1)?.date}</span></div></>}</section>;
}

export function DashboardPage() {
  const role = useAppSelector((state) => state.auth.user?.role);
  const marketing = role === ROLES.MARKETING_MANAGER;
  const [days, setDays] = useState(30);
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const load = useCallback(async (active) => {
    setLoading(true);
    setError('');
    try { const result = await analyticsService.dashboard(days); if (active()) setData(result); }
    catch { if (active()) setError('Analytics could not be loaded. Please try again.'); }
    finally { if (active()) setLoading(false); }
  }, [days, attempt]);
  useEffect(() => {
    let current = true;
    load(() => current);
    return () => { current = false; };
  }, [load]);
  const cards = useMemo(() => {
    const totals = data?.totals || {};
    return Object.entries(metricTitles).filter(([key]) => key !== 'contacts' && key !== 'leads' || !marketing).map(([key, label]) => [label, totals[key] || 0]);
  }, [data, marketing]);

  return <section className="page-content analytics-page">
    <div className="page-heading"><div><p className="eyebrow">WORKSPACE</p><h1>Analytics Dashboard</h1><p className="muted">A current view of your workspace activity and performance.</p></div><label className="analytics-period">Period<select aria-label="Activity period" value={days} onChange={(event) => setDays(Number(event.target.value))}><option value="7">Last 7 days</option><option value="30">Last 30 days</option><option value="90">Last 90 days</option></select></label></div>
    {error && <div className="company-alert" role="alert"><p>{error}</p><button className="secondary-button" type="button" onClick={() => setAttempt((value) => value + 1)}>Retry</button></div>}
    {loading && <p className="loading-state" role="status">Loading analytics…</p>}
    {!loading && !error && data && <>
      <div className="analytics-metrics">{cards.map(([label, value]) => <MetricCard key={label} label={label} value={value} />)}{!marketing && <MetricCard label="Open tasks" value={Object.entries(data.tasksByStatus || {}).filter(([status]) => status !== 'Completed').reduce((sum, [, count]) => sum + count, 0)} />}</div>
      <div className="analytics-grid">{!marketing && <Distribution title="Leads by stage" values={data.leadsByStage} />}<Distribution title="Companies by intent" values={data.companiesByIntent} /><Distribution title="Campaigns by status" values={data.campaignsByStatus} /><TrendChart points={data.activityTrends} /></div>
      <section className="analytics-card analytics-recent"><h2>Recent website Activity</h2>{!data.recentActivity?.length ? <p className="analytics-empty">No recent Activity.</p> : <div className="table-scroll"><table className="company-table"><thead><tr><th>Event</th><th>Company</th><th>Page</th><th>Occurred</th></tr></thead><tbody>{data.recentActivity.map((item, index) => <tr key={`${item.occurredAt}-${index}`}><td>{String(item.eventType || '').replaceAll('_', ' ')}</td><td>{item.companyName || 'Visitor'}</td><td>{item.page || '—'}</td><td>{item.occurredAt ? new Date(item.occurredAt).toLocaleString() : '—'}</td></tr>)}</tbody></table></div>}</section>
    </>}
    {!loading && !error && !data && <p className="analytics-empty">Analytics are not available yet.</p>}
  </section>;
}
