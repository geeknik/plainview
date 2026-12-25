// Prepares loaded text for searching. Both finders use the result, so nothing here may remove information.

const ENCODED_LIMIT = 5 * 1024 * 1024;

// Code often holds other code or JSON inside a string, where quotes and slashes are written as
// \" \/ \u002F \x2F or &quot; and would hide what they surround.
function readableText(text) {
  const plain = decodeEscapes(text);
  return [plain, ...decodeEmbedded(plain)].join('\n');
}

function decodeEscapes(text) {
  return text.replace(/\\{1,8}(?:(["'`\/])|u00([2-7][0-9a-f])|x([2-7][0-9a-f]))|&(?:(quot|apos|amp)|#0{0,3}(34|38|39|47)|#x0{0,3}(22|26|27|2f));/gi,
    (_, character, unicode, hex, name, decimal, entity) => {
      if (character) return character;
      if (name) return { quot: '"', apos: "'", amp: '&' }[name.toLowerCase()];
      return String.fromCharCode(decimal ? Number(decimal) : parseInt(unicode || hex || entity, 16));
    });
}

// Quoted Base64 that starts like a web address or JSON, and anything passed to atob().
function decodeEmbedded(text) {
  const decoded = [];
  let left = ENCODED_LIMIT;
  for (const [, , argument, , value] of text.matchAll(/\batob\(\s{0,5}(["'`])([\w+\/\-]{8,}={0,2})\1|(["'`])((?:aHR0c|d3M6|d3Nz|eyJ|eyAi|ewog|ew0K|W3si|WyJ)[\w+\/\-]{12,}={0,2})\3/g)) {
    const encoded = argument || value;
    left -= encoded.length;
    if (left < 0) break;
    try {
      const plain = atob(encoded.replace(/-/g, '+').replace(/_/g, '/'));
      // Quotes let a bare address be found like any other string.
      if (!/[\x00-\x08\x0e-\x1f]/.test(plain)) decoded.push(`"${decodeEscapes(plain)}"`);
    } catch {
      // Not Base64 after all.
    }
  }
  return decoded;
}
