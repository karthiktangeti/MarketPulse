import { configureStore } from '@reduxjs/toolkit';
import { fireEvent, render, screen } from '@testing-library/react';
import { Provider } from 'react-redux';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import authReducer from '../auth/authSlice.js';
import { tasksService } from './tasksService.js';
import { TaskCreatePage, TaskListPage } from './TaskPages.jsx';

vi.mock('../shared/AssociationPickers.jsx', () => ({
  AccessibleCompanyPicker: ({ value, onChange, label }) => <label>{label}<select aria-label={label} value={value} onChange={(event) => onChange(event.target.value)}><option value="">Select</option><option value="company-1">Northstar</option></select></label>,
  AssigneePicker: ({ value, onChange }) => <label>Assignee<select aria-label="Assignee" value={value} onChange={(event) => onChange(event.target.value)}><option value="rep-1">Rae Seller</option><option value="rep-2">Sam Seller</option></select></label>,
}));
afterEach(() => vi.restoreAllMocks());
function renderPage(element, role = 'Admin', path = '/tasks') {
  const store = configureStore({ reducer: { auth: authReducer }, preloadedState: { auth: { accessToken: 'memory', user: { id: 'user-1', firstName: 'A', lastName: 'User', role } } } });
  return render(<Provider store={store}><MemoryRouter initialEntries={[path]}><Routes><Route path="/tasks" element={element} /><Route path="/tasks/new" element={<TaskCreatePage />} /><Route path="/after-save" element={<p>Saved</p>} /></Routes></MemoryRouter></Provider>);
}

describe('Task pages', () => {
  it('loads real task rows and applies status filtering through the service', async () => {
    const list = vi.spyOn(tasksService, 'list').mockResolvedValue({ items: [{ id: 'task-1', title: 'Call prospect', companyId: 'company-1', assignedTo: { firstName: 'Rae', lastName: 'Seller' }, dueDate: '2026-12-10T12:00:00Z', status: 'Pending', effectiveStatus: 'Overdue', priority: 'High' }], pagination: { page: 1, limit: 25, totalItems: 1, totalPages: 1 } });
    renderPage(<TaskListPage />);
    expect(await screen.findByText('Call prospect')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Status'), { target: { value: 'Overdue' } });
    expect(await screen.findByText('Overdue')).toBeTruthy();
    expect(list).toHaveBeenLastCalledWith(expect.objectContaining({ status: 'Overdue' }));
  });

  it('shows error and retry state for failed task loads', async () => {
    const list = vi.spyOn(tasksService, 'list').mockRejectedValueOnce(new Error('hidden database detail')).mockResolvedValueOnce({ items: [], pagination: { page: 1, limit: 25, totalItems: 0, totalPages: 0 } });
    renderPage(<TaskListPage />);
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(screen.queryByText('hidden database detail')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByText('No tasks found')).toBeTruthy();
    expect(list).toHaveBeenCalledTimes(2);
  });

  it('validates task creation and submits the selected Company and assignee', async () => {
    const create = vi.spyOn(tasksService, 'create').mockResolvedValue({ id: 'task-1' });
    renderPage(<TaskCreatePage />, 'Admin', '/tasks/new');
    fireEvent.change(screen.getByLabelText('Title *'), { target: { value: 'Quarterly follow up' } });
    fireEvent.change(screen.getByLabelText('Due date *'), { target: { value: '2027-01-10T10:30' } });
    fireEvent.change(screen.getByLabelText('Company *'), { target: { value: 'company-1' } });
    fireEvent.change(screen.getByLabelText('Assignee'), { target: { value: 'rep-2' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save task' }));
    await vi.waitFor(() => expect(create).toHaveBeenCalledWith(expect.objectContaining({ title: 'Quarterly follow up', companyId: 'company-1', assignedTo: 'rep-2', status: 'Pending' })));
  });
});
