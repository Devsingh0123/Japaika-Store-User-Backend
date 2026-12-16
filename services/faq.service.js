import { Op, fn, col } from 'sequelize';
import { Faq, FAQ_STATUSES } from '../models/index.js';
import { toPlainRecord, toIsoOrNull } from './legalPage.service.js';
import { escapeLike } from './catalog.service.js';
import { sanitizeCustomerHtml } from '../utils/html.js';
import { AppError } from '../utils/http.js';

export const MAX_FAQ_CATEGORY_LENGTH = 100;

const PUBLIC_FAQ_ATTRIBUTES = [
  'id',
  'category',
  'question',
  'answer',
  'sortOrder',
  'publishedAt',
  'updated_at',
];

export function serializePublicFaq(faqInstance) {
  if (!faqInstance) return null;
  const plain = toPlainRecord(faqInstance);
  const updatedAt = plain.updated_at ?? plain.updatedAt ?? null;

  return {
    id: plain.id,
    category: plain.category ?? null,
    question: plain.question,
    answer: sanitizeCustomerHtml(plain.answer ?? ''),
    sortOrder: Number(plain.sortOrder ?? plain.sort_order ?? 0),
    publishedAt: toIsoOrNull(plain.publishedAt ?? plain.published_at),
    updatedAt: toIsoOrNull(updatedAt),
  };
}

async function listPublishedFaqCategories() {
  const rows = await Faq.findAll({
    where: {
      status: FAQ_STATUSES.PUBLISHED,
      category: { [Op.ne]: null },
    },
    attributes: [[fn('DISTINCT', col('category')), 'category']],
    order: [['category', 'ASC']],
    raw: true,
  });

  const categories = [];
  const seen = new Set();

  for (const row of rows) {
    const trimmed = typeof row.category === 'string' ? row.category.trim() : '';
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    categories.push(trimmed);
  }

  return categories;
}

export async function listPublishedFaqs({
  category,
  uncategorized,
  search = '',
  limit = 50,
} = {}) {
  const where = {
    status: FAQ_STATUSES.PUBLISHED,
  };

  if (uncategorized === true) {
    where.category = null;
  } else if (category !== undefined) {
    const trimmedCategory = typeof category === 'string' ? category.trim() : '';
    if (trimmedCategory) {
      where.category = trimmedCategory;
    }
  } else if (uncategorized === false) {
    where.category = { [Op.ne]: null };
  }

  const trimmedSearch = typeof search === 'string' ? search.trim() : '';
  if (trimmedSearch) {
    const pattern = `%${escapeLike(trimmedSearch)}%`;
    where[Op.or] = [
      { question: { [Op.like]: pattern } },
      { answer: { [Op.like]: pattern } },
      { category: { [Op.like]: pattern } },
    ];
  }

  const [faqs, categories] = await Promise.all([
    Faq.findAll({
      where,
      attributes: PUBLIC_FAQ_ATTRIBUTES,
      order: [
        ['sortOrder', 'ASC'],
        ['created_at', 'DESC'],
        ['id', 'ASC'],
      ],
      limit,
    }),
    listPublishedFaqCategories(),
  ]);

  return {
    items: faqs.map(serializePublicFaq),
    categories,
  };
}

export async function getPublishedFaqById(id) {
  const faq = await Faq.findOne({
    where: {
      id,
      status: FAQ_STATUSES.PUBLISHED,
    },
    attributes: PUBLIC_FAQ_ATTRIBUTES,
  });

  if (!faq) {
    throw new AppError(404, 'FAQ_NOT_FOUND', 'FAQ not found.');
  }

  return {
    faq: serializePublicFaq(faq),
  };
}
