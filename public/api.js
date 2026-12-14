const OWNER_KEY = "maker-room:owner-token";

function ownerToken() {
  let token = localStorage.getItem(OWNER_KEY);
  if (!token) {
    const random = crypto.getRandomValues(new Uint8Array(32));
    token = Array.from(random, (item) => item.toString(16).padStart(2, "0")).join("");
    localStorage.setItem(OWNER_KEY, token);
  }
  return token;
}

async function parseError(response) {
  const text = await response.text();
  try {
    const body = JSON.parse(text);
    const detail =
      (typeof body.error === "string" ? body.error : body.error?.message) ||
      (typeof body.message === "string" ? body.message : body.message?.message);
    return detail || `请求失败（${response.status}）`;
  } catch {
    return text.slice(0, 240) || `请求失败（${response.status}）`;
  }
}

async function request(path, options = {}) {
  const response = await fetch(path, {
    ...options,
    headers: {
      "content-type": "application/json",
      "x-owner-token": ownerToken(),
      ...options.headers,
    },
  });
  if (!response.ok) throw new Error(await parseError(response));
  return response.json();
}

export const api = {
  listProjects: () => request("/api/projects"),
  createProject: (data) => request("/api/projects", { method: "POST", body: JSON.stringify(data) }),
  renameProject: (id, name) =>
    request(`/api/projects/${id}`, { method: "PATCH", body: JSON.stringify({ name }) }),
  deleteProject: (id) => request(`/api/projects/${id}`, { method: "DELETE" }),
  listVersions: (projectId) => request(`/api/projects/${projectId}/versions`),
  createVersion: (projectId, data) =>
    request(`/api/projects/${projectId}/versions`, {
      method: "POST",
      body: JSON.stringify(data),
    }),
  createShare: (versionId) =>
    request("/api/shares", { method: "POST", body: JSON.stringify({ versionId }) }),
};

function chunkContent(payload) {
  const choice = payload?.choices?.[0];
  const value = choice?.delta?.content ?? choice?.message?.content ?? "";
  if (typeof value === "string") return value;
  if (Array.isArray(value)) return value.map((item) => item?.text || "").join("");
  return "";
}

export async function streamCompletion(settings, messages, onChunk, options = {}) {
  const response = await fetch("/api/llm/stream", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      apiKey: settings.apiKey,
      baseUrl: settings.baseUrl,
      model: settings.model,
      messages,
      stream: options.stream !== false,
      ...(options.maxTokens ? { maxTokens: options.maxTokens } : {}),
    }),
    signal: options.signal,
  });
  if (!response.ok) throw new Error(await parseError(response));

  const contentType = response.headers.get("content-type") || "";
  if (!contentType.includes("text/event-stream")) {
    const payload = await response.json();
    const content = chunkContent(payload);
    if (content) onChunk?.(content);
    return content;
  }

  if (!response.body) throw new Error("当前浏览器不支持流式响应");
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let result = "";

  const consume = (line) => {
    const trimmed = line.trim();
    if (!trimmed.startsWith("data:")) return false;
    const data = trimmed.slice(5).trim();
    if (data === "[DONE]") return true;
    try {
      const content = chunkContent(JSON.parse(data));
      if (content) {
        result += content;
        onChunk?.(content);
      }
    } catch {
      // A partial or provider-specific event is safely ignored.
    }
    return false;
  };

  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split(/\r?\n/);
    buffer = lines.pop() || "";
    for (const line of lines) {
      if (consume(line)) return result;
    }
  }
  if (buffer) consume(buffer);
  return result;
}

export async function testConnection(settings) {
  const content = await streamCompletion(
    settings,
    [{ role: "user", content: "Reply with OK." }],
    null,
    { stream: false, maxTokens: 4 },
  );
  return Boolean(content);
}
