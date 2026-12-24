// A page's CORS rules stop injected code from reading scripts hosted on other sites.
// The popup can read them once the user grants the optional all-sites permission.
const ALL_SITES = { origins: ['*://*/*'] };
const OTHER_SITES_TIME_LIMIT_MS = 8000;
const OTHER_SITES_SIZE_LIMIT = 50 * 1024 * 1024;

refreshOtherSitesNotice();

document.getElementById('allow-other-sites').addEventListener('click', async function () {
  try {
    // Firefox only accepts a request made directly from the click, so nothing may be awaited before it.
    const granted = await browser.permissions.request(ALL_SITES);
    await refreshOtherSitesNotice();
    const resultsOpen = document.getElementById('data-container').style.display === 'block';
    if (granted && resultsOpen && !activeScan) await runScan(document.getElementById('scan-again'));
  } catch (error) {
    console.error('Could not request access to other sites:', error);
  }
});

async function refreshOtherSitesNotice() {
  const allowed = await browser.permissions.contains(ALL_SITES);
  document.getElementById('other-sites').style.display = allowed ? 'none' : 'block';
}

// The page chooses these URLs, so requests carry no cookies or referrer and are limited in time and size.
async function readOtherSiteScripts(urls, pageOrigin) {
  const candidates = urls.filter(url => /^https?:/i.test(url) && URL.canParse(url) && new URL(url).origin !== pageOrigin);
  if (!candidates.length || !(await browser.permissions.contains(ALL_SITES))) return [];

  const signal = AbortSignal.timeout(OTHER_SITES_TIME_LIMIT_MS);
  const budget = { bytes: OTHER_SITES_SIZE_LIMIT };
  const scripts = await Promise.all(candidates.map(async source => {
    try {
      const response = await fetch(source, { signal, credentials: 'omit', referrerPolicy: 'no-referrer' });
      return response.ok ? { source, text: await readWithin(budget, response) } : null;
    } catch {
      return null;
    }
  }));
  return scripts.filter(Boolean);
}

async function readWithin(budget, response) {
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let text = '';
  let used = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return text + decoder.decode();
    used += value.length;
    budget.bytes -= value.length;
    if (budget.bytes < 0) {
      budget.bytes += used;
      await reader.cancel();
      throw new Error('Script size limit reached');
    }
    text += decoder.decode(value, { stream: true });
  }
}
