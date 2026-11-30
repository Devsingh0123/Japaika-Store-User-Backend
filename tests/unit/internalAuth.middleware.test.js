import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import requireInternalApiKey, {
  INTERNAL_API_KEY_HEADER,
  getInternalApiKey,
  verifyInternalApiKey,
} from '../../middlewares/internalAuth.middleware.js';
import { getDatabaseConfig } from '../../config/database.js';
import { getCookieDomain } from '../../services/token.service.js';
import { getCorsOrigin, getTrustProxy } from '../../app.js';
import { getServerConfig } from '../../server.js';

describe('internalAuth.middleware & strict env config unit tests', () => {
  const validKey = 'internal_api_key_unit_test_secret_value_32_plus_chars';

  it('validates INTERNAL_API_KEY length and rejects secret reuse', () => {
    assert.throws(
      () => getInternalApiKey({ INTERNAL_API_KEY: '' }),
      (err) => err.statusCode === 503 && err.code === 'INTERNAL_API_UNCONFIGURED'
    );

    assert.throws(
      () => getInternalApiKey({ INTERNAL_API_KEY: 'too_short_key' }),
      (err) => err.statusCode === 503 && err.code === 'INTERNAL_API_UNCONFIGURED'
    );

    assert.throws(
      () =>
        getInternalApiKey({
          INTERNAL_API_KEY: validKey,
          USER_JWT_ACCESS_SECRET: validKey,
        }),
      (err) => err.statusCode === 500 && err.code === 'INTERNAL_API_MISCONFIGURED'
    );

    assert.throws(
      () =>
        getInternalApiKey({
          INTERNAL_API_KEY: validKey,
          OTP_HMAC_SECRET: validKey,
        }),
      (err) => err.statusCode === 500 && err.code === 'INTERNAL_API_MISCONFIGURED'
    );

    assert.equal(getInternalApiKey({ INTERNAL_API_KEY: `  ${validKey}  ` }), validKey);
  });

  it('verifies internal API keys in constant time without length errors', () => {
    assert.equal(verifyInternalApiKey(validKey, validKey), true);
    assert.equal(verifyInternalApiKey(`${validKey}_wrong`, validKey), false);
    assert.equal(verifyInternalApiKey('short', validKey), false);
    assert.equal(verifyInternalApiKey('', validKey), false);
    assert.equal(verifyInternalApiKey(undefined, validKey), false);
  });

  it('enforces X-Internal-Api-Key header in requireInternalApiKey middleware', () => {
    const prevKey = process.env.INTERNAL_API_KEY;
    try {
      process.env.INTERNAL_API_KEY = '';
      let capturedErr = null;
      requireInternalApiKey(
        { get: () => validKey },
        {},
        (err) => {
          capturedErr = err;
        }
      );
      assert.equal(capturedErr?.statusCode, 503);
      assert.equal(capturedErr?.code, 'INTERNAL_API_UNCONFIGURED');

      process.env.INTERNAL_API_KEY = validKey;

      // Missing header -> 401
      capturedErr = null;
      requireInternalApiKey(
        { get: () => undefined },
        {},
        (err) => {
          capturedErr = err;
        }
      );
      assert.equal(capturedErr?.statusCode, 401);
      assert.equal(capturedErr?.code, 'UNAUTHORIZED');

      // Wrong header -> 401
      capturedErr = null;
      requireInternalApiKey(
        { get: () => 'wrong_key_value_at_least_32_characters_long' },
        {},
        (err) => {
          capturedErr = err;
        }
      );
      assert.equal(capturedErr?.statusCode, 401);
      assert.equal(capturedErr?.code, 'UNAUTHORIZED');

      // Matching header -> next() with no error
      let called = false;
      capturedErr = null;
      requireInternalApiKey(
        {
          get: (name) => (name === INTERNAL_API_KEY_HEADER ? validKey : undefined),
        },
        {},
        (err) => {
          called = true;
          capturedErr = err ?? null;
        }
      );
      assert.equal(called, true);
      assert.equal(capturedErr, null);
    } finally {
      if (prevKey === undefined) delete process.env.INTERNAL_API_KEY;
      else process.env.INTERNAL_API_KEY = prevKey;
    }
  });

  it('enforces strict explicit configuration for database, CORS, trust proxy, cookie domain, and server port', () => {
    assert.throws(
      () => getDatabaseConfig({ DB_HOST: '', DB_PORT: '3306', DB_NAME: 'db', DB_USER: 'root' }),
      /DB_HOST is required/
    );
    assert.throws(
      () =>
        getDatabaseConfig({
          NODE_ENV: 'production',
          DB_HOST: '127.0.0.1',
          DB_PORT: '3306',
          DB_NAME: 'db',
          DB_USER: 'root',
          DB_PASSWORD: '',
        }),
      /DB_PASSWORD is required in production/
    );
    assert.deepEqual(
      getDatabaseConfig({
        DB_HOST: '127.0.0.1',
        DB_PORT: '3306',
        DB_NAME: 'japaika_ecommerce',
        DB_USER: 'root',
        DB_PASSWORD: 'secret',
      }),
      {
        host: '127.0.0.1',
        port: 3306,
        name: 'japaika_ecommerce',
        user: 'root',
        password: 'secret',
      }
    );

    assert.throws(() => getCorsOrigin({ USER_FRONTEND_URL: '' }), /must be explicitly configured/);
    assert.throws(
      () => getCorsOrigin({ USER_FRONTEND_URL: 'https://japaika.com/shop' }),
      /without path, query, or hash/
    );
    assert.equal(
      getCorsOrigin({ USER_FRONTEND_URL: 'http://localhost:3000' }),
      'http://localhost:3000'
    );

    assert.equal(getTrustProxy({ NODE_ENV: 'development', TRUST_PROXY: '' }), 0);
    assert.equal(getTrustProxy({ NODE_ENV: 'production', TRUST_PROXY: '' }), 1);
    assert.equal(getTrustProxy({ TRUST_PROXY: '2' }), 2);
    assert.throws(() => getTrustProxy({ TRUST_PROXY: '-1' }), /non-negative integer/);

    assert.equal(getCookieDomain({ COOKIE_DOMAIN: '' }), undefined);
    assert.equal(getCookieDomain({ COOKIE_DOMAIN: '.japaika.com' }), '.japaika.com');
    assert.throws(() => getCookieDomain({ COOKIE_DOMAIN: 'https://japaika.com' }), /without protocol/);

    assert.throws(() => getServerConfig({ NODE_ENV: 'development', PORT: '' }), /PORT must be explicitly configured/);
    assert.throws(() => getServerConfig({ NODE_ENV: 'staging', PORT: '5000' }), /NODE_ENV must be one of/);
    assert.deepEqual(getServerConfig({ NODE_ENV: 'development', PORT: '5000' }), {
      nodeEnv: 'development',
      port: 5000,
    });
  });
});
