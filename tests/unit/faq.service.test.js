import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { Faq, FAQ_STATUSES, ALL_FAQ_STATUSES } from '../../models/index.js';
import { serializePublicFaq } from '../../services/faq.service.js';

describe('Faq model & customer FAQ service helpers', () => {
  it('defines aligned single-table Faq Sequelize schema', () => {
    assert.deepEqual(FAQ_STATUSES, {
      DRAFT: 'draft',
      PUBLISHED: 'published',
    });
    assert.deepEqual(ALL_FAQ_STATUSES, ['draft', 'published']);
    assert.ok(Object.isFrozen(FAQ_STATUSES));
    assert.ok(Object.isFrozen(ALL_FAQ_STATUSES));
    assert.equal(Faq.tableName, 'faqs');
    assert.equal(Faq.options.paranoid, true);
    assert.equal(Faq.rawAttributes.category.allowNull, true);
    assert.equal(Faq.rawAttributes.sortOrder.field, 'sort_order');
    assert.equal(Faq.rawAttributes.publishedAt.field, 'published_at');
    assert.equal(Object.hasOwn(Faq.rawAttributes, 'page'), false);
    assert.equal(Object.hasOwn(Faq.rawAttributes, 'placement'), false);
    assert.equal(Object.hasOwn(Faq.rawAttributes, 'showInFooter'), false);
  });

  it('serializes customer-safe FAQ payload with sanitized HTML and zero admin fields', () => {
    const serialized = serializePublicFaq({
      id: '550e8400-e29b-41d4-a716-446655440000',
      category: 'Shipping & Dispatch',
      question: 'Are gemstones insured in transit?',
      answer:
        '<p onclick="evil()">Yes, <strong>100% insured</strong>.</p><script>alert(1)</script><a href="javascript:alert(2)">Track</a>',
      status: 'published',
      sortOrder: 3,
      publishedAt: '2026-12-01T08:00:00.000Z',
      createdByAdminId: '11111111-1111-4111-8111-111111111111',
      updatedByAdminId: '22222222-2222-4222-8222-222222222222',
      createdAt: '2026-12-01T07:00:00.000Z',
      updatedAt: '2026-12-01T08:00:00.000Z',
      deletedAt: null,
    });

    assert.deepEqual(Object.keys(serialized).sort(), [
      'answer',
      'category',
      'id',
      'publishedAt',
      'question',
      'sortOrder',
      'updatedAt',
    ]);
    assert.equal(serialized.category, 'Shipping & Dispatch');
    assert.equal(serialized.sortOrder, 3);
    assert.match(serialized.answer, /<strong>100% insured<\/strong>/);
    assert.match(serialized.answer, /href="#"/);
    assert.doesNotMatch(serialized.answer, /<script/i);
    assert.doesNotMatch(serialized.answer, /\bonclick\b/i);
    assert.doesNotMatch(serialized.answer, /javascript:/i);
    assert.equal(Object.hasOwn(serialized, 'status'), false);
    assert.equal(Object.hasOwn(serialized, 'createdByAdminId'), false);
    assert.equal(Object.hasOwn(serialized, 'updatedByAdminId'), false);
    assert.equal(Object.hasOwn(serialized, 'deletedAt'), false);
  });
});
