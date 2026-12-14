import { attachStorageBridge, buildPreviewDocument, previewStorageKey } from "./preview.js?v=2";

const frame = document.querySelector("#shared-frame");
const errorBox = document.querySelector("#shared-error");
const slug = location.pathname.split("/").filter(Boolean).pop();

async function load() {
  try {
    const response = await fetch(`/api/shares/${encodeURIComponent(slug)}`);
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || "分享不存在");
    document.title = `${data.title} · 造物间`;
    document.querySelector("#share-title").textContent = data.title;
    document.querySelector("#share-views").textContent = `${data.views} 次浏览`;
    const storageKey = previewStorageKey(`share:${data.slug}`);
    attachStorageBridge(frame, storageKey);
    frame.srcdoc = buildPreviewDocument(data.html, storageKey);
  } catch (error) {
    frame.hidden = true;
    errorBox.hidden = false;
    errorBox.querySelector("p").textContent = error.message;
  }
}

load();
