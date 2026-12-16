import { LegalPage, LEGAL_PAGE_STATUSES } from '../models/index.js';
import { AppError } from '../utils/http.js';
import { sanitizeCustomerHtml } from '../utils/html.js';

export { sanitizeCustomerHtml };

const PUBLIC_LIST_ATTRIBUTES = [
  'id',
  'title',
  'slug',
  'summary',
  'sortOrder',
  'seoTitle',
  'seoDescription',
  'publishedAt',
  'updated_at',
];

const PUBLIC_DETAIL_ATTRIBUTES = [...PUBLIC_LIST_ATTRIBUTES, 'content'];

export function toPlainRecord(instance) {
  return typeof instance.get === 'function' ? instance.get({ plain: true }) : instance;
}

export function toIsoOrNull(value) {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

export function serializeLegalPageSummary(pageInstance) {
  if (!pageInstance) return null;
  const plain = toPlainRecord(pageInstance);
  const updatedAt = plain.updated_at ?? plain.updatedAt ?? null;

  return {
    id: plain.id,
    title: plain.title,
    slug: plain.slug,
    summary: plain.summary ?? null,
    sortOrder: Number(plain.sortOrder ?? plain.sort_order ?? 0),
    seo: {
      title: plain.seoTitle ?? plain.seo_title ?? null,
      description: plain.seoDescription ?? plain.seo_description ?? null,
    },
    publishedAt: toIsoOrNull(plain.publishedAt ?? plain.published_at),
    updatedAt: toIsoOrNull(updatedAt),
  };
}

export function serializeLegalPageDetail(pageInstance) {
  const base = serializeLegalPageSummary(pageInstance);
  if (!base) return null;
  const plain = toPlainRecord(pageInstance);

  return {
    ...base,
    content: sanitizeCustomerHtml(plain.content ?? ''),
  };
}

export async function listPublishedLegalPages({ limit = 50 } = {}) {
  const pages = await LegalPage.findAll({
    where: {
      status: LEGAL_PAGE_STATUSES.PUBLISHED,
    },
    attributes: PUBLIC_LIST_ATTRIBUTES,
    order: [
      ['sortOrder', 'ASC'],
      ['title', 'ASC'],
      ['id', 'ASC'],
    ],
    limit,
  });

  return {
    items: pages.map(serializeLegalPageSummary),
  };
}

export async function getPublishedLegalPageBySlug(rawSlug) {
  const slug = String(rawSlug || '').trim().toLowerCase();

  const page = await LegalPage.findOne({
    where: {
      slug,
      status: LEGAL_PAGE_STATUSES.PUBLISHED,
    },
    attributes: PUBLIC_DETAIL_ATTRIBUTES,
  });

  if (!page) {
    throw new AppError(404, 'LEGAL_PAGE_NOT_FOUND', 'Legal page not found.');
  }

  return {
    legalPage: serializeLegalPageDetail(page),
  };
}
