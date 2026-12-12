import { describe, expect, it } from 'vitest';
import { blankContact, contactFormSchema, contactPayload } from './contactSchema.js';

describe('Contact form contract', () => {
  it('requires names and validates/lowercases email within approved limits', () => {
    expect(contactFormSchema.safeParse({ ...blankContact, firstName: ' A ', lastName: 'B', email: 'ME@example.com' }).success).toBe(true);
    expect(contactFormSchema.safeParse({ ...blankContact, lastName: 'B' }).success).toBe(false);
    expect(contactFormSchema.safeParse({ ...blankContact, firstName: 'A', lastName: 'B', email: 'bad' }).success).toBe(false);
    expect(contactFormSchema.safeParse({ ...blankContact, firstName: 'x'.repeat(101), lastName: 'B' }).success).toBe(false);
  });
  it('omits blank create optionals, normalizes email and sends null for cleared PATCH fields', () => {
    const values = { firstName: ' Ana ', lastName: ' Lee ', email: ' ANA@EXAMPLE.COM ', phone: '', designation: '' };
    expect(contactPayload(values, { companyId: 'company-id' })).toEqual({ firstName: 'Ana', lastName: 'Lee', email: 'ana@example.com', companyId: 'company-id' });
    expect(contactPayload(values, { mode: 'edit', dirtyFields: { phone: true } })).toEqual({ phone: null });
  });
});
