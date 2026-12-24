(async function () {

  let paramNames = new Set;
  let pathResults = new Set;

  const { sources, unread } = await globalThis.plainviewPage;

  // Quoted full URLs, rooted paths, and common relative API paths. The length limit
  // keeps embedded data such as base64 images out of the results.
  const pathChar = String.raw`[\w\-.~:/?#[\]@!$&()*+,;=%{}|^]`;
  const endpointRegex = new RegExp('(?<=(["\'`]))(?:' + [
    String.raw`https?://[\w[$]${pathChar}{0,2047}`,
    String.raw`/(?:/?[\w@:$~%.{?#\-]${pathChar}{0,2047})?`,
    String.raw`(?:api|rest|graphql|ajax|rpc|oauth2?|v\d{1,2})/${pathChar}{1,2047}`,
  ].join('|') + String.raw`)(?=\1)`, 'gi');
  const xmlNamespaceRegex = /^http:\/\/www\.w3\.org\//i;

  const baseUrl = extractDomain(window.location.origin)
  const nodeModulesRegex = /node_modules/;

  await getDomainData(baseUrl);
  const knownEndpoints = new Set(Array.from(pathResults, result => removeHttpOrHttps(result.endpoint)));

  function addPath(path, source) {
    let absoluteUrl = toAbsoluteUrl(path);
    getUrlParams(absoluteUrl)
    absoluteUrl = deleteTrailingSlashes(absoluteUrl)
    const key = removeHttpOrHttps(absoluteUrl);
    if (!nodeModulesRegex.test(absoluteUrl) && !knownEndpoints.has(key)) {
      knownEndpoints.add(key);
      pathResults.add({ endpoint: absoluteUrl, source: source });
    }
  }

  // Resolve as the page would. Joining text, unlike new URL(), keeps templates such as ${id} readable.
  function toAbsoluteUrl(path) {
    if (/^https?:/i.test(path)) return path;
    const base = new URL(document.baseURI);
    if (path.startsWith('//')) return base.protocol + path;
    return path.startsWith('/') ? base.origin + path : new URL('.', base).href + path;
  }

  function removeHttpOrHttps(inputString) {
    return inputString.replace(/^https?:\/\//i, "");
  }

  for (const { source, text } of sources) {
    // JSON often escapes slashes and ampersands inside strings.
    const content = text.replace(/\\\/|\\u0026/g, escape => escape === '\\/' ? '/' : '&');
    for (const [path] of content.matchAll(endpointRegex)) {
      if ((source === 'HTML' || path !== '/') && !xmlNamespaceRegex.test(path)) addPath(path, source);
    }
  }

  for (const field of document.querySelectorAll('input, select, textarea, button')) {
    const name = field.getAttribute('name');
    if (name && field.type !== 'submit') paramNames.add(name);
  }

  function getUrlParams(url) {
    for (const [, name] of url.matchAll(/[?&]([^=&#?]+)(?:=[^&#]*)?/g)) {
      // Skip pieces of template code such as ${key}.
      if (!/[{}()|]/.test(name)) paramNames.add(decodeParam(name));
    }
  }

  function decodeParam(name) {
    try {
      return decodeURIComponent(name);
    } catch {
      return name;
    }
  }

  async function getDomainData(domain) {
    try {
      let result = await browser.storage.local.get(domain);
      pathResults = new Set(result[domain]?.endpoints || []);
      paramNames = new Set(result[domain]?.params || []);
    } catch (error) {
      console.error("Failed to retrieve domain data: ", error);
    }
  }

  getUrlParams(window.location.href);
  browser.runtime.sendMessage({ action: "returnResults", data: Array.from(pathResults), params: Array.from(paramNames), unread });
})();

function deleteTrailingSlashes(url) {
  return url.replace(/[\/?.]+$/, '');
}

function extractDomain(url) {
  try {
    const parsedUrl = new URL(url);
    return parsedUrl.hostname;
  } catch (error) {
    console.error('Error parsing URL:', error);
    return null;
  }
}
