import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  Review,
  REVIEW_SOURCES,
  ALL_REVIEW_SOURCES,
  REVIEW_STATUSES,
  ALL_REVIEW_STATUSES,
} from '../../models/index.js';
import {
  MAX_REVIEW_IMAGES,
  buildRatingSummaryFromRows,
  extractStoredReviewImages,
  resolveRetainedCustomerImages,
  serializeReviewImages,
  deriveReviewerName,
  deriveReviewerLocation,
  serializePublicReview,
  serializeCustomerOwnReview,
} from '../../services/review.service.js';

describe('Review model & review service helpers', () => {
  it('defines aligned Review Sequelize model and frozen source/status enums', () => {
    assert.deepEqual(ALL_REVIEW_SOURCES, ['customer', 'admin']);
    assert.deepEqual(ALL_REVIEW_STATUSES, ['pending', 'approved', 'rejected']);
    assert.equal(Review.getTableName(), 'reviews');
    assert.equal(Review.options.paranoid, true);
    assert.equal(Review.rawAttributes.productId.field, 'product_id');
    assert.equal(Review.rawAttributes.userId.field, 'user_id');
    assert.equal(Review.rawAttributes.orderId.field, 'order_id');
    assert.equal(Review.rawAttributes.isVerifiedPurchase.field, 'is_verified_purchase');
    assert.equal(Review.rawAttributes.status.defaultValue, REVIEW_STATUSES.PENDING);
    assert.equal(Review.rawAttributes.source.defaultValue, REVIEW_SOURCES.CUSTOMER);
  });

  it('computes accurate average ratings, review counts, and 1-5 distribution', () => {
    assert.deepEqual(buildRatingSummaryFromRows([]), {
      averageRating: 0,
      totalReviews: 0,
      distribution: { 5: 0, 4: 0, 3: 0, 2: 0, 1: 0 },
    });

    const summary = buildRatingSummaryFromRows([
      { rating: 5, count: 3 },
      { rating: 4, count: 1 },
      { rating: 2, count: 1 },
    ]);

    // (15 + 4 + 2) / 5 = 4.2
    assert.deepEqual(summary, {
      averageRating: 4.2,
      totalReviews: 5,
      distribution: { 5: 3, 4: 1, 3: 0, 2: 1, 1: 0 },
    });
  });

  it('retains only existing review images with preserved publicId, rejects external URLs, and strips publicId on serialization', () => {
    const existing = extractStoredReviewImages([
      {
        url: 'https://res.cloudinary.com/demo/image/upload/japaika-ecom/reviews/1.webp',
        publicId: 'japaika-ecom/reviews/1',
        altText: 'Original alt',
      },
      {
        url: 'https://res.cloudinary.com/demo/image/upload/japaika-ecom/reviews/2.webp',
        publicId: 'japaika-ecom/reviews/2',
        altText: null,
      },
    ]);

    assert.equal(existing.length, 2);
    assert.equal(resolveRetainedCustomerImages(existing, undefined), existing);
    assert.deepEqual(resolveRetainedCustomerImages(existing, null), []);
    assert.deepEqual(resolveRetainedCustomerImages(existing, []), []);

    const retained = resolveRetainedCustomerImages(existing, [
      {
        url: ' https://res.cloudinary.com/demo/image/upload/japaika-ecom/reviews/1.webp ',
        altText: '  Updated alt  ',
      },
      {
        url: 'https://res.cloudinary.com/demo/image/upload/japaika-ecom/reviews/1.webp',
        altText: 'Duplicate ignored',
      },
    ]);

    assert.deepEqual(retained, [
      {
        url: 'https://res.cloudinary.com/demo/image/upload/japaika-ecom/reviews/1.webp',
        publicId: 'japaika-ecom/reviews/1',
        altText: 'Updated alt',
      },
    ]);

    // Any URL not already stored on that review is rejected (no arbitrary external URLs)
    assert.throws(
      () =>
        resolveRetainedCustomerImages(existing, [
          { url: 'https://external.example.com/untrusted.jpg' },
        ]),
      (err) => err.statusCode === 400 && err.code === 'VALIDATION_ERROR'
    );

    const tooMany = Array.from({ length: MAX_REVIEW_IMAGES + 1 }, () => ({
      url: 'https://res.cloudinary.com/demo/image/upload/japaika-ecom/reviews/1.webp',
    }));
    assert.throws(
      () => resolveRetainedCustomerImages(existing, tooMany),
      (err) => err.statusCode === 400 && err.code === 'VALIDATION_ERROR'
    );

    const serialized = serializeReviewImages([
      {
        url: 'https://res.cloudinary.com/demo/image/upload/japaika-ecom/reviews/admin-1.webp',
        publicId: 'japaika-ecom/reviews/admin-1',
        altText: 'Packaging',
      },
      { url: 'http://blocked.example.com/bad.jpg' },
    ]);
    assert.deepEqual(serialized, [
      {
        url: 'https://res.cloudinary.com/demo/image/upload/japaika-ecom/reviews/admin-1.webp',
        altText: 'Packaging',
      },
    ]);
  });

  it('derives privacy-safe reviewer names/locations and strips admin/private fields from public responses', () => {
    assert.equal(deriveReviewerName({ fullName: '  Ananya Sharma  ', email: 'a@b.com' }), 'Ananya Sharma');
    assert.equal(deriveReviewerName({ fullName: '', email: 'priya.verma+shop@example.com' }), 'Priya Verma Shop');
    assert.equal(deriveReviewerName({}), 'Verified Customer');

    assert.equal(deriveReviewerLocation({ city: 'Bengaluru', state: 'Karnataka', country: 'IN' }), 'Bengaluru, IN');
    assert.equal(deriveReviewerLocation({ state: 'California', country: 'us' }), 'California, US');
    assert.equal(deriveReviewerLocation(null), null);

    const rawReview = {
      id: 'rev-1',
      productId: 'prod-1',
      userId: 'user-secret-1',
      orderId: 'order-1',
      source: 'customer',
      reviewerName: 'Ananya Sharma',
      reviewerLocation: 'Bengaluru, IN',
      rating: 5,
      title: 'Authentic Rudraksha',
      comment: 'Excellent packaging and certification included.',
      images: [{ url: 'https://cdn.example.com/rev.webp', publicId: 'japaika-ecom/reviews/rev', altText: 'Box' }],
      isVerifiedPurchase: true,
      status: 'approved',
      moderationNote: 'Internal moderator note',
      moderatedByAdminId: 'admin-1',
      createdByAdminId: null,
      updatedByAdminId: null,
      created_at: new Date('2026-12-08T06:00:00.000Z'),
      updated_at: new Date('2026-12-08T06:05:00.000Z'),
      product: { id: 'prod-1', name: 'Nepali Rudraksha', slug: 'nepali-rudraksha' },
    };

    const publicPayload = serializePublicReview(rawReview, { includeProduct: true });
    assert.equal(publicPayload.userId, undefined);
    assert.equal(publicPayload.orderId, undefined);
    assert.equal(publicPayload.status, undefined);
    assert.equal(publicPayload.moderationNote, undefined);
    assert.equal(publicPayload.moderatedByAdminId, undefined);
    assert.deepEqual(publicPayload.images, [{ url: 'https://cdn.example.com/rev.webp', altText: 'Box' }]);
    assert.deepEqual(publicPayload.product, {
      id: 'prod-1',
      name: 'Nepali Rudraksha',
      slug: 'nepali-rudraksha',
    });

    const ownPayload = serializeCustomerOwnReview(rawReview, { includeProduct: true });
    assert.equal(ownPayload.status, 'approved');
    assert.equal(ownPayload.orderId, 'order-1');
    assert.equal(ownPayload.moderationNote, undefined);
    assert.equal(ownPayload.moderatedByAdminId, undefined);
  });
});
