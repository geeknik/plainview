const assert = require('node:assert/strict');
const { spawn, execFileSync } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { performance } = require('node:perf_hooks');

const root = path.resolve(__dirname, '../..');
const sources = ['benchmarks/search-ui/runner.cjs', 'benchmarks/search-ui/baseline.js', 'benchmarks/search-ui/candidate.js'];
const queries = ['item-0', 'alpha', 'beta', 'item-0001', 'item-0499', 'absent', 'A', ''];
const engines = ['baseline', 'candidate'];
const sizes = [100, 5000];
const rounds = 4;
const trials = 3;

function digest(bytes) { return crypto.createHash('sha256').update(bytes).digest('hex'); }
function sourceDigests() {
  return Object.fromEntries(sources.map(file => [file, digest(fs.readFileSync(path.join(root, file)))]));
}
function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
}
function atomicJson(file, value) {
  const temp = `${file}.tmp`;
  const fd = fs.openSync(temp, 'wx');
  try {
    fs.writeFileSync(fd, JSON.stringify(value, null, 2) + '\n');
    fs.fsyncSync(fd);
  } finally { fs.closeSync(fd); }
  fs.renameSync(temp, file);
}

function preflight(manifest, requireFreshOutput = true) {
  assert.equal(manifest.schema, 1);
  assert.equal(manifest.hypothesis, 'H1');
  assert.deepEqual(manifest.sources, sourceDigests());
  assert.equal(manifest.node, process.version);
  assert.equal(manifest.firefox_version, execFileSync(manifest.firefox_bin, ['--version'], { encoding: 'utf8' }).trim());
  assert.deepEqual(manifest.engines, engines);
  assert.deepEqual(manifest.sizes, sizes);
  assert.deepEqual(manifest.queries, queries);
  assert.equal(manifest.rounds, rounds);
  assert.equal(manifest.trials, trials);
  assert.equal(manifest.seed, 0);
  assert.equal(manifest.workers, 1);
  assert.equal(manifest.timeout_ms, 15000);
  assert.ok(/^[0-9a-f]{40}$/.test(manifest.source_commit));
  for (const file of sources) {
    const archived = execFileSync('git', ['show', `${manifest.source_commit}:${file}`], { cwd: root });
    assert.equal(digest(archived), manifest.sources[file]);
  }
  assert.deepEqual(manifest.resource_budget, { wall_seconds: 180, cpu_seconds: 180, memory_mib: 16384, output_kib: 2048 });
  assert.ok(manifest.output_dir.startsWith('benchmarks/search-ui/runs/'));
  if (requireFreshOutput) assert.ok(!fs.existsSync(path.join(root, manifest.output_dir)));
}

function processGroupUsage(pgid) {
  const lines = execFileSync('ps', ['-axo', 'pgid=,time=,rss='], { encoding: 'utf8' }).trim().split('\n');
  let cpuSeconds = 0, rssKiB = 0;
  for (const line of lines) {
    const parts = line.trim().split(/\s+/);
    if (Number(parts[0]) !== pgid) continue;
    const clock = parts[1].split(':').map(Number);
    cpuSeconds += clock.reduce((sum, part) => sum * 60 + part, 0);
    rssKiB += Number(parts[2]);
  }
  return { cpuSecondsAtReport: cpuSeconds, rssKiBAtReport: rssKiB };
}

function page(size) {
  return `<!doctype html><meta charset="utf-8">
<input id="search-endpoints"><div id="endpoints-results"></div>
<input id="search-secrets"><div id="secrets-results"></div>
<input id="search-params"><div id="params-results"></div>
<script src="/search.js"></script><script>
(async () => {
  const size = ${size};
  const queries = ${JSON.stringify(queries)};
  const rounds = ${rounds};
  const input = document.getElementById('search-endpoints');
  const container = document.getElementById('endpoints-results');
  const fragment = document.createDocumentFragment();
  const labels = [];
  for (let i = 0; i < size; i++) {
    const label = 'item-' + String(i).padStart(5, '0') + (i % 3 === 0 ? ' alpha' : ' beta');
    labels.push(label);
    const row = document.createElement('div');
    const text = document.createElement('p');
    text.textContent = label;
    row.appendChild(text);
    fragment.appendChild(row);
  }
  container.appendChild(fragment);
  const rows = [...container.children];
  const signatures = {};
  let coldMs = 0, warmMs = 0, verificationMs = 0;
  let checked = 0;
  for (let round = 0; round < rounds; round++) {
    for (const query of queries) {
      input.value = query;
      const start = performance.now();
      input.dispatchEvent(new Event('input'));
      const elapsed = performance.now() - start;
      if (round === 0 && query === queries[0]) coldMs = elapsed;
      else warmMs += elapsed;
      const checkStart = performance.now();
      const visible = [];
      for (let i = 0; i < size; i++) {
        const expected = labels[i].toLowerCase().includes(query.toLowerCase());
        const actual = rows[i].style.display !== 'none';
        if (actual !== expected) throw new Error('row mismatch');
        if (actual) visible.push(i);
        checked++;
      }
      const signature = JSON.stringify(visible);
      if (round === 0) signatures[query] = signature;
      else if (signatures[query] !== signature) throw new Error('repeat mismatch');
      verificationMs += performance.now() - checkStart;
    }
  }
  const response = await fetch('/report', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ size, coldMs, warmMs, verificationMs, checked, signatures }),
  });
  if (!response.ok) throw new Error('report rejected');
})().catch(error => {
  fetch('/report', { method: 'POST', body: JSON.stringify({ error: String(error) }) });
});
</script>`;
}

async function runTrial(firefoxBin, engine, size, timeoutMs) {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'plainview-search-'));
  fs.writeFileSync(path.join(profile, 'user.js'), [
    'user_pref("privacy.reduceTimerPrecision", false);',
    'user_pref("toolkit.telemetry.enabled", false);',
    'user_pref("app.update.enabled", false);',
    'user_pref("browser.shell.checkDefaultBrowser", false);',
  ].join('\n'));
  let report;
  let resolveReport, rejectReport;
  const received = new Promise((resolve, reject) => { resolveReport = resolve; rejectReport = reject; });
  const server = http.createServer((req, res) => {
    if (req.url === '/search.js' && req.method === 'GET') {
      res.setHeader('Content-Type', 'text/javascript');
      res.end(fs.readFileSync(path.join(__dirname, `${engine}.js`)));
    } else if (req.url === '/report' && req.method === 'POST') {
      let body = '';
      req.on('data', chunk => {
        body += chunk;
        if (body.length > 1000000) req.destroy();
      });
      req.on('end', () => {
        try { report = JSON.parse(body); res.writeHead(204); res.end(); resolveReport(); }
        catch (error) { res.writeHead(400); res.end(); rejectReport(error); }
      });
    } else if (req.method === 'GET' && req.url === '/') {
      res.setHeader('Content-Type', 'text/html');
      res.end(page(size));
    } else { res.writeHead(404); res.end(); }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${server.address().port}/`;
  const start = performance.now();
  const child = spawn(firefoxBin, ['--headless', '--no-remote', '--profile', profile, url], { detached: true, stdio: 'ignore' });
  const timer = setTimeout(() => rejectReport(new Error('browser trial timed out')), timeoutMs);
  try {
    await received;
    if (report.error) throw new Error(report.error);
    assert.equal(report.size, size);
    assert.equal(report.checked, size * queries.length * rounds);
    assert.deepEqual(Object.keys(report.signatures), queries);
    return { engine, size, ...report, processWallMs: performance.now() - start, ...processGroupUsage(child.pid) };
  } finally {
    clearTimeout(timer);
    try { process.kill(-child.pid, 'SIGKILL'); } catch {}
    await new Promise(resolve => server.close(resolve));
    fs.rmSync(profile, { recursive: true, force: true });
  }
}

async function main() {
  const mode = process.argv[2];
  if (mode === '--pilot') {
    const firefox = process.argv[3];
    const size = Number(process.argv[4] || 100);
    assert.ok(sizes.includes(size));
    for (const engine of engines) {
      const row = await runTrial(firefox, engine, size, 15000);
      process.stdout.write(JSON.stringify({ engine, coldMs: row.coldMs, warmMs: row.warmMs, checked: row.checked, cpuSecondsAtReport: row.cpuSecondsAtReport, rssKiBAtReport: row.rssKiBAtReport }) + '\n');
    }
    return;
  }
  const manifestPath = path.join(__dirname, 'manifest.json');
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  preflight(manifest, mode !== '--validate');
  if (mode === '--preflight') { process.stdout.write('preflight passed\n'); return; }
  if (mode === '--validate') {
    const output = path.join(root, manifest.output_dir);
    const status = JSON.parse(fs.readFileSync(path.join(output, 'status.json'), 'utf8'));
    const summaryBytes = fs.readFileSync(path.join(output, 'summary.json'));
    const summary = JSON.parse(summaryBytes);
    assert.equal(status.state, 'COMPLETE');
    assert.equal(status.summary_sha256, digest(summaryBytes));
    assert.equal(summary.manifest_sha256, digest(fs.readFileSync(manifestPath)));
    assert.equal(summary.trials_sha256, digest(fs.readFileSync(path.join(output, 'trials.json'))));
    process.stdout.write('evidence validated\n');
    return;
  }
  assert.equal(mode, '--run');
  const output = path.join(root, manifest.output_dir);
  fs.mkdirSync(path.dirname(output), { recursive: true });
  fs.mkdirSync(output, { recursive: false });
  atomicJson(path.join(output, 'status.json'), { state: 'IN_PROGRESS' });
  const rows = [];
  for (const size of sizes) {
    for (let trial = 0; trial < trials; trial++) {
      for (const engine of trial % 2 ? [...engines].reverse() : engines) {
        const row = await runTrial(manifest.firefox_bin, engine, size, manifest.timeout_ms);
        rows.push({ trial, ...row });
      }
    }
  }
  for (const size of sizes) {
    const relevant = rows.filter(row => row.size === size);
    const expected = JSON.stringify(relevant[0].signatures);
    assert.ok(relevant.every(row => JSON.stringify(row.signatures) === expected));
  }
  atomicJson(path.join(output, 'trials.json'), rows);
  const trialsHash = digest(fs.readFileSync(path.join(output, 'trials.json')));
  const medians = Object.fromEntries(sizes.map(size => [size, Object.fromEntries(engines.map(engine => {
    const matches = rows.filter(row => row.size === size && row.engine === engine);
    return [engine, { warmMs: median(matches.map(row => row.warmMs)), coldMs: median(matches.map(row => row.coldMs)) }];
  }))]));
  const winner = sizes.every(size => medians[size].candidate.warmMs <= 0.85 * medians[size].baseline.warmMs) ? 'candidate' : 'none';
  const summary = { manifest_sha256: digest(fs.readFileSync(manifestPath)), trials_sha256: trialsHash, medians, winner };
  atomicJson(path.join(output, 'summary.json'), summary);
  assert.deepEqual(sourceDigests(), manifest.sources);
  atomicJson(path.join(output, 'status.json'), { state: 'COMPLETE', summary_sha256: digest(fs.readFileSync(path.join(output, 'summary.json'))) });
  process.stdout.write(JSON.stringify({ medians, winner, output: manifest.output_dir }) + '\n');
}

main().catch(error => { console.error(error); process.exitCode = 1; });
