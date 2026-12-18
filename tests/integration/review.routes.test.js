import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import request from 'supertest';
import app from '../../app.js';
import {
  sequelize,
  User,
  Category,
  Product,
  ProductCategory,
  ProductVariant,
  Order,
  OrderItem,
  Review,
  ORDER_STATUSES,
  PAYMENT_STATUSES,
  REVIEW_SOURCES,
  REVIEW_STATUSES,
} from '../../models/index.js';
import { signAccessToken, ACCESS_COOKIE_NAME } from '../../services/token.service.js';
import { extractStoredReviewImages } from '../../services/review.service.js';
import mediaService from '../../services/media.service.js';
import { AppError } from '../../utils/http.js';

const VALID_PNG_BUFFER = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
]);
const VALID_JPEG_BUFFER = Buffer.from([
  0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01,
]);
const SPOOFED_TEXT_BUFFER = Buffer.from('not a real image payload at all');

describe('Ratings & Reviews API integration tests (/api/v1/products/:slug/reviews & /api/v1/reviews)', () => {
  const runTag = `${Date.now().toString(36)}-${crypto.randomBytes(3).toString('hex')}`;
  const slug = (base) => `revtest-${base}-${runTag}`;
  const sku = (base) => `RVT-${base}-${runTag}`.toUpperCase().slice(0, 64);

  const createdUserIds = [];
  const createdCategoryIds = [];
  const createdProductIds = [];
  const createdOrderIds = [];
  const createdReviewIds = [];

  let deliveredBuyer;
  let pendingOrderBuyer;
  let deliveredBuyerCookie;
  let pendingOrderBuyerCookie;

  let category;
  let productA;
  let productB;
  let draftProduct;
  let variantA1;
  let variantA2;
  let deliveredOrderUs;
  let customerReviewId;
  let uploadedPublicIds = [];
  let deletedPublicIds = [];
  let failOnUploadCall = null;
  let uploadCounter = 0;

  const originalUploadReviewImageBuffer = mediaService.uploadReviewImageBuffer;
  const originalDeleteImageByPublicId = mediaService.deleteImageByPublicId;

  function authCookieFor(user) {
    const token = signAccessToken(user);
    return `${ACCESS_COOKIE_NAME}=${token}`;
  }

  before(async () => {
    await sequelize.authenticate();

    mediaService.uploadReviewImageBuffer = async (buffer, { folder } = {}) => {
      uploadCounter += 1;
      assert.ok(Buffer.isBuffer(buffer) && buffer.length > 0);
      assert.equal(folder, 'japaika-ecom/reviews');
      if (failOnUploadCall !== null && uploadCounter === failOnUploadCall) {
        throw new AppError(502, 'IMAGE_UPLOAD_FAILED', 'Simulated upload failure');
      }
      const imagePublicId = `japaika-ecom/reviews/test-${runTag}-${uploadCounter}`;
      const imageUrl = `https://res.cloudinary.com/demo/image/upload/${imagePublicId}.webp`;
      uploadedPublicIds.push(imagePublicId);
      return { imageUrl, imagePublicId };
    };

    mediaService.deleteImageByPublicId = async (publicId) => {
      deletedPublicIds.push(publicId);
      return { deleted: true, reason: 'ok' };
    };

    deliveredBuyer = await User.create({
      email: `review-buyer-1-${runTag}@example.com`,
      fullName: 'Ananya Sharma',
      isVerified: true,
      status: 'active',
    });
    pendingOrderBuyer = await User.create({
      email: `review-buyer-2-${runTag}@example.com`,
      fullName: 'Rohan Mehta',
      isVerified: true,
      status: 'active',
    });
    createdUserIds.push(deliveredBuyer.id, pendingOrderBuyer.id);
    deliveredBuyerCookie = authCookieFor(deliveredBuyer);
    pendingOrderBuyerCookie = authCookieFor(pendingOrderBuyer);

    category = await Category.create({
      name: `Review Gemstones ${runTag}`,
      slug: slug('gemstones'),
      isActive: true,
      sortOrder: 1,
    });
    createdCategoryIds.push(category.id);

    productA = await Product.create({
      name: `Ceylon Yellow Sapphire ${runTag}`,
      slug: slug('yellow-sapphire'),
      productType: 'variant',
      status: 'active',
      taxes: {
        IN: { label: 'GST', rate: 3 },
        US: { label: 'Tax', rate: 0 },
      },
      publishedAt: new Date('2026-12-01T08:00:00.000Z'),
    });
    productB = await Product.create({
      name: `Nepali Rudraksha Mala ${runTag}`,
      slug: slug('rudraksha-mala'),
      productType: 'simple',
      status: 'active',
      taxes: {
        IN: { label: 'GST', rate: 5 },
        US: { label: 'Tax', rate: 0 },
      },
      publishedAt: new Date('2026-12-01T09:00:00.000Z'),
    });
    draftProduct = await Product.create({
      name: `Draft Coral Ring ${runTag}`,
      slug: slug('draft-coral'),
      productType: 'simple',
      status: 'draft',
      taxes: {
        IN: { label: 'GST', rate: 3 },
        US: { label: 'Tax', rate: 0 },
      },
    });
    createdProductIds.push(productA.id, productB.id, draftProduct.id);

    await ProductCategory.bulkCreate([
      { productId: productA.id, categoryId: category.id, isPrimary: true },
      { productId: productB.id, categoryId: category.id, isPrimary: true },
      { productId: draftProduct.id, categoryId: category.id, isPrimary: true },
    ]);

    variantA1 = await ProductVariant.create({
      productId: productA.id,
      sku: sku('SAP-5R'),
      title: '5 Ratti',
      optionValues: { Weight: '5 Ratti' },
      optionSignature: 'weight=5 ratti',
      prices: {
        IN: { currency: 'INR', price: 20000, salePrice: null },
        US: { currency: 'USD', price: 250, salePrice: null },
      },
      stockQuantity: 10,
      isActive: true,
      isDefault: true,
    });
    variantA2 = await ProductVariant.create({
      productId: productA.id,
      sku: sku('SAP-7R'),
      title: '7 Ratti',
      optionValues: { Weight: '7 Ratti' },
      optionSignature: 'weight=7 ratti',
      prices: {
        IN: { currency: 'INR', price: 28000, salePrice: null },
        US: { currency: 'USD', price: 340, salePrice: null },
      },
      stockQuantity: 5,
      isActive: true,
      isDefault: false,
    });
    await ProductVariant.create({
      productId: productB.id,
      sku: sku('RUD-108'),
      title: 'Default',
      optionSignature: 'default',
      prices: {
        IN: { currency: 'INR', price: 1500, salePrice: null },
        US: { currency: 'USD', price: 30, salePrice: null },
      },
      stockQuantity: 15,
      isActive: true,
      isDefault: true,
    });

    // Delivered US order for deliveredBuyer buying variantA2 of productA
    deliveredOrderUs = await Order.create({
      orderNumber: `JPK-20261208-${crypto.randomBytes(3).toString('hex').toUpperCase()}`,
      userId: deliveredBuyer.id,
      country: 'US',
      currency: 'USD',
      status: ORDER_STATUSES.DELIVERED,
      paymentMethod: 'razorpay',
      paymentStatus: PAYMENT_STATUSES.PAID,
      subtotalAmount: '340.00',
      discountAmount: '0.00',
      shippingAmount: '0.00',
      taxAmount: '0.00',
      grandTotalAmount: '340.00',
      shippingAddress: {
        fullName: 'Ananya Sharma',
        phone: '+14155550199',
        addressLine1: '500 Market St',
        city: 'San Francisco',
        state: 'California',
        postalCode: '94105',
        country: 'US',
      },
      paidAt: new Date('2026-12-02T10:00:00.000Z'),
      deliveredAt: new Date('2026-12-05T10:00:00.000Z'),
    });
    createdOrderIds.push(deliveredOrderUs.id);

    await OrderItem.create({
      orderId: deliveredOrderUs.id,
      productId: productA.id,
      variantId: variantA2.id,
      productName: productA.name,
      productSlug: productA.slug,
      variantTitle: variantA2.title,
      sku: variantA2.sku,
      taxLabel: 'Tax',
      taxRate: '0.00',
      quantity: 1,
      unitPrice: '340.00',
      unitEffectivePrice: '340.00',
      lineTotal: '340.00',
      taxAmount: '0.00',
    });

    // Shipped (NOT delivered) IN order for pendingOrderBuyer on productA -> must NOT be eligible
    const shippedOrderIn = await Order.create({
      orderNumber: `JPK-20261208-${crypto.randomBytes(3).toString('hex').toUpperCase()}`,
      userId: pendingOrderBuyer.id,
      country: 'IN',
      currency: 'INR',
      status: ORDER_STATUSES.SHIPPED,
      paymentMethod: 'razorpay',
      paymentStatus: PAYMENT_STATUSES.PAID,
      subtotalAmount: '20000.00',
      discountAmount: '0.00',
      shippingAmount: '0.00',
      taxAmount: '582.52',
      grandTotalAmount: '20000.00',
      shippingAddress: {
        fullName: 'Rohan Mehta',
        phone: '+919876543210',
        addressLine1: '12 MG Road',
        city: 'Bengaluru',
        state: 'Karnataka',
        postalCode: '560001',
        country: 'IN',
      },
      paidAt: new Date('2026-12-06T10:00:00.000Z'),
    });
    createdOrderIds.push(shippedOrderIn.id);

    await OrderItem.create({
      orderId: shippedOrderIn.id,
      productId: productA.id,
      variantId: variantA1.id,
      productName: productA.name,
      productSlug: productA.slug,
      variantTitle: variantA1.title,
      sku: variantA1.sku,
      taxLabel: 'GST',
      taxRate: '3.00',
      quantity: 1,
      unitPrice: '20000.00',
      unitEffectivePrice: '20000.00',
      lineTotal: '20000.00',
      taxAmount: '582.52',
    });

    // Seed admin-added genuine feedback (multiple userId=null rows on same product + rejected + productB + draft)
    const seededReviews = await Review.bulkCreate([
      {
        productId: productA.id,
        userId: null,
        source: REVIEW_SOURCES.ADMIN,
        reviewerName: 'Meera Iyer',
        reviewerLocation: 'Chennai, IN',
        rating: 4,
        title: 'Genuine lustre and certification',
        comment: 'Purchased directly from the showroom and received full IGI certification.',
        images: [
          {
            url: 'https://res.cloudinary.com/demo/image/upload/japaika-ecom/reviews/meera-1.webp',
            publicId: 'japaika-ecom/reviews/meera-1',
            altText: 'Certified stone',
          },
        ],
        isVerifiedPurchase: true,
        status: REVIEW_STATUSES.APPROVED,
      },
      {
        productId: productA.id,
        userId: null,
        source: REVIEW_SOURCES.ADMIN,
        reviewerName: 'Vikram Deshmukh',
        reviewerLocation: 'Pune, IN',
        rating: 3,
        title: 'Good stone, slow courier',
        comment: 'The sapphire quality is solid though transit took an extra couple of days.',
        isVerifiedPurchase: false,
        status: REVIEW_STATUSES.APPROVED,
      },
      {
        productId: productA.id,
        userId: null,
        source: REVIEW_SOURCES.ADMIN,
        reviewerName: 'Hidden Spam Account',
        rating: 1,
        title: 'Rejected spam',
        comment: 'This rejected review must never appear publicly or affect ratings.',
        isVerifiedPurchase: false,
        status: REVIEW_STATUSES.REJECTED,
      },
      {
        productId: productB.id,
        userId: null,
        source: REVIEW_SOURCES.ADMIN,
        reviewerName: 'Kavita Nair',
        reviewerLocation: 'Kochi, IN',
        rating: 5,
        title: 'Sacred and authentic mala',
        comment: 'Beautiful 5 mukhi Rudraksha beads with neat knotting and velvet pouch.',
        isVerifiedPurchase: true,
        status: REVIEW_STATUSES.APPROVED,
      },
      {
        productId: draftProduct.id,
        userId: null,
        source: REVIEW_SOURCES.ADMIN,
        reviewerName: 'Draft Product Reviewer',
        rating: 5,
        title: 'Draft only',
        comment: 'Approved review on draft product must stay hidden from global reviews.',
        isVerifiedPurchase: true,
        status: REVIEW_STATUSES.APPROVED,
      },
    ]);
    createdReviewIds.push(...seededReviews.map((r) => r.id));
  });

  after(async () => {
    mediaService.uploadReviewImageBuffer = originalUploadReviewImageBuffer;
    mediaService.deleteImageByPublicId = originalDeleteImageByPublicId;

    if (createdReviewIds.length) {
      await Review.destroy({ where: { id: createdReviewIds }, force: true });
    }
    if (createdUserIds.length) {
      await Review.destroy({ where: { userId: createdUserIds }, force: true });
    }
    if (createdOrderIds.length) {
      await OrderItem.destroy({ where: { orderId: createdOrderIds }, force: true });
      await Order.destroy({ where: { id: createdOrderIds }, force: true });
    }
    if (createdProductIds.length) {
      await ProductVariant.destroy({ where: { productId: createdProductIds }, force: true });
      await Product.destroy({ where: { id: createdProductIds }, force: true });
    }
    if (createdCategoryIds.length) {
      await Category.destroy({ where: { id: createdCategoryIds }, force: true });
    }
    if (createdUserIds.length) {
      await User.destroy({ where: { id: createdUserIds }, force: true });
    }
  });

  it('enforces authentication and delivered-order eligibility before allowing review submission', async () => {
    // Unauthenticated -> 401
    const unauthRes = await request(app)
      .post(`/api/v1/products/${productA.slug}/reviews`)
      .send({
        rating: 5,
        comment: 'Trying to submit without logging in first.',
      });
    assert.equal(unauthRes.status, 401);

    // Buyer with only a shipped (not delivered) order -> not eligible
    const statusRes = await request(app)
      .get(`/api/v1/products/${productA.slug}/reviews/me`)
      .set('Cookie', pendingOrderBuyerCookie);
    assert.equal(statusRes.status, 200);
    assert.equal(statusRes.body.data.hasDeliveredOrder, false);
    assert.equal(statusRes.body.data.canSubmitReview, false);
    assert.equal(statusRes.body.data.review, null);

    const ineligibleUploadsBefore = uploadedPublicIds.length;
    const ineligibleRes = await request(app)
      .post(`/api/v1/products/${productA.slug}/reviews`)
      .set('Cookie', pendingOrderBuyerCookie)
      .field('rating', '5')
      .field('title', 'Not yet received')
      .field('comment', 'Order is still in transit so this should be rejected.')
      .attach('images', VALID_PNG_BUFFER, { filename: 'photo.png', contentType: 'image/png' });
    assert.equal(ineligibleRes.status, 403);
    assert.equal(ineligibleRes.body.error.code, 'REVIEW_NOT_ELIGIBLE');
    // Eligibility must be checked BEFORE uploading any file to Cloudinary
    assert.equal(uploadedPublicIds.length, ineligibleUploadsBefore);

    // Buyer with delivered US order -> eligible
    const eligibleStatusRes = await request(app)
      .get(`/api/v1/products/${productA.slug}/reviews/me`)
      .set('Cookie', deliveredBuyerCookie);
    assert.equal(eligibleStatusRes.status, 200);
    assert.equal(eligibleStatusRes.body.data.hasDeliveredOrder, true);
    assert.equal(eligibleStatusRes.body.data.canSubmitReview, true);
    assert.equal(eligibleStatusRes.body.data.review, null);
  });

  it('validates input, blocks external URLs and spoofed images, uploads direct photos to Cloudinary, blocks duplicates, and hides unapproved reviews publicly', async () => {
    // Invalid rating -> 400
    const badRating = await request(app)
      .post(`/api/v1/products/${productA.slug}/reviews`)
      .set('Cookie', deliveredBuyerCookie)
      .send({
        rating: 6,
        comment: 'Rating out of bounds must fail validation.',
      });
    assert.equal(badRating.status, 400);
    assert.equal(badRating.body.error.code, 'VALIDATION_ERROR');

    // Arbitrary external image URLs in POST JSON body -> strictly rejected (400)
    const externalUrlPost = await request(app)
      .post(`/api/v1/products/${productA.slug}/reviews`)
      .set('Cookie', deliveredBuyerCookie)
      .send({
        rating: 5,
        comment: 'Trying to pass an arbitrary external image URL directly in JSON.',
        images: [{ url: 'https://external.example.com/photo.jpg' }],
      });
    assert.equal(externalUrlPost.status, 400);
    assert.equal(externalUrlPost.body.error.code, 'VALIDATION_ERROR');

    // Spoofed image file (text bytes claiming image/png) -> 400 INVALID_IMAGE_FILE & 0 uploads
    const uploadsBeforeBadFiles = uploadedPublicIds.length;
    const spoofedFileRes = await request(app)
      .post(`/api/v1/products/${productA.slug}/reviews`)
      .set('Cookie', deliveredBuyerCookie)
      .field('rating', '5')
      .field('comment', 'Trying to upload a spoofed non-image buffer as a PNG.')
      .attach('images', SPOOFED_TEXT_BUFFER, { filename: 'fake.png', contentType: 'image/png' });
    assert.equal(spoofedFileRes.status, 400);
    assert.equal(spoofedFileRes.body.error.code, 'INVALID_IMAGE_FILE');
    assert.equal(uploadedPublicIds.length, uploadsBeforeBadFiles);

    // More than 5 files -> 400 INVALID_IMAGE_FILE & 0 uploads
    let tooManyReq = request(app)
      .post(`/api/v1/products/${productA.slug}/reviews`)
      .set('Cookie', deliveredBuyerCookie)
      .field('rating', '5')
      .field('comment', 'Uploading six files should exceed the 5-image limit.');
    for (let i = 0; i < 6; i += 1) {
      tooManyReq = tooManyReq.attach('images', VALID_PNG_BUFFER, {
        filename: `img-${i}.png`,
        contentType: 'image/png',
      });
    }
    const tooManyRes = await tooManyReq;
    assert.equal(tooManyRes.status, 400);
    assert.equal(tooManyRes.body.error.code, 'INVALID_IMAGE_FILE');
    assert.equal(uploadedPublicIds.length, uploadsBeforeBadFiles);

    // Mid-batch upload failure rolls back already-uploaded Cloudinary assets immediately
    failOnUploadCall = uploadCounter + 2;
    const deletedBeforeRollback = deletedPublicIds.length;
    const rollbackRes = await request(app)
      .post(`/api/v1/products/${productA.slug}/reviews`)
      .set('Cookie', deliveredBuyerCookie)
      .field('rating', '5')
      .field('comment', 'Testing rollback when second photo upload fails mid-batch.')
      .attach('images', VALID_PNG_BUFFER, { filename: 'one.png', contentType: 'image/png' })
      .attach('images', VALID_JPEG_BUFFER, { filename: 'two.jpg', contentType: 'image/jpeg' });
    failOnUploadCall = null;
    assert.equal(rollbackRes.status, 502);
    assert.equal(rollbackRes.body.error.code, 'IMAGE_UPLOAD_FAILED');
    assert.equal(deletedPublicIds.length, deletedBeforeRollback + 1);

    // Valid multipart creation with 2 direct photos -> 201 pending
    const createRes = await request(app)
      .post(`/api/v1/products/${productA.slug}/reviews`)
      .set('Cookie', deliveredBuyerCookie)
      .field('rating', '5')
      .field('title', 'Radiant authentic Pukhraj')
      .field('comment', 'Delivered safely to San Francisco with lab certificate and neat velvet box.')
      .attach('images', VALID_PNG_BUFFER, { filename: 'unboxing-1.png', contentType: 'image/png' })
      .attach('images', VALID_JPEG_BUFFER, { filename: 'unboxing-2.jpg', contentType: 'image/jpeg' });
    assert.equal(createRes.status, 201);
    const created = createRes.body.data.review;
    customerReviewId = created.id;
    createdReviewIds.push(customerReviewId);

    assert.equal(created.rating, 5);
    assert.equal(created.status, 'pending');
    assert.equal(created.isVerifiedPurchase, true);
    assert.equal(created.source, 'customer');
    assert.equal(created.orderId, deliveredOrderUs.id);
    assert.equal(created.reviewerName, 'Ananya Sharma');
    assert.equal(created.reviewerLocation, 'San Francisco, US');
    assert.equal(created.images.length, 2);
    assert.equal(created.images[0].publicId, undefined);
    assert.match(created.images[0].url, /^https:\/\/res\.cloudinary\.com\/demo\/image\/upload\/japaika-ecom\/reviews\//);

    // Verify publicId is persisted in MySQL for cleanup while hidden from API responses
    const dbCreatedReview = await Review.findByPk(customerReviewId);
    const storedCreatedImages = extractStoredReviewImages(dbCreatedReview.images);
    assert.equal(storedCreatedImages.length, 2);
    assert.match(storedCreatedImages[0].publicId, /^japaika-ecom\/reviews\//);

    // Duplicate review for the same product -> 409 REVIEW_ALREADY_EXISTS & 0 extra uploads
    const uploadsBeforeDup = uploadedPublicIds.length;
    const dupRes = await request(app)
      .post(`/api/v1/products/${productA.slug}/reviews`)
      .set('Cookie', deliveredBuyerCookie)
      .field('rating', '4')
      .field('comment', 'Attempting a second review for the exact same product.')
      .attach('images', VALID_PNG_BUFFER, { filename: 'dup.png', contentType: 'image/png' });
    assert.equal(dupRes.status, 409);
    assert.equal(dupRes.body.error.code, 'REVIEW_ALREADY_EXISTS');
    assert.equal(uploadedPublicIds.length, uploadsBeforeDup);

    // Pending review must NOT appear in public product reviews (only 2 approved admin reviews: 4 and 3 -> avg 3.5)
    const publicBeforeApproval = await request(app).get(`/api/v1/products/${productA.slug}/reviews`);
    assert.equal(publicBeforeApproval.status, 200);
    assert.equal(publicBeforeApproval.body.data.summary.totalReviews, 2);
    assert.equal(publicBeforeApproval.body.data.summary.averageRating, 3.5);
    assert.equal(publicBeforeApproval.body.data.items.length, 2);
    assert.equal(
      publicBeforeApproval.body.data.items.some((r) => r.id === customerReviewId),
      false
    );
    // Internal publicId must never leak from admin-added images
    const meeraReview = publicBeforeApproval.body.data.items.find((r) => r.reviewerName === 'Meera Iyer');
    assert.deepEqual(meeraReview.images, [
      {
        url: 'https://res.cloudinary.com/demo/image/upload/japaika-ecom/reviews/meera-1.webp',
        altText: 'Certified stone',
      },
    ]);
  });

  it('publishes approved reviews across countries & variants, updates product rating summaries, and serves independent global reviews', async () => {
    // Simulate admin moderation approval
    await Review.update(
      { status: REVIEW_STATUSES.APPROVED, moderatedAt: new Date() },
      { where: { id: customerReviewId } }
    );

    // Product A now has 3 approved reviews: 5, 4, 3 -> average 4.0
    const prodAReviews = await request(app).get(
      `/api/v1/products/${productA.slug}/reviews?sort=highest&page=1&limit=2`
    );
    assert.equal(prodAReviews.status, 200);
    assert.equal(prodAReviews.body.data.summary.totalReviews, 3);
    assert.equal(prodAReviews.body.data.summary.averageRating, 4);
    assert.deepEqual(prodAReviews.body.data.summary.distribution, {
      5: 1,
      4: 1,
      3: 1,
      2: 0,
      1: 0,
    });
    assert.equal(prodAReviews.body.data.items.length, 2);
    assert.equal(prodAReviews.body.data.items[0].rating, 5);
    assert.equal(prodAReviews.body.data.items[1].rating, 4);
    assert.equal(prodAReviews.body.data.pagination.totalItems, 3);
    assert.equal(prodAReviews.body.data.pagination.totalPages, 2);

    // Filter by rating=5 & withImages=true while summary remains full product summary
    const filteredRes = await request(app).get(
      `/api/v1/products/${productA.slug}/reviews?rating=5&withImages=true&verifiedOnly=true`
    );
    assert.equal(filteredRes.status, 200);
    assert.equal(filteredRes.body.data.items.length, 1);
    assert.equal(filteredRes.body.data.items[0].id, customerReviewId);
    assert.equal(filteredRes.body.data.summary.totalReviews, 3);

    // Shared across countries: PDP for IN and US return identical ratingSummary
    const [pdpIn, pdpUs] = await Promise.all([
      request(app).get(`/api/v1/products/${productA.slug}?country=IN`),
      request(app).get(`/api/v1/products/${productA.slug}?country=US`),
    ]);
    assert.equal(pdpIn.status, 200);
    assert.equal(pdpUs.status, 200);
    assert.deepEqual(pdpIn.body.data.product.ratingSummary, {
      averageRating: 4,
      totalReviews: 3,
      distribution: { 5: 1, 4: 1, 3: 1, 2: 0, 1: 0 },
    });
    assert.deepEqual(pdpUs.body.data.product.ratingSummary, pdpIn.body.data.product.ratingSummary);

    // PLP sort=rating puts productB (5.0 avg) ahead of productA (4.0 avg)
    const plpRatingRes = await request(app).get(
      `/api/v1/products?category=${category.slug}&sort=rating`
    );
    assert.equal(plpRatingRes.status, 200);
    assert.deepEqual(
      plpRatingRes.body.data.items.map((p) => p.id),
      [productB.id, productA.id]
    );
    assert.deepEqual(plpRatingRes.body.data.items[0].ratingSummary, {
      averageRating: 5,
      totalReviews: 1,
    });
    assert.deepEqual(plpRatingRes.body.data.items[1].ratingSummary, {
      averageRating: 4,
      totalReviews: 3,
    });

    // Global reviews across ALL active products (includes both productA and productB, excludes draft & rejected)
    const globalRes = await request(app).get('/api/v1/reviews?page=1&limit=50');
    assert.equal(globalRes.status, 200);
    const globalIds = globalRes.body.data.items.map((r) => r.id);
    assert.ok(globalIds.includes(customerReviewId));
    assert.ok(globalRes.body.data.items.some((r) => r.product?.slug === productB.slug));
    assert.equal(
      globalRes.body.data.items.some((r) => r.product?.slug === draftProduct.slug),
      false
    );
    assert.equal(
      globalRes.body.data.items.some((r) => r.reviewerName === 'Hidden Spam Account'),
      false
    );

    // excludeProductSlug excludes productA from global list without changing individual product rating
    const globalExclRes = await request(app).get(
      `/api/v1/reviews?excludeProductSlug=${productA.slug}&limit=50`
    );
    assert.equal(globalExclRes.status, 200);
    assert.equal(
      globalExclRes.body.data.items.some((r) => r.product?.slug === productA.slug),
      false
    );
    assert.ok(globalExclRes.body.data.items.some((r) => r.product?.slug === productB.slug));

    // Draft product reviews return 404
    const draftRes = await request(app).get(`/api/v1/products/${draftProduct.slug}/reviews`);
    assert.equal(draftRes.status, 404);
  });

  it('allows customers to list, edit (resetting moderation to pending), and delete their own reviews with strict ownership isolation', async () => {
    // Another customer cannot edit or delete customerReviewId -> 404
    const otherPatch = await request(app)
      .patch(`/api/v1/reviews/${customerReviewId}`)
      .set('Cookie', pendingOrderBuyerCookie)
      .send({ rating: 1 });
    assert.equal(otherPatch.status, 404);
    assert.equal(otherPatch.body.error.code, 'REVIEW_NOT_FOUND');

    const otherDelete = await request(app)
      .delete(`/api/v1/reviews/${customerReviewId}`)
      .set('Cookie', pendingOrderBuyerCookie);
    assert.equal(otherDelete.status, 404);

    // Customer lists own reviews
    const myReviewsRes = await request(app)
      .get('/api/v1/reviews/me')
      .set('Cookie', deliveredBuyerCookie);
    assert.equal(myReviewsRes.status, 200);
    assert.equal(myReviewsRes.body.data.items.length, 1);
    assert.equal(myReviewsRes.body.data.items[0].id, customerReviewId);
    assert.equal(myReviewsRes.body.data.items[0].status, 'approved');

    // Empty PATCH rejected
    const emptyPatch = await request(app)
      .patch(`/api/v1/reviews/${customerReviewId}`)
      .set('Cookie', deliveredBuyerCookie)
      .send({});
    assert.equal(emptyPatch.status, 400);

    // PATCH with an arbitrary external image URL -> strictly rejected (400)
    const externalUrlPatch = await request(app)
      .patch(`/api/v1/reviews/${customerReviewId}`)
      .set('Cookie', deliveredBuyerCookie)
      .send({
        images: [{ url: 'https://external.example.com/injected.jpg' }],
      });
    assert.equal(externalUrlPatch.status, 400);
    assert.equal(externalUrlPatch.body.error.code, 'VALIDATION_ERROR');

    // Load stored review images before PATCH to verify retention & removed-asset cleanup
    const reviewBeforePatch = await Review.findByPk(customerReviewId);
    const [firstStoredImg, secondStoredImg] = extractStoredReviewImages(reviewBeforePatch.images);
    const deletedBeforePatch = deletedPublicIds.length;

    // Owner edits via multipart: retains firstStoredImg (updating altText), removes secondStoredImg, and uploads 1 new photo
    const editRes = await request(app)
      .patch(`/api/v1/reviews/${customerReviewId}`)
      .set('Cookie', deliveredBuyerCookie)
      .field(
        'payload',
        JSON.stringify({
          rating: 4,
          title: 'Updated after wearing for a week',
          comment: 'Still looks great after daily wear; adjusting rating to 4 stars.',
          images: [{ url: firstStoredImg.url, altText: 'Kept photo' }],
        })
      )
      .attach('images', VALID_PNG_BUFFER, { filename: 'replacement.png', contentType: 'image/png' });
    assert.equal(editRes.status, 200);
    assert.equal(editRes.body.data.review.rating, 4);
    assert.equal(editRes.body.data.review.status, 'pending');
    assert.equal(editRes.body.data.review.images.length, 2);
    assert.deepEqual(editRes.body.data.review.images[0], {
      url: firstStoredImg.url,
      altText: 'Kept photo',
    });
    assert.equal(editRes.body.data.review.images[1].publicId, undefined);

    // Removed photo's publicId was deleted post-commit while retained photo kept its publicId in DB
    const dbAfterPatch = await Review.findByPk(customerReviewId);
    const storedAfterPatch = extractStoredReviewImages(dbAfterPatch.images);
    assert.equal(storedAfterPatch[0].publicId, firstStoredImg.publicId);
    assert.ok(deletedPublicIds.slice(deletedBeforePatch).includes(secondStoredImg.publicId));

    // File-only PATCH (appending 1 extra photo without text fields) succeeds cleanly
    const fileOnlyPatchRes = await request(app)
      .patch(`/api/v1/reviews/${customerReviewId}`)
      .set('Cookie', deliveredBuyerCookie)
      .attach('images', VALID_JPEG_BUFFER, { filename: 'extra.jpg', contentType: 'image/jpeg' });
    assert.equal(fileOnlyPatchRes.status, 200);
    assert.equal(fileOnlyPatchRes.body.data.review.images.length, 3);

    const publicAfterEdit = await request(app).get(`/api/v1/products/${productA.slug}/reviews`);
    assert.equal(publicAfterEdit.body.data.summary.totalReviews, 2);
    assert.equal(
      publicAfterEdit.body.data.items.some((r) => r.id === customerReviewId),
      false
    );

    // Owner deletes own review -> cleans up all 3 stored Cloudinary publicIds post-commit & frees unique slot
    const dbBeforeDelete = await Review.findByPk(customerReviewId);
    const expectedDeletedIds = extractStoredReviewImages(dbBeforeDelete.images).map(
      (img) => img.publicId
    );
    const deletedBeforeDelete = deletedPublicIds.length;

    const deleteRes = await request(app)
      .delete(`/api/v1/reviews/${customerReviewId}`)
      .set('Cookie', deliveredBuyerCookie);
    assert.equal(deleteRes.status, 200);
    assert.equal(deleteRes.body.data.deletedReviewId, customerReviewId);

    const newlyDeletedOnDelete = deletedPublicIds.slice(deletedBeforeDelete);
    for (const pubId of expectedDeletedIds) {
      assert.ok(newlyDeletedOnDelete.includes(pubId), `Expected Cloudinary cleanup for ${pubId}`);
    }

    const statusAfterDelete = await request(app)
      .get(`/api/v1/products/${productA.slug}/reviews/me`)
      .set('Cookie', deliveredBuyerCookie);
    assert.equal(statusAfterDelete.status, 200);
    assert.equal(statusAfterDelete.body.data.canSubmitReview, true);
    assert.equal(statusAfterDelete.body.data.review, null);

    // Re-submission succeeds cleanly
    const resubmitRes = await request(app)
      .post(`/api/v1/products/${productA.slug}/reviews`)
      .set('Cookie', deliveredBuyerCookie)
      .send({
        rating: 5,
        title: 'Re-submitted review',
        comment: 'Confirming a customer can submit again after deleting their previous review.',
      });
    assert.equal(resubmitRes.status, 201);
    createdReviewIds.push(resubmitRes.body.data.review.id);
  });
});
