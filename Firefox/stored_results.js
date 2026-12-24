// Results are saved per hostname as { endpoints, secrets, params }.
async function getDomainData(domain) {
  const stored = (await browser.storage.local.get(domain))[domain];
  if (!stored) return null;
  return {
    endpoints: stored.endpoints || [],
    // Version 2.0.1 named these public IDs as keys.
    secrets: (stored.secrets || []).map(secret =>
      secret.name === 'Google User Content API Key' ? { ...secret, name: 'Google OAuth Client ID (public by design)' } : secret),
    // Version 1.1 saved parameters as plain names.
    params: (stored.params || []).map(entry => typeof entry === 'string' ? { param: entry } : entry),
  };
}

async function setDomainData(domain, data) {
  await browser.storage.local.set({ [domain]: data });
}
