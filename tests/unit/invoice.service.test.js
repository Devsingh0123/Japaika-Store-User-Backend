import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  getIndianFinancialYear,
  amountToWords,
  sanitizeInvoiceFilename,
  buildInvoiceData,
  renderInvoicePdfBuffer,
} from '../../services/invoice.service.js';
import { extractMarketTax } from '../../services/catalog.service.js';
import { allocateOrderDiscountMinor } from '../../services/coupon.service.js';

describe('invoice.service unit tests', () => {
  it('computes Indian Financial Year accurately across March 31 / April 1 IST boundary', () => {
    // 2026-11-27 UTC -> FY 26-27
    assert.equal(getIndianFinancialYear(new Date('2026-11-27T10:00:00.000Z')), '26-27');
    // 2027-03-31 18:00:00 UTC = 2027-03-31 23:30:00 IST -> still FY 26-27
    assert.equal(getIndianFinancialYear(new Date('2027-03-31T18:00:00.000Z')), '26-27');
    // 2027-03-31 19:00:00 UTC = 2027-04-01 00:30:00 IST -> new FY 27-28
    assert.equal(getIndianFinancialYear(new Date('2027-03-31T19:00:00.000Z')), '27-28');
  });

  it('converts INR and USD minor unit amounts into words cleanly', () => {
    assert.equal(
      amountToWords(1620000, 'INR'),
      'Indian Rupees Sixteen Thousand Two Hundred Only'
    );
    assert.equal(
      amountToWords(125050, 'INR'),
      'Indian Rupees One Thousand Two Hundred Fifty and Fifty Paise Only'
    );
    assert.equal(
      amountToWords(12345600, 'INR'),
      'Indian Rupees One Lakh Twenty Three Thousand Four Hundred Fifty Six Only'
    );
    assert.equal(amountToWords(9500, 'USD'), 'US Dollars Ninety Five Only');
    assert.equal(amountToWords(101, 'USD'), 'US Dollar One and One Cent Only');
  });

  it('sanitizes independent sequential invoice numbers into safe PDF filenames', () => {
    assert.equal(sanitizeInvoiceFilename('JPK/26-27/00001'), 'JPK-26-27-00001.pdf');
    assert.equal(sanitizeInvoiceFilename('JPK/27-28/00142'), 'JPK-27-28-00142.pdf');
  });

  it('builds an IN intra-state GST Tax Invoice with CGST/SGST split, proportional coupon discount, and HSN summary', async () => {
    const order = {
      orderNumber: 'JPK-20261127-AA11BB',
      invoiceNumber: 'JPK/26-27/00001',
      invoiceIssuedAt: new Date('2026-11-27T10:15:00.000Z'),
      created_at: new Date('2026-11-27T10:10:00.000Z'),
      status: 'confirmed',
      country: 'IN',
      currency: 'INR',
      paymentMethod: 'razorpay',
      paymentStatus: 'paid',
      razorpayOrderId: 'order_test_1',
      razorpayPaymentId: 'pay_test_1',
      paidAt: new Date('2026-11-27T10:15:00.000Z'),
      subtotalAmount: '2000.00',
      discountAmount: '200.00',
      shippingAmount: '0.00',
      taxAmount: '69.74',
      grandTotalAmount: '1800.00',
      couponCode: 'FEST10',
      shippingAddress: {
        fullName: 'Ananya Sharma',
        phone: '+919876543210',
        addressLine1: 'Flat 402, Lotus Residency',
        city: 'Bengaluru',
        district: 'Bengaluru Urban',
        state: 'Karnataka',
        postalCode: '560038',
        country: 'IN',
      },
      user: { email: 'ananya@example.com' },
      items: [
        {
          productName: 'Yellow Sapphire',
          variantTitle: '5 Ratti',
          sku: 'PUKH-5R',
          hsnCode: '7103',
          taxLabel: 'GST',
          taxRate: '3.00',
          quantity: 1,
          unitPrice: '1200.00',
          unitEffectivePrice: '1200.00',
          lineTotal: '1200.00',
          taxAmount: '31.46',
        },
        {
          productName: 'Tulsi Mala',
          variantTitle: '108 Beads',
          sku: 'TULSI-108',
          hsnCode: '7117',
          taxLabel: 'GST',
          taxRate: '5.00',
          quantity: 1,
          unitPrice: '800.00',
          unitEffectivePrice: '800.00',
          lineTotal: '800.00',
          taxAmount: '34.29', // Odd paise to verify cgst + sgst === taxAmount
        },
      ],
    };

    const seller = {
      legalName: 'Japaika Spiritual Pvt Ltd',
      gstin: '29ABCDE1234F1Z5',
      addressLine1: '100 MG Road',
      city: 'Bengaluru',
      state: 'Karnataka',
      postalCode: '560001',
      country: 'IN',
      email: 'support@japaika.com',
      phone: '+918012345678',
    };

    const invoice = buildInvoiceData(order, seller);

    assert.equal(invoice.invoiceNumber, 'JPK/26-27/00001');
    assert.notEqual(invoice.invoiceNumber, invoice.orderNumber);
    assert.equal(invoice.invoiceType, 'TAX_INVOICE');
    assert.equal(invoice.taxRegime, 'gst_intra_state');
    assert.equal(invoice.hsnSummary.length, 2);

    // Verify odd-paise split on item 2: 34.29 -> CGST 17.14 + SGST 17.15 = 34.29
    assert.equal(invoice.items[1].cgstAmount, '17.14');
    assert.equal(invoice.items[1].sgstAmount, '17.15');
    assert.equal(invoice.items[1].igstAmount, '0.00');
    assert.equal(invoice.items[0].discountAmount, '120.00');
    assert.equal(invoice.items[1].discountAmount, '80.00');
    assert.equal(invoice.totals.discountAmount, '200.00');
    assert.equal(invoice.totals.igstAmount, '0.00');

    // Render A4 PDF and verify valid PDF header
    const pdfBuf = await renderInvoicePdfBuffer(invoice);
    assert.ok(Buffer.isBuffer(pdfBuf));
    assert.ok(pdfBuf.length > 1000);
    assert.equal(pdfBuf.subarray(0, 5).toString('ascii'), '%PDF-');
  });

  it('builds an IN inter-state IGST invoice and a US zero-rated Export Invoice + PDF', async () => {
    const interStateOrder = {
      orderNumber: 'JPK-20261127-CC22DD',
      invoiceNumber: 'JPK/26-27/00002',
      status: 'confirmed',
      country: 'IN',
      currency: 'INR',
      paymentMethod: 'razorpay',
      paymentStatus: 'paid',
      paidAt: new Date('2026-11-27T11:00:00.000Z'),
      subtotalAmount: '1000.00',
      discountAmount: '0.00',
      shippingAmount: '0.00',
      taxAmount: '29.13',
      grandTotalAmount: '1000.00',
      shippingAddress: { fullName: 'Rajesh', state: 'Maharashtra', country: 'IN' },
      items: [
        {
          productName: 'Rudraksha',
          sku: 'RUD-5M',
          hsnCode: '7117',
          taxLabel: 'GST',
          taxRate: '3.00',
          quantity: 1,
          unitPrice: '1000.00',
          unitEffectivePrice: '1000.00',
          lineTotal: '1000.00',
          taxAmount: '29.13',
        },
      ],
    };

    const interInvoice = buildInvoiceData(interStateOrder, {
      legalName: 'Japaika',
      gstin: null,
      state: 'Karnataka',
      country: 'IN',
    });
    assert.equal(interInvoice.invoiceType, 'BILL_OF_SUPPLY');
    assert.equal(interInvoice.taxRegime, 'gst_inter_state');
    assert.equal(interInvoice.totals.igstAmount, '29.13');
    assert.equal(interInvoice.totals.cgstAmount, '0.00');
    assert.equal(interInvoice.totals.sgstAmount, '0.00');

    const usOrder = {
      orderNumber: 'JPK-20261127-EE33FF',
      invoiceNumber: 'JPK/26-27/00003',
      status: 'confirmed',
      country: 'US',
      currency: 'USD',
      paymentMethod: 'razorpay',
      paymentStatus: 'paid',
      paidAt: new Date('2026-11-27T12:00:00.000Z'),
      subtotalAmount: '80.00',
      discountAmount: '0.00',
      shippingAmount: '15.00',
      taxAmount: '0.00',
      grandTotalAmount: '95.00',
      shippingAddress: {
        fullName: 'Ananya Sharma',
        city: 'San Francisco',
        state: 'California',
        postalCode: '94107',
        country: 'US',
      },
      items: [
        {
          productName: 'Tulsi Mala',
          sku: 'TULSI-1',
          taxLabel: 'Tax',
          taxRate: '0.00',
          quantity: 2,
          unitPrice: '40.00',
          unitEffectivePrice: '40.00',
          lineTotal: '80.00',
          taxAmount: '0.00',
        },
      ],
    };

    const usInvoice = buildInvoiceData(usOrder);
    assert.equal(usInvoice.invoiceType, 'EXPORT_INVOICE');
    assert.equal(usInvoice.taxRegime, 'export_zero_rated');
    assert.equal(usInvoice.taxInclusive, true);
    assert.equal(usInvoice.taxLabel, 'Tax');
    assert.equal(usInvoice.hsnSummary.length, 0);
    assert.equal(usInvoice.totals.taxAmount, '0.00');
    assert.equal(usInvoice.totals.grandTotalAmount, '95.00');
    assert.equal(usInvoice.totals.amountInWords, 'US Dollars Ninety Five Only');

    const usPdf = await renderInvoicePdfBuffer(usInvoice);
    assert.equal(usPdf.subarray(0, 5).toString('ascii'), '%PDF-');

    const usTaxedOrder = {
      ...usOrder,
      orderNumber: 'JPK-20261127-GG44HH',
      invoiceNumber: 'JPK/26-27/00004',
      taxAmount: '5.93',
      items: [
        {
          productName: 'Tulsi Mala',
          sku: 'TULSI-1',
          taxLabel: 'Sales Tax',
          taxRate: '8.00',
          quantity: 2,
          unitPrice: '40.00',
          unitEffectivePrice: '40.00',
          lineTotal: '80.00',
          taxAmount: '5.93',
        },
      ],
    };

    const usTaxedInvoice = buildInvoiceData(usTaxedOrder);
    assert.equal(usTaxedInvoice.invoiceType, 'TAX_INVOICE');
    assert.equal(usTaxedInvoice.taxRegime, 'country_tax_inclusive');
    assert.equal(usTaxedInvoice.taxInclusive, true);
    assert.equal(usTaxedInvoice.taxLabel, 'Sales Tax');
    assert.equal(usTaxedInvoice.hsnSummary.length, 0);
    assert.equal(usTaxedInvoice.items[0].taxLabel, 'Sales Tax');
    assert.equal(usTaxedInvoice.items[0].taxRate, '8.00');
    assert.equal(usTaxedInvoice.items[0].taxAmount, '5.93');
    assert.equal(usTaxedInvoice.totals.taxableAmount, '74.07');
    assert.equal(usTaxedInvoice.totals.taxAmount, '5.93');

    const usTaxedPdf = await renderInvoicePdfBuffer(usTaxedInvoice);
    assert.equal(usTaxedPdf.subarray(0, 5).toString('ascii'), '%PDF-');

    // Mixed-label non-IN order falls back to generic order-level 'Tax' while preserving item-level labels
    const mixedLabelOrder = {
      ...usTaxedOrder,
      orderNumber: 'JPK-20261127-HH55II',
      invoiceNumber: 'JPK/26-27/00005',
      subtotalAmount: '100.00',
      taxAmount: '8.72',
      grandTotalAmount: '115.00',
      items: [
        {
          productName: 'Item A',
          sku: 'ITEM-A',
          taxLabel: 'Sales Tax',
          taxRate: '8.00',
          quantity: 1,
          unitPrice: '50.00',
          unitEffectivePrice: '50.00',
          lineTotal: '50.00',
          taxAmount: '3.70',
        },
        {
          productName: 'Item B',
          sku: 'ITEM-B',
          taxLabel: 'VAT',
          taxRate: '11.15',
          quantity: 1,
          unitPrice: '50.00',
          unitEffectivePrice: '50.00',
          lineTotal: '50.00',
          taxAmount: '5.02',
        },
      ],
    };
    const mixedInvoice = buildInvoiceData(mixedLabelOrder);
    assert.equal(mixedInvoice.taxRegime, 'country_tax_inclusive');
    assert.equal(mixedInvoice.taxLabel, 'Tax');
    assert.equal(mixedInvoice.items[0].taxLabel, 'Sales Tax');
    assert.equal(mixedInvoice.items[1].taxLabel, 'VAT');
  });

  it('safely extracts country tax rules and allocates order discounts without rounding drift', () => {
    // Missing, null, lowercase, malformed, boolean, negative, and >100 rates
    assert.deepEqual(extractMarketTax(null, { country: 'IN' }), {
      country: 'IN',
      label: 'GST',
      rate: 0,
      taxInclusive: true,
    });
    assert.deepEqual(extractMarketTax({}, { country: 'US' }), {
      country: 'US',
      label: 'Tax',
      rate: 0,
      taxInclusive: true,
    });
    assert.deepEqual(
      extractMarketTax({ in: { label: '  GST  ', rate: '3.256' } }, { country: 'IN' }),
      { country: 'IN', label: 'GST', rate: 3.26, taxInclusive: true }
    );
    assert.deepEqual(
      extractMarketTax({ US: { label: '   ', rate: true } }, { country: 'US' }),
      { country: 'US', label: 'Tax', rate: 0, taxInclusive: true }
    );
    assert.deepEqual(
      extractMarketTax({ US: { label: 'Sales Tax', rate: 150 } }, { country: 'US' }),
      { country: 'US', label: 'Sales Tax', rate: 0, taxInclusive: true }
    );
    assert.deepEqual(
      extractMarketTax({ US: { label: 'Sales Tax', rate: -5 } }, { country: 'US' }),
      { country: 'US', label: 'Sales Tax', rate: 0, taxInclusive: true }
    );

    // 3 equal 1000-minor-unit items sharing 100 minor units of discount -> [33, 33, 34] (sum === 100)
    const allocated = allocateOrderDiscountMinor([1000, 1000, 1000], 100);
    assert.deepEqual(allocated, [33, 33, 34]);
    assert.equal(
      allocated.reduce((a, b) => a + b, 0),
      100
    );
  });

  it('renders Swiss Minimal PDFs for inter-state IGST, refunded/cancelled, COD, missing assets, and multi-page orders', async () => {
    const baseSeller = {
      legalName: 'Japaika Wellness Pvt. Ltd.',
      gstin: '08AABCJ1234F1Z5',
      pan: 'AABCJ1234F',
      addressLine1: '104 Heritage Tower',
      city: 'Jaipur',
      district: 'Jaipur', // Duplicate district should not break rendering
      state: 'Rajasthan',
      postalCode: '302003',
      country: 'IN',
      email: 'billing@japaika.com',
      phone: null,
    };

    const countPdfPages = (buf) => (buf.toString('latin1').match(/\/Type\s*\/Page\b/g) || []).length;

    // 1. Inter-state IGST with non-zero shipping & no coupon discount
    const igstInvoice = buildInvoiceData(
      {
        orderNumber: 'JPK-20261218-IGST01',
        invoiceNumber: 'JPK/26-27/00101',
        status: 'confirmed',
        country: 'IN',
        currency: 'INR',
        paymentMethod: 'razorpay',
        paymentStatus: 'paid',
        razorpayPaymentId: 'pay_igst_001',
        paidAt: new Date('2026-12-18T19:00:00.000Z'), // 00:30 IST next day
        subtotalAmount: '5000.00',
        discountAmount: '0.00',
        shippingAmount: '150.00',
        taxAmount: '145.63',
        grandTotalAmount: '5150.00',
        shippingAddress: {
          fullName: 'Rohan Mehta',
          city: 'Mumbai',
          district: 'Mumbai',
          state: 'Maharashtra',
          postalCode: '400001',
          country: 'IN',
        },
        items: [
          {
            productName: 'Blue Sapphire (Neelam)',
            variantTitle: '4 Ratti',
            sku: 'NEEL-4R',
            hsnCode: '7103',
            taxLabel: 'GST',
            taxRate: '3.00',
            quantity: 1,
            unitPrice: '5000.00',
            unitEffectivePrice: '5000.00',
            lineTotal: '5000.00',
            taxAmount: '145.63',
          },
        ],
      },
      baseSeller
    );

    const igstPdf = await renderInvoicePdfBuffer(igstInvoice);
    assert.equal(igstPdf.subarray(0, 5).toString('ascii'), '%PDF-');
    assert.equal(countPdfPages(igstPdf), 1);

    // 2. Cancelled & refunded invoice + COD null payment ID
    const refundedInvoice = buildInvoiceData(
      {
        orderNumber: 'JPK-20261218-RFND01',
        invoiceNumber: 'JPK/26-27/00102',
        status: 'cancelled',
        country: 'IN',
        currency: 'INR',
        paymentMethod: 'razorpay',
        paymentStatus: 'refunded',
        razorpayPaymentId: 'pay_rfnd_001',
        paidAt: new Date('2026-12-18T08:00:00.000Z'),
        refundAmount: '5000.00',
        razorpayRefundId: 'rfnd_test_001',
        refundedAt: new Date('2026-12-18T12:00:00.000Z'),
        subtotalAmount: '5000.00',
        discountAmount: '0.00',
        shippingAmount: '0.00',
        taxAmount: '145.63',
        grandTotalAmount: '5000.00',
        shippingAddress: { fullName: 'Meera Nair', state: 'Rajasthan', country: 'IN' },
        items: igstInvoice.items.map((item) => ({
          ...item,
          lineTotal: item.grossLineTotal,
        })),
      },
      baseSeller
    );
    const refundedPdf = await renderInvoicePdfBuffer(refundedInvoice);
    assert.equal(refundedPdf.subarray(0, 5).toString('ascii'), '%PDF-');
    assert.equal(countPdfPages(refundedPdf), 1);

    const codInvoice = buildInvoiceData(
      {
        orderNumber: 'JPK-20261218-COD001',
        invoiceNumber: 'JPK/26-27/00103',
        status: 'confirmed',
        country: 'IN',
        currency: 'INR',
        paymentMethod: 'cod',
        paymentStatus: 'pending',
        paidAt: null,
        razorpayPaymentId: null,
        subtotalAmount: '1000.00',
        discountAmount: '0.00',
        shippingAmount: '0.00',
        taxAmount: '29.13',
        grandTotalAmount: '1000.00',
        shippingAddress: { fullName: 'Amit Verma', state: 'Rajasthan', country: 'IN' },
        items: [
          {
            productName: 'Rudraksha Bracelet',
            sku: 'RUD-BR',
            hsnCode: '7117',
            taxLabel: 'GST',
            taxRate: '3.00',
            quantity: 1,
            unitPrice: '1000.00',
            unitEffectivePrice: '1000.00',
            lineTotal: '1000.00',
            taxAmount: '29.13',
          },
        ],
      },
      baseSeller
    );
    // Missing assets directory must degrade gracefully without throwing
    const codNoAssetsPdf = await renderInvoicePdfBuffer(codInvoice, {
      assetsDir: '/nonexistent-japaika-invoice-assets',
    });
    assert.equal(codNoAssetsPdf.subarray(0, 5).toString('ascii'), '%PDF-');
    assert.equal(countPdfPages(codNoAssetsPdf), 1);

    // 3. Multi-page invoice (22 line items) must paginate cleanly with no spurious blank pages
    const manyItems = Array.from({ length: 22 }, (_, i) => ({
      productName: `Certified Natural Gemstone Item #${i + 1}`,
      variantTitle: `Variant ${i + 1} · Unheated`,
      sku: `JPK-GEM-${String(i + 1).padStart(3, '0')}`,
      hsnCode: i % 2 === 0 ? '7103' : '7117',
      taxLabel: 'GST',
      taxRate: i % 2 === 0 ? '3.00' : '5.00',
      quantity: 1,
      unitPrice: '1000.00',
      unitEffectivePrice: '1000.00',
      lineTotal: '1000.00',
      taxAmount: i % 2 === 0 ? '29.13' : '47.62',
    }));

    const multiPageInvoice = buildInvoiceData(
      {
        orderNumber: 'JPK-20261218-MULTI1',
        invoiceNumber: 'JPK/26-27/00104',
        status: 'confirmed',
        country: 'IN',
        currency: 'INR',
        paymentMethod: 'razorpay',
        paymentStatus: 'paid',
        razorpayPaymentId: 'pay_multi_001',
        paidAt: new Date('2026-12-18T10:00:00.000Z'),
        subtotalAmount: '22000.00',
        discountAmount: '0.00',
        shippingAmount: '0.00',
        taxAmount: '844.25',
        grandTotalAmount: '22000.00',
        shippingAddress: {
          fullName: 'Ananya Sharma',
          addressLine1: 'Flat 402, Lotus Residency',
          city: 'Jaipur',
          state: 'Rajasthan',
          postalCode: '302001',
          country: 'IN',
        },
        items: manyItems,
      },
      baseSeller
    );

    const multiPagePdf = await renderInvoicePdfBuffer(multiPageInvoice);
    assert.equal(multiPagePdf.subarray(0, 5).toString('ascii'), '%PDF-');
    assert.equal(countPdfPages(multiPagePdf), 3);
  });
});
