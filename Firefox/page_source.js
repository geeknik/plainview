// Runs in every accessible frame and describes the document. The popup does the rest.
(function () {
  // outerHTML escapes only these characters. One pass keeps "&amp;quot;" from becoming a quote.
  function decodeSerialized(html) {
    const characters = { amp: "&", quot: '"', lt: "<", gt: ">", nbsp: "\u00a0" };
    return html.replace(/&(amp|quot|lt|gt|nbsp);/g, (_, name) => characters[name]);
  }

  const scriptSelector = 'script[src], link[rel~="modulepreload"], link[rel~="preload"][as="script"], link[rel~="prefetch"][as="script"]';
  // Web components keep their content in shadow roots, which outerHTML and querySelectorAll leave out.
  const roots = [document];
  for (const root of roots) {
    for (const element of root.querySelectorAll("*")) {
      const shadow = element.openOrClosedShadowRoot || element.shadowRoot;
      if (shadow && roots.length < 5000) roots.push(shadow);
    }
  }
  const select = selector => roots.flatMap(root => Array.from(root.querySelectorAll(selector)));
  const html = [document.documentElement.outerHTML, ...roots.slice(1).map(root => root.innerHTML)].join("\n");

  const scripts = select(scriptSelector).map(element => element.src || element.href);
  const fields = select("input, select, textarea, button").map(field => field.getAttribute("name"));

  // What the page has requested so far, including addresses that its code puts together from pieces,
  // and scripts that were removed from the page after they ran.
  const requests = [];
  for (const { name, initiatorType } of performance.getEntriesByType("resource")) {
    if (!/^(?:https?|wss?):/i.test(name)) continue;
    const isFile = /\.(?:m?js|map|ico)(?:[?#]|$)/i.test(name);
    if (initiatorType === "script") scripts.push(name);
    // Plainview's own reads of scripts and source maps are listed as "fetch" too, so those are left out.
    if (!isFile && !/^(?:img|image|css|link|font|track|video|audio|input|icon)$/.test(initiatorType)) requests.push(name);
  }

  return {
    url: window.location.href,
    base: document.baseURI,
    html: decodeSerialized(html),
    scripts: scripts.filter(url => url && typeof url === "string"),
    fields: fields.filter(Boolean),
    requests: Array.from(new Set(requests)),
    childFrames: window.length,
  };
})();
