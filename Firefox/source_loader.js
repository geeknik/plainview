// Collects everything a scan should read: the page, its frames, their scripts, and hidden code.
// Later-loaded scripts and source maps each get their own `hiddenMs` and `bytes`.
const LOAD_LIMITS = {
  scriptsMs: 8000,
  framesMs: 3000,
  hiddenMs: 10000,
  bytes: 50 * 1024 * 1024,
  laterScripts: 200,
  sourceMaps: 200,
  hiddenRounds: 4,
  originalFiles: 20000,
};

// Runs in the page or in the popup, so it must not use anything defined outside itself.
// Returns one text for each URL, null where a file could not be read, false where a limit stopped it
// partway, or undefined where a limit was reached before it was requested. `codeOnly` is for hidden code:
// a file that does not exist gives an empty text, and no more files are requested once `bytes` is reached.
async function fetchTexts(urls, { timeMs, bytes, credentials, codeOnly }) {
  const signal = AbortSignal.timeout(Math.max(1, timeMs));
  const texts = new Array(urls.length).fill(undefined);
  let left = bytes;
  let full = false;
  let next = 0;

  async function read(url) {
    const response = await fetch(url, { signal, credentials, ...(credentials === 'omit' && { referrerPolicy: 'no-referrer' }) });
    // Many sites answer a missing file with an HTML page.
    const isHtml = /^text\/html/i.test(response.headers.get('content-type') || '');
    if (codeOnly && (response.status === 404 || response.status === 410 || (response.ok && isHtml))) return '';
    if (!response.ok || !response.body) return null;
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let text = '';
    let used = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) {
        text += decoder.decode();
        // A server can name the source map in a header instead of in the file.
        const map = response.headers.get('sourcemap') || response.headers.get('x-sourcemap');
        return map && !/\s/.test(map) && !text.includes('sourceMappingURL=') ? `${text}\n//# sourceMappingURL=${map}` : text;
      }
      used += value.length;
      left -= value.length;
      if (left < 0) {
        left += used;
        full = true;
        await reader.cancel();
        return false;
      }
      text += decoder.decode(value, { stream: true });
    }
  }

  async function work() {
    while (next < urls.length && !signal.aborted && !(codeOnly && full)) {
      const index = next++;
      try {
        texts[index] = await read(urls[index]);
      } catch {
        texts[index] = signal.aborted ? false : null;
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

  // The page reads its own site, with the user's session. The popup reads other sites, without it.
  async function readFiles(urls, options) {
    const inPopup = url => allowed && /^https?:/i.test(url) && URL.canParse(url) && new URL(url).origin !== pageOrigin;
    const popupUrls = urls.filter(inPopup);
    const pageUrls = urls.filter(url => !inPopup(url));
    const [popupTexts, pageTexts] = await Promise.all([
      popupUrls.length ? fetchTexts(popupUrls, { ...options, credentials: 'omit' }) : [],
      pageUrls.length ? fetchInPage(target, pageUrls, { ...options, credentials: 'same-origin' }) : [],
    ]);
    return new Map([...popupUrls.map((url, i) => [url, popupTexts[i]]), ...pageUrls.map((url, i) => [url, pageTexts[i]])]);
  }

  const bases = new Map();
  for (const { scripts, base } of documents) {
    for (const url of scripts) if (!bases.has(url)) bases.set(url, base);
  }
  const texts = await readFiles([...bases.keys()], { timeMs: LOAD_LIMITS.scriptsMs, bytes: LOAD_LIMITS.bytes });
  const scripts = [...texts].filter(([, text]) => typeof text === 'string').map(([url, text]) => ({ url, text, base: bases.get(url) }));
  const unreadScripts = texts.size - scripts.length;

  const pages = documents.map(({ source, url, html, base }) => ({ source, url: /^https?:/i.test(url) ? url : base, text: html, base }));
  const readHiddenCode = createHiddenCodeReader({ pages, scripts, known: bases.keys(), readFiles });

  async function readBatch(known, onProgress) {
    const { originals, found, files, ...counts } = await readHiddenCode(onProgress);
    return {
      // Files that Plainview read in an earlier scan are listed by the browser as requests of the page.
      documents: documents.map(document => ({ ...document, requests: (document.requests || []).filter(url => !files.has(url)) })),
      // Originals come first so that a result names the readable file rather than its bundle.
      sources: [...known.pages, ...originals, ...[...known.scripts, ...found].map(({ url, text, base }) => ({ source: url, url, text, base }))],
      unreadScripts,
      unreadFrames: Math.max(0, linkedFrames - frames.length),
      ...counts,
      loadMore,
    };
  }

  // Continues where the last batch stopped, and returns only what is new.
  async function loadMore(onProgress) {
    // Same-site files are requested by the page in this tab, so it must still be the same site.
    const { url } = await browser.tabs.get(tab.id);
    if (!url || new URL(url).origin !== pageOrigin) throw new Error('The page has changed');
    return readBatch({ pages: [], scripts: [] }, onProgress);
  }

  return readBatch({ pages, scripts }, onProgress);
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

// Reads code that the page did not load itself, in batches: later-loaded scripts, then source maps.
// Whatever a batch does not reach stays waiting for the next one.
function createHiddenCodeReader({ pages, scripts, known, readFiles }) {
  // Only contact sites that the page already loads code from.
  const origins = new Set([...pages, ...scripts].map(({ url }) => new URL(url).origin));
  const seen = new Set(known);
  const knownIds = new Set();
  const code = [...pages, ...scripts];
  let unsearched = [...code];
  let unmapped = [...scripts];
  // Each waiting address keeps the script that named it.
  const waitingScripts = new Map();
  const waitingMaps = new Map();
  const postponed = new Set();
  let unreadFiles = 0;

  function addWaiting(waiting, url, namedBy) {
    if (seen.has(url) || !origins.has(new URL(url).origin)) return;
    seen.add(url);
    waiting.set(url, namedBy);
  }

  function searchForScripts() {
    const idsBefore = knownIds.size;
    unsearched.forEach(({ text }) => findChunkIds(text).forEach(id => knownIds.add(id)));
    // A new chunk ID can complete a file name in code that was searched before.
    for (const script of knownIds.size > idsBefore ? code : unsearched) {
      for (const url of findScriptUrls(script, knownIds)) addWaiting(waitingScripts, url, script);
    }
    unsearched = [];
  }

  async function readWaiting(waiting, budget, kind, onProgress) {
    const urls = [...waiting.keys()].slice(0, budget.files);
    const timeMs = budget.deadline - Date.now();
    if (!urls.length || timeMs <= 0) return [];
    budget.files -= urls.length;
    onProgress(`Reading ${urls.length} ${kind}${urls.length === 1 ? '' : 's'}...`);
    const texts = await readFiles(urls, { timeMs, bytes: budget.bytes, codeOnly: true });
    const read = [];
    for (const url of urls) {
      const text = texts.get(url);
      if (text === false || text === undefined) budget.files = 0;
      // Files that were not requested keep waiting. One that was stopped partway gets a second try.
      if (text === undefined) continue;
      if (text === false && !postponed.has(url)) {
        postponed.add(url);
        continue;
      }
      const namedBy = waiting.get(url);
      waiting.delete(url);
      if (typeof text !== 'string') unreadFiles++;
      else if (text) {
        budget.bytes = Math.max(0, budget.bytes - text.length);
        read.push({ url, text, base: namedBy.base, namedBy });
      }
    }
    return read;
  }

  return async function readBatch(onProgress) {
    const createBudget = files => ({ files, bytes: LOAD_LIMITS.bytes, deadline: Date.now() + LOAD_LIMITS.hiddenMs });

    const found = [];
    const scriptBudget = createBudget(LOAD_LIMITS.laterScripts);
    for (let round = 0; round < LOAD_LIMITS.hiddenRounds; round++) {
      searchForScripts();
      const read = await readWaiting(waitingScripts, scriptBudget, 'later-loaded script', onProgress);
      if (!read.length) break;
      found.push(...read);
      code.push(...read);
      unsearched = read;
    }
    searchForScripts();

    const maps = [];
    for (const script of [...unmapped, ...found]) {
      const map = findSourceMap(script);
      if (map?.text) maps.push({ text: map.text, name: script.url, script });
      else if (map) addWaiting(waitingMaps, map.url, script);
    }
    unmapped = [];
    const readMaps = await readWaiting(waitingMaps, createBudget(LOAD_LIMITS.sourceMaps), 'source map', onProgress);
    maps.push(...readMaps.map(({ url, text, namedBy }) => ({ text, name: url, script: namedBy })));

    const originals = [];
    for (const { text, name, script } of maps) {
      for (const file of readSourceMap(text, LOAD_LIMITS.originalFiles - originals.length)) {
        originals.push({ source: `${file.name} (original source in ${name})`, url: script.url, text: file.text, base: script.base });
      }
    }
    return { originals, found, files: seen, unreadFiles, skippedScripts: waitingScripts.size, skippedMaps: waitingMaps.size };
  };
}
