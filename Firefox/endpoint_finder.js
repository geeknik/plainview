// Finds endpoints and parameter names in text that has already been loaded.
const REQUEST_SOURCE = 'Requested by the page';

// Each source is { source, url, text, base }: its label, its address, its content, and what its paths are relative to.
// Results are marked `external` when they come from another site's file, and `uncertain` when the host or the
// start of the path is a guess: another site's file names a path without its host, or code adds a prefix.
function findEndpoints({ sources, documents }, stored) {
  // Versions before 2.0.1 saved code pieces as endpoints.
  const known = stored.endpoints.filter(({ endpoint }) =>
    !isCodeFragment(endpoint) && !isCodeFragment(endpoint.replace(/^https?:\/\/[^/]+(?=\/)/i, '')));
  const endpoints = collectResults(known, ({ endpoint }) => endpoint.replace(/^https?:\/\//i, ''));
  const params = collectResults(stored.params, ({ param }) => param);

  const xmlNamespaceRegex = /^http:\/\/www\.w3\.org\//i;
  const pageSite = siteOf(documents[0].url);
  const pageHost = new URL(documents[0].url).hostname;
  const isDocument = new Set(documents.map(({ source }) => source));

  for (const { source, url: sourceUrl, text, base } of sources) {
    const baseUrl = new URL(base);
    const external = siteOf(sourceUrl) !== pageSite;
    const foreign = siteOf(sourceUrl) !== siteOf(base);
    const inDocument = isDocument.has(source);
    const content = readableText(text);

    for (const { path, partial } of findPaths(content, inDocument, pageHost)) {
      if ((path === '/' && !inDocument) || xmlNamespaceRegex.test(path) || isCodeFragment(path)) continue;
      const url = toAbsoluteUrl(path, baseUrl);
      addUrlParams(url, source, external);
      if (/node_modules/.test(url)) continue;
      const hasHost = /^(?:(?:https?|wss?):)?\/\//i.test(path);
      const uncertain = partial || (foreign && !hasHost);
      endpoints.add({ endpoint: url.replace(/[\/?.]+$/, ''), source, external, ...(uncertain && { uncertain }) });
    }
    for (const name of findParamNames(content)) addParam(name, source, external);
  }

  for (const { url, base, fields, source, requests = [] } of documents) {
    const external = siteOf(/^https?:/i.test(url) ? url : base) !== pageSite;
    fields.forEach(param => params.add({ param, source: `Form field in ${source}`, external }));
    addUrlParams(url, 'Page address', external);
    for (const request of requests) {
      const toOtherSite = siteOf(request) !== pageSite;
      endpoints.add({ endpoint: request.replace(/[\/?.]+$/, ''), source: REQUEST_SOURCE, external: toOtherSite });
      addUrlParams(request, REQUEST_SOURCE, toOtherSite);
    }
  }

  function addUrlParams(url, source, external) {
    for (const [, name] of url.matchAll(/[?&]([^=&#?]+)(?:=[^&#]*)?/g)) addParam(name, source, external);
  }

  function addParam(name, source, external) {
    // Skip pieces of template code such as ${key}.
    if (!/[{}()|]/.test(name)) params.add({ param: decodeParam(name), source, external });
  }

  return { endpoints: endpoints.list(), params: params.list() };
}

// One character of an address. "<id>" is a placeholder. A quote is allowed only as in Users('1'),
// inside a string that uses another kind of quote. Lengths are limited to keep embedded data
// such as Base64 images out of the results, and to keep hostile input fast.
const PATH_CHAR = String.raw`(?:[\w\-.~:/?#[\]@!$&()*+,;=%{}|^\u00a1-\u1fff\u2c00-\ud7ff\uf900-\ufffd]|<[\w:.\-]{1,40}>|(?<=[(=,])(?!\k<quote>)'|(?!\k<quote>)'(?=[),&]))`;
const OPEN = String.raw`(?<quote>["'\`])`;
const CLOSE = String.raw`\k<quote>`;
// Code may join a prefix to the address: fetch(base + "users/list").
const PREFIX = String.raw`(?:[\w$.()]{1,60}\s{0,5}\+\s{0,5})?`;
const RELATIVE = String.raw`[\w@$%{:.[\-]${PATH_CHAR}{0,2047}`;
const EXTENSIONS = String.raw`(?:php\d?|phtml|aspx?|ashx|asmx|axd|jspx?|jsf|cfm|cgi|svc)`;
const DATA_EXTENSIONS = String.raw`(?:json|xml|ya?ml|csv|txt|graphql|wsdl|wasm|html?|do|action|pl|py|rb|env|ini|conf|log|sql|bak|pem|zip|t?gz|pdf|xlsx?)`;
const API_FOLDERS = String.raw`(?:api|rest|graphql|gql|ajax|rpc|trpc|oauth2?|internal|v\d{1,2})`;

// Strings that look like an address wherever they appear.
const quotedAddress = new RegExp(`(?<=${OPEN})(?:${[
  String.raw`(?:https?|wss?)://[\w[$*{%<\u00a1-\ud7ff]${PATH_CHAR}{0,2047}`,
  String.raw`/(?:/?(?:[\w@:$~%.{?#\-\u00a1-\ud7ff]|\[{1,2}(?![a-z0-9]-[a-z0-9])(?=[\w.\-]{1,60}\])|<(?=\w)|\((?=\w+\)/[\w[]{2})|\*{1,2}(?=/\w))${PATH_CHAR}{0,2047})?`,
  // Routes that a single-page app keeps behind the "#".
  String.raw`\.{0,2}/?#!?/[\w:$]${PATH_CHAR}{0,2047}`,
  String.raw`(?:\.{1,2}/){0,10}${API_FOLDERS}/${PATH_CHAR}{1,2047}`,
].join('|')})(?=${CLOSE})`, 'gi');

// Relative addresses that are recognisable by a query or a file type.
const quotedRelative = new RegExp(`(?<=${OPEN})(?:${[
  String.raw`[\w@$%{:.\-][\w\-.~:/@!$%{}[\]]{0,300}\?[\w\-.[\]$%{}]{1,60}=${PATH_CHAR}{0,2047}`,
  String.raw`[\w@$%{:.\-][\w\-.~:/@!$%{}[\]]{0,300}\.${EXTENSIONS}(?:[?#/]${PATH_CHAR}{0,2047})?`,
  String.raw`[\w@$%{:.\-][\w\-.~:@!$%{}[\]]{0,100}/[\w\-.~:/@!$%{}[\]]{0,300}\.${DATA_EXTENSIONS}(?:[?#]${PATH_CHAR}{0,2047})?`,
].join('|')})(?=${CLOSE})`, 'gi');

// `${base}/users`, "{host}/users", and "%s/users": only the end of the address is known.
const quotedAfterPrefix = new RegExp(
  String.raw`(?<=${OPEN}(?:\$\{[^{}]{0,300}\}|\{\w{1,40}\}|%s){1,3})(?::?/|#!?/|\.?[a-z][\w\-]{1,40}/)${PATH_CHAR}{1,2047}(?=${CLOSE})`, 'gi');

// "GET /users", as in route tables and API descriptions.
const quotedWithMethod = new RegExp(
  String.raw`(?<=["'\`](?:GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\s{1,3})(?:https?:/)?/[\w@:$~%.{[<\-][^\s"'\`\\]{0,2047}`, 'g');

// Relative addresses that are recognisable by how the code uses them.
const requested = new RegExp(
  String.raw`\b(?:fetch|http|axios|request|Request|WebSocket|EventSource|URL|get|post|put|patch|del|delete|head|options|ajax|getJSON|load|sendBeacon|navigate|navigateByUrl)(?:<[^()\n]{1,100}>)?\(\s{0,20}${PREFIX}${OPEN}(?<path>${RELATIVE})${CLOSE}`, 'g');
const opened = new RegExp(
  String.raw`\.open\(\s{0,20}["'\`](?:GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)["'\`]\s{0,20},\s{0,20}${PREFIX}${OPEN}(?<path>${RELATIVE})${CLOSE}`, 'gi');
const assigned = new RegExp(
  String.raw`(?:ur[li]|endpoint|href|action|src|path(?:name)?|route|redirect(?:To)?|link)["'\]]{0,2}\s{0,5}[:=]={0,2}\s{0,5}${PREFIX}${OPEN}(?<path>${RELATIVE})${CLOSE}`, 'gi');
const htmlAttribute = /\s(?:href|action|formaction|src|poster|ping|data-[\w\-]{0,40}(?:ur[li]|href|src|path|link|action|endpoint|api|route))=(?<quote>["'])(?<path>[^\s"'<>\\]{1,2048})\k<quote>/gi;

// Addresses in comments, messages, and other running text.
const unquotedAddress = /(?<![\w\/^|:]|[\/^]\()(?:https?|wss?):\/\/[\w[$*{%][^\s"'`<>\\]{1,2047}/gi;
const unquotedPath = new RegExp(String.raw`(?<=[\s"'\`(,>]|;\s{0,3}url=)/(?:${API_FOLDERS}|admin)/[\w:$%{[][\w\-.~:/?#[\]@!$&*+,;=%{}]{0,2047}`, 'gi');
// Comments and messages in libraries link to these by the thousand. They are skipped only in running text.
const REFERENCE_SITES = new Set(('developer.mozilla.org bugzilla.mozilla.org www.w3.org w3c.github.io tools.ietf.org datatracker.ietf.org ' +
  'www.rfc-editor.org www.ecma-international.org tc39.es tc39.github.io html.spec.whatwg.org dom.spec.whatwg.org fetch.spec.whatwg.org ' +
  'url.spec.whatwg.org opensource.org www.opensource.org www.apache.org www.gnu.org creativecommons.org en.wikipedia.org stackoverflow.com ' +
  'bugs.webkit.org bugs.chromium.org crbug.com caniuse.com www.unicode.org jquery.org lodash.com underscorejs.org openjsf.org').split(' '));
const refreshTarget = /;\s{0,5}url=['"]?(?<path>[^\s"'<>\\;]{1,2048})(?=["'])/gi;

// Returns { path, partial } for each address. `partial` means that code may add something before it.
function findPaths(text, inDocument, pageHost) {
  const found = [];
  const { content, expressions } = simplifyTemplates(text);
  for (const part of [content, expressions]) {
    for (const [path] of part.matchAll(quotedAddress)) add(path, !inDocument && !/^(?:\/|\w+:\/\/)/.test(path));
    for (const [path] of part.matchAll(quotedRelative)) addRelative(path);
    for (const [path] of part.matchAll(quotedWithMethod)) add(path, false);
    for (const pattern of [requested, opened]) {
      for (const { groups: { path } } of part.matchAll(pattern)) {
        if (pattern === opened || /[\/?]/.test(path)) addRelative(path);
      }
    }
    for (const { groups: { path } } of part.matchAll(assigned)) if (/[\/?]/.test(path)) addRelative(path);
    for (const match of part.matchAll(unquotedAddress)) {
      const [address] = match;
      const quote = part[match.index - 1];
      // A string that is only an address was found above.
      if (/["'`]/.test(quote) && part[match.index + address.length] === quote) continue;
      const host = address.replace(/^\w+:\/\//, '').match(/^[^\/?#:]*/)[0].toLowerCase();
      if (host === pageHost || !REFERENCE_SITES.has(host)) add(trimSentence(address), false);
    }
    for (const match of part.matchAll(unquotedPath)) {
      const quote = part[match.index - 1];
      if (/["'`]/.test(quote) && part[match.index + match[0].length] === quote) continue;
      add(trimSentence(match[0]), false);
    }
  }
  for (const [path] of content.matchAll(quotedAfterPrefix)) {
    const known = path.replace(/^:(?=\/\/)/, '').replace(/\$?\{[^{}]*\}/g, '');
    if (/[A-Za-z][A-Za-z0-9]/.test(known) && !isMediaType(path)) add(path.replace(/^:(?=\/\/)/, ''), true);
  }
  if (inDocument) {
    for (const pattern of [htmlAttribute, refreshTarget]) {
      for (const { groups: { path } } of text.matchAll(pattern)) if (!/^#(?!!?\/)/.test(path)) addRelative(path, false);
    }
  }
  return found;

  function add(path, partial) {
    found.push({ path, partial });
    // An address can carry another one, as in "/login?next=%2Fadmin".
    for (const [, inner] of path.matchAll(/=((?:https?%3A%2F%2F|%2F)[^&#=]{2,2000})/gi)) {
      const nested = decodeParam(inner);
      if (/^(?:https?:\/\/[\w[]|\/[\w])[^\s"'`<>\\]+$/i.test(nested)) found.push({ path: nested, partial: false });
    }
  }

  function addRelative(path, partial = !inDocument) {
    // Rooted and full addresses were found above.
    if (/^(?:\/|https?:\/\/|wss?:\/\/)/i.test(path) || /^[a-z][a-z0-9+.\-]*:(?!\d)/i.test(path) || isMediaType(path)) return;
    // The part after a leading ${base} is handled separately.
    if (/^(?:\$\{|\{\w+\}|%s)/.test(path)) return;
    if (/[A-Za-z]/.test(path.replace(/\$\{[^{}]*\}/g, ''))) add(path, partial);
  }
}

function isMediaType(path) {
  return /^(?:application|audio|font|image|message|model|multipart|text|video)\/[\w.+*\-]+(?:;.*)?$/i.test(path);
}

// Removes the punctuation that follows an address in a sentence or a comment.
function trimSentence(address) {
  const trimmed = address.replace(/\*\/.*$/, '').replace(/[.,;:!?*]{1,20}$/, '');
  return /[)\]}]$/.test(trimmed) && !/[([{]/.test(trimmed) ? trimmed.replace(/[)\]}].*$/, '') : trimmed;
}

// Expressions such as ${a ? "b" : "c"} contain spaces and quotes, which would end the address early.
// The original expressions are returned as well, because they can contain addresses themselves.
function simplifyTemplates(text) {
  const kept = [];
  const content = text.replace(/\$\{((?:[^{}]|\{[^{}]{0,300}\}){1,300})\}/g, (whole, expression) => {
    if (/^[^\s"'`{}<>\\]+$/.test(expression)) return whole;
    if (/["'`]/.test(expression)) kept.push(expression);
    return `\${${expression.replace(/[\s"'`{}<>\\]+/g, '')}}`;
  });
  return { content, expressions: kept.join('\n') };
}

// Parameter names outside a complete address: "&page=" + n, form.append("page", n),
// searchParams.get("page"), and params: { page: n }.
function findParamNames(text) {
  const names = [];
  const name = String.raw`([\w.\-$[\]]{1,100})`;
  for (const pattern of [
    new RegExp(String.raw`(?:["'\`]|\})[?&]${name}=`, 'g'),
    new RegExp(String.raw`(?:\.append|[pP]arams(?:\([^()]{0,200}\))?\.(?:get|getAll|has|set|delete)|URLSearchParams\([^()]{0,200}\)\.(?:get|getAll|has))\(\s{0,20}["'\`]${name}["'\`]`, 'g'),
  ]) {
    for (const [, found] of text.matchAll(pattern)) names.push(found);
  }
  for (const [, body] of text.matchAll(/(?:\bparams["']?\s{0,5}:|URLSearchParams\()\s{0,5}\{([^{}]{1,1000})\}/g)) {
    for (const [, found] of body.matchAll(/(?:^|,)\s{0,50}["']?([A-Za-z_][\w.\-[\]]{0,99})["']?\s{0,5}(?=:|,|$)/g)) names.push(found);
  }
  return names;
}

// Minified code quotes pieces that only look like paths: "/g," from a regular expression,
// or "/$1" and "/${id}", which say nothing without their values.
function isCodeFragment(path) {
  if (/^\/[dgimsuvy]{1,8}[,;)][^\/]{0,4}[\/?.]*$/.test(path) || /[=!]==|=>/.test(path.replace(/\$\{[^{}]*\}/g, ''))) return true;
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
  if (/^(?:https?|wss?):/i.test(path)) return path;
  if (path.startsWith('//')) return base.protocol + path;
  if (path.startsWith('/')) return base.origin + path;
  if (/^[?#]/.test(path)) return base.origin + base.pathname + path;
  const [, dots, rest] = path.match(/^((?:\.{1,2}\/)*)(.*)$/s);
  return new URL(dots || '.', base).href + rest;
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
