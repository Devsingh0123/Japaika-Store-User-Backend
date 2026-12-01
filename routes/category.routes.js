import { Router } from 'express';
import { z } from 'zod';
import {
  validateQuery,
  validateParams,
  optionalBool,
  countryQueryField,
  createSlugParamsSchema,
} from '../middlewares/validate.middleware.js';
import * as catalogController from '../controllers/catalog.controller.js';

const listCategoriesQuerySchema = z.object({
  country: countryQueryField,
  includeEmpty: optionalBool.default(true),
});

const getCategoryQuerySchema = z.object({
  country: countryQueryField,
});

const categorySlugParamsSchema = createSlugParamsSchema('Category', 150);

const router = Router();

router.get('/', validateQuery(listCategoriesQuerySchema), catalogController.listCategories);
router.get(
  '/:slug',
  validateParams(categorySlugParamsSchema),
  validateQuery(getCategoryQuerySchema),
  catalogController.getCategoryBySlug
);

export default router;
