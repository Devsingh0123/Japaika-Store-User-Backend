import { Router } from 'express';
import { z } from 'zod';
import {
  validateQuery,
  validateParams,
  optionalBool,
} from '../middlewares/validate.middleware.js';
import { MAX_FAQ_CATEGORY_LENGTH } from '../services/faq.service.js';
import * as faqController from '../controllers/faq.controller.js';

const listFaqsQuerySchema = z
  .object({
    category: z
      .string()
      .trim()
      .min(1, 'Category filter cannot be empty.')
      .max(
        MAX_FAQ_CATEGORY_LENGTH,
        `Category cannot exceed ${MAX_FAQ_CATEGORY_LENGTH} characters.`
      )
      .optional(),
    uncategorized: optionalBool,
    search: z
      .string()
      .trim()
      .max(120, 'Search query cannot exceed 120 characters.')
      .optional()
      .default(''),
    limit: z.coerce
      .number()
      .int('Limit must be a whole number.')
      .min(1, 'Limit must be at least 1.')
      .max(100, 'Limit cannot exceed 100.')
      .default(50),
  })
  .strict()
  .refine((data) => !(data.category !== undefined && data.uncategorized === true), {
    message: 'Cannot filter by category and uncategorized=true together.',
    path: ['category'],
  });

const faqIdParamsSchema = z.object({
  id: z.string().uuid('Invalid FAQ ID format.'),
});

const router = Router();

router.get('/', validateQuery(listFaqsQuerySchema), faqController.listFaqs);
router.get('/:id', validateParams(faqIdParamsSchema), faqController.getFaqById);

export default router;
