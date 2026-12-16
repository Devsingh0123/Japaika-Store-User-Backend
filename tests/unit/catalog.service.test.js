import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { formatProductSections } from '../../services/catalog.service.js';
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
});
