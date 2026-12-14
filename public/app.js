import { api, streamCompletion, testConnection } from "./api.js?v=2";
import {
  clearSettings,
  getProvider,
  loadSettings,
  PROVIDERS,
  saveSettings,
} from "./providers.js?v=2";
import { attachStorageBridge, buildPreviewDocument, previewStorageKey } from "./preview.js?v=2";

const SYSTEM_PROMPT = `你是资深产品设计师和前端工程师。根据用户需求生成完整、可直接运行的单文件 HTML 应用。
必须遵守：
1. 只输出一个 \`\`\`html 代码块，代码块前最多一行简短中文说明。
2. HTML 必须包含完整结构；CSS 和 JavaScript 全部内联。可按需使用 Tailwind CDN。
3. 功能必须真实可交互，不得出现 TODO、伪代码、占位按钮或“功能开发中”。
4. 数据持久化使用 localStorage；运行环境会在隔离沙箱中提供兼容实现。
5. 界面美观、响应式、中文优先，并包含合理的空状态和输入校验。
6. 不读取父页面、Cookie 或任何密钥，不使用 top navigation。
7. 收到修改请求时，基于现有代码输出修改后的完整 HTML，而不是 diff。`;

const AUDIT_SYSTEM_PROMPT = `你是独立于代码生成 Agent 的产品验收官。你必须根据用户原始需求、静态代码证据和完整 HTML，判断作品是否真的可交付，而不是礼貌地夸奖。
只返回合法 JSON，不要 Markdown，不要代码块。结构必须是：
{
  "overall": 0到100的整数,
  "verdict": "一句不超过12字的交付结论",
  "dimensions": [
    {"key":"functionality","label":"功能兑现","score":0到100},
    {"key":"experience","label":"交互体验","score":0到100},
    {"key":"responsive","label":"移动适配","score":0到100},
    {"key":"persistence","label":"数据持久化","score":0到100},
    {"key":"accessibility","label":"可访问性","score":0到100}
  ],
  "highlights": ["最多3条有代码证据的亮点"],
  "issues": [{"severity":"high或medium或low","title":"问题标题","detail":"问题证据和影响"}],
  "repairPrompt": "可直接交给代码生成 Agent 的完整修复要求"
}
没有证据的能力不得给高分。问题最多4条，优先影响真实使用和需求兑现的问题。`;

const $ = (selector) => document.querySelector(selector);
const elements = {
  landing: $("#landing-view"),
  workspace: $("#workspace-view"),
  landingForm: $("#landing-form"),
  landingPrompt: $("#landing-prompt"),
  projectsSection: $("#projects-section"),
  projectGrid: $("#project-grid"),
  projectCount: $("#project-count"),
  engineState: $("#engine-state"),
  newProjectButton: $("#new-project-button"),
  settingsButton: $("#settings-button"),
  settingsDialog: $("#settings-dialog"),
  settingsForm: $("#settings-form"),
  providerSelect: $("#provider-select"),
  apiKeyInput: $("#api-key-input"),
  baseUrlInput: $("#base-url-input"),
  modelInput: $("#model-input"),
  modelOptions: $("#model-options"),
  testSettingsButton: $("#test-settings-button"),
  saveSettingsButton: $("#save-settings-button"),
  clearSettingsButton: $("#clear-settings-button"),
  closeSettingsButton: $("#close-settings-button"),
  projectName: $("#project-name"),
  projectMenuButton: $("#project-menu-button"),
  projectMenu: $("#project-menu"),
  renameButton: $("#rename-button"),
  deleteButton: $("#delete-button"),
  backButton: $("#back-button"),
  versionList: $("#version-list"),
  iterationForm: $("#iteration-form"),
  iterationPrompt: $("#iteration-prompt"),
  iterationSubmit: $("#iteration-submit"),
  branchHint: $("#branch-hint"),
  stageStatus: $("#stage-status"),
  previewShell: $("#preview-shell"),
  previewFrame: $("#preview-frame"),
  emptyPreview: $("#empty-preview"),
  codeView: $("#code-view"),
  codeOutput: $("#code-output"),
  copyButton: $("#copy-button"),
  downloadButton: $("#download-button"),
  shareButton: $("#share-button"),
  auditButton: $("#audit-button"),
  auditPanel: $("#audit-panel"),
  auditCloseButton: $("#audit-close-button"),
  auditRunButton: $("#audit-run-button"),
  auditRepairButton: $("#audit-repair-button"),
  auditLoading: $("#audit-loading"),
  auditEmpty: $("#audit-empty"),
  auditReport: $("#audit-report"),
  auditOverall: $("#audit-overall"),
  auditVerdict: $("#audit-verdict"),
  auditSource: $("#audit-source"),
  auditDimensions: $("#audit-dimensions"),
  auditHighlights: $("#audit-highlights"),
  auditIssues: $("#audit-issues"),
  toast: $("#toast"),
};

const state = {
  settings: loadSettings(),
  projects: [],
  project: null,
  versions: [],
  version: null,
  view: "preview",
  generating: false,
  streamed: "",
  abortController: null,
  bridgeCleanup: null,
  renderedVersionId: null,
  audit: null,
  auditVersionId: null,
  auditing: false,
};

let toastTimer;
let streamFrame;

function showToast(message, type = "info") {
  clearTimeout(toastTimer);
  elements.toast.textContent = message;
  elements.toast.classList.toggle("error", type === "error");
  elements.toast.hidden = false;
  toastTimer = setTimeout(() => { elements.toast.hidden = true; }, 3200);
}

function formatDate(value) {
  return new Intl.DateTimeFormat("zh-CN", {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(value));
}

function hasSettings(value = state.settings) {
  return Boolean(value.apiKey?.trim() && value.baseUrl?.trim() && value.model?.trim());
}

function renderEngineState() {
  const ready = hasSettings();
  elements.engineState.classList.toggle("ready", ready);
  elements.engineState.querySelector("span").textContent = ready
    ? `${getProvider(state.settings.provider).name} · ${state.settings.model}`
    : "等待配置";
}

function showLanding() {
  elements.workspace.hidden = true;
  elements.landing.hidden = false;
  elements.projectMenu.hidden = true;
}

function showWorkspace() {
  elements.landing.hidden = true;
  elements.workspace.hidden = false;
}

function createTextElement(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  node.textContent = text;
  return node;
}

function renderProjects() {
  elements.projectGrid.replaceChildren();
  elements.projectsSection.hidden = state.projects.length === 0;
  elements.projectCount.textContent = `${state.projects.length} 个项目`;
  for (const project of state.projects) {
    const card = document.createElement("button");
    card.className = "project-card";
    card.type = "button";
    card.append(
      createTextElement("span", "", "RUNNABLE ARTIFACT"),
      createTextElement("strong", "", project.name),
    );
    const footer = document.createElement("footer");
    footer.append(
      createTextElement("span", "", `${project.versionCount} 个版本`),
      createTextElement("span", "", formatDate(project.updatedAt)),
    );
    card.append(footer);
    card.addEventListener("click", () => openProject(project));
    elements.projectGrid.append(card);
  }
}

async function refreshProjects() {
  try {
    state.projects = (await api.listProjects()).items;
    renderProjects();
  } catch (error) {
    showToast(error.message, "error");
  }
}

function versionLabel(version) {
  const index = state.versions.findIndex((item) => item.id === version.id);
  return `V${index + 1}`;
}

function renderVersions() {
  elements.versionList.replaceChildren();
  if (state.generating) {
    const message = document.createElement("div");
    message.className = "generation-message";
    message.append(
      createTextElement("span", "", "● GENERATING"),
      createTextElement("p", "", "正在拆解简报并铸造完整作品，代码会实时出现在右侧。"),
    );
    elements.versionList.append(message);
  }
  state.versions.forEach((version, index) => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = `version-item${state.version?.id === version.id ? " active" : ""}`;
    button.append(createTextElement("span", "version-dot", String(index + 1)));
    const copy = document.createElement("div");
    copy.append(
      createTextElement("strong", "", version.instruction),
      createTextElement("p", "", `${formatDate(version.createdAt)} · ${version.model}`),
    );
    button.append(copy);
    button.addEventListener("click", () => selectVersion(version));
    elements.versionList.append(button);
  });
  elements.versionList.scrollTop = elements.versionList.scrollHeight;
}

function selectVersion(version) {
  if (state.generating) return;
  state.version = version;
  state.audit = null;
  state.auditVersionId = null;
  state.renderedVersionId = null;
  elements.branchHint.textContent = `将从 ${versionLabel(version)} 创建分支版本`;
  renderVersions();
  renderStage();
}

function setView(view) {
  state.view = view;
  document.querySelectorAll("[data-view]").forEach((button) => {
    button.classList.toggle("active", button.dataset.view === view);
  });
  renderStage();
}

function setStageState(mode, text) {
  elements.stageStatus.className = `stage-status ${mode}`;
  elements.stageStatus.querySelector("span").textContent = text;
}

function renderStage() {
  const code = state.generating ? state.streamed : state.version?.html || "";
  elements.codeOutput.textContent = code || "// 等待生成…";
  const hasVersion = Boolean(state.version);
  elements.copyButton.disabled = !hasVersion || state.generating;
  elements.downloadButton.disabled = !hasVersion || state.generating;
  elements.shareButton.disabled = !hasVersion || state.generating;
  elements.auditButton.disabled = !hasVersion || state.generating || state.auditing;

  if (state.generating) setStageState("working", `生成中 · ${state.streamed.length.toLocaleString()} 字符`);
  else if (hasVersion) setStageState("ready", `${versionLabel(state.version)} · 可运行`);
  else setStageState("", "等待生成");

  const previewMode = state.view === "preview";
  elements.previewShell.hidden = !previewMode;
  elements.codeView.hidden = previewMode;
  if (!previewMode) return;

  if (!hasVersion) {
    elements.previewFrame.hidden = true;
    elements.emptyPreview.hidden = false;
    return;
  }
  elements.previewFrame.hidden = false;
  elements.emptyPreview.hidden = true;
  if (state.renderedVersionId === state.version.id) return;
  state.bridgeCleanup?.();
  const storageKey = previewStorageKey(state.project.id);
  state.bridgeCleanup = attachStorageBridge(elements.previewFrame, storageKey);
  elements.previewFrame.srcdoc = buildPreviewDocument(state.version.html, storageKey);
  state.renderedVersionId = state.version.id;
}

function renderWorkspace() {
  elements.projectName.textContent = state.project?.name || "正在铸造新作品";
  elements.projectMenuButton.disabled = !state.project || state.generating;
  elements.iterationPrompt.disabled = state.generating;
  elements.iterationSubmit.textContent = state.generating ? "停止生成" : "发送 ↑";
  elements.branchHint.textContent = state.version
    ? `将从 ${versionLabel(state.version)} 创建分支版本`
    : "首个版本生成完成后会自动保存";
  renderVersions();
  renderStage();
}

async function openProject(project) {
  if (state.generating) return;
  try {
    const response = await api.listVersions(project.id);
    state.project = project;
    state.versions = response.items;
    state.version = state.versions.at(-1) || null;
    state.audit = null;
    state.auditVersionId = null;
    state.streamed = "";
    state.renderedVersionId = null;
    state.view = "preview";
    showWorkspace();
    renderWorkspace();
  } catch (error) {
    showToast(error.message, "error");
  }
}

function resetProject() {
  if (state.generating) state.abortController?.abort();
  state.project = null;
  state.versions = [];
  state.version = null;
  state.audit = null;
  state.auditVersionId = null;
  state.auditing = false;
  state.streamed = "";
  state.renderedVersionId = null;
  state.bridgeCleanup?.();
  state.bridgeCleanup = null;
  elements.auditPanel.hidden = true;
  elements.landingPrompt.value = "";
  showLanding();
  elements.landingPrompt.focus();
}

function projectNameFromPrompt(prompt) {
  const compact = prompt.replace(/[\n\r]+/g, " ").replace(/[。！？!?，,]/g, " ").trim();
  return compact.slice(0, 30) || "未命名应用";
}

function extractHtml(output) {
  const fenced = output.match(/```html\s*([\s\S]*?)(?:```|$)/i);
  let html = fenced ? fenced[1].trim() : output.trim();
  const start = html.search(/<!doctype\s+html|<html[\s>]/i);
  if (start > 0) html = html.slice(start);
  if (!/<(?:html|body|main|div)[\s>]/i.test(html)) {
    throw new Error("模型没有返回有效 HTML，请重试或更换模型");
  }
  return html;
}

function collectCodeEvidence(html) {
  const documentNode = new DOMParser().parseFromString(html, "text/html");
  const scripts = [...documentNode.querySelectorAll("script")].map((node) => node.textContent || "").join("\n");
  const styles = [...documentNode.querySelectorAll("style")].map((node) => node.textContent || "").join("\n");
  const controls = documentNode.querySelectorAll("button, input, select, textarea, form, [role=button]");
  const unlabeledControls = [...documentNode.querySelectorAll("input, select, textarea")].filter((node) => {
    const id = node.id && CSS.escape(node.id);
    return !node.getAttribute("aria-label") && !(id && documentNode.querySelector(`label[for=\"${id}\"]`));
  });
  return {
    htmlCharacters: html.length,
    interactiveControls: controls.length,
    buttons: documentNode.querySelectorAll("button, [role=button]").length,
    forms: documentNode.querySelectorAll("form").length,
    usesStorage: /\b(?:localStorage|demoStorage)\b/.test(scripts),
    usesMediaQueries: /@media\b/.test(styles),
    hasViewportMeta: Boolean(documentNode.querySelector('meta[name="viewport"]')),
    hasDocumentTitle: Boolean(documentNode.querySelector("title")?.textContent?.trim()),
    hasLanguage: Boolean(documentNode.documentElement.getAttribute("lang")),
    unlabeledFormControls: unlabeledControls.length,
    inlineTodoMarkers: (html.match(/TODO|待开发|功能开发中|placeholder/gi) || []).length,
    externalScripts: [...documentNode.querySelectorAll("script[src]")].map((node) => node.src).slice(0, 8),
  };
}

function auditStorageKey(versionId) {
  return `maker-room:audit:${versionId}`;
}

function loadStoredAudit(versionId) {
  try {
    return JSON.parse(localStorage.getItem(auditStorageKey(versionId)) || "null");
  } catch {
    return null;
  }
}

function parseAudit(output) {
  const fenced = output.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const source = fenced ? fenced[1] : output.slice(output.indexOf("{"), output.lastIndexOf("}") + 1);
  const value = JSON.parse(source);
  const clamp = (number) => Math.max(0, Math.min(100, Math.round(Number(number) || 0)));
  if (!Array.isArray(value.dimensions) || value.dimensions.length < 3) throw new Error("验收报告结构不完整");
  return {
    overall: clamp(value.overall),
    verdict: String(value.verdict || "需要继续打磨").slice(0, 24),
    dimensions: value.dimensions.slice(0, 5).map((item) => ({
      key: String(item.key || "quality"),
      label: String(item.label || "作品质量").slice(0, 12),
      score: clamp(item.score),
    })),
    highlights: (Array.isArray(value.highlights) ? value.highlights : []).slice(0, 3).map((item) => String(item).slice(0, 180)),
    issues: (Array.isArray(value.issues) ? value.issues : []).slice(0, 4).map((item) => ({
      severity: ["high", "medium", "low"].includes(item.severity) ? item.severity : "medium",
      title: String(item.title || "待改进问题").slice(0, 80),
      detail: String(item.detail || "").slice(0, 260),
    })),
    repairPrompt: String(value.repairPrompt || "请根据验收报告修复当前版本的问题，并输出完整 HTML。").slice(0, 2000),
    source: "ai",
  };
}

function buildLocalAudit(evidence) {
  const scores = {
    functionality: Math.max(25, Math.min(95, 45 + evidence.interactiveControls * 8 - evidence.inlineTodoMarkers * 12)),
    experience: Math.max(35, Math.min(90, 50 + evidence.buttons * 5 + (evidence.hasDocumentTitle ? 8 : 0))),
    responsive: evidence.usesMediaQueries ? 88 : evidence.hasViewportMeta ? 62 : 38,
    persistence: evidence.usesStorage ? 92 : 30,
    accessibility: Math.max(30, Math.min(92, 58 + (evidence.hasLanguage ? 12 : 0) + (evidence.hasDocumentTitle ? 10 : 0) - evidence.unlabeledFormControls * 8)),
  };
  const dimensions = [
    { key: "functionality", label: "功能兑现", score: scores.functionality },
    { key: "experience", label: "交互体验", score: scores.experience },
    { key: "responsive", label: "移动适配", score: scores.responsive },
    { key: "persistence", label: "数据持久化", score: scores.persistence },
    { key: "accessibility", label: "可访问性", score: scores.accessibility },
  ];
  const highlights = [];
  const issues = [];
  const repairs = [];
  if (evidence.interactiveControls > 0) highlights.push(`检测到 ${evidence.interactiveControls} 个真实交互控件，不是纯静态效果图。`);
  if (evidence.usesStorage) highlights.push("代码包含持久化存储调用，刷新后具备保留状态的实现基础。");
  if (evidence.usesMediaQueries) highlights.push("样式包含响应式断点，具备多端适配意识。");
  if (!evidence.usesStorage) {
    issues.push({ severity: "high", title: "缺少数据持久化证据", detail: "代码中未检测到 localStorage 或兼容存储调用，刷新后用户状态可能丢失。" });
    repairs.push("为核心状态加入 localStorage 持久化，并在页面初始化时恢复状态");
  }
  if (!evidence.usesMediaQueries) {
    issues.push({ severity: "medium", title: "移动端适配证据不足", detail: "样式中没有检测到 @media 断点，需要验证窄屏下的排版和按钮尺寸。" });
    repairs.push("增加移动端媒体查询，确保 390px 宽度下无横向滚动且控件易点击");
  }
  if (!evidence.hasLanguage || !evidence.hasDocumentTitle || evidence.unlabeledFormControls > 0) {
    issues.push({ severity: "medium", title: "可访问性基础不完整", detail: `语言标记：${evidence.hasLanguage ? "有" : "无"}；页面标题：${evidence.hasDocumentTitle ? "有" : "无"}；未关联标签的表单控件：${evidence.unlabeledFormControls}。` });
    repairs.push("补充 html lang、title、表单 label 和必要的 aria-label");
  }
  if (evidence.inlineTodoMarkers > 0) {
    issues.push({ severity: "high", title: "存在未完成标记", detail: `代码中检测到 ${evidence.inlineTodoMarkers} 处 TODO、待开发或占位标记。` });
    repairs.push("移除所有占位内容并实现对应真实功能");
  }
  if (!issues.length) issues.push({ severity: "low", title: "未发现静态阻断项", detail: "建议继续进行键盘操作、移动端和异常输入的人工体验验收。" });
  const overall = Math.round(dimensions.reduce((sum, item) => sum + item.score, 0) / dimensions.length);
  return {
    overall,
    verdict: overall >= 80 ? "本地预检可交付" : overall >= 60 ? "本地预检需打磨" : "本地预检不通过",
    dimensions,
    highlights,
    issues,
    repairPrompt: repairs.length
      ? `请完成以下修复：\n- ${repairs.join("\n- ")}。修复后保持现有可用功能，并输出完整 HTML。`
      : "请保持现有功能，进一步补充异常输入处理、键盘可用性和移动端细节，并输出完整 HTML。",
    source: "local",
  };
}

function renderAudit() {
  elements.auditLoading.hidden = !state.auditing;
  elements.auditEmpty.hidden = state.auditing || Boolean(state.audit);
  elements.auditReport.hidden = state.auditing || !state.audit;
  elements.auditRunButton.disabled = state.auditing;
  if (!state.audit) return;

  elements.auditOverall.textContent = String(state.audit.overall);
  elements.auditVerdict.textContent = state.audit.verdict;
  elements.auditSource.textContent = state.audit.source === "ai" ? "AI 深度复核" : "本地代码证据";
  elements.auditDimensions.replaceChildren();
  for (const dimension of state.audit.dimensions) {
    const row = document.createElement("div");
    row.className = "audit-dimension";
    const label = createTextElement("span", "", dimension.label);
    const bar = document.createElement("div");
    bar.className = "audit-bar";
    const fill = document.createElement("i");
    fill.style.width = `${dimension.score}%`;
    bar.append(fill);
    row.append(label, bar, createTextElement("b", "", String(dimension.score)));
    elements.auditDimensions.append(row);
  }

  elements.auditHighlights.replaceChildren();
  const highlights = state.audit.highlights.length ? state.audit.highlights : ["当前版本暂未发现有明确代码证据的亮点。"];
  highlights.forEach((text) => elements.auditHighlights.append(createTextElement("li", "", text)));

  elements.auditIssues.replaceChildren();
  const issues = state.audit.issues.length ? state.audit.issues : [{ severity: "low", title: "未发现阻断问题", detail: "可以继续进行人工体验验收。" }];
  for (const issue of issues) {
    const card = document.createElement("article");
    card.className = "audit-issue";
    const header = document.createElement("header");
    header.append(createTextElement("strong", "", issue.title), createTextElement("span", "", issue.severity.toUpperCase()));
    card.append(header, createTextElement("p", "", issue.detail));
    elements.auditIssues.append(card);
  }
}

function openAuditPanel() {
  if (!state.version || state.generating) return;
  if (state.auditVersionId !== state.version.id) {
    state.audit = loadStoredAudit(state.version.id);
    state.auditVersionId = state.version.id;
  }
  elements.auditPanel.hidden = false;
  renderAudit();
}

async function runAudit() {
  if (!state.version || state.auditing) return;
  state.auditing = true;
  state.audit = null;
  renderAudit();
  const evidence = collectCodeEvidence(state.version.html);
  const localAudit = buildLocalAudit(evidence);

  if (!hasSettings()) {
    state.audit = localAudit;
    state.auditVersionId = state.version.id;
    localStorage.setItem(auditStorageKey(state.version.id), JSON.stringify(state.audit));
    state.auditing = false;
    renderAudit();
    renderStage();
    showToast(`本地证据验收完成：${state.audit.overall} 分；配置模型后可做 AI 深度复核`);
    return;
  }

  const request = `原始产品需求：\n${state.project?.prompt || state.version.instruction}\n\n当前版本指令：\n${state.version.instruction}\n\n静态代码证据：\n${JSON.stringify(evidence, null, 2)}\n\n待验收 HTML：\n\`\`\`html\n${state.version.html}\n\`\`\``;
  try {
    const output = await streamCompletion(
      state.settings,
      [{ role: "system", content: AUDIT_SYSTEM_PROMPT }, { role: "user", content: request }],
      null,
    );
    state.audit = parseAudit(output);
    state.auditVersionId = state.version.id;
    localStorage.setItem(auditStorageKey(state.version.id), JSON.stringify(state.audit));
    showToast(`验收完成：${state.audit.overall} 分`);
  } catch (error) {
    state.audit = localAudit;
    state.auditVersionId = state.version.id;
    localStorage.setItem(auditStorageKey(state.version.id), JSON.stringify(state.audit));
    showToast(`AI 复核暂不可用，已完成本地证据预检：${state.audit.overall} 分`);
  } finally {
    state.auditing = false;
    renderAudit();
    renderStage();
  }
}

function repairFromAudit() {
  if (!state.audit || state.generating) return;
  const instruction = `根据独立验收报告修复当前版本，同时保留已经可用的功能。\n\n${state.audit.repairPrompt}`;
  elements.auditPanel.hidden = true;
  elements.iterationPrompt.value = instruction;
  generate(instruction);
}

function messagesFor(instruction) {
  const existing = state.version?.html;
  const content = existing
    ? `现有完整代码：\n\`\`\`html\n${existing}\n\`\`\`\n\n本次修改要求：${instruction}`
    : `应用需求：${instruction}`;
  return [
    { role: "system", content: SYSTEM_PROMPT },
    { role: "user", content },
  ];
}

function scheduleStreamRender() {
  if (streamFrame) return;
  streamFrame = requestAnimationFrame(() => {
    streamFrame = null;
    elements.codeOutput.textContent = state.streamed || "// 正在连接模型…";
    setStageState("working", `生成中 · ${state.streamed.length.toLocaleString()} 字符`);
  });
}

async function generate(instruction) {
  const prompt = instruction.trim();
  if (!prompt || state.generating) return;
  if (!hasSettings()) {
    openSettings();
    showToast("请先配置模型 API Key");
    return;
  }

  const parentVersion = state.version;
  state.generating = true;
  state.streamed = "";
  state.abortController = new AbortController();
  showWorkspace();
  setView("code");
  renderWorkspace();

  try {
    const output = await streamCompletion(
      state.settings,
      messagesFor(prompt),
      (chunk) => {
        state.streamed += chunk;
        scheduleStreamRender();
      },
      { signal: state.abortController.signal },
    );
    const html = extractHtml(output || state.streamed);
    if (!state.project) {
      state.project = await api.createProject({ name: projectNameFromPrompt(prompt), prompt });
    }
    const version = await api.createVersion(state.project.id, {
      parentVersionId: parentVersion?.id || null,
      instruction: prompt,
      summary: prompt.slice(0, 160),
      model: state.settings.model,
      html,
    });
    state.versions.push(version);
    state.version = version;
    state.audit = null;
    state.auditVersionId = null;
    state.streamed = "";
    state.renderedVersionId = null;
    elements.auditPanel.hidden = true;
    elements.iterationPrompt.value = "";
    await refreshProjects();
    const freshProject = state.projects.find((item) => item.id === state.project.id);
    if (freshProject) state.project = freshProject;
    showToast("新版本已生成并保存");
    setView("preview");
  } catch (error) {
    if (error.name === "AbortError") showToast("已停止生成");
    else showToast(error.message || "生成失败，请重试", "error");
  } finally {
    state.generating = false;
    state.abortController = null;
    renderWorkspace();
  }
}

function populateModels(providerId, selectedModel) {
  const provider = getProvider(providerId);
  elements.modelOptions.replaceChildren();
  provider.models.forEach((model) => {
    const option = document.createElement("option");
    option.value = model;
    elements.modelOptions.append(option);
  });
  elements.apiKeyInput.placeholder = provider.keyHint;
  if (!selectedModel || (!provider.models.includes(selectedModel) && provider.id !== "custom")) {
    elements.modelInput.value = provider.models[0] || "";
  }
}

function settingsFromForm() {
  return {
    provider: elements.providerSelect.value,
    apiKey: elements.apiKeyInput.value.trim(),
    baseUrl: elements.baseUrlInput.value.trim().replace(/\/+$/, ""),
    model: elements.modelInput.value.trim(),
  };
}

function validateSettings(value) {
  if (!value.apiKey || !value.baseUrl || !value.model) throw new Error("请完整填写 API Key、Base URL 和模型");
  let url;
  try { url = new URL(value.baseUrl); } catch { throw new Error("Base URL 格式不正确"); }
  if (url.protocol !== "https:") throw new Error("Base URL 必须使用 HTTPS");
}

function openSettings() {
  elements.providerSelect.replaceChildren();
  PROVIDERS.forEach((provider) => {
    const option = document.createElement("option");
    option.value = provider.id;
    option.textContent = provider.name;
    elements.providerSelect.append(option);
  });
  elements.providerSelect.value = state.settings.provider;
  elements.apiKeyInput.value = state.settings.apiKey;
  elements.baseUrlInput.value = state.settings.baseUrl;
  elements.modelInput.value = state.settings.model;
  populateModels(state.settings.provider, state.settings.model);
  elements.settingsDialog.showModal();
}

function saveSettingsFromDialog() {
  try {
    const value = settingsFromForm();
    validateSettings(value);
    state.settings = value;
    saveSettings(value);
    renderEngineState();
    elements.settingsDialog.close();
    showToast("模型设置已保存在当前浏览器");
  } catch (error) {
    showToast(error.message, "error");
  }
}

async function testSettingsFromDialog() {
  try {
    const value = settingsFromForm();
    validateSettings(value);
    elements.testSettingsButton.disabled = true;
    elements.testSettingsButton.textContent = "连接中…";
    await testConnection(value);
    showToast("连接成功，模型配置可用");
  } catch (error) {
    showToast(error.message, "error");
  } finally {
    elements.testSettingsButton.disabled = false;
    elements.testSettingsButton.textContent = "测试连接";
  }
}

async function renameCurrentProject() {
  elements.projectMenu.hidden = true;
  if (!state.project) return;
  const name = prompt("输入新的项目名称", state.project.name)?.trim();
  if (!name || name === state.project.name) return;
  try {
    state.project = await api.renameProject(state.project.id, name);
    elements.projectName.textContent = name;
    await refreshProjects();
    showToast("项目已重命名");
  } catch (error) {
    showToast(error.message, "error");
  }
}

async function deleteCurrentProject() {
  elements.projectMenu.hidden = true;
  if (!state.project || !confirm(`确认删除“${state.project.name}”及其全部版本？此操作无法撤销。`)) return;
  try {
    await api.deleteProject(state.project.id);
    resetProject();
    await refreshProjects();
    showToast("项目已删除");
  } catch (error) {
    showToast(error.message, "error");
  }
}

async function copyCurrentCode() {
  if (!state.version) return;
  try {
    await navigator.clipboard.writeText(state.version.html);
    showToast("HTML 已复制到剪贴板");
  } catch {
    showToast("复制失败，请在代码视图中手动复制", "error");
  }
}

function downloadCurrentCode() {
  if (!state.version) return;
  const blob = new Blob([state.version.html], { type: "text/html;charset=utf-8" });
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = `${state.project?.name || "app"}.html`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

async function shareCurrentVersion() {
  if (!state.version) return;
  try {
    elements.shareButton.disabled = true;
    elements.shareButton.textContent = "发布中…";
    const share = await api.createShare(state.version.id);
    const url = `${location.origin}/s/${share.slug}`;
    await navigator.clipboard.writeText(url).catch(() => undefined);
    showToast(`分享链接已生成${navigator.clipboard ? "并复制" : ""}：${url}`);
  } catch (error) {
    showToast(error.message, "error");
  } finally {
    elements.shareButton.disabled = false;
    elements.shareButton.textContent = "交付作品";
  }
}

elements.landingForm.addEventListener("submit", (event) => {
  event.preventDefault();
  state.project = null;
  state.versions = [];
  state.version = null;
  state.renderedVersionId = null;
  generate(elements.landingPrompt.value);
});
elements.landingPrompt.addEventListener("keydown", (event) => {
  if (event.key === "Enter" && !event.shiftKey) {
    event.preventDefault();
    elements.landingForm.requestSubmit();
  }
});
elements.iterationForm.addEventListener("submit", (event) => {
  event.preventDefault();
  if (state.generating) state.abortController?.abort();
  else generate(elements.iterationPrompt.value);
});
elements.iterationSubmit.addEventListener("click", (event) => {
  if (state.generating) {
    event.preventDefault();
    state.abortController?.abort();
  }
});
elements.iterationPrompt.addEventListener("keydown", (event) => {
  if (event.key === "Enter" && !event.shiftKey) {
    event.preventDefault();
    elements.iterationForm.requestSubmit();
  }
});
document.querySelectorAll(".suggestions button").forEach((button) => {
  button.addEventListener("click", () => {
    elements.landingPrompt.value = button.textContent;
    elements.landingPrompt.focus();
  });
});
document.querySelectorAll("[data-view]").forEach((button) => {
  button.addEventListener("click", () => setView(button.dataset.view));
});

elements.settingsButton.addEventListener("click", openSettings);
elements.providerSelect.addEventListener("change", () => {
  const provider = getProvider(elements.providerSelect.value);
  elements.baseUrlInput.value = provider.baseUrl;
  elements.modelInput.value = provider.models[0] || "";
  populateModels(provider.id, elements.modelInput.value);
});
elements.saveSettingsButton.addEventListener("click", saveSettingsFromDialog);
elements.testSettingsButton.addEventListener("click", testSettingsFromDialog);
elements.clearSettingsButton.addEventListener("click", () => {
  clearSettings();
  state.settings = loadSettings();
  elements.apiKeyInput.value = "";
  renderEngineState();
  showToast("本地 API 配置已清除");
});
elements.closeSettingsButton.addEventListener("click", () => elements.settingsDialog.close());
elements.settingsForm.addEventListener("submit", (event) => {
  event.preventDefault();
  saveSettingsFromDialog();
});

elements.brandButton = $("#brand-button");
elements.brandButton.addEventListener("click", showLanding);
elements.backButton.addEventListener("click", showLanding);
elements.newProjectButton.addEventListener("click", resetProject);
elements.projectMenuButton.addEventListener("click", () => {
  elements.projectMenu.hidden = !elements.projectMenu.hidden;
});
elements.renameButton.addEventListener("click", renameCurrentProject);
elements.deleteButton.addEventListener("click", deleteCurrentProject);
elements.copyButton.addEventListener("click", copyCurrentCode);
elements.downloadButton.addEventListener("click", downloadCurrentCode);
elements.shareButton.addEventListener("click", shareCurrentVersion);
elements.auditButton.addEventListener("click", openAuditPanel);
elements.auditCloseButton.addEventListener("click", () => { elements.auditPanel.hidden = true; });
elements.auditRunButton.addEventListener("click", runAudit);
elements.auditRepairButton.addEventListener("click", repairFromAudit);
document.addEventListener("click", (event) => {
  if (!elements.projectMenu.contains(event.target) && !elements.projectMenuButton.contains(event.target)) {
    elements.projectMenu.hidden = true;
  }
});

window.addEventListener("beforeunload", () => state.abortController?.abort());

renderEngineState();
renderStage();
refreshProjects();
