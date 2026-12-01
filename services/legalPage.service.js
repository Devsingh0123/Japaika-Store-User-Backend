import { LegalPage, LEGAL_PAGE_STATUSES } from '../models/index.js';
import { AppError } from '../utils/http.js';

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

const DANGEROUS_BLOCK_TAGS_REGEX =
  /<\s*(script|style|iframe|object|embed|svg|math|form|textarea|select)\b[^>]*>[\s\S]*?<\/\s*\1\s*>/gi;
const DANGEROUS_SINGLE_TAGS_REGEX =
  /<\/?\s*(?:script|style|iframe|object|embed|svg|math|form|input|button|textarea|select|meta|link|base)\b[^>]*>/gi;
const EVENT_HANDLER_ATTR_REGEX = /\s+on[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi;
const UNSAFE_URI_ATTR_REGEX =
  /\b(href|src)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi;

function isUnsafeUriProtocol(rawValue) {
  if (!rawValue) return false;
  const cleaned = String(rawValue)
    .replace(/[\u0000-\u0020]+/g, '')
    .toLowerCase();
  return (
    cleaned.startsWith('javascript:') ||
    cleaned.startsWith('vbscript:') ||
    cleaned.startsWith('data:text/html')
  );
}

/**
 * Strips potentially active HTML/script vectors on read as defense-in-depth
 * on top of admin-backend's write-time allowlist sanitization.
 */
export function sanitizeCustomerHtml(html) {
  if (!html) return '';
  return String(html)
    .replace(DANGEROUS_BLOCK_TAGS_REGEX, '')
    .replace(DANGEROUS_SINGLE_TAGS_REGEX, '')
    .replace(EVENT_HANDLER_ATTR_REGEX, '')
    .replace(UNSAFE_URI_ATTR_REGEX, (match, attrName, doubleVal, singleVal, bareVal) => {
      const val = doubleVal ?? singleVal ?? bareVal ?? '';
      if (isUnsafeUriProtocol(val)) {
        return attrName.toLowerCase() === 'href' ? 'href="#"' : '';
      }
      return match;
    })
    .trim();
}

function toPlainLegalPage(pageInstance) {
  return typeof pageInstance.get === 'function'
    ? pageInstance.get({ plain: true })
    : pageInstance;
}

function toIsoOrNull(value) {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

export function serializeLegalPageSummary(pageInstance) {
  if (!pageInstance) return null;
  const plain = toPlainLegalPage(pageInstance);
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
  const plain = toPlainLegalPage(pageInstance);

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
