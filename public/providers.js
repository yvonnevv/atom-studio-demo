export const PROVIDERS = [
  {
    id: "openai",
    name: "OpenAI",
    baseUrl: "https://api.openai.com/v1",
    models: ["gpt-4.1-mini", "gpt-4.1", "gpt-4o-mini", "gpt-4o"],
    keyHint: "sk-...",
  },
  {
    id: "deepseek",
    name: "DeepSeek",
    baseUrl: "https://api.deepseek.com/v1",
    models: ["deepseek-chat", "deepseek-reasoner"],
    keyHint: "sk-...",
  },
  {
    id: "moonshot",
    name: "月之暗面 Kimi",
    baseUrl: "https://api.moonshot.cn/v1",
    models: ["kimi-k2-0905-preview", "moonshot-v1-32k", "moonshot-v1-128k"],
    keyHint: "sk-...",
  },
  {
    id: "dashscope",
    name: "阿里云百炼",
    baseUrl: "https://dashscope.aliyuncs.com/compatible-mode/v1",
    models: ["qwen3-coder-plus", "qwen-plus", "qwen-max"],
    keyHint: "sk-...",
  },
  {
    id: "zhipu",
    name: "智谱 GLM",
    baseUrl: "https://open.bigmodel.cn/api/paas/v4",
    models: ["glm-4.6", "glm-4-plus", "glm-4-flash"],
    keyHint: "xxx.yyy",
  },
  {
    id: "siliconflow",
    name: "SiliconFlow",
    baseUrl: "https://api.siliconflow.cn/v1",
    models: ["deepseek-ai/DeepSeek-V3", "Qwen/Qwen2.5-72B-Instruct", "zai-org/GLM-4.6"],
    keyHint: "sk-...",
  },
  {
    id: "openrouter",
    name: "OpenRouter",
    baseUrl: "https://openrouter.ai/api/v1",
    models: [
      "anthropic/claude-sonnet-4.5",
      "openai/gpt-4o-mini",
      "google/gemini-2.5-pro",
      "deepseek/deepseek-chat",
    ],
    keyHint: "sk-or-...",
  },
  {
    id: "custom",
    name: "自定义 OpenAI 兼容服务",
    baseUrl: "",
    models: [],
    keyHint: "你的 API Key",
  },
];

const SETTINGS_KEY = "maker-room:llm-settings";

export const DEFAULT_SETTINGS = {
  provider: PROVIDERS[0].id,
  apiKey: "",
  baseUrl: PROVIDERS[0].baseUrl,
  model: PROVIDERS[0].models[0],
};

export function getProvider(id) {
  return PROVIDERS.find((item) => item.id === id) || PROVIDERS[0];
}

export function loadSettings() {
  try {
    const value = JSON.parse(localStorage.getItem(SETTINGS_KEY));
    return { ...DEFAULT_SETTINGS, ...value };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export function saveSettings(value) {
  localStorage.setItem(SETTINGS_KEY, JSON.stringify(value));
}

export function clearSettings() {
  localStorage.removeItem(SETTINGS_KEY);
}
