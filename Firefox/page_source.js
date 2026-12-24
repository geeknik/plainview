// Runs in every accessible frame and describes the document. The popup does the rest.
(function () {
  // outerHTML escapes only these characters. One pass keeps "&amp;quot;" from becoming a quote.
  function decodeSerialized(html) {
    const characters = { amp: "&", quot: '"', lt: "<", gt: ">", nbsp: "\u00a0" };
    return html.replace(/&(amp|quot|lt|gt|nbsp);/g, (_, name) => characters[name]);
  }

  const scriptSelector = 'script[src], link[rel~="modulepreload"], link[rel~="preload"][as="script"], link[rel~="prefetch"][as="script"]';
  const scripts = Array.from(document.querySelectorAll(scriptSelector), element => element.src || element.href);
  const fields = Array.from(document.querySelectorAll("input, select, textarea, button"))
    .filter(field => field.type !== "submit")
    .map(field => field.getAttribute("name"));

  return {
    url: window.location.href,
    base: document.baseURI,
    html: decodeSerialized(document.documentElement.outerHTML),
    scripts: scripts.filter(url => url && typeof url === "string"),
    fields: fields.filter(Boolean),
    childFrames: window.length,
  };
})();
