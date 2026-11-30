import { Router } from 'express';
import requireInternalApiKey from '../middlewares/internalAuth.middleware.js';
import {
  validateParams,
  validateQuery,
  orderNumberParamsSchema,
  invoicePdfQuerySchema,
} from '../middlewares/validate.middleware.js';
import * as checkoutController from '../controllers/checkout.controller.js';

const router = Router();

router.use(requireInternalApiKey);

router.get(
  '/orders/:orderNumber/invoice',
  validateParams(orderNumberParamsSchema),
  checkoutController.getInternalOrderInvoice
);
router.get(
  '/orders/:orderNumber/invoice/pdf',
  validateParams(orderNumberParamsSchema),
  validateQuery(invoicePdfQuerySchema),
  checkoutController.downloadInternalOrderInvoicePdf
);

export default router;
