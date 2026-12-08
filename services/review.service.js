import { Op, fn, col } from 'sequelize';
import {
  sequelize,
  Product,
  Order,
  OrderItem,
  Review,
  PRODUCT_STATUSES,
  ORDER_STATUSES,
  REVIEW_SOURCES,
  REVIEW_STATUSES,
} from '../models/index.js';
import { getActiveUserOrThrow } from './auth.service.js';
import { toPlainRecord, toIsoOrNull } from './legalPage.service.js';
import mediaService, {
  CLOUDINARY_FOLDERS,
  isSafeJapaikaEcomPublicId,
} from './media.service.js';
import { MAX_REVIEW_IMAGES } from '../middlewares/upload.middleware.js';
import { AppError } from '../utils/http.js';

export { MAX_REVIEW_IMAGES };

function parseJsonSafe(value, fallback = null) {
  if (value === null || value === undefined) return fallback;
  if (typeof value === 'string') {
    try {
      return JSON.parse(value);
    } catch {
      return fallback;
    }
  }
  return value;
}

export function createEmptyRatingDistribution() {
  return { 5: 0, 4: 0, 3: 0, 2: 0, 1: 0 };
}

export function buildRatingSummaryFromRows(rows = []) {
  const distribution = createEmptyRatingDistribution();
  let totalReviews = 0;
  let weightedSum = 0;

  for (const row of rows) {
    const rating = Number(row.rating);
    const count = Number(row.count || 0);
    if (rating >= 1 && rating <= 5 && Number.isInteger(rating) && count > 0) {
      distribution[rating] = count;
      totalReviews += count;
      weightedSum += rating * count;
    }
  }

  const averageRating = totalReviews > 0 ? Number((weightedSum / totalReviews).toFixed(1)) : 0;

  return {
    averageRating,
    totalReviews,
    distribution,
  };
}

export function extractStoredReviewImages(rawImages) {
  const parsed = parseJsonSafe(rawImages, null);
  if (!Array.isArray(parsed) || parsed.length === 0) return [];

  const result = [];
  for (const item of parsed) {
    const url =
      typeof item === 'string'
        ? item.trim()
        : typeof item?.url === 'string'
          ? item.url.trim()
          : '';
    if (!url || !url.toLowerCase().startsWith('https://')) continue;

    const altText =
      typeof item === 'object' &&
      item !== null &&
      typeof item.altText === 'string' &&
      item.altText.trim()
        ? item.altText.trim().slice(0, 160)
        : null;

    const entry = { url, altText };
    if (
      typeof item === 'object' &&
      item !== null &&
      typeof item.publicId === 'string' &&
      item.publicId.trim()
    ) {
      entry.publicId = item.publicId.trim();
    }

    result.push(entry);
  }
  return result;
}

export function serializeReviewImages(rawImages) {
  return extractStoredReviewImages(rawImages).map(({ url, altText }) => ({
    url,
    altText,
  }));
}

function collectSafeReviewPublicIds(rawImages) {
  return extractStoredReviewImages(rawImages)
    .map((item) => item.publicId)
    .filter((publicId) => isSafeJapaikaEcomPublicId(publicId));
}

async function cleanupCloudinaryAssets(publicIds = []) {
  const uniqueIds = [...new Set(publicIds.filter((id) => isSafeJapaikaEcomPublicId(id)))];
  for (const publicId of uniqueIds) {
    await mediaService.deleteImageByPublicId(publicId);
  }
}

export function resolveRetainedCustomerImages(existingImages = [], incomingImages) {
  if (incomingImages === undefined) {
    return existingImages;
  }
  if (incomingImages === null) {
    return [];
  }

  if (!Array.isArray(incomingImages)) {
    throw new AppError(400, 'VALIDATION_ERROR', 'images must be an array.', [
      { field: 'images', message: 'Expected an array of retained review image objects.' },
    ]);
  }

  if (incomingImages.length > MAX_REVIEW_IMAGES) {
    throw new AppError(
      400,
      'VALIDATION_ERROR',
      `A review can include at most ${MAX_REVIEW_IMAGES} images.`,
      [{ field: 'images', message: `Maximum ${MAX_REVIEW_IMAGES} images allowed.` }]
    );
  }

  const existingByUrl = new Map(existingImages.map((img) => [img.url, img]));
  const retained = [];
  const seenUrls = new Set();

  for (let idx = 0; idx < incomingImages.length; idx += 1) {
    const item = incomingImages[idx];
    const rawUrl = typeof item === 'string' ? item : item?.url;
    const trimmedUrl = typeof rawUrl === 'string' ? rawUrl.trim() : '';

    const matched = existingByUrl.get(trimmedUrl);
    if (!matched) {
      throw new AppError(
        400,
        'VALIDATION_ERROR',
        'New review photos must be uploaded directly as image files; external image URLs are not allowed.',
        [
          {
            field: `images.${idx}.url`,
            message: 'Only existing photos already attached to this review may be retained by URL.',
          },
        ]
      );
    }

    if (seenUrls.has(trimmedUrl)) continue;
    seenUrls.add(trimmedUrl);

    const altText =
      typeof item === 'object' && item !== null && item.altText !== undefined
        ? typeof item.altText === 'string' && item.altText.trim()
          ? item.altText.trim().slice(0, 160)
          : null
        : matched.altText ?? null;

    const entry = { url: matched.url, altText };
    if (matched.publicId) {
      entry.publicId = matched.publicId;
    }
    retained.push(entry);
  }

  return retained;
}

async function uploadReviewPhotoFiles(files = []) {
  if (!Array.isArray(files) || files.length === 0) {
    return { uploadedEntries: [], uploadedPublicIds: [] };
  }

  const uploadedPublicIds = [];
  const uploadedEntries = [];

  try {
    for (const file of files) {
      const uploaded = await mediaService.uploadReviewImageBuffer(file.buffer, {
        folder: CLOUDINARY_FOLDERS.REVIEWS,
      });
      uploadedPublicIds.push(uploaded.imagePublicId);
      uploadedEntries.push({
        url: uploaded.imageUrl,
        publicId: uploaded.imagePublicId,
        altText: null,
      });
    }
  } catch (err) {
    await cleanupCloudinaryAssets(uploadedPublicIds);
    throw err;
  }

  return { uploadedEntries, uploadedPublicIds };
}

export function deriveReviewerName(user) {
  const fullName = typeof user?.fullName === 'string' ? user.fullName.trim() : '';
  if (fullName) {
    return fullName.slice(0, 120);
  }

  const email = typeof user?.email === 'string' ? user.email.trim() : '';
  const localPart = email.includes('@') ? email.split('@')[0] : '';
  const cleaned = localPart
    .replace(/[._+-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (cleaned) {
    const titleCased = cleaned
      .split(' ')
      .filter(Boolean)
      .map((word) => word.charAt(0).toUpperCase() + word.slice(1).toLowerCase())
      .join(' ');
    if (titleCased) return titleCased.slice(0, 120);
  }

  return 'Verified Customer';
}

export function deriveReviewerLocation(shippingAddress) {
  const addr = parseJsonSafe(shippingAddress, null);
  if (!addr || typeof addr !== 'object') return null;

  const locality =
    (typeof addr.city === 'string' && addr.city.trim()) ||
    (typeof addr.state === 'string' && addr.state.trim()) ||
    '';
  const country = typeof addr.country === 'string' ? addr.country.trim().toUpperCase() : '';

  const parts = [locality, country].filter(Boolean);
  return parts.length > 0 ? parts.join(', ').slice(0, 120) : null;
}

function serializeProductRef(product) {
  if (!product) return null;
  const plain = toPlainRecord(product);
  return {
    id: plain.id,
    name: plain.name,
    slug: plain.slug,
  };
}

export function serializePublicReview(reviewInstance, { includeProduct = false } = {}) {
  if (!reviewInstance) return null;
  const plain = toPlainRecord(reviewInstance);
  const createdAt = plain.created_at ?? plain.createdAt ?? null;
  const updatedAt = plain.updated_at ?? plain.updatedAt ?? null;

  const payload = {
    id: plain.id,
    productId: plain.productId ?? plain.product_id,
    rating: Number(plain.rating),
    title: plain.title ?? null,
    comment: plain.comment,
    images: serializeReviewImages(plain.images),
    reviewerName: plain.reviewerName ?? plain.reviewer_name,
    reviewerLocation: plain.reviewerLocation ?? plain.reviewer_location ?? null,
    isVerifiedPurchase: Boolean(plain.isVerifiedPurchase ?? plain.is_verified_purchase),
    source: plain.source,
    createdAt: toIsoOrNull(createdAt),
    updatedAt: toIsoOrNull(updatedAt),
  };

  if (includeProduct) {
    payload.product = serializeProductRef(plain.product);
  }

  return payload;
}

export function serializeCustomerOwnReview(reviewInstance, { includeProduct = false } = {}) {
  const base = serializePublicReview(reviewInstance, { includeProduct });
  if (!base) return null;
  const plain = toPlainRecord(reviewInstance);

  return {
    ...base,
    orderId: plain.orderId ?? plain.order_id ?? null,
    status: plain.status,
  };
}

function buildReviewOrder(sort = 'newest') {
  switch (sort) {
    case 'highest':
      return [
        ['rating', 'DESC'],
        ['created_at', 'DESC'],
        ['id', 'ASC'],
      ];
    case 'lowest':
      return [
        ['rating', 'ASC'],
        ['created_at', 'DESC'],
        ['id', 'ASC'],
      ];
    case 'newest':
    default:
      return [
        ['created_at', 'DESC'],
        ['id', 'ASC'],
      ];
  }
}

function applyPublicReviewFilters(where, { rating, verifiedOnly, withImages } = {}) {
  if (rating !== undefined) {
    where.rating = rating;
  }
  if (verifiedOnly !== undefined) {
    where.isVerifiedPurchase = verifiedOnly;
  }
  if (withImages === true) {
    where[Op.and] = [
      ...(where[Op.and] || []),
      sequelize.literal('JSON_LENGTH(`Review`.`images`) > 0'),
    ];
  } else if (withImages === false) {
    where[Op.and] = [
      ...(where[Op.and] || []),
      sequelize.literal('(`Review`.`images` IS NULL OR JSON_LENGTH(`Review`.`images`) = 0)'),
    ];
  }
}

async function findActiveProductBySlugOrThrow(slug, { transaction } = {}) {
  const normalizedSlug = String(slug || '').trim().toLowerCase();
  const product = await Product.findOne({
    where: {
      slug: normalizedSlug,
      status: PRODUCT_STATUSES.ACTIVE,
    },
    attributes: ['id', 'name', 'slug'],
    transaction,
  });

  if (!product) {
    throw new AppError(404, 'PRODUCT_NOT_FOUND', 'Product not found.');
  }

  return product;
}

async function findDeliveredOrderForProduct(userId, productId, { transaction } = {}) {
  return Order.findOne({
    where: {
      userId,
      status: ORDER_STATUSES.DELIVERED,
    },
    attributes: ['id', 'shippingAddress', 'deliveredAt', 'created_at'],
    include: [
      {
        model: OrderItem,
        as: 'items',
        where: { productId },
        attributes: ['id', 'productId'],
        required: true,
      },
    ],
    order: [
      ['deliveredAt', 'DESC'],
      ['created_at', 'DESC'],
    ],
    transaction,
  });
}

// --- Rating Summary Aggregations (Approved Reviews Only) ---

export async function getRatingSummaryForProduct(productId) {
  if (!productId) {
    return buildRatingSummaryFromRows([]);
  }

  const rows = await Review.findAll({
    where: {
      productId,
      status: REVIEW_STATUSES.APPROVED,
    },
    attributes: ['rating', [fn('COUNT', col('id')), 'count']],
    group: ['rating'],
    raw: true,
  });

  return buildRatingSummaryFromRows(rows);
}

export async function getRatingSummariesForProducts(productIds = []) {
  const summaries = new Map();
  if (!Array.isArray(productIds) || productIds.length === 0) {
    return summaries;
  }

  const rows = await Review.findAll({
    where: {
      productId: { [Op.in]: productIds },
      status: REVIEW_STATUSES.APPROVED,
    },
    attributes: [
      'productId',
      [fn('COUNT', col('id')), 'totalReviews'],
      [fn('AVG', col('rating')), 'averageRating'],
    ],
    group: ['product_id'],
    raw: true,
  });

  for (const row of rows) {
    const totalReviews = Number(row.totalReviews || 0);
    const avgRaw = Number(row.averageRating || 0);
    summaries.set(row.productId, {
      averageRating: totalReviews > 0 && Number.isFinite(avgRaw) ? Number(avgRaw.toFixed(1)) : 0,
      totalReviews,
    });
  }

  return summaries;
}

export async function getGlobalRatingSummary() {
  const rows = await Review.findAll({
    where: {
      status: REVIEW_STATUSES.APPROVED,
    },
    include: [
      {
        model: Product,
        as: 'product',
        where: { status: PRODUCT_STATUSES.ACTIVE },
        attributes: [],
        required: true,
      },
    ],
    attributes: ['rating', [fn('COUNT', col('Review.id')), 'count']],
    group: ['Review.rating'],
    raw: true,
  });

  return buildRatingSummaryFromRows(rows);
}

// --- Public Customer Read Services ---

export async function listProductReviews(
  slug,
  { page = 1, limit = 10, rating, verifiedOnly, withImages, sort = 'newest' } = {}
) {
  const product = await findActiveProductBySlugOrThrow(slug);

  const where = {
    productId: product.id,
    status: REVIEW_STATUSES.APPROVED,
  };
  applyPublicReviewFilters(where, { rating, verifiedOnly, withImages });

  const offset = (page - 1) * limit;

  const [{ count: totalItems, rows }, summary] = await Promise.all([
    Review.findAndCountAll({
      where,
      order: buildReviewOrder(sort),
      limit,
      offset,
    }),
    getRatingSummaryForProduct(product.id),
  ]);

  return {
    product: serializeProductRef(product),
    summary,
    items: rows.map((row) => serializePublicReview(row)),
    pagination: {
      page,
      limit,
      totalItems,
      totalPages: Math.ceil(totalItems / limit),
    },
  };
}

export async function listGlobalReviews({
  page = 1,
  limit = 10,
  rating,
  verifiedOnly,
  withImages,
  excludeProductSlug,
  sort = 'newest',
} = {}) {
  const where = {
    status: REVIEW_STATUSES.APPROVED,
  };
  applyPublicReviewFilters(where, { rating, verifiedOnly, withImages });

  const productWhere = {
    status: PRODUCT_STATUSES.ACTIVE,
  };
  if (excludeProductSlug) {
    productWhere.slug = { [Op.ne]: String(excludeProductSlug).trim().toLowerCase() };
  }

  const offset = (page - 1) * limit;

  const [{ count: totalItems, rows }, summary] = await Promise.all([
    Review.findAndCountAll({
      where,
      include: [
        {
          model: Product,
          as: 'product',
          where: productWhere,
          attributes: ['id', 'name', 'slug'],
          required: true,
        },
      ],
      order: buildReviewOrder(sort),
      limit,
      offset,
    }),
    getGlobalRatingSummary(),
  ]);

  return {
    summary,
    items: rows.map((row) => serializePublicReview(row, { includeProduct: true })),
    pagination: {
      page,
      limit,
      totalItems,
      totalPages: Math.ceil(totalItems / limit),
    },
  };
}

// --- Authenticated Customer Services ---

export async function getCustomerProductReviewStatus(userId, slug) {
  await getActiveUserOrThrow(userId);
  const product = await findActiveProductBySlugOrThrow(slug);

  const [deliveredOrder, existingReview] = await Promise.all([
    findDeliveredOrderForProduct(userId, product.id),
    Review.findOne({
      where: {
        productId: product.id,
        userId,
      },
      paranoid: false,
    }),
  ]);

  const hasDeliveredOrder = Boolean(deliveredOrder);
  const activeReview = existingReview && !existingReview.deleted_at && !existingReview.deletedAt
    ? existingReview
    : null;

  return {
    product: serializeProductRef(product),
    hasDeliveredOrder,
    canSubmitReview: hasDeliveredOrder && !existingReview,
    review: activeReview ? serializeCustomerOwnReview(activeReview) : null,
  };
}

export async function listCustomerOwnReviews(userId, { page = 1, limit = 10, status } = {}) {
  await getActiveUserOrThrow(userId);

  const where = {
    userId,
    source: REVIEW_SOURCES.CUSTOMER,
  };
  if (status) {
    where.status = status;
  }

  const offset = (page - 1) * limit;

  const { count: totalItems, rows } = await Review.findAndCountAll({
    where,
    include: [
      {
        model: Product,
        as: 'product',
        attributes: ['id', 'name', 'slug'],
        required: false,
      },
    ],
    order: [
      ['created_at', 'DESC'],
      ['id', 'ASC'],
    ],
    limit,
    offset,
  });

  return {
    items: rows.map((row) => serializeCustomerOwnReview(row, { includeProduct: true })),
    pagination: {
      page,
      limit,
      totalItems,
      totalPages: Math.ceil(totalItems / limit),
    },
  };
}

export async function createCustomerReview(
  userId,
  slug,
  { rating, title, comment } = {},
  files = []
) {
  const uploadedFiles = Array.isArray(files) ? files : [];
  if (uploadedFiles.length > MAX_REVIEW_IMAGES) {
    throw new AppError(
      400,
      'VALIDATION_ERROR',
      `A review can include at most ${MAX_REVIEW_IMAGES} images.`,
      [{ field: 'images', message: `Maximum ${MAX_REVIEW_IMAGES} images allowed.` }]
    );
  }

  const uploadedPublicIds = [];

  try {
    return await sequelize.transaction(async (transaction) => {
      const user = await getActiveUserOrThrow(userId, transaction);
      const product = await findActiveProductBySlugOrThrow(slug, { transaction });

      const deliveredOrder = await findDeliveredOrderForProduct(userId, product.id, { transaction });
      if (!deliveredOrder) {
        throw new AppError(
          403,
          'REVIEW_NOT_ELIGIBLE',
          'Only customers who have received this product in a delivered order can submit a review.'
        );
      }

      const existing = await Review.findOne({
        where: {
          productId: product.id,
          userId,
        },
        paranoid: false,
        transaction,
      });

      if (existing) {
        throw new AppError(
          409,
          'REVIEW_ALREADY_EXISTS',
          'You have already submitted a review for this product. You can edit or delete your existing review.'
        );
      }

      const { uploadedEntries, uploadedPublicIds: newlyUploaded } =
        await uploadReviewPhotoFiles(uploadedFiles);
      uploadedPublicIds.push(...newlyUploaded);

      try {
        const created = await Review.create(
          {
            productId: product.id,
            userId,
            orderId: deliveredOrder.id,
            source: REVIEW_SOURCES.CUSTOMER,
            reviewerName: deriveReviewerName(user),
            reviewerLocation: deriveReviewerLocation(deliveredOrder.shippingAddress),
            rating,
            title: title ?? null,
            comment,
            images: uploadedEntries.length > 0 ? uploadedEntries : null,
            isVerifiedPurchase: true,
            status: REVIEW_STATUSES.PENDING,
          },
          { transaction }
        );

        return {
          review: serializeCustomerOwnReview(
            { ...created.get({ plain: true }), product: product.get({ plain: true }) },
            { includeProduct: true }
          ),
        };
      } catch (err) {
        if (err?.name === 'SequelizeUniqueConstraintError') {
          throw new AppError(
            409,
            'REVIEW_ALREADY_EXISTS',
            'You have already submitted a review for this product. You can edit or delete your existing review.'
          );
        }
        throw err;
      }
    });
  } catch (err) {
    await cleanupCloudinaryAssets(uploadedPublicIds);
    throw err;
  }
}

export async function updateCustomerReview(
  userId,
  reviewId,
  { rating, title, comment, images } = {},
  files = []
) {
  const uploadedFiles = Array.isArray(files) ? files : [];
  const hasFieldChange =
    rating !== undefined ||
    title !== undefined ||
    comment !== undefined ||
    images !== undefined ||
    uploadedFiles.length > 0;

  if (!hasFieldChange) {
    throw new AppError(
      400,
      'VALIDATION_ERROR',
      'Provide at least one field or image file to update (rating, title, comment, or images).',
      [{ field: 'body', message: 'At least one update field or image file is required.' }]
    );
  }

  const uploadedPublicIds = [];
  let removedPublicIds = [];

  try {
    const result = await sequelize.transaction(async (transaction) => {
      await getActiveUserOrThrow(userId, transaction);

      const review = await Review.findOne({
        where: {
          id: reviewId,
          userId,
          source: REVIEW_SOURCES.CUSTOMER,
        },
        include: [
          {
            model: Product,
            as: 'product',
            attributes: ['id', 'name', 'slug'],
            required: false,
          },
        ],
        lock: transaction.LOCK.UPDATE,
        transaction,
      });

      if (!review) {
        throw new AppError(404, 'REVIEW_NOT_FOUND', 'Review not found.');
      }

      const updates = {
        status: REVIEW_STATUSES.PENDING,
        moderationNote: null,
        moderatedByAdminId: null,
        moderatedAt: null,
      };

      if (rating !== undefined) updates.rating = rating;
      if (title !== undefined) updates.title = title;
      if (comment !== undefined) updates.comment = comment;

      if (images !== undefined || uploadedFiles.length > 0) {
        const existingImages = extractStoredReviewImages(review.images);
        const retainedImages = resolveRetainedCustomerImages(existingImages, images);

        if (retainedImages.length + uploadedFiles.length > MAX_REVIEW_IMAGES) {
          throw new AppError(
            400,
            'VALIDATION_ERROR',
            `A review can include at most ${MAX_REVIEW_IMAGES} images.`,
            [{ field: 'images', message: `Maximum ${MAX_REVIEW_IMAGES} images allowed.` }]
          );
        }

        const { uploadedEntries, uploadedPublicIds: newlyUploaded } =
          await uploadReviewPhotoFiles(uploadedFiles);
        uploadedPublicIds.push(...newlyUploaded);

        const combined = [...retainedImages, ...uploadedEntries];
        updates.images = combined.length > 0 ? combined : null;

        const nextPublicIdSet = new Set(collectSafeReviewPublicIds(combined));
        removedPublicIds = collectSafeReviewPublicIds(existingImages).filter(
          (publicId) => !nextPublicIdSet.has(publicId)
        );
      }

      await review.update(updates, { transaction });

      return {
        review: serializeCustomerOwnReview(review, { includeProduct: true }),
      };
    });

    await cleanupCloudinaryAssets(removedPublicIds);
    return result;
  } catch (err) {
    await cleanupCloudinaryAssets(uploadedPublicIds);
    throw err;
  }
}

export async function deleteCustomerReview(userId, reviewId) {
  let publicIdsToDelete = [];

  const result = await sequelize.transaction(async (transaction) => {
    await getActiveUserOrThrow(userId, transaction);

    const review = await Review.findOne({
      where: {
        id: reviewId,
        userId,
        source: REVIEW_SOURCES.CUSTOMER,
      },
      lock: transaction.LOCK.UPDATE,
      transaction,
    });

    if (!review) {
      throw new AppError(404, 'REVIEW_NOT_FOUND', 'Review not found.');
    }

    publicIdsToDelete = collectSafeReviewPublicIds(review.images);

    // Hard-delete customer's own review so (product_id, user_id) unique constraint is cleanly freed
    await review.destroy({ force: true, transaction });

    return {
      deletedReviewId: reviewId,
    };
  });

  await cleanupCloudinaryAssets(publicIdsToDelete);
  return result;
}
