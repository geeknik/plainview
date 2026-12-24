const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const root = path.resolve(__dirname, '..');
const KEY = 'AKIA0000000000000000';
const load = (context, ...files) => files.forEach(file =>
  vm.runInContext(readFileSync(path.join(root, 'Firefox', file), 'utf8'), context));
const plain = value => JSON.parse(JSON.stringify(value));

// Reads a synthetic document the way the extension does in each frame.
function readPage({ url, html = '', fields = [], baseURI = url }) {
  const context = vm.createContext({
    window: { location: new URL(url), length: 0 },
    document: {
      baseURI,
      documentElement: { outerHTML: html },
      querySelectorAll: selector => (selector.startsWith('script') ? []
        : fields.map(field => ({ type: 'text', getAttribute: () => field.name, ...field }))),
    },
  });
  return vm.runInContext(readFileSync(path.join(root, 'Firefox/page_source.js'), 'utf8'), context);
}

// Scans one document plus any scripts, given as { url: text }.
function scan({ stored = {}, scripts = {}, ...page }) {
  const context = vm.createContext({ URL });
  load(context, 'endpoint_finder.js', 'secrets_finder.js');
  const document = { ...readPage(page), source: 'HTML' };
  const loaded = {
    documents: [document],
    sources: [{ source: 'HTML', url: document.url, text: document.html, base: document.base },
      ...Object.entries(scripts).map(([source, text]) => ({ source, url: source, text, base: document.base }))],
  };
  const known = { endpoints: [], params: [], secrets: [], ...stored };
  return plain({ ...context.findEndpoints(loaded, known), secrets: context.findSecrets(loaded, known) });
}

const withoutSource = results => results.map(({ source, external, uncertain, ...result }) => result);
const runScanner = async (file, page) => {
  const { endpoints, params, secrets } = scan(page);
  return file === 'endpoint_finder.js'
    ? { data: endpoints, params: params.map(({ param }) => param) }
    : { data: withoutSource(secrets) };
};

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

test('results name their source, and rescans refresh results saved by older versions', () => {
  const app = 'https://example.test/app.js';
  const { endpoints, params, secrets } = scan({
    url: `${ORIGIN}/?page=1`, html: '"/both" "/old"', fields: [{ name: 'field' }],
    scripts: { [app]: `"/both" "/script?id=1" "${KEY}"` },
    stored: { endpoints: [{ endpoint: `${ORIGIN}/old`, source: 'older' }, { endpoint: `${ORIGIN}/gone`, source: 'x.js' }], params: [{ param: 'id' }] },
  });
  const own = { external: false };
  assert.deepEqual(endpoints, [
    { endpoint: `${ORIGIN}/old`, source: 'HTML', ...own }, { endpoint: `${ORIGIN}/gone`, source: 'x.js' },
    { endpoint: `${ORIGIN}/both`, source: 'HTML', ...own }, { endpoint: `${ORIGIN}/script?id=1`, source: app, ...own },
  ]);
  assert.deepEqual(params, [{ param: 'id', source: app, ...own }, { param: 'field', source: 'Form field in HTML', ...own },
    { param: 'page', source: 'Page address', ...own }]);
  assert.deepEqual(secrets, [{ name: 'AWS API Key', secret: KEY, source: app, ...own }]);
});

test('paths from other sites are marked, unless the site itself also uses them', () => {
  const vendor = 'https://cdn.vendor.test/v.js';
  const { endpoints } = scan({
    url: 'https://www.example.test/', html: '',
    scripts: {
      [vendor]: '"/checkout" "/shared" "https://api.vendor.test/v1"',
      'https://static.example.test/own.js': '"/own" "/shared"',
    },
  });
  assert.deepEqual(endpoints, [
    { endpoint: 'https://www.example.test/checkout', source: vendor, external: true, uncertain: true },
    { endpoint: 'https://www.example.test/shared', source: 'https://static.example.test/own.js', external: false },
    { endpoint: 'https://api.vendor.test/v1', source: vendor, external: true },
    { endpoint: 'https://www.example.test/own', source: 'https://static.example.test/own.js', external: false },
  ]);
});

test('sites are compared by registered domain', () => {
  const context = vm.createContext({ URL });
  load(context, 'endpoint_finder.js');
  const same = (a, b) => context.siteOf(`https://${a}/`) === context.siteOf(`https://${b}/`);
  for (const [a, b] of [['www.mapbox.com', 'static-assets.mapbox.com'], ['a.shop.co.uk', 'b.shop.co.uk'], ['127.0.0.1', '127.0.0.1:81'], ['localhost', 'localhost:3000']]) {
    assert.ok(same(a, b), `${a} ${b}`);
  }
  for (const [a, b] of [['www.mapbox.com', 'cdn.weglot.com'], ['a.co.uk', 'b.co.uk'], ['10.0.0.1', '11.0.0.1'], ['notmapbox.com', 'mapbox.com'], ['[::1]', '[::2]']]) {
    assert.ok(!same(a, b), `${a} ${b}`);
  }
});

test('pieces of code are not endpoints', async () => {
  // Taken from a real export: regular expression flags, replacement patterns, and bare placeholders.
  assert.deepEqual(await endpointsIn('"/g," "/gi," "/$" "/$1" "/$s" "/${d}" "/${y}/${b}/${h}" "/${pt(ye[$])}" "https://${host}"'), []);
  const kept = ['/v4/${id}.json', '/styles/v1${h.path}', '/account/$1', '/x,y', '/users/${id}', '/odata/Users(', '/matrix/1,', '/e'];
  assert.deepEqual(await endpointsIn(kept.map(value => `"${value}"`).join(' ')), kept.map(value => ORIGIN + value));
});

test('a rescan removes code pieces saved by older versions', () => {
  const saved = ['/g,', '/$1', '/${y}/${b}', '/kept'].map(path => ({ endpoint: ORIGIN + path }));
  const { endpoints } = scan({ url: ORIGIN, stored: { endpoints: [...saved, { endpoint: 'https://${this.region}.${e}' }] } });
  assert.deepEqual(endpoints, [{ endpoint: `${ORIGIN}/kept` }]);
});

test('a full address settles an uncertain host', () => {
  const [path, full] = ['https://a.vendor.test/1.js', 'https://b.other.test/2.js'];
  const { endpoints } = scan({
    url: 'https://www.example.test/', scripts: { [path]: '"/shared"', [full]: '"https://www.example.test/shared"' },
  });
  assert.deepEqual(endpoints, [{ endpoint: 'https://www.example.test/shared', source: full, external: true }]);
});

test('Mapbox tokens are found and labelled by kind', async () => {
  const token = kind => `${kind}.eyJ${rep('a', 40)}.${rep('b', 22)}`;
  const names = { sk: 'Mapbox Secret Token', tk: 'Mapbox Temporary Token', pk: 'Mapbox Public Token (public by design)' };
  for (const [kind, name] of Object.entries(names)) {
    assert.deepEqual(await secretsIn(`"https://api.mapbox.com/x?access_token=${token(kind)}#1/2"`), [{ name, secret: token(kind) }]);
  }
  assert.deepEqual(await secretsIn(`"task.eyJ${rep('a', 40)}.${rep('b', 22)}" "sk.eyJshort.x" "sk.test"`), []);
});

test('Google client IDs are labelled as public', async () => {
  const id = `123456789012-${rep('a', 32)}.apps.googleusercontent.com`;
  assert.deepEqual(await secretsIn(`"${id}"`), [{ name: 'Google OAuth Client ID (public by design)', secret: id }]);
});

test('an original file replaces its bundle as the source', () => {
  const original = 'src/a.ts (original source in https://example.test/app.js.map)';
  const { endpoints } = scan({
    url: ORIGIN, scripts: { 'https://example.test/app.js': '"/x"' }, stored: {},
  });
  const context = vm.createContext({ URL });
  load(context, 'endpoint_finder.js');
  const again = context.findEndpoints({
    documents: [{ url: ORIGIN, base: ORIGIN, fields: [], source: 'HTML' }],
    sources: [{ source: original, url: 'https://example.test/app.js', text: '"/x"', base: ORIGIN }],
  }, { endpoints, params: [] });
  assert.deepEqual(plain(again.endpoints), [{ endpoint: `${ORIGIN}/x`, source: original, external: false }]);
});
