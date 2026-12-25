# Privacy

*Last updated: December 24, 2026. Applies to Plainview 2.1.0 and later.*

**Plainview does not collect anything.** It has no server, no account, no analytics, no crash reports, and no advertising. The developers never receive your results, the sites you scan, or any information about you or how you use the extension.

Your results stay in your browser until you copy or export them.

## What Plainview stores

When you scan a page, Plainview saves these results in Firefox's local extension storage, grouped by hostname:

- the addresses, parameter names, and secret-like strings it found
- the name or address of the file each one was found in

This data is not synced to other devices. It is not encrypted by Plainview, so anyone who can open your Firefox profile can read it. It can include working credentials, so treat it with care.

Results stay until you delete them:

- **Clear** deletes the results for the current hostname.
- Removing Plainview from Firefox deletes everything it stored.

Firefox keeps extensions out of private windows unless you allow them. If you allow Plainview there, results from private windows are saved in the same way and remain after the window closes.

## What Plainview reads

Plainview reads a page only when you press **Scan Page**, **Rescan**, or **Read more files**, or when you allow access to other sites while results are open, which starts a new scan. It reads the page and its embedded frames, their scripts, the names of form fields, and the list of addresses the page has already requested. A page can contain personal information, for example when you are signed in, or text you typed that the site copied into the page. All searching happens on your computer, and only the matches described above are saved.

When you open the popup, Plainview also reads the address of the current tab, to show the results saved for that site.

## Requests to websites

Plainview never contacts its developers, but some actions send requests to websites. Those sites can see and log them like any other visit, including your IP address.

| Action | What is requested |
| --- | --- |
| **Scan Page**, **Rescan**, **Read more files** | The page's scripts, plus later-loaded scripts and source maps that its code names. Requests to the site you are scanning include your cookies for it, as the page's own requests do. Requests to other sites do not include cookies. |
| The same, after you allow access to other sites | More scripts hosted on other sites can be read. These requests carry no cookies and no referrer. |
| **Open URLs**, or clicking a result | Opens the addresses in new tabs, as if you had visited them. One option adds the parameter names it found, with placeholder values such as `PLAINVIEW1`. |

None of these requests contain your saved results, apart from the addresses and parameter names you choose to open.

## When results leave the browser

Only when you do one of these:

- **Copy** puts results on your clipboard, where other programs can read them.
- **Export** saves a CSV or XLSX file to your computer.
- **Open URLs** sends addresses to the sites they belong to, as described above.

Plainview has no control over copies and exported files after that. They can contain full credentials.

## Permissions

| Permission | Why Plainview needs it |
| --- | --- |
| `storage` | Saves results on your computer. |
| `scripting` | Reads the page when you start a scan. |
| Access to all sites (optional) | Reads scripts that a page loads from other sites. Firefox asks you first, and you can withdraw it in `about:addons`. |

## Firefox and Mozilla

If you install Plainview through Mozilla, Mozilla handles the download and updates under its own [privacy notice](https://www.mozilla.org/privacy/). The Plainview developers do not receive personal information from this.

## Changes and questions

Changes to this document are recorded in the history of this repository. For questions, [open an issue](https://github.com/geeknik/plainview/issues). Issues are public, so please do not include scan results or credentials.
