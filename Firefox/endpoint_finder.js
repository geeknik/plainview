// Finds endpoints and parameter names in text that has already been loaded.
// Each source is { source, url, text, base }: its label, its address, its content, and what its paths are relative to.
// Results are marked `external` when they come from another site's file, and `uncertain` when such a file
// names a path without its host: the browser would use this page's host, but the script may add its own.
function findEndpoints({ sources, documents }, stored) {
  // Versions before 2.0.1 saved code pieces as endpoints.
  const known = stored.endpoints.filter(({ endpoint }) =>
    !isCodeFragment(endpoint) && !isCodeFragment(endpoint.replace(/^https?:\/\/[^/]+(?=\/)/i, '')));
  const endpoints = collectResults(known, ({ endpoint }) => endpoint.replace(/^https?:\/\//i, ''));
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
  const pageSite = siteOf(documents[0].url);
  const isDocument = new Set(documents.map(({ source }) => source));

  for (const { source, url: sourceUrl, text, base } of sources) {
    const baseUrl = new URL(base);
    const external = siteOf(sourceUrl) !== pageSite;
    const foreign = siteOf(sourceUrl) !== siteOf(base);
    // JSON often escapes slashes and ampersands inside strings.
    const content = text.replace(/\\\/|\\u0026/g, escape => escape === '\\/' ? '/' : '&');
    for (const [path] of content.matchAll(endpointRegex)) {
      if ((path === '/' && !isDocument.has(source)) || xmlNamespaceRegex.test(path) || isCodeFragment(path)) continue;
      const url = toAbsoluteUrl(path, baseUrl);
      addUrlParams(url, source, external);
      if (!/node_modules/.test(url)) {
        const uncertain = foreign && !/^(?:https?:)?\/\//i.test(path);
        endpoints.add({ endpoint: url.replace(/[\/?.]+$/, ''), source, external, ...(uncertain && { uncertain }) });
      }
    }
  }

  for (const { url, base, fields, source } of documents) {
    const external = siteOf(/^https?:/i.test(url) ? url : base) !== pageSite;
    fields.forEach(param => params.add({ param, source: `Form field in ${source}`, external }));
    addUrlParams(url, 'Page address', external);
  }

  function addUrlParams(url, source, external) {
    for (const [, name] of url.matchAll(/[?&]([^=&#?]+)(?:=[^&#]*)?/g)) {
      // Skip pieces of template code such as ${key}.
      if (!/[{}()|]/.test(name)) params.add({ param: decodeParam(name), source, external });
    }
  }

  return { endpoints: endpoints.list(), params: params.list() };
}

// Minified code quotes pieces that only look like paths: "/g," from a regular expression,
// or "/$1" and "/${id}", which say nothing without their values.
function isCodeFragment(path) {
  if (/^\/[dgimsuvy]+[,;)]$/.test(path)) return true;
  return path.includes('$') && !/[A-Za-z0-9]/.test(path.replace(/^https?:/i, '').replace(/\$\{[^{}]*\}|\$\w*/g, ''));
}

// Returns the registered domain, such as mapbox.com. Firefox gives extensions no public suffix list,
// so country domains such as co.uk are recognised by their short second part.
function siteOf(address) {
  const host = new URL(address).hostname;
  if (host.startsWith('[') || /^[\d.]+$/.test(host)) return host;
  const labels = host.split('.');
  const isCountrySuffix = /^(?:com?|org|net|gov|edu|ac)\.[a-z]{2}$/.test(labels.slice(-2).join('.'));
  return labels.slice(isCountrySuffix ? -3 : -2).join('.');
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

// Keeps one result for each key: from the site's own files if possible, then with a certain host,
// then from the page or an original file, which is easier to read than a script.
// Results saved by versions that did not record `external` are always refreshed.
function collectResults(stored, keyOf) {
  const results = new Map();
  const rank = ({ source, external, uncertain }) => {
    if (external === undefined) return 3;
    return Number(external) + Number(Boolean(uncertain)) + (/^https?:/.test(source) ? 0.5 : 0);
  };
  function add(result) {
    const key = keyOf(result);
    const known = results.get(key);
    if (!known || rank(result) < rank(known)) results.set(key, { ...result });
  }
  stored.forEach(add);
  return { add, list: () => Array.from(results.values()) };
}
