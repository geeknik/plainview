initializeDropdowns(['dropdown-1', 'dropdown-2', 'dropdown-3']);
setupDomainSpecificListeners();

async function getCurrentDomain() {
  try {
    let tabs = await browser.tabs.query({ active: true, currentWindow: true });
    if (tabs.length === 0 || !tabs[0].url) {
      console.error('Error: No active tab found.');
      throw new Error('No active tab found.');
    }
    const url = new URL(tabs[0].url);
    return url.hostname;
  } catch (error) {
    console.error('Error getting current domain: ', error);
  }
}

function initializeDropdowns(dropdownIds) {
  dropdownIds.forEach(id => {
    const dropdown = document.getElementById(id);
    if (dropdown) initializeDropdown(dropdown);
  });
}

async function withCurrentDomainData(callback) {
  try {
    const domain = await getCurrentDomain();
    if (!domain) return;
    const domainData = await getDomainData(domain);
    if (domainData) await callback(withoutHidden(domainData), domain);
  } catch (error) {
    console.error('Error using domain data: ', error);
    showStatus('That action could not be completed.');
  }
}

// Copying, exporting, and opening follow the "own files" filter.
function withoutHidden(domainData) {
  if (!document.getElementById('own-only').checked) return domainData;
  return Object.fromEntries(Object.entries(domainData).map(([type, results]) => [type, results.filter(({ external }) => !external)]));
}

function setupDomainSpecificListeners() {
  document.getElementById('copy-all').addEventListener('click', () => withCurrentDomainData(data => copyData(data.endpoints, e => e.endpoint)));
  document.getElementById('export-all').addEventListener('click', () => withCurrentDomainData(data => exportData(data.endpoints, ["Endpoint", "Source", "Address uncertain"], e => [e.endpoint, e.source, e.uncertain ? 'yes' : ''])));
  document.getElementById('export-all-secrets').addEventListener('click', () => withCurrentDomainData(data => exportData(data.secrets, ["Name", "Secret", "Source"], e => [e.name, e.secret, e.source])));
  document.getElementById('copy-all-params').addEventListener('click', () => withCurrentDomainData(data => copyData(data.params, e => e.param)));
  document.getElementById('copy-params-query').addEventListener('click', () => withCurrentDomainData(data => copyParamsAsQuery(data.params.map(e => e.param))));
  document.getElementById('open-all-urls').addEventListener('click', () => withCurrentDomainData(data => openAllUrls(data.endpoints)));
  document.getElementById('open-all-urls-query').addEventListener('click', () => withCurrentDomainData(data => openAllUrlsQuery(data.endpoints, data.params.map(e => e.param))));
  document.getElementById('download-all-data').addEventListener('click', () => withCurrentDomainData((data, domain) => downloadAllDataInXlsx(data, domain)));
}

function showStatus(message) {
  const status = document.getElementById('loading-progress');
  status.textContent = message;
  status.style.display = 'flex';
}

// Spreadsheet cells hold at most 32,767 characters; longer text makes the export fail.
function fitCell(value) {
  const marker = '... [shortened]';
  const text = String(value ?? '');
  return text.length > 32767 ? text.slice(0, 32767 - marker.length) + marker : text;
}

function downloadAllDataInXlsx(data, domainName) {
  let workbook = XLSX.utils.book_new();

  if (data.endpoints && data.endpoints.length > 0) {
    let wsEndpoints = XLSX.utils.json_to_sheet(data.endpoints.map(({ endpoint, source, uncertain }) => ({ endpoint: fitCell(endpoint), source: fitCell(source), 'address uncertain': uncertain ? 'yes' : '' })));
    XLSX.utils.book_append_sheet(workbook, wsEndpoints, 'Endpoints');
  }

  if (data.secrets && data.secrets.length > 0) {
    let wsSecrets = XLSX.utils.json_to_sheet(data.secrets.map(({ name, secret, source }) => ({ name: fitCell(name), secret: fitCell(secret), source: fitCell(source) })));
    XLSX.utils.book_append_sheet(workbook, wsSecrets, 'Secrets');
  }

  if (data.params && data.params.length > 0) {
    let paramsFormatted = data.params.map(({ param, source }) => ({ Param: fitCell(param), source: fitCell(source) }));
    let wsParams = XLSX.utils.json_to_sheet(paramsFormatted);
    XLSX.utils.book_append_sheet(workbook, wsParams, 'Params');
  }

  if (!workbook.SheetNames.length) {
    showStatus('There are no results to export.');
    return;
  }

  const fileName = `${domainName}-data.xlsx`;
  XLSX.writeFile(workbook, fileName);
}

function openAllUrls(endpoints) {
  if (!endpoints || !Array.isArray(endpoints)) {
    console.error('Endpoints are not available or not in expected format.');
    return;
  }
  endpoints.slice(0, 20).forEach(endpoint => {
    const url = getHttpUrl(endpoint.endpoint);
    if (url) browser.tabs.create({ url: url.href });
  });
}

function getHttpUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === 'http:' || url.protocol === 'https:' ? url : null;
  } catch {
    return null;
  }
}

function initializeDropdown(dropdown) {
  const selectedOption = dropdown.querySelector('.selected-option');
  const optionsContainer = dropdown.querySelector('.options-container');

  selectedOption.addEventListener('click', event => {
    optionsContainer.style.display = optionsContainer.style.display === 'block' ? 'none' : 'block';
    event.stopPropagation();
  });

  document.addEventListener('click', event => {
    if (!dropdown.contains(event.target)) {
      optionsContainer.style.display = 'none';
    }
  });
}

async function copyData(dataArray, mapFunction) {
  if (!dataArray) {
    console.error(`Data not found`);
    return;
  }
  const text = dataArray.map(mapFunction).join('\n');
  await copyToClipboard(text);
}

function exportData(dataArray, headers, mapFunction) {
  if (!dataArray) {
    console.error(`Data not found`);
    return;
  }
  let csvContent = headers.map(escapeCsvCell).join(",") + "\n";
  dataArray.forEach(item => {
    csvContent += mapFunction(item).map(escapeCsvCell).join(",") + "\n";
  });
  saveAs(new Blob([csvContent], { type: "text/csv;charset=utf-8" }), 'export.csv');
}

function escapeCsvCell(value) {
  const text = String(value ?? '');
  const safeText = /^[\s]*[=+@-]/.test(text) ? `'${text}` : text;
  return `"${safeText.replace(/"/g, '""')}"`;
}

function copyParamsAsQuery(params) {
  if (!params || !Array.isArray(params)) {
    console.error('Params are not available or not in expected format.');
    return;
  }
  const queryString = params.map((param, index) => `${encodeURIComponent(param)}=PLAINVIEW${index + 1}`).join('&');
  copyToClipboard(queryString);
}

async function copyToClipboard(text) {
  try {
    await navigator.clipboard.writeText(text)
    document.getElementById('copy-msg').style.display = 'flex';
    setTimeout(() => document.getElementById('copy-msg').style.display = 'none', 1000);
  } catch (err) {
    console.error('Error copying text: ', err)
  }
}

function saveAs(blob, filename) {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 60000);
}


function openAllUrlsQuery(endpoints, params) {
  if (!endpoints || !Array.isArray(endpoints) || !params || !Array.isArray(params)) {
    console.error('Endpoints or params are not available or not in expected format.');
    return;
  }
  endpoints.slice(0, 20).forEach(endpoint => {
    const url = getHttpUrl(endpoint.endpoint);
    if (!url) return;
    params.forEach((param, index) => {
      url.searchParams.set(param, `PLAINVIEW${index + 1}`);
    });
    browser.tabs.create({ url: url.href });
  });
}
