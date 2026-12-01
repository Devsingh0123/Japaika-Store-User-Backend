import { Router } from 'express';
import { z } from 'zod';
import {
  validateQuery,
  validateParams,
  createSlugParamsSchema,
} from '../middlewares/validate.middleware.js';
import * as legalPageController from '../controllers/legalPage.controller.js';

const listLegalPagesQuerySchema = z
  .object({
    limit: z.coerce
      .number()
      .int('Limit must be a whole number.')
      .min(1, 'Limit must be at least 1.')
      .max(50, 'Limit cannot exceed 50.')
      .default(50),
  })
  .strict();

const legalPageSlugParamsSchema = createSlugParamsSchema('Legal page', 150);

const router = Router();

router.get('/', validateQuery(listLegalPagesQuerySchema), legalPageController.listLegalPages);
router.get(
  '/:slug',
  validateParams(legalPageSlugParamsSchema),
  legalPageController.getLegalPageBySlug
);

export default router;
