
let activeScan = null;
const completedResults = new Map();

loadDataForCurrentDomain();

async function loadDataForCurrentDomain() {
  try {
    const domain = await getCurrentTabDomain();
    const domainData = domain && await getDomainData(domain);
    if (domainData && (domainData.endpoints.length > 0 || domainData.secrets.length > 0 || domainData.params.length > 0)) {
      displayDataContainer();
      document.getElementById('clear-results').style.display = "block";
      document.getElementById('download-all-data').style.display = "block";
      document.getElementById('scan-again').style.display = "block";
      loadDomainDataToUI(domainData['endpoints'], 'endpoints');
      loadDomainDataToUI(domainData['secrets'], 'secrets');
      loadDomainDataToUI(domainData['params'], 'params');
    } else {
      displayStartContainer();
    }
  } catch (error) {
    console.error('Error in loadDataForCurrentDomain:', error);
    displayStartContainer();
  }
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
    progress.style.display = 'flex';
    progress.textContent = 'Still loading, please do not close the popup...';

    const [tab] = await browser.tabs.query({ active: true, currentWindow: true });
    if (!/^https?:/.test(tab?.url || '')) throw new Error('No supported active tab');
    completedResults.clear();
    activeScan = { tabId: tab.id, domain: new URL(tab.url).hostname };

    const unread = await loadPage(tab);

    // Run in sequence: both result handlers update the same stored record.
    await executeEndpointFinder(tab.id);
    await waitForEndpointResults(tab.id);
    await executeSecretsFinder(tab.id);
    await waitForSecretsResults(tab.id);

    showUnreadScripts(unread);
    document.getElementById('scan-again').style.display = 'block';
  } catch (error) {
    console.error('Error in runScan:', error);
    // Return to the saved results, or to the start screen if there are none.
    await loadDataForCurrentDomain();
    progress.textContent = 'Scan could not complete on this page.';
    progress.style.display = 'flex';
  } finally {
    activeScan = null;
    button.disabled = false;
    clear.disabled = false;
    for (const type of ['endpoints', 'params', 'secrets']) {
      document.getElementById(type + '-loader').style.display = 'none';
    }
  }
}

function waitForEndpointResults(tabId) {
  return waitForResult('returnResults', tabId);
}

function waitForSecretsResults(tabId) {
  return waitForResult('returnSecrets', tabId);
}

function waitForResult(action, tabId) {
  const completed = completedResults.get(action);
  if (completed?.tabId === tabId) {
    completedResults.delete(action);
    return completed.error ? Promise.reject(new Error(`Failed to process ${action}`)) : Promise.resolve();
  }
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      document.removeEventListener('plainviewResultProcessed', listener);
      reject(new Error(`Timed out waiting for ${action}`));
    }, 10000);
    function listener(event) {
      if (event.detail.action === action && event.detail.tabId === tabId) {
        clearTimeout(timeout);
        document.removeEventListener('plainviewResultProcessed', listener);
        completedResults.delete(action);
        if (event.detail.error) reject(new Error(`Failed to process ${action}`));
        else resolve();
      }
    }
    document.addEventListener('plainviewResultProcessed', listener);
  });
}

// Loads the page's sources for both scanners and returns how many scripts could not be read.
async function loadPage({ id, url }) {
  const target = { tabId: id };
  const [{ result: missing }] = await browser.scripting.executeScript({ target, files: ['page_source.js'] });
  if (!Array.isArray(missing)) throw new Error('Could not read the page');

  const scripts = await readOtherSiteScripts(missing, new URL(url).origin);
  if (scripts.length) await browser.scripting.executeScript({ target, func: addPageSources, args: [scripts] });
  return missing.length - scripts.length;
}

// Runs in the page's isolated content script context.
function addPageSources(scripts) {
  return globalThis.plainviewPage.then(page => { page.sources.push(...scripts); });
}

async function executeEndpointFinder(tabId) {
  await browser.scripting.executeScript({
    target: { tabId: tabId },
    files: ['endpoint_finder.js'],
  });
}

async function executeSecretsFinder(tabId) {
  await browser.scripting.executeScript({
    target: { tabId: tabId },
    files: ['secrets_finder.js']
  });
}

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

browser.runtime.onMessage.addListener(function (request, sender) {
  if (!activeScan || sender.tab?.id !== activeScan.tabId) return;
  const { tabId, domain } = activeScan;
  const handler = request.action === 'returnResults' ? handleReturnResults
    : request.action === 'returnSecrets' ? handleReturnSecrets : null;
  if (!handler) return;

  handler(request, domain).then(() => {
    completeResult(request.action, tabId, false);
  }).catch(() => {
    completeResult(request.action, tabId, true);
  });
});

function completeResult(action, tabId, error) {
  const detail = { action, tabId, error };
  completedResults.set(action, detail);
  document.dispatchEvent(new CustomEvent('plainviewResultProcessed', { detail }));
}

async function handleReturnResults(request, domain) {

  let resultsDiv = document.getElementById('endpoints-results');

  let uniqueEndpoints = Array.from(new Set(request.data.map(JSON.stringify))).map(JSON.parse);

  if (!domain) return;

  let domainData = await getDomainData(domain) || { 'endpoints': [], 'params': [], 'secrets': [] };
  domainData['endpoints'] = uniqueEndpoints;
  domainData['params'] = await handleReturnParams(request.params);
  await setDomainData(domain, domainData);

  if (uniqueEndpoints.length) {
    resultsDiv.style.display = 'block';
    resultsDiv.textContent = '';
    uniqueEndpoints.forEach(endpointObj => appendEndpointToResultsDiv(endpointObj, resultsDiv));
  } else {
    displayNoDataFound(resultsDiv, 'endpoints');
  }
  applyCurrentSearch('endpoints');

  document.getElementById('params-loader').style.display = "none";
  document.getElementById('endpoints-loader').style.display = "none";
  document.getElementById('clear-results').style.display = "block";
  document.getElementById('download-all-data').style.display = "block";
}

async function handleReturnParams(params) {
  let paramsDiv = document.getElementById('params-results');

  let uniqueParams = Array.from(new Set((params || []).map(JSON.stringify))).map(JSON.parse);
  if (!uniqueParams?.length) {
    displayNoDataFound(paramsDiv, 'params');
    document.getElementById('params-loader').style.display = "none";
    return [];
  }

  paramsDiv.style.display = 'block';
  paramsDiv.textContent = '';

  uniqueParams.forEach(paramObj => {
    appendEndpointToParamsDiv(paramObj, paramsDiv);
  });
  applyCurrentSearch('params');

  return uniqueParams;
}

async function handleReturnSecrets(request, domain) {
  let secretsDiv = document.getElementById('secrets-results');

  let uniqueSecrets = Array.from(new Set(request.data.map(JSON.stringify))).map(JSON.parse);

  if (!domain) return;

  let domainData = await getDomainData(domain) || { 'endpoints': [], 'params': [], 'secrets': [] };
  domainData['secrets'] = uniqueSecrets;

  await setDomainData(domain, domainData);

  if (uniqueSecrets.length) {
    secretsDiv.style.display = 'block';
    secretsDiv.textContent = '';
    uniqueSecrets.forEach(secretObj => appendSecretToResultsDiv(secretObj, secretsDiv));
  } else {
    displayNoDataFound(secretsDiv, 'secrets');
  }
  applyCurrentSearch('secrets');

  document.getElementById('secrets-loader').style.display = "none";

}

function showUnreadScripts(count) {
  const progress = document.getElementById('loading-progress');
  if (count < 1) {
    progress.style.display = 'none';
    return;
  }
  progress.textContent = `${count} script${count === 1 ? '' : 's'} could not be read, so results may be incomplete.`;
  progress.style.display = 'flex';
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

  secretsDiv.appendChild(secretElement);
}

function appendEndpointToParamsDiv(paramsObj, paramsDiv) {
  paramsDiv.style.display = 'block';
  let paramsElement = document.createElement('div');
  paramsElement.className = 'params';

  let paramsName = document.createElement('p');
  let paramsText = document.createElement('p');

  paramsName.className = 'params-name';
  paramsText.className = 'params-text';

  paramsText.textContent = paramsObj;

  paramsElement.appendChild(paramsName);
  paramsElement.appendChild(paramsText);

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

async function getDomainData(domain) {
  return (await browser.storage.local.get(domain))[domain];
}

async function setDomainData(domain, data) {
  await browser.storage.local.set({ [domain]: data });
}

function displayNoDataFound(element, dataType) {
  element.innerHTML = '<img class="nothing-found" src="imgs/7486754.png" >'
  element.style.display = 'flex';
  element.style.alignItems = 'center';
  element.style.justifyContent = 'center';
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

