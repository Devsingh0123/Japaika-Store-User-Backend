import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import cookieParser from 'cookie-parser';
import { sequelize } from './models/index.js';
import authRoutes from './routes/auth.routes.js';
import categoryRoutes from './routes/category.routes.js';
import productRoutes from './routes/product.routes.js';
import bannerRoutes from './routes/banner.routes.js';
import profileRoutes from './routes/profile.routes.js';
import addressRoutes from './routes/address.routes.js';
import couponRoutes from './routes/coupon.routes.js';
import checkoutRoutes from './routes/checkout.routes.js';
import orderRoutes from './routes/order.routes.js';
import legalPageRoutes from './routes/legalPage.routes.js';
import faqRoutes from './routes/faq.routes.js';
import reviewRoutes from './routes/review.routes.js';
import internalRoutes from './routes/internal.routes.js';
import * as checkoutController from './controllers/checkout.controller.js';
import { notFoundHandler, errorHandler } from './middlewares/error.middleware.js';
import { sendSuccess, sendError } from './utils/http.js';

export function getCorsOrigin(raw = process.env) {
  const rawOrigin = (raw.USER_FRONTEND_URL || '').trim();
  if (!rawOrigin) {
    throw new Error('USER_FRONTEND_URL must be explicitly configured in .env.');
  }

  let parsed;
  try {
    parsed = new URL(rawOrigin);
  } catch {
    throw new Error('USER_FRONTEND_URL must be a valid http:// or https:// origin URL.');
  }

  if (
    (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') ||
    parsed.pathname !== '/' ||
    parsed.search ||
    parsed.hash
  ) {
    throw new Error(
      'USER_FRONTEND_URL must be a valid http:// or https:// origin without path, query, or hash.'
    );
  }

  return parsed.origin;
}

export function getTrustProxy(raw = process.env) {
  const rawValue = String(raw.TRUST_PROXY ?? '').trim();
  if (!rawValue) {
    return raw.NODE_ENV === 'production' ? 1 : 0;
  }

  if (!/^\d+$/.test(rawValue)) {
    throw new Error('TRUST_PROXY must be a non-negative integer.');
  }

  return Number(rawValue);
}

const app = express();

const trustProxy = getTrustProxy();
if (trustProxy > 0) {
  app.set('trust proxy', trustProxy);
}

app.use(helmet());
app.use(
  cors({
    origin: getCorsOrigin(),
    credentials: true,
  })
);
app.use(
  express.json({
    limit: '100kb',
    verify: (req, _res, buf) => {
      if (req.originalUrl?.startsWith('/api/v1/webhooks/razorpay')) {
        req.rawBody = buf;
      }
    },
  })
);
app.use(cookieParser());

app.get('/api/v1/health', async (_req, res) => {
  try {
    await sequelize.authenticate();
    return sendSuccess(res, {
      message: 'User backend is healthy',
      data: { service: 'user-backend', status: 'ok', database: 'connected' },
    });
  } catch {
    return sendError(res, {
      statusCode: 503,
      code: 'SERVICE_UNAVAILABLE',
      message: 'Database connection is unavailable.',
    });
  }
});

app.use('/api/v1/auth', authRoutes);
app.use('/api/v1/categories', categoryRoutes);
app.use('/api/v1/products', productRoutes);
app.use('/api/v1/banners', bannerRoutes);
app.use('/api/v1/profile', profileRoutes);
app.use('/api/v1/addresses', addressRoutes);
app.use('/api/v1/coupons', couponRoutes);
app.use('/api/v1/checkout', checkoutRoutes);
app.use('/api/v1/orders', orderRoutes);
app.use('/api/v1/legal-pages', legalPageRoutes);
app.use('/api/v1/faqs', faqRoutes);
app.use('/api/v1/reviews', reviewRoutes);
app.use('/api/v1/internal', internalRoutes);
app.post('/api/v1/webhooks/razorpay', checkoutController.handleRazorpayWebhook);

app.use(notFoundHandler);
app.use(errorHandler);

export default app;
