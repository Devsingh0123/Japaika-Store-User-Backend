import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import request from 'supertest';
import app from '../../app.js';
import { sequelize, Faq, FAQ_STATUSES } from '../../models/index.js';

describe('Customer FAQ API integration tests (/api/v1/faqs)', () => {
  const runTag = crypto.randomBytes(4).toString('hex');
  const categoryName = (label) => `FaqCat-${runTag}-${label}`;
  const createdIds = [];

  let publishedCategorized;
  let publishedUncategorized;
  let publishedUnsafeHtml;
  let draftOnlyCatFaq;
  let softDeletedCatFaq;

  const shippingCat = categoryName('Shipping');
  const authCat = categoryName('100%_Authentic');
  const draftOnlyCat = categoryName('DraftOnly');
  const deletedOnlyCat = categoryName('DeletedOnly');

  before(async () => {
    const publishedAt = new Date('2026-12-01T08:00:00.000Z');

    publishedCategorized = await Faq.create({
      category: shippingCat,
      question: `How fast are orders dispatched? (${runTag})`,
      answer: '<p>Insured courier dispatch within <strong>24–48 hours</strong>.</p>',
      status: FAQ_STATUSES.PUBLISHED,
      sortOrder: -50,
      publishedAt,
    });
    createdIds.push(publishedCategorized.id);

    publishedUncategorized = await Faq.create({
      category: null,
      question: `How do I contact customer support? (${runTag})`,
      answer: '<p>Email support or open the help desk inside your account.</p>',
      status: FAQ_STATUSES.PUBLISHED,
      sortOrder: -40,
      publishedAt,
    });
    createdIds.push(publishedUncategorized.id);

    publishedUnsafeHtml = await Faq.create({
      category: authCat,
      question: `Are gemstones 100% natural and lab certified? (${runTag})`,
      answer:
        '<p onclick="evil()">Yes, 100% natural with IGI/GII certification.</p><script>alert(1)</script><a href="javascript:alert(2)">Verify</a>',
      status: FAQ_STATUSES.PUBLISHED,
      sortOrder: -30,
      publishedAt,
    });
    createdIds.push(publishedUnsafeHtml.id);

    draftOnlyCatFaq = await Faq.create({
      category: draftOnlyCat,
      question: `Internal unpublished draft question (${runTag})`,
      answer: '<p>Draft answer that must never leak.</p>',
      status: FAQ_STATUSES.DRAFT,
      sortOrder: -100,
    });
    createdIds.push(draftOnlyCatFaq.id);

    softDeletedCatFaq = await Faq.create({
      category: deletedOnlyCat,
      question: `Archived FAQ question (${runTag})`,
      answer: '<p>Soft-deleted answer that must stay hidden.</p>',
      status: FAQ_STATUSES.PUBLISHED,
      sortOrder: -90,
      publishedAt,
    });
    createdIds.push(softDeletedCatFaq.id);
    await softDeletedCatFaq.destroy();
  });

  after(async () => {
    if (createdIds.length > 0) {
      await Faq.destroy({ where: { id: createdIds }, force: true });
    }
    await sequelize.close();
  });

  describe('GET /api/v1/faqs', () => {
    it('returns published non-deleted FAQs ordered cleanly, exposes only published categories, strips XSS, and omits admin fields', async () => {
      const res = await request(app).get('/api/v1/faqs');

      assert.equal(res.status, 200);
      assert.equal(res.body.success, true);
      assert.match(res.headers['cache-control'] || '', /^public,\s*max-age=60/);

      const { items, categories } = res.body.data;
      assert.ok(Array.isArray(items));
      assert.ok(Array.isArray(categories));

      // Published-only categories; draft/soft-deleted categories must never appear
      assert.equal(categories.includes(shippingCat), true);
      assert.equal(categories.includes(authCat), true);
      assert.equal(categories.includes(draftOnlyCat), false);
      assert.equal(categories.includes(deletedOnlyCat), false);

      const ids = items.map((item) => item.id);
      assert.equal(ids.includes(draftOnlyCatFaq.id), false);
      assert.equal(ids.includes(softDeletedCatFaq.id), false);

      const firstIdx = ids.indexOf(publishedCategorized.id);
      const secondIdx = ids.indexOf(publishedUncategorized.id);
      const thirdIdx = ids.indexOf(publishedUnsafeHtml.id);
      assert.ok(firstIdx >= 0 && secondIdx > firstIdx && thirdIdx > secondIdx);

      const unsafeItem = items[thirdIdx];
      assert.match(unsafeItem.answer, /Yes, 100% natural/);
      assert.doesNotMatch(unsafeItem.answer, /<script/i);
      assert.doesNotMatch(unsafeItem.answer, /\bonclick\b/i);
      assert.doesNotMatch(unsafeItem.answer, /javascript:/i);
      assert.equal(Object.hasOwn(unsafeItem, 'status'), false);
      assert.equal(Object.hasOwn(unsafeItem, 'createdByAdminId'), false);
      assert.equal(Object.hasOwn(unsafeItem, 'updatedByAdminId'), false);
      assert.equal(Object.hasOwn(unsafeItem, 'deletedAt'), false);
    });

    it('filters by ?category (while keeping published categories intact), ?uncategorized, and literal ?search wildcards', async () => {
      const byCategory = await request(app)
        .get('/api/v1/faqs')
        .query({ category: shippingCat });
      assert.equal(byCategory.status, 200);
      assert.deepEqual(
        byCategory.body.data.items.map((item) => item.id),
        [publishedCategorized.id]
      );
      assert.equal(byCategory.body.data.categories.includes(authCat), true);

      const uncategorizedRes = await request(app)
        .get('/api/v1/faqs')
        .query({ uncategorized: 'true' });
      assert.equal(uncategorizedRes.status, 200);
      assert.ok(
        uncategorizedRes.body.data.items.some((item) => item.id === publishedUncategorized.id)
      );
      assert.equal(
        uncategorizedRes.body.data.items.every((item) => item.category === null),
        true
      );

      const categorizedOnlyRes = await request(app)
        .get('/api/v1/faqs')
        .query({ uncategorized: 'false' });
      assert.equal(categorizedOnlyRes.status, 200);
      assert.equal(
        categorizedOnlyRes.body.data.items.some((item) => item.id === publishedUncategorized.id),
        false
      );
      assert.equal(
        categorizedOnlyRes.body.data.items.every((item) => item.category !== null),
        true
      );

      // Search with % and _ characters should match literally rather than acting as broad wildcards
      const literalWildcardSearch = await request(app)
        .get('/api/v1/faqs')
        .query({ search: `100% natural` });
      assert.equal(literalWildcardSearch.status, 200);
      const matchedIds = literalWildcardSearch.body.data.items.map((item) => item.id);
      assert.equal(matchedIds.includes(publishedUnsafeHtml.id), true);
      assert.equal(matchedIds.includes(publishedCategorized.id), false);
    });

    it('respects ?limit and rejects draft-probing, conflicting, or out-of-range query parameters', async () => {
      const limitedRes = await request(app).get('/api/v1/faqs?limit=1');
      assert.equal(limitedRes.status, 200);
      assert.equal(limitedRes.body.data.items.length, 1);

      for (const badQuery of [
        { status: 'draft' },
        { includeDrafts: 'true' },
        { category: shippingCat, uncategorized: 'true' },
        { category: '   ' },
        { limit: '0' },
        { limit: '101' },
      ]) {
        const badRes = await request(app).get('/api/v1/faqs').query(badQuery);
        assert.equal(badRes.status, 400, `Expected 400 for query ${JSON.stringify(badQuery)}`);
        assert.equal(badRes.body.error.code, 'VALIDATION_ERROR');
      }
    });
  });

  describe('GET /api/v1/faqs/:id', () => {
    it('returns a published FAQ by UUID with sanitized HTML answer', async () => {
      const res = await request(app).get(`/api/v1/faqs/${publishedCategorized.id}`);

      assert.equal(res.status, 200);
      assert.equal(res.body.success, true);
      assert.match(res.headers['cache-control'] || '', /^public,\s*max-age=60/);
      assert.equal(res.body.data.faq.id, publishedCategorized.id);
      assert.equal(res.body.data.faq.category, shippingCat);
      assert.equal(res.body.data.faq.question, publishedCategorized.question);
      assert.equal(Object.hasOwn(res.body.data.faq, 'status'), false);
    });

    it('returns 404 FAQ_NOT_FOUND for draft, unpublished, soft-deleted, or unknown UUIDs, and 400 VALIDATION_ERROR for non-UUID IDs', async () => {
      for (const hiddenId of [
        draftOnlyCatFaq.id,
        softDeletedCatFaq.id,
        crypto.randomUUID(),
      ]) {
        const res = await request(app).get(`/api/v1/faqs/${hiddenId}`);
        assert.equal(res.status, 404);
        assert.equal(res.body.error.code, 'FAQ_NOT_FOUND');
      }

      // Unpublish a previously published FAQ -> immediately returns 404
      await publishedUncategorized.update({ status: FAQ_STATUSES.DRAFT, publishedAt: null });
      const unpublishedRes = await request(app).get(`/api/v1/faqs/${publishedUncategorized.id}`);
      assert.equal(unpublishedRes.status, 404);
      assert.equal(unpublishedRes.body.error.code, 'FAQ_NOT_FOUND');

      const invalidIdRes = await request(app).get('/api/v1/faqs/not-a-valid-uuid');
      assert.equal(invalidIdRes.status, 400);
      assert.equal(invalidIdRes.body.error.code, 'VALIDATION_ERROR');
    });
  });
});
