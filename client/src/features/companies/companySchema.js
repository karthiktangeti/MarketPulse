import { z } from 'zod';

function websiteIsValid(value) {
  if (!value.trim()) return true;
  try {
    const url = new URL(value.trim());
    return ['http:', 'https:'].includes(url.protocol) && Boolean(url.hostname) && !url.username && !url.password;
  } catch {
    return false;
  }
}

function numericText({ integer = false } = {}) {
  return z.string().refine((value) => {
    if (value === '') return true;
    const number = Number(value);
    return Number.isFinite(number) && number >= 0 && (!integer || Number.isSafeInteger(number));
  }, integer ? 'Enter a nonnegative whole number.' : 'Enter a nonnegative number.');
}

export const companyFormSchema = z.object({
  name: z.string().trim().min(1, 'Company name is required.').max(200, 'Use 200 characters or fewer.'),
  website: z.string().max(2048, 'Use 2,048 characters or fewer.').refine(websiteIsValid, 'Enter an absolute HTTP or HTTPS URL without credentials.'),
  industry: z.string().max(100, 'Use 100 characters or fewer.'),
  city: z.string().max(100, 'Use 100 characters or fewer.'),
  state: z.string().max(100, 'Use 100 characters or fewer.'),
  country: z.string().max(100, 'Use 100 characters or fewer.'),
  employeeCount: numericText({ integer: true }),
  annualRevenue: numericText(),
  companySize: z.enum(['', 'Small', 'Medium', 'Large', 'Enterprise']),
  status: z.enum(['Prospect', 'Customer', 'Inactive']),
});

export const emptyCompanyForm = Object.freeze({
  name: '', website: '', industry: '', city: '', state: '', country: '',
  employeeCount: '', annualRevenue: '', companySize: '', status: 'Prospect',
});

function optionalValue(value, { patch }) {
  const normalized = typeof value === 'string' ? value.trim() : value;
  if (normalized === '' || normalized === undefined) return patch ? null : undefined;
  return normalized;
}

export function companyFormToPayload(values, { mode = 'create', dirtyFields = {} } = {}) {
  const patch = mode === 'edit';
  const payload = {};
  if (!patch || dirtyFields.name) payload.name = values.name.trim();
  const plainFields = ['website', 'industry', 'companySize', 'status'];
  for (const field of plainFields) {
    if (patch && !dirtyFields[field]) continue;
    const value = field === 'status' ? values.status : optionalValue(values[field], { patch });
    if (value !== undefined) payload[field] = value;
  }

  for (const [field, integer] of [['employeeCount', true], ['annualRevenue', false]]) {
    if (patch && !dirtyFields[field]) continue;
    const raw = values[field];
    const value = optionalValue(raw, { patch });
    if (value === null) payload[field] = null;
    else if (value !== undefined) payload[field] = integer ? Number.parseInt(value, 10) : Number(value);
  }

  const locationFields = ['city', 'state', 'country'];
  const changedLocation = locationFields.filter((field) => !patch || dirtyFields[field]);
  if (changedLocation.length) {
    const location = {};
    for (const field of changedLocation) {
      const value = optionalValue(values[field], { patch });
      if (value !== undefined) location[field] = value;
    }
    if (!patch && Object.keys(location).length) payload.location = location;
    else if (patch && Object.keys(location).length) payload.location = location;
    else if (patch && locationFields.every((field) => dirtyFields[field])) payload.location = null;
  }

  return payload;
}
