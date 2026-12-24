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
async function loadPage({ documents = [page()], files = {}, allowed = false, frames = async () => documents, limits = {} }) {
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
      const { text = file, status = 200, type = 'text/javascript' } = file;
      return new Response(text, { status, headers: { 'content-type': type } });
    },
    browser: { scripting: { executeScript: async ({ target, func, args }) => {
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
  return { ...plain(loaded), requests, progress, urls: requests.map(({ url }) => url) };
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
  const { urls, skippedFiles } = await loadPage({
    documents: [page({ scripts: [main] })], allowed: true, limits: { hiddenFiles: 2 },
    files: { [main]: '"https://internal.test/a.js" "https://192.168.0.1/b.js" "/1.js" "/2.js" "/3.js"\n//# sourceMappingURL=https://other.test/m.map' },
  });
  assert.deepEqual(urls, [main, `${SITE}/1.js`, `${SITE}/2.js`]);
  assert.equal(skippedFiles, 1);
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
