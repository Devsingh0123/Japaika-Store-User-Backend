import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import request from 'supertest';
import app from '../../app.js';
import { sequelize, LegalPage, LEGAL_PAGE_STATUSES } from '../../models/index.js';

describe('Customer Legal Pages API integration tests (/api/v1/legal-pages)', () => {
  const runTag = crypto.randomBytes(4).toString('hex');
  const makeSlug = (label) => `legal-test-${runTag}-${label}`;
  const createdIds = [];

  let publishedFirst;
  let publishedSecond;
  let publishedUnsafeHtml;
  let draftPage;
  let softDeletedPage;

  before(async () => {
    const publishedAt = new Date('2026-12-01T06:00:00.000Z');

    publishedFirst = await LegalPage.create({
      title: `Privacy Policy (${runTag})`,
      slug: makeSlug('privacy-policy'),
      summary: 'How Japaika handles customer data.',
      content: '<h1>Privacy Policy</h1><p>We respect your privacy and protect your data.</p>',
      status: LEGAL_PAGE_STATUSES.PUBLISHED,
      sortOrder: -50,
      seoTitle: 'Privacy Policy | Japaika',
      seoDescription: 'Read our privacy practices.',
      publishedAt,
    });
    createdIds.push(publishedFirst.id);

    publishedSecond = await LegalPage.create({
      title: `Return & Refund Policy (${runTag})`,
      slug: makeSlug('return-refund-policy'),
      summary: 'Eligibility and timelines for returns and refunds.',
      content: '<h1>Return &amp; Refund Policy</h1><p>7-day return window for sealed items.</p>',
      status: LEGAL_PAGE_STATUSES.PUBLISHED,
      sortOrder: -40,
      publishedAt,
    });
    createdIds.push(publishedSecond.id);

    publishedUnsafeHtml = await LegalPage.create({
      title: `Shipping Policy (${runTag})`,
      slug: makeSlug('shipping-policy'),
      summary: null,
      content:
        '<h1>Shipping Policy</h1><p onclick="evil()">Insured courier delivery.</p><script>alert(1)</script><a href="javascript:alert(2)">Bad</a>',
      status: LEGAL_PAGE_STATUSES.PUBLISHED,
      sortOrder: -30,
      publishedAt,
    });
    createdIds.push(publishedUnsafeHtml.id);

    draftPage = await LegalPage.create({
      title: `Draft Compliance Note (${runTag})`,
      slug: makeSlug('draft-compliance'),
      summary: 'Internal draft never visible publicly.',
      content: '<p>Draft text that must never leak to customers.</p>',
      status: LEGAL_PAGE_STATUSES.DRAFT,
      sortOrder: -100,
    });
    createdIds.push(draftPage.id);

    softDeletedPage = await LegalPage.create({
      title: `Deleted Policy (${runTag})`,
      slug: makeSlug('deleted-policy'),
      content: '<p>Previously published page now archived.</p>',
      status: LEGAL_PAGE_STATUSES.PUBLISHED,
      sortOrder: -90,
      publishedAt,
    });
    createdIds.push(softDeletedPage.id);
    await softDeletedPage.destroy();
  });

  after(async () => {
    if (createdIds.length > 0) {
      await LegalPage.destroy({ where: { id: createdIds }, force: true });
    }
    await sequelize.close();
  });

  describe('GET /api/v1/legal-pages', () => {
    it('returns published non-deleted pages ordered by sortOrder ASC, hides drafts/deleted, and omits content & admin fields', async () => {
      const res = await request(app).get('/api/v1/legal-pages');

      assert.equal(res.status, 200);
      assert.equal(res.body.success, true);
      assert.match(res.headers['cache-control'] || '', /^public,\s*max-age=60/);

      const items = res.body.data.items;
      assert.ok(Array.isArray(items));

      const ids = items.map((item) => item.id);
      assert.equal(ids.includes(draftPage.id), false);
      assert.equal(ids.includes(softDeletedPage.id), false);

      const firstIdx = ids.indexOf(publishedFirst.id);
      const secondIdx = ids.indexOf(publishedSecond.id);
      const thirdIdx = ids.indexOf(publishedUnsafeHtml.id);
      assert.ok(firstIdx >= 0 && secondIdx > firstIdx && thirdIdx > secondIdx);

      const firstItem = items[firstIdx];
      assert.equal(firstItem.slug, publishedFirst.slug);
      assert.equal(firstItem.title, publishedFirst.title);
      assert.equal(firstItem.summary, 'How Japaika handles customer data.');
      assert.deepEqual(firstItem.seo, {
        title: 'Privacy Policy | Japaika',
        description: 'Read our privacy practices.',
      });
      assert.equal(Object.hasOwn(firstItem, 'content'), false);
      assert.equal(Object.hasOwn(firstItem, 'showInFooter'), false);
      assert.equal(Object.hasOwn(firstItem, 'createdByAdminId'), false);
      assert.equal(Object.hasOwn(firstItem, 'updatedByAdminId'), false);
      assert.equal(Object.hasOwn(firstItem, 'deletedAt'), false);
    });

    it('respects ?limit and rejects unsupported or draft-probing query parameters', async () => {
      const limitedRes = await request(app).get('/api/v1/legal-pages?limit=1');
      assert.equal(limitedRes.status, 200);
      assert.equal(limitedRes.body.data.items.length, 1);

      for (const badQuery of [
        'status=draft',
        'includeDrafts=true',
        'showInFooter=true',
        'limit=0',
        'limit=51',
      ]) {
        const badRes = await request(app).get(`/api/v1/legal-pages?${badQuery}`);
        assert.equal(badRes.status, 400, `Expected 400 for query ?${badQuery}`);
        assert.equal(badRes.body.error.code, 'VALIDATION_ERROR');
      }
    });
  });

  describe('GET /api/v1/legal-pages/:slug', () => {
    it('returns a published legal page case-insensitively with sanitized HTML content', async () => {
      const res = await request(app).get(
        `/api/v1/legal-pages/${publishedUnsafeHtml.slug.toUpperCase()}`
      );

      assert.equal(res.status, 200);
      assert.equal(res.body.success, true);
      assert.match(res.headers['cache-control'] || '', /^public,\s*max-age=60/);

      const page = res.body.data.legalPage;
      assert.equal(page.id, publishedUnsafeHtml.id);
      assert.equal(page.slug, publishedUnsafeHtml.slug);
      assert.match(page.content, /<h1>Shipping Policy<\/h1>/);
      assert.doesNotMatch(page.content, /<script/i);
      assert.doesNotMatch(page.content, /\bonclick\b/i);
      assert.doesNotMatch(page.content, /javascript:/i);
      assert.equal(Object.hasOwn(page, 'showInFooter'), false);
      assert.equal(Object.hasOwn(page, 'createdByAdminId'), false);
      assert.equal(Object.hasOwn(page, 'updatedByAdminId'), false);
    });

    it('returns 404 LEGAL_PAGE_NOT_FOUND for draft, unpublished, soft-deleted, or missing slugs, and 400 for invalid slug syntax', async () => {
      const draftRes = await request(app).get(`/api/v1/legal-pages/${draftPage.slug}`);
      assert.equal(draftRes.status, 404);
      assert.equal(draftRes.body.error.code, 'LEGAL_PAGE_NOT_FOUND');

      const deletedRes = await request(app).get(`/api/v1/legal-pages/${softDeletedPage.slug}`);
      assert.equal(deletedRes.status, 404);
      assert.equal(deletedRes.body.error.code, 'LEGAL_PAGE_NOT_FOUND');

      const missingRes = await request(app).get(`/api/v1/legal-pages/missing-${runTag}`);
      assert.equal(missingRes.status, 404);
      assert.equal(missingRes.body.error.code, 'LEGAL_PAGE_NOT_FOUND');

      // Transition a published page back to draft (unpublish) -> immediately returns 404
      await publishedSecond.update({ status: LEGAL_PAGE_STATUSES.DRAFT });
      const unpublishedRes = await request(app).get(
        `/api/v1/legal-pages/${publishedSecond.slug}`
      );
      assert.equal(unpublishedRes.status, 404);
      assert.equal(unpublishedRes.body.error.code, 'LEGAL_PAGE_NOT_FOUND');

      // Malformed or deleted-suffix slug rejected with 400
      const invalidSlugRes = await request(app).get('/api/v1/legal-pages/bad--del-1234!');
      assert.equal(invalidSlugRes.status, 400);
      assert.equal(invalidSlugRes.body.error.code, 'VALIDATION_ERROR');
    });
  });
});
