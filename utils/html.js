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
