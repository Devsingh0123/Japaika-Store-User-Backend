import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  formatProductSections,
  hasVisibleProductCategory,
  resolveProductVisibleCategories,
} from '../../services/catalog.service.js';
import { sanitizeCustomerHtml } from '../../utils/html.js';

describe('catalog.service — formatProductSections & shared sanitizeCustomerHtml', () => {
  it('returns an empty array for null, undefined, non-array, or invalid JSON values', () => {
    assert.deepEqual(formatProductSections(null), []);
    assert.deepEqual(formatProductSections(undefined), []);
    assert.deepEqual(formatProductSections('not-json'), []);
    assert.deepEqual(formatProductSections({ heading: 'Oops', content: '<p>x</p>' }), []);
    assert.deepEqual(formatProductSections([]), []);
  });

  it('preserves arbitrary ordered sections without any fixed count cap and sanitizes rich-text HTML', () => {
    const rawSections = Array.from({ length: 30 }, (_, index) => ({
      id: `sec-${index + 1}`,
      heading: `  Section ${index + 1}  `,
      content:
        index === 0
          ? '<p>Natural <strong>Ceylon</strong> stone</p><script>alert(1)</script><a href="javascript:alert(2)" onclick="evil()">Info</a>'
          : `<p>Details for section ${index + 1}</p>`,
    }));

    const formatted = formatProductSections(JSON.stringify(rawSections));

    assert.equal(formatted.length, 30);
    assert.equal(formatted[0].id, 'sec-1');
    assert.equal(formatted[0].heading, 'Section 1');
    assert.equal(formatted[0].content.includes('<script>'), false);
    assert.equal(formatted[0].content.includes('onclick'), false);
    assert.equal(formatted[0].content.includes('javascript:'), false);
    assert.ok(formatted[0].content.includes('<strong>Ceylon</strong>'));
    assert.equal(formatted[29].id, 'sec-30');
    assert.equal(formatted[29].heading, 'Section 30');
  });

  it('skips malformed or empty sections and guarantees unique fallback IDs', () => {
    const formatted = formatProductSections([
      null,
      'invalid',
      { heading: '   ', content: '<p>Missing heading</p>' },
      { heading: 'Only Script', content: '<script>alert(1)</script>' },
      { heading: 'Overview', content: '<p>First valid section</p>' },
      { id: 'dup', heading: 'Care', content: '<p>Second valid section</p>' },
      { id: 'dup', heading: 'Sourcing', content: '<p>Third valid section</p>' },
    ]);

    assert.deepEqual(formatted, [
      { id: 'section-5', heading: 'Overview', content: '<p>First valid section</p>' },
      { id: 'dup', heading: 'Care', content: '<p>Second valid section</p>' },
      { id: 'dup-7', heading: 'Sourcing', content: '<p>Third valid section</p>' },
    ]);
  });

  it('keeps sanitizeCustomerHtml safe for embedded product/FAQ/legal HTML', () => {
    const cleaned = sanitizeCustomerHtml(
      '<h3>Care</h3><p onmouseover="x()">Clean gently</p><iframe src="https://evil.test"></iframe>'
    );
    assert.equal(cleaned, '<h3>Care</h3><p>Clean gently</p>');
  });

  it('resolves visible product categories, honors primary flag, and falls back when primary is inactive', () => {
    const rootGem = { id: 'cat-root', parentId: null, name: 'Gemstones', slug: 'gemstones', sortOrder: 1 };
    const subSapphire = {
      id: 'cat-sub',
      parentId: 'cat-root',
      name: 'Yellow Sapphire',
      slug: 'yellow-sapphire',
      sortOrder: 1,
    };
    const rootBracelets = {
      id: 'cat-bracelets',
      parentId: null,
      name: 'Bracelets',
      slug: 'bracelets',
      sortOrder: 2,
    };

    const rootMap = new Map([
      [rootGem.id, rootGem],
      [rootBracelets.id, rootBracelets],
    ]);
    const visibleById = new Map([
      [rootGem.id, rootGem],
      [subSapphire.id, subSapphire],
      [rootBracelets.id, rootBracelets],
    ]);

    // Primary category is active
    const activePrimary = resolveProductVisibleCategories(
      [
        { categoryId: rootBracelets.id, isPrimary: false },
        { categoryId: subSapphire.id, isPrimary: true },
        { categoryId: 'cat-inactive', isPrimary: false },
      ],
      visibleById,
      rootMap
    );
    assert.equal(activePrimary.category.id, subSapphire.id);
    assert.equal(activePrimary.category.parent.id, rootGem.id);
    assert.deepEqual(
      activePrimary.categories.map((c) => ({ id: c.id, isPrimary: c.isPrimary })),
      [
        { id: subSapphire.id, isPrimary: true },
        { id: rootBracelets.id, isPrimary: false },
      ]
    );

    // Primary category is inactive -> falls back cleanly to first active category by sortOrder/name
    const fallbackPrimary = resolveProductVisibleCategories(
      [
        { categoryId: 'cat-inactive', isPrimary: true },
        { categoryId: rootBracelets.id, isPrimary: false },
        { categoryId: rootGem.id, isPrimary: false },
      ],
      visibleById,
      rootMap
    );
    assert.equal(fallbackPrimary.category.id, rootGem.id);
    assert.deepEqual(
      fallbackPrimary.categories.map((c) => ({ id: c.id, isPrimary: c.isPrimary })),
      [
        { id: rootGem.id, isPrimary: true },
        { id: rootBracelets.id, isPrimary: false },
      ]
    );

    // Visibility helper
    assert.equal(
      hasVisibleProductCategory(
        { categoryLinks: [{ categoryId: 'cat-inactive' }, { categoryId: rootBracelets.id }] },
        visibleById
      ),
      true
    );
    assert.equal(
      hasVisibleProductCategory({ categoryLinks: [{ categoryId: 'cat-inactive' }] }, visibleById),
      false
    );
    assert.equal(hasVisibleProductCategory({ categoryLinks: [] }, visibleById), false);
  });
});
