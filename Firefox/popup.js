let activeScan = false;
// The domain and loaded files of the last scan, while it has more files to read.
let unfinishedScan = null;

loadDataForCurrentDomain();

async function loadDataForCurrentDomain() {
  try {
    const domain = await getCurrentTabDomain();
    const domainData = domain && await getDomainData(domain);
    if (domainData && hasResults(domainData)) {
      showResults(domainData);
    } else {
      displayStartContainer();
    }
  } catch (error) {
    console.error('Error in loadDataForCurrentDomain:', error);
    displayStartContainer();
  }
}

function hasResults({ endpoints, secrets, params }) {
  return endpoints.length > 0 || secrets.length > 0 || params.length > 0;
}

function showResults(domainData) {
  displayDataContainer();
  for (const id of ['clear-results', 'download-all-data', 'scan-again']) {
    document.getElementById(id).style.display = 'block';
  }
  for (const type of ['endpoints', 'secrets', 'params']) loadDomainDataToUI(domainData[type], type);
  const external = Object.values(domainData).flat().filter(result => result.external).length;
  document.getElementById('own-only-label').textContent = `Hide results from other sites' files (${external})`;
}

function loadDomainDataToUI(dataArray, dataType) {
  let resultsDiv = document.getElementById(dataType + "-results");
  resultsDiv.textContent = '';

  if (dataArray && dataArray.length > 0) {
    dataArray.forEach(function (dataObj) {
      appendDataToDiv(dataObj, dataType);
    });
  } else {
    resultsDiv.style.display = 'flex';
    resultsDiv.innerHTML = '<img class="nothing-found" src="imgs/7486754.png" >'
    resultsDiv.style.alignItems = 'center';
    resultsDiv.style.justifyContent = 'center';
  }
  applyCurrentSearch(dataType);
}

function applyCurrentSearch(dataType) {
  const input = document.getElementById('search-' + dataType);
  if (input.value) input.dispatchEvent(new Event('input'));
}

function appendDataToDiv(dataObj, dataType) {
  switch (dataType) {
    case 'endpoints':
      appendEndpointToResultsDiv(dataObj, document.getElementById('endpoints-results'));
      break;
    case 'secrets':
      appendSecretToResultsDiv(dataObj, document.getElementById('secrets-results'));
      break;
    case 'params':
      appendEndpointToParamsDiv(dataObj, document.getElementById('params-results'));
      break;
    default:
      console.log('Unknown data type:', dataType);
  }
}

document.getElementById('find-endpoints').addEventListener('click', function () { return runScan(this); });
document.getElementById('scan-again').addEventListener('click', function () { return runScan(this); });

async function runScan(button) {
  const clear = document.getElementById('clear-results');
  const progress = document.getElementById('loading-progress');
  button.disabled = true;
  clear.disabled = true;
  try {
    displayDataContainer();
    for (const type of ['endpoints', 'params', 'secrets']) {
      document.getElementById(type + '-loader').style.display = 'flex';
      document.getElementById(type + '-results').style.display = 'none';
    }
    offerMore(null);
    progress.style.display = 'flex';
    progress.textContent = 'Still loading, please do not close the popup...';

    const [tab] = await browser.tabs.query({ active: true, currentWindow: true });
    if (!/^https?:/.test(tab?.url || '')) throw new Error('No supported active tab');
    activeScan = true;

    const domain = new URL(tab.url).hostname;
    const loaded = await loadSources(tab, message => { progress.textContent = message; });
    await addResults(domain, loaded);
  } catch (error) {
    console.error('Error in runScan:', error);
    // Return to the saved results, or to the start screen if there are none.
    await loadDataForCurrentDomain();
    progress.textContent = 'Scan could not complete on this page.';
    progress.style.display = 'flex';
  } finally {
    activeScan = false;
    button.disabled = false;
    clear.disabled = false;
    for (const type of ['endpoints', 'params', 'secrets']) {
      document.getElementById(type + '-loader').style.display = 'none';
    }
  }
}

// Finds results in newly loaded files and adds them to the saved ones.
async function addResults(domain, loaded) {
  const stored = await getDomainData(domain) || { endpoints: [], secrets: [], params: [] };
  const results = { ...findEndpoints(loaded, stored), secrets: findSecrets(loaded, stored) };
  await setDomainData(domain, results);
  showResults(results);
  showUnread(loaded);
  offerMore({ domain, loaded });
}

function offerMore(scan) {
  const waiting = scan ? scan.loaded.skippedScripts + scan.loaded.skippedMaps : 0;
  const button = document.getElementById('read-more');
  unfinishedScan = waiting ? scan : null;
  button.textContent = `Read more files (${waiting})`;
  button.style.display = waiting ? 'block' : 'none';
}

document.getElementById('read-more').addEventListener('click', async function () {
  if (this.disabled || activeScan || !unfinishedScan) return;
  const { domain, loaded } = unfinishedScan;
  const progress = document.getElementById('loading-progress');
  const buttons = [this, document.getElementById('scan-again'), document.getElementById('clear-results')];
  activeScan = true;
  buttons.forEach(button => { button.disabled = true; });
  try {
    await addResults(domain, await loaded.loadMore(message => {
      progress.textContent = message;
      progress.style.display = 'flex';
    }));
  } catch (error) {
    console.error('Could not read more files:', error);
    offerMore(null);
    progress.textContent = 'More files could not be read. Press Rescan to start again.';
    progress.style.display = 'flex';
  } finally {
    activeScan = false;
    buttons.forEach(button => { button.disabled = false; });
  }
});

document.getElementById('clear-results').addEventListener('click', async function () {
  if (this.disabled || activeScan) return;
  this.disabled = true;
  const rescan = document.getElementById('scan-again');
  rescan.disabled = true;
  try {
    const tabs = await browser.tabs.query({ active: true, currentWindow: true });
    if (!tabs.length || !/^https?:/.test(tabs[0].url || '')) return;
    const domain = new URL(tabs[0].url).hostname;
    await browser.storage.local.remove(domain);

    document.getElementById('endpoints-results').style.display = 'none';
    document.getElementById('secrets-results').style.display = 'none';
    document.getElementById('params-results').style.display = 'none';
    displayStartContainer();
    offerMore(null);
    document.getElementById('loading-progress').style.display = 'none';
  } catch {
    console.error('Could not clear stored results');
    const progress = document.getElementById('loading-progress');
    progress.textContent = 'Could not clear results. Please try again.';
    progress.style.display = 'flex';
  } finally {
    this.disabled = false;
    rescan.disabled = false;
  }
});

function showUnread({ unreadScripts, unreadFiles, unreadFrames, skippedScripts, skippedMaps }) {
  const progress = document.getElementById('loading-progress');
  const list = new Intl.ListFormat('en');
  const counts = entries => entries.filter(([number]) => number).map(([number, name]) => `${number} ${name}${number === 1 ? '' : 's'}`);
  const unread = counts([[unreadScripts, 'script'], [unreadFiles, 'later-loaded file'], [unreadFrames, 'embedded frame']]);
  const skipped = counts([[skippedScripts, 'later-loaded script'], [skippedMaps, 'source map']]);
  const notes = [];
  if (unread.length) notes.push(`${list.format(unread)} could not be read, so results may be incomplete.`);
  if (skipped.length) notes.push(`${list.format(skipped)} ${skippedScripts + skippedMaps === 1 ? 'has' : 'have'} not been read yet, to limit requests.`);
  progress.textContent = notes.join(' ');
  progress.style.display = notes.length ? 'flex' : 'none';
}

// The page's style sheet hides `external` rows while the filter is on, so it works together with search.
document.getElementById('own-only').addEventListener('change', function () {
  document.getElementById('data-container').classList.toggle('own-only', this.checked);
});

function appendSource({ source, external, uncertain }, element) {
  if (external) element.classList.add('external');
  if (source) appendNote(`Found in: ${source}`, element);
  if (uncertain) appendNote('Address uncertain: the real host or the start of the path may differ.', element);
}

function appendNote(text, element) {
  const line = document.createElement('p');
  line.className = 'result-source';
  line.textContent = text;
  element.appendChild(line);
}

function appendEndpointToResultsDiv(endpointObj, resultsDiv) {
  resultsDiv.style.display = 'block';
  var endpointElement = document.createElement('div');
  endpointElement.classList.add('url-box');

  let url;
  try {
    url = new URL(endpointObj.endpoint);
  } catch {
    // Keep malformed results visible without making them clickable.
  }
  if (url && (url.protocol === 'http:' || url.protocol === 'https:')) {
    const a = document.createElement('a');
    a.classList.add('url-link');
    a.textContent = endpointObj.endpoint;
    a.href = url.href;
    a.addEventListener('click', function (e) {
      e.preventDefault();
      browser.tabs.create({ url: url.href });
    });
    endpointElement.appendChild(a);
  } else {
    endpointElement.textContent = endpointObj.endpoint;
  }
  appendSource(endpointObj, endpointElement);
  resultsDiv.appendChild(endpointElement);
}

function appendSecretToResultsDiv(secretObj, secretsDiv) {
  secretsDiv.style.display = 'block';
  let secretElement = document.createElement('div');
  secretElement.className = 'secret';

  let secretName = document.createElement('p');
  let secretText = document.createElement('p');

  secretName.textContent = secretObj.name + ': ';
  secretName.className = 'secret-name';


  secretText.textContent = secretObj.secret;
  secretText.className = 'secret-text';

  secretElement.appendChild(secretName);
  secretElement.appendChild(secretText);

  appendSource(secretObj, secretElement);
  secretsDiv.appendChild(secretElement);
}

function appendEndpointToParamsDiv(paramsObj, paramsDiv) {
  paramsDiv.style.display = 'block';
  let paramsElement = document.createElement('div');
  paramsElement.className = 'params';

  let paramsText = document.createElement('p');

  paramsText.className = 'params-text';

  paramsText.textContent = paramsObj.param;

  paramsElement.appendChild(paramsText);

  appendSource(paramsObj, paramsElement);
  paramsDiv.appendChild(paramsElement);
}

// Utility Functions
async function getCurrentTabDomain() {
  const queryOptions = { active: true, currentWindow: true };
  const tabs = await browser.tabs.query(queryOptions);
  // Firefox hides the URL on pages the extension may not access.
  if (tabs[0]?.url) {
    let url = new URL(tabs[0].url);
    return url.hostname;
  }
  return null;
}

function displayDataContainer() {
  document.getElementById('data-container').style.display = "block";
  document.getElementById('start-container').style.display = "none";
  document.getElementById('footer').style.display = "flex";
}

function displayStartContainer() {
  document.getElementById('data-container').style.display = "none";
  document.getElementById('start-container').style.display = "block";
  document.getElementById('footer').style.display = "none";
  for (const id of ['scan-again', 'clear-results', 'download-all-data']) {
    document.getElementById(id).style.display = 'none';
  }
}

