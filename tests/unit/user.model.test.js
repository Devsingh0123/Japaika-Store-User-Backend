import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { User, USER_STATUSES, ALL_USER_STATUSES } from '../../models/index.js';
import {
  sanitizeUser,
  isCustomerAccountActive,
  assertCustomerAccountActive,
} from '../../services/auth.service.js';

describe('User model & customer status helpers', () => {
  it('exports frozen USER_STATUSES and ALL_USER_STATUSES matching User ENUM', () => {
    assert.deepEqual(USER_STATUSES, {
      ACTIVE: 'active',
      SUSPENDED: 'suspended',
    });
    assert.deepEqual(ALL_USER_STATUSES, ['active', 'suspended']);
    assert.ok(Object.isFrozen(USER_STATUSES));
    assert.ok(Object.isFrozen(ALL_USER_STATUSES));
    assert.deepEqual(User.rawAttributes.status.values, ['active', 'suspended']);
    assert.equal(User.rawAttributes.status.defaultValue, 'active');
  });

  it('defines nullable customer blocking metadata attributes mapped to snake_case columns', () => {
    assert.equal(User.rawAttributes.blockedReason.field, 'blocked_reason');
    assert.equal(User.rawAttributes.blockedReason.allowNull, true);
    assert.equal(User.rawAttributes.blockedAt.field, 'blocked_at');
    assert.equal(User.rawAttributes.blockedAt.allowNull, true);
    assert.equal(User.rawAttributes.blockedByAdminId.field, 'blocked_by_admin_id');
    assert.equal(User.rawAttributes.blockedByAdminId.allowNull, true);
  });

  it('treats only non-deleted active accounts as active', () => {
    assert.equal(isCustomerAccountActive({ status: 'active', deletedAt: null }), true);
    assert.equal(isCustomerAccountActive({ status: 'suspended', deletedAt: null }), false);
    assert.equal(isCustomerAccountActive({ status: 'active', deletedAt: new Date() }), false);
    assert.equal(isCustomerAccountActive({ status: 'active', deleted_at: new Date() }), false);
    assert.equal(isCustomerAccountActive(null), false);

    assert.throws(
      () => assertCustomerAccountActive({ status: 'suspended', deletedAt: null }),
      (err) => err.statusCode === 403 && err.code === 'ACCOUNT_SUSPENDED'
    );
  });

  it('keeps internal blocking metadata out of sanitizeUser payloads', () => {
    const sanitized = sanitizeUser({
      id: '550e8400-e29b-41d4-a716-446655440000',
      email: 'customer@example.com',
      fullName: 'Asha Rao',
      phone: '+919876543210',
      isEmailVerified: true,
      status: 'active',
      blockedReason: 'Chargeback fraud',
      blockedAt: new Date(),
      blockedByAdminId: '11111111-1111-4111-8111-111111111111',
      lastLoginAt: new Date('2026-12-01T00:00:00.000Z'),
      createdAt: new Date('2026-11-19T00:00:00.000Z'),
    });

    assert.equal(Object.hasOwn(sanitized, 'blockedReason'), false);
    assert.equal(Object.hasOwn(sanitized, 'blockedAt'), false);
    assert.equal(Object.hasOwn(sanitized, 'blockedByAdminId'), false);
    assert.deepEqual(Object.keys(sanitized).sort(), [
      'createdAt',
      'email',
      'fullName',
      'id',
      'isEmailVerified',
      'lastLoginAt',
      'phone',
      'status',
    ]);
  });
});
