import { apiClient } from '../../services/apiClient.js';

const EVENT_TYPES = Object.freeze([
  { type: 'homepage_visit', label: 'Homepage visit', points: 5 },
  { type: 'product_page_visit', label: 'Product page visit', points: 10 },
  { type: 'pricing_page_visit', label: 'Pricing page visit', points: 20 },
  { type: 'brochure_download', label: 'Brochure download', points: 15 },
  { type: 'contact_form_submission', label: 'Contact form submission', points: 30 },
  { type: 'repeated_visit', label: 'Repeated visit', points: 10 },
]);

function responseData(response) {
  const envelope = response?.data;
  if (envelope?.success !== true || !envelope.data || typeof envelope.data !== 'object') {
    throw { status: null, code: 'INVALID_API_RESPONSE', message: 'The server returned an unexpected response.' };
  }
  return envelope.data;
}

export const companyDetailsService = {
  async listActivity(params) {
    const data = responseData(await apiClient.get('/activities', { params }));
    if (!Array.isArray(data.items) || !data.pagination) {
      throw { status: null, code: 'INVALID_API_RESPONSE', message: 'The server returned an unexpected response.' };
    }
    // Render only the allowlisted Activity fields, even if an unexpected API
    // response contains internal identifiers or metadata.
    return {
      items: data.items.map((item) => ({
        companyId: item.companyId == null ? null : String(item.companyId),
        eventType: item.eventType,
        page: item.page ?? null,
        occurredAt: item.occurredAt,
      })),
      pagination: data.pagination,
    };
  },
};

export { EVENT_TYPES as COMPANY_ACTIVITY_EVENT_TYPES };
