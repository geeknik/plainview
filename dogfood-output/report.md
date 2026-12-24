# Plainview Firefox smoke test

**Target:** `http://127.0.0.1:8765/tests/fixtures/browser-smoke.html` (local synthetic fixture)

**Date:** 2026-12-24

**Scope:** Firefox toolbar popup: scan, results, search, rescan, export, and Clear

**Build:** `849542e`; Firefox Nightly 164.0a1, geckodriver 0.37.1, Selenium 4.55.0; temporary profile and add-on

## Executive summary

| Severity | Count |
| --- | ---: |
| Critical | 0 |
| High | 1 |
| Medium | 1 |
| Low | 0 |
| **Total** | **2** |

The popup completed its main controls on a local fixture. It stored two endpoint rows and two parameter rows, exported a valid spreadsheet, and removed the domain data with Clear. The synthetic secret did not appear, and endpoint links omitted the fixture server's nonstandard port.

## Issues

### Issue 1: Synthetic secret is absent from results

| Field | Value |
| --- | --- |
| Severity | High |
| Category | Functional |
| URL | Local fixture above |

**Steps to reproduce:** Open the fixture in a fresh temporary Firefox profile, open Plainview from the Extensions menu, select **Scan Page**, wait for completion, then select **Secrets**.

**Expected:** The fixture's deliberately fake key appears as a result.

**Actual:** The Secrets tab shows the empty state. `browser.storage.local.get('127.0.0.1')` returned `secrets: []` after the scan. This reproduced in more than one fresh browser session. Storage initialization ordering in `Firefox/secrets_finder.js` merits investigation; the exact cause was not instrumented in the popup process.

**Screenshot:** MEDIA:dogfood-output/screenshots/secrets-empty.png

### Issue 2: Endpoint links omit a nonstandard origin port

| Field | Value |
| --- | --- |
| Severity | Medium |
| Category | Functional |
| URL | Local fixture above |

**Steps to reproduce:** Open the fixture on port `8765`, select **Scan Page**, and inspect **Endpoints**.

**Expected:** Relative paths resolve against `http://127.0.0.1:8765`.

**Actual:** The popup and stored data show `http://127.0.0.1/plainview-submit` and `http://127.0.0.1/plainview-api?plainview_fixture_param=demo`, both without `:8765`. Following these links would use the wrong origin; link navigation itself was not performed.

**Screenshot:** MEDIA:dogfood-output/screenshots/endpoints-missing-port.png

## Issues summary

| # | Title | Severity | Category |
| --- | --- | --- | --- |
| 1 | Synthetic secret absent | High | Functional |
| 2 | Nonstandard port omitted | Medium | Functional |

## Testing coverage

- **Scan:** The toolbar popup changed from Welcome to results. Storage contained two endpoint rows and two parameter rows. The Parameters tab displayed `plainview_fixture_field` and `plainview_fixture_param`. MEDIA:dogfood-output/screenshots/parameters-found.png
- **Rescan:** The popup accepted Rescan and returned to the result view after the scan interval. A distinct changed-page result was not checked.
- **Search:** With the same extension page opened as a normal Firefox tab and its active-tab query pointed at the fixture, `plainview-submit` displayed one endpoint row and hid the other. Re-rendering the rows preserved that filter. Headless WebDriver did not deliver typed keys into the embedded toolbar popup, so keyboard entry there was not verified.
- **Export:** Export downloaded `127.0.0.1-data.xlsx` (17,352 bytes). ZIP integrity passed; it contained two worksheet XML files and the synthetic endpoint and parameter strings.
- **Clear:** Clear returned the popup to Welcome; reopening it stayed there. A direct storage read after Clear returned `{}` for the fixture domain. MEDIA:dogfood-output/screenshots/reopened-after-clear.png

## Limits and follow-up

Only the local synthetic page was used. This run did not test real sites, malformed scanner inputs, Chrome, or interactive keyboard entry inside the toolbar popup. Browser console errors from the remote popup were not captured. The two scanner findings remain open; this run did not change scanner code.

## Follow-up: 2026-12-24

Both findings are fixed in the commit after `4d7445a`. They were rechecked in headless Firefox Nightly 164.0a1 with a temporary profile, using the toolbar popup and the same fixture on a random port.

- **Issue 1 cause:** `secrets_finder.js` did not wait for its storage read. A trace showed one match after the page scan, then zero after the storage callback replaced the result set. It now loads stored results before scanning.
- **Issue 2 cause:** `endpoint_finder.js` built links from the hostname used as the storage key. It now uses the page origin. Protocol-relative paths such as `//cdn.test/app.js` also keep their own host.
- **Popup keyboard search:** Trusted synthesized key events in the embedded popup filtered the endpoint rows for `submit`; Backspace restored them. The search field was focused by script, not by a click.
- **Rescan after a page change:** New endpoint, parameter, and secret values appeared. Earlier values stayed because results accumulate per hostname. Clear followed by a scan returned only the changed page's values.
- **Regression tests:** `tests/scanners.test.cjs`
