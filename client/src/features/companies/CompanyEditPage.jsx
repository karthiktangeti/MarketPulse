import { useEffect } from 'react';
import { Link, Navigate, useNavigate, useParams } from 'react-router-dom';
import { useAppDispatch, useAppSelector } from '../../app/hooks.js';
import { ROLES } from './roles.js';
import { CompanyForm } from './CompanyForm.jsx';
import { clearOperationFeedback, fetchCompany, updateCompany } from './companiesSlice.js';

const allowedRoles = [ROLES.ADMIN, ROLES.SALES_MANAGER, ROLES.SALES_REPRESENTATIVE];

export function CompanyEditPage() {
  const { companyId } = useParams();
  const dispatch = useAppDispatch();
  const navigate = useNavigate();
  const role = useAppSelector((state) => state.auth.user?.role);
  const { selected: company, detailStatus, detailError, operationStatus, operationError } = useAppSelector((state) => state.companies);

  useEffect(() => {
    if (company?.id !== companyId) dispatch(fetchCompany(companyId));
  }, [dispatch, company?.id, companyId]);
  useEffect(() => { dispatch(clearOperationFeedback()); }, [dispatch, companyId]);

  if (!allowedRoles.includes(role)) return <Navigate to="/companies" replace />;

  async function submit(payload) {
    const result = await dispatch(updateCompany({ id: companyId, payload }));
    if (updateCompany.fulfilled.match(result)) navigate(`/companies/${companyId}`, { state: { notice: 'Company changes saved.' } });
  }

  if (detailStatus === 'failed') return <section className="page-content"><Link to="/companies">← Companies</Link><div className="company-alert" role="alert"><p>{detailError?.status === 404 ? 'This company was not found or is not available to your role.' : detailError?.message || 'Company could not be loaded.'}</p><button type="button" className="secondary-button" onClick={() => dispatch(fetchCompany(companyId))}>Try again</button></div></section>;
  if (detailStatus === 'loading' || !company || company.id !== companyId) return <section className="page-content"><p className="loading-state" role="status">Loading company…</p></section>;
  if (company.isArchived) return <Navigate to={`/companies/${companyId}`} replace />;

  return (
    <section className="page-content company-page">
      <Link className="back-link" to={`/companies/${companyId}`}>← Company details</Link>
      <p className="eyebrow">EDIT ACCOUNT</p><h1>Edit company</h1><p className="muted">Update the company profile fields available to your role.</p>
      <CompanyForm mode="edit" company={company} submitting={operationStatus === 'loading'} error={operationError} onSubmit={submit} />
    </section>
  );
}
