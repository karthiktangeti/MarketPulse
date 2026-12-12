import { z } from 'zod';
import { ROLES } from '../companies/roles.js';

const role = z.enum(Object.values(ROLES));
const email = z.string().trim().min(3, 'Enter an email address.').max(254, 'Use 254 characters or fewer.')
  .email('Enter a valid email address.').transform((value) => value.toLowerCase());
const name = z.string().trim().min(1, 'This field is required.').max(100, 'Use 100 characters or fewer.');
const validPasswordBytes = (value) => new TextEncoder().encode(value).length <= 72;
const temporaryPassword = z.string().min(12, 'Use at least 12 characters.')
  .refine(validPasswordBytes, 'Password must be no longer than 72 UTF-8 bytes.');

export const createUserSchema = z.object({
  firstName: name,
  lastName: name,
  email,
  role,
  temporaryPassword,
  confirmPassword: z.string().min(1, 'Confirm the temporary password.'),
}).refine((values) => values.temporaryPassword === values.confirmPassword, {
  path: ['confirmPassword'], message: 'Passwords do not match.',
});

export const editUserSchema = z.object({ firstName: name, lastName: name, email });
export const changeUserRoleSchema = z.object({ role });
export const resetUserPasswordSchema = z.object({
  temporaryPassword,
  confirmPassword: z.string().min(1, 'Confirm the temporary password.'),
}).refine((values) => values.temporaryPassword === values.confirmPassword, {
  path: ['confirmPassword'], message: 'Passwords do not match.',
});
