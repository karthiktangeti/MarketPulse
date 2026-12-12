import { apiClient } from '../../services/apiClient.js';

const fail = () => ({ status: null, code: 'INVALID_API_RESPONSE', message: 'The server returned an unexpected response.' });
function dataOf(response) {
  const envelope = response?.data;
  if (envelope?.success !== true || !envelope.data || typeof envelope.data !== 'object') throw fail();
  return envelope.data;
}
const optional = (source, fields) => Object.fromEntries(fields.filter((key) => source?.[key] !== undefined).map((key) => [key, source[key]]));
export function safeContact(value, role) {
  if (!value || typeof value !== 'object' || typeof value.id !== 'string') throw fail();
  return {
    id: value.id, firstName: value.firstName, lastName: value.lastName,
    ...optional(value, ['email', 'designation']), companyId: value.companyId,
    ...(role === 'Marketing Manager' ? {} : optional(value, ['phone', 'createdAt', 'updatedAt'])),
  };
}

export const contactService = {
  async list(params, role) {
    const data = dataOf(await apiClient.get('/contacts', { params }));
    if (!Array.isArray(data.items) || !data.pagination) throw fail();
    return { items: data.items.map((item) => safeContact(item, role)), pagination: data.pagination };
  },
  async get(id, role) { return safeContact(dataOf(await apiClient.get(`/contacts/${encodeURIComponent(id)}`)).contact, role); },
  async create(payload, role) { return safeContact(dataOf(await apiClient.post('/contacts', payload)).contact, role); },
  async update(id, payload, role) { return safeContact(dataOf(await apiClient.patch(`/contacts/${encodeURIComponent(id)}`, payload)).contact, role); },
};
