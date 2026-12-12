import { z } from 'zod';

export const contactFormSchema = z.object({
  firstName: z.string().trim().min(1, 'First name is required.').max(100, 'Use 100 characters or fewer.'),
  lastName: z.string().trim().min(1, 'Last name is required.').max(100, 'Use 100 characters or fewer.'),
  email: z.string().trim().max(254, 'Use 254 characters or fewer.').refine((v) => !v || z.email().safeParse(v).success, 'Enter a valid email address.'),
  phone: z.string().max(50, 'Use 50 characters or fewer.'),
  designation: z.string().max(100, 'Use 100 characters or fewer.'),
});
export const blankContact = Object.freeze({ firstName: '', lastName: '', email: '', phone: '', designation: '' });
export function contactPayload(values, { mode = 'create', dirtyFields = {}, companyId } = {}) {
  const result = {};
  for (const key of ['firstName', 'lastName', 'email', 'phone', 'designation']) {
    if (mode === 'edit' && !dirtyFields[key]) continue;
    const value = typeof values[key] === 'string' ? values[key].trim() : values[key];
    if (key === 'firstName' || key === 'lastName') result[key] = value;
    else if (value) result[key] = key === 'email' ? value.toLowerCase() : value;
    else if (mode === 'edit') result[key] = null;
  }
  if (mode === 'create') result.companyId = companyId;
  return result;
}
