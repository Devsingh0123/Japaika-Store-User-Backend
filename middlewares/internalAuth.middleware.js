import crypto from 'node:crypto';
import { AppError } from '../utils/http.js';

export const INTERNAL_API_KEY_HEADER = 'X-Internal-Api-Key';

export function getInternalApiKey(raw = process.env) {
  const apiKey = (raw.INTERNAL_API_KEY || '').trim();

  if (apiKey.length < 32) {
    throw new AppError(
      503,
      'INTERNAL_API_UNCONFIGURED',
      'INTERNAL_API_KEY must be explicitly configured in .env with at least 32 characters.'
    );
  }

  const jwtAccess = (raw.USER_JWT_ACCESS_SECRET || '').trim();
  const jwtRefresh = (raw.USER_JWT_REFRESH_SECRET || '').trim();
  const otpSecret = (raw.OTP_HMAC_SECRET || '').trim();

  if (
    (jwtAccess && apiKey === jwtAccess) ||
    (jwtRefresh && apiKey === jwtRefresh) ||
    (otpSecret && apiKey === otpSecret)
  ) {
    throw new AppError(
      500,
      'INTERNAL_API_MISCONFIGURED',
      'INTERNAL_API_KEY must not reuse USER_JWT_ACCESS_SECRET, USER_JWT_REFRESH_SECRET, or OTP_HMAC_SECRET.'
    );
  }

  return apiKey;
}

export function verifyInternalApiKey(providedKey, expectedKey) {
  if (typeof providedKey !== 'string' || typeof expectedKey !== 'string') {
    return false;
  }

  const trimmedProvided = providedKey.trim();
  const trimmedExpected = expectedKey.trim();
  if (!trimmedProvided || !trimmedExpected) {
    return false;
  }

  const providedDigest = crypto.createHash('sha256').update(trimmedProvided).digest();
  const expectedDigest = crypto.createHash('sha256').update(trimmedExpected).digest();

  return crypto.timingSafeEqual(providedDigest, expectedDigest);
}

export default function requireInternalApiKey(req, _res, next) {
  let expectedKey;
  try {
    expectedKey = getInternalApiKey();
  } catch (err) {
    return next(err);
  }

  const providedKey = req.get(INTERNAL_API_KEY_HEADER);
  if (!verifyInternalApiKey(providedKey, expectedKey)) {
    return next(new AppError(401, 'UNAUTHORIZED', 'Invalid or missing internal API key.'));
  }

  return next();
}
