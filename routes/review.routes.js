import { Router } from 'express';
import { z } from 'zod';
import { ALL_REVIEW_STATUSES } from '../models/index.js';
import { uploadReviewImages, MAX_REVIEW_IMAGES } from '../middlewares/upload.middleware.js';
import requireCustomerAuth from '../middlewares/auth.middleware.js';
import { reviewWriteLimiter } from '../middlewares/rateLimit.middleware.js';
import {
  validateBody,
  validateQuery,
  validateParams,
  optionalBool,
  SLUG_REGEX,
} from '../middlewares/validate.middleware.js';
import * as reviewController from '../controllers/review.controller.js';

const reviewImageSchema = z
  .object({
    url: z
      .string({ error: 'Image URL is required.' })
      .trim()
      .min(1, 'Image URL is required.')
      .max(500, 'Image URL must not exceed 500 characters.')
      .refine((val) => {
        try {
          return new URL(val).protocol === 'https:';
        } catch {
          return false;
        }
      }, 'Image URL must be a valid https:// URL.'),
    altText: z
      .string()
      .trim()
      .max(160, 'Image altText must not exceed 160 characters.')
      .nullable()
      .optional()
      .transform((val) => (val === undefined ? undefined : val === null || val === '' ? null : val)),
  })
  .strict();

const reviewTitleField = z
  .string()
  .trim()
  .max(150, 'Review title must not exceed 150 characters.')
  .nullable()
  .optional()
  .transform((val) => (val === undefined ? undefined : val === null || val === '' ? null : val));

const reviewCommentField = z
  .string({ error: 'Review comment is required.' })
  .trim()
  .min(10, 'Review comment must be at least 10 characters.')
  .max(2000, 'Review comment must not exceed 2000 characters.');

const reviewRatingField = z.preprocess(
  (val) => {
    if (typeof val === 'number') return val;
    if (typeof val === 'string' && val.trim() !== '') return Number(val.trim());
    return val;
  },
  z
    .number({ error: 'Rating must be an integer between 1 and 5.' })
    .int('Rating must be a whole number between 1 and 5.')
    .min(1, 'Rating must be between 1 and 5.')
    .max(5, 'Rating must be between 1 and 5.')
);

const retainedReviewImagesField = z
  .array(reviewImageSchema)
  .max(MAX_REVIEW_IMAGES, `A review can include at most ${MAX_REVIEW_IMAGES} images.`)
  .nullable()
  .optional();

// New customer review photos must come from direct file uploads only (no external image URLs in POST body)
export const createReviewBodySchema = z
  .object({
    rating: reviewRatingField,
    title: reviewTitleField,
    comment: reviewCommentField,
  })
  .strict();

const updateReviewBodySchema = z
  .object({
    rating: reviewRatingField.optional(),
    title: reviewTitleField,
    comment: reviewCommentField.optional(),
    images: retainedReviewImagesField,
  })
  .strict();

export const listProductReviewsQuerySchema = z
  .object({
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(50).default(10),
    rating: z.coerce.number().int().min(1).max(5).optional(),
    verifiedOnly: optionalBool,
    withImages: optionalBool,
    sort: z.enum(['newest', 'highest', 'lowest']).default('newest'),
  })
  .strict();

const listGlobalReviewsQuerySchema = listProductReviewsQuerySchema
  .extend({
    excludeProductSlug: z
      .string()
      .trim()
      .min(1)
      .max(220)
      .regex(SLUG_REGEX, 'Invalid excludeProductSlug format.')
      .optional(),
  })
  .strict();

const listMyReviewsQuerySchema = z
  .object({
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(50).default(10),
    status: z.enum(ALL_REVIEW_STATUSES).optional(),
  })
  .strict();

const reviewIdParamsSchema = z.object({
  id: z.string({ error: 'Review ID is required.' }).uuid('Invalid review UUID format.'),
});

const router = Router();

router.get('/', validateQuery(listGlobalReviewsQuerySchema), reviewController.listGlobalReviews);
router.get(
  '/me',
  requireCustomerAuth,
  validateQuery(listMyReviewsQuerySchema),
  reviewController.listMyReviews
);
router.patch(
  '/:id',
  requireCustomerAuth,
  reviewWriteLimiter,
  validateParams(reviewIdParamsSchema),
  uploadReviewImages(),
  validateBody(updateReviewBodySchema),
  reviewController.updateReview
);
router.delete(
  '/:id',
  requireCustomerAuth,
  validateParams(reviewIdParamsSchema),
  reviewController.deleteReview
);

export default router;
