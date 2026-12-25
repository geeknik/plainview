# Plainview

**It was in plain view.**

Plainview is a Firefox extension for reviewing endpoints, secret-like strings, and parameter names already present in a page's HTML or client-side scripts. It is a Firefox-only fork of [Teeto](https://github.com/dodir-sec/teeto), named for the plain view doctrine and the investigator's practice of noticing evidence left in the open.

<img width="1344" height="756" alt="image_62c1c97d95ee4661" src="https://github.com/user-attachments/assets/ad5ac990-f2fd-4b31-af43-298733416402" />

## What it does

- Scans the active HTTP or HTTPS page when you press **Scan Page**.
- Displays endpoints, secret-like matches, and parameters in the popup, with the file each one was found in.
- Reads code that is easy to miss: embedded frames, web components, scripts the page only loads later, and the original files inside source maps.
- Lists requests the page has already made, including addresses its code puts together from pieces.
- Finds addresses and keys inside escaped JSON, templates such as `${base}/users/${id}`, comments, and Base64 text.
- Recognizes about 130 formats of keys and tokens. Other values are listed as **Possible secret (from its name)** when their name suggests a secret and they look random.
- Marks an address as **Address uncertain** when its host or the start of its path is a guess: another site's script names a path without a host, or code adds something in front of it.
- Can hide results from other sites' files. Copying, exporting, and opening URLs then leave them out too.
- Keeps results in Firefox's local extension storage by **hostname**, so pages on the same host share results. Use **Clear** to remove the current host's data.
- Lets you copy results or export CSV and XLSX files. Exports can contain full secret-like strings; handle them accordingly.

Results are pattern matches, not proof that a credential is valid or an endpoint is accessible. The scanner can still miss data, such as addresses built from separate variables, scripts that removed themselves before the scan, and encrypted or compressed text. Links to well-known documentation sites are left out when they appear in comments. It waits up to eight seconds for a page's scripts, and it reads scripts hosted on other sites only if you allow that. The popup tells you how many files and embedded frames it could not read.

Files count as the site's own when they share its registered domain, such as `static.example.com` for `www.example.com`. A site's own code can also live on a separate content delivery domain, so check the hidden results before you rule anything out.

## Install for local testing

Plainview currently targets **Firefox 142 or later**.

1. Clone this repository.
2. In Firefox, open `about:debugging` and select **This Firefox**.
3. Select **Load Temporary Add-on** and choose `Firefox/manifest.json` from the clone.
4. Open a regular HTTP or HTTPS page, then select **Plainview** and press **Scan Page**.

Temporary add-ons are removed when Firefox restarts. Firefox also restricts extensions on some browser and Mozilla pages. To check the source without installing it, run `web-ext lint --source-dir Firefox` and `node --test tests/*.test.cjs` from the repository root.

## Privacy and scope

Plainview collects nothing, and results stay in your browser until you copy or export them. See [PRIVACY.md](PRIVACY.md) for details.

A scan reads the active page and its embedded frames, then fetches their scripts. It also fetches later-loaded scripts and source maps that this code names, which the page itself may not have requested, so a scan can appear in a site's logs. Each scan requests at most 200 later-loaded scripts and 200 source maps, only from sites the page already loads code from, and it does not guess addresses. If more are waiting, **Read more files** requests the next batch; Plainview never does that by itself. When you allow access to other sites, the popup fetches those scripts without cookies or a referrer. Review or export only material you are authorized to handle.

### Permissions

| Permission | Why Plainview needs it |
| --- | --- |
| `storage` | Keeps scan results in Firefox until you clear them. |
| `scripting` | Runs the scanner in the page when you start a scan. |
| Access to all sites (optional) | Reads scripts that a page loads from other sites. Firefox asks when you press **Allow access to other sites**. You can withdraw it in `about:addons`. |

Without the optional permission, Plainview can read only the tab where you open it.

## Licensing status

The [Teeto GitHub repository](https://github.com/dodir-sec/teeto) has no license file, while its [Firefox Add-ons listing for version 1.1](https://addons.mozilla.org/en-US/firefox/addon/teeto/) names MPL 2.0. We [asked the copyright holders](https://github.com/dodir-sec/teeto/issues/1) to clarify the source license and whether they permit MIT relicensing of the Firefox code. **This repository is not currently offered under the MIT license.**

## Upstream credit

Plainview is based on the [Teeto Firefox extension](https://github.com/dodir-sec/teeto/tree/main/Firefox) by dodir-sec. This fork supports Firefox only.
