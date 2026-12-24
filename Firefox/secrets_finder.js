(async function () {
  const { sources, unread } = await globalThis.plainviewPage;
  delete globalThis.plainviewPage;
  // Page content controls the input, so every pattern must run in linear time:
  // limit gaps between a label and its value, and anchor the start of long runs.
  const secretPatterns = {
    "Slack Token": /(?<![0-9A-Za-z])xox[abeoprs]-(?:[0-9]{1,14}-){1,4}[0-9A-Za-z]{10,250}/g,
    "GitHub Token": /(?<![0-9A-Za-z])(?:gh[pousr]_[0-9A-Za-z]{36,}|github_pat_[0-9A-Za-z_]{82})/g,
    "Amazon MWS Auth Token": /amzn\.mws\.[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g,
    "AWS API Key": /(?<![0-9A-Za-z])(?:AKIA|ASIA)[0-9A-Z]{16}(?![0-9A-Za-z])/g,
    "Facebook Access Token": /EAACEdEose0cBA[0-9A-Za-z]+/g,
    "Facebook OAuth": /facebook.{0,40}?['"][0-9a-f]{32}['"]/gi,
    "Generic API Key": /api[_-]?key.{0,40}?['"][0-9a-z]{32,45}['"]/gi,
    "Google API Key": /AIza[0-9A-Za-z\-_]{35}/g,
    "Google User Content API Key": /(?<![0-9])[0-9]{1,30}-[0-9A-Za-z_]{32}\.apps\.googleusercontent\.com/g,
    "Google OAuth Access Token": /ya29\.[0-9A-Za-z\-_]+/g,
    "Heroku API Key": /heroku.{0,40}?[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi,
    "JSON Web Token": /(?<![\w-])eyJ[\w-]{10,}\.eyJ[\w-]{10,}\.[\w-]{10,}/g,
    "PayPal Braintree Access Token": /access_token\$production\$[0-9a-z]{16}\$[0-9a-f]{32}/g,
    "Private Key": /-----BEGIN (?:[A-Z]{2,12} )?PRIVATE KEY-----[0-9A-Za-z+\/=\s\\]{40,8000}-----END (?:[A-Z]{2,12} )?PRIVATE KEY-----/g,
    "Stripe API Key": /sk_live_[0-9a-zA-Z]{24,}/g,
    "Stripe Restricted API Key": /rk_live_[0-9a-zA-Z]{24,}/g,
    "Twitter Access Token": /twitter.{0,40}?[1-9][0-9]{1,20}-[0-9a-z]{40}/gi,
    "Twitter OAuth": /twitter.{0,40}?['"][0-9a-z]{35,44}['"]/gi,
  };
  const baseUrl = extractDomain(window.location.origin)
  let secretsResults = new Set;

  // Stored results replace the set, so load them before adding new matches.
  await getDomainData(baseUrl);
  const knownSecrets = new Set(Array.from(secretsResults, result => result.secret));

  function addSecret(secretToAdd) {
    if (!knownSecrets.has(secretToAdd.secret)) {
      knownSecrets.add(secretToAdd.secret);
      secretsResults.add({ name: secretToAdd.name, secret: secretToAdd.secret });
    }
  }

  for (const [name, pattern] of Object.entries(secretPatterns)) {
    for (const { text } of sources) {
      for (const match of text.matchAll(pattern)) addSecret({ name, secret: match[0] });
    }
  }

  function writeResults() {
    const output = Array.from(secretsResults).sort((a, b) => {
      return a.name.localeCompare(b.name);
    });
    return output;
  }

  browser.runtime.sendMessage({ action: "returnSecrets", data: writeResults(), unread });

  async function getDomainData(domain) {
    try {
      const result = await browser.storage.local.get(domain);
      secretsResults = new Set(result[domain]?.secrets || []);
    } catch (error) {
      console.error("Failed to retrieve domain data: ", error);
    }
  }

})();

function extractDomain(url) {
  try {
    const parsedUrl = new URL(url);
    return parsedUrl.hostname;
  } catch (error) {
    console.error('Error parsing URL:', error);
    return null;
  }
}


