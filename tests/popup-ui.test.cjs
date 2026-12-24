const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const root = path.resolve(__dirname, '..');

function element() {
  return {
    style: {},
    listeners: {},
    children: [],
    ownText: '',
    classList: { add() {} },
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
  vm.runInContext(readFileSync(path.join(root, 'Firefox/dropdown.js'), 'utf8'), context);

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
  vm.runInContext(readFileSync(path.join(root, 'Firefox/dropdown.js'), 'utf8'), context);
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
  vm.runInContext(readFileSync(path.join(root, 'Firefox/dropdown.js'), 'utf8'), context);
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

test('empty result messages replace stale stored values', async () => {
  const document = documentMock();
  let stored = {
    endpoints: [{ endpoint: 'https://example.test/old' }],
    params: ['old'],
    secrets: [{ name: 'old', secret: 'old' }],
  };
  const listeners = [];
  const browser = {
    tabs: { query: async () => [{ id: 7, url: 'https://example.test/' }] },
    storage: { local: {
      get: async () => ({ 'example.test': stored }),
      set: async value => { stored = value['example.test']; },
    } },
    runtime: { onMessage: {
      addListener(listener) { listeners.push(listener); },
      removeListener(listener) { listeners.splice(listeners.indexOf(listener), 1); },
    } },
  };
  const context = vm.createContext({
    document, browser, URL, console, setTimeout, clearTimeout,
    CustomEvent: class CustomEvent {
      constructor(type, options) { this.type = type; this.detail = options.detail; }
    },
  });
  vm.runInContext(readFileSync(path.join(root, 'Firefox/popup.js'), 'utf8'), context);
  await context.handleReturnResults({ data: [], params: [] }, 'example.test');
  await context.handleReturnSecrets({ data: [] }, 'example.test');
  assert.deepEqual(JSON.parse(JSON.stringify(stored)), { endpoints: [], params: [], secrets: [] });

  vm.runInContext("activeScan = { tabId: 7, domain: 'example.test' }", context);
  const wait = context.waitForResult('returnResults', 7);
  const message = { action: 'returnResults', data: [{ endpoint: 'https://example.test/new' }], params: [] };
  listeners[0](message, { tab: { id: 8 } });
  assert.equal(stored.endpoints.length, 0);
  listeners[0](message, { tab: { id: 7 } });
  await wait;
  assert.equal(stored.endpoints[0].endpoint, 'https://example.test/new');

  listeners[0]({ action: 'returnSecrets', data: [{ name: 'sample', secret: 'synthetic' }] }, { tab: { id: 7 } });
  await new Promise(resolve => setImmediate(resolve));
  await context.waitForResult('returnSecrets', 7);
  assert.equal(stored.secrets[0].secret, 'synthetic');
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
  vm.runInContext(readFileSync(path.join(root, 'Firefox/popup.js'), 'utf8'), context);
  await new Promise(resolve => setImmediate(resolve));
  const clear = document.getElementById('clear-results');
  assert.equal(document.getElementById('data-container').style.display, 'block');

  vm.runInContext("activeScan = { tabId: 7, domain: 'example.test' }", context);
  await clear.listeners.click[0].call(clear);
  assert.equal(removeCalls, 0);

  vm.runInContext('activeScan = null', context);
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
  vm.runInContext(readFileSync(path.join(root, 'Firefox/popup.js'), 'utf8'), context);
  vm.runInContext(readFileSync(path.join(root, 'Firefox/search.js'), 'utf8'), context);
  await new Promise(resolve => setImmediate(resolve));
  for (const type of ['endpoints', 'params', 'secrets']) {
    document.getElementById('search-' + type).value = 'new';
  }

  await context.handleReturnResults({
    data: [{ endpoint: 'https://example.test/old' }, { endpoint: 'https://example.test/new' }],
    params: ['old', 'new'],
  }, 'example.test');
  await context.handleReturnSecrets({
    data: [{ name: 'old', secret: 'old' }, { name: 'new', secret: 'new' }],
  }, 'example.test');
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
  vm.runInContext(readFileSync(path.join(root, 'Firefox/popup.js'), 'utf8'), context);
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

test('unread scripts are reported after a scan', async () => {
  const { context, document, display } = popupContext({});
  await context.handleReturnSecrets({ data: [], unread: 2 }, 'example.test');
  assert.equal(display('loading-progress'), 'flex');
  assert.match(document.getElementById('loading-progress').textContent, /^2 scripts could not be read/);
  await context.handleReturnSecrets({ data: [], unread: 0 }, 'example.test');
  assert.equal(display('loading-progress'), 'none');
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
  vm.runInContext(readFileSync(path.join(root, 'Firefox/dropdown.js'), 'utf8'), context);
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
