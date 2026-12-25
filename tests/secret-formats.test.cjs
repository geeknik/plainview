const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const context = vm.createContext({ URL, atob });
for (const file of ['readable_text.js', 'endpoint_finder.js', 'secrets_finder.js']) {
  vm.runInContext(readFileSync(path.join(__dirname, '..', 'Firefox', file), 'utf8'), context);
}
const SITE = 'https://example.test/';
const secretsIn = text => JSON.parse(JSON.stringify(context.findSecrets(
  { documents: [{ url: SITE }], sources: [{ source: 'a.js', url: `${SITE}a.js`, text }] }, { secrets: [] })))
  .map(({ name, secret }) => ({ name, secret }));

// Samples are assembled from these parts so that no credential-shaped text is stored in the repository.
const take = (characters, length) => Array.from({ length }, (_, i) => characters[(i * 7 + 3) % characters.length]).join('');
const hex = length => take('0123456789abcdef', length);
const low = length => take('a1b2c3d4e5f6g7h8j9k0', length);
const any = length => take('aB3dE6gH9jK2mN5pQ8rS', length);
const cap = length => take('A2B3C4D5E6F7G', length);
const num = length => take('1234567890', length);
const uuid = () => [8, 4, 4, 4, 12].map(hex).join('-');
const jwt = `eyJ${any(20)}.eyJ${any(30)}.${any(43)}`;

const samples = {
  'AWS API Key': 'AKIA' + cap(16),
  'AWS Bedrock API Key': 'ABSK' + any(120),
  'AWS AppSync API Key': 'da2-' + low(26),
  'Amazon MWS Auth Token': 'amzn.mws.' + uuid(),
  'Signed AWS URL': `https://b.s3.amazonaws.com/k?X-Amz-Date=1&X-Amz-Signature=${hex(64)}&x=1`,
  'Azure Storage or Service Bus Key': 'AccountKey=' + any(86) + '==',
  'Azure Shared Access Signature': `?sv=2024-01-01&sp=r&sig=${any(43)}%3D`,
  'Azure AD Client Secret': 'abc8Q~' + any(34),
  'Google API Key': 'AIza' + any(35),
  'Google OAuth Client ID (public by design)': `${num(12)}-${any(32)}.apps.googleusercontent.com`,
  'Google OAuth Client Secret': 'GOCSPX-' + any(28),
  'Google OAuth Access Token': 'ya29.' + any(60),
  'Google OAuth Refresh Token': '1//0' + any(60),
  'Firebase Cloud Messaging Server Key': `AAAA${any(7)}:${any(140)}`,
  'Alibaba Access Key ID': 'LTAI' + any(20),
  'Tencent Cloud Secret ID': 'AKID' + any(32),
  'Yandex Cloud Key': 'AQVN' + any(36),
  'DigitalOcean Token': 'dop_v1_' + hex(64),
  'Heroku API Key': 'HRKU-' + any(60),
  'Cloudflare Origin CA Key': `v1.0-${hex(24)}-${hex(146)}`,
  'Fly.io Token': 'fo1_' + any(43),
  'Netlify Token': 'nfp_' + any(36),
  'PlanetScale Credential': 'pscale_pw_' + any(43),
  'Supabase Secret Key': 'sb_secret_' + any(31),
  'Supabase Publishable Key (public by design)': 'sb_publishable_' + any(31),
  'Terraform Cloud Token': `${any(14)}.atlasv1.${any(67)}`,
  'HashiCorp Vault Token': 'hvs.' + any(95),
  'Pulumi Token': 'pul-' + hex(40),
  'Doppler Token': 'dp.pt.' + any(43),
  'Tailscale Key': `tskey-auth-${any(12)}-${any(32)}`,
  'OpenShift Token': 'sha256~' + any(43),
  'Scalingo Token': 'tk-us-' + any(48),
  'GitHub Token': 'ghp_' + any(36),
  'GitLab Token': 'glpat-' + any(20),
  'GitLab Session': '_gitlab_session=' + hex(32),
  'Atlassian Token': 'ATATT3' + any(186),
  'npm Token': 'npm_' + any(36),
  'PyPI Token': 'pypi-AgEIcHlwaS5vcmc' + any(100),
  'RubyGems Token': 'rubygems_' + hex(48),
  'Clojars Token': 'CLOJARS_' + low(60),
  'Artifactory Token': 'AKCp' + any(69),
  'Docker Hub Token': 'dckr_pat_' + any(27),
  'SonarQube Token': 'squ_' + hex(40),
  'Sourcegraph Token': 'sgp_' + hex(40),
  'Buildkite Token': 'bkua_' + hex(40),
  'Octopus Deploy API Key': 'API-' + cap(26),
  'Harness API Key': `pat.${any(22)}.${any(24)}.${any(20)}`,
  'Prefect Token': 'pnu_' + any(36),
  'OpenAI API Key': `sk-proj-${any(74)}T3BlbkFJ${any(74)}`,
  'Anthropic API Key': `sk-ant-api03-${any(93)}AA`,
  'OpenRouter API Key': 'sk-or-v1-' + hex(64),
  'Hugging Face Token': 'hf_' + any(34),
  'Groq API Key': 'gsk_' + any(52),
  'Replicate Token': 'r8_' + any(37),
  'xAI API Key': 'xai-' + any(80),
  'Perplexity API Key': 'pplx-' + any(48),
  'LangSmith API Key': `lsv2_pt_${hex(32)}_${hex(10)}`,
  'Pinecone API Key': 'pcsk_' + any(70),
  'Slack Token': `xoxb-${num(12)}-${num(13)}-${any(24)}`,
  'Slack Webhook': `hooks.slack.com/services/T${cap(8)}/B${cap(8)}/${any(24)}`,
  'Discord Webhook': `discord.com/api/webhooks/${num(18)}/${any(68)}`,
  'Discord Bot Token': `M${any(25)}.${any(6)}.${any(38)}`,
  'Microsoft Teams Webhook': `webhook.office.com/webhookb2/${uuid()}@${uuid()}/IncomingWebhook/${hex(32)}/${uuid()}`,
  'Telegram Bot Token': `${num(10)}:A${any(34)}`,
  'Twilio API Key': 'SK' + hex(32),
  'Twilio Account SID': 'AC' + hex(32),
  'SendGrid API Key': `SG.${any(22)}.${any(43)}`,
  'Mailgun API Key': 'key-' + hex(32),
  'Mailchimp API Key': hex(32) + '-us14',
  'Brevo API Key': `xkeysib-${hex(64)}-${any(16)}`,
  'Resend API Key': `re_${any(8)}_${any(24)}`,
  'Stripe API Key': 'sk_live_' + any(24),
  'Stripe Restricted API Key': 'rk_live_' + any(24),
  'Stripe Test Key': 'sk_test_' + any(24),
  'Stripe Webhook Secret': 'whsec_' + any(32),
  'Stripe Publishable Key (public by design)': 'pk_live_' + any(24),
  'PayPal Braintree Access Token': `access_token$production$${low(16)}$${hex(32)}`,
  'Square Token': 'sq0atp-' + any(22),
  'Shopify Token': 'shpat_' + hex(32),
  'Razorpay Key ID': 'rzp_live_' + any(14),
  'Flutterwave Key': `FLWSECK-${hex(32)}-X`,
  'Plaid Access Token': 'access-production-' + uuid(),
  'EasyPost API Key': 'EZAK' + any(54),
  'Shippo Token': 'shippo_live_' + hex(40),
  'GoCardless or Lob Key': 'live_' + any(40),
  'Duffel Token': 'duffel_live_' + any(43),
  'Airtable Token': `pat${any(14)}.${hex(64)}`,
  'Apify Token': 'apify_api_' + any(36),
  'Asana Token': `1/${num(16)}:${hex(32)}`,
  'ClickUp Token': `pk_${num(8)}_${cap(32)}`,
  'Contentful Management Token': 'CFPAT-' + any(43),
  'Databricks Token': 'dapi' + hex(32),
  'Dropbox Token': 'sl.' + any(135),
  'Dynatrace Token': `dt0c01.${cap(24)}.${cap(64)}`,
  'Figma Token': 'figd_' + any(40),
  'Frame.io Token': 'fio-u-' + any(64),
  'Grafana Token': `glsa_${any(32)}_${hex(8)}`,
  'HubSpot Token': 'pat-na1-' + uuid(),
  'Infracost API Key': 'ico-' + any(32),
  'LaunchDarkly Key': 'sdk-' + uuid(),
  'Linear API Key': 'lin_api_' + any(40),
  'MaxMind License Key': `${any(6)}_${any(29)}_mmk`,
  'New Relic Key': 'NRAK-' + cap(27),
  'New Relic Browser Key (public by design)': 'NRJS-' + hex(19),
  'Notion Token': 'ntn_' + num(11) + any(35),
  'Okta API Token': 'SSWS 00' + any(40),
  'Postman API Key': `PMAK-${hex(24)}-${hex(34)}`,
  'ReadMe API Key': 'rdme_' + low(70),
  'Sentry Token': 'sntryu_' + hex(64),
  'Sentry DSN (public by design)': `https://${hex(32)}@o1.ingest.sentry.io/12345`,
  'Typeform Token': 'tfp_' + any(59),
  'Zapier Webhook': `hooks.zapier.com/hooks/catch/${num(7)}/${low(7)}`,
  '1Password Credential': `A3-${cap(6)}-${cap(11)}-${cap(5)}-${cap(5)}-${cap(5)}`,
  'Facebook Access Token': 'EAA' + any(180),
  'Facebook OAuth': `facebook="${hex(32)}"`,
  'Facebook App Token': `${num(16)}|${any(27)}`,
  'Twitter Access Token': `twitter ${num(18)}-${any(40)}`,
  'Twitter OAuth': `twitter:"${any(44)}"`,
  'Twitter Bearer Token': 'A'.repeat(22) + any(90),
  'Mapbox Secret Token': `sk.eyJ${any(60)}.${any(22)}`,
  'Mapbox Temporary Token': `tk.eyJ${any(60)}.${any(22)}`,
  'Mapbox Public Token (public by design)': `pk.eyJ${any(60)}.${any(22)}`,
  'Algolia API Key': `algoliasearch("${cap(10)}","${hex(32)}"`,
  'Generic API Key': `api_key="${low(32)}"`,
  'JSON Web Token': jwt,
  'Encrypted JSON Web Token': `eyJ${any(40)}.${any(43)}.${any(16)}.${any(60)}.${any(22)}`,
  'Private Key': `-----BEGIN ENCRYPTED PRIVATE KEY-----\n${any(64)}\n${any(20)}==\n-----END ENCRYPTED PRIVATE KEY-----`,
  'Age Secret Key': 'AGE-SECRET-KEY-1' + cap(58),
  'Password in URL': `postgres://admin:${low(8)}@db.example.test:5432`,
  'Authorization Header': 'Bearer ' + any(40),
};

test('every secret format has a sample, and is found whole and under its own name', () => {
  const formats = vm.runInContext('Object.keys({ ...keyFormats, ...wholeTextFormats })', context);
  assert.deepEqual([...formats].sort(), Object.keys(samples).sort());
  for (const [name, secret] of Object.entries(samples)) {
    assert.deepEqual(secretsIn(`{value:${/"/.test(secret) ? secret : `"${secret}"`}}`), [{ name, secret }], name);
  }
});

test('keys inside JSON strings, escapes, and Base64 are found', () => {
  const key = samples['SendGrid API Key'];
  for (const text of [
    JSON.stringify(JSON.stringify({ a: key })), `\\u0022${key}\\u0022`, `&quot;${key}&quot;`, `/* ${key} */`, `// ${key}`,
    `"https://x.test/?k=${key}&a=1"`, `atob("${btoa(`x ${key}`)}")`, `"${btoa(JSON.stringify({ secretKey: key }))}"`,
  ]) {
    assert.deepEqual(secretsIn(text).map(({ secret }) => secret), [key], text.slice(0, 40));
  }
});

test('private keys split into pieces or cut short are found', () => {
  const line = any(64);
  for (const text of [`["-----BEGIN PRIVATE KEY-----","${line}","-----END PRIVATE KEY-----"].join("\\n")`,
    `"-----BEGIN RSA PRIVATE KEY-----\\n" + "${line}\\n" + "-----END RSA PRIVATE KEY-----"`, `-----BEGIN EC PRIVATE KEY-----\n${line}${line}`,
    `-----BEGIN PGP PRIVATE KEY BLOCK-----\nVersion: 1\n\n${line}\n-----END PGP PRIVATE KEY BLOCK-----`]) {
    assert.deepEqual(secretsIn(text).map(({ name }) => name), ['Private Key'], text.slice(0, 50));
  }
});

const NAMED = 'Possible secret (from its name)';

test('secrets without a known format are found by their name', () => {
  for (const value of [low(24), any(20), hex(40), 'aB3+dE6/gH9jK2mN5pQ8rS1tU4vW7xY0zA3bC6dE']) {
    for (const text of [`clientSecret:"${value}"`, `"x-auth-token": '${value}'`, `const DD_TOKEN="${value}"`, `set("access_token", "${value}")`,
      `datadog:"${value}"`, `mixpanel.init("${value}")`, `process.env.TOKEN||"${value}"`, `"/x?access_token=${value.replace(/[+/]/g, '')}"`,
      `\nSERVICE_TOKEN=${value}\n`]) {
      assert.deepEqual(secretsIn(text).map(({ name }) => name), [NAMED], text);
    }
  }
  assert.equal(secretsIn('password:"hunter2!"').length, 1);
  assert.equal(secretsIn(`{stripeClientSecret:"${low(24)}"}`)[0].secret, `stripeClientSecret:"${low(24)}"`);
});

test('ordinary text and code with such names are not secrets', () => {
  // Taken from real applications.
  const text = ['key:"isFormat2DArray"', 'Key:"instanceAi.usage.period.last7Days"', 'credentialPicker:`_credentialPicker_1bdzt_32`', 'secret:`_secret_1rcun_565`',
    'Key:`N8N_CHAT_ARTIFACT_VIEWER_WIDTH`', 'ApiKey: "sk-my-openai-1st-key"', 'password_2","password_2_off"', 'key:`drawXAxisLabelAndGroup`',
    'key],"onUpdate:modelValue"', 'Password:"),B?$e.createElement("', 'Token:`--color--blue-500`', 'password:"Password"', 'password:"user.password"',
    'secret:`2FA（双因素身份验证）`', 'PasswordView-BbpDZ9vk.js","assets/AuthView-CVMKX5_G.js"', 'token:"${token}"', 'tokenUrl:"https://auth.test/oauth2/token1"',
    '"xoxb-your-token-here"', "key_as_string: '2015-01-30T01:00:00.000Z'", 'Segment="[A-Za-z0-9]+"', 'token:"keyword.tag-$1"', 'Bearer authentication', '"Basic information about this"', '"https://${user}:${password}@host"', 'eyJhbGciOi......'].join(';\n');
  assert.deepEqual(secretsIn(text), []);
});

test('hostile input finishes quickly', () => {
  const start = performance.now();
  for (const piece of ['eyJ', 'https://', 'https://a:b@', '&a=', '?sv=a&', 'sig=', 'key:"', '?key=', 'A_KEY=', 'AAAA', 'a.', '-----BEGIN PRIVATE KEY-----A', '\\', '&#x',
    'atob("aaaaaaaa', 'Bearer a', 'algolia ', `AKIA${cap(16)} `]) {
    secretsIn(piece.repeat(200000 / piece.length));
  }
  assert.ok(performance.now() - start < 4000);
});
