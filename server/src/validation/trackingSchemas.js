import { z } from 'zod';

const tokenSchema = z.string().min(1).max(4096);
const siteKeySchema = z.string().min(16).max(128);
const contactIdSchema = z.string().regex(/^[a-f\d]{24}$/i, 'Invalid contact identifier');

export const demoSessionBodySchema = z.object({
  siteKey: siteKeySchema,
  contactId: contactIdSchema,
}).strict();

export const cookieSessionBodySchema = z.object({
  siteKey: siteKeySchema,
}).strict();

export const localStorageSessionBodySchema = z.object({
  siteKey: siteKeySchema,
  visitorToken: tokenSchema.optional(),
}).strict();

export const cookieWithdrawalBodySchema = z.object({}).strict();

export const localStorageWithdrawalBodySchema = z.object({
  visitorToken: tokenSchema,
}).strict();
