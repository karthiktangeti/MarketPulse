import { z } from 'zod';

export const loginSchema = z.object({
  email: z.email('Enter a valid email address.').transform((value) => value.trim()),
  password: z.string().min(1, 'Enter your password.').refine(
    (value) => new TextEncoder().encode(value).length <= 72,
    'Password is too long.',
  ),
});
