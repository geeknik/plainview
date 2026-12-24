// Collects everything a scan should read: the page, its frames, their scripts, and hidden code.
const LOAD_LIMITS = {
  scriptsMs: 8000,
  framesMs: 3000,
  hiddenMs: 10000,
  bytes: 50 * 1024 * 1024,
  hiddenFiles: 200,
  hiddenRounds: 4,
  originalFiles: 5000,
};

// Runs in the page or in the popup, so it must not use anything defined outside itself.
// Returns one text for each URL, or null where a file could not be read.
async function fetchTexts(urls, { timeMs, bytes, credentials, codeOnly }) {
  const signal = AbortSignal.timeout(Math.max(1, timeMs));
  const texts = new Array(urls.length).fill(null);
  let left = bytes;
  let next = 0;

  async function read(url) {
    const response = await fetch(url, { signal, credentials, ...(credentials === 'omit' && { referrerPolicy: 'no-referrer' }) });
    // Many sites answer a missing file with an HTML page.
    const isHtml = /^text\/html/i.test(response.headers.get('content-type') || '');
    if (!response.ok || !response.body || (codeOnly && isHtml)) return null;
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let text = '';
    let used = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return text + decoder.decode();
      used += value.length;
      left -= value.length;
      if (left < 0) {
        left += used;
        await reader.cancel();
        return null;
      }
      text += decoder.decode(value, { stream: true });
    }
  }

  async function work() {
    while (next < urls.length) {
      const index = next++;
      try {
        texts[index] = await read(urls[index]);
      } catch {
        // Leave this file as unread.
      }
    }
  }

  await Promise.all(Array.from({ length: 12 }, work));
  return texts;
}

async function loadSources(tab, onProgress) {
  const pageOrigin = new URL(tab.url).origin;
  const target = { tabId: tab.id };
  const [{ result: page }] = await browser.scripting.executeScript({ target, files: ['page_source.js'] });
  if (!page) throw new Error('Could not read the page');

  const frames = await readFrames(tab.id);
  const documents = [page, ...frames].map((document, index) => ({
    ...document,
    source: index ? `HTML of embedded frame ${document.url}` : 'HTML',
    base: /^https?:/i.test(document.base) ? document.base : page.base,
  }));
  const linkedFrames = documents.reduce((total, { childFrames }) => total + childFrames, 0);

  const allowed = await canReadOtherSites();
  let bytes = LOAD_LIMITS.bytes;

  // The page reads its own site, with the user's session. The popup reads other sites, without it.
  async function readFiles(urls, options) {
    const inPopup = url => allowed && /^https?:/i.test(url) && URL.canParse(url) && new URL(url).origin !== pageOrigin;
    const popupUrls = urls.filter(inPopup);
    const pageUrls = urls.filter(url => !inPopup(url));
    const [popupTexts, pageTexts] = await Promise.all([
      popupUrls.length ? fetchTexts(popupUrls, { ...options, bytes, credentials: 'omit' }) : [],
      pageUrls.length ? fetchInPage(target, pageUrls, { ...options, bytes, credentials: 'same-origin' }) : [],
    ]);
    const texts = new Map([...popupUrls.map((url, i) => [url, popupTexts[i]]), ...pageUrls.map((url, i) => [url, pageTexts[i]])]);
    for (const text of texts.values()) bytes = Math.max(0, bytes - (text?.length ?? 0));
    return texts;
  }

  const bases = new Map();
  for (const { scripts, base } of documents) {
    for (const url of scripts) if (!bases.has(url)) bases.set(url, base);
  }
  const texts = await readFiles([...bases.keys()], { timeMs: LOAD_LIMITS.scriptsMs });
  const scripts = [...texts].filter(([, text]) => text !== null).map(([url, text]) => ({ url, text, base: bases.get(url) }));
  const unreadScripts = texts.size - scripts.length;

  const hidden = await loadHiddenCode({ documents, scripts, seen: new Set(bases.keys()), readFiles, onProgress });

  return {
    documents,
    // Originals come first so that a result names the readable file rather than its bundle.
    sources: [
      ...documents.map(({ source, url, html, base }) => ({ source, url: /^https?:/i.test(url) ? url : base, text: html, base })),
      ...hidden.originals,
      ...[...scripts, ...hidden.scripts].map(({ url, text, base }) => ({ source: url, url, text, base })),
    ],
    unreadScripts,
    unreadFrames: Math.max(0, linkedFrames - frames.length),
    skippedFiles: hidden.skipped,
  };
}

async function fetchInPage(target, urls, options) {
  const [{ result }] = await browser.scripting.executeScript({ target, func: fetchTexts, args: [urls, options] });
  if (!Array.isArray(result)) throw new Error('Could not read the page scripts');
  return result;
}

// A frame may never finish loading, so do not wait for it, or let it hold up the scan.
async function readFrames(tabId) {
  let timer;
  const timeout = new Promise(resolve => { timer = setTimeout(resolve, LOAD_LIMITS.framesMs, []); });
  try {
    const results = await Promise.race([timeout, browser.scripting.executeScript({
      target: { tabId, allFrames: true }, files: ['page_source.js'], injectImmediately: true,
    })]);
    return results.filter(({ frameId, result }) => frameId !== 0 && result).map(({ result }) => result);
  } catch {
    return [];
  } finally {
    clearTimeout(timer);
  }
}

async function loadHiddenCode({ documents, scripts, seen, readFiles, onProgress }) {
  const deadline = Date.now() + LOAD_LIMITS.hiddenMs;
  // Only contact sites that the page already loads code from.
  const origins = new Set([...documents, ...scripts].map(({ url }) => new URL(url).origin));
  const isNew = url => !seen.has(url) && origins.has(new URL(url).origin);
  const found = [];
  let skipped = 0;
  let remaining = LOAD_LIMITS.hiddenFiles;

  async function readNew(urls, kind) {
    const fresh = [...new Set(urls)].filter(isNew);
    const chosen = fresh.slice(0, remaining);
    fresh.forEach(url => seen.add(url));
    skipped += fresh.length - chosen.length;
    remaining -= chosen.length;
    if (!chosen.length || Date.now() >= deadline) return new Map();
    onProgress(`Reading ${chosen.length} ${kind}${chosen.length === 1 ? '' : 's'}...`);
    return readFiles(chosen, { timeMs: deadline - Date.now(), codeOnly: true });
  }

  const pages = documents.map(({ url, html, base }) => ({ url: /^https?:/i.test(url) ? url : base, text: html, base }));
  const knownIds = new Set();
  let latest = [...pages, ...scripts];
  for (let round = 0; round < LOAD_LIMITS.hiddenRounds && latest.length; round++) {
    latest.forEach(({ text }) => findChunkIds(text).forEach(id => knownIds.add(id)));
    const wanted = new Map();
    for (const script of [...pages, ...scripts, ...found]) {
      for (const url of findScriptUrls(script, knownIds)) if (!wanted.has(url)) wanted.set(url, script.base);
    }
    const texts = await readNew(wanted.keys(), 'later-loaded script');
    latest = [...texts].filter(([, text]) => text !== null).map(([url, text]) => ({ url, text, base: wanted.get(url) }));
    found.push(...latest);
  }

  const maps = [];
  const mapUrls = new Map();
  for (const script of [...scripts, ...found]) {
    const map = findSourceMap(script);
    if (map?.text) maps.push({ text: map.text, name: script.url, url: script.url, base: script.base });
    else if (map) mapUrls.set(map.url, script);
  }
  for (const [url, text] of await readNew(mapUrls.keys(), 'source map')) {
    if (text !== null) maps.push({ text, name: url, url: mapUrls.get(url).url, base: mapUrls.get(url).base });
  }
  const originals = [];
  for (const { text, name, url, base } of maps) {
    for (const file of readSourceMap(text, LOAD_LIMITS.originalFiles - originals.length)) {
      originals.push({ source: `${file.name} (original source in ${name})`, url, text: file.text, base });
    }
  }
  return { scripts: found, originals, skipped };
}
