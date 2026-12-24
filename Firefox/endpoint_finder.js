// Finds endpoints and parameter names in text that has already been loaded.
// Each source is { source, text, base }: where it came from, its content, and what its paths are relative to.
function findEndpoints({ sources, documents }, stored) {
  const endpoints = collectResults(stored.endpoints, ({ endpoint }) => endpoint.replace(/^https?:\/\//i, ''));
  const params = collectResults(stored.params, ({ param }) => param);

  // Quoted full URLs, rooted paths, and common relative API paths. The length limit
  // keeps embedded data such as base64 images out of the results.
  const pathChar = String.raw`[\w\-.~:/?#[\]@!$&()*+,;=%{}|^]`;
  const endpointRegex = new RegExp('(?<=(["\'`]))(?:' + [
    String.raw`https?://[\w[$]${pathChar}{0,2047}`,
    String.raw`/(?:/?[\w@:$~%.{?#\-]${pathChar}{0,2047})?`,
    String.raw`(?:api|rest|graphql|ajax|rpc|oauth2?|v\d{1,2})/${pathChar}{1,2047}`,
  ].join('|') + String.raw`)(?=\1)`, 'gi');
  const xmlNamespaceRegex = /^http:\/\/www\.w3\.org\//i;
  const isDocument = new Set(documents.map(({ source }) => source));

  for (const { source, text, base } of sources) {
    const baseUrl = new URL(base);
    // JSON often escapes slashes and ampersands inside strings.
    const content = text.replace(/\\\/|\\u0026/g, escape => escape === '\\/' ? '/' : '&');
    for (const [path] of content.matchAll(endpointRegex)) {
      if ((path === '/' && !isDocument.has(source)) || xmlNamespaceRegex.test(path)) continue;
      const url = toAbsoluteUrl(path, baseUrl);
      addUrlParams(url, source);
      if (!/node_modules/.test(url)) endpoints.add({ endpoint: url.replace(/[\/?.]+$/, ''), source });
    }
  }

  for (const { url, fields, source } of documents) {
    fields.forEach(param => params.add({ param, source: `Form field in ${source}` }));
    addUrlParams(url, 'Page address');
  }

  function addUrlParams(url, source) {
    for (const [, name] of url.matchAll(/[?&]([^=&#?]+)(?:=[^&#]*)?/g)) {
      // Skip pieces of template code such as ${key}.
      if (!/[{}()|]/.test(name)) params.add({ param: decodeParam(name), source });
    }
  }

  return { endpoints: endpoints.list(), params: params.list() };
}

// Resolve as the page would. Joining text, unlike new URL(), keeps templates such as ${id} readable.
function toAbsoluteUrl(path, base) {
  if (/^https?:/i.test(path)) return path;
  if (path.startsWith('//')) return base.protocol + path;
  return path.startsWith('/') ? base.origin + path : new URL('.', base).href + path;
}

function decodeParam(name) {
  try {
    return decodeURIComponent(name);
  } catch {
    return name;
  }
}

// Keeps the first result for each key, and fills in the source of results saved before sources were recorded.
function collectResults(stored, keyOf) {
  const results = new Map();
  function add(result) {
    const key = keyOf(result);
    const known = results.get(key);
    if (!known) results.set(key, { ...result });
    else if (!known.source && result.source) known.source = result.source;
  }
  stored.forEach(add);
  return { add, list: () => Array.from(results.values()) };
}
