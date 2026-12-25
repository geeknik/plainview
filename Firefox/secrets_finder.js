// Page content controls the input, so every pattern must run in linear time:
// limit gaps between a label and its value, and anchor the start of long runs.
// The first group holds keys without spaces or quotes. They are searched for only in unbroken runs of
// characters, which are a small part of a script. (?<![0-9A-Za-z]) keeps a key's first letters from matching inside a longer word.
const keyFormats = {
  // Cloud and hosting
  "AWS API Key": /(?<![0-9A-Za-z])(?:AKIA|ASIA|ABIA|ACCA)[0-9A-Z]{16}(?![0-9A-Za-z])/g,
  "AWS Bedrock API Key": /(?<![0-9A-Za-z])(?:ABSK[0-9A-Za-z+\/]{100,300}={0,2}|bedrock-api-key-[0-9A-Za-z+\/=]{20,3000})/g,
  "AWS AppSync API Key": /(?<![0-9A-Za-z])da2-[0-9a-z]{26}(?![0-9A-Za-z])/g,
  "Amazon MWS Auth Token": /amzn\.mws\.[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g,
  "Azure Storage or Service Bus Key": /(?:AccountKey|SharedAccessKey)=[0-9A-Za-z+\/]{40,88}={0,2}/g,
  "Azure AD Client Secret": /(?<![\w.~\-])[\w.~\-]{3}[0-9]Q~[\w.~\-]{31,34}(?![\w.~\-])/g,
  "Google API Key": /AIza[0-9A-Za-z\-_]{35}/g,
  "Google OAuth Client ID (public by design)": /(?<![0-9])[0-9]{1,30}-[0-9A-Za-z_]{32}\.apps\.googleusercontent\.com/g,
  "Google OAuth Client Secret": /(?<![0-9A-Za-z])GOCSPX-[\w\-]{28}/g,
  "Google OAuth Access Token": /ya29\.[0-9A-Za-z\-_]+/g,
  "Google OAuth Refresh Token": /(?<![\w\/.])1\/\/0[\w\-]{35,200}/g,
  "Firebase Cloud Messaging Server Key": /(?<![\w\-])AAAA[\w\-]{7}:[\w\-]{140}/g,
  "Alibaba Access Key ID": /(?<![0-9A-Za-z])LTAI[0-9A-Za-z]{12,24}(?![0-9A-Za-z])/g,
  "Tencent Cloud Secret ID": /(?<![0-9A-Za-z])AKID[0-9A-Za-z]{32}(?![0-9A-Za-z])/g,
  "Yandex Cloud Key": /(?<![\w\-])(?:AQVN[\w\-]{35,38}|YC[A-Z][\w\-]{37}|t1\.[\w\-]{10,300}={0,2}\.[\w\-]{86}={0,2})(?![\w\-])/g,
  "DigitalOcean Token": /(?<![0-9A-Za-z])do[opr]_v1_[0-9a-f]{64}/g,
  "Cloudflare Origin CA Key": /(?<![0-9A-Za-z])v1\.0-[0-9a-f]{24}-[0-9a-f]{146}/g,
  "Fly.io Token": /(?<![0-9A-Za-z])(?:fo1_[\w\-]{43}|fm(?:1[ar]|2)_[0-9A-Za-z+\/]{100,2000}={0,3})/g,
  "Netlify Token": /(?<![0-9A-Za-z])nf[pcouwk]_[0-9A-Za-z]{36,40}/g,
  "PlanetScale Credential": /(?<![0-9A-Za-z])pscale_(?:tkn|oauth|pw)_[\w=.\-]{32,64}/g,
  "Supabase Secret Key": /(?<![0-9A-Za-z])(?:sb_secret_[\w\-]{20,60}|sbp_[0-9a-f]{40})/g,
  "Supabase Publishable Key (public by design)": /(?<![0-9A-Za-z])sb_publishable_[\w\-]{20,60}/g,
  "Terraform Cloud Token": /(?<![0-9A-Za-z])[0-9A-Za-z]{14}\.atlasv1\.[\w=\-]{60,70}/g,
  "HashiCorp Vault Token": /(?<![\w.])hv[sbr]\.[\w\-]{24,300}/g,
  "Pulumi Token": /(?<![0-9A-Za-z])pul-[0-9a-f]{40}/g,
  "Doppler Token": /(?<![0-9A-Za-z])dp\.(?:pt|st|ct|sa|scim|audit)\.(?:[\w\-]{2,35}\.)?[0-9A-Za-z]{40,44}/g,
  "Tailscale Key": /(?<![0-9A-Za-z])tskey-(?:[a-z]{2,10}-)?[0-9A-Za-z]{8,30}-[0-9A-Za-z]{16,50}/g,
  "OpenShift Token": /(?<![0-9A-Za-z])sha256~[\w\-]{43}/g,
  "Scalingo Token": /(?<![0-9A-Za-z])tk-us-[\w\-]{48}/g,

  // Source code, packages, and builds
  "GitHub Token": /(?<![0-9A-Za-z])(?:gh[pousr]_[0-9A-Za-z]{36,}|github_pat_[0-9A-Za-z_]{82})/g,
  "GitLab Token": /(?<![0-9A-Za-z])(?:gl(?:pat|dt|rt|rtr|ft|imt|agent|oas|soat|ptt|ffct)-[\w\-]{20,300}(?:\.[0-9a-z]{2}\.?[0-9a-z]{7,20})?|glcbt-[0-9A-Za-z]{1,5}_[\w\-]{20}|GR1348941[\w\-]{20})/g,
  "GitLab Session": /_gitlab_session=[0-9a-z]{32}/g,
  "Atlassian Token": /(?<![0-9A-Za-z])AT(?:ATT3|CTT3|BB)[\w=\-]{24,300}/g,
  "npm Token": /(?<![0-9A-Za-z])npm_[0-9A-Za-z]{36}(?![0-9A-Za-z])/g,
  "PyPI Token": /(?<![0-9A-Za-z])pypi-AgE[\w\-]{50,1000}/g,
  "RubyGems Token": /(?<![0-9A-Za-z])rubygems_[0-9a-f]{48}/g,
  "Clojars Token": /(?<![0-9A-Za-z])CLOJARS_[0-9a-z]{60}/gi,
  "Artifactory Token": /(?<![0-9A-Za-z])(?:AKCp[0-9A-Za-z]{69}|cmVmd[0-9A-Za-z]{59})(?![0-9A-Za-z])/g,
  "Docker Hub Token": /(?<![0-9A-Za-z])dckr_(?:pat|oat)_[\w\-]{27,32}/g,
  "SonarQube Token": /(?<![0-9A-Za-z])sq[upa]_[0-9a-f]{40}/g,
  "Sourcegraph Token": /(?<![0-9A-Za-z])sgp_(?:(?:[0-9a-f]{16}|local)_)?[0-9a-f]{40}/gi,
  "Buildkite Token": /(?<![0-9A-Za-z])bk(?:ua|pat)_[0-9a-f]{40}/g,
  "Octopus Deploy API Key": /(?<![0-9A-Za-z])API-[0-9A-Z]{26}(?![0-9A-Za-z])/g,
  "Harness API Key": /(?<![0-9A-Za-z])[ps]at\.[\w\-]{22}\.[0-9A-Za-z]{24}\.[0-9A-Za-z]{20}/g,
  "Prefect Token": /(?<![0-9A-Za-z])pnu_[0-9A-Za-z]{36}/g,

  // AI services
  "OpenAI API Key": /(?<![0-9A-Za-z\-_])sk-(?:(?:proj|svcacct|admin|None)-[\w\-]{40,200}|[0-9A-Za-z]{20}T3BlbkFJ[0-9A-Za-z]{20}|[0-9A-Za-z]{48})(?![0-9A-Za-z])/g,
  "Anthropic API Key": /(?<![0-9A-Za-z])sk-ant-[a-z0-9]{3,10}-[\w\-]{80,120}/g,
  "OpenRouter API Key": /(?<![0-9A-Za-z])sk-or-v1-[0-9a-f]{64}/g,
  "Hugging Face Token": /(?<![0-9A-Za-z_])(?:hf_|api_org_)[A-Za-z0-9]{34}(?![0-9A-Za-z])/g,
  "Groq API Key": /(?<![0-9A-Za-z])gsk_[0-9A-Za-z]{48,56}/g,
  "Replicate Token": /(?<![0-9A-Za-z])r8_[0-9A-Za-z]{37}/g,
  "xAI API Key": /(?<![0-9A-Za-z])xai-[0-9A-Za-z]{70,90}/g,
  "Perplexity API Key": /(?<![0-9A-Za-z])pplx-[0-9A-Za-z]{48}/g,
  "LangSmith API Key": /(?<![0-9A-Za-z])lsv2_(?:pt|sk)_[0-9a-f]{32}_[0-9a-f]{10}/g,
  "Pinecone API Key": /(?<![0-9A-Za-z])pcsk_[0-9A-Za-z_]{50,80}/g,

  // Messages and email
  "Slack Token": /(?<![0-9A-Za-z])(?:xox[abeoprs]-(?:[0-9]{1,14}-){1,4}[0-9A-Za-z]{10,250}|xox[abeoprs]-(?=[A-Za-z]{0,40}[0-9])[0-9A-Za-z]{8,48}(?![0-9A-Za-z\-])|xoxe\.xox[bp]-[0-9]-[0-9A-Za-z]{100,250}|xapp-[0-9]-[0-9A-Z]{5,30}-[0-9]{5,20}-[0-9a-f]{20,100})/g,
  "Slack Webhook": /hooks\.slack\.com\/(?:services|workflows|triggers)\/[0-9A-Za-z+\/]{20,100}/g,
  "Discord Webhook": /discord(?:app)?\.com\/api\/(?:v[0-9]{1,2}\/)?webhooks\/[0-9]{5,25}\/[\w\-]{10,100}/g,
  "Discord Bot Token": /(?<![\w\-])[MNO][\w\-]{23,27}\.[\w\-]{6}\.[\w\-]{27,40}(?![\w\-])/g,
  "Microsoft Teams Webhook": /webhook\.office\.com\/webhookb2\/[^\s"'`<>\\]{60,400}/gi,
  "Telegram Bot Token": /(?<![0-9A-Za-z])(?:bot)?[0-9]{5,16}:A[\w\-]{34}(?![\w\-])/g,
  "Twilio API Key": /(?<![0-9A-Za-z])SK[0-9a-f]{32}(?![0-9A-Za-z])/g,
  "Twilio Account SID": /(?<![0-9A-Za-z])AC[0-9a-f]{32}(?![0-9A-Za-z])/g,
  "SendGrid API Key": /(?<![0-9A-Za-z])SG\.[\w\-]{16,32}\.[\w\-]{16,64}/g,
  "Mailgun API Key": /(?<![0-9A-Za-z])(?:key-[0-9a-f]{32}|[0-9a-f]{32}-[0-9a-f]{8}-[0-9a-f]{8})(?![0-9A-Za-z\-])/g,
  "Mailchimp API Key": /(?<![0-9A-Za-z])[0-9a-f]{32}-us[0-9]{1,2}(?![0-9A-Za-z])/g,
  "Brevo API Key": /(?<![0-9A-Za-z])xkeysib-[0-9a-f]{64}-[0-9A-Za-z]{16}/g,
  "Resend API Key": /(?<![0-9A-Za-z])re_[0-9A-Za-z]{8}_[0-9A-Za-z]{24}(?![0-9A-Za-z])/g,

  // Payments and shops
  "Stripe API Key": /(?<![0-9A-Za-z])sk_(?:live|prod)_[0-9a-zA-Z]{10,}/g,
  "Stripe Restricted API Key": /(?<![0-9A-Za-z])rk_(?:live|prod)_[0-9a-zA-Z]{10,}/g,
  "Stripe Test Key": /(?<![0-9A-Za-z])[sr]k_test_[0-9a-zA-Z]{10,}/g,
  "Stripe Webhook Secret": /(?<![0-9A-Za-z])whsec_[0-9A-Za-z+\/]{32,64}/g,
  "Stripe Publishable Key (public by design)": /(?<![0-9A-Za-z])pk_(?:live|test)_[0-9a-zA-Z]{20,}/g,
  "PayPal Braintree Access Token": /access_token\$(?:production|sandbox)\$[0-9a-z]{16}\$[0-9a-f]{32}/g,
  "Square Token": /(?<![0-9A-Za-z])(?:sq0[a-z]{3}-[\w\-]{22,60}|EAAA[\w\-]{56,60}(?![\w\-]))/g,
  "Shopify Token": /(?<![0-9A-Za-z])shp(?:at|ca|pa|ss|tka|ua)_[0-9a-fA-F]{32}/g,
  "Razorpay Key ID": /(?<![0-9A-Za-z])rzp_(?:live|test)_[0-9A-Za-z]{14}(?![0-9A-Za-z])/g,
  "Flutterwave Key": /(?<![0-9A-Za-z])FLWSECK(?:_TEST)?-[0-9A-Za-z]{12,40}(?:-X)?/g,
  "Plaid Access Token": /(?<![0-9A-Za-z])access-(?:sandbox|development|production)-[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}/g,
  "EasyPost API Key": /(?<![0-9A-Za-z])EZ[AT]K[0-9A-Za-z]{54}/g,
  "Shippo Token": /(?<![0-9A-Za-z])shippo_(?:live|test)_[0-9a-f]{40}/gi,
  "GoCardless or Lob Key": /(?<!\w)(?:live|test)_(?:[\w=\-]{40}|(?:pub_)?[0-9a-f]{31,35})(?![\w=\-])/g,
  "Duffel Token": /(?<![0-9A-Za-z])duffel_(?:test|live)_[\w=\-]{43}/g,

  // Work, analytics, and monitoring tools
  "Airtable Token": /(?<![0-9A-Za-z])pat[0-9A-Za-z]{14}\.[0-9a-f]{64}/g,
  "Apify Token": /(?<![0-9A-Za-z])apify_api_[0-9A-Za-z\-]{36}/g,
  "Asana Token": /(?<![0-9A-Za-z])[0-2]\/[0-9]{10,20}(?:\/[0-9]{10,20})?:[0-9A-Za-z]{32}(?![0-9A-Za-z])/g,
  "ClickUp Token": /(?<![0-9A-Za-z])pk_[0-9]{5,10}_[0-9A-Z]{32}/g,
  "Contentful Management Token": /(?<![0-9A-Za-z])CFPAT-[\w\-]{40,50}/g,
  "Databricks Token": /(?<![0-9A-Za-z])dapi[0-9a-f]{32}(?:-[0-9])?(?![0-9A-Za-z])/g,
  "Dropbox Token": /(?<![\w.\-])sl\.(?:u\.)?[\w=\-]{100,1500}/g,
  "Dynatrace Token": /(?<![0-9A-Za-z])dt0[a-zA-Z][0-9]{2}\.[0-9A-Za-z]{24}\.[0-9A-Za-z]{64}/g,
  "Figma Token": /(?<![0-9A-Za-z])fig[dour]_[\w\-]{36,60}/g,
  "Frame.io Token": /(?<![0-9A-Za-z])fio-u-[\w=\-]{64}/g,
  "Grafana Token": /(?<![0-9A-Za-z])(?:glsa_[0-9A-Za-z]{32}_[0-9A-Fa-f]{8}|glc_[0-9A-Za-z+\/]{32,400}={0,3}|eyJrIjoi[0-9A-Za-z]{70,400}={0,3})/g,
  "HubSpot Token": /(?<![0-9A-Za-z])pat-(?:na|eu|ap)[0-9]-[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}/g,
  "LaunchDarkly Key": /(?<![0-9A-Za-z])(?:sdk|api)-[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}/g,
  "Infracost API Key": /(?<![0-9A-Za-z])ico-[0-9A-Za-z]{32}(?![0-9A-Za-z])/g,
  "Linear API Key": /(?<![0-9A-Za-z])lin_(?:api|oauth)_[0-9A-Za-z]{40,64}/g,
  "MaxMind License Key": /(?<![0-9A-Za-z])[0-9A-Za-z]{6}_[0-9A-Za-z]{29}_mmk/g,
  "New Relic Key": /(?<![0-9A-Za-z])(?:NRAK-[0-9A-Z]{27}|NRI[IQ]-[\w\-]{32}|NRAA-[0-9a-f]{27})/g,
  "New Relic Browser Key (public by design)": /(?<![0-9A-Za-z])NRJS-[0-9a-f]{19}/g,
  "Notion Token": /(?<![0-9A-Za-z])(?:ntn_[0-9A-Za-z]{40,50}|secret_[0-9A-Za-z]{43}(?![0-9A-Za-z]))/g,
  "Postman API Key": /(?<![0-9A-Za-z])PMAK-[0-9a-f]{24}-[0-9a-f]{34}/gi,
  "ReadMe API Key": /(?<![0-9A-Za-z])rdme_[0-9a-z]{70}/g,
  "Sentry Token": /(?<![0-9A-Za-z])(?:sntrys_[0-9A-Za-z+\/=_]{60,500}|sntryu_[0-9a-f]{64})/g,
  "Sentry DSN (public by design)": /https:\/\/[0-9a-f]{32}(?::[0-9a-f]{32})?@[\w.\-]{4,200}\/[0-9]{1,20}/g,
  "Typeform Token": /(?<![0-9A-Za-z])tfp_[\w.=\-]{59}/g,
  "Zapier Webhook": /hooks\.zapier\.com\/hooks\/catch\/[0-9]{1,15}\/[0-9A-Za-z]{4,20}/g,
  "1Password Credential": /(?<![0-9A-Za-z])(?:A3-[0-9A-Z]{6}-(?:[0-9A-Z]{11}|[0-9A-Z]{6}-[0-9A-Z]{5})(?:-[0-9A-Z]{5}){3}|ops_eyJ[0-9A-Za-z+\/]{250,2000}={0,3})/g,

  // Social networks and maps
  "Facebook Access Token": /(?<![0-9A-Za-z])EAA(?:CEdEose0cBA[0-9A-Za-z]{1,300}|[0-9A-Za-z]{90,400})/g,
  "Facebook App Token": /(?<![0-9])[0-9]{15,16}(?:\||%7C)[\w\-]{27,40}(?![\w\-])/g,
  "Twitter Bearer Token": /(?<![0-9A-Za-z])A{20,22}[0-9A-Za-z%]{80,110}(?![0-9A-Za-z%])/g,
  "Mapbox Secret Token": /(?<![\w.-])sk\.eyJ[\w-]{10,}\.[\w-]{20,}/g,
  "Mapbox Temporary Token": /(?<![\w.-])tk\.eyJ[\w-]{10,}\.[\w-]{20,}/g,
  "Mapbox Public Token (public by design)": /(?<![\w.-])pk\.eyJ[\w-]{10,}\.[\w-]{20,}/g,

  // Any service
  "JSON Web Token": /(?<![\w-])eyJ[\w-]{10,}\.eyJ[\w-]{10,}(?:\.[\w-]*)?/g,
  "Encrypted JSON Web Token": /(?<![\w-])eyJ[\w-]{10,}\.[\w-]{0,1000}\.[\w-]{10,30}\.[\w-]{10,}\.[\w-]{16,90}/g,
  "Age Secret Key": /AGE-SECRET-KEY-1[0-9A-Z]{58}/g,
};

// These can contain other characters, so they are searched for in the whole text.
const wholeTextFormats = {
  "Signed AWS URL": /https:\/\/(?=[^\s"'`<>\\]{1,2000}?[?&]X-Amz-Signature=[0-9a-f]{64})[^\s"'`<>\\]{1,4000}/g,
  "Azure Shared Access Signature": /[?&](?=[^\s"'`<>\\]{0,300}\bs[vepr]=)(?:[^\s"'`<>\\&]{1,300}&){0,15}sig=[0-9A-Za-z%+\/]{40,100}=?/g,
  "Heroku API Key": /heroku.{0,40}?[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|(?<![0-9A-Za-z])HRKU-[\w\-]{36,64}/gi,
  "Okta API Token": /(?<![0-9A-Za-z])SSWS\s{1,5}[\w\-]{40,44}/g,
  "Facebook OAuth": /facebook.{0,40}?['"][0-9a-f]{32}['"]/gi,
  "Twitter Access Token": /twitter.{0,40}?[1-9][0-9]{1,20}-[0-9a-z]{40}/gi,
  "Twitter OAuth": /twitter.{0,40}?['"][0-9a-z]{35,44}['"]/gi,
  "Algolia API Key": /algolia.{0,60}?["'`][0-9a-f]{32}["'`]/gi,
  "Generic API Key": /api[_-]?key.{0,40}?['"][0-9a-z]{32,45}['"]/gi,
  // A key can be split into quoted pieces, or lack its last line.
  "Private Key": /-----BEGIN (?:[A-Z0-9]{2,12} ){0,3}PRIVATE KEY(?: BLOCK)?-----(?:(?:[\w+\/=\s\\:;,.()"'`]|-(?!----)){40,12000}-----END (?:[A-Z0-9]{2,12} ){0,3}PRIVATE KEY(?: BLOCK)?-----|(?:[\w+\/=\s]|\\[nr]){64,12000})/g,
  "Password in URL": /(?:\b(?:https?|wss?|s?ftps?|ssh|git|postgres(?:ql)?|mysql|mariadb|mongodb(?:\+srv)?|rediss?|amqps?|mqtts?|smtps?|ldaps?|cloudinary)|):\/\/[^\s"'`<>\/:@${}\\?#]{0,100}:[^\s"'`<>\/:@${}\\?#]{3,200}@[\w[][\w.\-:\]]{2,200}/g,
  "Authorization Header": /(?<![\w\-])(?:Bearer|Basic)\s{1,3}(?=[^\s"'`]{0,60}[0-9])[\w+\/.~\-]{16,2000}={0,2}/gi,
};

const UNBROKEN_RUN = /[\w.\-+\/=:%|$~@]{20,}/g;

// A value whose name says that it is secret: clientSecret: "...", "x-auth-token": "...", DB_PASSWORD="...",
// set("api_key", "..."). It covers the many services whose keys have no format of their own.
const NAMED_SECRET = 'Possible secret (from its name)';
const SECRET_LABEL = String.raw`(?<label>key|token|secret|passw(?:or)?d|passphrase|pwd|credentials?|signature|salt|(?:api|app|access|account|auth|client|project|tenant)[_\-. ]?id)(?<rest>[\w.\-]{0,30})`;
const SERVICE = 'algolia|amplitude|appcenter|auth0|bugsnag|braintree|cloudflare|cloudinary|contentful|datadog|discord|dropbox|fastly|firebase|' +
  'flickr|foursquare|fullstory|giphy|github|gitlab|here|hotjar|intercom|ipstack|jira|launchdarkly|linkedin|logrocket|mailchimp|mailgun|' +
  'mixpanel|netlify|newrelic|okta|onesignal|openweather(?:map)?|optimizely|paypal|pendo|plaid|pubnub|pusher|rollbar|segment|sendbird|' +
  'sentry|shopify|slack|snyk|spotify|square|stripe|tmdb|trello|twilio|twitch|unsplash|zendesk';
const SECRET_VALUE = String.raw`(?<quote>["'\`])(?<value>[^\s"'\`<>\\]{6,500})\k<quote>`;
const namedSecrets = [
  new RegExp(String.raw`${SECRET_LABEL}["'\`\])]{0,3}\s{0,10}(?:=>|[:=]{1,3}|,|\|\|)\s{0,10}${SECRET_VALUE}`, 'gi'),
  // algolia: "...", and mixpanel.init("..."), Pusher("...").
  new RegExp(String.raw`(?:${SERVICE})["'\`\]]{0,2}\s{0,5}(?:[:=(]|\|\|)\s{0,5}${SECRET_VALUE}`, 'gi'),
  new RegExp(String.raw`\b(?:init|initialize|start|setKey|setApiKey|setToken|setPublishableKey)\(\s{0,10}${SECRET_VALUE}`, 'g'),
  // ?api_key=... in an address, and API_KEY=... in a settings file or a command.
  new RegExp(String.raw`[?&][\w.\-]{0,30}?${SECRET_LABEL}=(?<value>[\w+\/.~%\-]{12,500})`, 'gi'),
  /(?<![\w.])[A-Z][A-Z0-9_]{0,40}(?<label>KEY|TOKEN|SECRET|PASSWORD|PASSWD|PWD)(?<rest>[A-Z0-9_]{0,20})=(?<value>[^\s"'`<>\\;,(){}]{8,500})/g,
];

function findSecrets({ sources, documents }, stored) {
  const pageSite = siteOf(documents[0].url);
  const secrets = collectResults(stored.secrets, ({ secret }) => secret);
  for (const { source, url, text } of sources) {
    const external = siteOf(url) !== pageSite;
    const content = readableText(text);
    const runs = (content.match(UNBROKEN_RUN) || []).join('\n');
    const known = [];
    for (const [formats, searched] of [[keyFormats, runs], [wholeTextFormats, content]]) {
      for (const [name, pattern] of Object.entries(formats)) {
        for (const [secret] of searched.matchAll(pattern)) {
          if (known.length < 1000) known.push(secret);
          secrets.add({ name, secret, source, external });
        }
      }
    }
    for (const pattern of namedSecrets) {
      for (const { 0: match, index, groups: { label = '', rest = '', value } } of content.matchAll(pattern)) {
        if (looksSecret(label, rest, value) && !known.some(found => found.includes(value) || value.includes(found))) {
          // Show the whole name: clientSecret rather than Secret.
          const start = content.slice(Math.max(0, index - 40), index).match(/[\w.\-]*$/)[0];
          secrets.add({ name: NAMED_SECRET, secret: start + match, source, external });
        }
      }
    }
  }
  return secrets.list().sort((a, b) => a.name.localeCompare(b.name));
}

// Most values with such a name are text, translation keys, or code. Real ones look random.
function looksSecret(label, rest, value) {
  // Templates, addresses, dates, code between two strings, and text in other alphabets.
  if (/\$\{|\$[0-9]|^\[|^[0-9]{4}-[0-9]{2}-[0-9]{2}(?:T|$)|\{\{|%[sd]|^(?:https?:|\.{0,2}\/[a-z]|data:|#)|^[),;\]]|\($|=>|\.\w+\(|[^\x21-\x7e]/i.test(value)) return false;
  // File names, and class names written by build tools: "_picker_1bdzt_32".
  if (/\.(?:m?js|css|svg|png|jpe?g|gif|webp|json|html?)$|^_[A-Za-z][\w\-]*_[0-9a-z]{4,6}_[0-9]+$/.test(value)) return false;
  const isPassword = /^(?:pass|pwd|secret)/i.test(label) && !rest;
  if (isPassword && value.length < 20) return /[0-9!@#$%^&*+=?~]/.test(value) && !/^[A-Za-z]+(?:[_\-.][A-Za-z]+)+$/.test(value);
  if (value.length < 12 || randomness(value) < 2.5) return false;
  if (!/[0-9]/.test(value)) return value.length >= 16 && /[a-z][A-Z]/.test(value) && !readsLikeWords(value, 0.3);
  return /^[0-9a-f\-]+$/i.test(value) || !readsLikeWords(value, 0.55);
}

// In English and in code, most neighbouring letters form one of these common pairs. In random text few do.
// Random keys also change between letters and digits often. With both checks, fewer than 1 in 200 random
// 16-character keys looks like words, and practically no longer ones.
const COMMON_PAIRS = new Set(('th he in er an re on at en nd ti es or te of ed is it al ar st to nt ng se ha as ou io le ve co me de hi ri ro ic ne ea ra ce li ch ' +
  'll be ma si om ur ca el ta la ns di fo ho pe ec pr no ct us ac ot il tr ly nc et ut ss so rs un lo wa ge ie wh ee wi em ad ol rt po ' +
  'we na ul ni ts mo ow pa im mi ai sh ir su id os iv ia am fi ci vi pl ig tu ev ld ry mp fe bl ab gh ty op wo sa ay ex ke fr oo').split(' '));

function readsLikeWords(value, share) {
  const switches = value.match(/[a-z](?=[0-9])|[0-9](?=[a-z])/gi) || [];
  const pairs = Array.from(value.toLowerCase().matchAll(/(?=([a-z]{2}))/g), ([, pair]) => pair);
  return switches.length <= 4 && pairs.length >= 4 && pairs.filter(pair => COMMON_PAIRS.has(pair)).length / pairs.length >= share;
}

// Shannon entropy in bits for each character.
function randomness(value) {
  const counts = new Map();
  for (const character of value) counts.set(character, (counts.get(character) || 0) + 1);
  let bits = 0;
  for (const count of counts.values()) bits -= count / value.length * Math.log2(count / value.length);
  return bits;
}
