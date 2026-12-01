import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  LegalPage,
  LEGAL_PAGE_STATUSES,
  ALL_LEGAL_PAGE_STATUSES,
} from '../../models/index.js';
import {
  sanitizeCustomerHtml,
  serializeLegalPageSummary,
  serializeLegalPageDetail,
} from '../../services/legalPage.service.js';

describe('LegalPage model & customer legal page service helpers', () => {
  it('defines aligned LegalPage Sequelize model without show_in_footer', () => {
    assert.deepEqual(LEGAL_PAGE_STATUSES, {
      DRAFT: 'draft',
      PUBLISHED: 'published',
    });
    assert.deepEqual(ALL_LEGAL_PAGE_STATUSES, ['draft', 'published']);
    assert.equal(LegalPage.tableName, 'legal_pages');
    assert.equal(LegalPage.options.paranoid, true);
    assert.equal(Object.hasOwn(LegalPage.rawAttributes, 'showInFooter'), false);
    assert.equal(LegalPage.rawAttributes.sortOrder.field, 'sort_order');
    assert.equal(LegalPage.rawAttributes.publishedAt.field, 'published_at');
  });

  it('sanitizes dangerous HTML tags, event handlers, and javascript/data URIs on read', () => {
    const dirty =
      '<h1>Privacy Policy</h1>' +
      '<p onclick="alert(1)">Read our <a href="javascript:alert(2)">policy</a> ' +
      'and <a href="/contact" target="_blank">contact us</a>.</p>' +
      '<script>alert("xss")</script>' +
      '<iframe src="https://evil.example.com"></iframe>' +
      '<img src="java\tscript:alert(3)" onerror="alert(4)">';

    const clean = sanitizeCustomerHtml(dirty);

    assert.match(clean, /<h1>Privacy Policy<\/h1>/);
    assert.match(clean, /href="#"/);
    assert.match(clean, /href="\/contact" target="_blank"/);
    assert.doesNotMatch(clean, /<script/i);
    assert.doesNotMatch(clean, /<iframe/i);
    assert.doesNotMatch(clean, /\bonclick\b/i);
    assert.doesNotMatch(clean, /\bonerror\b/i);
    assert.doesNotMatch(clean, /javascript:/i);
  });

  it('serializes customer-safe summary and detail payloads without admin or footer fields', () => {
    const row = {
      id: '550e8400-e29b-41d4-a716-446655440000',
      title: 'Terms & Conditions',
      slug: 'terms-and-conditions',
      summary: 'Platform terms of use.',
      content: '<p>Safe content here.</p><script>bad()</script>',
      status: 'published',
      sortOrder: 2,
      seoTitle: 'Terms | Japaika',
      seoDescription: 'Read Japaika terms.',
      publishedAt: '2026-12-01T07:00:00.000Z',
      createdByAdminId: '11111111-1111-4111-8111-111111111111',
      updatedByAdminId: '22222222-2222-4222-8222-222222222222',
      createdAt: '2026-12-01T06:00:00.000Z',
      updatedAt: '2026-12-01T07:00:00.000Z',
      deletedAt: null,
    };

    const summary = serializeLegalPageSummary(row);
    assert.deepEqual(Object.keys(summary).sort(), [
      'id',
      'publishedAt',
      'seo',
      'slug',
      'sortOrder',
      'summary',
      'title',
      'updatedAt',
    ]);
    assert.equal(Object.hasOwn(summary, 'content'), false);
    assert.equal(Object.hasOwn(summary, 'showInFooter'), false);
    assert.equal(Object.hasOwn(summary, 'createdByAdminId'), false);
    assert.equal(Object.hasOwn(summary, 'updatedByAdminId'), false);
    assert.deepEqual(summary.seo, {
      title: 'Terms | Japaika',
      description: 'Read Japaika terms.',
    });

    const detail = serializeLegalPageDetail(row);
    assert.equal(detail.content, '<p>Safe content here.</p>');
    assert.equal(Object.hasOwn(detail, 'showInFooter'), false);
    assert.equal(Object.hasOwn(detail, 'createdByAdminId'), false);
    assert.equal(Object.hasOwn(detail, 'updatedByAdminId'), false);
  });
});
