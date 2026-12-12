import { useEffect, useState } from 'react';
import { zodResolver } from '@hookform/resolvers/zod';
import { useForm } from 'react-hook-form';
import { z } from 'zod';
import { Link, Navigate, useLocation, useNavigate, useParams } from 'react-router-dom';
import { useAppSelector } from '../../app/hooks.js';
import { AccessibleCompanyPicker, AssigneePicker } from '../shared/AssociationPickers.jsx';
import { companiesService } from '../companies/companiesService.js';
import { ROLES } from '../companies/roles.js';
import { leadService } from '../leads/leadService.js';
import { tasksService } from './tasksService.js';

const statuses = ['Pending', 'In Progress', 'Completed'];
const priorities = ['Low', 'Medium', 'High'];
const schema = z.object({ title: z.string().trim().min(1, 'Enter a task title').max(200), description: z.string().max(5000), companyId: z.string().min(1, 'Choose a Company'), dueDate: z.string().min(1, 'Choose a due date'), status: z.enum(statuses), priority: z.enum(priorities) });
const message = (error) => error?.status === 404 ? 'This task or Company is no longer available.' : error?.status === 403 ? 'You do not have permission to change this task.' : error?.status === 400 ? 'Check the task details and try again.' : 'The request could not be completed. Please try again.';

function TaskForm({ task, onSave }) {
  const role = useAppSelector((state) => state.auth.user?.role);
  const user = useAppSelector((state) => state.auth.user);
  const userId = user?.id;
  const [companyId, setCompanyId] = useState(task?.companyId || '');
  const [leadId, setLeadId] = useState(task?.leadId || '');
  const [leadOptions, setLeadOptions] = useState([]); const [leadPage, setLeadPage] = useState(1); const [leadPages, setLeadPages] = useState(0); const [leadLoading, setLeadLoading] = useState(false);
  const [assignedTo, setAssignedTo] = useState(task?.assignedTo?.id || user?.id || '');
  const [error, setError] = useState(''); const [saving, setSaving] = useState(false);
  const { register, handleSubmit, setValue, formState: { errors } } = useForm({ resolver: zodResolver(schema), defaultValues: { title: task?.title || '', description: task?.description || '', companyId: task?.companyId || '', dueDate: task?.dueDate ? new Date(task.dueDate).toISOString().slice(0, 16) : '', status: task?.status || 'Pending', priority: task?.priority || 'Medium' } });
  useEffect(() => {
    if (!companyId) { setLeadOptions([]); setLeadPages(0); return undefined; }
    let active = true; setLeadLoading(true);
    leadService.list({ companyId, page: leadPage, limit: 25, sortBy: 'title', sortOrder: 'asc' }).then((result) => { if (active) { setLeadOptions(result.items); setLeadPages(result.pagination.totalPages); } }).catch(() => { if (active) { setLeadOptions([]); setLeadPages(0); } }).finally(() => { if (active) setLeadLoading(false); });
    return () => { active = false; };
  }, [companyId, leadPage, userId]);
  async function submit(values) {
    setError(''); setSaving(true);
    try { await onSave({ title: values.title, description: values.description.trim() || null, companyId, ...(task ? { leadId: leadId || null } : leadId ? { leadId } : {}), ...(role === ROLES.SALES_REPRESENTATIVE ? {} : { assignedTo }), dueDate: new Date(values.dueDate).toISOString(), status: values.status, priority: values.priority }); }
    catch (reason) { setError(message(reason)); }
    finally { setSaving(false); }
  }
  return <form className="company-form" onSubmit={handleSubmit(submit)}>
    <div className="form-grid">
      <div className="company-field"><label htmlFor="task-title">Title *</label><input id="task-title" maxLength={200} {...register('title')} aria-invalid={Boolean(errors.title)} />{errors.title && <span className="field-error">{errors.title.message}</span>}</div>
      <div className="company-field"><label htmlFor="task-due">Due date *</label><input id="task-due" type="datetime-local" {...register('dueDate')} aria-invalid={Boolean(errors.dueDate)} />{errors.dueDate && <span className="field-error">{errors.dueDate.message}</span>}</div>
      <div className="company-field"><label htmlFor="task-priority">Priority</label><select id="task-priority" {...register('priority')}>{priorities.map((item) => <option key={item}>{item}</option>)}</select></div>
      <div className="company-field"><label htmlFor="task-status">Status</label><select id="task-status" {...register('status')}>{statuses.map((item) => <option key={item}>{item}</option>)}</select></div>
      <div className="company-field task-description"><label htmlFor="task-description">Description</label><textarea id="task-description" rows={4} maxLength={5000} {...register('description')} /></div>
      <AccessibleCompanyPicker value={companyId} onChange={(value) => { setCompanyId(value); setLeadId(''); setLeadPage(1); setValue('companyId', value, { shouldValidate: true }); }} label="Company *" required />
      <div className="company-field"><label htmlFor="task-lead">Lead (optional)</label><select id="task-lead" value={leadId} disabled={!companyId || leadLoading} onChange={(event) => setLeadId(event.target.value)}><option value="">No Lead</option>{leadOptions.map((lead) => <option key={lead.id} value={lead.id}>{lead.title}</option>)}</select>{leadLoading && <span role="status" className="field-help">Loading Company Leads…</span>}{leadPages > 1 && <div className="picker-pagination"><button type="button" disabled={leadPage <= 1} onClick={() => setLeadPage((page) => page - 1)}>Previous Leads</button><span>Page {leadPage} of {leadPages}</span><button type="button" disabled={leadPage >= leadPages} onClick={() => setLeadPage((page) => page + 1)}>Next Leads</button></div>}</div>
      {role !== ROLES.SALES_REPRESENTATIVE && <AssigneePicker value={assignedTo} onChange={setAssignedTo} required />}
    </div>
    {errors.companyId && <p className="field-error">{errors.companyId.message}</p>}{error && <p role="alert" className="form-alert">{error}</p>}
    <div className="form-actions"><Link className="secondary-button" to="/tasks">Cancel</Link><button className="primary-button" disabled={saving || !companyId || (role !== ROLES.SALES_REPRESENTATIVE && !assignedTo)}>{saving ? 'Saving…' : 'Save task'}</button></div>
  </form>;
}

export function TaskListPage() {
  const location = useLocation();
  const role = useAppSelector((state) => state.auth.user?.role); const userId = useAppSelector((state) => state.auth.user?.id);
  const ownerKey = `${userId || ''}:${role || ''}`;
  const [status, setStatus] = useState(''); const [companyId, setCompanyId] = useState(''); const [assignedTo, setAssignedTo] = useState(''); const [dueFrom, setDueFrom] = useState(''); const [dueTo, setDueTo] = useState(''); const [page, setPage] = useState(1); const [data, setData] = useState(null); const [dataOwner, setDataOwner] = useState(null); const [loading, setLoading] = useState(true); const [error, setError] = useState(''); const [success, setSuccess] = useState(''); const [reload, setReload] = useState(0);
  useEffect(() => { let active = true; setLoading(true); setError(''); tasksService.list({ page, limit: 25, status: status || undefined, companyId: companyId || undefined, assignedTo: assignedTo || undefined, dueFrom: dueFrom ? new Date(`${dueFrom}T00:00:00.000Z`).toISOString() : undefined, dueTo: dueTo ? new Date(`${dueTo}T23:59:59.999Z`).toISOString() : undefined, sortBy: 'dueDate', sortOrder: 'asc' }).then((value) => { if (active) { setData(value); setDataOwner(ownerKey); } }).catch((reason) => { if (active) setError(message(reason)); }).finally(() => { if (active) setLoading(false); }); return () => { active = false; }; }, [page, status, companyId, assignedTo, dueFrom, dueTo, reload, userId, role]);
  const visibleData = dataOwner === ownerKey ? data : null;
  if (role === ROLES.MARKETING_MANAGER) return <Navigate to="/dashboard" replace />;
  async function complete(id) { try { await tasksService.complete(id); setSuccess('Task marked completed.'); setReload((value) => value + 1); } catch (reason) { setError(message(reason)); } }
  return <section className="page-content company-page"><div className="page-heading"><div><p className="eyebrow">WORKSPACE</p><h1>Tasks</h1><p className="muted">Follow-ups and work assigned to your team.</p></div><Link className="primary-button" to="/tasks/new">Create task</Link></div>
    <div className="company-toolbar"><div className="filter-row"><label>Status<select value={status} onChange={(event) => { setPage(1); setStatus(event.target.value); }}><option value="">All statuses</option>{['Pending', 'In Progress', 'Completed', 'Overdue'].map((item) => <option key={item}>{item}</option>)}</select></label><label>Due from<input type="date" value={dueFrom} onChange={(event) => { setPage(1); setDueFrom(event.target.value); }} /></label><label>Due to<input type="date" value={dueTo} onChange={(event) => { setPage(1); setDueTo(event.target.value); }} /></label><AccessibleCompanyPicker value={companyId} onChange={(value) => { setPage(1); setCompanyId(value); }} label="Company filter" />{(role === ROLES.ADMIN || role === ROLES.SALES_MANAGER) && <AssigneePicker value={assignedTo} onChange={(value) => { setPage(1); setAssignedTo(value); }} />}</div></div>
    {(location.state?.notice || success) && <p role="status" className="success-notice">{success || location.state.notice}</p>}{error && <div role="alert" className="company-alert"><p>{error}</p><button type="button" className="secondary-button" onClick={() => setReload((value) => value + 1)}>Retry</button></div>}
    <div className="company-table-card">{loading || !visibleData ? <p role="status" className="loading-state">Loading tasks…</p> : !visibleData.items?.length ? <div className="empty-state"><h2>No tasks found</h2><p>Create a task or adjust the filters.</p></div> : <><div className="table-scroll"><table className="company-table"><thead><tr><th>Task</th><th>Company</th><th>Assignee</th><th>Due</th><th>Status</th><th>Priority</th><th>Actions</th></tr></thead><tbody>{visibleData.items.map((task) => <tr key={task.id}><td><Link className="company-name-link" to={`/tasks/${task.id}`}>{task.title}</Link>{task.description && <span className="table-secondary">{task.description}</span>}</td><td>{task.companyId || 'Lead task'}</td><td>{task.assignedTo ? `${task.assignedTo.firstName} ${task.assignedTo.lastName}` : '—'}</td><td>{new Date(task.dueDate).toLocaleDateString()}</td><td><span className="status-pill">{task.effectiveStatus}</span></td><td>{task.priority}</td><td><Link className="row-action" to={`/tasks/${task.id}/edit`}>Edit</Link>{task.status !== 'Completed' && <button type="button" className="text-button" onClick={() => complete(task.id)}>Complete</button>}</td></tr>)}</tbody></table></div><div className="pagination-bar"><span>Page {visibleData.pagination.page} of {Math.max(1, visibleData.pagination.totalPages)} · {visibleData.pagination.totalItems} tasks</span><div><button className="secondary-button" disabled={page <= 1} onClick={() => setPage((value) => value - 1)}>Previous</button><button className="secondary-button" disabled={page >= visibleData.pagination.totalPages} onClick={() => setPage((value) => value + 1)}>Next</button></div></div></>}</div>
  </section>;
}

export function TaskCreatePage() { const navigate = useNavigate(); const role = useAppSelector((state) => state.auth.user?.role); if (role === ROLES.MARKETING_MANAGER) return <Navigate to="/dashboard" replace />; return <section className="page-content company-page"><Link className="back-link" to="/tasks">← Tasks</Link><p className="eyebrow">NEW WORK ITEM</p><h1>Create task</h1><TaskForm onSave={async (payload) => { await tasksService.create(payload); navigate('/tasks', { state: { notice: 'Task created.' } }); }} /></section>; }

export function TaskEditPage() { const { taskId } = useParams(); const role = useAppSelector((state) => state.auth.user?.role); const userId = useAppSelector((state) => state.auth.user?.id); const ownerKey = `${userId || ''}:${role || ''}`; const [task, setTask] = useState(null); const [loadedFor, setLoadedFor] = useState(null); const [error, setError] = useState(''); const navigate = useNavigate();
  useEffect(() => { let active = true; setTask(null); setError(''); tasksService.get(taskId).then((value) => { if (active) { setTask(value); setLoadedFor(ownerKey); } }).catch((reason) => { if (active) setError(message(reason)); }); return () => { active = false; }; }, [taskId, ownerKey]);
  if (role === ROLES.MARKETING_MANAGER) return <Navigate to="/dashboard" replace />;
  return <section className="page-content company-page"><Link className="back-link" to="/tasks">← Tasks</Link><p className="eyebrow">TASK DETAILS</p><h1>Edit task</h1>{error ? <div role="alert" className="company-alert"><p>{error}</p><Link className="secondary-button" to="/tasks">Back to tasks</Link></div> : !task || loadedFor !== ownerKey ? <p role="status" className="loading-state">Loading task…</p> : <TaskForm task={task} onSave={async (payload) => { await tasksService.update(taskId, payload); navigate(`/tasks/${taskId}`, { replace: true, state: { notice: 'Task changes saved.' } }); }} />}</section>;
}

export function TaskDetailPage() { const { taskId } = useParams(); const location = useLocation(); const role = useAppSelector((state) => state.auth.user?.role); const userId = useAppSelector((state) => state.auth.user?.id); const ownerKey = `${userId || ''}:${role || ''}`; const [task, setTask] = useState(null); const [loadedFor, setLoadedFor] = useState(null); const [error, setError] = useState('');
  async function load() { try { setTask(await tasksService.get(taskId)); setLoadedFor(ownerKey); setError(''); } catch (reason) { setError(message(reason)); } }
  useEffect(() => { let active = true; setTask(null); setError(''); tasksService.get(taskId).then((value) => { if (active) { setTask(value); setLoadedFor(ownerKey); } }).catch((reason) => { if (active) setError(message(reason)); }); return () => { active = false; }; }, [taskId, ownerKey]);
  if (role === ROLES.MARKETING_MANAGER) return <Navigate to="/dashboard" replace />;
  if (error) return <section className="page-content"><div className="company-alert" role="alert"><p>{error}</p><button className="secondary-button" onClick={load}>Retry</button></div></section>;
  if (!task || loadedFor !== ownerKey) return <section className="page-content"><p className="loading-state" role="status">Loading task…</p></section>;
  return <section className="page-content company-page"><Link className="back-link" to="/tasks">← Tasks</Link><div className="page-heading detail-heading"><div><p className="eyebrow">TASK</p><h1>{task.title}</h1><p className="muted">{task.effectiveStatus} · {task.priority} priority</p></div><div className="detail-actions"><Link className="secondary-button" to={`/tasks/${task.id}/edit`}>Edit task</Link></div></div>{location.state?.notice && <p role="status" className="success-notice">{location.state.notice}</p>}<div className="detail-card"><dl className="detail-grid">{[['Description', task.description || '—'], ['Company', task.companyId || 'Lead task'], ['Assignee', task.assignedTo ? `${task.assignedTo.firstName} ${task.assignedTo.lastName}` : '—'], ['Due', new Date(task.dueDate).toLocaleString()], ['Status', task.effectiveStatus], ['Completed', task.completedAt ? new Date(task.completedAt).toLocaleString() : '—']].map(([label, value]) => <div className="detail-field" key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl></div></section>;
}
