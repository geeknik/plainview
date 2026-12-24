// A page's CORS rules stop injected code from reading scripts hosted on other sites.
// The popup can read them once the user grants the optional all-sites permission.
const ALL_SITES = { origins: ['*://*/*'] };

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

function canReadOtherSites() {
  return browser.permissions.contains(ALL_SITES);
}

async function refreshOtherSitesNotice() {
  const allowed = await canReadOtherSites();
  document.getElementById('other-sites').style.display = allowed ? 'none' : 'block';
}
