import { useEffect } from 'react';
import { Navigate, useNavigate } from 'react-router-dom';
import { useAppDispatch, useAppSelector } from '../../app/hooks.js';
import { ROLES } from './roles.js';
import { clearOperationFeedback, createCompany } from './companiesSlice.js';
import { CompanyForm } from './CompanyForm.jsx';

const allowedRoles = [ROLES.ADMIN, ROLES.SALES_MANAGER, ROLES.SALES_REPRESENTATIVE];

export function CompanyCreatePage() {
  const role = useAppSelector((state) => state.auth.user?.role);
  const { operationStatus, operationError } = useAppSelector((state) => state.companies);
  const dispatch = useAppDispatch();
  const navigate = useNavigate();

  useEffect(() => { dispatch(clearOperationFeedback()); }, [dispatch]);

  if (!allowedRoles.includes(role)) return <Navigate to="/companies" replace />;

  async function submit(payload) {
    const result = await dispatch(createCompany(payload));
    if (createCompany.fulfilled.match(result)) navigate(`/companies/${result.payload.id}`, { state: { notice: 'Company created successfully.' } });
  }

  return (
    <section className="page-content company-page">
      <p className="eyebrow">NEW ACCOUNT</p><h1>Create company</h1><p className="muted">Add a company profile to your workspace.</p>
      {role === ROLES.SALES_REPRESENTATIVE && <p className="field-help">This company will be assigned to you automatically.</p>}
      <CompanyForm mode="create" submitting={operationStatus === 'loading'} error={operationError} onSubmit={submit} />
    </section>
  );
}
