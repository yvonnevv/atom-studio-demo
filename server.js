const fs = require("fs/promises");
const http = require("http");
const path = require("path");
const { JsonStore, StoreError } = require("./lib/store");
const { ProxyError, proxyCompletion } = require("./lib/llm-proxy");

const ROOT = __dirname;
const PUBLIC_DIR = path.join(ROOT, "public");
const PORT = Number(process.env.PORT || 4189);
const HOST = process.env.HOST || "127.0.0.1";
const store = new JsonStore(process.env.DATA_FILE || path.join(ROOT, "data", "db.json"));

const MIME_TYPES = {
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".ico": "image/x-icon",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
};

function securityHeaders(contentType) {
  const headers = {
    "content-type": contentType,
    "x-content-type-options": "nosniff",
    "referrer-policy": "no-referrer",
    "permissions-policy": "camera=(), microphone=(), geolocation=()",
    "cross-origin-opener-policy": "same-origin",
  };
  if (contentType.startsWith("text/html")) {
    headers["content-security-policy"] = [
      "default-src 'self'",
      "script-src 'self' 'unsafe-inline' https://cdn.tailwindcss.com https://cdn.jsdelivr.net https://unpkg.com",
      "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com https://cdn.jsdelivr.net https://unpkg.com",
      "img-src 'self' data: blob: https:",
      "connect-src 'self' https:",
      "font-src 'self' data: https:",
      "frame-src 'self' data: blob:",
      "object-src 'none'",
      "base-uri 'none'",
      "form-action 'self'",
      "frame-ancestors 'none'",
    ].join("; ");
  }
  return headers;
}

function sendJson(response, status, body) {
  const payload = JSON.stringify(body);
  response.writeHead(status, {
    ...securityHeaders("application/json; charset=utf-8"),
    "cache-control": "no-store",
    "content-length": Buffer.byteLength(payload),
  });
  response.end(payload);
}

async function readJson(request, limit = 2_000_000) {
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > limit) throw new StoreError(413, "请求内容过大");
    chunks.push(chunk);
  }
  if (!chunks.length) return {};
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw new StoreError(400, "请求不是有效 JSON");
  }
}

function getOwner(request) {
  const owner = String(request.headers["x-owner-token"] || "").trim();
  if (!/^[a-zA-Z0-9_-]{32,160}$/.test(owner)) {
    throw new StoreError(401, "缺少有效的匿名身份令牌");
  }
  return owner;
}

async function handleApi(request, response, url) {
  if (request.method === "GET" && url.pathname === "/api/health") {
    sendJson(response, 200, { ok: true, version: "0.1.0" });
    return true;
  }

  if (request.method === "POST" && url.pathname === "/api/llm/stream") {
    const body = await readJson(request, 2_000_000);
    await proxyCompletion(body, response);
    return true;
  }

  if (request.method === "GET" && url.pathname === "/api/projects") {
    sendJson(response, 200, { items: await store.listProjects(getOwner(request)) });
    return true;
  }

  if (request.method === "POST" && url.pathname === "/api/projects") {
    const project = await store.createProject(getOwner(request), await readJson(request));
    sendJson(response, 201, project);
    return true;
  }

  const projectMatch = url.pathname.match(/^\/api\/projects\/([^/]+)$/);
  if (projectMatch && request.method === "PATCH") {
    const body = await readJson(request);
    const project = await store.renameProject(getOwner(request), projectMatch[1], body.name);
    sendJson(response, 200, project);
    return true;
  }
  if (projectMatch && request.method === "DELETE") {
    sendJson(response, 200, await store.deleteProject(getOwner(request), projectMatch[1]));
    return true;
  }

  const versionsMatch = url.pathname.match(/^\/api\/projects\/([^/]+)\/versions$/);
  if (versionsMatch && request.method === "GET") {
    const items = await store.listVersions(getOwner(request), versionsMatch[1]);
    sendJson(response, 200, { items });
    return true;
  }
  if (versionsMatch && request.method === "POST") {
    const version = await store.createVersion(
      getOwner(request),
      versionsMatch[1],
      await readJson(request),
    );
    sendJson(response, 201, version);
    return true;
  }

  if (request.method === "POST" && url.pathname === "/api/shares") {
    const body = await readJson(request);
    const share = await store.createShare(getOwner(request), String(body.versionId || ""));
    sendJson(response, 201, share);
    return true;
  }

  const shareMatch = url.pathname.match(/^\/api\/shares\/([a-zA-Z0-9_-]+)$/);
  if (shareMatch && request.method === "GET") {
    sendJson(response, 200, await store.getShare(shareMatch[1]));
    return true;
  }
  return false;
}

async function serveStatic(request, response, url) {
  let pathname = url.pathname;
  if (pathname === "/") pathname = "/index.html";
  if (/^\/s\/[a-zA-Z0-9_-]+$/.test(pathname)) pathname = "/share.html";
  const safePath = path.normalize(pathname).replace(/^(\.\.[/\\])+/, "");
  const file = path.join(PUBLIC_DIR, safePath);
  if (!file.startsWith(PUBLIC_DIR)) {
    sendJson(response, 403, { error: "拒绝访问" });
    return;
  }
  try {
    const content = await fs.readFile(file);
    const contentType = MIME_TYPES[path.extname(file)] || "application/octet-stream";
    response.writeHead(200, {
      ...securityHeaders(contentType),
      "cache-control": "no-cache",
      "content-length": content.length,
    });
    if (request.method === "HEAD") response.end();
    else response.end(content);
  } catch (error) {
    if (error.code === "ENOENT") sendJson(response, 404, { error: "页面不存在" });
    else throw error;
  }
}

function handleError(error, response) {
  if (response.headersSent) {
    response.destroy();
    return;
  }
  const expected = error instanceof StoreError || error instanceof ProxyError;
  const status = expected ? error.status : 500;
  if (!expected) console.error(error);
  sendJson(response, status, { error: expected ? error.message : "服务器暂时不可用" });
}

async function main() {
  await store.init();
  const server = http.createServer(async (request, response) => {
    try {
      const url = new URL(request.url, `http://${request.headers.host || "localhost"}`);
      if (url.pathname.startsWith("/api/")) {
        const handled = await handleApi(request, response, url);
        if (!handled) sendJson(response, 404, { error: "API 不存在" });
        return;
      }
      if (request.method !== "GET" && request.method !== "HEAD") {
        sendJson(response, 405, { error: "请求方法不支持" });
        return;
      }
      await serveStatic(request, response, url);
    } catch (error) {
      handleError(error, response);
    }
  });

  server.listen(PORT, HOST, () => {
    console.log(`Maker Room running at http://${HOST}:${PORT}`);
  });
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
