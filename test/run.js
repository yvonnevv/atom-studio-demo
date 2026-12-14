const assert = require("assert/strict");
const fs = require("fs/promises");
const os = require("os");
const path = require("path");
const { JsonStore, StoreError } = require("../lib/store");
const { completionUrl, isPrivateIp, pinnedLookup } = require("../lib/llm-proxy");

const tests = [];

function test(name, run) {
  tests.push({ name, run });
}

test("completionUrl appends the OpenAI-compatible endpoint", () => {
  assert.equal(completionUrl("https://api.example.com/v1/").href, "https://api.example.com/v1/chat/completions");
  assert.throws(() => completionUrl("http://localhost:8080/v1"), /HTTPS/);
});

test("private and loopback IP ranges are rejected", () => {
  ["127.0.0.1", "10.1.2.3", "172.16.1.1", "192.168.1.1", "169.254.2.2", "::1", "fd00::1", "::ffff:127.0.0.1"].forEach((address) => {
    assert.equal(isPrivateIp(address), true, address);
  });
  assert.equal(isPrivateIp("8.8.8.8"), false);
  assert.equal(isPrivateIp("2606:4700:4700::1111"), false);
});

test("pinned DNS lookup supports Node single and all-address callbacks", () => {
  const resolved = { address: "8.8.8.8", family: 4 };
  const lookup = pinnedLookup(resolved);
  lookup("example.com", {}, (error, address, family) => {
    assert.ifError(error);
    assert.equal(address, resolved.address);
    assert.equal(family, resolved.family);
  });
  lookup("example.com", { all: true }, (error, addresses) => {
    assert.ifError(error);
    assert.deepEqual(addresses, [resolved]);
  });
});

test("projects, versions, shares, ownership, and cascade deletion work", async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "maker-room-test-"));
  try {
    const store = new JsonStore(path.join(directory, "db.json"));
    await store.init();
    const owner = "a".repeat(64);
    const outsider = "b".repeat(64);
    assert.deepEqual(await store.listProjects(owner), []);

    const project = await store.createProject(owner, { name: "记账本", prompt: "创建一个记账本" });
    await assert.rejects(() => store.listVersions(outsider, project.id), StoreError);

    const [first, second] = await Promise.all([
      store.createVersion(owner, project.id, {
        instruction: "创建首页",
        model: "test-model",
        html: "<!doctype html><html><body><main>V1</main></body></html>",
      }),
      store.createVersion(owner, project.id, {
        instruction: "增加图表",
        model: "test-model",
        html: "<!doctype html><html><body><main>V2</main></body></html>",
      }),
    ]);
    const versions = await store.listVersions(owner, project.id);
    assert.equal(versions.length, 2);
    assert.deepEqual(new Set(versions.map((item) => item.id)), new Set([first.id, second.id]));

    const share = await store.createShare(owner, first.id);
    const opened = await store.getShare(share.slug);
    assert.equal(opened.views, 1);
    assert.match(opened.html, /V1/);

    const renamed = await store.renameProject(owner, project.id, "月度记账本");
    assert.equal(renamed.name, "月度记账本");
    assert.equal((await store.listProjects(owner))[0].versionCount, 2);

    await store.deleteProject(owner, project.id);
    assert.deepEqual(await store.listProjects(owner), []);
    await assert.rejects(() => store.getShare(share.slug), /分享不存在/);
  } finally {
    await fs.rm(directory, { recursive: true, force: true });
  }
});

async function main() {
  let failed = 0;
  for (const item of tests) {
    try {
      await item.run();
      console.log(`✓ ${item.name}`);
    } catch (error) {
      failed += 1;
      console.error(`✗ ${item.name}`);
      console.error(error);
    }
  }
  console.log(`\n${tests.length - failed}/${tests.length} tests passed`);
  if (failed) process.exitCode = 1;
}

main();
