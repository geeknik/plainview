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
async function runScanner(file, { url, html = '', stored, scripts = {}, fetched = [], fields = [], baseURI = url, missing = [] }) {
  const location = new URL(url);
  const messages = [];
  const context = vm.createContext({
    URL, console,
    window: { location },
    document: {
      baseURI,
      documentElement: { outerHTML: html },
      getElementsByTagName: () => Object.keys(scripts).map(src => ({ src })),
      querySelectorAll: () => fields.map(field => ({ type: 'text', getAttribute: () => field.name, ...field })),
    },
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
  missing.push(...await load('page_source.js'));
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
  assert.deepEqual(await scanEndpoints('https://example.test:8443/', '"https://api.test/v1"'), ['https://api.test/v1']);
  assert.deepEqual(await scanEndpoints('https://example.test:8443/', '"//" "https://..."'), []);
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
  const missing = [];
  const message = await runScanner(['endpoint_finder.js', 'secrets_finder.js'], {
    url: 'https://example.test/', fetched, missing,
    scripts: {
      'https://example.test/app.js': `"${KEY}"`,
      'https://example.test/gone.js': { status: 404, text: '"AKIA4444444444444444"' },
    },
  });
  assert.deepEqual(fetched, ['https://example.test/app.js', 'https://example.test/gone.js']);
  assert.deepEqual(message.data.map(({ secret }) => secret), [KEY]);
  assert.deepEqual(missing, ['https://example.test/gone.js']);
});

test('a script that never answers does not block the other results', async () => {
  const missing = [];
  const { data } = await runScanner('endpoint_finder.js', {
    url: 'https://example.test/', missing, html: '"/control"',
    scripts: { 'https://example.test/hang.js': { hang: true }, 'https://example.test/app.js': '"/from-script"' },
  });
  assert.deepEqual(data.map(({ endpoint }) => endpoint), ['https://example.test/control', 'https://example.test/from-script']);
  assert.deepEqual(missing, ['https://example.test/hang.js']);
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

const ORIGIN = 'https://example.test';
const endpointsIn = html => scanEndpoints(`${ORIGIN}/app/page`, html);

test('quoted full URLs are found, except XML namespaces', async () => {
  assert.deepEqual(await endpointsIn('fetch("https://api.test/v1?a=1"); x=\'HTTP://old.test/x\'; "http://www.w3.org/2000/svg" "https://"'),
    ['https://api.test/v1?a=1', 'HTTP://old.test/x']);
  assert.deepEqual(await endpointsIn(String.raw`{"next":"https:\/\/api.test\/v2?a=1\u0026b=2"}`), ['https://api.test/v2?a=1&b=2']);
});

test('serialized attribute links keep every parameter', async () => {
  const message = await runScanner('endpoint_finder.js', { url: `${ORIGIN}/`, html: '<a href="/list?one=1&amp;two=2">x</a>' });
  assert.deepEqual(message.data.map(({ endpoint }) => endpoint), [`${ORIGIN}/list?one=1&two=2`]);
  assert.deepEqual(message.params, ['one', 'two']);
});

test('paths may contain templates, placeholders, and escapes', async () => {
  const paths = ['/users/${id}/posts', '/items/:id', '/a%20b', '/@me', '/tilde~', '/x,y', '/q?a[]=1'];
  assert.deepEqual(await endpointsIn(paths.map(value => `\`${value}\``).join(';')), paths.map(value => ORIGIN + value));
});

test('relative API paths resolve against the document base', async () => {
  assert.deepEqual(await endpointsIn('"api/v1/x" "v2/users" "text/plain" "lodash/fp" "MM/DD/YYYY"'),
    [`${ORIGIN}/app/api/v1/x`, `${ORIGIN}/app/v2/users`]);
  const { data } = await runScanner('endpoint_finder.js', { url: `${ORIGIN}/`, baseURI: 'https://base.test/sub/', html: '"api/x" "/y"' });
  assert.deepEqual(data.map(({ endpoint }) => endpoint).sort(), ['https://base.test/sub/api/x', 'https://base.test/y']);
});

test('embedded data and code fragments are not endpoints', async () => {
  assert.deepEqual(await endpointsIn(`"/9j/${'A'.repeat(5000)}" "/>" "/*" "/ x" "/)" "/,"`), []);
});

test('trailing underscores are kept and trailing slashes merge', async () => {
  assert.deepEqual(await endpointsIn('"/foo_" "/__init__" "/users/" "/users" "/q?"'),
    ['/foo_', '/__init__', '/users', '/q'].map(value => ORIGIN + value));
});

test('parameters exclude fragments and template code, and include fields outside forms', async () => {
  const { params } = await runScanner('endpoint_finder.js', {
    url: `${ORIGIN}/?page=1#section`, html: '`/p?tab#frag` `/#/route?hash=/a?nested=1` `/t?${name}=1&ok=${a&&b}`',
    fields: [{ name: 'loose' }, { name: 'go', type: 'submit' }, { name: '' }, { name: 'tab' }],
  });
  assert.deepEqual(params, ['tab', 'hash', 'ok', 'loose', 'page']);
});

test('endpoint scanning stays fast on large and hostile input', async () => {
  const html = Array.from({ length: 20000 }, (_, i) => `"/path/${i}?p${i}=1"`).join(' ') + '"/a'.repeat(50000) + `"/${'a'.repeat(500000)}`;
  const start = performance.now();
  const { data } = await runScanner('endpoint_finder.js', { url: `${ORIGIN}/`, html });
  assert.ok(data.length >= 20000);
  assert.ok(performance.now() - start < 2000);
});

async function secretsIn(html) {
  return (await runScanner('secrets_finder.js', { url: `${ORIGIN}/`, html })).data;
}

// Samples are assembled here so that no credential-shaped text is stored in the repository.
const rep = (char, count) => char.repeat(count);
const uuid = [8, 4, 4, 4, 12].map(length => rep('a', length)).join('-');
const pem = type => `-----BEGIN ${type}PRIVATE KEY-----\n${rep('A', 64)}\n${rep('B', 20)}==\n-----END ${type}PRIVATE KEY-----`;
const formats = {
  'AWS API Key': ['AKIA' + rep('A', 16), 'ASIA' + rep('B', 16)],
  'GitHub Token': [...'pousr'].map(kind => `gh${kind}_${rep('a', 36)}`).concat(`github_pat_${rep('a', 22)}_${rep('b', 59)}`),
  'Slack Token': [
    ['xoxb', rep('1', 12), rep('2', 13), rep('c', 24)], ['xoxp', rep('1', 12), rep('2', 12), rep('3', 12), rep('d', 32)],
    ['xoxe', '1', rep('e', 146)],
  ].map(parts => parts.join('-')),
  'JSON Web Token': [`eyJ${rep('a', 20)}.eyJ${rep('b', 20)}.${rep('c', 43)}`],
  'Private Key': ['', 'RSA ', 'EC ', 'OPENSSH '].map(pem),
  'Stripe API Key': ['sk_live_' + rep('a', 24), 'sk_live_' + rep('b', 99)],
  'Stripe Restricted API Key': ['rk_live_' + rep('c', 99)],
};

for (const [name, samples] of Object.entries(formats)) {
  test(`${name} formats are found whole`, async () => {
    for (const secret of samples) assert.deepEqual(await secretsIn(`x="${secret}";`), [{ name, secret }]);
  });
}

test('private keys written with escaped newlines are found', async () => {
  const [{ name }, ...rest] = await secretsIn(JSON.stringify({ key: pem('') }));
  assert.equal(name, 'Private Key');
  assert.equal(rest.length, 0);
});

test('labelled credentials match hyphenated headers, lowercase UUIDs, and JSON in attributes', async () => {
  const value = rep('f', 32);
  assert.deepEqual(await secretsIn(`{"x-api-key":"${value}"}`), [{ name: 'Generic API Key', secret: `api-key":"${value}"` }]);
  assert.deepEqual(await secretsIn(`<div data-c="{&quot;apiKey&quot;:&quot;${value}&quot;}">`),
    [{ name: 'Generic API Key', secret: `apiKey":"${value}"` }]);
  assert.deepEqual(await secretsIn(`heroku_key="${uuid}"`), [{ name: 'Heroku API Key', secret: `heroku_key="${uuid}` }]);
});

test('near misses are not reported as secrets', async () => {
  assert.deepEqual(await secretsIn([
    'ASIA' + rep('B', 17), 'xAKIA' + rep('A', 16), 'xoxb-your-token-here', 'ghp_short', 'eyJhbGciOi.not.jwt',
    '-----BEGIN PRIVATE KEY-----', '-----BEGIN PUBLIC KEY-----', 'sk_live_short', uuid,
  ].map(value => `"${value}"`).join(' ')), []);
});

test('secret scanning stays fast on repeated prefixes', async () => {
  const html = ['eyJ', 'eyJ-', 'ghp_', 'xoxb-1-', 'sk_live_', '-----BEGIN PRIVATE KEY-----', 'ASIA', 'apikey', 'heroku', '1-']
    .map(text => text.repeat(40000)).concat(`-----BEGIN PRIVATE KEY-----${rep('A', 500000)}`).join('\n');
  const start = performance.now();
  await secretsIn(html);
  assert.ok(performance.now() - start < 3000);
});
