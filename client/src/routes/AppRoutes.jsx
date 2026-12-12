import { lazy, Suspense } from 'react';
import { Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { ProtectedRoute } from '../features/auth/ProtectedRoute.jsx';
import { AppLayout } from '../layouts/AppLayout.jsx';
import { LoginPage } from '../pages/LoginPage.jsx';
import { NotFoundPage } from '../pages/NotFoundPage.jsx';
import { PlaceholderPage } from '../pages/PlaceholderPage.jsx';
import { useAppDispatch, useAppSelector } from '../app/hooks.js';
import { restoreSession } from '../features/auth/authThunks.js';
import { ROLES } from '../features/companies/roles.js';
import { DemoBrochurePage, DemoContactPage, DemoHomePage, DemoPricingPage, DemoProductPage, DemoSiteLayout } from '../features/tracking/DemoSite.jsx';

const CompanyListPage = lazy(() => import('../features/companies/CompanyListPage.jsx').then((module) => ({ default: module.CompanyListPage })));
const CompanyDetailPage = lazy(() => import('../features/companies/CompanyDetailPage.jsx').then((module) => ({ default: module.CompanyDetailPage })));
const CompanyCreatePage = lazy(() => import('../features/companies/CompanyCreatePage.jsx').then((module) => ({ default: module.CompanyCreatePage })));
const CompanyEditPage = lazy(() => import('../features/companies/CompanyEditPage.jsx').then((module) => ({ default: module.CompanyEditPage })));
const ContactListPage = lazy(() => import('../features/contacts/ContactPages.jsx').then((module) => ({ default: module.ContactListPage })));
const ContactCreatePage = lazy(() => import('../features/contacts/ContactPages.jsx').then((module) => ({ default: module.ContactCreatePage })));
const ContactDetailPage = lazy(() => import('../features/contacts/ContactPages.jsx').then((module) => ({ default: module.ContactDetailPage })));
const ContactEditPage = lazy(() => import('../features/contacts/ContactPages.jsx').then((module) => ({ default: module.ContactEditPage })));
const LeadListPage = lazy(() => import('../features/leads/LeadPages.jsx').then((module) => ({ default: module.LeadListPage })));
const LeadCreatePage = lazy(() => import('../features/leads/LeadPages.jsx').then((module) => ({ default: module.LeadCreatePage })));
const LeadDetailPage = lazy(() => import('../features/leads/LeadPages.jsx').then((module) => ({ default: module.LeadDetailPage })));
const LeadEditPage = lazy(() => import('../features/leads/LeadPages.jsx').then((module) => ({ default: module.LeadEditPage })));
const CampaignListPage = lazy(() => import('../features/campaigns/CampaignPages.jsx').then((module) => ({ default: module.CampaignListPage })));
const CampaignCreatePage = lazy(() => import('../features/campaigns/CampaignPages.jsx').then((module) => ({ default: module.CampaignCreatePage })));
const CampaignDetailPage = lazy(() => import('../features/campaigns/CampaignPages.jsx').then((module) => ({ default: module.CampaignDetailPage })));
const CampaignEditPage = lazy(() => import('../features/campaigns/CampaignPages.jsx').then((module) => ({ default: module.CampaignEditPage })));
const DashboardPage = lazy(() => import('../features/analytics/DashboardPage.jsx').then((module) => ({ default: module.DashboardPage })));
const TaskListPage = lazy(() => import('../features/tasks/TaskPages.jsx').then((module) => ({ default: module.TaskListPage })));
const TaskCreatePage = lazy(() => import('../features/tasks/TaskPages.jsx').then((module) => ({ default: module.TaskCreatePage })));
const TaskDetailPage = lazy(() => import('../features/tasks/TaskPages.jsx').then((module) => ({ default: module.TaskDetailPage })));
const TaskEditPage = lazy(() => import('../features/tasks/TaskPages.jsx').then((module) => ({ default: module.TaskEditPage })));
const NotificationPage = lazy(() => import('../features/notifications/NotificationPage.jsx').then((module) => ({ default: module.NotificationPage })));
const DemoContactSelectPage = lazy(() => import('../features/tracking/DemoContactSelectPage.jsx').then((module) => ({ default: module.DemoContactSelectPage })));
const PasswordChangePage = lazy(() => import('../features/auth/PasswordChangePage.jsx').then((module) => ({ default: module.PasswordChangePage })));
const UsersPage = lazy(() => import('../features/users/UsersPage.jsx').then((module) => ({ default: module.UsersPage })));

function CompanyRoute({ children }) {
  return <Suspense fallback={<section className="page-content"><p className="loading-state" role="status">Loading company workspace…</p></section>}>{children}</Suspense>;
}
function FeatureRoute({ children, feature }) {
  return <Suspense fallback={<section className="page-content"><p className="loading-state" role="status">Loading {feature} workspace…</p></section>}>{children}</Suspense>;
}
function LeadRoleRoute({ children }) {
  const role = useAppSelector((state) => state.auth.user?.role);
  return role === ROLES.MARKETING_MANAGER ? <Navigate to="/dashboard" replace /> : children;
}

function AdminRoute({ children }) {
  const role = useAppSelector((state) => state.auth.user?.role);
  return role === ROLES.ADMIN ? children : <Navigate to="/dashboard" replace />;
}

export function AppRoutes() {
  const location = useLocation();
  const dispatch = useAppDispatch();
  const authStatus = useAppSelector((state) => state.auth.status ?? (state.auth.accessToken ? 'authenticated' : 'anonymous'));
  const passwordChangeRequired = useAppSelector((state) => state.auth.passwordChangeRequired === true);
  if (authStatus === 'idle' || authStatus === 'restoring') return <main className="login-page"><p role="status" className="loading-state">Restoring your workspace session…</p></main>;
  if (passwordChangeRequired && location.pathname !== '/change-password') return <Navigate to="/change-password" replace />;
  if (authStatus === 'error') return <main className="login-page"><section className="login-panel"><p className="eyebrow">SESSION CHECK</p><h1>Session could not be verified</h1><p className="muted">We could not confirm your workspace session. Retry the check before continuing.</p><button type="button" className="primary-button" onClick={() => dispatch(restoreSession())}>Retry session check</button></section></main>;
  return (
    <Routes>
      <Route path="/demo" element={<DemoSiteLayout />}>
        <Route index element={<DemoHomePage />} />
        <Route path="product" element={<DemoProductPage />} />
        <Route path="pricing" element={<DemoPricingPage />} />
        <Route path="brochure" element={<DemoBrochurePage />} />
        <Route path="contact" element={<DemoContactPage />} />
      </Route>
      <Route path="/login" element={<LoginPage />} />
      <Route element={<ProtectedRoute />}>
        <Route path="change-password" element={<FeatureRoute feature="Password change"><PasswordChangePage /></FeatureRoute>} />
        <Route element={<AppLayout />}>
          <Route index element={<Navigate to="/dashboard" replace />} />
          <Route path="dashboard" element={<FeatureRoute feature="Analytics"><DashboardPage /></FeatureRoute>} />
          <Route path="website-demo" element={<FeatureRoute feature="Website Demo"><DemoContactSelectPage /></FeatureRoute>} />
          <Route path="companies" element={<CompanyRoute><CompanyListPage /></CompanyRoute>} />
          <Route path="companies/new" element={<CompanyRoute><CompanyCreatePage /></CompanyRoute>} />
          <Route path="companies/:companyId/edit" element={<CompanyRoute><CompanyEditPage /></CompanyRoute>} />
          <Route path="companies/:companyId" element={<CompanyRoute><CompanyDetailPage /></CompanyRoute>} />
          <Route path="contacts" element={<FeatureRoute feature="Contact"><ContactListPage /></FeatureRoute>} />
          <Route path="contacts/new" element={<FeatureRoute feature="Contact"><ContactCreatePage /></FeatureRoute>} />
          <Route path="contacts/:contactId/edit" element={<FeatureRoute feature="Contact"><ContactEditPage /></FeatureRoute>} />
          <Route path="contacts/:contactId" element={<FeatureRoute feature="Contact"><ContactDetailPage /></FeatureRoute>} />
          <Route path="leads" element={<LeadRoleRoute><FeatureRoute feature="Lead"><LeadListPage /></FeatureRoute></LeadRoleRoute>} />
          <Route path="leads/new" element={<LeadRoleRoute><FeatureRoute feature="Lead"><LeadCreatePage /></FeatureRoute></LeadRoleRoute>} />
          <Route path="leads/:leadId/edit" element={<LeadRoleRoute><FeatureRoute feature="Lead"><LeadEditPage /></FeatureRoute></LeadRoleRoute>} />
          <Route path="leads/:leadId" element={<LeadRoleRoute><FeatureRoute feature="Lead"><LeadDetailPage /></FeatureRoute></LeadRoleRoute>} />
          <Route path="campaigns" element={<FeatureRoute feature="Campaign"><CampaignListPage /></FeatureRoute>} />
          <Route path="campaigns/new" element={<FeatureRoute feature="Campaign"><CampaignCreatePage /></FeatureRoute>} />
          <Route path="campaigns/:campaignId/edit" element={<FeatureRoute feature="Campaign"><CampaignEditPage /></FeatureRoute>} />
          <Route path="campaigns/:campaignId" element={<FeatureRoute feature="Campaign"><CampaignDetailPage /></FeatureRoute>} />
          <Route path="activities" element={<PlaceholderPage title="Activities" description="Activity workflows are planned for a later phase." />} />
          <Route path="tasks" element={<FeatureRoute feature="Task"><TaskListPage /></FeatureRoute>} />
          <Route path="tasks/new" element={<FeatureRoute feature="Task"><TaskCreatePage /></FeatureRoute>} />
          <Route path="tasks/:taskId/edit" element={<FeatureRoute feature="Task"><TaskEditPage /></FeatureRoute>} />
          <Route path="tasks/:taskId" element={<FeatureRoute feature="Task"><TaskDetailPage /></FeatureRoute>} />
          <Route path="notifications" element={<FeatureRoute feature="Notification"><NotificationPage /></FeatureRoute>} />
          <Route path="users" element={<AdminRoute><FeatureRoute feature="Users"><UsersPage /></FeatureRoute></AdminRoute>} />
          <Route path="settings" element={<PlaceholderPage title="Settings" description="Workspace settings are planned for a later phase." />} />
        </Route>
      </Route>
      <Route path="*" element={<NotFoundPage />} />
    </Routes>
  );
}
