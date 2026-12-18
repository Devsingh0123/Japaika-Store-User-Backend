import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import PDFDocument from 'pdfkit';
import {
  sequelize,
  User,
  Order,
  OrderItem,
  ORDER_STATUSES,
  PAYMENT_STATUSES,
  DEFAULT_TAX_LABELS,
} from '../models/index.js';
import { parseJsonField } from './catalog.service.js';
import {
  toMinorUnits,
  formatMinorUnits,
  allocateOrderDiscountMinor,
} from './coupon.service.js';
import { AppError } from '../utils/http.js';

const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;

const ONES = [
  '',
  'One',
  'Two',
  'Three',
  'Four',
  'Five',
  'Six',
  'Seven',
  'Eight',
  'Nine',
  'Ten',
  'Eleven',
  'Twelve',
  'Thirteen',
  'Fourteen',
  'Fifteen',
  'Sixteen',
  'Seventeen',
  'Eighteen',
  'Nineteen',
];
const TENS = [
  '',
  '',
  'Twenty',
  'Thirty',
  'Forty',
  'Fifty',
  'Sixty',
  'Seventy',
  'Eighty',
  'Ninety',
];

function twoDigitWords(n) {
  if (n < 20) return ONES[n];
  const ten = Math.floor(n / 10);
  const one = n % 10;
  return one ? `${TENS[ten]} ${ONES[one]}` : TENS[ten];
}

function threeDigitWords(n) {
  const hundred = Math.floor(n / 100);
  const rem = n % 100;
  const parts = [];
  if (hundred) parts.push(`${ONES[hundred]} Hundred`);
  if (rem) parts.push(twoDigitWords(rem));
  return parts.join(' ');
}

function integerToIndianWords(num) {
  if (num === 0) return 'Zero';
  const parts = [];
  const crore = Math.floor(num / 10000000);
  num %= 10000000;
  const lakh = Math.floor(num / 100000);
  num %= 100000;
  const thousand = Math.floor(num / 1000);
  num %= 1000;

  if (crore) parts.push(`${integerToIndianWords(crore)} Crore`);
  if (lakh) parts.push(`${twoDigitWords(lakh)} Lakh`);
  if (thousand) parts.push(`${twoDigitWords(thousand)} Thousand`);
  if (num) parts.push(threeDigitWords(num));
  return parts.join(' ');
}

function integerToInternationalWords(num) {
  if (num === 0) return 'Zero';
  const scales = ['', 'Thousand', 'Million', 'Billion'];
  const parts = [];
  let scaleIdx = 0;
  let remaining = num;

  while (remaining > 0 && scaleIdx < scales.length) {
    const chunk = remaining % 1000;
    if (chunk > 0) {
      const label = scales[scaleIdx]
        ? `${threeDigitWords(chunk)} ${scales[scaleIdx]}`
        : threeDigitWords(chunk);
      parts.unshift(label);
    }
    remaining = Math.floor(remaining / 1000);
    scaleIdx += 1;
  }

  return parts.join(' ');
}

export function amountToWords(amountMinor, currency = 'INR') {
  const safeMinor = Math.max(0, Math.round(Number(amountMinor || 0)));
  const whole = Math.floor(safeMinor / 100);
  const fraction = safeMinor % 100;
  const curr = String(currency || 'INR').toUpperCase();

  if (curr === 'USD') {
    const majorLabel = whole === 1 ? 'US Dollar' : 'US Dollars';
    const minorLabel = fraction === 1 ? 'Cent' : 'Cents';
    const wholeWords = integerToInternationalWords(whole);
    return fraction > 0
      ? `${majorLabel} ${wholeWords} and ${twoDigitWords(fraction)} ${minorLabel} Only`
      : `${majorLabel} ${wholeWords} Only`;
  }

  const majorLabel = whole === 1 ? 'Indian Rupee' : 'Indian Rupees';
  const wholeWords = integerToIndianWords(whole);
  return fraction > 0
    ? `${majorLabel} ${wholeWords} and ${twoDigitWords(fraction)} Paise Only`
    : `${majorLabel} ${wholeWords} Only`;
}

export function getIndianFinancialYear(date = new Date()) {
  const d = date instanceof Date ? date : new Date(date);
  const ist = new Date(d.getTime() + IST_OFFSET_MS);
  const year = ist.getUTCFullYear();
  const month = ist.getUTCMonth() + 1; // 1..12
  const startYear = month >= 4 ? year : year - 1;
  const endYear = startYear + 1;
  return `${String(startYear).slice(-2)}-${String(endYear).slice(-2)}`;
}

export function getInvoicePrefix(raw = process.env) {
  const cleaned = String(raw.INVOICE_PREFIX || 'JPK')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, 4);
  return cleaned || 'JPK';
}

export function getSellerInvoiceProfile(raw = process.env) {
  const trimOrNull = (val) => {
    const s = String(val || '').trim();
    return s || null;
  };
  const gstin = trimOrNull(raw.SELLER_GSTIN)?.toUpperCase() || null;
  const pan = trimOrNull(raw.SELLER_PAN)?.toUpperCase() || null;

  return {
    legalName: trimOrNull(raw.SELLER_LEGAL_NAME) || 'Japaika',
    gstin,
    pan,
    addressLine1: trimOrNull(raw.SELLER_ADDRESS_LINE1),
    addressLine2: trimOrNull(raw.SELLER_ADDRESS_LINE2),
    city: trimOrNull(raw.SELLER_CITY),
    state: trimOrNull(raw.SELLER_STATE),
    postalCode: trimOrNull(raw.SELLER_POSTAL_CODE),
    country: (trimOrNull(raw.SELLER_COUNTRY) || 'IN').toUpperCase(),
    email: trimOrNull(raw.SELLER_EMAIL),
    phone: trimOrNull(raw.SELLER_PHONE),
  };
}

export function isOrderInvoiceEligible(order) {
  if (!order) return false;
  if (order.paidAt) return true;
  return [
    PAYMENT_STATUSES.PAID,
    PAYMENT_STATUSES.REFUND_PENDING,
    PAYMENT_STATUSES.REFUNDED,
  ].includes(order.paymentStatus);
}

export function sanitizeInvoiceFilename(invoiceNumber) {
  const safe = String(invoiceNumber || 'invoice')
    .trim()
    .replace(/[^A-Za-z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return `${safe || 'invoice'}.pdf`;
}

export async function assignInvoiceNumberForOrder(
  order,
  { issuedAt = new Date(), transaction } = {}
) {
  if (order.invoiceNumber) {
    return {
      invoiceNumber: order.invoiceNumber,
      invoiceIssuedAt: order.invoiceIssuedAt || order.paidAt || issuedAt,
    };
  }

  const timestamp = issuedAt instanceof Date ? issuedAt : new Date(issuedAt);
  const fy = getIndianFinancialYear(timestamp);
  const prefix = getInvoicePrefix();

  await sequelize.query(
    'INSERT IGNORE INTO invoice_sequences (financial_year, last_number, updated_at) VALUES (?, 0, ?)',
    { replacements: [fy, timestamp], transaction }
  );

  const [rows] = await sequelize.query(
    'SELECT last_number FROM invoice_sequences WHERE financial_year = ? FOR UPDATE',
    { replacements: [fy], transaction }
  );

  const nextNumber = Number(rows[0]?.last_number || 0) + 1;

  await sequelize.query(
    'UPDATE invoice_sequences SET last_number = ?, updated_at = ? WHERE financial_year = ?',
    { replacements: [nextNumber, timestamp, fy], transaction }
  );

  const padded = String(nextNumber).padStart(5, '0');
  const invoiceNumber = `${prefix}/${fy}/${padded}`;

  await order.update(
    {
      invoiceNumber,
      invoiceIssuedAt: timestamp,
    },
    { transaction }
  );

  return { invoiceNumber, invoiceIssuedAt: timestamp };
}

function normalizeStateName(value) {
  return String(value || '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
}

export function buildInvoiceData(order, seller = getSellerInvoiceProfile()) {
  const rawItems = Array.isArray(order.items) ? order.items : [];
  const shippingAddr = parseJsonField(order.shippingAddress, {}) || {};
  const isIndia = String(order.country || 'IN').toUpperCase() === 'IN';

  const subtotalMinor = toMinorUnits(order.subtotalAmount);
  const totalDiscountMinor = toMinorUnits(order.discountAmount);
  const shippingMinor = toMinorUnits(order.shippingAmount);
  const grandTotalMinor = toMinorUnits(order.grandTotalAmount);

  const sellerStateNorm = normalizeStateName(seller.state);
  const buyerStateNorm = normalizeStateName(shippingAddr.state);
  const isIntraState = isIndia && Boolean(sellerStateNorm) && sellerStateNorm === buyerStateNorm;

  let invoiceStatus = 'issued';
  if (order.paymentStatus === PAYMENT_STATUSES.REFUNDED) {
    invoiceStatus = 'refunded';
  } else if (order.status === ORDER_STATUSES.CANCELLED) {
    invoiceStatus = 'cancelled';
  }

  // Distribute order-level coupon discount across line items identically to checkout
  const countryCode = String(order.country || 'IN').trim().toUpperCase();
  const defaultTaxLabel = DEFAULT_TAX_LABELS[countryCode] || 'Tax';
  const grossLineTotalsMinor = rawItems.map((item) => toMinorUnits(item.lineTotal));
  const itemDiscountsMinor = allocateOrderDiscountMinor(grossLineTotalsMinor, totalDiscountMinor);

  let totalTaxableMinor = 0;
  let totalCgstMinor = 0;
  let totalSgstMinor = 0;
  let totalIgstMinor = 0;
  let totalTaxMinor = 0;

  const hsnGroups = new Map();

  const items = rawItems.map((item, idx) => {
    const grossLineTotalMinor = grossLineTotalsMinor[idx];
    const itemDiscountMinor = itemDiscountsMinor[idx];
    const netLineTotalMinor = Math.max(0, grossLineTotalMinor - itemDiscountMinor);
    const itemTaxMinor = Math.min(netLineTotalMinor, toMinorUnits(item.taxAmount));
    const taxableValueMinor = netLineTotalMinor - itemTaxMinor;
    const taxRateMinor = toMinorUnits(item.taxRate ?? 0);
    const itemTaxLabel = String(item.taxLabel || '').trim() || defaultTaxLabel;

    let cgstRateMinor = 0;
    let sgstRateMinor = 0;
    let igstRateMinor = 0;
    let cgstMinor = 0;
    let sgstMinor = 0;
    let igstMinor = 0;

    if (isIndia && itemTaxMinor > 0) {
      if (isIntraState) {
        cgstRateMinor = Math.round(taxRateMinor / 2);
        sgstRateMinor = taxRateMinor - cgstRateMinor;
        cgstMinor = Math.floor(itemTaxMinor / 2);
        sgstMinor = itemTaxMinor - cgstMinor;
      } else {
        igstRateMinor = taxRateMinor;
        igstMinor = itemTaxMinor;
      }
    }

    totalTaxableMinor += taxableValueMinor;
    totalCgstMinor += cgstMinor;
    totalSgstMinor += sgstMinor;
    totalIgstMinor += igstMinor;
    totalTaxMinor += itemTaxMinor;

    if (isIndia) {
      const hsnKey = `${item.hsnCode || 'N/A'}|${formatMinorUnits(taxRateMinor)}`;
      const existingGroup = hsnGroups.get(hsnKey) || {
        hsnCode: item.hsnCode || 'N/A',
        taxRate: formatMinorUnits(taxRateMinor),
        taxableValueMinor: 0,
        cgstMinor: 0,
        sgstMinor: 0,
        igstMinor: 0,
        totalTaxMinor: 0,
      };
      existingGroup.taxableValueMinor += taxableValueMinor;
      existingGroup.cgstMinor += cgstMinor;
      existingGroup.sgstMinor += sgstMinor;
      existingGroup.igstMinor += igstMinor;
      existingGroup.totalTaxMinor += itemTaxMinor;
      hsnGroups.set(hsnKey, existingGroup);
    }

    return {
      srNo: idx + 1,
      productName: item.productName,
      variantTitle: item.variantTitle ?? null,
      sku: item.sku,
      hsnCode: item.hsnCode ?? null,
      quantity: Number(item.quantity),
      unitPrice: formatMinorUnits(toMinorUnits(item.unitPrice)),
      unitEffectivePrice: formatMinorUnits(toMinorUnits(item.unitEffectivePrice)),
      grossLineTotal: formatMinorUnits(grossLineTotalMinor),
      discountAmount: formatMinorUnits(itemDiscountMinor),
      taxableValue: formatMinorUnits(taxableValueMinor),
      taxLabel: itemTaxLabel,
      taxRate: formatMinorUnits(taxRateMinor),
      cgstRate: formatMinorUnits(cgstRateMinor),
      cgstAmount: formatMinorUnits(cgstMinor),
      sgstRate: formatMinorUnits(sgstRateMinor),
      sgstAmount: formatMinorUnits(sgstMinor),
      igstRate: formatMinorUnits(igstRateMinor),
      igstAmount: formatMinorUnits(igstMinor),
      taxAmount: formatMinorUnits(itemTaxMinor),
      netLineTotal: formatMinorUnits(netLineTotalMinor),
    };
  });

  const hsnSummary = isIndia
    ? [...hsnGroups.values()].map((g) => ({
        hsnCode: g.hsnCode,
        taxRate: g.taxRate,
        taxableValue: formatMinorUnits(g.taxableValueMinor),
        cgstAmount: formatMinorUnits(g.cgstMinor),
        sgstAmount: formatMinorUnits(g.sgstMinor),
        igstAmount: formatMinorUnits(g.igstMinor),
        totalTaxAmount: formatMinorUnits(g.totalTaxMinor),
      }))
    : [];

  let taxRegime = 'export_zero_rated';
  let invoiceType = 'EXPORT_INVOICE';
  if (isIndia) {
    taxRegime = isIntraState ? 'gst_intra_state' : 'gst_inter_state';
    invoiceType = seller.gstin ? 'TAX_INVOICE' : 'BILL_OF_SUPPLY';
  } else if (totalTaxMinor > 0) {
    taxRegime = 'country_tax_inclusive';
    invoiceType = 'TAX_INVOICE';
  }

  const distinctTaxedLabels = [
    ...new Set(
      items
        .filter((i) => toMinorUnits(i.taxAmount) > 0)
        .map((i) => i.taxLabel)
        .filter(Boolean)
    ),
  ];

  const taxLabel = isIndia
    ? 'GST'
    : distinctTaxedLabels.length === 1
      ? distinctTaxedLabels[0]
      : defaultTaxLabel;

  const issuedAtRaw = order.invoiceIssuedAt || order.paidAt || order.created_at || order.createdAt;
  const orderDateRaw = order.created_at || order.createdAt;

  let notes;
  if (isIndia) {
    notes = [
      'All prices are inclusive of applicable GST.',
      'This is a computer-generated invoice and does not require a physical signature.',
    ];
  } else if (totalTaxMinor > 0) {
    notes = [
      `All prices are inclusive of applicable ${taxLabel}.`,
      'This is a computer-generated invoice and does not require a physical signature.',
    ];
  } else {
    notes = [
      'Export supply — 0% tax applicable.',
      'This is a computer-generated commercial invoice and does not require a physical signature.',
    ];
  }

  return {
    invoiceNumber: order.invoiceNumber,
    invoiceType,
    invoiceStatus,
    issuedAt: issuedAtRaw ? new Date(issuedAtRaw).toISOString() : null,
    orderNumber: order.orderNumber,
    orderDate: orderDateRaw ? new Date(orderDateRaw).toISOString() : null,
    orderStatus: order.status,
    country: order.country,
    currency: order.currency,
    taxRegime,
    taxInclusive: true,
    taxLabel,
    placeOfSupply: shippingAddr.state || shippingAddr.country || order.country,
    seller,
    buyer: {
      email: order.user?.email ?? null,
      fullName: shippingAddr.fullName ?? null,
      phone: shippingAddr.phone ?? null,
      addressLine1: shippingAddr.addressLine1 ?? null,
      addressLine2: shippingAddr.addressLine2 ?? null,
      landmark: shippingAddr.landmark ?? null,
      city: shippingAddr.city ?? null,
      district: shippingAddr.district ?? null,
      state: shippingAddr.state ?? null,
      postalCode: shippingAddr.postalCode ?? null,
      country: shippingAddr.country ?? order.country,
    },
    items,
    hsnSummary,
    totals: {
      subtotalAmount: formatMinorUnits(subtotalMinor),
      discountAmount: formatMinorUnits(totalDiscountMinor),
      couponCode: order.couponCode ?? null,
      taxableAmount: formatMinorUnits(totalTaxableMinor),
      cgstAmount: formatMinorUnits(totalCgstMinor),
      sgstAmount: formatMinorUnits(totalSgstMinor),
      igstAmount: formatMinorUnits(totalIgstMinor),
      taxAmount: formatMinorUnits(totalTaxMinor),
      shippingAmount: formatMinorUnits(shippingMinor),
      grandTotalAmount: formatMinorUnits(grandTotalMinor),
      amountInWords: amountToWords(grandTotalMinor, order.currency),
    },
    payment: {
      method: order.paymentMethod,
      status: order.paymentStatus,
      razorpayOrderId: order.razorpayOrderId ?? null,
      razorpayPaymentId: order.razorpayPaymentId ?? null,
      paidAt: order.paidAt ? new Date(order.paidAt).toISOString() : null,
      refundAmount:
        order.refundAmount !== null && order.refundAmount !== undefined
          ? formatMinorUnits(toMinorUnits(order.refundAmount))
          : null,
      razorpayRefundId: order.razorpayRefundId ?? null,
      refundedAt: order.refundedAt ? new Date(order.refundedAt).toISOString() : null,
    },
    notes,
  };
}

async function resolveOrderInvoice(orderWhere) {
  let order = await Order.findOne({
    where: orderWhere,
    include: [
      { model: OrderItem, as: 'items' },
      { model: User, as: 'user', attributes: ['id', 'email'] },
    ],
  });

  if (!order) {
    throw new AppError(404, 'ORDER_NOT_FOUND', 'Order not found.');
  }

  if (!isOrderInvoiceEligible(order)) {
    throw new AppError(
      409,
      'INVOICE_UNAVAILABLE',
      'Invoice is only available once payment has been confirmed for this order.'
    );
  }

  // Self-healing assignment if order was marked paid externally without an invoice_number
  if (!order.invoiceNumber) {
    await sequelize.transaction(async (transaction) => {
      const lockedOrder = await Order.findOne({
        where: { id: order.id },
        lock: transaction.LOCK.UPDATE,
        transaction,
      });

      if (lockedOrder && !lockedOrder.invoiceNumber) {
        await assignInvoiceNumberForOrder(lockedOrder, {
          issuedAt: lockedOrder.paidAt || new Date(),
          transaction,
        });
      }
    });

    order = await Order.findByPk(order.id, {
      include: [
        { model: OrderItem, as: 'items' },
        { model: User, as: 'user', attributes: ['id', 'email'] },
      ],
    });
  }

  return {
    invoice: buildInvoiceData(order),
  };
}

export async function getCustomerOrderInvoice(userId, orderNumber) {
  const normalized = String(orderNumber).trim().toUpperCase();
  return resolveOrderInvoice({ orderNumber: normalized, userId });
}

export async function getInternalOrderInvoice(orderNumber) {
  const normalized = String(orderNumber).trim().toUpperCase();
  return resolveOrderInvoice({ orderNumber: normalized });
}

const INVOICE_ASSETS_DIR = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../assets/invoice'
);

const DEFAULT_ASSET_BUFFERS = new Map();

const C = {
  ink: '#1C1F23',
  body: '#374151',
  muted: '#6B7280',
  rule: '#D8DCE2',
  ruleLight: '#EAEDF0',
  vermilion: '#E0241A',
  paid: '#1B6B4F',
};

const A4_WIDTH = 595.28;
const A4_HEIGHT = 841.89;
const L = 48;
const W = A4_WIDTH - L * 2; // 499.28 pt
const R = L + W;
const CONTENT_BOTTOM_Y = 720;
const FOOTER_Y = 748;

const IST_DATE_FMT = new Intl.DateTimeFormat('en-GB', {
  day: '2-digit',
  month: 'short',
  year: 'numeric',
  timeZone: 'Asia/Kolkata',
});

function readInvoiceAsset(fileName, assetsDir = INVOICE_ASSETS_DIR) {
  const isDefault = assetsDir === INVOICE_ASSETS_DIR;
  if (isDefault && DEFAULT_ASSET_BUFFERS.has(fileName)) {
    return DEFAULT_ASSET_BUFFERS.get(fileName);
  }
  let buffer = null;
  try {
    buffer = fs.readFileSync(path.join(assetsDir, fileName));
  } catch {
    buffer = null;
  }
  if (isDefault) DEFAULT_ASSET_BUFFERS.set(fileName, buffer);
  return buffer;
}

function tryDrawImage(doc, buffer, x, y, options) {
  if (!buffer) return false;
  try {
    doc.image(buffer, x, y, options);
    return true;
  } catch {
    return false;
  }
}

function formatInvoiceDate(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '—' : IST_DATE_FMT.format(d);
}

function formatMoney(value, currency = 'INR') {
  const num = Number(value || 0);
  if (!Number.isFinite(num)) return '0.00';
  const locale = currency === 'INR' ? 'en-IN' : 'en-US';
  return num.toLocaleString(locale, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function formatTaxRate(value) {
  const num = Number(value || 0);
  return Number.isFinite(num) ? num.toFixed(2).replace(/\.?0+$/, '') || '0' : '0';
}

function formatPaymentMethod(method) {
  const key = String(method || '').trim().toLowerCase();
  if (key === 'razorpay') return 'Razorpay';
  if (key === 'cod') return 'Cash on Delivery';
  return key ? key.toUpperCase() : '—';
}

function getDocumentTitle(invoiceType) {
  return (
    { TAX_INVOICE: 'Tax Invoice', BILL_OF_SUPPLY: 'Order Invoice', EXPORT_INVOICE: 'Export Invoice' }[
      invoiceType
    ] || 'Order Invoice'
  );
}

function getStatusLabels(invoice) {
  const invStatus = String(invoice.invoiceStatus || 'issued').toLowerCase();
  const payStatus = String(invoice.payment?.status || '').toLowerCase();
  const humanPay = payStatus ? payStatus.replace(/_/g, ' ') : 'issued';

  let header = { text: `Original for recipient  ·  ${humanPay[0].toUpperCase()}${humanPay.slice(1)}`, color: C.muted, bold: false };
  if (invStatus === 'cancelled' || invStatus === 'refunded') {
    header = { text: invStatus.toUpperCase(), color: C.vermilion, bold: true };
  } else if (payStatus === PAYMENT_STATUSES.REFUND_PENDING) {
    header = { text: 'Original for recipient  ·  Refund pending', color: C.vermilion, bold: false };
  }

  let paymentLine = `Status: ${payStatus ? humanPay.toUpperCase() : 'PENDING'}`;
  if (payStatus === PAYMENT_STATUSES.PAID) {
    paymentLine = invoice.payment?.paidAt ? `Status: Paid on ${formatInvoiceDate(invoice.payment.paidAt)}` : 'Status: Paid';
  } else if (payStatus === PAYMENT_STATUSES.REFUNDED) {
    paymentLine = invoice.payment?.refundedAt ? `Status: Refunded on ${formatInvoiceDate(invoice.payment.refundedAt)}` : 'Status: Refunded';
  } else if (payStatus === PAYMENT_STATUSES.REFUND_PENDING) {
    paymentLine = 'Status: Refund pending';
  }

  return { header, paymentLine, isNormalPaid: invStatus === 'issued' && payStatus === PAYMENT_STATUSES.PAID };
}

function formatAddressLines(addr) {
  if (!addr) return [];
  const lines = [];
  if (addr.addressLine1) lines.push(addr.addressLine1);
  if (addr.addressLine2) lines.push(addr.addressLine2);
  if (addr.landmark) lines.push(`Landmark: ${addr.landmark}`);
  const distinctDistrict =
    addr.district && addr.district.trim().toLowerCase() !== String(addr.city || '').trim().toLowerCase()
      ? addr.district
      : null;
  const cityLine = [addr.city, distinctDistrict, addr.state].filter(Boolean).join(', ');
  const postalSuffix = addr.postalCode ? ` - ${addr.postalCode}` : '';
  if (cityLine || postalSuffix) lines.push(`${cityLine}${postalSuffix}`.trim());
  if (addr.country) {
    lines.push(addr.country === 'IN' ? 'India' : addr.country === 'US' ? 'United States' : addr.country);
  }
  return lines;
}

export function renderInvoicePdfBuffer(invoice, options = {}) {
  return new Promise((resolve, reject) => {
    const assetsDir = options.assetsDir || INVOICE_ASSETS_DIR;
    const logoBuffer = readInvoiceAsset('logo.png', assetsDir);
    const signatureBuffer = readInvoiceAsset('signature.png', assetsDir);

    const curr = String(invoice.currency || 'INR').toUpperCase();
    const isIndia = String(invoice.country || 'IN').toUpperCase() === 'IN';
    const isIntraState = invoice.taxRegime === 'gst_intra_state';
    const totalTaxMinor = toMinorUnits(invoice.totals.taxAmount);
    const totalDiscountMinor = toMinorUnits(invoice.totals.discountAmount);
    const shippingMinor = toMinorUnits(invoice.totals.shippingAmount);
    const docTitle = getDocumentTitle(invoice.invoiceType);
    const taxColumnHeader = invoice.taxLabel || (isIndia ? 'GST' : 'Tax');
    const sellerName = invoice.seller.legalName || 'Japaika';
    const { header: headerStatus, paymentLine, isNormalPaid } = getStatusLabels(invoice);

    const doc = new PDFDocument({
      size: 'A4',
      margins: { top: 44, bottom: 32, left: L, right: L },
      bufferPages: true,
      info: {
        Title: invoice.invoiceNumber ? `${invoice.invoiceNumber} — ${sellerName}` : sellerName,
        Author: sellerName,
      },
    });
    const chunks = [];
    doc.on('data', (chunk) => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    const drawRule = (ry, color = C.rule, width = 0.75, x1 = L, x2 = R) => {
      doc.moveTo(x1, ry).lineTo(x2, ry).strokeColor(color).lineWidth(width).stroke();
    };

    // Header (Page 1)
    if (tryDrawImage(doc, logoBuffer, L, 44, { fit: [132, 42] })) {
      doc.font('Helvetica').fontSize(8).fillColor(C.muted).text(sellerName, L, 91, { width: 240 });
    } else {
      doc.font('Helvetica-Bold').fontSize(20).fillColor(C.ink).text(sellerName, L, 48, { width: 250 });
    }
    doc.font('Helvetica-Bold').fontSize(20).fillColor(C.ink).text(docTitle, L, 45, { width: W, align: 'right' });
    doc.font(headerStatus.bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(8.5).fillColor(headerStatus.color).text(headerStatus.text, L, 71, { width: W, align: 'right' });

    let y = 112;
    drawRule(y + 1);
    y += 16;

    // 4-Column Open Metadata Strip
    const metaItems = [
      ['Invoice number', invoice.invoiceNumber || '—', true],
      ['Invoice date', formatInvoiceDate(invoice.issuedAt), false],
      ['Order reference', invoice.orderNumber || '—', false],
      ['Place of supply', invoice.placeOfSupply || '—', false],
    ];
    const metaColW = W / 4;
    metaItems.forEach(([label, val, bold], idx) => {
      const mx = L + idx * metaColW;
      doc.font('Helvetica').fontSize(7.5).fillColor(C.muted).text(label, mx, y, { width: metaColW - 8 });
      doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(9).fillColor(C.ink).text(String(val), mx, y + 11, { width: metaColW - 8 });
    });
    y += 34;
    drawRule(y, C.ruleLight);
    y += 20;

    // Two-Column Open Seller & Buyer Blocks
    const halfW = (W - 36) / 2;
    const drawPartyBlock = (x, title, name, addr, metaLines) => {
      doc.font('Helvetica-Bold').fontSize(8).fillColor(C.muted).text(title, x, y);
      let py = y + 14;
      doc.font('Helvetica-Bold').fontSize(9.5).fillColor(C.ink).text(name, x, py, { width: halfW });
      py = doc.y + 3;
      doc.font('Helvetica').fontSize(8.5).fillColor(C.body);
      for (const line of formatAddressLines(addr)) {
        doc.text(line, x, py, { width: halfW });
        py = doc.y + 1.5;
      }
      if (metaLines.length > 0) {
        py += 4;
        doc.font('Helvetica').fontSize(8).fillColor(C.muted);
        for (const line of metaLines) {
          doc.text(line, x, py, { width: halfW });
          py = doc.y + 1.5;
        }
      }
      return py;
    };

    const sellerMeta = [
      invoice.seller.gstin && `GSTIN: ${invoice.seller.gstin}`,
      invoice.seller.pan && `PAN: ${invoice.seller.pan}`,
      [invoice.seller.email, invoice.seller.phone].filter(Boolean).join('  ·  '),
    ].filter(Boolean);
    const buyerMeta = [invoice.buyer.phone, invoice.buyer.email].filter(Boolean);

    const sellerEndY = drawPartyBlock(L, 'From', sellerName, invoice.seller, sellerMeta);
    const buyerEndY = drawPartyBlock(L + halfW + 36, 'Bill & ship to', invoice.buyer.fullName || 'Customer', invoice.buyer, buyerMeta);
    y = Math.max(sellerEndY, buyerEndY) + 28;

    const cols = [
      { x: L, w: 18, align: 'left', label: '#' },
      { x: L + 20, w: 174, align: 'left', label: 'Description' },
      { x: L + 196, w: 40, align: 'left', label: 'HSN' },
      { x: L + 238, w: 26, align: 'right', label: 'Qty' },
      { x: L + 266, w: 58, align: 'right', label: 'Rate' },
      { x: L + 326, w: 58, align: 'right', label: 'Taxable' },
      { x: L + 386, w: 52, align: 'right', label: taxColumnHeader },
      { x: L + 440, w: 59, align: 'right', label: 'Amount' },
    ];

    const drawTableHeader = (topY) => {
      drawRule(topY, C.ink, 0.9);
      drawRule(topY + 22, C.rule, 0.6);
      doc.font('Helvetica-Bold').fontSize(7.5).fillColor(C.ink);
      for (const col of cols) doc.text(col.label, col.x + 2, topY + 7.5, { width: col.w - 4, align: col.align });
      return topY + 30;
    };

    const startNewPage = (withTableHeader = false) => {
      doc.addPage();
      if (!tryDrawImage(doc, logoBuffer, L, 40, { fit: [82, 24] })) {
        doc.font('Helvetica-Bold').fontSize(11).fillColor(C.ink).text(sellerName, L, 45, { width: 200 });
      }
      doc.font('Helvetica').fontSize(8).fillColor(C.muted).text(`${docTitle}  ·  ${invoice.invoiceNumber || invoice.orderNumber || ''}`, L, 47, { width: W, align: 'right' });
      drawRule(69.75, C.rule, 0.6);
      return withTableHeader ? drawTableHeader(82) : 82;
    };

    // Itemized Table Rows
    y = drawTableHeader(y);
    for (const item of invoice.items) {
      const productName = String(item.productName || 'Item');
      const rawVariantTitle = String(item.variantTitle || '').trim();
      const subText = rawVariantTitle.toLowerCase() === 'default' ? '' : rawVariantTitle;
      const nameH = doc.font('Helvetica-Bold').fontSize(8.5).heightOfString(productName, { width: cols[1].w - 4 });
      const subH = subText ? doc.font('Helvetica').fontSize(7.3).heightOfString(subText, { width: cols[1].w - 4 }) + 1.5 : 0;
      if (y + Math.max(nameH + subH, 20) + 20 > CONTENT_BOTTOM_Y) y = startNewPage(true);

      const startY = y;
      doc.font('Helvetica').fontSize(8.5).fillColor(C.muted).text(String(item.srNo), cols[0].x + 2, startY, { width: cols[0].w - 4 });
      doc.font('Helvetica-Bold').fontSize(8.5).fillColor(C.ink).text(productName, cols[1].x + 2, startY, { width: cols[1].w - 4 });
      let dy = doc.y + 1.5;
      if (subText) {
        doc.font('Helvetica').fontSize(7.3).fillColor(C.muted).text(subText, cols[1].x + 2, dy, { width: cols[1].w - 4 });
        dy = doc.y;
      }

      doc.font('Helvetica').fontSize(8).fillColor(C.body);
      doc.text(item.hsnCode || '—', cols[2].x + 2, startY, { width: cols[2].w - 4 });
      doc.text(String(item.quantity), cols[3].x + 2, startY, { width: cols[3].w - 4, align: 'right' });
      doc.text(formatMoney(item.unitEffectivePrice, curr), cols[4].x + 2, startY, { width: cols[4].w - 4, align: 'right' });
      doc.text(formatMoney(item.taxableValue, curr), cols[5].x + 2, startY, { width: cols[5].w - 4, align: 'right' });

      const hasItemTax = toMinorUnits(item.taxAmount) > 0 || (isIndia && toMinorUnits(item.taxRate) > 0);
      doc.text(hasItemTax ? formatMoney(item.taxAmount, curr) : '0.00', cols[6].x + 2, startY, { width: cols[6].w - 4, align: 'right' });
      if (hasItemTax) {
        doc.font('Helvetica').fontSize(7).fillColor(C.muted).text(`${formatTaxRate(item.taxRate)}%`, cols[6].x + 2, startY + 10, { width: cols[6].w - 4, align: 'right' });
      }
      doc.font('Helvetica-Bold').fontSize(8.5).fillColor(C.ink).text(formatMoney(item.netLineTotal, curr), cols[7].x + 2, startY, { width: cols[7].w - 4, align: 'right' });

      y = Math.max(dy, startY + 20) + 10;
      drawRule(y, C.ruleLight, 0.6);
      y += 10;
    }

    // Build Totals Rows Once (used for both height estimation and rendering)
    const totalRows = [['Subtotal', `${curr} ${formatMoney(invoice.totals.subtotalAmount, curr)}`]];
    if (totalDiscountMinor > 0) {
      const label = invoice.totals.couponCode ? `Discount (${invoice.totals.couponCode})` : 'Discount';
      totalRows.push([label, `-${curr} ${formatMoney(invoice.totals.discountAmount, curr)}`, { valColor: C.paid }]);
    }
    if (isIndia) {
      totalRows.push(['Taxable value', `${curr} ${formatMoney(invoice.totals.taxableAmount, curr)}`]);
      if (isIntraState) {
        totalRows.push(['CGST', `${curr} ${formatMoney(invoice.totals.cgstAmount, curr)}`]);
        totalRows.push(['SGST', `${curr} ${formatMoney(invoice.totals.sgstAmount, curr)}`]);
      } else {
        totalRows.push(['IGST', `${curr} ${formatMoney(invoice.totals.igstAmount, curr)}`]);
      }
    } else if (totalTaxMinor > 0) {
      totalRows.push(['Taxable value', `${curr} ${formatMoney(invoice.totals.taxableAmount, curr)}`]);
      totalRows.push([invoice.taxLabel || 'Tax', `${curr} ${formatMoney(invoice.totals.taxAmount, curr)}`]);
    }
    totalRows.push(['Shipping', shippingMinor === 0 ? 'Free' : `${curr} ${formatMoney(invoice.totals.shippingAmount, curr)}`]);

    // Split Row: Tax Summary / HSN + Amount in Words (Left) & Totals (Right)
    const hsnW = 266;
    const hsnRows = isIndia ? invoice.hsnSummary : [];
    const wordsText = invoice.totals.amountInWords || '';
    const wordsH = wordsText ? doc.font('Helvetica').fontSize(8).heightOfString(wordsText, { width: hsnW }) : 0;
    const leftBlockH =
      (hsnRows.length > 0 ? 35 + hsnRows.length * 13 + 16 : 0) +
      (wordsText ? 11 + wordsH : 0) +
      (invoice.taxRegime === 'export_zero_rated' ? 18 : 0);
    const splitBlockH = Math.max(leftBlockH, totalRows.length * 15 + 32);

    y += 10;
    if (y + splitBlockH > CONTENT_BOTTOM_Y) y = startNewPage(false);

    const splitY = y;
    let hy = splitY;
    if (hsnRows.length > 0) {
      const hsnCols = isIntraState
        ? [
            { x: L, w: 38, align: 'left', label: 'HSN', val: (r) => r.hsnCode },
            { x: L + 38, w: 32, align: 'right', label: 'Rate', val: (r) => `${formatTaxRate(r.taxRate)}%` },
            { x: L + 72, w: 58, align: 'right', label: 'Taxable', val: (r) => formatMoney(r.taxableValue, curr) },
            { x: L + 132, w: 44, align: 'right', label: 'CGST', val: (r) => formatMoney(r.cgstAmount, curr) },
            { x: L + 178, w: 44, align: 'right', label: 'SGST', val: (r) => formatMoney(r.sgstAmount, curr) },
            { x: L + 224, w: 42, align: 'right', label: 'Tax', val: (r) => formatMoney(r.totalTaxAmount, curr) },
          ]
        : [
            { x: L, w: 48, align: 'left', label: 'HSN', val: (r) => r.hsnCode },
            { x: L + 50, w: 36, align: 'right', label: 'Rate', val: (r) => `${formatTaxRate(r.taxRate)}%` },
            { x: L + 90, w: 68, align: 'right', label: 'Taxable', val: (r) => formatMoney(r.taxableValue, curr) },
            { x: L + 162, w: 50, align: 'right', label: 'IGST', val: (r) => formatMoney(r.igstAmount, curr) },
            { x: L + 216, w: 50, align: 'right', label: 'Tax', val: (r) => formatMoney(r.totalTaxAmount, curr) },
          ];

      doc.font('Helvetica-Bold').fontSize(8).fillColor(C.ink).text('Tax summary (HSN)', L, hy);
      hy += 14;
      drawRule(hy, C.rule, 0.7, L, L + hsnW);
      hy += 5;
      doc.font('Helvetica-Bold').fontSize(7).fillColor(C.muted);
      for (const col of hsnCols) doc.text(col.label, col.x, hy, { width: col.w, align: col.align });
      hy += 11;
      drawRule(hy, C.ruleLight, 0.5, L, L + hsnW);
      hy += 5;
      doc.font('Helvetica').fontSize(7.3).fillColor(C.body);
      for (const row of hsnRows) {
        for (const col of hsnCols) doc.text(col.val(row), col.x, hy, { width: col.w, align: col.align });
        hy += 13;
      }
      drawRule(hy, C.ruleLight, 0.5, L, L + hsnW);
      hy += 16;
    }

    if (wordsText) {
      doc.font('Helvetica-Bold').fontSize(7.5).fillColor(C.muted).text('Amount in words', L, hy);
      doc.font('Helvetica').fontSize(8).fillColor(C.ink).text(wordsText, L, hy + 11, { width: hsnW });
      hy = doc.y;
    }
    if (invoice.taxRegime === 'export_zero_rated') {
      hy += 8;
      doc.font('Helvetica').fontSize(7.5).fillColor(C.muted).text('Zero-rated export supply (0% tax).', L, hy, { width: hsnW });
      hy = doc.y;
    }

    // Totals (Right)
    const tx = L + hsnW + 30;
    const tw = R - tx;
    const valColW = 104;
    let ty = splitY;
    const addTotalRow = (label, value, opt = {}) => {
      doc.font(opt.bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(opt.size || 8.3).fillColor(opt.color || C.body).text(label, tx, ty, { width: tw - valColW });
      doc.font(opt.bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(opt.size || 8.3).fillColor(opt.valColor || C.ink).text(value, tx + tw - valColW, ty, { width: valColW, align: 'right' });
      ty += opt.gap || 15;
    };
    for (const [label, value, opt] of totalRows) addTotalRow(label, value, opt);
    ty += 3;
    drawRule(ty, C.ink, 1.1, tx, R);
    ty += 8;
    addTotalRow(isNormalPaid ? 'Total paid' : 'Total amount', `${curr} ${formatMoney(invoice.totals.grandTotalAmount, curr)}`, { bold: true, size: 10.5, color: C.ink, valColor: C.ink, gap: 18 });
    drawRule(ty - 2, C.ink, 0.5, tx, R);
    drawRule(ty + 0.5, C.ink, 0.5, tx, R);

    // Payment Details & Authorized Signature Band
    const paymentLines = [`Method: ${formatPaymentMethod(invoice.payment.method)}`, paymentLine];
    if (invoice.payment.razorpayPaymentId) paymentLines.push(`Transaction ID: ${invoice.payment.razorpayPaymentId}`);
    if (invoice.payment.refundAmount) {
      paymentLines.push(`Refund amount: ${curr} ${formatMoney(invoice.payment.refundAmount, curr)}`);
      if (invoice.payment.razorpayRefundId) paymentLines.push(`Refund ref: ${invoice.payment.razorpayRefundId}`);
    }

    const bottomBandH = Math.max(13 + paymentLines.length * 14, 82);
    y = Math.max(hy, ty) + 46;
    if (y + 18 + bottomBandH > CONTENT_BOTTOM_Y) y = startNewPage(false);

    drawRule(y, C.rule, 0.6);
    y += 18;

    doc.font('Helvetica-Bold').fontSize(8).fillColor(C.ink).text('Payment details', L, y);
    let py = y + 13;
    doc.font('Helvetica').fontSize(8).fillColor(C.body);
    for (const line of paymentLines) {
      doc.text(line, L, py, { width: W - 180 });
      py = doc.y + 3;
    }

    const sigBoxW = 158;
    const sigX = R - sigBoxW;
    doc.font('Helvetica').fontSize(7.5).fillColor(C.muted).text(`For ${sellerName}`, sigX, y, { width: sigBoxW, align: 'center' });
    tryDrawImage(doc, signatureBuffer, sigX + 20, y + 12, { fit: [118, 48], align: 'center' });
    drawRule(y + 63, C.rule, 0.75, sigX + 10, R - 10);
    doc.font('Helvetica-Bold').fontSize(8).fillColor(C.ink).text('Authorized signatory', sigX, y + 68, { width: sigBoxW, align: 'center' });

    // Pinned Footer on Every Page (guard bottom margin so PDFKit never spawns a blank page)
    const range = doc.bufferedPageRange();
    for (let i = 0; i < range.count; i += 1) {
      doc.switchToPage(range.start + i);
      const savedBottom = doc.page.margins.bottom;
      doc.page.margins.bottom = 0;

      drawRule(FOOTER_Y, C.ruleLight, 0.6);
      doc.font('Helvetica').fontSize(7.2).fillColor(C.muted);
      let ny = FOOTER_Y + 10;
      for (const note of invoice.notes) {
        if (ny > A4_HEIGHT - 24) break;
        doc.text(note, L, ny, { width: W - 70 });
        ny = doc.y + 1.5;
      }
      doc.font('Helvetica').fontSize(7.2).fillColor(C.muted).text(`Page ${i + 1} of ${range.count}`, R - 60, FOOTER_Y + 10, { width: 60, align: 'right', lineBreak: false });

      doc.page.margins.bottom = savedBottom;
    }

    doc.end();
  });
}
