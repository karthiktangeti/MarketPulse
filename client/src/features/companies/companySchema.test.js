import { describe, expect, it } from 'vitest';
import { companyFormSchema, companyFormToPayload, emptyCompanyForm } from './companySchema.js';

describe('companyFormSchema', () => {
  it('enforces required name, approved lengths, HTTP(S), and safe numeric fields', () => {
    expect(companyFormSchema.safeParse({ ...emptyCompanyForm, name: '  ' }).success).toBe(false);
    expect(companyFormSchema.safeParse({ ...emptyCompanyForm, name: 'x'.repeat(201) }).success).toBe(false);
    expect(companyFormSchema.safeParse({ ...emptyCompanyForm, name: 'Valid', industry: 'i'.repeat(101) }).success).toBe(false);
    expect(companyFormSchema.safeParse({ ...emptyCompanyForm, name: 'Valid', website: 'ftp://example.test' }).success).toBe(false);
    expect(companyFormSchema.safeParse({ ...emptyCompanyForm, name: 'Valid', website: 'https://user:pass@example.test' }).success).toBe(false);
    expect(companyFormSchema.safeParse({ ...emptyCompanyForm, name: 'Valid', website: `https://${'a'.repeat(2040)}.test` }).success).toBe(false);
    expect(companyFormSchema.safeParse({ ...emptyCompanyForm, name: 'Valid', employeeCount: '-1' }).success).toBe(false);
    expect(companyFormSchema.safeParse({ ...emptyCompanyForm, name: 'Valid', employeeCount: '1.5' }).success).toBe(false);
    expect(companyFormSchema.safeParse({ ...emptyCompanyForm, name: 'Valid', annualRevenue: 'NaN' }).success).toBe(false);
    expect(companyFormSchema.safeParse({ ...emptyCompanyForm, name: 'Valid', city: 'c'.repeat(101) }).success).toBe(false);
  });

  it('uses create and PATCH omission/null semantics and never maps protected fields', () => {
    const create = companyFormToPayload({ ...emptyCompanyForm, name: ' Acme ', industry: '', website: '' });
    expect(create).toEqual({ name: 'Acme', status: 'Prospect' });
    const patch = companyFormToPayload(
      { ...emptyCompanyForm, name: 'Acme', industry: '', website: '' },
      { mode: 'edit', dirtyFields: { industry: true, website: true } },
    );
    expect(patch).toEqual({ industry: null, website: null });
    expect(patch).not.toHaveProperty('assignedTo');
    expect(patch).not.toHaveProperty('createdBy');
    expect(patch).not.toHaveProperty('isArchived');
    expect(patch).not.toHaveProperty('intentScore');
  });
});
