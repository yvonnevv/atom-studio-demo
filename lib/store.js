const crypto = require("crypto");
const fs = require("fs/promises");
const path = require("path");

const EMPTY_DB = Object.freeze({ projects: [], versions: [], shares: [] });

function now() {
  return new Date().toISOString();
}

function id(prefix) {
  return `${prefix}_${crypto.randomUUID().replace(/-/g, "")}`;
}

function cleanText(value, max, field) {
  const text = String(value || "").trim();
  if (!text) throw new StoreError(400, `${field} 不能为空`);
  if (text.length > max) throw new StoreError(400, `${field} 超过 ${max} 个字符`);
  return text;
}

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

class StoreError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

class JsonStore {
  constructor(file) {
    this.file = file;
    this.writeQueue = Promise.resolve();
  }

  async init() {
    await fs.mkdir(path.dirname(this.file), { recursive: true });
    try {
      await fs.access(this.file);
    } catch {
      await this.#write(clone(EMPTY_DB));
    }
  }

  async #read() {
    const raw = await fs.readFile(this.file, "utf8");
    const parsed = JSON.parse(raw);
    return {
      projects: Array.isArray(parsed.projects) ? parsed.projects : [],
      versions: Array.isArray(parsed.versions) ? parsed.versions : [],
      shares: Array.isArray(parsed.shares) ? parsed.shares : [],
    };
  }

  async #write(db) {
    const temp = `${this.file}.tmp`;
    await fs.writeFile(temp, `${JSON.stringify(db, null, 2)}\n`, "utf8");
    await fs.rename(temp, this.file);
  }

  async #mutate(callback) {
    const operation = this.writeQueue.then(async () => {
      const db = await this.#read();
      const result = await callback(db);
      await this.#write(db);
      return clone(result);
    });
    this.writeQueue = operation.catch(() => undefined);
    return operation;
  }

  #projectForOwner(db, owner, projectId) {
    const project = db.projects.find((item) => item.id === projectId && item.owner === owner);
    if (!project) throw new StoreError(404, "项目不存在");
    return project;
  }

  async listProjects(owner) {
    const db = await this.#read();
    return db.projects
      .filter((item) => item.owner === owner)
      .map((project) => {
        const count = db.versions.filter((version) => version.projectId === project.id).length;
        return { ...project, versionCount: count };
      })
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  async createProject(owner, input) {
    return this.#mutate((db) => {
      const timestamp = now();
      const project = {
        id: id("prj"),
        owner,
        name: cleanText(input.name, 80, "项目名"),
        prompt: cleanText(input.prompt, 4000, "需求描述"),
        createdAt: timestamp,
        updatedAt: timestamp,
      };
      db.projects.push(project);
      return project;
    });
  }

  async renameProject(owner, projectId, name) {
    return this.#mutate((db) => {
      const project = this.#projectForOwner(db, owner, projectId);
      project.name = cleanText(name, 80, "项目名");
      project.updatedAt = now();
      return project;
    });
  }

  async deleteProject(owner, projectId) {
    return this.#mutate((db) => {
      this.#projectForOwner(db, owner, projectId);
      const versionIds = new Set(
        db.versions.filter((item) => item.projectId === projectId).map((item) => item.id),
      );
      db.projects = db.projects.filter((item) => item.id !== projectId);
      db.versions = db.versions.filter((item) => item.projectId !== projectId);
      db.shares = db.shares.filter((item) => !versionIds.has(item.versionId));
      return { deleted: true };
    });
  }

  async listVersions(owner, projectId) {
    const db = await this.#read();
    this.#projectForOwner(db, owner, projectId);
    return db.versions
      .filter((item) => item.projectId === projectId)
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  }

  async createVersion(owner, projectId, input) {
    return this.#mutate((db) => {
      const project = this.#projectForOwner(db, owner, projectId);
      if (input.parentVersionId) {
        const parent = db.versions.find(
          (item) => item.id === input.parentVersionId && item.projectId === projectId,
        );
        if (!parent) throw new StoreError(400, "父版本不存在");
      }
      const html = cleanText(input.html, 1_500_000, "HTML");
      if (!/<(?:html|body|main|div)[\s>]/i.test(html)) {
        throw new StoreError(400, "生成结果不是有效网页");
      }
      const version = {
        id: id("ver"),
        projectId,
        parentVersionId: input.parentVersionId || null,
        instruction: cleanText(input.instruction, 4000, "修改要求"),
        summary: String(input.summary || "已生成可运行页面").trim().slice(0, 160),
        model: String(input.model || "unknown").trim().slice(0, 120),
        html,
        createdAt: now(),
      };
      db.versions.push(version);
      project.updatedAt = version.createdAt;
      return version;
    });
  }

  async createShare(owner, versionId) {
    return this.#mutate((db) => {
      const version = db.versions.find((item) => item.id === versionId);
      if (!version) throw new StoreError(404, "版本不存在");
      const project = this.#projectForOwner(db, owner, version.projectId);
      const share = {
        id: id("shr"),
        slug: crypto.randomBytes(8).toString("base64url"),
        versionId: version.id,
        title: project.name,
        html: version.html,
        views: 0,
        createdAt: now(),
      };
      db.shares.push(share);
      return share;
    });
  }

  async getShare(slug) {
    return this.#mutate((db) => {
      const share = db.shares.find((item) => item.slug === slug);
      if (!share) throw new StoreError(404, "分享不存在或已失效");
      share.views += 1;
      return share;
    });
  }
}

module.exports = { JsonStore, StoreError };
