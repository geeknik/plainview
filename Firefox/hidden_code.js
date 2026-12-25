// Finds code that a page does not load at first: files named by its scripts, and the
// original sources inside source maps. Only addresses written in the code are used.

// `script` is { url, text, base }. `knownIds` are chunk IDs seen in any loaded script.
function findScriptUrls(script, knownIds) {
  const urls = new Set();
  const { url, text, base } = script;

  // import("./x.js") and export ... from "./x.js" are relative to the script.
  for (const [, , path] of text.matchAll(/\b(?:import\s{0,5}\(?|from)\s{0,5}(["'`])((?:\.{0,2}\/|https?:\/\/)[^\s"'`<>\\]{1,500}?\.m?js(?:\?[^\s"'`<>\\]{0,200})?)\1/g)) {
    addUrl(urls, path, url);
  }
  // new URL("x.js", import.meta.url) is relative to the script as well.
  for (const [, , path] of text.matchAll(/\bURL\(\s{0,5}(["'`])([^\s"'`<>\\]{1,500}?\.m?js(?:\?[^\s"'`<>\\]{0,200})?)\1\s{0,5},[^()]{0,20}\bimport\.meta\.url/g)) {
    addUrl(urls, path, url);
  }
  // Workers and imported scripts are relative to the page.
  for (const [, , path] of text.matchAll(/(?:Worker|importScripts|\.register)\(\s{0,5}(["'`])([^\s"'`<>\\]{1,500}?\.m?js(?:\?[^\s"'`<>\\]{0,200})?)\1/g)) {
    addUrl(urls, path, base);
  }
  // Other full or rooted script addresses, such as those in preload lists.
  for (const [path] of text.matchAll(/(?<=(["'`]))(?:https?:\/)?\/[\w@~.\-][^\s"'`<>\\$(){}*]{0,500}\.m?js(?=\1)/g)) {
    addUrl(urls, path, base);
  }
  // Next.js lists its files relative to the "/_next/" folder.
  const next = url.match(/^[^?#]*\/_next\//) || text.match(/(?<=["'])[^\s"'<>\\?#]{0,300}\/_next\/(?=static\/)/);
  if (next) {
    for (const [path] of text.matchAll(/(?<=(["'`]|\\"))static\/chunks\/[^\s"'`<>\\$]{1,300}\.js(?=\1)/g)) {
      addUrl(urls, next[0] + path, base);
    }
  }

  const publicPath = text.match(/\.p\s{0,5}=\s{0,5}(["'`])([^\s"'`<>\\$]{0,500})\1/)?.[2];
  for (const path of findChunkNames(text, knownIds)) {
    addUrl(urls, publicPath ? publicPath + path : path, publicPath ? base : chunkRoot(url, path));
  }
  return urls;
}

function addUrl(urls, path, base) {
  if (/node_modules/.test(path) || !URL.canParse(path, base)) return;
  const url = new URL(path, base);
  url.hash = '';
  if (url.protocol === 'http:' || url.protocol === 'https:') urls.add(url.href);
}

// Bundles with an automatic public path keep "js/a.js" beside the "js/main.js" that names it.
function chunkRoot(scriptUrl, path) {
  const folder = path.slice(0, path.lastIndexOf('/') + 1).replace(/^\.?\//, '');
  const scriptFolder = new URL('.', scriptUrl).href;
  return folder && scriptFolder.endsWith('/' + folder) ? scriptFolder.slice(0, -folder.length) : scriptFolder;
}

function findChunkIds(text) {
  const ids = new Set();
  for (const found of text.matchAll(/\.e\(\s{0,5}(?:\/\*[^*]{0,300}\*\/\s{0,5})?(?:(\d[\w.]{0,20})|(["'`])([\w\-.]{1,200})\2)\s{0,5}\)/g)) {
    if (ids.size >= 1000) break;
    ids.add(found[1] ? String(Number(found[1])) : found[3]);
  }
  return ids;
}

// Returns { url } for a separate source map, { text } for an embedded one, or null.
function findSourceMap({ url, text }) {
  const marker = text.lastIndexOf('sourceMappingURL=');
  if (marker < 0 || !/\/[/*][#@]\s?$/.test(text.slice(Math.max(0, marker - 4), marker))) return null;
  const address = text.slice(marker + 'sourceMappingURL='.length).match(/^[^\s*'"]+/)?.[0];
  if (!address) return null;
  if (!address.startsWith('data:')) return URL.canParse(address, url) ? { url: new URL(address, url).href } : null;

  const comma = address.indexOf(',');
  try {
    const data = address.slice(comma + 1);
    if (!/;base64$/i.test(address.slice(0, comma))) return { text: decodeURIComponent(data) };
    return { text: new TextDecoder().decode(Uint8Array.from(atob(data), character => character.charCodeAt(0))) };
  } catch {
    return null;
  }
}

// Lists the original files stored in a source map. Library code is skipped: the bundle already contains it.
function readSourceMap(text, limit) {
  let map;
  try {
    map = JSON.parse(text.replace(/^\)\]\}[^\n]*\n/, ''));
  } catch {
    return [];
  }
  const files = [];
  for (const part of [map, ...(Array.isArray(map?.sections) ? map.sections.map(section => section?.map) : [])]) {
    if (!Array.isArray(part?.sources) || !Array.isArray(part.sourcesContent)) continue;
    for (const [index, content] of part.sourcesContent.entries()) {
      const name = part.sources[index];
      if (files.length >= limit) return files;
      if (typeof name !== 'string' || typeof content !== 'string' || !content) continue;
      if (/(?:^|\/)(?:node_modules|webpack\/(?:runtime|bootstrap))(?:\/|$)/.test(name)) continue;
      files.push({ name: name.replace(/^webpack:\/\/[^/]*\//, '').replace(/^(?:\.{1,2}\/)+/, '').slice(0, 300), text: content });
    }
  }
  return files;
}
