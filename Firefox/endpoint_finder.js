(async function () {

  let paramNameSet = [];
  let pathResults = new Set;

  const { sources, unread } = await globalThis.plainviewPage;
  let pageContent = document.documentElement.outerHTML;
  let regex1 = /(?<=(\"|\'|\`))\/[a-zA-Z0-9_?&=\/\-\#\.]*(?=(\"|\'|\`))/g;
  let regex2 = /^(http|https):\/\/[^ "]+$/g;
  let regex3 = /^(http|https):\/\/[^\s/$.?#].[^\s]*$/ig;

  let regexList = [regex1, regex2, regex3];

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

  // Resolve against the origin, not baseUrl: the storage key has no port.
  function toAbsoluteUrl(path) {
    if (/^\/\/[^\/]/.test(path)) return window.location.protocol + path;
    return path.startsWith('/') ? window.location.origin + path : path;
  }

  function removeHttpOrHttps(inputString) {
    return inputString.replace(/^(http:\/\/|https:\/\/)/, "");
  }

  for (const { source, text } of sources) {
    regexList.forEach(regex => {
      for (const match of text.matchAll(regex)) {
        if (source === 'HTML' || !isItSlashe(match[0])) addPath(match[0], source);
      }
    });
  }

  getFormsParams();

  function getFormsParams() {
    let parser = new DOMParser().parseFromString(pageContent, "text/html");
    let forms = parser.getElementsByTagName('form');

    Array.from(forms).forEach(form => {
      Array.from(form.elements).forEach(element => {
        if (element.type !== 'submit' && element.name) {
          let paramName = element.name;
          if (!paramNameSet.includes(paramName)) paramNameSet.push(paramName);
        }
      });
    });
  }

  function getUrlParams(url) {
    const paramsRegex = /[?&]([^=&]+)(?:=([^&]*))?/g;
    let match;
    while ((match = paramsRegex.exec(url)) !== null) {
      const paramName = decodeParam(match[1]);
      if (!paramNameSet.includes(paramName)) paramNameSet.push(paramName);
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
      paramNameSet = result[domain]?.params || [];
    } catch (error) {
      console.error("Failed to retrieve domain data: ", error);
    }
  }

  getUrlParams(window.location.href);
  browser.runtime.sendMessage({ action: "returnResults", data: Array.from(pathResults), params: paramNameSet, unread });
})();

function deleteTrailingSlashes(url) {
  return url.replace(/[\/?_\.]+$/, '');
}

function isItSlashe(url) {
  return /^[\/\\]+$/.test(url);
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
