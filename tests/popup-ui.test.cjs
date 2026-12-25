const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const root = path.resolve(__dirname, '..');

const load = (context, ...files) => files.forEach(file =>
  vm.runInContext(readFileSync(path.join(root, 'Firefox', file), 'utf8'), context));
const plain = value => JSON.parse(JSON.stringify(value));
const settle = () => new Promise(resolve => setImmediate(resolve));

function element() {
  const classes = new Set();
  return {
    classes,
    style: {},
    listeners: {},
    children: [],
    ownText: '',
    classList: { add: name => classes.add(name), toggle: (name, on) => { on ? classes.add(name) : classes.delete(name); } },
    addEventListener(type, listener) {
      (this.listeners[type] ||= []).push(listener);
    },
    dispatchEvent(event) {
      for (const listener of this.listeners[event.type] || []) listener.call(this, { target: this });
    },
    set textContent(value) { this.ownText = String(value); this.children = []; },
    get textContent() { return this.ownText + this.children.map(child => child.textContent).join(''); },
    querySelector() { return element(); },
    contains() { return false; },
    appendChild(child) { this.children.push(child); },
  };
}

function documentMock() {
  const nodes = new Map();
  const listeners = new Map();
  return {
    nodes,
    getElementById(id) {
      if (!nodes.has(id)) nodes.set(id, element());
      return nodes.get(id);
    },
    addEventListener(type, listener) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(listener);
    },
    removeEventListener(type, listener) { listeners.get(type)?.delete(listener); },
    dispatchEvent(event) {
      for (const listener of listeners.get(event.type) || []) listener(event);
    },
    createElement() { return element(); },
  };
}

test('dropdown handlers use current storage without multiplying listeners', async () => {
  const document = documentMock();
  const copied = [];
  let data = { endpoints: [{ endpoint: 'https://example.test/old' }], params: [], secrets: [] };
  const browser = {
    tabs: { query: async () => [{ url: 'https://example.test/' }] },
    storage: { local: { get: async () => ({ 'example.test': data }) } },
  };
  const context = vm.createContext({
    document, browser, URL, console,
    navigator: { clipboard: { writeText: async value => copied.push(value) } },
    setTimeout() {},
  });
  load(context, 'stored_results.js', 'dropdown.js');

  const copy = document.getElementById('copy-all');
  assert.equal(copy.listeners.click.length, 1);
  await copy.listeners.click[0]();
  data = { endpoints: [{ endpoint: 'https://example.test/new' }], params: [], secrets: [] };
  await copy.listeners.click[0]();
  assert.deepEqual(copied, ['https://example.test/old', 'https://example.test/new']);
  assert.equal(copy.listeners.click.length, 1);
  assert.equal(document.getElementById('open-all-urls').listeners.click.length, 1);
});

test('CSV cells quote delimiters and neutralize spreadsheet formulas', () => {
  const document = documentMock();
  const context = vm.createContext({
    document, URL, console,
    browser: { tabs: { query: async () => [] }, storage: { local: { get: async () => ({}) } } },
  });
  load(context, 'stored_results.js', 'dropdown.js');
  assert.equal(context.escapeCsvCell('a,"b"'), '"a,""b"""');
  assert.equal(context.escapeCsvCell('=HYPERLINK("https://example.test")'), '"\'=HYPERLINK(""https://example.test"")"');
  assert.equal(context.escapeCsvCell('  +cmd'), '"\'  +cmd"');
});

test('bulk opening rejects unsafe URLs and limits tab creation', () => {
  const opened = [];
  const context = vm.createContext({
    document: documentMock(), URL, console,
    browser: {
      tabs: { query: async () => [], create: ({ url }) => opened.push(url) },
      storage: { local: { get: async () => ({}) } },
    },
  });
  load(context, 'stored_results.js', 'dropdown.js');
  context.openAllUrls(Array.from({ length: 30 }, (_, i) => ({ endpoint: `https://example.test/${i}` })));
  assert.equal(opened.length, 20);
  context.openAllUrlsQuery([
    { endpoint: 'javascript:alert(1)' },
    { endpoint: 'not a URL' },
    { endpoint: 'https://example.test/path' },
  ], ['sample']);
  assert.equal(opened.length, 21);
  assert.equal(opened.at(-1), 'https://example.test/path?sample=PLAINVIEW1');
});

test('Clear preserves visible results when storage removal fails and blocks active scans', async () => {
  const document = documentMock();
  let stored = { endpoints: [{ endpoint: 'https://example.test/old' }], params: [], secrets: [] };
  let removeCalls = 0;
  let failRemoval = true;
  const browser = {
    tabs: { query: async () => [{ id: 7, url: 'https://example.test/' }] },
    storage: { local: {
      get: async () => ({ 'example.test': stored }),
      set: async value => { stored = value['example.test']; },
      remove: async () => {
        removeCalls++;
        if (failRemoval) throw new Error('synthetic storage failure');
        stored = undefined;
      },
    } },
    runtime: { onMessage: { addListener() {} } },
  };
  const context = vm.createContext({ document, browser, URL, console });
  load(context, 'stored_results.js', 'popup.js');
  await new Promise(resolve => setImmediate(resolve));
  const clear = document.getElementById('clear-results');
  assert.equal(document.getElementById('data-container').style.display, 'block');

  vm.runInContext("activeScan = true", context);
  await clear.listeners.click[0].call(clear);
  assert.equal(removeCalls, 0);

  vm.runInContext('activeScan = false', context);
  await clear.listeners.click[0].call(clear);
  assert.equal(removeCalls, 1);
  assert.equal(document.getElementById('data-container').style.display, 'block');
  assert.equal(document.getElementById('loading-progress').textContent, 'Could not clear results. Please try again.');

  failRemoval = false;
  await clear.listeners.click[0].call(clear);
  assert.equal(removeCalls, 2);
  assert.equal(stored, undefined);
  assert.equal(document.getElementById('start-container').style.display, 'block');
  assert.equal(document.getElementById('loading-progress').style.display, 'none');
});

test('existing search terms apply to replaced and restored results', async () => {
  const document = documentMock();
  document.querySelectorAll = selector => {
    const match = /^#([a-z-]+) div$/.exec(selector);
    return document.getElementById(match[1]).children;
  };
  let stored;
  const browser = {
    tabs: { query: async () => [{ id: 7, url: 'https://example.test/' }] },
    storage: { local: {
      get: async () => ({ 'example.test': stored }),
      set: async value => { stored = value['example.test']; },
    } },
    runtime: { onMessage: { addListener() {} } },
  };
  const context = vm.createContext({
    document, browser, URL, console,
    Event: class Event { constructor(type) { this.type = type; } },
  });
  load(context, 'stored_results.js', 'popup.js');
  vm.runInContext(readFileSync(path.join(root, 'Firefox/search.js'), 'utf8'), context);
  await new Promise(resolve => setImmediate(resolve));
  for (const type of ['endpoints', 'params', 'secrets']) {
    document.getElementById('search-' + type).value = 'new';
  }

  stored = {
    endpoints: [{ endpoint: 'https://example.test/old' }, { endpoint: 'https://example.test/new' }],
    params: ['old', 'new'],
    secrets: [{ name: 'old', secret: 'old' }, { name: 'new', secret: 'new' }],
  };
  context.showResults(await context.getDomainData('example.test'));
  for (const type of ['endpoints', 'params', 'secrets']) {
    assert.deepEqual(document.getElementById(type + '-results').children.map(row => row.style.display), ['none', '']);
  }

  context.loadDomainDataToUI(stored.endpoints, 'endpoints');
  assert.deepEqual(document.getElementById('endpoints-results').children.map(row => row.style.display), ['none', '']);
});

function popupContext({ stored, executeScript }) {
  const document = documentMock();
  const context = vm.createContext({
    document, URL, console: { ...console, error() {} }, setTimeout, clearTimeout,
    browser: {
      tabs: { query: async () => [{ id: 7, url: 'https://example.test/' }] },
      scripting: { executeScript },
      storage: { local: { get: async () => (stored ? { 'example.test': stored } : {}), set: async () => {} } },
      runtime: { onMessage: { addListener() {} } },
    },
  });
  load(context, 'stored_results.js', 'popup.js');
  return { context, document, display: id => document.getElementById(id).style.display };
}

test('a failed first scan offers Scan Page again', async () => {
  const { document, display } = popupContext({ executeScript: async () => { throw new Error('synthetic'); } });
  const scan = document.getElementById('find-endpoints');
  await new Promise(resolve => setImmediate(resolve));
  await scan.listeners.click[0].call(scan);
  assert.equal(display('start-container'), 'block');
  assert.equal(display('data-container'), 'none');
  assert.equal(display('loading-progress'), 'flex');
  assert.equal(document.getElementById('loading-progress').textContent, 'Scan could not complete on this page.');
  assert.equal(scan.disabled, false);
});

test('a failed rescan keeps saved results visible', async () => {
  const { document, display } = popupContext({
    stored: { endpoints: [{ endpoint: 'https://example.test/old' }], params: ['old'], secrets: [{ name: 'old', secret: 'old' }] },
    executeScript: async () => { throw new Error('synthetic'); },
  });
  const rescan = document.getElementById('scan-again');
  await new Promise(resolve => setImmediate(resolve));
  await rescan.listeners.click[0].call(rescan);
  for (const type of ['endpoints', 'params', 'secrets']) {
    assert.equal(display(type + '-results'), 'block');
    assert.equal(document.getElementById(type + '-results').children.length, 1);
    assert.equal(display(type + '-loader'), 'none');
  }
  assert.equal(display('scan-again'), 'block');
  assert.equal(document.getElementById('loading-progress').textContent, 'Scan could not complete on this page.');
});

// Runs whole scans of a page through the real scanners, with only the loading step replaced.
function scanContext({ stored, loaded, granted = false }) {
  const document = documentMock();
  const state = { stored, saves: 0, loads: 0 };
  const context = vm.createContext({
    document, URL, console: { ...console, error() {} },
    loadSources: async () => { state.loads++; return loaded(); },
    browser: {
      tabs: { query: async () => [{ id: 7, url: 'https://example.test/page' }] },
      permissions: { contains: async () => granted, request: async () => (granted = true) },
      storage: { local: {
        get: async () => (state.stored ? { 'example.test': state.stored } : {}),
        set: async value => { state.saves++; state.stored = plain(value['example.test']); },
      } },
    },
  });
  load(context, 'stored_results.js', 'other_sites.js', 'readable_text.js', 'endpoint_finder.js', 'secrets_finder.js', 'popup.js');
  const click = async id => {
    await settle();
    const button = document.getElementById(id);
    await button.listeners.click[0].call(button);
  };
  const rows = type => document.getElementById(type + '-results').children.map(row => row.children.map(child => child.textContent));
  const status = () => {
    const line = document.getElementById('loading-progress');
    return line.style.display === 'none' ? '' : line.textContent;
  };
  return { document, context, state, click, rows, status };
}

const loadedPage = (overrides = {}) => () => ({
  documents: [{ url: 'https://example.test/page', fields: [], source: 'HTML' }],
  sources: [{ source: 'app.js', url: 'https://example.test/app.js', text: `"/new?id=1" "AKIA${'A'.repeat(16)}"`, base: 'https://example.test/page' }],
  unreadScripts: 0, unreadFrames: 0, unreadFiles: 0, skippedScripts: 0, skippedMaps: 0, ...overrides,
});

test('a scan saves once, adds to old results, and shows where each came from', async () => {
  const { state, click, rows, status } = scanContext({
    stored: { endpoints: [{ endpoint: 'https://example.test/old' }], params: ['old'], secrets: [] }, loaded: loadedPage(),
  });
  await click('find-endpoints');
  assert.equal(state.saves, 1);
  assert.deepEqual(rows('endpoints'), [['https://example.test/old'], ['https://example.test/new?id=1', 'Found in: app.js']]);
  assert.deepEqual(rows('params'), [['old'], ['id', 'Found in: app.js']]);
  assert.deepEqual(rows('secrets'), [['AWS API Key: ', 'AKIA' + 'A'.repeat(16), 'Found in: app.js']]);
  assert.deepEqual(state.stored.params, [{ param: 'old' }, { param: 'id', source: 'app.js', external: false }]);
  assert.equal(status(), '');
});

test('results from other sites are marked and can be hidden, copied results included', async () => {
  const vendor = { source: 'vendor.js', url: 'https://vendor.test/v.js', text: '"/checkout?cart=1"', base: 'https://example.test/page' };
  const { document, context, state, click, rows } = scanContext({
    loaded: () => { const page = loadedPage()(); page.sources.push(vendor); return page; },
  });
  const copied = [];
  context.navigator = { clipboard: { writeText: async value => copied.push(value) } };
  context.setTimeout = () => {};
  load(context, 'dropdown.js');
  await click('find-endpoints');

  const results = document.getElementById('endpoints-results').children;
  assert.deepEqual(rows('endpoints')[1], ['https://example.test/checkout?cart=1', 'Found in: vendor.js', 'Address uncertain: the real host or the start of the path may differ.']);
  assert.deepEqual(results.map(row => row.classes.has('external')), [false, true]);
  assert.equal(document.getElementById('own-only-label').textContent, 'Hide results from other sites\' files (2)');

  await click('copy-all');
  const toggle = document.getElementById('own-only');
  toggle.checked = true;
  toggle.listeners.change[0].call(toggle);
  assert.ok(document.getElementById('data-container').classes.has('own-only'));
  await click('copy-all');
  assert.deepEqual(copied, ['https://example.test/new?id=1\nhttps://example.test/checkout?cart=1', 'https://example.test/new?id=1']);
  assert.equal(state.stored.endpoints.length, 2);
});

test('a scan reports what it could not read', async () => {
  const loads = [{ unreadScripts: 2 }, { unreadFrames: 1 }, { unreadScripts: 1, unreadFiles: 2, unreadFrames: 3, skippedScripts: 5, skippedMaps: 1 }];
  const { click, status } = scanContext({ loaded: () => loadedPage(loads.shift())() });
  await click('find-endpoints');
  assert.equal(status(), '2 scripts could not be read, so results may be incomplete.');
  await click('scan-again');
  assert.equal(status(), '1 embedded frame could not be read, so results may be incomplete.');
  await click('scan-again');
  assert.equal(status(), '1 script, 2 later-loaded files, and 3 embedded frames could not be read, so results may be incomplete. '
    + '5 later-loaded scripts and 1 source map have not been read yet, to limit requests.');
});

test('Read more files adds to the results and disappears when nothing is left', async () => {
  const more = { source: 'more.js', url: 'https://example.test/more.js', text: '"/more"', base: 'https://example.test/page' };
  const batches = [
    { sources: [more], skippedMaps: 0 },
    { sources: [], skippedMaps: 0 },
  ];
  let active;
  const loaded = loadedPage({ skippedScripts: 2, skippedMaps: 1, loadMore: async () => {
    active = ['read-more', 'scan-again', 'clear-results'].map(id => document.getElementById(id).disabled);
    return loadedPage(batches.shift())();
  } });
  const { document, state, click, rows, status } = scanContext({ loaded });
  const button = document.getElementById('read-more');
  await click('find-endpoints');
  assert.equal(button.style.display, 'block');
  assert.equal(button.textContent, 'Read more files (3)');

  await click('read-more');
  assert.deepEqual(active, [true, true, true]);
  assert.deepEqual(['read-more', 'scan-again', 'clear-results'].map(id => document.getElementById(id).disabled), [false, false, false]);
  assert.deepEqual(rows('endpoints'), [['https://example.test/new?id=1', 'Found in: app.js'], ['https://example.test/more', 'Found in: more.js']]);
  assert.equal(state.loads, 1);
  assert.equal(state.saves, 2);
  assert.equal(button.style.display, 'none');
  assert.equal(status(), '');
});

test('a failed Read more files keeps the results and says what to do', async () => {
  const { document, state, click, rows, status } = scanContext({
    loaded: loadedPage({ skippedScripts: 2, loadMore: async () => { throw new Error('moved'); } }),
  });
  await click('find-endpoints');
  await click('read-more');
  assert.equal(rows('endpoints').length, 1);
  assert.equal(state.saves, 1);
  assert.equal(status(), 'More files could not be read. Press Rescan to start again.');
  assert.equal(document.getElementById('read-more').style.display, 'none');
  assert.equal(document.getElementById('scan-again').disabled, false);
});

test('Google client IDs saved under the old name are relabelled', async () => {
  const { context } = scanContext({ stored: { secrets: [{ name: 'Google User Content API Key', secret: 'x' }] }, loaded: loadedPage() });
  assert.deepEqual(plain((await context.getDomainData('example.test')).secrets), [{ name: 'Google OAuth Client ID (public by design)', secret: 'x' }]);
});

test('allowing other sites hides the notice and rescans open results', async () => {
  const { document, state, click } = scanContext({ loaded: loadedPage() });
  await click('find-endpoints');
  assert.equal(document.getElementById('other-sites').style.display, 'block');
  await click('allow-other-sites');
  assert.equal(document.getElementById('other-sites').style.display, 'none');
  assert.equal(state.loads, 2);
});

// Firefox gives access to the clicked tab through optional_host_permissions, so activeTab is not needed.
test('the manifest asks only for permissions the extension uses', () => {
  const manifest = JSON.parse(readFileSync(path.join(root, 'Firefox/manifest.json'), 'utf8'));
  assert.deepEqual(manifest.permissions, ['storage', 'scripting']);
  assert.deepEqual(manifest.optional_host_permissions, ['*://*/*']);
  assert.equal(manifest.host_permissions, undefined);
});

test('spreadsheet export shortens oversized cells and explains empty or failed exports', async () => {
  const document = documentMock();
  const written = [];
  let data = { endpoints: [], params: ['p'.repeat(40000)], secrets: [{ name: 'old', secret: 's'.repeat(40000) }] };
  const context = vm.createContext({
    document, URL, console: { ...console, error() {} },
    browser: {
      tabs: { query: async () => [{ url: 'https://example.test/' }] },
      storage: { local: { get: async () => ({ 'example.test': data }) } },
    },
  });
  vm.runInContext(readFileSync(path.join(root, 'Firefox/xlsx.full.min.js'), 'utf8'), context);
  load(context, 'stored_results.js', 'dropdown.js');
  const { XLSX } = context;
  context.XLSX = { utils: XLSX.utils, writeFile: book => written.push(XLSX.write(book, { type: 'array', bookType: 'xlsx' })) };
  const click = () => document.getElementById('download-all-data').listeners.click[0]();
  const status = document.getElementById('loading-progress');

  await click();
  assert.equal(written.length, 1);
  data = { endpoints: [], params: [], secrets: [] };
  await click();
  assert.equal(written.length, 1);
  assert.equal(status.textContent, 'There are no results to export.');
  data = { endpoints: [{ endpoint: 'https://example.test/' }] };
  context.XLSX.writeFile = () => { throw new Error('synthetic'); };
  await click();
  assert.equal(status.textContent, 'That action could not be completed.');
  assert.equal(status.style.display, 'flex');
});
