const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const serverModule = pathToFileURL(path.join(__dirname, "..", "server.mjs")).href;

function sample(title = "测试导图") {
  return {
    version: 1,
    title,
    layout: "right",
    lineStyle: "rounded",
    root: {
      id: "root-topic", text: "中心主题", note: "", color: 0, side: "right", children: [],
    },
    free: [],
  };
}

async function startServer(dataDir) {
  const { createFileServer } = await import(serverModule);
  const server = await createFileServer({ dataDir });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  return {
    server,
    base: `http://127.0.0.1:${port}`,
    close: () => new Promise((resolve, reject) => server.close((error) => (error ? reject(error) : resolve()))),
  };
}

async function json(response) {
  const payload = await response.json();
  return { status: response.status, payload };
}

test("自动创建 data 目录并支持创建、读取、列表和更新导图文件", async (t) => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), "zhixu-server-"));
  const dataDir = path.join(temp, "data");
  const instance = await startServer(dataDir);
  t.after(async () => {
    await instance.close();
    await fs.rm(temp, { recursive: true, force: true });
  });

  assert.deepEqual(await fs.readdir(dataDir), [".trash"]);
  const index = await fetch(`${instance.base}/`);
  assert.equal(index.status, 200);
  assert.match(await index.text(), /MapMind/);
  assert.equal((await fetch(`${instance.base}/data/secret.json`)).status, 404);

  const empty = await json(await fetch(`${instance.base}/api/maps`));
  assert.equal(empty.status, 200);
  assert.deepEqual(empty.payload.maps, []);
  assert.deepEqual(empty.payload.invalid, []);

  const first = await json(await fetch(`${instance.base}/api/maps`, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(sample("第一张")),
  }));
  assert.equal(first.status, 201);
  assert.match(first.payload.file, /^map-\d{8}-\d{6}-[0-9a-f]{4}\.json$/);
  assert.ok(Number.isFinite(first.payload.modified));

  const second = await json(await fetch(`${instance.base}/api/maps`, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(sample("第二张")),
  }));
  assert.equal(second.status, 201);
  assert.notEqual(second.payload.file, first.payload.file);
  const files = (await fs.readdir(dataDir)).filter((name) => name.endsWith(".json")).sort();
  assert.deepEqual(files, [first.payload.file, second.payload.file].sort());

  const listed = await json(await fetch(`${instance.base}/api/maps`));
  assert.deepEqual(listed.payload.maps.map((item) => item.title).sort(), ["第一张", "第二张"]);

  const read = await json(await fetch(`${instance.base}/api/maps/${encodeURIComponent(first.payload.file)}`));
  assert.equal(read.status, 200);
  assert.equal(read.payload.document.title, "第一张");
  assert.equal(read.payload.document.root.text, "中心主题");

  const updated = sample("第一张改名");
  const put = await json(await fetch(`${instance.base}/api/maps/${encodeURIComponent(first.payload.file)}`, {
    method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(updated),
  }));
  assert.equal(put.status, 200);
  assert.equal(put.payload.file, first.payload.file);
  const afterUpdate = await json(await fetch(`${instance.base}/api/maps/${encodeURIComponent(first.payload.file)}`));
  assert.equal(afterUpdate.payload.document.title, "第一张改名");
  assert.equal((await fs.readdir(dataDir)).filter((name) => name.endsWith(".json")).length, 2);
});

test("损坏 JSON 跳过并记录，非法请求和超限内容被拒绝", async (t) => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), "zhixu-server-"));
  const dataDir = path.join(temp, "data");
  const instance = await startServer(dataDir);
  t.after(async () => {
    await instance.close();
    await fs.rm(temp, { recursive: true, force: true });
  });

  await fs.writeFile(path.join(dataDir, "broken.json"), "{", "utf8");
  await fs.writeFile(path.join(dataDir, "empty-object.json"), "{}", "utf8");
  await fs.writeFile(path.join(dataDir, "notes.txt"), "not json", "utf8");
  const listed = await json(await fetch(`${instance.base}/api/maps`));
  assert.equal(listed.status, 200);
  assert.deepEqual(listed.payload.maps, []);
  assert.deepEqual(listed.payload.invalid.map((item) => item.file).sort(), ["broken.json", "empty-object.json"]);
  assert.equal((await fetch(`${instance.base}/api/maps/broken.json`)).status, 422);
  assert.equal((await fetch(`${instance.base}/api/maps/missing.json`)).status, 404);
  assert.equal((await fetch(`${instance.base}/api/maps/..%2Foutside.json`)).status, 400);

  const badBody = await fetch(`${instance.base}/api/maps`, { method: "POST", body: "{" });
  assert.equal(badBody.status, 400);
  const wrongShape = await fetch(`${instance.base}/api/maps`, { method: "POST", body: JSON.stringify({ title: "x" }) });
  assert.equal(wrongShape.status, 400);
  const unknown = await fetch(`${instance.base}/api/nothing`);
  assert.equal(unknown.status, 404);

  const oversized = await fetch(`${instance.base}/api/maps`, {
    method: "POST", body: `{"padding":"${"x".repeat(5_000_050)}"}`,
  });
  assert.equal(oversized.status, 413);
  assert.equal((await fetch(`${instance.base}/api/maps`, { method: "DELETE" })).status, 405);
});

test("回收站移动文件并在恢复时避免重名覆盖", async (t) => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), "zhixu-server-"));
  const dataDir = path.join(temp, "data");
  const instance = await startServer(dataDir);
  t.after(async () => {
    await instance.close();
    await fs.rm(temp, { recursive: true, force: true });
  });

  const created = await json(await fetch(`${instance.base}/api/maps`, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(sample("待回收")),
  }));
  const file = created.payload.file;
  const trashed = await json(await fetch(`${instance.base}/api/maps/${encodeURIComponent(file)}/trash`, { method: "POST" }));
  assert.equal(trashed.status, 200);
  assert.deepEqual((await json(await fetch(`${instance.base}/api/maps`))).payload.maps, []);
  const trashList = await json(await fetch(`${instance.base}/api/trash`));
  assert.deepEqual(trashList.payload.maps.map((item) => item.title), ["待回收"]);
  assert.equal((await fetch(`${instance.base}/api/maps/${encodeURIComponent(file)}`)).status, 404);

  const replacement = await json(await fetch(`${instance.base}/api/maps`, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(sample("同名占用")),
  }));
  await fs.writeFile(path.join(dataDir, trashed.payload.file), JSON.stringify(sample("占用同名")), "utf8");
  const restored = await json(await fetch(`${instance.base}/api/trash/${encodeURIComponent(trashed.payload.file)}/restore`, { method: "POST" }));
  assert.equal(restored.status, 200);
  assert.notEqual(restored.payload.file, trashed.payload.file);
  const titles = (await json(await fetch(`${instance.base}/api/maps`))).payload.maps.map((item) => item.title).sort();
  assert.deepEqual(titles, ["占用同名", "同名占用", "待回收"]);
  assert.ok(replacement.payload.file);

  const never = await fetch(`${instance.base}/api/trash/missing.json/restore`, { method: "POST" });
  assert.equal(never.status, 404);
});

test("永久删除只处理确认的回收站文件，清空后记录已初始化", async (t) => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), "zhixu-server-"));
  const dataDir = path.join(temp, "data");
  const trashDir = path.join(dataDir, ".trash");
  const instance = await startServer(dataDir);
  t.after(async () => {
    await instance.close();
    await fs.rm(temp, { recursive: true, force: true });
  });

  const active = JSON.stringify(sample("保留主列表"));
  await fs.writeFile(path.join(dataDir, "same.json"), active);
  await fs.writeFile(path.join(trashDir, "same.json"), JSON.stringify(sample("待删除")));
  await fs.writeFile(path.join(trashDir, "broken.json"), "{");
  await fs.writeFile(path.join(trashDir, "another.json"), JSON.stringify(sample("尚未确认")));
  await fs.writeFile(path.join(trashDir, "notes.txt"), "保留其他文件");
  await fs.mkdir(path.join(trashDir, "folder.json"));
  const purge = (files) => fetch(`${instance.base}/api/trash/purge`, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ files }),
  }).then(json);

  assert.equal((await fetch(`${instance.base}/api/trash/purge`, {
    method: "POST", body: JSON.stringify({ files: ["same.json"] }),
  })).status, 415);
  assert.equal((await purge(["same.json", "../same.json"])).status, 400);
  await fs.access(path.join(trashDir, "same.json"));
  const result = await purge(["same.json", "broken.json", "folder.json", "same.json"]);
  assert.equal(result.status, 200);
  assert.deepEqual(result.payload, { removed: ["same.json", "broken.json"], failed: ["folder.json"] });
  assert.deepEqual((await fs.readdir(trashDir)).sort(), ["another.json", "folder.json", "notes.txt"]);
  assert.equal(await fs.readFile(path.join(dataDir, "same.json"), "utf8"), active);
  assert.equal((await fetch(`${instance.base}/api/trash/same.json/restore`, { method: "POST" })).status, 404);
  assert.deepEqual((await purge(["same.json"])).payload, { removed: ["same.json"], failed: [] });
  await purge(["another.json"]);
  assert.equal((await json(await fetch(`${instance.base}/api/maps`))).payload.initialized, true);
  assert.deepEqual((await json(await fetch(`${instance.base}/api/trash`))).payload.maps, []);
});
