import { z } from 'zod';

const withinBcryptLimit = (value) => new TextEncoder().encode(value).length <= 72;

export const passwordChangeSchema = z.object({
  currentPassword: z.string().min(1, 'Enter your temporary or current password.').refine(withinBcryptLimit, 'Password is too long.'),
  newPassword: z.string().min(12, 'Use at least 12 characters.').refine(withinBcryptLimit, 'Password is too long.'),
  confirmPassword: z.string().min(1, 'Confirm your new password.'),
}).refine((value) => value.currentPassword !== value.newPassword, {
  path: ['newPassword'], message: 'Choose a password different from your current password.',
}).refine((value) => value.newPassword === value.confirmPassword, {
  path: ['confirmPassword'], message: 'Passwords do not match.',
});
