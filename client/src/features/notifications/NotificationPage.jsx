import { useCallback, useEffect, useState } from 'react';
import { useAppSelector } from '../../app/hooks.js';
import { notificationsService } from './notificationsService.js';

export function NotificationPage() {
  const userId = useAppSelector((state) => state.auth.user?.id);
  const role = useAppSelector((state) => state.auth.user?.role);
  const ownerKey = `${userId || ''}:${role || ''}`;
  const [items, setItems] = useState([]); const [dataOwner, setDataOwner] = useState(null); const [page, setPage] = useState(1); const [pages, setPages] = useState(0); const [unreadCount, setUnreadCount] = useState(0); const [loading, setLoading] = useState(true); const [error, setError] = useState(''); const [success, setSuccess] = useState(''); const [busy, setBusy] = useState(false); const [reload, setReload] = useState(0);
  const load = useCallback(async (active) => {
    setLoading(true); setError('');
    try { const result = await notificationsService.list({ page, limit: 25 }); if (active()) { setItems(result.items); setPages(result.pagination.totalPages); setUnreadCount(result.unreadCount); setDataOwner(ownerKey); } }
    catch { if (active()) setError('Notifications could not be loaded. Please try again.'); }
    finally { if (active()) setLoading(false); }
  }, [page, reload, ownerKey]);
  useEffect(() => { let active = true; load(() => active); return () => { active = false; }; }, [load]);
  useEffect(() => {
    function receive(event) {
      const notification = event.detail;
      if (!notification || typeof notification.id !== 'string' || typeof notification.title !== 'string' || typeof notification.message !== 'string') return;
      if (dataOwner !== ownerKey || page !== 1) { setReload((value) => value + 1); return; }
      if (items.some((item) => item.id === notification.id)) return;
      setItems((current) => [notification, ...current].slice(0, 25));
      if (notification.isRead !== true) setUnreadCount((count) => count + 1);
    }
    window.addEventListener('marketpulse:notification-received', receive);
    return () => window.removeEventListener('marketpulse:notification-received', receive);
  }, [dataOwner, items, ownerKey, page]);
  async function markRead(id) { setBusy(true); setError(''); setSuccess(''); try { await notificationsService.markRead(id); setSuccess('Notification marked as read.'); setReload((value) => value + 1); } catch { setError('This notification could not be updated. Please retry.'); } finally { setBusy(false); } }
  async function markAllRead() { setBusy(true); setError(''); setSuccess(''); try { await notificationsService.markAllRead(); setSuccess('All notifications marked as read.'); setReload((value) => value + 1); } catch { setError('Notifications could not be updated. Please retry.'); } finally { setBusy(false); } }
  const visibleItems = dataOwner === ownerKey ? items : [];
  const visibleUnreadCount = dataOwner === ownerKey ? unreadCount : 0;
  return <section className="page-content company-page"><div className="page-heading"><div><p className="eyebrow">WORKSPACE</p><h1>Notifications</h1><p className="muted">Your task updates and workspace alerts.</p></div><button type="button" className="secondary-button" disabled={!visibleUnreadCount || busy} onClick={markAllRead}>Mark all read</button></div>
    {success && <p role="status" className="success-notice">{success}</p>}{error && <div role="alert" className="company-alert"><p>{error}</p><button type="button" className="secondary-button" onClick={() => setReload((value) => value + 1)}>Retry</button></div>}
    <div className="company-table-card">{loading ? <p role="status" className="loading-state">Loading notifications…</p> : !visibleItems.length ? <div className="empty-state"><h2>You’re all caught up</h2><p>No notifications are available.</p></div> : <><ul className="notification-list">{visibleItems.map((item) => <li key={item.id} className={item.isRead ? '' : 'notification-unread'}><div><h2>{item.title}</h2><p>{item.message}</p><time dateTime={item.createdAt}>{new Date(item.createdAt).toLocaleString()}</time></div>{!item.isRead && <button type="button" className="secondary-button" disabled={busy} onClick={() => markRead(item.id)}>Mark read</button>}</li>)}</ul><div className="pagination-bar"><span>Page {page} of {Math.max(1, pages)}</span><div><button className="secondary-button" disabled={page <= 1} onClick={() => setPage((value) => value - 1)}>Previous</button><button className="secondary-button" disabled={page >= pages} onClick={() => setPage((value) => value + 1)}>Next</button></div></div></>}</div>
  </section>;
}
