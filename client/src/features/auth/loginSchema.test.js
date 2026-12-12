import { describe, expect, it } from 'vitest';
import { loginSchema } from './loginSchema.js';

describe('login schema', () => {
  it('accepts a valid email and password', () => {
    expect(loginSchema.safeParse({ email: 'person@example.com', password: 'valid-password' }).success).toBe(true);
  });

  it('rejects malformed email and empty password', () => {
    expect(loginSchema.safeParse({ email: 'not-an-email', password: '' }).success).toBe(false);
  });

  it('rejects passwords longer than bcrypt’s 72-byte input limit', () => {
    expect(loginSchema.safeParse({ email: 'person@example.com', password: '😀'.repeat(19) }).success).toBe(false);
  });
});
