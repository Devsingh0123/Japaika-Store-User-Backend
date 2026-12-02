import * as legalPageService from '../services/legalPage.service.js';
import { sendSuccess } from '../utils/http.js';

export const PUBLIC_CACHE_CONTROL = 'public, max-age=60, stale-while-revalidate=300';

export async function listLegalPages(req, res) {
  const data = await legalPageService.listPublishedLegalPages(req.validatedQuery);
  res.set('Cache-Control', PUBLIC_CACHE_CONTROL);
  return sendSuccess(res, {
    message: 'Legal pages retrieved successfully.',
    data,
  });
}

export async function getLegalPageBySlug(req, res) {
  const data = await legalPageService.getPublishedLegalPageBySlug(req.validatedParams.slug);
  res.set('Cache-Control', PUBLIC_CACHE_CONTROL);
  return sendSuccess(res, {
    message: 'Legal page retrieved successfully.',
    data,
  });
}
