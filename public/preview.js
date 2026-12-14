const CSP = [
  "default-src 'none'",
  "script-src 'unsafe-inline' https://cdn.tailwindcss.com https://cdn.jsdelivr.net https://unpkg.com",
  "style-src 'unsafe-inline' https://fonts.googleapis.com https://cdn.jsdelivr.net https://unpkg.com",
  "img-src data: blob: https:",
  "font-src data: https:",
  "connect-src https:",
  "media-src data: blob: https:",
  "form-action 'none'",
  "object-src 'none'",
  "base-uri 'none'",
].join("; ");

function safeJson(value) {
  return JSON.stringify(value).replace(/</g, "\\u003c").replace(/>/g, "\\u003e");
}

function storageScript(initialValue) {
  return `<script>
(() => {
  const data = ${safeJson(initialValue)};
  const persist = (type, key, value) => parent.postMessage({ source: "maker-room-preview", type, key, value }, "*");
  const storage = {
    get length() { return Object.keys(data).length; },
    key(index) { return Object.keys(data)[index] ?? null; },
    getItem(key) { key = String(key); return Object.prototype.hasOwnProperty.call(data, key) ? data[key] : null; },
    setItem(key, value) { key = String(key); value = String(value); data[key] = value; persist("set", key, value); },
    removeItem(key) { key = String(key); delete data[key]; persist("remove", key); },
    clear() { Object.keys(data).forEach((key) => delete data[key]); persist("clear"); }
  };
  window.demoStorage = storage;
  try { Object.defineProperty(window, "localStorage", { configurable: true, value: storage }); } catch (_) {}
})();
</script>`;
}

export function buildPreviewDocument(html, storageKey) {
  let initialValue = {};
  try {
    initialValue = JSON.parse(localStorage.getItem(storageKey) || "{}");
  } catch {
    initialValue = {};
  }
  // Sandboxed srcdoc documents have an opaque origin, so their native localStorage
  // getter throws a SecurityError. Compile common storage references to the bridge
  // instead of weakening the iframe with allow-same-origin.
  const compatibleHtml = html.replace(/\blocalStorage\b/g, "demoStorage");
  const injected = `<meta http-equiv="Content-Security-Policy" content="${CSP}">${storageScript(initialValue)}`;
  if (/<head(?:\s[^>]*)?>/i.test(compatibleHtml)) {
    return compatibleHtml.replace(/<head(?:\s[^>]*)?>/i, (match) => `${match}${injected}`);
  }
  if (/<html(?:\s[^>]*)?>/i.test(compatibleHtml)) {
    return compatibleHtml.replace(/<html(?:\s[^>]*)?>/i, (match) => `${match}<head>${injected}</head>`);
  }
  return `<!doctype html><html><head>${injected}</head><body>${compatibleHtml}</body></html>`;
}

export function attachStorageBridge(iframe, storageKey) {
  const onMessage = (event) => {
    if (event.source !== iframe.contentWindow || event.data?.source !== "maker-room-preview") return;
    let data = {};
    try {
      data = JSON.parse(localStorage.getItem(storageKey) || "{}");
    } catch {
      data = {};
    }
    const key = String(event.data.key || "");
    if (event.data.type === "set" && key) data[key] = String(event.data.value ?? "");
    if (event.data.type === "remove" && key) delete data[key];
    if (event.data.type === "clear") data = {};
    localStorage.setItem(storageKey, JSON.stringify(data));
  };
  window.addEventListener("message", onMessage);
  return () => window.removeEventListener("message", onMessage);
}

export function previewStorageKey(scope) {
  return `maker-room:preview-storage:${scope}`;
}
