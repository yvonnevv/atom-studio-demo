const dns = require("dns").promises;
const https = require("https");
const net = require("net");

class ProxyError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function isPrivateIp(address) {
  if (net.isIPv4(address)) {
    const parts = address.split(".").map(Number);
    return (
      parts[0] === 0 ||
      parts[0] === 10 ||
      parts[0] === 127 ||
      (parts[0] === 100 && parts[1] >= 64 && parts[1] <= 127) ||
      (parts[0] === 169 && parts[1] === 254) ||
      (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) ||
      (parts[0] === 192 && parts[1] === 168) ||
      parts[0] >= 224
    );
  }
  const normalized = address.toLowerCase();
  if (normalized.startsWith("::ffff:")) {
    return isPrivateIp(normalized.slice(7));
  }
  return (
    normalized === "::" ||
    normalized === "::1" ||
    normalized.startsWith("fc") ||
    normalized.startsWith("fd") ||
    normalized.startsWith("fe8") ||
    normalized.startsWith("fe9") ||
    normalized.startsWith("fea") ||
    normalized.startsWith("feb")
  );
}

async function resolvePublicHost(hostname) {
  const results = await dns.lookup(hostname, { all: true, verbatim: true });
  if (!results.length || results.some((item) => isPrivateIp(item.address))) {
    throw new ProxyError(400, "Base URL 不能指向本机或内网地址");
  }
  return results[0];
}

function pinnedLookup(resolved) {
  return (_hostname, options, callback) => {
    if (typeof options === "function") {
      callback = options;
      options = {};
    }
    if (options && options.all) callback(null, [resolved]);
    else callback(null, resolved.address, resolved.family);
  };
}

function completionUrl(baseUrl) {
  let parsed;
  try {
    parsed = new URL(baseUrl);
  } catch {
    throw new ProxyError(400, "Base URL 格式不正确");
  }
  if (parsed.protocol !== "https:") {
    throw new ProxyError(400, "Base URL 必须使用 HTTPS");
  }
  parsed.pathname = `${parsed.pathname.replace(/\/+$/, "")}/chat/completions`;
  parsed.search = "";
  parsed.hash = "";
  return parsed;
}

async function proxyCompletion(input, response) {
  const apiKey = String(input.apiKey || "").trim();
  const model = String(input.model || "").trim();
  const messages = Array.isArray(input.messages) ? input.messages : [];
  if (!apiKey || !model || !messages.length) {
    throw new ProxyError(400, "API Key、模型和消息不能为空");
  }
  if (apiKey.length > 1000 || model.length > 200 || JSON.stringify(messages).length > 1_800_000) {
    throw new ProxyError(413, "模型请求过大");
  }

  const url = completionUrl(input.baseUrl);
  const resolved = await resolvePublicHost(url.hostname);
  const payload = JSON.stringify({
    model,
    messages,
    stream: input.stream !== false,
    ...(input.maxTokens ? { max_tokens: Math.min(Number(input.maxTokens), 32000) } : {}),
  });

  await new Promise((resolve, reject) => {
    let settled = false;
    const upstream = https.request(
      url,
      {
        method: "POST",
        servername: url.hostname,
        lookup: pinnedLookup(resolved),
        headers: {
          authorization: `Bearer ${apiKey}`,
          "content-type": "application/json",
          accept: input.stream === false ? "application/json" : "text/event-stream",
          "content-length": Buffer.byteLength(payload),
          "user-agent": "Maker-Room/0.1",
        },
        timeout: 120_000,
      },
      (upstreamResponse) => {
        settled = true;
        response.writeHead(upstreamResponse.statusCode || 502, {
          "content-type": upstreamResponse.headers["content-type"] || "application/json; charset=utf-8",
          "cache-control": "no-store, no-transform",
          "x-accel-buffering": "no",
        });
        upstreamResponse.pipe(response);
        upstreamResponse.on("end", resolve);
        upstreamResponse.on("error", reject);
      },
    );
    upstream.on("timeout", () => upstream.destroy(new Error("模型请求超时")));
    upstream.on("error", (error) => {
      if (!settled) reject(new ProxyError(502, error.message || "无法连接模型服务"));
      else response.destroy(error);
    });
    response.on("close", () => {
      if (!response.writableEnded) upstream.destroy();
    });
    upstream.end(payload);
  });
}

module.exports = { ProxyError, completionUrl, isPrivateIp, pinnedLookup, proxyCompletion };
