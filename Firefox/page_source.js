// Reads the page and its scripts once so both scanners can share the result.
// Must stay below the popup's wait for a scan result.
globalThis.plainviewPage = (async function () {
  const SCRIPT_LOAD_LIMIT_MS = 8000;
  const signal = AbortSignal.timeout(SCRIPT_LOAD_LIMIT_MS);
  const urls = new Set(Array.from(document.getElementsByTagName("script"), script => script.src).filter(Boolean));

  const scripts = await Promise.all(Array.from(urls, async source => {
    try {
      const response = await fetch(source, { signal });
      if (!response.ok) return null;
      return { source, text: await response.text() };
    } catch {
      return null;
    }
  }));

  // outerHTML escapes only these characters. One pass keeps "&amp;quot;" from becoming a quote.
  function decodeSerialized(html) {
    const characters = { amp: "&", quot: '"', lt: "<", gt: ">", nbsp: "\u00a0" };
    return html.replace(/&(amp|quot|lt|gt|nbsp);/g, (_, name) => characters[name]);
  }

  const loaded = scripts.filter(Boolean);
  return {
    sources: [{ source: "HTML", text: decodeSerialized(document.documentElement.outerHTML) }, ...loaded],
    unread: scripts.length - loaded.length,
  };
})();
