import bcrypt from 'bcrypt';

export const MAX_BCRYPT_PASSWORD_BYTES = 72;

export function isValidPasswordInput(value) {
  return typeof value === 'string'
    && value.length > 0
    && Buffer.byteLength(value, 'utf8') <= MAX_BCRYPT_PASSWORD_BYTES;
}

export function hashPassword(password, saltRounds = 12) {
  if (!isValidPasswordInput(password)) {
    throw new Error('Password must be non-empty and no longer than 72 UTF-8 bytes');
  }
  if (!Number.isInteger(saltRounds) || saltRounds < 10 || saltRounds > 14) {
    throw new Error('bcrypt salt rounds must be an integer between 10 and 14');
  }
  return bcrypt.hash(password, saltRounds);
}

export function verifyPassword(password, passwordHash) {
  return bcrypt.compare(password, passwordHash);
}
