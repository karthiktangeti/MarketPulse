import { useEffect, useState } from 'react';
import { useAppDispatch, useAppSelector } from '../../app/hooks.js';
import { fetchEligibleRepresentatives } from './companiesSlice.js';

export function EligibleRepresentativePicker({ value = '', onChange, currentAssignee, allowUnassigned = true }) {
  const dispatch = useAppDispatch();
  const [page, setPage] = useState(1);
  const { items, pagination, status, error } = useAppSelector((state) => state.companies.representatives);

  useEffect(() => {
    dispatch(fetchEligibleRepresentatives({ page, limit: 100 }));
  }, [dispatch, page]);

  return (
    <div className="representative-picker">
      <label htmlFor="assignedTo">Primary sales representative</label>
      <select id="assignedTo" value={value} onChange={(event) => onChange(event.target.value)}>
        <option value="">{allowUnassigned ? 'Leave unassigned' : 'Select a representative'}</option>
        {allowUnassigned && <option value="__unassigned__">Unassign company</option>}
        {currentAssignee?.id && !items.some((item) => item.id === currentAssignee.id) && (
          <option value={currentAssignee.id}>{currentAssignee.firstName} {currentAssignee.lastName} (current)</option>
        )}
        {items.map((person) => <option key={person.id} value={person.id}>{person.firstName} {person.lastName}</option>)}
      </select>
      {status === 'loading' && <p className="field-help" role="status">Loading eligible representatives…</p>}
      {status === 'failed' && <div className="inline-error" role="alert">{error?.message || 'Could not load representatives.'} <button type="button" onClick={() => dispatch(fetchEligibleRepresentatives({ page, limit: 100 }))}>Retry</button></div>}
      {status === 'succeeded' && items.length === 0 && <p className="field-help">No active Sales Representatives are available.</p>}
      {pagination.totalPages > 1 && (
        <div className="picker-pagination" aria-label="Representative pages">
          <button type="button" disabled={page <= 1 || status === 'loading'} onClick={() => setPage((current) => current - 1)}>Previous names</button>
          <span>Page {page} of {pagination.totalPages}</span>
          <button type="button" disabled={page >= pagination.totalPages || status === 'loading'} onClick={() => setPage((current) => current + 1)}>More names</button>
        </div>
      )}
    </div>
  );
}
