import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';
import {
  getJwtSecrets,
  parseDurationToMs,
  hashToken,
  signAccessToken,
  signRefreshToken,
  verifyAccessToken,
  verifyRefreshToken,
} from '../../services/token.service.js';
import { getOtpHmacSecret } from '../../services/auth.service.js';
import { getEmailConfig } from '../../services/email.service.js';

describe('token.service', () => {
  let prevAccess;
  let prevRefresh;

  before(() => {
    prevAccess = process.env.USER_JWT_ACCESS_SECRET;
    prevRefresh = process.env.USER_JWT_REFRESH_SECRET;
    process.env.USER_JWT_ACCESS_SECRET = 'unit_test_user_jwt_access_secret_at_least_32_chars';
    process.env.USER_JWT_REFRESH_SECRET = 'unit_test_user_jwt_refresh_secret_at_least_32_chars';
  });

  after(() => {
    if (prevAccess === undefined) delete process.env.USER_JWT_ACCESS_SECRET;
    else process.env.USER_JWT_ACCESS_SECRET = prevAccess;
    if (prevRefresh === undefined) delete process.env.USER_JWT_REFRESH_SECRET;
    else process.env.USER_JWT_REFRESH_SECRET = prevRefresh;
  });

  it('parses duration strings into milliseconds', () => {
    assert.equal(parseDurationToMs('15m', 0), 15 * 60 * 1000);
    assert.equal(parseDurationToMs('30d', 0), 30 * 24 * 60 * 60 * 1000);
    assert.equal(parseDurationToMs('60s', 0), 60 * 1000);
    assert.equal(parseDurationToMs('2h', 0), 2 * 60 * 60 * 1000);
    assert.equal(parseDurationToMs('invalid', 1234), 1234);
  });

  it('signs and verifies customer access tokens with strict claims', () => {
    const user = { id: crypto.randomUUID(), email: 'buyer@example.com' };
    const payload = verifyAccessToken(signAccessToken(user));

    assert.equal(payload.sub, user.id);
    assert.equal(payload.email, user.email);
    assert.equal(payload.subType, 'customer');
    assert.equal(payload.tokenType, 'access');
    assert.equal(payload.iss, 'japaika-user-backend');
    assert.equal(payload.aud, 'japaika-user');
  });

  it('rejects refresh tokens and foreign tokens when verifying access tokens', () => {
    const userId = crypto.randomUUID();
    const refreshToken = signRefreshToken({
      userId,
      tokenId: crypto.randomUUID(),
      familyId: crypto.randomUUID(),
    });

    assert.throws(() => verifyAccessToken(refreshToken), { code: 'UNAUTHORIZED' });

    const adminLikeToken = jwt.sign(
      { sub: userId, subType: 'admin', tokenType: 'access' },
      'different_admin_secret_at_least_32_characters_long',
      { issuer: 'japaika-admin-backend', audience: 'japaika-admin', expiresIn: '15m' }
    );
    assert.throws(() => verifyAccessToken(adminLikeToken), { code: 'UNAUTHORIZED' });
  });

  it('signs and verifies customer refresh tokens and rejects access tokens', () => {
    const userId = crypto.randomUUID();
    const tokenId = crypto.randomUUID();
    const familyId = crypto.randomUUID();

    const payload = verifyRefreshToken(signRefreshToken({ userId, tokenId, familyId }));
    assert.equal(payload.sub, userId);
    assert.equal(payload.jti, tokenId);
    assert.equal(payload.familyId, familyId);
    assert.equal(payload.subType, 'customer');
    assert.equal(payload.tokenType, 'refresh');

    const accessToken = signAccessToken({ id: userId, email: 'buyer@example.com' });
    assert.throws(() => verifyRefreshToken(accessToken), { code: 'INVALID_REFRESH_TOKEN' });
  });

  it('hashes raw tokens deterministically with SHA-256', () => {
    const h1 = hashToken('sample-token-value');
    assert.equal(h1.length, 64);
    assert.equal(h1, hashToken('sample-token-value'));
    assert.notEqual(h1, hashToken('different-token-value'));
  });
});

describe('environment safety checks', () => {
  it('requires explicit distinct JWT secrets and OTP_HMAC_SECRET without hardcoded fallbacks', () => {
    const sameSecret = 'a_shared_secret_value_that_is_over_32_chars_long';
    assert.throws(
      () => getJwtSecrets({ USER_JWT_ACCESS_SECRET: sameSecret, USER_JWT_REFRESH_SECRET: sameSecret }),
      /must differ/
    );

    assert.throws(
      () =>
        getJwtSecrets({
          NODE_ENV: 'development',
          USER_JWT_ACCESS_SECRET: '',
          USER_JWT_REFRESH_SECRET: '',
        }),
      /must be explicitly configured/
    );

    assert.throws(
      () =>
        getOtpHmacSecret({
          NODE_ENV: 'development',
          OTP_HMAC_SECRET: '',
        }),
      /must be explicitly configured/
    );
  });

  it('auto-detects SMTP vs console transport, derives TLS on port 465, and requires SMTP_HOST & EMAIL_FROM', () => {
    const devConfig = getEmailConfig({ NODE_ENV: 'development' });
    assert.equal(devConfig.transport, 'console');
    assert.equal(devConfig.from, null);

    const smtp587 = getEmailConfig({
      NODE_ENV: 'production',
      SMTP_HOST: 'smtp.example.com',
      SMTP_PORT: '587',
      EMAIL_FROM: 'Japaika <no-reply@japaika.com>',
    });
    assert.equal(smtp587.transport, 'smtp');
    assert.equal(smtp587.smtp.secure, false);

    const smtp465 = getEmailConfig({
      NODE_ENV: 'production',
      SMTP_HOST: 'smtp.example.com',
      SMTP_PORT: '465',
      EMAIL_FROM: 'Japaika <no-reply@japaika.com>',
    });
    assert.equal(smtp465.transport, 'smtp');
    assert.equal(smtp465.smtp.secure, true);

    assert.throws(
      () => getEmailConfig({ NODE_ENV: 'production', SMTP_HOST: '' }),
      /SMTP_HOST is required in production/
    );

    assert.throws(
      () => getEmailConfig({ NODE_ENV: 'development', SMTP_HOST: 'smtp.example.com', EMAIL_FROM: '' }),
      /EMAIL_FROM must be configured/
    );
  });
});
