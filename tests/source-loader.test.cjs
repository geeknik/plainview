const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const root = path.resolve(__dirname, '..');
const plain = value => JSON.parse(JSON.stringify(value));
const SITE = 'https://example.test';
const CDN = 'https://cdn.test';

function createContext(extra = {}) {
  const context = vm.createContext({ URL, TextDecoder, AbortSignal, atob, setTimeout, clearTimeout, console, ...extra });
  for (const file of ['chunk_names.js', 'hidden_code.js', 'source_loader.js']) {
    vm.runInContext(readFileSync(path.join(root, 'Firefox', file), 'utf8'), context);
  }
  return context;
}

const page = (overrides = {}) => ({ url: `${SITE}/app/page`, base: `${SITE}/app/page`, html: '', scripts: [], fields: [], childFrames: 0, ...overrides });

// Loads a page whose files are given as { url: text | { status, type, text } | 'hang' }.
async function loadPage({ documents = [page()], files = {}, allowed = false, frames = async () => documents, limits = {}, tabUrl = () => documents[0].url }) {
  const requests = [];
  const progress = [];
  let where = 'popup';
  const context = createContext({
    canReadOtherSites: async () => allowed,
    fetch: async (url, options) => {
      const from = where;
      requests.push({ url, from, options });
      const file = files[url];
      if (file === 'hang') {
        return new Promise((_, reject) => options.signal.addEventListener('abort', () => reject(new Error('aborted'))));
      }
      if (file === undefined) return new Response('missing', { status: 404 });
      const { text = file, status = 200, type = 'text/javascript', headers = {} } = file;
      return new Response(text, { status, headers: { 'content-type': type, ...headers } });
    },
    browser: { tabs: { get: async () => ({ url: tabUrl() }) }, scripting: { executeScript: async ({ target, func, args }) => {
      if (func) {
        where = 'page';
        const running = func(...args);
        where = 'popup';
        return [{ frameId: 0, result: await running }];
      }
      const results = target.allFrames ? await frames() : [documents[0]];
      return results.map((result, frameId) => ({ frameId, result }));
    } } },
  });
  vm.runInContext(`Object.assign(LOAD_LIMITS, ${JSON.stringify(limits)})`, context);
  const loaded = await context.loadSources({ id: 7, url: documents[0].url }, message => progress.push(message));
  const shown = result => ({
    ...plain(result), requests, progress, urls: requests.map(({ url }) => url),
    loadMore: async () => {
      requests.length = 0;
      return shown(await result.loadMore(message => progress.push(message)));
    },
  });
  return shown(loaded);
}

const chunkNames = (text, ids = []) => [...createContext().findChunkNames(text, ids)];
const scriptUrls = (text, url = `${SITE}/js/main.js`) => [...createContext().findScriptUrls({ url, text, base: `${SITE}/page` }, [])];

test('chunk names are read from the forms that webpack writes', () => {
  // Taken from webpack 5 builds with several, one, named, and development chunks.
  assert.deepEqual(chunkNames('t.u=e=>"static/js/"+(e===884?"admin":e)+"."+{488:"d838483b",884:"4db11c84"}[e]+".chunk.js",t.o=1'),
    ['static/js/488.d838483b.chunk.js', 'static/js/admin.4db11c84.chunk.js']);
  assert.deepEqual(chunkNames('t.u=e=>"js/"+({__proto__:null,528:"reports"}[e]||e)+"."+{488:"f0",528:"b5"}[e]+".js"').sort(),
    ['js/488.f0.js', 'js/reports.b5.js']);
  assert.deepEqual(chunkNames('t.u=e=>`js/`+e+`.9767ab40.js`,t.o=1', ['488']), ['js/488.9767ab40.js']);
  assert.deepEqual(chunkNames('t.u=e=>`js/${e}.${{1e3:"aa"}[e]}.js`'), ['js/1000.aa.js']);
  assert.deepEqual(chunkNames('t.u=function(e){return""+e+".js"}', ['main']), ['main.js']);
  assert.deepEqual(chunkNames('__webpack_require__.u = (chunkId) => {\n// comment\nreturn "" + chunkId + ".js";\n};', ['a_js']), ['a_js.js']);
});

test('page code in chunk names is never run, and unknown forms are ignored', () => {
  for (const text of ['t.u=e=>alert(1)+".js"', 't.u=e=>e.constructor+".js"', 't.u=e=>globalThis+".js"', 't.u=e=>"a"+({}[e])+".js"',
    't.u=e=>{fetch("/x");return e+".js"}', 't.u=e=>"unterminated', 't.u=e=>' + '('.repeat(100000)]) {
    assert.deepEqual(chunkNames(text, ['constructor', '__proto__', '1']), [], text.slice(0, 40));
  }
});

test('hostile chunk names and source maps finish quickly', () => {
  const start = performance.now();
  chunkNames(`t.u=e=>\`${'${e}'.repeat(5000)}.js\``, ['1', '2']);
  chunkNames('t.u=e=>({'.repeat(50000), ['1']);
  chunkNames(`t.u=e=>${'"a"+'.repeat(100000)}e`, ['1']);
  scriptUrls('import '.repeat(50000) + '"/a'.repeat(50000) + '.e('.repeat(50000) + '"/' + 'a'.repeat(500000));
  createContext().findSourceMap({ url: `${SITE}/a.js`, text: '//# sourceMappingURL='.repeat(50000) });
  assert.ok(performance.now() - start < 3000);
});

test('script addresses resolve against the right place', () => {
  assert.deepEqual(scriptUrls('import("./a.js");import"../b.js";export*from"./c.mjs";import("lodash")'),
    [`${SITE}/js/a.js`, `${SITE}/b.js`, `${SITE}/js/c.mjs`]);
  assert.deepEqual(scriptUrls('new Worker("work.js");x="/static/d.js?v=1";y="/static/e.js";z="/node_modules/f.js";w="g.js"'),
    [`${SITE}/work.js`, `${SITE}/static/e.js`]);
  assert.deepEqual(scriptUrls('new Worker(new URL("w.js",import.meta.url));new URL(`v.js`,``+import.meta.url).href;new URL("n.js",x)'),
    [`${SITE}/js/w.js`, `${SITE}/js/v.js`]);
  assert.deepEqual(scriptUrls('"static/chunks/h-1.js"', `${CDN}/x/_next/static/chunks/main.js`), [`${CDN}/x/_next/static/chunks/h-1.js`]);
  assert.deepEqual(scriptUrls('t.p="/app/";t.u=e=>"js/"+{1:"i"}[e]+".js"'), [`${SITE}/app/js/i.js`]);
  assert.deepEqual(scriptUrls('t.u=e=>"js/"+{1:"j"}[e]+".js"'), [`${SITE}/js/j.js`]);
});

test('later-loaded scripts are followed, with their source maps', async () => {
  const map = { version: 3, sources: ['webpack://app/./src/api.ts', 'webpack://app/./node_modules/lib/a.js', 'x'], sourcesContent: ['original', 'library', null] };
  const main = `${SITE}/js/main.js`;
  const { sources, urls, requests, progress } = await loadPage({
    documents: [page({ scripts: [main] })],
    files: {
      [main]: 'import("./a.js")', [`${SITE}/js/a.js`]: 'import("./b.js"),import("./main.js"),import("./gone.js")\n//# sourceMappingURL=a.js.map',
      [`${SITE}/js/b.js`]: 'b', [`${SITE}/js/a.js.map`]: { text: ")]}'\n" + JSON.stringify(map), type: 'application/json' },
    },
  });
  assert.deepEqual(sources.map(({ source }) => source),
    ['HTML', `src/api.ts (original source in ${SITE}/js/a.js.map)`, main, `${SITE}/js/a.js`, `${SITE}/js/b.js`]);
  assert.equal(sources[1].text, 'original');
  assert.equal(new Set(urls).size, urls.length);
  assert.ok(requests.every(({ from, options }) => from === 'page' && options.credentials === 'same-origin'));
  assert.deepEqual(progress, ['Reading 1 later-loaded script...', 'Reading 2 later-loaded scripts...', 'Reading 1 source map...']);
});

test('embedded and sectioned source maps are read, and broken ones ignored', () => {
  const context = createContext();
  const map = JSON.stringify({ sections: [{ map: { sources: ['../src/é.js'], sourcesContent: ['é'] } }, null, { map: { sources: 5 } }] });
  const url = `data:application/json;charset=utf-8;base64,${Buffer.from(map).toString('base64')}`;
  const found = context.findSourceMap({ url: `${SITE}/a.js`, text: `x\n//# sourceMappingURL=${url}\n` });
  assert.deepEqual(plain(context.readSourceMap(found.text, 10)), [{ name: 'src/é.js', text: 'é' }]);
  assert.equal(context.findSourceMap({ url: `${SITE}/a.js`, text: 'const s = "sourceMappingURL=x"' }), null);
  assert.equal(context.findSourceMap({ url: `${SITE}/a.js`, text: '//# sourceMappingURL=data:x;base64,%%%' }), null);
  for (const text of ['', 'not json', 'null', '[]', '{"sources":[{}],"sourcesContent":["x"]}']) {
    assert.deepEqual(plain(context.readSourceMap(text, 10)), []);
  }
  const many = JSON.stringify({ sources: Array(50).fill('a.js'), sourcesContent: Array(50).fill('x') });
  assert.equal(context.readSourceMap(many, 10).length, 10);
});

test('hidden code is read only from sites the page already uses, within a limit', async () => {
  const main = `${SITE}/main.js`;
  const { urls, skippedScripts } = await loadPage({
    documents: [page({ scripts: [main] })], allowed: true, limits: { laterScripts: 2 },
    files: { [main]: '"https://internal.test/a.js" "https://192.168.0.1/b.js" "/1.js" "/2.js" "/3.js"\n//# sourceMappingURL=https://other.test/m.map' },
  });
  assert.deepEqual(urls, [main, `${SITE}/1.js`, `${SITE}/2.js`]);
  assert.equal(skippedScripts, 1);
});

test('missing files that answer with a web page are ignored', async () => {
  const main = `${SITE}/main.js`;
  const { sources, unreadScripts } = await loadPage({
    documents: [page({ scripts: [main] })],
    files: { [main]: '"/spa.js"', [`${SITE}/spa.js`]: { text: '"/fallback"', type: 'text/html; charset=utf-8' } },
  });
  assert.equal(sources.length, 2);
  assert.equal(unreadScripts, 0);
});

test('embedded frames are read with their own base, and unread ones counted', async () => {
  const { documents, sources, unreadFrames } = await loadPage({ documents: [
    page({ childFrames: 3, html: 'top' }),
    page({ url: `${CDN}/frame/x`, base: `${CDN}/frame/x`, html: 'cdn', scripts: [`${CDN}/f.js`] }),
    page({ url: 'about:blank', base: 'about:blank', html: 'blank' }),
  ], files: { [`${CDN}/f.js`]: 'f' } });
  assert.deepEqual(sources.map(({ source, base }) => [source, base]), [
    ['HTML', `${SITE}/app/page`], [`HTML of embedded frame ${CDN}/frame/x`, `${CDN}/frame/x`],
    ['HTML of embedded frame about:blank', `${SITE}/app/page`], [`${CDN}/f.js`, `${CDN}/frame/x`],
  ]);
  assert.equal(documents.length, 3);
  assert.equal(unreadFrames, 1);
});

test('frames and scripts that never answer do not block the scan', async () => {
  const { sources, unreadScripts, unreadFrames } = await loadPage({
    documents: [page({ childFrames: 1, scripts: [`${SITE}/hang.js`, `${SITE}/ok.js`, `${SITE}/gone.js`] })],
    files: { [`${SITE}/hang.js`]: 'hang', [`${SITE}/ok.js`]: 'ok' },
    frames: () => new Promise(() => {}), limits: { framesMs: 20, scriptsMs: 50 },
  });
  assert.deepEqual(sources.map(({ text }) => text), ['', 'ok']);
  assert.equal(unreadScripts, 2);
  assert.equal(unreadFrames, 1);
});

test('other sites are read from the popup only with permission, without cookies or a referrer', async () => {
  const documents = [page({ scripts: [`${CDN}/app.js`, `${SITE}/own.js`, 'http://[bad', 'file:///etc/hosts'] })];
  const files = { [`${CDN}/app.js`]: 'café', [`${SITE}/own.js`]: 'own' };
  const denied = await loadPage({ documents, files });
  assert.ok(denied.requests.every(({ from }) => from === 'page'));

  const allowed = await loadPage({ documents, files, allowed: true });
  const popup = allowed.requests.filter(({ from }) => from === 'popup');
  assert.deepEqual(popup.map(({ url }) => url), [`${CDN}/app.js`]);
  assert.equal(popup[0].options.credentials, 'omit');
  assert.equal(popup[0].options.referrerPolicy, 'no-referrer');
  assert.deepEqual(allowed.sources.map(({ text }) => text).sort(), ['', 'café', 'own']);
  assert.equal(allowed.unreadScripts, 2);
});

test('files share a size limit', async () => {
  const urls = [`${SITE}/1.js`, `${SITE}/2.js`];
  const { sources, unreadScripts } = await loadPage({
    documents: [page({ scripts: urls })], limits: { bytes: 1500 }, files: Object.fromEntries(urls.map(url => [url, 'x'.repeat(1000)])),
  });
  assert.equal(sources.length, 2);
  assert.equal(unreadScripts, 1);
});

// One script that names `count` later-loaded scripts, each with a source map.
function bigSite(count) {
  const names = Array.from({ length: count }, (_, i) => `c${i}`);
  const files = { [`${SITE}/main.js`]: names.map(name => `"/${name}.js"`).join() };
  for (const name of names) {
    files[`${SITE}/${name}.js`] = `code\n//# sourceMappingURL=${name}.js.map`;
    files[`${SITE}/${name}.js.map`] = JSON.stringify({ sources: [`src/${name}.ts`], sourcesContent: ['original'] });
  }
  return { documents: [page({ scripts: [`${SITE}/main.js`] })], files };
}
const readable = ({ sources }) => sources.map(({ source }) => source.split(' (')[0]);

test('scripts cannot use up the limit for source maps, and reading more continues without repeats', async () => {
  const first = await loadPage({ ...bigSite(5), limits: { laterScripts: 3, sourceMaps: 2 } });
  assert.deepEqual(readable(first), ['HTML', 'src/c0.ts', 'src/c1.ts', `${SITE}/main.js`, `${SITE}/c0.js`, `${SITE}/c1.js`, `${SITE}/c2.js`]);
  assert.deepEqual([first.skippedScripts, first.skippedMaps, first.unreadFiles], [2, 1, 0]);

  const second = await first.loadMore();
  assert.deepEqual(second.urls, ['c3.js', 'c4.js', 'c2.js.map', 'c3.js.map'].map(name => `${SITE}/${name}`));
  assert.deepEqual(readable(second), ['src/c2.ts', 'src/c3.ts', `${SITE}/c3.js`, `${SITE}/c4.js`]);
  assert.deepEqual([second.skippedScripts, second.skippedMaps], [0, 1]);

  const third = await second.loadMore();
  assert.deepEqual(third.urls, [`${SITE}/c4.js.map`]);
  assert.deepEqual([third.skippedScripts, third.skippedMaps], [0, 0]);
  assert.deepEqual((await third.loadMore()).urls, []);
});

test('scripts found in the last round are offered, not dropped', async () => {
  const main = `${SITE}/0.js`;
  const files = Object.fromEntries([0, 1, 2, 3].map(i => [`${SITE}/${i}.js`, `"/${i + 1}.js"`]));
  const first = await loadPage({ documents: [page({ scripts: [main] })], files, limits: { hiddenRounds: 2 } });
  assert.equal(first.skippedScripts, 1);
  assert.deepEqual((await first.loadMore()).urls, [`${SITE}/3.js`, `${SITE}/4.js`]);
});

test('later-loaded files that fail are counted, but files that do not exist are not', async () => {
  const { unreadFiles, unreadScripts, skippedScripts } = await loadPage({
    documents: [page({ scripts: [`${SITE}/main.js`] })],
    files: {
      [`${SITE}/main.js`]: '"/error.js" "/denied.js" "/missing.js" "/page.js"',
      [`${SITE}/error.js`]: { text: 'x', status: 500 }, [`${SITE}/denied.js`]: { text: 'x', status: 403 },
      [`${SITE}/page.js`]: { text: '<p>', type: 'text/html' },
    },
  });
  assert.deepEqual([unreadFiles, unreadScripts, skippedScripts], [2, 0, 0]);
});

test('files stopped by a limit are offered once more, then counted as unread', async () => {
  const documents = [page({ scripts: [`${SITE}/main.js`] })];
  const slow = await loadPage({ documents, files: { [`${SITE}/main.js`]: '"/hang.js"', [`${SITE}/hang.js`]: 'hang' }, limits: { hiddenMs: 40 } });
  assert.deepEqual([slow.skippedScripts, slow.unreadFiles], [1, 0]);
  const again = await slow.loadMore();
  assert.deepEqual([again.skippedScripts, again.unreadFiles], [0, 1]);

  const files = { [`${SITE}/main.js`]: '"/a.js" "/b.js"', [`${SITE}/a.js`]: 'a'.repeat(1000), [`${SITE}/b.js`]: 'b'.repeat(1000) };
  const large = await loadPage({ documents, files, limits: { bytes: 1500 } });
  assert.deepEqual([large.skippedScripts, large.unreadFiles], [1, 0]);
  const rest = await large.loadMore();
  assert.deepEqual([rest.sources.length, rest.skippedScripts, rest.unreadFiles], [1, 0, 0]);
});

test('reading more stops when the tab has moved to another site', async () => {
  let tabUrl = `${SITE}/app/page`;
  const first = await loadPage({ ...bigSite(3), limits: { laterScripts: 1 }, tabUrl: () => tabUrl });
  tabUrl = `${SITE}/other#x`;
  const second = await first.loadMore();
  assert.equal(second.skippedScripts, 1);
  for (const moved of ['https://elsewhere.test/', undefined]) {
    tabUrl = moved;
    await assert.rejects(second.loadMore(), /page has changed/);
    assert.deepEqual(second.requests, []);
  }
});

test('no more files are requested once a limit is reached, and one huge file does not block the rest', async () => {
  const names = Array.from({ length: 40 }, (_, i) => `${SITE}/${i}.js`);
  const files = { [`${SITE}/main.js`]: names.map(name => `"${name}"`).join(), ...Object.fromEntries(names.map(name => [name, 'ok'])) };
  files[names[0]] = 'x'.repeat(5000);
  const documents = [page({ scripts: [`${SITE}/main.js`] })];
  let batch = await loadPage({ documents, files, limits: { bytes: 3000 } });
  const requested = [...batch.urls];
  assert.ok(requested.length < 30, `${requested.length} requests`);
  let read = batch.sources.length - 2;
  for (let press = 0; press < 4 && batch.skippedScripts; press++) {
    batch = await batch.loadMore();
    requested.push(...batch.urls);
    read += batch.sources.length;
  }
  assert.deepEqual([read, batch.skippedScripts, batch.unreadFiles], [39, 0, 1]);
  assert.equal(requested.filter(url => url === names[0]).length, 2);
  assert.equal(requested.filter(url => url === names[39]).length, 1);
});

test('a source map named only by the server is read', async () => {
  const script = `${SITE}/js/a.js`;
  const map = JSON.stringify({ version: 3, sources: ['src/a.ts'], sourcesContent: ['original'] });
  const { sources, urls, documents } = await loadPage({
    // The browser also lists what an earlier scan read.
    documents: [page({ scripts: [script], requests: [`${SITE}/js/a.js.map`, `${SITE}/api/x`] })],
    files: { [script]: { text: 'code', headers: { sourcemap: 'a.js.map' } }, [`${SITE}/js/a.js.map`]: map },
  });
  assert.deepEqual(urls, [script, `${SITE}/js/a.js.map`]);
  assert.ok(sources.some(({ text }) => text === 'original'));
  assert.deepEqual(documents[0].requests, [`${SITE}/api/x`]);
});
