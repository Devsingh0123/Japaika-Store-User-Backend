import * as faqService from '../services/faq.service.js';
import { PUBLIC_CACHE_CONTROL } from './legalPage.controller.js';
import { sendSuccess } from '../utils/http.js';

export async function listFaqs(req, res) {
  const data = await faqService.listPublishedFaqs(req.validatedQuery);
  res.set('Cache-Control', PUBLIC_CACHE_CONTROL);
  return sendSuccess(res, {
    message: 'FAQs retrieved successfully.',
    data,
  });
}

export async function getFaqById(req, res) {
  const data = await faqService.getPublishedFaqById(req.validatedParams.id);
  res.set('Cache-Control', PUBLIC_CACHE_CONTROL);
  return sendSuccess(res, {
    message: 'FAQ retrieved successfully.',
    data,
  });
}
