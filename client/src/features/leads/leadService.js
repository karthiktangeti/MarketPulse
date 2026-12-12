import { apiClient } from '../../services/apiClient.js';

const fail = () => ({ status: null, code: 'INVALID_API_RESPONSE', message: 'The server returned an unexpected response.' });
function dataOf(response) {
  const envelope = response?.data;
  if (envelope?.success !== true || !envelope.data || typeof envelope.data !== 'object') throw fail();
  return envelope.data;
}
const optional = (source, fields) => Object.fromEntries(fields.filter((key) => source?.[key] !== undefined).map((key) => [key, source[key]]));
function safePerson(person) {
  if (!person || typeof person !== 'object') return null;
  return { id: String(person.id), firstName: person.firstName || '', lastName: person.lastName || '' };
}
export function safeLead(value) {
  if (!value || typeof value !== 'object' || typeof value.id !== 'string' || !Array.isArray(value.notes)) throw fail();
  return {
    id: value.id, title: value.title, companyId: value.companyId,
    ...optional(value, ['contactId']), assignedTo: safePerson(value.assignedTo), status: value.status,
    ...optional(value, ['estimatedValue', 'nextFollowUpAt']),
    notes: value.notes.map((note) => ({ text: note.text, author: safePerson(note.author), createdAt: note.createdAt })),
    ...optional(value, ['createdAt', 'updatedAt']),
  };
}
export const leadService = {
  async list(params) {
    const data = dataOf(await apiClient.get('/leads', { params }));
    if (!Array.isArray(data.items) || !data.pagination) throw fail();
    return { items: data.items.map(safeLead), pagination: data.pagination };
  },
  async get(id) { return safeLead(dataOf(await apiClient.get(`/leads/${encodeURIComponent(id)}`)).lead); },
  async create(payload) { return safeLead(dataOf(await apiClient.post('/leads', payload)).lead); },
  async update(id, payload) { return safeLead(dataOf(await apiClient.patch(`/leads/${encodeURIComponent(id)}`, payload)).lead); },
  async assign(id, assignedTo) { return safeLead(dataOf(await apiClient.patch(`/leads/${encodeURIComponent(id)}/assignment`, { assignedTo })).lead); },
  async appendNote(id, text) {
    const data = dataOf(await apiClient.post(`/leads/${encodeURIComponent(id)}/notes`, { text }));
    if (!data.note || typeof data.note.text !== 'string') throw fail();
    return { note: { text: data.note.text, author: safePerson(data.note.author), createdAt: data.note.createdAt } };
  },
};
