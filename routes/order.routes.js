import { Router } from 'express';
import { z } from 'zod';
import { ALL_ORDER_STATUSES } from '../models/index.js';
import requireCustomerAuth from '../middlewares/auth.middleware.js';
import {
  validateBody,
  validateQuery,
  validateParams,
  orderNumberParamsSchema,
  invoicePdfQuerySchema,
} from '../middlewares/validate.middleware.js';
import * as checkoutController from '../controllers/checkout.controller.js';

const listOrdersQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(50).default(10),
  status: z.enum(ALL_ORDER_STATUSES).optional(),
});

const cancelOrderBodySchema = z.object({
  reason: z
    .string()
    .trim()
    .min(2, 'Cancellation reason must be at least 2 characters.')
    .max(255, 'Cancellation reason cannot exceed 255 characters.')
    .nullable()
    .optional(),
});

const router = Router();

router.use(requireCustomerAuth);

router.get('/', validateQuery(listOrdersQuerySchema), checkoutController.listOrders);
router.get(
  '/:orderNumber',
  validateParams(orderNumberParamsSchema),
  checkoutController.getOrderByNumber
);
router.get(
  '/:orderNumber/invoice',
  validateParams(orderNumberParamsSchema),
  checkoutController.getOrderInvoice
);
router.get(
  '/:orderNumber/invoice/pdf',
  validateParams(orderNumberParamsSchema),
  validateQuery(invoicePdfQuerySchema),
  checkoutController.downloadOrderInvoicePdf
);
router.post(
  '/:orderNumber/retry-payment',
  validateParams(orderNumberParamsSchema),
  checkoutController.retryOrderPayment
);
router.post(
  '/:orderNumber/cancel',
  validateParams(orderNumberParamsSchema),
  validateBody(cancelOrderBodySchema),
  checkoutController.cancelOrder
);

export default router;
