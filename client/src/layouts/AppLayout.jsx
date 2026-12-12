import { useEffect, useRef, useState } from 'react';
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { useDispatch, useSelector } from 'react-redux';
import { clearCredentials } from '../features/auth/authSlice.js';
import { logout } from '../features/auth/authService.js';
import { Brand } from '../components/ui/Brand.jsx';
import { notificationsService } from '../features/notifications/notificationsService.js';
import { connectNotificationSocket } from '../features/notifications/notificationSocket.js';

const links = [
  ['Dashboard', '/dashboard', '\u25EB'], ['Companies', '/companies', '\u25A4'],
  ['Website Demo', '/website-demo', '\u25A3'],
  ['Contacts', '/contacts', '\u2659'], ['Leads', '/leads', '\u223F'],
  ['Activities', '/activities', '\u25F7'], ['Campaigns', '/campaigns', '\u25C8'],
  ['Tasks', '/tasks', '\u2713'], ['Notifications', '/notifications', '\u2667'], ['Users', '/users', '\u2659'],
];

export function AppLayout() {
  const [menuOpen, setMenuOpen] = useState(false);
  const menuToggleRef = useRef(null);
  const sidebarRef = useRef(null);
  const drawerWasOpenRef = useRef(false);
  const user = useSelector((state) => state.auth.user);
  const dispatch = useDispatch();
  const navigate = useNavigate();
  const location = useLocation();
  const [unreadCount, setUnreadCount] = useState(0);
  const [logoutError, setLogoutError] = useState('');
  const userId = user?.id;
  const accessToken = useSelector((state) => state.auth.accessToken);
  const displayName = user ? `${user.firstName} ${user.lastName}` : 'Workspace user';
  const visibleLinks = links.filter(([, path]) => {
    if (path === '/users' && user?.role !== 'Admin') return false;
    if (user?.role === 'Marketing Manager' && (path === '/tasks' || path === '/website-demo')) return false;
    return true;
  });

  function closeMenu() {
    setMenuOpen(false);
  }

  async function signOut() {
    setLogoutError('');
    try {
      await logout();
      dispatch(clearCredentials());
      navigate('/login', { replace: true });
    } catch (error) {
      if (error?.status === 401) {
        dispatch(clearCredentials());
        navigate('/login', { replace: true });
        return;
      }
      setLogoutError('Could not safely end the session. Check your connection and try again.');
    }
  }

  useEffect(() => {
    if (!userId) { setUnreadCount(0); return undefined; }
    let active = true;
    const refresh = () => notificationsService.unreadCount().then((count) => { if (active) setUnreadCount(count); }).catch(() => {});
    const handleNotificationChange = () => refresh();
    refresh();
    const timer = window.setInterval(refresh, 60000);
    window.addEventListener('marketpulse:notifications-updated', handleNotificationChange);
    window.addEventListener('marketpulse:notification-received', handleNotificationChange);
    return () => { active = false; window.clearInterval(timer); window.removeEventListener('marketpulse:notifications-updated', handleNotificationChange); window.removeEventListener('marketpulse:notification-received', handleNotificationChange); };
  }, [userId, location.pathname]);

  useEffect(() => {
    if (!userId) return undefined;
    return connectNotificationSocket(accessToken, (notification) => {
      window.dispatchEvent(new CustomEvent('marketpulse:notification-received', { detail: notification }));
    });
  }, [accessToken, userId]);

  useEffect(() => {
    if (!menuOpen) {
      if (drawerWasOpenRef.current) {
        drawerWasOpenRef.current = false;
        if (menuToggleRef.current && window.getComputedStyle(menuToggleRef.current).display !== 'none') {
          menuToggleRef.current.focus();
        } else {
          sidebarRef.current?.querySelector('a')?.focus();
        }
      }
      return undefined;
    }

    drawerWasOpenRef.current = true;
    (sidebarRef.current?.querySelector('a') || sidebarRef.current)?.focus();
    function handleKeyDown(event) {
      if (event.key === 'Escape') {
        closeMenu();
        return;
      }
      if (event.key !== 'Tab') return;

      const focusable = sidebarRef.current?.querySelectorAll('a[href], button:not([disabled]), [tabindex]:not([tabindex="-1"])') || [];
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (!first || !last) {
        event.preventDefault();
        sidebarRef.current?.focus();
        return;
      }

      if (!sidebarRef.current.contains(document.activeElement)) {
        event.preventDefault();
        first.focus();
      } else if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    }
    function handleResize() {
      if (window.innerWidth > 700) closeMenu();
    }

    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('resize', handleResize);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('resize', handleResize);
    };
  }, [menuOpen]);

  function blockBackgroundInteraction(event) {
    if (menuOpen) {
      event.preventDefault();
      event.stopPropagation();
    }
  }

  return (
    <div className="app-shell">
      {menuOpen && <button type="button" className="mobile-scrim" aria-hidden="true" tabIndex={-1} onClick={closeMenu} />}
      <aside ref={sidebarRef} id="primary-navigation" className={`sidebar ${menuOpen ? 'sidebar-open' : ''}`} tabIndex={menuOpen ? -1 : undefined} role={menuOpen ? 'dialog' : undefined} aria-modal={menuOpen ? 'true' : undefined} aria-label={menuOpen ? 'Workspace navigation' : undefined}>
        <Brand />
        {menuOpen && <button type="button" className="drawer-close" onClick={closeMenu}>Close navigation</button>}
        <p className="nav-caption">WORKSPACE</p>
        <nav className="side-nav" aria-label="Main navigation">
          {visibleLinks.map(([label, path, icon]) => (
            <NavLink key={path} to={path} onClick={closeMenu} className={({ isActive }) => `nav-link ${isActive ? 'nav-link-active' : ''}`}>
              <span className="nav-icon" aria-hidden="true">{icon}</span>{label}{label === 'Notifications' && unreadCount > 0 && <span className="notification-badge" aria-label={`${unreadCount} unread notifications`}>{unreadCount > 99 ? '99+' : unreadCount}</span>}
            </NavLink>
          ))}
        </nav>
        <div className="sidebar-bottom">
          <NavLink to="/settings" onClick={closeMenu} className={({ isActive }) => `nav-link ${isActive ? 'nav-link-active' : ''}`}>
            <span className="nav-icon" aria-hidden="true">{'\u2699'}</span>Settings
          </NavLink>
          <div className="sidebar-note"><span className="pulse-dot" />Workspace foundation<br /><small>Phase 5 preview</small></div>
        </div>
      </aside>
      <div className="main-column" inert={menuOpen ? true : undefined} onClickCapture={blockBackgroundInteraction}>
        <header className="topbar">
          <button ref={menuToggleRef} type="button" className="menu-toggle" onClick={() => setMenuOpen(true)} aria-label="Open navigation" aria-expanded={menuOpen} aria-controls="primary-navigation">Menu</button>
          <div className="breadcrumb"><span>Workspace</span><span className="breadcrumb-separator">/</span><strong>Overview</strong></div>
          <div className="topbar-actions">
            <span className="environment-tag">PREVIEW</span>
            <div className="user-menu">
              <div className="avatar" aria-hidden="true">{user?.firstName?.[0] || 'M'}</div>
              <div className="user-copy"><strong>{displayName}</strong><span>{user?.role || 'Account'}</span></div>
              <button type="button" className="signout-button" onClick={signOut}>Sign out</button>
            </div>
            {logoutError && <span role="alert" className="logout-error">{logoutError}</span>}
          </div>
        </header>
        <main className="main-content"><Outlet /></main>
      </div>
    </div>
  );
}
