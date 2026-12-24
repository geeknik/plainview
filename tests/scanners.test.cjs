const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const root = path.resolve(__dirname, '..');
const KEY = 'AKIA0000000000000000';
const settle = () => new Promise(resolve => setImmediate(resolve));

// Runs a content script against a synthetic page and returns the message it sends.
async function runScanner(file, { url, html, stored, scripts = {} }) {
  const location = new URL(url);
  const timers = [];
  const messages = [];
  const context = vm.createContext({
    URL, console,
    window: { location },
    document: {
      documentElement: { outerHTML: html },
      getElementsByTagName: () => Object.keys(scripts).map(src => ({ src })),
    },
    DOMParser: class { parseFromString() { return { getElementsByTagName: () => [] }; } },
    fetch: async src => ({ text: async () => scripts[src] }),
    setTimeout: callback => timers.push(callback),
    browser: {
      runtime: { sendMessage: message => messages.push(message) },
      storage: { local: {
        // Firefox accepts both forms and always answers after the caller's synchronous code.
        get(_key, callback) {
          const result = settle().then(() => (stored ? { [location.hostname]: stored } : {}));
          return callback ? void result.then(callback) : result;
        },
      } },
    },
  });
  vm.runInContext(readFileSync(path.join(root, 'Firefox', file), 'utf8'), context);
  for (let i = 0; i < 5; i++) await settle();
  timers.forEach(callback => callback());
  await settle();
  assert.equal(messages.length, 1);
  return JSON.parse(JSON.stringify(messages[0]));
}

async function scanEndpoints(url, html) {
  const { data } = await runScanner('endpoint_finder.js', { url, html });
  return data.map(({ endpoint }) => endpoint);
}

test('secrets found on the page survive loading an empty stored record', async () => {
  const message = await runScanner('secrets_finder.js', {
    url: 'http://127.0.0.1:8765/', html: `<script>const k = "${KEY}";</script>`,
    stored: { endpoints: [], params: [], secrets: [] },
  });
  assert.deepEqual(message.data, [{ name: 'AWS API Key', secret: KEY }]);
});

test('secrets merge with stored results without duplicates', async () => {
  const other = { name: 'AWS API Key', secret: 'AKIA1111111111111111' };
  const src = 'http://127.0.0.1:8765/app.js';
  const message = await runScanner('secrets_finder.js', {
    url: 'http://127.0.0.1:8765/', html: `"${KEY}"`,
    stored: { endpoints: [], params: [], secrets: [other, { name: 'AWS API Key', secret: KEY }] },
    scripts: { [src]: '"AKIA2222222222222222"' },
  });
  assert.deepEqual(message.data.map(({ secret }) => secret).sort(),
    [KEY, other.secret, 'AKIA2222222222222222']);
});

test('secrets are reported when the host has no stored record', async () => {
  const message = await runScanner('secrets_finder.js', { url: 'https://example.test/', html: `"${KEY}"` });
  assert.deepEqual(message.data, [{ name: 'AWS API Key', secret: KEY }]);
});

test('relative endpoints keep the page origin, including a nonstandard port', async () => {
  assert.deepEqual(await scanEndpoints('http://127.0.0.1:8765/page', '"/submit" "/api?x=1"'),
    ['http://127.0.0.1:8765/submit', 'http://127.0.0.1:8765/api?x=1']);
  assert.deepEqual(await scanEndpoints('https://example.test/page', '"/submit"'), ['https://example.test/submit']);
  assert.deepEqual(await scanEndpoints('http://[::1]:8765/page', '"/submit"'), ['http://[::1]:8765/submit']);
});

test('endpoints that name their own host are not attached to the page origin', async () => {
  assert.deepEqual(await scanEndpoints('https://example.test:8443/', '"//cdn.test/app.js"'), ['https://cdn.test/app.js']);
  assert.deepEqual(await scanEndpoints('https://example.test:8443/', 'https://api.test/v1'), ['https://api.test/v1']);
  assert.deepEqual(await scanEndpoints('https://example.test:8443/', '"//"'), ['https://example.test:8443']);
});
