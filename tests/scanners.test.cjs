const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const root = path.resolve(__dirname, '..');
const KEY = 'AKIA0000000000000000';
const settle = () => new Promise(resolve => setImmediate(resolve));

// Loads a synthetic page, runs a content script on it, and returns the message it sends.
// A script value may be text, { status, text }, or { hang: true } for one that never answers.
async function runScanner(file, { url, html = '', stored, scripts = {}, fetched = [] }) {
  const location = new URL(url);
  const messages = [];
  const context = vm.createContext({
    URL, console,
    window: { location },
    document: {
      baseURI: location.href,
      documentElement: { outerHTML: html },
      getElementsByTagName: () => Object.keys(scripts).map(src => ({ src })),
      querySelectorAll: () => [],
    },
    DOMParser: class { parseFromString() { return { getElementsByTagName: () => [] }; } },
    AbortSignal: {
      timeout() {
        const controller = new AbortController();
        setTimeout(() => controller.abort(), 20);
        return controller.signal;
      },
    },
    fetch: (src, { signal } = {}) => new Promise((resolve, reject) => {
      fetched.push(src);
      const script = scripts[src];
      if (script.hang) return signal.addEventListener('abort', () => reject(new Error('aborted')));
      const status = script.status ?? 200;
      resolve({ ok: status < 400, text: async () => script.text ?? script });
    }),
    browser: {
      runtime: { sendMessage: message => messages.push(message) },
      storage: { local: {
        // Firefox always answers after the caller's synchronous code.
        get: () => settle().then(() => (stored ? { [location.hostname]: stored } : {})),
      } },
    },
  });
  const load = name => vm.runInContext(readFileSync(path.join(root, 'Firefox', name), 'utf8'), context);
  load('page_source.js');
  for (const name of [file].flat()) await load(name);
  assert.equal(messages.length, [file].flat().length);
  return JSON.parse(JSON.stringify(messages.at(-1)));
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

for (const { name, label, min, max } of [
  { name: 'Generic API Key', label: 'api_key', min: 32, max: 45 },
  { name: 'Twitter OAuth', label: 'twitter_secret', min: 35, max: 44 },
]) {
  const scan = async html => (await runScanner('secrets_finder.js', { url: 'https://example.test/', html }))
    .data.filter(result => result.name === name).map(({ secret }) => secret);
  const assignment = (length, char = 'a') => `${label} = "${char.repeat(length)}"`;

  test(`${name} matches only quoted values of a valid length`, async () => {
    for (const length of [min, max]) {
      const [match, ...rest] = await scan(assignment(length));
      assert.ok(match?.endsWith(`"${'a'.repeat(length)}"`), `length ${length}`);
      assert.deepEqual(rest, []);
    }
    for (const length of [min - 1, max + 1]) assert.deepEqual(await scan(assignment(length)), []);
    assert.equal((await scan(`"${label.toUpperCase()}":'${'a'.repeat(min)}'`)).length, 1);
  });

  test(`${name} matches stay short on minified code`, async () => {
    const value = `"${'b'.repeat(min)}"`;
    assert.deepEqual(await scan(`${label};${'x'.repeat(500)}${value}`), []);
    const matches = await scan(`${assignment(min)};${assignment(min, 'b')}`);
    assert.deepEqual(matches, [assignment(min), assignment(min, 'b')]);
  });
}

test('both scanners share one fetch per script and skip error pages', async () => {
  const fetched = [];
  const message = await runScanner(['endpoint_finder.js', 'secrets_finder.js'], {
    url: 'https://example.test/', fetched,
    scripts: {
      'https://example.test/app.js': `"${KEY}"`,
      'https://example.test/gone.js': { status: 404, text: '"AKIA4444444444444444"' },
    },
  });
  assert.deepEqual(fetched, ['https://example.test/app.js', 'https://example.test/gone.js']);
  assert.deepEqual(message.data.map(({ secret }) => secret), [KEY]);
  assert.equal(message.unread, 1);
});

test('a script that never answers does not block the other results', async () => {
  const { data, unread } = await runScanner('endpoint_finder.js', {
    url: 'https://example.test/', html: '"/control"',
    scripts: { 'https://example.test/hang.js': { hang: true }, 'https://example.test/app.js': '"/from-script"' },
  });
  assert.deepEqual(data.map(({ endpoint }) => endpoint), ['https://example.test/control', 'https://example.test/from-script']);
  assert.equal(unread, 1);
});

test('malformed percent escapes in the page URL do not stop the scan', async () => {
  const message = await runScanner('endpoint_finder.js', { url: 'https://example.test/?%E0%A4%A=1&ok=2', html: '"/control"' });
  assert.equal(message.data.length, 1);
  assert.deepEqual(message.params, ['%E0%A4%A', 'ok']);
});

test('named credentials stay short and hostile input scans in linear time', async () => {
  const hex = 'a'.repeat(32);
  const html = [
    `facebook = "${hex}"`, `facebook;${'z'.repeat(500)}"${hex}"`,
    ...['facebook ', 'heroku ', 'twitter ', '1'].map(text => text.repeat(40000)),
  ].join('\n');
  const start = performance.now();
  const { data } = await runScanner('secrets_finder.js', { url: 'https://example.test/', html });
  assert.deepEqual(data, [{ name: 'Facebook OAuth', secret: `facebook = "${hex}"` }]);
  assert.ok(performance.now() - start < 2000);
});
