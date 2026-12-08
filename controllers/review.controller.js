import * as reviewService from '../services/review.service.js';
import { PUBLIC_CACHE_CONTROL } from './legalPage.controller.js';
import { sendSuccess } from '../utils/http.js';

export async function listProductReviews(req, res) {
  const data = await reviewService.listProductReviews(
    req.validatedParams.slug,
    req.validatedQuery
  );
  res.set('Cache-Control', PUBLIC_CACHE_CONTROL);
  return sendSuccess(res, {
    message: 'Product reviews retrieved successfully.',
    data,
  });
}

export async function listGlobalReviews(req, res) {
  const data = await reviewService.listGlobalReviews(req.validatedQuery);
  res.set('Cache-Control', PUBLIC_CACHE_CONTROL);
  return sendSuccess(res, {
    message: 'Customer reviews retrieved successfully.',
    data,
  });
}

export async function getMyProductReviewStatus(req, res) {
  const data = await reviewService.getCustomerProductReviewStatus(
    req.user.id,
    req.validatedParams.slug
  );
  res.set('Cache-Control', 'private, no-store');
  return sendSuccess(res, {
    message: 'Review eligibility retrieved successfully.',
    data,
  });
}

export async function listMyReviews(req, res) {
  const data = await reviewService.listCustomerOwnReviews(req.user.id, req.validatedQuery);
  res.set('Cache-Control', 'private, no-store');
  return sendSuccess(res, {
    message: 'Your reviews retrieved successfully.',
    data,
  });
}

export async function createProductReview(req, res) {
  const data = await reviewService.createCustomerReview(
    req.user.id,
    req.validatedParams.slug,
    req.body,
    req.files || []
  );
  return sendSuccess(res, {
    statusCode: 201,
    message: 'Review submitted successfully and is pending moderation.',
    data,
  });
}

export async function updateReview(req, res) {
  const data = await reviewService.updateCustomerReview(
    req.user.id,
    req.validatedParams.id,
    req.body,
    req.files || []
  );
  return sendSuccess(res, {
    message: 'Review updated successfully and is pending moderation.',
    data,
  });
}

export async function deleteReview(req, res) {
  const data = await reviewService.deleteCustomerReview(
    req.user.id,
    req.validatedParams.id
  );
  return sendSuccess(res, {
    message: 'Review deleted successfully.',
    data,
  });
}
