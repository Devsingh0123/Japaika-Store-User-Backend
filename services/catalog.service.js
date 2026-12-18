import { Op } from 'sequelize';
import {
  sequelize,
  Category,
  Product,
  ProductCategory,
  ProductVariant,
  ProductMedia,
  PRODUCT_STATUSES,
  PRODUCT_MEDIA_TYPES,
  SUPPORTED_MARKETS,
  DEFAULT_COUNTRY,
  DEFAULT_TAX_LABELS,
} from '../models/index.js';
import {
  getRatingSummariesForProducts,
  getRatingSummaryForProduct,
} from './review.service.js';
import { sanitizeCustomerHtml } from '../utils/html.js';
import { AppError } from '../utils/http.js';

export function resolveMarket(country = DEFAULT_COUNTRY) {
  const code = String(country || DEFAULT_COUNTRY).trim().toUpperCase();
  const market = SUPPORTED_MARKETS[code];
  if (!market) {
    throw new AppError(400, 'VALIDATION_ERROR', `Unsupported market country: ${code}`);
  }
  return market;
}

function sqlMarketPrice(country) {
  return `CAST(NULLIF(JSON_UNQUOTE(JSON_EXTRACT(pv.prices, '$.${country}.price')), 'null') AS DECIMAL(10,2))`;
}

function sqlMarketSalePrice(country) {
  return `CAST(NULLIF(JSON_UNQUOTE(JSON_EXTRACT(pv.prices, '$.${country}.salePrice')), 'null') AS DECIMAL(10,2))`;
}

function sqlMarketEffectivePrice(country) {
  const priceExpr = sqlMarketPrice(country);
  const saleExpr = sqlMarketSalePrice(country);
  return `CASE WHEN ${saleExpr} IS NOT NULL AND ${saleExpr} > 0 AND ${saleExpr} < ${priceExpr} THEN ${saleExpr} ELSE ${priceExpr} END`;
}

export function parseJsonField(value, fallback = null) {
  if (value === null || value === undefined) return fallback;
  if (typeof value === 'string') {
    try {
      return JSON.parse(value);
    } catch {
      return fallback;
    }
  }
  return value;
}

function formatMoney(value) {
  return Number(value || 0).toFixed(2);
}

export function escapeLike(str) {
  return String(str).replace(/[\\%_]/g, (ch) => `\\${ch}`);
}

function formatSeo(entity) {
  return {
    title: entity.seoTitle || null,
    description: entity.seoDescription || null,
  };
}

function buildProductCategoryExistsSql(categoryIds) {
  if (!categoryIds.length) return '1 = 0';
  const escapedIds = categoryIds.map((id) => sequelize.escape(id)).join(', ');
  return `EXISTS (SELECT 1 FROM product_categories pc WHERE pc.product_id = Product.id AND pc.category_id IN (${escapedIds}))`;
}

export function hasVisibleProductCategory(product, visibleById) {
  const links = Array.isArray(product?.categoryLinks) ? product.categoryLinks : [];
  return links.some((link) => Boolean(link?.categoryId) && visibleById.has(link.categoryId));
}

export function resolveProductVisibleCategories(categoryLinks, visibleById, rootMap) {
  const links = Array.isArray(categoryLinks) ? categoryLinks : [];
  const resolved = [];
  const seen = new Set();

  for (const link of links) {
    const catId = link?.categoryId;
    if (!catId || seen.has(catId)) continue;
    const cat = visibleById.get(catId);
    if (!cat) continue;
    seen.add(catId);
    resolved.push({
      cat,
      isPrimaryFlag: Boolean(link.isPrimary),
    });
  }

  resolved.sort(
    (a, b) =>
      Number(b.isPrimaryFlag) - Number(a.isPrimaryFlag) ||
      Number(a.cat.sortOrder || 0) - Number(b.cat.sortOrder || 0) ||
      String(a.cat.name || '').localeCompare(String(b.cat.name || ''))
  );

  if (!resolved.length) {
    return { category: null, categories: [] };
  }

  const categories = resolved.map((entry, index) => ({
    ...formatCategorySummary(entry.cat, rootMap),
    isPrimary: index === 0,
  }));

  return {
    category: formatCategorySummary(resolved[0].cat, rootMap),
    categories,
  };
}

function formatCategorySummary(cat, parentMap = null) {
  if (!cat) return null;
  const parent = cat.parentId && parentMap ? parentMap.get(cat.parentId) || null : null;
  return {
    id: cat.id,
    name: cat.name,
    slug: cat.slug,
    parent: parent ? { id: parent.id, name: parent.name, slug: parent.slug } : null,
  };
}

function formatMediaItem(item) {
  return {
    id: item.id,
    mediaType: item.mediaType,
    mediaUrl: item.mediaUrl,
    thumbnailUrl: item.thumbnailUrl || null,
    mimeType: item.mimeType || null,
    durationSeconds:
      item.durationSeconds !== null && item.durationSeconds !== undefined
        ? Number(item.durationSeconds)
        : null,
    altText: item.altText || null,
    isPrimary: Boolean(item.isPrimary),
    sortOrder: item.sortOrder,
  };
}

function formatSortedMedia(mediaItems = []) {
  return [...(mediaItems || [])]
    .sort(
      (a, b) =>
        Number(b.isPrimary) - Number(a.isPrimary) ||
        a.sortOrder - b.sortOrder ||
        new Date(a.created_at).getTime() - new Date(b.created_at).getTime()
    )
    .map(formatMediaItem);
}

export function formatProductSections(rawSections) {
  const parsed = parseJsonField(rawSections, []);
  if (!Array.isArray(parsed)) return [];

  const sections = [];
  const seenIds = new Set();

  for (let index = 0; index < parsed.length; index += 1) {
    const entry = parsed[index];
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;

    const heading = typeof entry.heading === 'string' ? entry.heading.trim() : '';
    const content = sanitizeCustomerHtml(entry.content ?? '');
    if (!heading || !content) continue;

    const rawId = typeof entry.id === 'string' ? entry.id.trim() : '';
    let id = rawId || `section-${index + 1}`;
    if (seenIds.has(id)) {
      id = `${id}-${index + 1}`;
    }
    seenIds.add(id);

    sections.push({ id, heading, content });
  }

  return sections;
}

function selectPrimaryMedia(mediaItems) {
  if (!mediaItems.length) return null;
  return (
    mediaItems.find((m) => m.isPrimary && m.mediaType === PRODUCT_MEDIA_TYPES.IMAGE) ||
    mediaItems.find((m) => m.mediaType === PRODUCT_MEDIA_TYPES.IMAGE) ||
    mediaItems[0]
  );
}

export function extractMarketPricing(pricesValue, market) {
  const pricesObj = parseJsonField(pricesValue, null);
  if (!pricesObj || typeof pricesObj !== 'object') return null;

  const entry = pricesObj[market.country];
  if (!entry || typeof entry !== 'object') return null;

  const priceNum = Number(entry.price);
  if (!Number.isFinite(priceNum) || priceNum <= 0) return null;

  if (entry.currency && String(entry.currency).toUpperCase() !== market.currency) {
    return null;
  }

  const rawSale =
    entry.salePrice !== null && entry.salePrice !== undefined && entry.salePrice !== ''
      ? Number(entry.salePrice)
      : null;
  const saleNum =
    rawSale !== null && Number.isFinite(rawSale) && rawSale > 0 && rawSale < priceNum
      ? rawSale
      : null;
  const effectiveNum = saleNum !== null ? saleNum : priceNum;
  const discountPercent =
    saleNum !== null ? Math.round(((priceNum - saleNum) / priceNum) * 100) : 0;

  return {
    country: market.country,
    currency: market.currency,
    priceNum,
    saleNum,
    effectiveNum,
    discountPercent,
  };
}

export function extractMarketTax(taxesValue, market) {
  const countryCode = String(market?.country || DEFAULT_COUNTRY).trim().toUpperCase();
  const defaultLabel = DEFAULT_TAX_LABELS[countryCode] || 'Tax';
  const taxesObj = parseJsonField(taxesValue, null);

  let entry = null;
  if (taxesObj && typeof taxesObj === 'object' && !Array.isArray(taxesObj)) {
    if (Object.prototype.hasOwnProperty.call(taxesObj, countryCode)) {
      entry = taxesObj[countryCode];
    } else {
      const matchedKey = Object.keys(taxesObj).find(
        (key) => String(key).trim().toUpperCase() === countryCode
      );
      if (matchedKey) entry = taxesObj[matchedKey];
    }
  }

  const rawLabel =
    entry && typeof entry === 'object' && typeof entry.label === 'string'
      ? entry.label.trim()
      : '';
  const label = rawLabel ? rawLabel.slice(0, 32) : defaultLabel;

  let rawRate = NaN;
  if (entry && typeof entry === 'object') {
    if (typeof entry.rate === 'number') {
      rawRate = entry.rate;
    } else if (typeof entry.rate === 'string' && entry.rate.trim() !== '') {
      rawRate = Number(entry.rate.trim());
    }
  }

  const rate =
    Number.isFinite(rawRate) && rawRate >= 0 && rawRate <= 100
      ? Number(rawRate.toFixed(2))
      : 0;

  return {
    country: countryCode,
    label,
    rate,
    taxInclusive: true,
  };
}

function formatVariant(variant, market) {
  const marketPrice = extractMarketPricing(variant.prices, market);
  if (!marketPrice) return null;

  const stockQuantity = Number(variant.stockQuantity || 0);
  const inStock = stockQuantity > 0;
  const isLowStock = inStock && stockQuantity <= Number(variant.lowStockThreshold ?? 5);

  return {
    id: variant.id,
    sku: variant.sku,
    title: variant.title || null,
    optionValues: parseJsonField(variant.optionValues, null),
    country: marketPrice.country,
    currency: marketPrice.currency,
    price: formatMoney(marketPrice.priceNum),
    salePrice: marketPrice.saleNum !== null ? formatMoney(marketPrice.saleNum) : null,
    effectivePrice: formatMoney(marketPrice.effectiveNum),
    discountPercent: marketPrice.discountPercent,
    stockQuantity,
    inStock,
    isLowStock,
    isOutOfStock: !inStock,
    isPurchasable: inStock,
    isDefault: Boolean(variant.isDefault),
    sortOrder: variant.sortOrder,
  };
}

function formatMarketVariants(rawVariants, market) {
  const formatted = [...(rawVariants || [])]
    .sort((a, b) => Number(b.isDefault) - Number(a.isDefault) || a.sortOrder - b.sortOrder)
    .map((v) => formatVariant(v, market))
    .filter(Boolean);

  if (formatted.length > 0 && !formatted.some((v) => v.isDefault)) {
    formatted[0].isDefault = true;
  }

  return formatted;
}

function buildPricingAndAvailability(product, formattedVariants, market) {
  const defaultVariant = formattedVariants.find((v) => v.isDefault) || formattedVariants[0];
  const effectivePrices = formattedVariants.map((v) => Number(v.effectivePrice));
  const minPrice = Math.min(...effectivePrices);
  const maxPrice = Math.max(...effectivePrices);
  const totalStock = formattedVariants.reduce((sum, v) => sum + v.stockQuantity, 0);
  const inStock = totalStock > 0;
  const marketTax = extractMarketTax(product.taxes, market);

  return {
    defaultVariantId: defaultVariant.id,
    marketTax,
    pricing: {
      country: market.country,
      currency: market.currency,
      price: defaultVariant.price,
      salePrice: defaultVariant.salePrice,
      effectivePrice: defaultVariant.effectivePrice,
      minPrice: formatMoney(minPrice),
      maxPrice: formatMoney(maxPrice),
      discountPercent: defaultVariant.discountPercent,
      taxInclusive: true,
      taxLabel: marketTax.label,
      taxRate: formatMoney(marketTax.rate),
    },
    availability: {
      inStock,
      isOutOfStock: !inStock,
      isPurchasable: inStock,
      totalStock,
      variantCount: formattedVariants.length,
    },
  };
}

function formatCertificate(product) {
  if (!product.certificateUrl) return null;
  return {
    url: product.certificateUrl,
    resourceType: product.certificateResourceType || 'image',
    label: product.certificateLabel || null,
  };
}

function formatShipping(product) {
  const hasShipping =
    product.weightGrams !== null ||
    product.lengthCm !== null ||
    product.widthCm !== null ||
    product.heightCm !== null ||
    Boolean(product.shippingNotes);

  if (!hasShipping) return null;

  return {
    weightGrams: product.weightGrams ?? null,
    lengthCm: product.lengthCm !== null && product.lengthCm !== undefined ? Number(product.lengthCm) : null,
    widthCm: product.widthCm !== null && product.widthCm !== undefined ? Number(product.widthCm) : null,
    heightCm: product.heightCm !== null && product.heightCm !== undefined ? Number(product.heightCm) : null,
    notes: product.shippingNotes || null,
  };
}

export async function loadVisibleCategories() {
  const rows = await Category.findAll({
    where: { isActive: true },
    order: [
      ['sortOrder', 'ASC'],
      ['name', 'ASC'],
    ],
  });

  const roots = rows.filter((c) => !c.parentId);
  const rootMap = new Map(roots.map((r) => [r.id, r]));
  const subsByParent = new Map(roots.map((r) => [r.id, []]));
  const visibleById = new Map(roots.map((r) => [r.id, r]));
  const visibleBySlug = new Map(roots.map((r) => [r.slug, r]));

  for (const row of rows) {
    if (row.parentId && rootMap.has(row.parentId)) {
      subsByParent.get(row.parentId).push(row);
      visibleById.set(row.id, row);
      visibleBySlug.set(row.slug, row);
    }
  }

  return {
    roots,
    rootMap,
    subsByParent,
    visibleById,
    visibleBySlug,
    visibleIds: [...visibleById.keys()],
  };
}

async function getActiveProductIdsByCategory(visibleIds, country) {
  const productIdsByCategory = new Map();
  if (!visibleIds.length) return productIdsByCategory;

  const escapedVisibleIds = visibleIds.map((id) => sequelize.escape(id)).join(', ');
  const priceExpr = sqlMarketPrice(country);

  const [rows] = await sequelize.query(
    `SELECT DISTINCT pc.category_id AS categoryId, pc.product_id AS productId
     FROM product_categories pc
     INNER JOIN products p
       ON p.id = pc.product_id
      AND p.status = ${sequelize.escape(PRODUCT_STATUSES.ACTIVE)}
      AND p.deleted_at IS NULL
     WHERE pc.category_id IN (${escapedVisibleIds})
       AND EXISTS (
         SELECT 1
         FROM product_variants pv
         WHERE pv.product_id = p.id
           AND pv.is_active = 1
           AND pv.deleted_at IS NULL
           AND ${priceExpr} > 0
       )`
  );

  for (const row of rows) {
    let set = productIdsByCategory.get(row.categoryId);
    if (!set) {
      set = new Set();
      productIdsByCategory.set(row.categoryId, set);
    }
    set.add(row.productId);
  }

  return productIdsByCategory;
}

function countDistinctProductsForCategoryIds(categoryIds, productIdsByCategory) {
  const distinctIds = new Set();
  for (const catId of categoryIds) {
    const ids = productIdsByCategory.get(catId);
    if (!ids) continue;
    for (const productId of ids) {
      distinctIds.add(productId);
    }
  }
  return distinctIds.size;
}

// --- Public Customer Category Services ---

function formatPublicCategoryFields(category, productCount) {
  return {
    name: category.name,
    slug: category.slug,
    description: category.description || null,
    mobileImageUrl: category.mobileImageUrl || null,
    desktopImageUrl: category.desktopImageUrl || null,
    sortOrder: category.sortOrder,
    productCount,
    seo: formatSeo(category),
  };
}

function formatPublicSubcategory(sub, productIdsByCategory) {
  return {
    id: sub.id,
    parentId: sub.parentId,
    ...formatPublicCategoryFields(sub, productIdsByCategory.get(sub.id)?.size || 0),
  };
}

export async function listCategories({ includeEmpty = true, country = DEFAULT_COUNTRY } = {}) {
  const market = resolveMarket(country);
  const { roots, subsByParent, visibleIds } = await loadVisibleCategories();
  const productIdsByCategory = await getActiveProductIdsByCategory(visibleIds, market.country);

  const items = [];

  for (const root of roots) {
    const rawSubs = subsByParent.get(root.id) || [];
    let subcategories = rawSubs.map((sub) => formatPublicSubcategory(sub, productIdsByCategory));

    const totalCount = countDistinctProductsForCategoryIds(
      [root.id, ...rawSubs.map((sub) => sub.id)],
      productIdsByCategory
    );

    if (!includeEmpty) {
      subcategories = subcategories.filter((s) => s.productCount > 0);
      if (totalCount === 0) continue;
    }

    items.push({
      id: root.id,
      ...formatPublicCategoryFields(root, totalCount),
      subcategories,
    });
  }

  return { items };
}

export async function getCategoryBySlug(slug, { country = DEFAULT_COUNTRY } = {}) {
  const market = resolveMarket(country);
  const normalizedSlug = String(slug).trim().toLowerCase();
  const { rootMap, subsByParent, visibleBySlug, visibleIds } = await loadVisibleCategories();
  const category = visibleBySlug.get(normalizedSlug);

  if (!category) {
    throw new AppError(404, 'CATEGORY_NOT_FOUND', 'Category not found.');
  }

  const productIdsByCategory = await getActiveProductIdsByCategory(visibleIds, market.country);

  if (!category.parentId) {
    const rawSubs = subsByParent.get(category.id) || [];
    const subcategories = rawSubs.map((sub) => formatPublicSubcategory(sub, productIdsByCategory));

    const productCount = countDistinctProductsForCategoryIds(
      [category.id, ...rawSubs.map((sub) => sub.id)],
      productIdsByCategory
    );

    return {
      id: category.id,
      parentId: null,
      ...formatPublicCategoryFields(category, productCount),
      parent: null,
      subcategories,
    };
  }

  const parent = rootMap.get(category.parentId);
  return {
    id: category.id,
    parentId: category.parentId,
    ...formatPublicCategoryFields(category, productIdsByCategory.get(category.id)?.size || 0),
    parent: parent ? { id: parent.id, name: parent.name, slug: parent.slug } : null,
    subcategories: [],
  };
}

// --- Public Customer Product Services ---

export async function listProducts({
  country = DEFAULT_COUNTRY,
  page = 1,
  limit = 12,
  search,
  category,
  categoryId,
  productType,
  featured,
  bestSeller,
  inStock,
  onSale,
  minPrice,
  maxPrice,
  sort = 'newest',
} = {}) {
  const market = resolveMarket(country);
  const { rootMap, subsByParent, visibleById, visibleBySlug, visibleIds } = await loadVisibleCategories();

  const emptyResult = {
    items: [],
    pagination: { page, limit, totalItems: 0, totalPages: 0 },
  };

  if (!visibleIds.length) {
    return emptyResult;
  }

  let targetCategoryIds = visibleIds;

  if (category || categoryId) {
    const resolved = category
      ? visibleBySlug.get(String(category).trim().toLowerCase())
      : visibleById.get(categoryId);

    if (!resolved) {
      return emptyResult;
    }

    if (category && categoryId && resolved.id !== categoryId) {
      return emptyResult;
    }

    if (!resolved.parentId) {
      const childIds = (subsByParent.get(resolved.id) || []).map((s) => s.id);
      targetCategoryIds = [resolved.id, ...childIds];
    } else {
      targetCategoryIds = [resolved.id];
    }
  }

  const priceExpr = sqlMarketPrice(market.country);
  const saleExpr = sqlMarketSalePrice(market.country);
  const effectiveExpr = sqlMarketEffectivePrice(market.country);

  const variantFilterClauses = [
    'pv.product_id = Product.id',
    'pv.is_active = 1',
    'pv.deleted_at IS NULL',
    `${priceExpr} > 0`,
  ];

  if (inStock === true) {
    variantFilterClauses.push('pv.stock_quantity > 0');
  }
  if (onSale === true) {
    variantFilterClauses.push(`${saleExpr} IS NOT NULL AND ${saleExpr} > 0 AND ${saleExpr} < ${priceExpr}`);
  }
  if (minPrice !== undefined) {
    variantFilterClauses.push(`${effectiveExpr} >= ${Number(minPrice)}`);
  }
  if (maxPrice !== undefined) {
    variantFilterClauses.push(`${effectiveExpr} <= ${Number(maxPrice)}`);
  }

  const andConditions = [
    sequelize.literal(buildProductCategoryExistsSql(targetCategoryIds)),
    sequelize.literal(`EXISTS (SELECT 1 FROM product_variants pv WHERE ${variantFilterClauses.join(' AND ')})`),
  ];

  const where = {
    status: PRODUCT_STATUSES.ACTIVE,
  };

  if (productType) {
    where.productType = productType;
  }

  if (typeof featured === 'boolean') {
    where.isFeatured = featured;
  }

  if (typeof bestSeller === 'boolean') {
    where.isBestSeller = bestSeller;
  }

  if (search) {
    const pattern = `%${escapeLike(search)}%`;
    const escapedPattern = sequelize.escape(pattern);
    andConditions.push({
      [Op.or]: [
        { name: { [Op.like]: pattern } },
        { shortDescription: { [Op.like]: pattern } },
        { slug: { [Op.like]: pattern } },
        sequelize.literal(
          `EXISTS (SELECT 1 FROM product_variants pv WHERE pv.product_id = Product.id AND pv.is_active = 1 AND pv.deleted_at IS NULL AND ${priceExpr} > 0 AND pv.sku LIKE ${escapedPattern})`
        ),
      ],
    });
  }

  where[Op.and] = andConditions;

  const minEffectivePriceExpr = `(SELECT MIN(${effectiveExpr}) FROM product_variants pv WHERE pv.product_id = Product.id AND pv.is_active = 1 AND pv.deleted_at IS NULL AND ${priceExpr} > 0)`;

  let order;
  switch (sort) {
    case 'featured':
      order = [
        ['isFeatured', 'DESC'],
        ['publishedAt', 'DESC'],
        ['created_at', 'DESC'],
      ];
      break;
    case 'best_seller':
      order = [
        ['isBestSeller', 'DESC'],
        ['publishedAt', 'DESC'],
        ['created_at', 'DESC'],
      ];
      break;
    case 'price_asc':
      order = [
        [sequelize.literal(minEffectivePriceExpr), 'ASC'],
        ['created_at', 'DESC'],
      ];
      break;
    case 'price_desc':
      order = [
        [sequelize.literal(minEffectivePriceExpr), 'DESC'],
        ['created_at', 'DESC'],
      ];
      break;
    case 'name_asc':
      order = [['name', 'ASC']];
      break;
    case 'rating':
      order = [
        [
          sequelize.literal(
            "(SELECT COALESCE(AVG(r.rating), 0) FROM reviews r WHERE r.product_id = `Product`.`id` AND r.status = 'approved' AND r.deleted_at IS NULL)"
          ),
          'DESC',
        ],
        [
          sequelize.literal(
            "(SELECT COUNT(*) FROM reviews r WHERE r.product_id = `Product`.`id` AND r.status = 'approved' AND r.deleted_at IS NULL)"
          ),
          'DESC',
        ],
        ['publishedAt', 'DESC'],
        ['created_at', 'DESC'],
      ];
      break;
    case 'newest':
    default:
      order = [
        ['publishedAt', 'DESC'],
        ['created_at', 'DESC'],
      ];
      break;
  }

  const offset = (page - 1) * limit;

  const { count: totalItems, rows: idRows } = await Product.findAndCountAll({
    attributes: ['id'],
    where,
    order,
    limit,
    offset,
  });

  if (!idRows.length) {
    return {
      items: [],
      pagination: {
        page,
        limit,
        totalItems,
        totalPages: Math.ceil(totalItems / limit),
      },
    };
  }

  const orderedIds = idRows.map((r) => r.id);

  const [products, ratingSummaries] = await Promise.all([
    Product.findAll({
      where: { id: { [Op.in]: orderedIds } },
      include: [
        {
          model: ProductVariant,
          as: 'variants',
          where: { isActive: true },
          required: true,
        },
        {
          model: ProductMedia,
          as: 'media',
          required: false,
        },
        {
          model: ProductCategory,
          as: 'categoryLinks',
          attributes: ['categoryId', 'isPrimary'],
          required: false,
        },
      ],
    }),
    getRatingSummariesForProducts(orderedIds),
  ]);

  const productById = new Map(products.map((p) => [p.id, p]));

  const items = orderedIds
    .map((id) => productById.get(id))
    .filter(Boolean)
    .map((product) => {
      const sortedVariants = formatMarketVariants(product.variants, market);
      if (!sortedVariants.length) return null;

      const sortedMedia = formatSortedMedia(product.media);

      const primaryMedia = selectPrimaryMedia(sortedMedia);
      const { pricing, availability } = buildPricingAndAvailability(product, sortedVariants, market);
      const { category: primaryCategory, categories: assignedCategories } =
        resolveProductVisibleCategories(product.categoryLinks, visibleById, rootMap);

      return {
        id: product.id,
        name: product.name,
        slug: product.slug,
        shortDescription: product.shortDescription || null,
        productType: product.productType,
        isFeatured: Boolean(product.isFeatured),
        isBestSeller: Boolean(product.isBestSeller),
        category: primaryCategory,
        categories: assignedCategories,
        primaryMedia,
        pricing,
        availability,
        ratingSummary: ratingSummaries.get(product.id) || { averageRating: 0, totalReviews: 0 },
        hasCertificate: Boolean(product.certificateUrl),
        publishedAt: product.publishedAt || null,
      };
    })
    .filter(Boolean);

  return {
    items,
    pagination: {
      page,
      limit,
      totalItems,
      totalPages: Math.ceil(totalItems / limit),
    },
  };
}

export async function getProductBySlug(slug, { country = DEFAULT_COUNTRY } = {}) {
  const market = resolveMarket(country);
  const normalizedSlug = String(slug).trim().toLowerCase();
  const { rootMap, visibleById, visibleIds } = await loadVisibleCategories();

  if (!visibleIds.length) {
    throw new AppError(404, 'PRODUCT_NOT_FOUND', 'Product not found.');
  }

  const product = await Product.findOne({
    where: {
      slug: normalizedSlug,
      status: PRODUCT_STATUSES.ACTIVE,
      [Op.and]: [sequelize.literal(buildProductCategoryExistsSql(visibleIds))],
    },
    include: [
      {
        model: ProductVariant,
        as: 'variants',
        where: { isActive: true },
        required: true,
      },
      {
        model: ProductMedia,
        as: 'media',
        required: false,
      },
      {
        model: ProductCategory,
        as: 'categoryLinks',
        attributes: ['categoryId', 'isPrimary'],
        required: false,
      },
    ],
  });

  if (!product || !product.variants?.length) {
    throw new AppError(404, 'PRODUCT_NOT_FOUND', 'Product not found.');
  }

  const variants = formatMarketVariants(product.variants, market);
  if (!variants.length) {
    throw new AppError(404, 'PRODUCT_NOT_FOUND', 'Product not found.');
  }

  const media = formatSortedMedia(product.media);

  const ratingSummary = await getRatingSummaryForProduct(product.id);
  const { defaultVariantId, marketTax, pricing, availability } = buildPricingAndAvailability(
    product,
    variants,
    market
  );
  const { category: primaryCategory, categories: assignedCategories } =
    resolveProductVisibleCategories(product.categoryLinks, visibleById, rootMap);

  return {
    id: product.id,
    name: product.name,
    slug: product.slug,
    productType: product.productType,
    isFeatured: Boolean(product.isFeatured),
    isBestSeller: Boolean(product.isBestSeller),
    shortDescription: product.shortDescription || null,
    sections: formatProductSections(product.sections),
    variantOptions: parseJsonField(product.variantOptions, []),
    category: primaryCategory,
    categories: assignedCategories,
    media,
    certificate: formatCertificate(product),
    tax: {
      taxInclusive: true,
      label: marketTax.label,
      rate: formatMoney(marketTax.rate),
      hsnCode: product.hsnCode || null,
    },
    shipping: formatShipping(product),
    seo: formatSeo(product),
    pricing,
    availability,
    ratingSummary,
    defaultVariantId,
    variants,
    publishedAt: product.publishedAt || null,
  };
}
