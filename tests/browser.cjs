const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { chromium } = require("playwright");

const example = require("./fixtures/example-map.json");
const serverModule = pathToFileURL(path.join(__dirname, "..", "server.mjs")).href;

async function createBlankFromEditor(page) {
  await page.getByRole("button", { name: "打开我的导图" }).click();
  const home = page.getByRole("main", { name: "我的导图" });
  await home.getByRole("button", { name: "新建导图", exact: true }).click();
  await page.locator("#board").waitFor();
}

async function seedExample(page) {
  await page.addInitScript((fixture) => {
    const key = "zhixu.mindmap.v1";
    if (location.protocol.startsWith("http") && !localStorage.getItem(key)) {
      localStorage.setItem(key, JSON.stringify(fixture));
    }
  }, example);
}

function trackReady(page) {
  for (const method of ["goto", "reload"]) {
    const original = page[method].bind(page);
    page[method] = async (...args) => {
      const result = await original(...args);
      await page.waitForFunction(() => document.documentElement.dataset.ready === "true");
      return result;
    };
  }
}

function libraryRow(home, title) {
  return home.locator(".library-row").filter({ has: home.page().getByText(title, { exact: true }) });
}

async function libraryAction(home, title, action) {
  await libraryRow(home, title).click({ button: "right" });
  await home.getByRole("button", { name: `${action} ${title}`, exact: true }).click();
}

async function withServer(fn, { isolated = false } = {}) {
  if (!isolated && process.env.APP_URL) {
    const dataDir = process.env.DATA_DIR ? path.resolve(process.env.DATA_DIR) : null;
    return fn(process.env.APP_URL, dataDir);
  }
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), "zhixu-browser-"));
  const dataDir = path.join(temp, "data");
  const { createFileServer } = await import(serverModule);
  const server = await createFileServer({ dataDir });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}/`;
  try {
    return await fn(baseUrl, dataDir);
  } finally {
    await new Promise((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
    await fs.rm(temp, { recursive: true, force: true });
  }
}

async function testAnnotationsAndRemovedUi(browser, baseUrl) {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  trackReady(page);
  await seedExample(page);
  page.setDefaultTimeout(8000);
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  try {
    await page.goto(baseUrl);
    await page.getByRole("button", { name: "文公系统", exact: true }).click();
    await page.locator("#board").waitFor();
    const button = (name) => page.getByRole("button", { name, exact: true });
    for (const id of [
      "inspector", "open-inspector", "topic-text", "topic-note", "selected-count",
      "outline-view", "toggle-outline", "add-summary", "context-summary", "context-color",
      "open-presentation", "context-present", "presentation",
    ]) {
      assert.equal(await page.locator(`#${id}`).count(), 0, `不应存在 #${id}`);
    }
    for (const name of ["大纲视图", "概括", "演示", "修改颜色"]) {
      assert.equal(await button(name).count(), 0, `不应存在「${name}」入口`);
    }
    const first = "督办立项";
    const second = "承办与审核";
    const addChild = button("添加子主题");
    assert.ok(await addChild.isDisabled());
    const disabledTool = await addChild.boundingBox();
    await page.mouse.move(disabledTool.x + disabledTool.width / 2, disabledTool.y + disabledTool.height / 2);
    const hint = page.getByRole("tooltip");
    await hint.waitFor();
    assert.equal(await hint.locator("strong").textContent(), "子主题");
    await button(first).click();

    async function download(option) {
      await button("导出导图").click();
      const pending = page.waitForEvent("download");
      await button(option).click();
      return fs.readFile(await (await pending).path());
    }

    const originalImage = await download("PNG 图片");
    assert.ok(await page.locator("#add-relation").evaluate((node) => Boolean(node.closest(".canvas-toolbar"))));
    assert.equal(await page.locator(".view-tools").count(), 0);
    const relationIcon = page.locator('#add-relation use[href="#i-relation"]');
    assert.equal(await relationIcon.count(), 1);
    const backgroundOf = (name) => button(name).evaluate((control) => getComputedStyle(control).backgroundColor);
    const idleBackground = await backgroundOf("添加同级主题");
    assert.equal(await backgroundOf("添加子主题"), idleBackground);
    await button("添加子主题").hover();
    await hint.waitFor();
    assert.equal(await hint.locator("strong").textContent(), "子主题");
    assert.equal(await hint.locator("kbd").textContent(), "Tab");
    assert.equal(await hint.locator(".tool-hint-description").textContent(), "为选中的主题添加子主题");
    assert.equal(await button("添加子主题").getAttribute("aria-describedby"), "tool-hint-description");
    await hint.hover();
    await page.keyboard.press("Escape");
    assert.equal(await hint.isVisible(), false);
    await button("关系线").hover();
    await hint.waitFor();
    assert.equal(await hint.locator("strong").textContent(), "关系线");
    const toolbar = await page.locator("#node-tools").boundingBox();
    const relationHint = await hint.boundingBox();
    assert.ok(Math.abs(relationHint.y - (toolbar.y + toolbar.height) - 12) < 0.5);
    await button("关系线").click();
    assert.equal(await button("取消连线").getAttribute("data-hint-key"), "Esc");
    assert.equal(await relationIcon.count(), 1);
    const preview = page.locator("#relation-preview");
    const canvas = page.locator("#board");
    await canvas.hover({ position: { x: 20, y: 250 } });
    assert.notEqual(await backgroundOf("取消连线"), idleBackground);
    assert.equal(await preview.getAttribute("data-snapped"), null);
    assert.ok(await page.locator("#relation-preview-line").getAttribute("d"));
    await canvas.hover({ position: { x: 80, y: 350 } });
    await button(second).hover();
    assert.equal(await button(second).getAttribute("data-annotation-target"), "");
    assert.equal(await preview.getAttribute("data-snapped"), "");
    const snappedPath = await page.locator("#relation-preview-line").getAttribute("d");
    assert.match(snappedPath, / Q /);
    const smoothedPaths = await page.evaluate(() => {
      const boxes = new Map([
        ["start", { x: 0, y: 0, width: 20, height: 20 }],
        ["end", { x: 120, y: 0, width: 20, height: 20 }],
      ]);
      const pathFor = (points) => MapAnnotations.preview(boxes, "start", "end", { x: 130, y: 10 }, points).path;
      return {
        wobble: pathFor([{ x: 40, y: 12 }, { x: 60, y: 8 }, { x: 82, y: 13 }, { x: 102, y: 9 }]),
        turn: pathFor([{ x: 40, y: 11 }, { x: 60, y: 44 }, { x: 88, y: 45 }, { x: 103, y: 10 }]),
      };
    });
    assert.equal(smoothedPaths.wobble, "M 20 10 L 120 10");
    assert.match(smoothedPaths.turn, / Q 60 44 /);
    const moveGeometry = await page.evaluate(() => {
      const box = (x, y) => ({ x, y, width: 20, height: 20 });
      const original = new Map([
        ["a", box(0, 0)], ["b", box(160, 0)],
        ["c", box(0, 240)], ["d", box(160, 240)], ["blocker", box(80, 500)],
      ]);
      const relations = [
        { id: "near", from: "a", to: "b", label: "依赖", style: "straight", color: 0 },
        { id: "far", from: "c", to: "d", label: "记录", style: "curved", color: 0 },
      ];
      const baseline = MapAnnotations.geometry({ relations }, null, original);
      const shifted = new Map(original);
      shifted.set("blocker", box(80, 0));
      const crossing = MapAnnotations.moveGeometry(baseline, original, shifted, new Set(["blocker"]));
      const full = MapAnnotations.geometry({ relations }, null, shifted);
      shifted.set("d", box(200, 230));
      const follow = MapAnnotations.moveGeometry(baseline, original, shifted, new Set(["blocker", "d"]));
      return {
        crossingMatches: JSON.stringify(crossing) === JSON.stringify(full),
        endpointMatches: JSON.stringify(follow) === JSON.stringify(MapAnnotations.geometry({ relations }, null, shifted)),
        farReused: crossing[1] === baseline[1],
        labelMoved: crossing[0].label.y !== baseline[0].label.y,
      };
    });
    assert.deepEqual(moveGeometry, { crossingMatches: true, endpointMatches: true, farReused: true, labelMoved: true });
    await button(second).click();
    const editor = page.getByRole("region", { name: "编辑关系线" });
    assert.equal(await editor.isVisible(), false);
    assert.equal(await page.locator("#toast").isVisible(), false);
    assert.equal(await preview.getAttribute("hidden"), "");
    const lines = page.locator(".map-annotation");
    assert.equal(await lines.count(), 1);
    assert.equal(await lines.locator(".annotation-line").first().getAttribute("d"), snappedPath);

    await button(second).click();
    await button(first).click({ modifiers: ["Shift"] });
    await button("关系线").click();
    await page.getByText("两个主题之间已有关系线，点击现有连线可编辑。").waitFor();
    assert.equal(await lines.count(), 1);
    assert.equal(await editor.isVisible(), false);

    await canvas.click({ position: { x: 20, y: 250 } });
    await button("关系线").click();
    await button(first).click();
    await canvas.click({ position: { x: 20, y: 250 } });
    assert.ok(await button("关系线").isVisible());
    assert.equal(await lines.count(), 1);
    await button("关系线").click();
    await page.keyboard.press("Escape");
    assert.ok(await button("关系线").isVisible());

    await button(first).click();
    await button("督办监控").click({ modifiers: ["Shift"] });
    await button("关系线").click();
    assert.equal(await lines.count(), 2);
    assert.equal(await editor.isVisible(), false);
    await button("撤销").click();
    assert.equal(await lines.count(), 1);

    await lines.first().press("Enter");
    assert.ok(await editor.isVisible());
    assert.equal(await page.locator("dialog[open]").count(), 0);
    await editor.getByLabel("标签").fill("审批流转");
    await editor.getByLabel("标签").press("Enter");
    await editor.getByLabel("颜色").selectOption("3");
    await editor.getByLabel("线型").selectOption("dashed");
    const relation = page.getByRole("button", { name: /编辑关系线.*审批流转/ });
    assert.equal(await relation.locator(".annotation-line").first().getAttribute("stroke-dasharray"), "7 5");
    assert.equal(await page.locator(".map-annotation").count(), 1);
    assert.notDeepEqual(await download("PNG 图片"), originalImage);
    const annotatedSvg = (await download("SVG 矢量图")).toString("utf8");
    assert.match(annotatedSvg, /审批流转/);
    assert.match(annotatedSvg, /stroke-dasharray="7 5"/);
    const document = await download("JSON 源文件");
    assert.equal(JSON.parse(document).relations.length, 1);
    assert.equal(JSON.parse(document).relations[0].style, "dashed");
    assert.equal(JSON.parse(document).summaries, undefined);

    await relation.locator(".annotation-label").click();
    await editor.getByLabel("线型").selectOption("straight");
    assert.equal(await relation.locator(".annotation-line").first().getAttribute("stroke-dasharray"), "none");
    await button("撤销").click();
    assert.equal(await editor.getByLabel("线型").inputValue(), "dashed");
    await button("重做").click();
    assert.equal(await editor.getByLabel("线型").inputValue(), "straight");
    await editor.getByLabel("标签").fill("未提交的标签");
    await editor.getByLabel("标签").press("Escape");
    assert.equal(await editor.isVisible(), false);
    assert.equal(await relation.count(), 1);
    await page.reload();
    assert.equal(await page.locator(".map-annotation").count(), 1);
    await button("导图设置").click();
    await page.getByRole("combobox", { name: "展开方向" }).selectOption("balanced");
    assert.equal(await page.locator(".map-annotation").count(), 1);
    await page.getByRole("combobox", { name: "展开方向" }).selectOption("right");
    await button("关闭导图设置").click();

    const oldDocument = JSON.parse(JSON.stringify(JSON.parse(document)));
    oldDocument.summaries = [{
      id: "legacy-summary", parent: oldDocument.root.id,
      members: [oldDocument.root.children[0].id, oldDocument.root.children[1].id],
      label: "旧概括", color: 4,
    }];
    await page.locator("#file-input").setInputFiles({
      name: "legacy-summary.json", mimeType: "application/json",
      buffer: Buffer.from(JSON.stringify(oldDocument)),
    });
    await page.getByText("已导入导图。").waitFor();
    assert.equal(await page.locator(".map-annotation").count(), 1);
    const reimported = JSON.parse(await download("JSON 源文件"));
    assert.equal(reimported.summaries, undefined);
    assert.equal(reimported.relations.length, 1);

    await button(first).click({ button: "right" });
    await button("删除选中主题").click();
    assert.equal(await relation.count(), 0);
    await button("撤销").click();
    assert.equal(await relation.count(), 1);
    await relation.locator(".annotation-label").click();
    await editor.getByRole("button", { name: "删除关系线", exact: true }).click();
    assert.equal(await page.locator(".map-annotation").count(), 0);
    await button("撤销").click();
    assert.equal(await page.locator(".map-annotation").count(), 1);
    assert.deepEqual(errors, []);
    console.log("通过：关系线创建、编辑、删除、导入导出与旧概括忽略，移除功能无入口无异常");
  } finally {
    await page.close();
  }
}

async function testAppearanceAndExports(browser, baseUrl) {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  trackReady(page);
  await seedExample(page);
  page.setDefaultTimeout(8000);
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  try {
    await page.goto(baseUrl);
    await page.getByRole("button", { name: "文公系统", exact: true }).click();
    await page.locator("#board").waitFor();
    const button = (name) => page.getByRole("button", { name, exact: true });
    const board = page.locator("#board");
    const first = button("督办立项");
    const second = button("任务分办与异议处理");
    const position = (topic, axis) => topic.evaluate((element, axis) => parseFloat(element.style[axis]), axis);
    const oldX = await position(first, "left");
    const oldGap = await position(second, "top") - await position(first, "top");
    const title = page.getByRole("textbox", { name: "导图名称" });
    await title.fill("规划 <方案> & 检查");
    await title.press("Enter");
    await button("导图设置").click();
    await button("主题").click();
    await page.locator("#appearance-background").fill("#224466");
    await page.getByLabel("显示网格").uncheck();
    await page.locator("#appearance-horizontal").fill("90");
    await page.locator("#appearance-vertical").fill("36");
    assert.equal(await position(first, "left") - oldX, 46);
    assert.ok(await position(second, "top") - await position(first, "top") > oldGap);
    assert.equal(await board.evaluate((node) => node.style.getPropertyValue("--map-grid")), "transparent");
    assert.equal(await board.evaluate((node) => getComputedStyle(node).backgroundColor), "rgb(34, 68, 102)");
    await button("恢复默认外观").click();
    assert.equal(await position(first, "left"), oldX);
    await button("撤销").click();
    assert.equal(await position(first, "left") - oldX, 46);

    async function download(option) {
      await button("导出导图").click();
      const pending = page.waitForEvent("download");
      await button(option).click();
      return fs.readFile(await (await pending).path());
    }
    const md = (await download("Markdown 大纲")).toString("utf8");
    assert.ok(md.startsWith("# 规划 \\<方案\\> &amp; 检查\n"));
    assert.match(md, /  - 督办立项\n    - 起草督办事项/);
    const collapse = button("收起「督办立项」的子节点");
    const toggleOpacity = (toggle) => toggle.evaluate((node) => getComputedStyle(node).opacity);
    await page.mouse.move(2, 2);
    assert.equal(await toggleOpacity(collapse), "0");
    const anchor = await collapse.evaluate((node) => {
      const trunk = document.querySelector(`#connections .connection-trunk[data-id="${node.dataset.id}"] path`);
      const [, , y, , x] = trunk.getAttribute("d").split(" ");
      return [parseFloat(node.style.left) - Number(x), parseFloat(node.style.top) - Number(y)];
    });
    assert.deepEqual(anchor, [0, 0]);
    await collapse.hover();
    assert.equal(await toggleOpacity(collapse), "1");
    await page.mouse.move(2, 2);
    assert.equal(await toggleOpacity(collapse), "0");
    await collapse.hover();
    await collapse.click();
    const expand = button("展开「督办立项」的子节点");
    await page.mouse.move(2, 2);
    assert.equal(await toggleOpacity(expand), "1");
    assert.equal(await expand.textContent(), "2");
    const badgeStyle = await expand.evaluate((node) => {
      const badge = getComputedStyle(node);
      const stub = getComputedStyle(node, "::after");
      return [badge.width === badge.height, badge.borderTopLeftRadius, badge.borderTopColor === stub.backgroundColor,
        parseFloat(stub.width) > 0];
    });
    assert.deepEqual(badgeStyle, [true, "50%", true, true]);
    assert.ok(await button("起草督办事项").isHidden());
    await expand.press("Space");
    assert.ok(await button("起草督办事项").isVisible());
    await page.mouse.move(2, 2);
    assert.equal(await toggleOpacity(collapse), "1");
    const expandedConnections = await page.locator("#connections path").evaluateAll(
      (paths) => paths.map((path) => path.getAttribute("d"))
    );
    assert.ok(await page.locator("#connections > .connection-trunk").count() > 0);
    await first.click({ button: "right" });
    await button("折叠分支").click();
    assert.equal(await page.locator("#connections .connection-line").count(), 12);
    const svg = (await download("SVG 矢量图")).toString("utf8");
    const vector = await page.evaluate((source) => {
      const dom = new DOMParser().parseFromString(source, "image/svg+xml");
      return {
        parserError: !!dom.querySelector("parsererror"),
        title: dom.querySelector("title").textContent,
        background: dom.querySelector("rect").getAttribute("fill"),
        lines: Array.from(dom.querySelectorAll("path"), (path) => path.getAttribute("d")),
      };
    }, svg);
    assert.deepEqual(vector, { parserError: false, title: "规划 <方案> & 检查", background: "#224466", lines: expandedConnections });
    assert.match(svg, /起草督办事项/);
    assert.equal(await page.locator("#connections .connection-line").count(), 12);
    const json = await download("JSON 源文件");
    assert.deepEqual(JSON.parse(json).appearance, { background: "#224466", grid: false, horizontalGap: 90, verticalGap: 36 });
    await button("导出导图").click();
    await button("PDF 打印").click();
    assert.ok(await page.locator("#print-image svg").isVisible());
    const pdf = await page.pdf({ preferCSSPageSize: true, printBackground: true });
    assert.equal(pdf.subarray(0, 4).toString(), "%PDF");
    assert.equal(Array.from(pdf.toString("latin1").matchAll(/\/Type\s*\/Page\b/g)).length, 1);
    await page.keyboard.press("Escape");
    await page.reload();
    assert.equal(await board.evaluate((node) => getComputedStyle(node).backgroundColor), "rgb(34, 68, 102)");
    await page.locator("#file-input").setInputFiles({ name: "appearance.json", mimeType: "application/json", buffer: json });
    await page.getByText("已导入导图。").waitFor();
    assert.equal(await position(first, "left") - oldX, 46);
    assert.deepEqual(errors, []);
    console.log("通过：外观覆盖与重置、Markdown、SVG 和单页 PDF 打印");
  } finally {
    await page.close();
  }
}

async function runMainFlow(browser, baseUrl) {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    trackReady(page);
    await seedExample(page);
    page.setDefaultTimeout(10000);
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.goto(baseUrl);
    await page.getByRole("button", { name: "文公系统", exact: true }).click();
    await page.locator("#board").waitFor();
    const topic = (name) => page.getByRole("button", { name, exact: true }).filter({ visible: true });
    const count = () => page.locator(".topic").count();
    const waitCount = (expected) => page.waitForFunction(
      (value) => document.querySelectorAll(".topic").length === value, expected
    );
    const connectionLines = page.locator("#connections > .connection > .connection-line");
    const board = page.locator("#board");
    const world = page.locator("#world");
    const documentBlock = await page.getByRole("group", { name: "当前导图" }).boundingBox();
    const nodeTools = await page.getByRole("group", { name: "节点工具" }).boundingBox();
    const fileTools = await page.getByRole("group", { name: "文件操作" }).boundingBox();
    const canvasBox = await board.boundingBox();
    const centerButtons = page.locator(".canvas-toolbar > button");
    assert.ok(await centerButtons.evaluateAll((buttons) => buttons.every((button) =>
      !button.textContent.trim() && button.querySelector("svg") && !button.title &&
      button.dataset.hintTitle && button.dataset.hintDescription && button.getAttribute("aria-label")
    )));
    assert.ok(await page.locator(".file-actions").getByText("导入", { exact: true }).isVisible());
    assert.ok(await page.locator(".file-actions").getByText("导出", { exact: true }).isVisible());
    assert.equal(await page.getByRole("group", { name: "文件操作" }).getByRole("button", { name: "新建导图", exact: true }).count(), 0);
    assert.equal(await page.locator(".file-actions #save-status, .save-dot").count(), 0);
    assert.equal(canvasBox.y, 0);
    assert.equal(documentBlock.y, nodeTools.y);
    assert.equal(fileTools.y, nodeTools.y);
    assert.ok(documentBlock.x + documentBlock.width < nodeTools.x);
    assert.ok(nodeTools.x + nodeTools.width < fileTools.x);
    assert.ok(Math.abs(nodeTools.x + nodeTools.width / 2 - canvasBox.width / 2) < 1);
    assert.deepEqual(
      await page.getByRole("group", { name: "画布视图" }).getByRole("button").evaluateAll(
        (buttons) => buttons.map((button) => button.id)
      ),
      ["center-root", "zoom-out", "zoom-reset", "zoom-in"]
    );
    const canvasTransform = () => world.evaluate((node) => node.style.transform);
    assert.equal(await count(), 15);
    assert.equal(await connectionLines.count(), 14);
    const root = topic("文公系统");
    const firstBranch = topic("督办立项");
    const lastBranch = topic("督办监控");
    await page.getByRole("button", { name: "收起「文公系统」的子节点", exact: true }).click();
    const expandRoot = page.getByRole("button", { name: "展开「文公系统」的子节点", exact: true });
    assert.equal(await expandRoot.textContent(), "14");
    assert.equal(await expandRoot.getAttribute("aria-expanded"), "false");
    assert.ok(await firstBranch.isHidden());
    assert.equal(await connectionLines.count(), 0);
    await page.reload();
    assert.ok(await expandRoot.isVisible());
    assert.ok(await firstBranch.isHidden());
    await expandRoot.press("Space");
    assert.ok(await firstBranch.isVisible());
    assert.equal(await connectionLines.count(), 14);
    assert.ok((await lastBranch.boundingBox()).x > (await root.boundingBox()).x);
    const settingsTrigger = page.getByRole("button", { name: "导图设置", exact: true });
    const lineCategory = page.getByRole("button", { name: "连线样式", exact: true });
    const straight = page.getByRole("button", { name: "直线", exact: true });
    const paths = () => connectionLines.evaluateAll((lines) => lines.map((line) => line.getAttribute("d")));
    const trunks = page.locator("#connections > .connection-trunk");
    const roundedPaths = await paths();
    const roundedTrunkCount = await trunks.count();
    assert.ok(roundedTrunkCount > 0);
    await settingsTrigger.click();
    const settingsLayout = page.getByRole("combobox", { name: "展开方向" });
    await settingsLayout.selectOption("balanced");
    assert.ok((await lastBranch.boundingBox()).x < (await root.boundingBox()).x);
    assert.ok((await firstBranch.boundingBox()).x > (await root.boundingBox()).x);
    await settingsLayout.selectOption("right");
    assert.ok((await lastBranch.boundingBox()).x > (await root.boundingBox()).x);
    await lineCategory.click();
    assert.equal(await page.locator("#line-style-scope").textContent(), "应用到整张导图");
    assert.equal(await page.locator("#line-style-options button").count(), 10);
    await straight.click();
    assert.equal(await straight.getAttribute("aria-pressed"), "true");
    assert.equal(await trunks.count(), 0);
    const straightPaths = await paths();
    assert.notDeepEqual(straightPaths, roundedPaths);
    for (const path of straightPaths) {
      assert.match(path, /^M [\d. -]+ L [\d. -]+$/);
    }
    await page.keyboard.press("Escape");
    assert.equal(await settingsTrigger.getAttribute("aria-expanded"), "false");
    await page.getByRole("button", { name: "撤销", exact: true }).click();
    assert.deepEqual(await paths(), roundedPaths);
    assert.equal(await trunks.count(), roundedTrunkCount);
    await page.getByRole("button", { name: "重做", exact: true }).click();
    assert.deepEqual(await paths(), straightPaths);
    await page.waitForFunction(() => document.getElementById("save-text").textContent.startsWith("已保存"));
    await page.reload();
    assert.deepEqual(await paths(), straightPaths);
    const clickPoint = await connectionLines.first().evaluate((path) => {
      const point = path.getPointAtLength(path.getTotalLength() - 12);
      const screen = point.matrixTransform(path.getScreenCTM());
      return { x: screen.x, y: screen.y, hitsConnection: path.contains(document.elementFromPoint(screen.x, screen.y)) };
    });
    assert.equal(clickPoint.hitsConnection, false);
    await page.mouse.click(clickPoint.x, clickPoint.y);
    assert.equal(await settingsTrigger.getAttribute("aria-expanded"), "false");
    assert.equal(await page.locator("#connections [tabindex], #connections [role=button]").count(), 0);
    await settingsTrigger.click();
    await lineCategory.click();
    assert.equal(await straight.getAttribute("aria-pressed"), "true");
    await page.getByRole("button", { name: "关闭导图设置" }).click();
    if (process.env.PREVIEW_PATH) await page.screenshot({ path: process.env.PREVIEW_PATH });
    console.log("通过：示例导图、双布局、线型切换、撤销重做与刷新恢复");

    const rootOutline = () => root.evaluate((node) => {
      const style = getComputedStyle(node);
      return style.outlineStyle === "none" ? 0 : parseFloat(style.outlineWidth);
    });
    await root.hover();
    assert.equal(await rootOutline(), 0);
    assert.equal(await root.getAttribute("aria-pressed"), "false");
    await settingsTrigger.hover();
    assert.equal(await rootOutline(), 0);
    await root.click();
    await settingsTrigger.hover();
    assert.equal(await rootOutline(), 2);
    assert.equal(await root.getAttribute("aria-pressed"), "true");

    const selectionViewBeforePan = await canvasTransform();
    await page.mouse.move(80, 160);
    await page.mouse.down();
    await page.mouse.move(120, 167, { steps: 4 });
    await page.mouse.up();
    assert.notEqual(await canvasTransform(), selectionViewBeforePan);
    assert.equal(await root.getAttribute("aria-pressed"), "true");
    await board.press("0");
    await page.mouse.click(80, 160);
    assert.equal(await page.locator('.topic[aria-pressed="true"]').count(), 0);
    assert.equal(await rootOutline(), 0);
    assert.ok(await page.getByRole("button", { name: "添加子主题" }).isDisabled());
    await page.keyboard.press("Backspace");
    assert.equal(await count(), 15);
    console.log("通过：节点悬停、选中边框、拖动画布保持选中及单击空白取消选中");

    const editor = page.getByRole("textbox", { name: "编辑主题名称" });
    const editingFrame = page.locator(".topic.editing");
    const initialFrame = await root.boundingBox();
    await root.dblclick();
    assert.deepEqual(await editor.boundingBox(), initialFrame);
    assert.equal(await editor.evaluate((input) => getComputedStyle(input).fontSize), "22px");
    await editor.press("End");
    await editor.press("Shift+Enter");
    assert.ok((await editingFrame.boundingBox()).height > initialFrame.height);
    await editor.fill(`第一行\n${"长文字".repeat(35)}`);
    const expandedFrame = await editingFrame.boundingBox();
    assert.ok(expandedFrame.width > initialFrame.width);
    assert.deepEqual(await editor.boundingBox(), expandedFrame);
    assert.ok(await editor.evaluate((input) => input.scrollHeight <= input.clientHeight + 1));
    await editor.press("Escape");
    assert.deepEqual(await root.boundingBox(), initialFrame);

    const rootFrame = page.locator(`.topic[data-id="${await root.getAttribute("data-id")}"]`);
    assert.equal(await rootFrame.evaluate((node) => getComputedStyle(node).textAlign), "left");
    const sideGapDifference = (node) => {
      const frame = node.getBoundingClientRect();
      const label = node.firstElementChild.getBoundingClientRect();
      return Math.abs((label.left - frame.left) - (frame.right - label.right));
    };
    const automaticGaps = await Promise.all(
      (await page.locator(".topic").all()).map((node) => node.evaluate(sideGapDifference))
    );
    assert.ok(automaticGaps.every((difference) => difference < 0.1));
    const textScreenshot = () => rootFrame.screenshot({
      style: ".topic { outline: none !important; } #connections { visibility: hidden; }",
    });
    for (const value of ["编辑完成", "  第一行\n第二行  \n", "长文字和 English 混排 ".repeat(6)]) {
      await root.dblclick();
      await editor.fill(value);
      assert.equal(await editor.evaluate((node) => getComputedStyle(node).textAlign), "left");
      const beforeSave = await rootFrame.boundingBox();
      const beforeImage = await textScreenshot();
      await editor.press("Enter");
      assert.equal(await editor.count(), 0);
      assert.deepEqual(await rootFrame.boundingBox(), beforeSave);
      assert.equal(await rootFrame.locator("span").textContent(), value);
      assert.ok(await rootFrame.evaluate(sideGapDifference) < 0.1);
      assert.ok((await textScreenshot()).equals(beforeImage), "保存前后主题文字的位置应一致");
      await page.getByRole("button", { name: "撤销", exact: true }).click();
      assert.deepEqual(await root.boundingBox(), initialFrame);
    }
    console.log("通过：主题编辑框与外框对齐、换行扩展、取消还原和保存位置稳定");

    await root.click();
    await page.getByRole("button", { name: "添加子主题" }).click();
    assert.equal(await editor.inputValue(), "分支主题1");
    await editor.press("Enter");
    assert.equal(await count(), 16);
    const addedBranch = topic("分支主题1");
    await addedBranch.press("Enter");
    assert.equal(await editor.inputValue(), "分支主题2");
    await editor.fill("同级验收");
    await editor.press("Enter");
    assert.equal(await count(), 17);
    await topic("同级验收").dblclick();
    await editor.fill("已修改");
    await editor.press("End");
    await editor.press("Backspace");
    assert.equal(await editor.inputValue(), "已修");
    assert.equal(await count(), 17);
    await editor.press("Escape");
    assert.equal(await topic("同级验收").count(), 1);
    await topic("同级验收").click();
    await topic("同级验收").press("Backspace");
    assert.equal(await count(), 16);
    await page.getByRole("button", { name: "撤销", exact: true }).click();
    assert.equal(await count(), 17);
    await page.getByRole("button", { name: "重做", exact: true }).click();
    assert.equal(await count(), 16);
    await addedBranch.press("Tab");
    assert.equal(await editor.inputValue(), "分支主题2");
    await editor.fill("嵌套主题");
    await editor.press("Enter");
    assert.equal(await count(), 17);
    await addedBranch.dblclick();
    await editor.fill("验收主题");
    await editor.press("Enter");
    await topic("验收主题").press("Delete");
    assert.equal(await count(), 15);
    await page.getByRole("button", { name: "撤销", exact: true }).click();
    assert.equal(await count(), 17);
    console.log("通过：主题新增与默认编号、快捷键、取消编辑、删除子树、撤销与重做");

    const title = page.getByRole("textbox", { name: "导图名称" });
    await title.fill("回归验收");
    await title.press("Enter");
    const noteDocument = JSON.parse(await download("JSON 源文件"));
    noteDocument.title = "备注验收图";
    noteDocument.root.children.find((child) => child.text === "验收主题").note = "验收备注";
    await page.locator("#file-input").setInputFiles({
      name: "note.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(noteDocument)),
    });
    await page.getByText("已导入导图。").waitFor();
    const viewAfterNoteImport = await canvasTransform();
    await page.reload();
    assert.equal(await title.inputValue(), "备注验收图");
    assert.equal(await canvasTransform(), viewAfterNoteImport);

    const search = page.getByRole("dialog", { name: "查找与替换" });
    const query = search.getByRole("searchbox");
    const replace = search.getByRole("button", { name: "全部替换" });
    const shortcutModifier = process.platform === "darwin" ? "Meta" : "Control";
    await page.keyboard.press(`${shortcutModifier}+f`);
    await query.fill("验收主题");
    await replace.click();
    await search.getByText("主题名称需包含文字，且最多 160 字符。").waitFor();
    await query.fill("验收");
    await search.getByRole("button", { name: /验收主题 · 备注/ }).click();
    assert.equal(await topic("验收主题").getAttribute("aria-pressed"), "true");
    await topic("验收主题").click({ button: "right" });
    assert.equal(await page.locator("#context-actions").getByRole("button", { name: "查找与替换" }).count(), 0);
    await page.keyboard.press(`${shortcutModifier}+f`);
    await query.fill("验收");
    await search.getByRole("textbox", { name: "替换为" }).fill("核对");
    await replace.click();
    await search.getByText(/已替换 .* 项，可撤销/).waitFor();
    await page.keyboard.press("Escape");
    assert.equal(await topic("核对主题").count(), 1);
    await page.getByRole("button", { name: "撤销", exact: true }).click();
    const restoredNote = JSON.parse(await download("JSON 源文件"));
    assert.equal(restoredNote.root.children.find((child) => child.text === "验收主题").note, "验收备注");
    await topic("验收主题").click({ button: "right" });
    assert.equal(await page.getByRole("button", { name: "修改颜色", exact: true }).count(), 0);
    await page.keyboard.press("Escape");
    console.log("通过：导图名称与备注兼容导入、查找主题与备注、定位和批量替换撤销");

    await board.press("0");
    const initialZoom = await page.locator("#zoom-reset").textContent();
    await page.getByRole("button", { name: "缩小", exact: true }).click();
    assert.notEqual(await page.locator("#zoom-reset").textContent(), initialZoom);
    await board.press("0");
    assert.equal(await page.locator("#zoom-reset").textContent(), initialZoom);
    const beforePan = await canvasTransform();
    const panLayer = page.locator("#canvas-pan-layer");
    const grid = page.locator("#board-grid");
    const gridBeforePan = await grid.boundingBox();
    await page.mouse.move(80, 160);
    await page.mouse.down();
    await page.mouse.move(139, 181, { steps: 12 });
    await page.waitForFunction(() => {
      const matrix = new DOMMatrixReadOnly(document.getElementById("canvas-pan-layer").style.transform);
      return matrix.e === 59 && matrix.f === 21;
    });
    assert.equal(await canvasTransform(), beforePan);
    assert.deepEqual(await grid.boundingBox(), gridBeforePan);
    await page.mouse.up();
    assert.equal(await panLayer.evaluate((node) => node.style.transform), "");
    const afterPan = await canvasTransform();
    assert.deepEqual(await grid.boundingBox(), gridBeforePan);
    assert.equal(await grid.evaluate((node) => getComputedStyle(node).transform), "none");
    await world.evaluate((node, before) => {
      const start = new DOMMatrixReadOnly(before);
      const end = new DOMMatrixReadOnly(node.style.transform);
      if (Math.abs(end.e - start.e - 59) >= 0.001 || Math.abs(end.f - start.f - 21) >= 0.001 || end.a !== start.a) {
        throw new Error(`左键平移应移动 (59, 21) 并保持缩放，实际移动 (${end.e - start.e}, ${end.f - start.f})`);
      }
    }, beforePan);
    await page.reload();
    assert.equal(await canvasTransform(), afterPan);
    const viewTransform = () => world.evaluate((node) => new Promise((resolve) => {
      requestAnimationFrame(() => {
        const { a, e, f } = new DOMMatrixReadOnly(node.style.transform);
        resolve({ zoom: a, x: e, y: f });
      });
    }));
    await page.keyboard.press("Meta+0");
    assert.equal((await viewTransform()).zoom, 1);
    await page.keyboard.press("Meta+Equal");
    assert.equal(await page.locator("#zoom-reset").textContent(), "110%");
    await page.keyboard.press("Meta+Minus");
    assert.equal(await page.locator("#zoom-reset").textContent(), "100%");
    await page.keyboard.press("Meta+Minus");
    assert.equal(await page.locator("#zoom-reset").textContent(), "90%");
    await page.getByRole("button", { name: "放大", exact: true }).click();
    assert.equal(await page.locator("#zoom-reset").textContent(), "100%");
    await page.getByRole("button", { name: "放大", exact: true }).click();
    assert.equal(await page.locator("#zoom-reset").textContent(), "110%");
    await page.getByRole("button", { name: "缩小", exact: true }).click();
    assert.equal(await page.locator("#zoom-reset").textContent(), "100%");
    await page.getByRole("button", { name: "缩小", exact: true }).click();
    assert.equal(await page.locator("#zoom-reset").textContent(), "90%");
    await page.keyboard.press("Meta+0");
    assert.equal((await viewTransform()).zoom, 1);
    await page.keyboard.press("Control+Shift+Equal");
    assert.equal(await page.locator("#zoom-reset").textContent(), "110%");
    await page.keyboard.press("Control+Minus");
    assert.equal(await page.locator("#zoom-reset").textContent(), "100%");
    await page.keyboard.press("Control+Minus");
    await page.keyboard.press("Control+0");
    assert.equal((await viewTransform()).zoom, 1);
    const wheel = (options) => world.dispatchEvent("wheel", {
      bubbles: true, cancelable: true, clientX: 139, clientY: 181, ...options
    });
    const beforeWheel = await viewTransform();
    await wheel({ deltaY: 80 });
    const afterVerticalWheel = await viewTransform();
    assert.equal(afterVerticalWheel.x, beforeWheel.x);
    assert.ok(Math.abs(afterVerticalWheel.y - (beforeWheel.y - 80)) < 0.001);
    assert.equal(afterVerticalWheel.zoom, beforeWheel.zoom);

    await wheel({ deltaY: 60, shiftKey: true });
    const afterShiftWheel = await viewTransform();
    assert.ok(Math.abs(afterShiftWheel.x - (afterVerticalWheel.x - 60)) < 0.001);
    assert.equal(afterShiftWheel.y, afterVerticalWheel.y);
    assert.equal(afterShiftWheel.zoom, afterVerticalWheel.zoom);

    await wheel({ deltaY: -80, ctrlKey: true });
    const afterCtrlZoomIn = await viewTransform();
    assert.ok(afterCtrlZoomIn.zoom > afterShiftWheel.zoom);
    await wheel({ deltaY: 80, metaKey: true, shiftKey: true });
    const afterCtrlWheel = await viewTransform();
    assert.ok(Math.abs(afterCtrlWheel.zoom - afterShiftWheel.zoom) < 0.00001);
    assert.ok(Math.abs(afterCtrlWheel.x - afterShiftWheel.x) < 0.001);
    assert.ok(Math.abs(afterCtrlWheel.y - afterShiftWheel.y) < 0.001);
    await wheel({ deltaY: -80, metaKey: true });
    const afterCommandZoomIn = await viewTransform();
    assert.ok(Math.abs(afterCommandZoomIn.zoom - afterCtrlZoomIn.zoom) < 0.00001);
    assert.ok(Math.abs(afterCommandZoomIn.x - afterCtrlZoomIn.x) < 0.001);
    assert.ok(Math.abs(afterCommandZoomIn.y - afterCtrlZoomIn.y) < 0.001);
    await wheel({ deltaY: 80, ctrlKey: true, shiftKey: true });

    const beforeTrackpadPan = await viewTransform();
    await wheel({ deltaX: 25, deltaY: -35 });
    const afterTrackpadPan = await viewTransform();
    assert.ok(Math.abs(afterTrackpadPan.x - (beforeTrackpadPan.x - 25)) < 0.001);
    assert.ok(Math.abs(afterTrackpadPan.y - (beforeTrackpadPan.y + 35)) < 0.001);
    assert.equal(afterTrackpadPan.zoom, beforeTrackpadPan.zoom);

    const burst = await world.evaluate((node) => new Promise((resolve) => {
      const before = new DOMMatrixReadOnly(node.style.transform);
      let frameUpdates = 0;
      const observer = new MutationObserver((records) => { frameUpdates += records.length; });
      observer.observe(node, { attributes: true, attributeFilter: ["style"] });
      for (let i = 0; i < 12; i += 1) {
        node.dispatchEvent(new WheelEvent("wheel", {
          bubbles: true, cancelable: true, deltaX: 2, deltaY: -3,
        }));
      }
      const immediateUpdates = observer.takeRecords().length;
      requestAnimationFrame(() => {
        const after = new DOMMatrixReadOnly(node.style.transform);
        frameUpdates += observer.takeRecords().length;
        observer.disconnect();
        resolve({ immediateUpdates, frameUpdates, x: after.e - before.e, y: after.f - before.f });
      });
    }));
    assert.equal(burst.immediateUpdates, 0);
    assert.equal(burst.frameUpdates, 1);
    assert.ok(Math.abs(burst.x + 24) < 0.001);
    assert.ok(Math.abs(burst.y - 36) < 0.001);
    const afterWheelBurst = await viewTransform();

    const gesture = (type, scale) => world.evaluate((node, { type, scale }) => {
      const event = new MouseEvent(type, {
        bubbles: true, cancelable: true, clientX: 139, clientY: 181
      });
      Object.defineProperty(event, "scale", { value: scale });
      return node.dispatchEvent(event);
    }, { type, scale });
    const bounds = await page.locator("#board").boundingBox();
    const anchorX = 139 - bounds.x;
    const anchorY = 181 - bounds.y;
    assert.equal(await gesture("gesturestart", 1), false);
    assert.equal(await gesture("gesturechange", 1.25), false);
    const afterPinchOut = await viewTransform();
    assert.ok(Math.abs(afterPinchOut.zoom - afterWheelBurst.zoom * 1.25) < 0.00001);
    assert.ok(Math.abs(afterPinchOut.x - (anchorX + (afterWheelBurst.x - anchorX) * 1.25)) < 0.001);
    const expectedPinchY = anchorY + (afterWheelBurst.y - anchorY) * 1.25;
    assert.ok(Math.abs(afterPinchOut.y - expectedPinchY) < 0.002,
      `捏合后的 Y 坐标应为 ${expectedPinchY}，实际为 ${afterPinchOut.y}`);
    await wheel({ deltaY: -80, ctrlKey: true });
    assert.deepEqual(await viewTransform(), afterPinchOut);
    assert.equal(await gesture("gesturechange", 0.8), false);
    assert.ok(Math.abs((await viewTransform()).zoom - afterWheelBurst.zoom * 0.8) < 0.00001);
    assert.equal(await gesture("gestureend", 0.75), false);
    const afterPinchEnd = await viewTransform();
    assert.ok(Math.abs(afterPinchEnd.zoom - afterWheelBurst.zoom * 0.75) < 0.00001);
    await wheel({ deltaY: -80, ctrlKey: true });
    assert.ok((await viewTransform()).zoom > afterPinchEnd.zoom);

    const beforeReload = await canvasTransform();
    const zoomBeforeReload = await page.locator("#zoom-reset").textContent();
    await page.reload();
    assert.equal(await canvasTransform(), beforeReload);
    assert.equal(await page.locator("#zoom-reset").textContent(), zoomBeforeReload);

    await board.press("0");
    console.log("通过：缩放、画布平移、刷新恢复、滚轮组合键和触控板手势");

    async function download(option) {
      await page.getByRole("button", { name: "导出导图" }).click();
      const pending = page.waitForEvent("download");
      await page.getByRole("button", { name: option }).click();
      const file = await pending;
      return fs.readFile(await file.path());
    }
    const json = await download("JSON 源文件");
    assert.equal(JSON.parse(json).title, "备注验收图");
    assert.equal(JSON.parse(json).lineStyle, "straight");
    assert.equal(JSON.parse(json).root.children[0].lineStyle, undefined);
    const png = await download("PNG 图片");
    assert.equal(png.subarray(0, 8).toString("hex"), "89504e470d0a1a0a");
    assert.ok(png.readUInt32BE(16) > 500);
    assert.ok(png.readUInt32BE(20) > 300);
    await settingsTrigger.click();
    await lineCategory.click();
    await page.getByRole("button", { name: "弧形", exact: true }).click();
    await page.getByRole("button", { name: "关闭导图设置" }).click();
    assert.notDeepEqual(await download("PNG 图片"), png);

    await createBlankFromEditor(page);
    await waitCount(1);
    assert.equal(await count(), 1);
    await page.reload();
    assert.equal(await count(), 1);
    await page.getByRole("button", { name: "打开我的导图" }).click();
    await page.getByRole("button", { name: "回归验收", exact: true }).click();
    await waitCount(17);
    assert.equal(await count(), 17);
    await createBlankFromEditor(page);
    await waitCount(1);
    const upload = page.locator("#file-input");
    await upload.setInputFiles({ name: "invalid.json", mimeType: "application/json", buffer: Buffer.from("{") });
    await page.getByText("JSON 格式错误，导图未导入。").waitFor();
    assert.equal(await count(), 1);
    await upload.setInputFiles({ name: "valid.json", mimeType: "application/json", buffer: json });
    await page.getByText("已导入导图。").waitFor();
    assert.equal(await count(), 17);
    await settingsTrigger.click();
    await lineCategory.click();
    assert.equal(await straight.getAttribute("aria-pressed"), "true");
    await page.getByRole("button", { name: "关闭导图设置" }).click();
    console.log("通过：JSON 与 PNG 导出、多导图保存、导入往返及异常文件保护");

    await createBlankFromEditor(page);
    await waitCount(1);
    const canvas = await page.locator("#board").boundingBox();
    async function addFreeAt(x, y, name) {
      await page.mouse.click(canvas.x + x, canvas.y + y, { button: "right" });
      await page.locator("#context-free").click();
      await editor.fill(name);
      await editor.press("Enter");
    }
    await addFreeAt(285, 180, "自由主题甲");
    await addFreeAt(580, 180, "自由主题乙");
    const first = topic("自由主题甲");
    const second = topic("自由主题乙");
    assert.equal(await count(), 3);
    assert.equal(await connectionLines.count(), 0);
    await first.click();
    await page.getByRole("button", { name: "添加子主题" }).click();
    await editor.fill("自由节点的分支");
    await editor.press("Enter");
    assert.equal(await connectionLines.count(), 1);
    await first.click();
    await second.click({ modifiers: ["Shift"] });
    assert.equal(await page.locator(".topic.selected").count(), 2);

    const beforeFirst = await first.boundingBox();
    const beforeSecond = await second.boundingBox();
    await page.mouse.move(beforeFirst.x + beforeFirst.width / 2, beforeFirst.y + beforeFirst.height / 2);
    await page.mouse.down();
    await page.mouse.move(beforeFirst.x + beforeFirst.width / 2 + 30, beforeFirst.y + beforeFirst.height / 2 + 48, { steps: 4 });
    await page.mouse.up();
    const afterFirst = await first.boundingBox();
    const afterSecond = await second.boundingBox();
    assert.ok(Math.abs(afterFirst.x - beforeFirst.x - 30) < 1);
    assert.ok(Math.abs(afterSecond.y - beforeSecond.y - 48) < 1);
    await page.getByRole("button", { name: "撤销", exact: true }).click();
    assert.ok(Math.abs((await first.boundingBox()).x - beforeFirst.x) < 1);
    await page.getByRole("button", { name: "重做", exact: true }).click();
    assert.ok(Math.abs((await second.boundingBox()).y - afterSecond.y) < 1);
    console.log("通过：自由节点右键创建、附加分支、多选拖动与移动历史");

    const firstBox = await first.boundingBox();
    const secondBox = await second.boundingBox();
    const selectionOutline = (node) => node.evaluate((element) => getComputedStyle(element).outlineWidth);
    await topic("中心主题").click();
    assert.equal(await first.getAttribute("aria-pressed"), "false");
    await first.click({ button: "right" });
    assert.ok(await page.locator("#context-actions").isVisible());
    assert.equal(await first.getAttribute("aria-pressed"), "true");
    await page.mouse.move(firstBox.x - 12, firstBox.y - 10);
    assert.equal(await selectionOutline(first), "2px");
    await page.keyboard.press("Escape");

    await page.mouse.down({ button: "right" });
    await page.mouse.move(secondBox.x + secondBox.width + 12, secondBox.y + secondBox.height + 10, { steps: 6 });
    await page.mouse.up({ button: "right" });
    assert.equal(await first.getAttribute("aria-pressed"), "true");
    assert.equal(await second.getAttribute("aria-pressed"), "true");
    assert.equal(await selectionOutline(first), "2px");
    assert.equal(await selectionOutline(second), "2px");
    assert.equal(await topic("中心主题").getAttribute("aria-pressed"), "false");
    assert.ok(!(await page.locator("#context-actions").isVisible()));
    const selectedNodes = () => page.locator('.topic[aria-pressed="true"]').evaluateAll(
      (nodes) => nodes.map((node) => node.dataset.id).sort()
    );
    const beforeSelectionReload = await selectedNodes();
    const viewBeforeSelectionReload = await canvasTransform();
    await page.reload();
    assert.deepEqual(await selectedNodes(), beforeSelectionReload);
    assert.equal(await canvasTransform(), viewBeforeSelectionReload);
    assert.equal(await selectionOutline(first), "2px");
    assert.equal(await selectionOutline(second), "2px");
    await first.click({ button: "right" });
    assert.equal(await page.getByRole("button", { name: "批量修改颜色", exact: true }).count(), 0);
    assert.equal(await page.locator("#context-color").count(), 0);
    await page.getByRole("button", { name: "删除选中主题" }).click();
    assert.equal(await count(), 1);
    await page.getByRole("button", { name: "撤销", exact: true }).click();
    assert.equal(await count(), 4);

    await page.locator("#board").press("Backspace");
    assert.equal(await count(), 1);
    await page.getByRole("button", { name: "撤销", exact: true }).click();
    assert.equal(await count(), 4);

    const exportedFree = await download("JSON 源文件");
    const freeDocument = JSON.parse(exportedFree);
    assert.equal(freeDocument.free.length, 2);
    assert.equal(freeDocument.free[0].node.color, 2);
    await page.reload();
    assert.equal(await count(), 4);
    assert.equal(await page.locator(".topic[data-free]").count(), 2);
    await upload.setInputFiles({ name: "free.json", mimeType: "application/json", buffer: exportedFree });
    await page.getByText("已导入导图。").waitFor();
    assert.equal(await count(), 4);
    console.log("通过：右键框选、刷新恢复选中节点、删除、撤销及自由节点 JSON 往返");

    const modifier = process.platform === "darwin" ? "Meta" : "Control";
    await board.press(`${modifier}+a`);
    assert.deepEqual(await selectedNodes(), await page.locator(".topic").evaluateAll(
      (nodes) => nodes.map((node) => node.dataset.id).sort()
    ));
    assert.equal(await topic("中心主题").getAttribute("aria-pressed"), "true");
    assert.equal(await page.locator('.topic[data-free][aria-pressed="true"]').count(), 2);
    await board.press("Backspace");
    assert.equal(await count(), 1);
    await page.getByRole("button", { name: "撤销", exact: true }).click();
    assert.equal(await count(), 4);
    console.log("通过：快捷键全选中心主题、子主题和自由节点，可批量操作");

    await topic("自由主题甲").click();
    await topic("自由主题乙").click({ modifiers: ["Shift"] });
    await page.keyboard.press(`${modifier}+c`);
    await page.getByText("已复制 2 个分支。").waitFor();
    await createBlankFromEditor(page);
    await waitCount(1);
    await page.keyboard.press(`${modifier}+v`);
    await page.getByText("已粘贴 2 个分支。").waitFor();
    assert.equal(await count(), 4);
    assert.equal(await page.locator(".topic[data-free]").count(), 2);
    const pastedFree = JSON.parse(await download("JSON 源文件")).free;
    assert.notEqual(pastedFree[0].node.id, freeDocument.free[0].node.id);
    const offset = (free, axis) => free[1][axis] - free[0][axis];
    assert.ok(Math.abs(offset(pastedFree, "x") - offset(freeDocument.free, "x")) < .01);
    assert.equal(pastedFree[0].node.children[0].text, "自由节点的分支");

    await page.getByRole("button", { name: "打开我的导图" }).click();
    await page.getByRole("button", { name: "回归验收", exact: true }).last().click();
    await page.waitForFunction(() => document.querySelector('input[aria-label="导图名称"]').value === "回归验收");
    await board.press("0");
    await topic("督办立项").click();
    await topic("起草督办事项").click({ modifiers: ["Shift"] });
    await topic("承办与审核").click({ modifiers: ["Shift"] });
    await page.keyboard.press(`${modifier}+c`);
    await page.getByText("已复制 2 个分支。").waitFor();
    await createBlankFromEditor(page);
    await waitCount(1);
    await page.keyboard.press(`${modifier}+v`);
    await page.getByText("已粘贴 2 个分支。").waitFor();
    assert.equal(await count(), 7);
    assert.equal(await topic("起草督办事项").count(), 1);
    assert.equal(await connectionLines.count(), 6);
    await page.getByRole("button", { name: "撤销", exact: true }).click();
    assert.equal(await count(), 1);
    await page.getByRole("button", { name: "重做", exact: true }).click();
    assert.equal(await count(), 7);
    const pasted = JSON.parse(await download("JSON 源文件"));
    assert.deepEqual(pasted.root.children.map((node) => node.text), ["督办立项", "承办与审核"]);
    assert.notEqual(pasted.root.children[0].id, JSON.parse(json).root.children[0].id);

    await topic("督办立项").click();
    await page.keyboard.press(`${modifier}+c`);
    await topic("承办与审核").click();
    await page.keyboard.press(`${modifier}+v`);
    assert.equal(await count(), 10);
    const singlePaste = JSON.parse(await download("JSON 源文件"));
    assert.equal(singlePaste.root.children[1].children.at(-1).text, "督办立项");

    await topic("中心主题").dblclick();
    await editor.fill("保留文字复制");
    await editor.press(`${modifier}+a`);
    assert.equal((await selectedNodes()).length, 1);
    await editor.press(`${modifier}+c`);
    await editor.fill("");
    await editor.press(`${modifier}+v`);
    assert.equal(await editor.inputValue(), "保留文字复制");
    assert.equal(await count(), 10);
    await editor.press("Escape");
    console.log("通过：系统剪贴板复制单选和多选、保留子树、跨文档粘贴、撤销及文字复制粘贴");

    await topic("承办与审核").click();
    const header = page.locator("#open-library");
    await header.focus();
    await header.dispatchEvent("keydown", { key: "c", ctrlKey: true });
    await header.dispatchEvent("keyup", { key: "c", ctrlKey: true });
    await header.dispatchEvent("keydown", { key: "v", ctrlKey: true });
    assert.equal(await count(), 16);
    const adjacent = JSON.parse(await download("JSON 源文件"));
    assert.deepEqual(adjacent.root.children.map((node) => node.text), ["督办立项", "承办与审核", "承办与审核"]);
    await page.getByRole("button", { name: "撤销", exact: true }).click();
    assert.equal(await count(), 10);
    console.log("通过：非画布焦点和无系统剪贴板事件时，复制并直接粘贴为同级分支");

    await upload.setInputFiles({ name: "move.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(pasted)) });
    await page.getByText("已导入导图。").waitFor();
    await topic("中心主题").click();
    await page.getByRole("button", { name: "添加子主题" }).click();
    await editor.fill("移动目的");
    await editor.press("Enter");
    await topic("督办立项").click();
    await topic("起草督办事项").click({ modifiers: ["Shift"] });
    await topic("承办与审核").click({ modifiers: ["Shift"] });
    await page.keyboard.press(`${modifier}+x`);
    await page.getByText("已剪切 2 个分支。").waitFor();
    assert.equal(await count(), 2);
    await page.getByRole("button", { name: "撤销", exact: true }).click();
    assert.equal(await count(), 8);
    await page.getByRole("button", { name: "重做", exact: true }).click();
    assert.equal(await count(), 2);
    await page.reload();
    await topic("移动目的").click();
    await page.keyboard.press(`${modifier}+v`);
    await page.getByText("已粘贴 2 个分支。").waitFor();
    assert.equal(await count(), 8);
    const moved = JSON.parse(await download("JSON 源文件"));
    assert.deepEqual(moved.root.children[0].children, pasted.root.children);
    assert.equal(await topic("起草督办事项").count(), 1);
    await page.getByRole("button", { name: "撤销", exact: true }).click();
    assert.equal(await count(), 2);
    await page.getByRole("button", { name: "重做", exact: true }).click();
    assert.equal(await count(), 8);
    await topic("中心主题").click();
    await page.keyboard.press(`${modifier}+x`);
    await page.getByText("中心主题不能剪切。").waitFor();
    assert.equal(await count(), 8);
    console.log("通过：多节点剪切、整棵子树移动、刷新恢复剪贴板、撤销和中心主题保护");

    await page.mouse.click(210, 380, { button: "right" });
    await page.locator("#context-free").click();
    await editor.fill("菜单自由节点");
    await editor.press("Enter");
    const floating = topic("菜单自由节点");
    const floatingId = await floating.getAttribute("data-id");
    await floating.click({ button: "right" });
    await page.locator("#context-copy").click();
    await page.mouse.click(210, 280, { button: "right" });
    await page.locator("#context-paste").click();
    assert.equal(await floating.count(), 2);
    const duplicate = page.locator('.topic[data-free][aria-pressed="true"]');
    assert.notEqual(await duplicate.getAttribute("data-id"), floatingId);
    const original = page.locator(`.topic[data-id="${floatingId}"]`);
    await original.click({ button: "right" });
    await page.locator("#context-cut").click();
    assert.equal(await floating.count(), 1);
    await page.mouse.click(245, 480, { button: "right" });
    await page.locator("#context-paste").click();
    assert.equal(await floating.count(), 2);
    assert.ok(Math.abs((await original.boundingBox()).y + (await original.boundingBox()).height / 2 - 480) < 2);
    await original.dblclick();
    await editor.fill("测试文字剪切");
    await editor.press(`${modifier}+a`);
    await editor.press(`${modifier}+x`);
    assert.equal(await editor.inputValue(), "");
    await editor.press(`${modifier}+v`);
    assert.equal(await editor.inputValue(), "测试文字剪切");
    await editor.press("Escape");
    assert.equal(await floating.count(), 2);
    console.log("通过：右键复制、剪切、定位粘贴，以及输入框的原生文字剪切");

    await upload.setInputFiles({ name: "reparent.json", mimeType: "application/json", buffer: json });
    await page.getByText("已导入导图。").waitFor();
    const branch = topic("督办监控");
    const destination = topic("承办与审核");
    const descendant = topic("部门任务库");
    async function moveToTopic(source, target, vertical = .5, offset = 0) {
      const from = await source.boundingBox();
      const to = await target.boundingBox();
      await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
      await page.mouse.down();
      const point = { x: to.x + to.width / 2, y: to.y + to.height * vertical + offset };
      await page.mouse.move(point.x, point.y, { steps: 8 });
      return point;
    }
    const waitForDropMotion = () => page.locator("#board[data-drop-motion]").waitFor({ state: "detached" });
    const canvasLayout = () => page.locator("#world").evaluate((world) => ({
      transform: world.style.transform,
      topics: Array.from(world.querySelectorAll(".topic"), (node) =>
        [node.style.left, node.style.top, node.style.translate, getComputedStyle(node).visibility]),
      paths: Array.from(world.querySelectorAll("#connections path, #annotations path"), (path) => path.getAttribute("d")),
    }));

    const originalOrder = JSON.parse(json).root.children.map((node) => node.text);
    const originalSubtree = JSON.parse(json).root.children.find((node) => node.text === "督办监控");
    const firstSibling = topic("督办立项");
    const secondSibling = topic("任务分办与异议处理");
    const originalLayout = await canvasLayout();
    const dropCue = page.locator("#drop-cue");
    const beforePoint = await moveToTopic(branch, firstSibling, .12);
    assert.equal(await firstSibling.getAttribute("data-drop-side"), "before");
    assert.equal(await page.locator(".drop-target").count(), 0);
    await page.waitForTimeout(240);
    assert.deepEqual(await canvasLayout(), originalLayout);
    assert.ok(await page.locator("#drag-preview").isVisible());
    assert.equal(await page.locator("#drag-preview").textContent(), "督办监控");
    assert.equal(await page.locator("#drag-preview").evaluate((node) => getComputedStyle(node).backgroundColor),
      await branch.evaluate((node) => getComputedStyle(node).backgroundColor));
    assert.ok(await dropCue.isVisible());
    assert.ok(await dropCue.locator("path").evaluate((path) => path.getTotalLength() > 0));
    assert.ok(await dropCue.locator("rect").isVisible());
    await page.mouse.move(beforePoint.x + 1, beforePoint.y);
    assert.deepEqual(await canvasLayout(), originalLayout);
    await page.mouse.up();
    await waitForDropMotion();
    assert.notDeepEqual(await canvasLayout(), originalLayout);
    const orderBeforeFirst = JSON.parse(await download("JSON 源文件")).root.children;
    assert.equal(orderBeforeFirst[0].text, "督办监控");
    assert.deepEqual(orderBeforeFirst[0], originalSubtree);
    assert.equal(await page.locator("[data-drop-side]").count(), 0);
    assert.ok(await dropCue.isHidden());

    await moveToTopic(branch, secondSibling, .88);
    assert.equal(await secondSibling.getAttribute("data-drop-side"), "after");
    await page.mouse.up();
    const orderAfterSecond = JSON.parse(await download("JSON 源文件")).root.children;
    assert.deepEqual(orderAfterSecond.slice(0, 4).map((node) => node.text),
      ["督办立项", "任务分办与异议处理", "督办监控", "承办与审核"]);
    assert.deepEqual(orderAfterSecond[2], originalSubtree);
    await page.getByRole("button", { name: "撤销", exact: true }).click();
    assert.deepEqual(JSON.parse(await download("JSON 源文件")).root.children, orderBeforeFirst);
    await page.getByRole("button", { name: "重做", exact: true }).click();
    await page.reload();
    assert.deepEqual(JSON.parse(await download("JSON 源文件")).root.children, orderAfterSecond);

    await settingsTrigger.click();
    await page.getByRole("button", { name: "布局", exact: true }).click();
    await settingsLayout.selectOption("balanced");
    await page.getByRole("button", { name: "关闭导图设置" }).click();
    await moveToTopic(branch, firstSibling, .12);
    assert.equal(await firstSibling.getAttribute("data-drop-side"), "before");
    await page.mouse.up();
    await waitForDropMotion();
    const balancedOrder = JSON.parse(await download("JSON 源文件")).root.children;
    assert.equal(balancedOrder[0].id, originalSubtree.id);
    assert.equal(balancedOrder[0].side, balancedOrder[1].side);
    assert.ok((await branch.boundingBox()).x > (await topic("文公系统").boundingBox()).x);
    console.log("通过：同级上下插入、靠近边缘的空隙、两侧排序、分支保留、历史和刷新恢复");

    await upload.setInputFiles({ name: "reparent.json", mimeType: "application/json", buffer: json });
    await page.getByText("已导入导图。").waitFor();
    assert.deepEqual(JSON.parse(await download("JSON 源文件")).root.children.map((node) => node.text), originalOrder);
    const childOriginal = await canvasLayout();

    await moveToTopic(branch, descendant);
    assert.ok(await page.locator("#drag-preview").isVisible());
    assert.ok(await branch.isVisible());
    assert.equal(await page.locator(".drop-target").count(), 0);
    assert.ok(await dropCue.isHidden());
    assert.deepEqual(await canvasLayout(), childOriginal);
    await page.mouse.up();
    assert.ok(!(await page.locator("#drag-preview").isVisible()));
    assert.deepEqual(JSON.parse(await download("JSON 源文件")), JSON.parse(json));

    const draggedBox = await branch.boundingBox();
    const targetBox = await destination.boundingBox();
    const childPoint = { x: targetBox.x - draggedBox.width / 2 + 4, y: targetBox.y + targetBox.height / 2 };
    assert.ok(await page.evaluate(({ x, y }) => !document.elementFromPoint(x, y).closest(".topic"), childPoint));
    await page.mouse.move(draggedBox.x + draggedBox.width / 2, draggedBox.y + draggedBox.height / 2);
    await page.mouse.down();
    await page.mouse.move(childPoint.x, childPoint.y, { steps: 8 });
    assert.equal(await destination.evaluate((node) => node.classList.contains("drop-target")), true);
    assert.ok(await dropCue.isVisible());
    assert.ok(await dropCue.locator("path").evaluate((path) => path.getTotalLength() > 0));
    const childMarker = dropCue.locator("rect");
    assert.ok(await childMarker.isVisible());
    const marker = await childMarker.evaluate((node) => {
      const { width, height } = node.getBBox();
      const scale = node.getScreenCTM().a;
      return { width: width * scale, height: height * scale };
    });
    assert.ok(Math.abs(marker.width - 38) < .1 && Math.abs(marker.height - 17) < .1);
    assert.deepEqual(await childMarker.evaluate((node) => {
      const style = getComputedStyle(node);
      return [style.fill, style.strokeDasharray, getComputedStyle(node.previousElementSibling).stroke];
    }), ["rgb(255, 155, 91)", "none", "rgb(255, 155, 91)"]);
    assert.deepEqual(await branch.boundingBox(), draggedBox);
    assert.deepEqual(await canvasLayout(), childOriginal);
    await page.mouse.move(60, 160);
    assert.equal(await page.locator(".drop-target").count(), 0);
    assert.ok(await dropCue.isHidden());
    assert.deepEqual(await canvasLayout(), childOriginal);
    await page.mouse.move(childPoint.x, childPoint.y);
    assert.ok(await destination.evaluate((node) => node.classList.contains("drop-target")));
    await page.keyboard.press("Escape");
    assert.deepEqual(await canvasLayout(), childOriginal);
    await page.mouse.up();
    assert.equal(await page.locator(".drop-target").count(), 0);
    assert.deepEqual(JSON.parse(await download("JSON 源文件")), JSON.parse(json));

    await destination.click({ button: "right" });
    await page.getByRole("button", { name: "折叠分支", exact: true }).click();
    assert.ok(await topic("待办事项").isHidden());
    const collapsedLayout = await canvasLayout();
    await moveToTopic(branch, destination);
    assert.equal(await destination.evaluate((node) => node.classList.contains("drop-target")), true);
    assert.deepEqual(await canvasLayout(), collapsedLayout);
    assert.ok(await topic("待办事项").isHidden());
    await page.mouse.up();
    await waitForDropMotion();
    assert.notDeepEqual(await canvasLayout(), collapsedLayout);
    assert.ok(await topic("待办事项").isVisible());
    assert.ok(!(await page.locator("#drag-preview").isVisible()));
    assert.equal(await page.locator(".drop-target").count(), 0);
    const branchDocumentBefore = JSON.parse(json);
    const originalBranch = branchDocumentBefore.root.children.find((node) => node.text === "督办监控");
    const movedBranchDoc = JSON.parse(await download("JSON 源文件"));
    assert.ok(!movedBranchDoc.root.children.some((node) => node.id === originalBranch.id));
    const newParent = movedBranchDoc.root.children.find((node) => node.text === "承办与审核");
    assert.deepEqual(newParent.children.at(-1), originalBranch);
    assert.equal(await count(), 17);

    await page.getByRole("button", { name: "撤销", exact: true }).click();
    assert.deepEqual(JSON.parse(await download("JSON 源文件")), branchDocumentBefore);
    await page.getByRole("button", { name: "重做", exact: true }).click();
    await page.reload();
    assert.deepEqual(JSON.parse(await download("JSON 源文件")), movedBranchDoc);
    console.log("通过：普通分支拖拽、高亮提示、阻止循环、Esc 取消、整棵子树移动、历史和刷新恢复");

    await board.press("0");
    const originalBranchBox = await branch.boundingBox();
    const originalChildBox = await descendant.boundingBox();
    const originalSiblingBox = await firstSibling.boundingBox();
    const originalBranchPath = await page.locator(`.connection[data-id="${originalBranch.id}"] path`).getAttribute("d");
    const blankDrop = await board.evaluate((canvas) => {
      const { left, top, height } = canvas.getBoundingClientRect();
      const x = left + 60;
      for (const fraction of [.5, .25, .75]) {
        const y = top + height * fraction;
        if (document.elementFromPoint(x, y) === canvas) return { x, y };
      }
      return null;
    });
    assert.ok(blankDrop);
    const undoDrag = page.getByRole("button", { name: "撤销", exact: true });
    assert.ok(await undoDrag.isDisabled());
    await moveToTopic(branch, firstSibling, .12);
    assert.ok(await dropCue.isVisible());
    assert.equal(await page.locator(".drop-parent").count(), 1);
    await page.mouse.move(blankDrop.x, blankDrop.y, { steps: 8 });
    const previewBox = await page.locator("#drag-preview").boundingBox();
    assert.ok(Math.abs(previewBox.width - originalBranchBox.width) < 1);
    assert.ok(Math.abs(previewBox.x + previewBox.width / 2 - blankDrop.x) < 1);
    assert.ok(Math.abs(previewBox.y + previewBox.height / 2 - blankDrop.y) < 1);
    assert.deepEqual(await branch.boundingBox(), originalBranchBox);
    assert.equal(await page.locator("#drag-preview").textContent(), "督办监控");
    assert.ok(await dropCue.isHidden());
    assert.equal(await page.locator(".drop-parent, .drop-target, dialog[open]").count(), 0);
    await page.mouse.up();
    assert.ok(await page.locator("#drag-preview").isHidden());
    assert.deepEqual(await branch.boundingBox(), originalBranchBox);
    assert.deepEqual(await descendant.boundingBox(), originalChildBox);
    assert.deepEqual(await firstSibling.boundingBox(), originalSiblingBox);
    assert.equal(await page.locator(`.connection[data-id="${originalBranch.id}"] path`).getAttribute("d"), originalBranchPath);
    assert.ok(await undoDrag.isDisabled());
    assert.deepEqual(JSON.parse(await download("JSON 源文件")), movedBranchDoc);
    await page.reload();
    assert.deepEqual(JSON.parse(await download("JSON 源文件")), movedBranchDoc);
    console.log("通过：经过有效插入位置后拖到空白松手，提示清除且导图、连线和撤销记录保持原样");

    await board.press("0");
    const rootWidth = () => root.evaluate((node) => node.offsetWidth);
    const startingWidth = await rootWidth();
    const startingPaths = await paths();
    assert.equal(await root.locator(".topic-resize:visible").count(), 0);
    await root.click();
    async function pullBorder(side, delta) {
      const handle = root.locator(`.topic-resize[data-side="${side}"]`);
      assert.equal(await handle.evaluate((node) => getComputedStyle(node).cursor), "ew-resize");
      const { x, y, width, height } = await handle.boundingBox();
      await page.mouse.move(x + width / 2, y + height / 2);
      await page.mouse.down();
      await page.mouse.move(x + width / 2 + delta, y + height / 2, { steps: 5 });
    }
    await pullBorder("right", 65);
    const resizedWidth = await rootWidth();
    assert.ok(resizedWidth > startingWidth);
    assert.notDeepEqual(await paths(), startingPaths);
    assert.equal(await root.evaluate((node) => node.firstElementChild.offsetLeft), 22);
    assert.ok(await root.evaluate(sideGapDifference) > 1);
    await page.mouse.up();
    const resizedMap = await download("JSON 源文件");
    assert.equal(JSON.parse(resizedMap).root.width, resizedWidth);
    await pullBorder("left", -45);
    assert.ok(await rootWidth() > resizedWidth);
    await page.keyboard.press("Escape");
    await page.mouse.up();
    assert.equal(await rootWidth(), resizedWidth);
    await page.getByRole("button", { name: "撤销", exact: true }).click();
    assert.equal(await rootWidth(), startingWidth);
    assert.deepEqual(await paths(), startingPaths);
    await page.getByRole("button", { name: "重做", exact: true }).click();
    await page.reload();
    assert.equal(await rootWidth(), resizedWidth);
    await upload.setInputFiles({ name: "resized.json", mimeType: "application/json", buffer: resizedMap });
    await page.getByText("已导入导图。").waitFor();
    assert.equal(await rootWidth(), resizedWidth);
    console.log("通过：选中边框拉伸、实时重排、取消、撤销重做、刷新和导入恢复");

    const restoreWidth = page.getByRole("button", { name: "恢复自动宽度", exact: true });
    await root.click({ button: "right" });
    await restoreWidth.click();
    assert.equal(await rootWidth(), startingWidth);
    assert.equal(await root.evaluate((node) => getComputedStyle(node).textAlign), "left");
    assert.ok(await root.evaluate(sideGapDifference) < 0.1);
    await page.getByRole("button", { name: "撤销", exact: true }).click();
    assert.equal(await rootWidth(), resizedWidth);
    await page.getByRole("button", { name: "重做", exact: true }).click();
    await page.reload();
    assert.equal(await rootWidth(), startingWidth);
    assert.equal(JSON.parse(await download("JSON 源文件")).root.width, undefined);
    await root.click({ button: "right" });
    assert.ok(!(await restoreWidth.isVisible()));
    await page.keyboard.press("Escape");
    console.log("通过：右键恢复自动宽度、左对齐与等距留白、撤销重做及刷新恢复");

    await board.press("0");
    await board.press(`${modifier}+a`);
    const topicWidths = () => page.locator(".topic").evaluateAll((nodes) => nodes.map((node) => node.offsetWidth));
    const startingWidths = await topicWidths();
    assert.ok(new Set(startingWidths).size > 1);
    assert.equal((await selectedNodes()).length, startingWidths.length);
    await pullBorder("right", 50);
    const resizedWidths = await topicWidths();
    const widthChange = resizedWidths[0] - startingWidths[0];
    assert.ok(widthChange > 0);
    assert.deepEqual(resizedWidths, startingWidths.map((width) => width + widthChange));
    await page.mouse.up();
    assert.equal((await selectedNodes()).length, startingWidths.length);
    await pullBorder("left", -30);
    assert.ok((await topicWidths()).every((width, index) => width > resizedWidths[index]));
    await page.keyboard.press("Escape");
    await page.mouse.up();
    assert.deepEqual(await topicWidths(), resizedWidths);
    await page.getByRole("button", { name: "撤销", exact: true }).click();
    assert.deepEqual(await topicWidths(), startingWidths);
    await page.getByRole("button", { name: "重做", exact: true }).click();
    await page.reload();
    assert.deepEqual(await topicWidths(), resizedWidths);
    await root.click({ button: "right" });
    await restoreWidth.click();
    assert.equal(await page.locator(".topic[data-custom-width]").count(), 0);
    assert.deepEqual(await topicWidths(), startingWidths);
    console.log("通过：全选后同步拉伸不同宽度的节点，一次取消、撤销或重做整组调整");

    const beforeTheme = JSON.parse(await download("JSON 源文件"));
    const themeCategory = page.getByRole("button", { name: "主题", exact: true });
    const themeButton = (name) => page.getByRole("group", { name: "导图主题" }).getByRole("button", { name, exact: true });
    const background = () => board.evaluate((node) => getComputedStyle(node).backgroundColor);
    const originalBackground = await background();
    const originalPaths = await paths();
    const rootFill = () => root.evaluate((node) => getComputedStyle(node).backgroundColor);
    const strokes = () => connectionLines.evaluateAll((nodes) => nodes.map((node) => node.getAttribute("stroke")));
    const initialThemeStroke = await strokes();
    const initialThemeFill = await rootFill();
    await settingsTrigger.click();
    await themeCategory.click();
    assert.equal(await themeButton("经典夜色").getAttribute("aria-pressed"), "true");
    const backgrounds = new Set([originalBackground]);
    const themes = [
      ["暖黄方格", "outline"], ["暗夜粉彩", "underline"], ["清新绿意", "plain"],
      ["晴蓝描边", "outline"], ["深空渐变", "flat"], ["政务汇报", "card"],
    ];
    const themeGroup = page.getByRole("group", { name: "导图主题" });
    assert.equal(await themeGroup.getByRole("button").count(), themes.length + 1);
    const detail = board.locator(".topic[data-level='2']").first();
    async function downloadThemeSvg() {
      const svg = (await download("SVG 矢量图")).toString("utf8");
      await settingsTrigger.click();
      return svg;
    }
    for (const [name, shape] of themes) {
      await themeButton(name).click();
      assert.equal(await themeButton(name).getAttribute("aria-pressed"), "true");
      backgrounds.add(await background());
      assert.notEqual(await rootFill(), initialThemeFill);
      assert.notDeepEqual(await strokes(), initialThemeStroke);
      assert.equal(await detail.getAttribute("data-shape"), shape);
      assert.equal(await board.evaluate((node) => node.classList.contains("square-grid")), name === "暖黄方格");
      const gradient = await board.evaluate((node) => getComputedStyle(node).backgroundImage);
      assert.equal(gradient.startsWith("linear-gradient"), name === "深空渐变");
      if (shape === "underline") {
        assert.notDeepEqual(await paths(), originalPaths);
        const underline = await detail.evaluate((node) => getComputedStyle(node).borderBottomColor);
        const svg = await downloadThemeSvg();
        assert.ok(svg.includes(`stroke="${underline}"`));
      } else {
        assert.deepEqual(await paths(), originalPaths);
      }
      if (name === "暖黄方格") {
        assert.match(await downloadThemeSvg(), /fill="url\(#map-export-grid\)"/);
      }
      if (name === "深空渐变") {
        assert.match(await downloadThemeSvg(), /fill="url\(#map-export-gradient\)"/);
        await page.locator("#appearance-background").fill("#224466");
        assert.equal(await board.evaluate((node) => getComputedStyle(node).backgroundImage), "none");
        await page.getByRole("button", { name: "用主题色" }).click();
        assert.equal(await board.evaluate((node) => getComputedStyle(node).backgroundImage), gradient);
      }
    }
    assert.equal(backgrounds.size, themes.length + 1);
    const briefingBackground = await background();
    await page.getByRole("button", { name: "关闭导图设置" }).click();
    await page.getByRole("button", { name: "撤销", exact: true }).click();
    assert.notEqual(await background(), briefingBackground);
    await page.getByRole("button", { name: "重做", exact: true }).click();
    await page.reload();
    assert.equal(await background(), briefingBackground);
    const themedJson = await download("JSON 源文件");
    assert.deepEqual(JSON.parse(themedJson), { ...beforeTheme, theme: "briefing" });
    const themedPng = await download("PNG 图片");
    const pixel = await page.evaluate(async (source) => {
      const image = new Image();
      image.src = source;
      await image.decode();
      const canvas = document.createElement("canvas");
      canvas.width = canvas.height = 1;
      const context = canvas.getContext("2d");
      context.drawImage(image, -8, -8);
      return [...context.getImageData(0, 0, 1, 1).data];
    }, `data:image/png;base64,${themedPng.toString("base64")}`);
    const expectedChannels = briefingBackground.match(/\d+/g).map(Number);
    assert.ok(expectedChannels.every((channel, index) => Math.abs(pixel[index] - channel) <= 1));
    assert.equal(pixel[3], 255);
    await createBlankFromEditor(page);
    await waitCount(1);
    assert.equal(await background(), originalBackground);
    await upload.setInputFiles({ name: "themed.json", mimeType: "application/json", buffer: themedJson });
    await page.getByText("已导入导图。").waitFor();
    assert.equal(await background(), briefingBackground);
    console.log("通过：主题预览、配色切换、撤销重做、每张导图独立保存及 JSON、PNG 导出");

    {
      const tidyCanvas = board;
      const tidyDocument = JSON.parse(json);
      tidyDocument.title = "一键整理测试";
      tidyDocument.layout = "right";
      tidyDocument.relations = [];
      tidyDocument.free = [];
      tidyDocument.root.children = tidyDocument.root.children.slice(0, 2);
      const tidyStrip = (node) => {
        const copy = JSON.parse(JSON.stringify(node));
        const walk = (current) => {
          delete current.offset;
          current.children?.forEach(walk);
        };
        walk(copy);
        return copy;
      };
      const tidyWalk = (node) => [node, ...(node.children ?? []).flatMap(tidyWalk)];
      for (const node of tidyWalk(tidyDocument.root)) delete node.offset;
      tidyDocument.root.children.find(({ text }) => text === "督办立项").offset = { x: -70, y: 70 };
      await upload.setInputFiles({
        name: "tidy.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(tidyDocument)),
      });
      await page.getByText("已导入导图。").waitFor();
      await tidyCanvas.press("0");

      assert.equal(await page.locator("#add-free, #tidy-layout, #delete-node, #open-map-search").count(), 0);
      const tidyButton = page.getByRole("button", { name: "一键整理", exact: true });
      const contextIds = await page.locator("#context-actions > button").evaluateAll(
        (buttons) => buttons.map((button) => button.id)
      );
      assert.equal(contextIds.indexOf("context-tidy"), contextIds.indexOf("context-free") + 1);
      assert.equal(await page.locator("#context-free").textContent(), "自由节点");

      await topic("督办立项").click({ button: "right" });
      assert.ok(await tidyButton.isVisible());
      assert.equal(await tidyButton.locator("svg").count(), 0);
      assert.equal(await tidyButton.locator("kbd").textContent(), "⌘/Ctrl+Shift+U");
      assert.equal(await tidyButton.getAttribute("aria-keyshortcuts"), "Control+Shift+U Meta+Shift+U");
      assert.ok(await page.locator("#context-free").isHidden());
      await page.keyboard.press("Escape");

      const tidyBlankPoint = (fromY, toY, preferX) => tidyCanvas.evaluate((canvas, [fromY, toY, preferX]) => {
        const rect = canvas.getBoundingClientRect();
        let best = null;
        let bestScore = Infinity;
        for (let y = rect.top + rect.height * fromY; y <= rect.top + rect.height * toY; y += 20) {
          for (let x = rect.left + 24; x <= rect.right - 24; x += 20) {
            if (document.elementFromPoint(x, y) !== canvas) continue;
            const score = Math.abs(x - (rect.left + rect.width * preferX))
              + Math.abs(y - (rect.top + rect.height * (fromY + toY) / 2));
            if (score < bestScore) {
              bestScore = score;
              best = { x, y };
            }
          }
        }
        return best;
      }, [fromY, toY, preferX]);
      const tidyWaitToast = async (message) => {
        await page.locator("#toast", { hasText: message }).waitFor();
        assert.equal(await page.locator("#toast").textContent(), message);
      };
      const tidyDragToBlank = async (target, directions) => {
        const box = await target.boundingBox();
        const from = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
        const to = await tidyCanvas.evaluate((canvas, { from, directions }) => {
          for (const [dx, dy] of directions) {
            const x = from.x + dx;
            const y = from.y + dy;
            if (document.elementFromPoint(x, y) === canvas) return { x, y };
          }
          return null;
        }, { from, directions });
        assert.ok(to, "应能找到可拖放的画布空白位置");
        await page.mouse.move(from.x, from.y);
        await page.mouse.down();
        await page.mouse.move(to.x, to.y, { steps: 8 });
        await page.mouse.up();
      };
      const tidyAddFree = async (point, name) => {
        await page.mouse.click(point.x, point.y, { button: "right" });
        await page.locator("#context-free").click();
        await editor.fill(name);
        await editor.press("Enter");
      };

      const lowerPoint = await tidyBlankPoint(.56, .92, .78);
      const upperPoint = await tidyBlankPoint(.06, .42, .18);
      assert.ok(lowerPoint && upperPoint);
      assert.ok(lowerPoint.y > upperPoint.y + 80);
      await tidyAddFree(lowerPoint, "整理自由甲");
      await tidyAddFree(upperPoint, "整理自由乙");
      assert.equal(await page.locator(".topic[data-free]").count(), 2);

      const messyJson = JSON.parse(JSON.stringify(JSON.parse(await download("JSON 源文件"))));
      const messyBranch = messyJson.root.children.find((child) => child.text === "督办立项");
      assert.ok(messyBranch.offset);
      assert.deepEqual(messyJson.free.map(({ node }) => node.text), ["整理自由甲", "整理自由乙"]);

      await topic("督办立项").click({ button: "right" });
      await tidyButton.click();
      await tidyWaitToast("已按规则整理布局。");
      const tidyJson = JSON.parse(await download("JSON 源文件"));
      const tidyOffsets = (node) => [node, ...(node.children ?? []).flatMap(tidyOffsets)].filter((item) => Object.hasOwn(item, "offset"));
      assert.equal(tidyOffsets(tidyJson.root).length, 0);
      tidyJson.free.forEach(({ node }) => assert.equal(tidyOffsets(node).length, 0));
      assert.ok(tidyJson.root.children.every((child) => child.side === "right"));
      const normalizedMessyRoot = tidyStrip(messyJson.root);
      for (const child of normalizedMessyRoot.children) child.side = "right";
      assert.deepEqual(tidyStrip(tidyJson.root), normalizedMessyRoot);
      assert.deepEqual(tidyJson.free.map(({ node }) => node.text), ["整理自由乙", "整理自由甲"]);
      for (const field of ["title", "layout", "lineStyle", "theme", "appearance", "relations"]) {
        assert.deepEqual(tidyJson[field], messyJson[field]);
      }
      const tidyFreeNodes = (document) => Object.fromEntries(
        document.free.map(({ node }) => [node.id, tidyStrip(node)])
      );
      assert.deepEqual(tidyFreeNodes(tidyJson), tidyFreeNodes(messyJson));
      const tidyAligned = async () => {
        const upperBox = await topic("整理自由乙").boundingBox();
        const lowerBox = await topic("整理自由甲").boundingBox();
        assert.ok(Math.abs(upperBox.x - lowerBox.x) < 1);
        assert.ok(upperBox.y + upperBox.height <= lowerBox.y + .5);
        const mainRight = await page.locator(".topic:not([data-free])").evaluateAll(
          (nodes) => Math.max(...nodes.map((node) => node.getBoundingClientRect().right))
        );
        assert.ok(upperBox.x > mainRight + 1);
        return { upperBox, lowerBox };
      };
      await tidyAligned();

      await topic("督办立项").click({ button: "right" });
      await tidyButton.click();
      await tidyWaitToast("当前已是规则布局。");
      assert.deepEqual(JSON.parse(await download("JSON 源文件")), tidyJson);
      await page.getByRole("button", { name: "撤销", exact: true }).click();
      assert.deepEqual(JSON.parse(await download("JSON 源文件")), messyJson);
      await page.getByRole("button", { name: "重做", exact: true }).click();
      assert.deepEqual(JSON.parse(await download("JSON 源文件")), tidyJson);
      await page.reload();
      assert.deepEqual(JSON.parse(await download("JSON 源文件")), tidyJson);
      await tidyAligned();

      await tidyDragToBlank(topic("整理自由甲"), [[70, 90], [100, 70], [-80, 110], [120, 20], [40, 140]]);
      const movedJson = JSON.parse(await download("JSON 源文件"));
      assert.notDeepEqual(movedJson.free, tidyJson.free);
      const contextPoint = await tidyBlankPoint(.04, .96, .5);
      assert.ok(contextPoint);
      await page.mouse.click(contextPoint.x, contextPoint.y, { button: "right" });
      assert.ok(await page.locator("#context-tidy").isVisible());
      assert.equal(await page.locator("#context-actions").getByRole("button", { name: "查找与替换" }).count(), 0);
      await page.keyboard.press(`${shortcutModifier}+Shift+U`);
      assert.ok(await page.locator("#context-actions").isHidden());
      await tidyWaitToast("已按规则整理布局。");
      assert.deepEqual(JSON.parse(await download("JSON 源文件")), tidyJson);
      await tidyAligned();
      await page.getByRole("button", { name: "撤销", exact: true }).click();
      assert.deepEqual(JSON.parse(await download("JSON 源文件")), movedJson);
      await page.getByRole("button", { name: "重做", exact: true }).click();
      assert.deepEqual(JSON.parse(await download("JSON 源文件")), tidyJson);
      console.log("通过：右键菜单和快捷键整理、自由节点列对齐、撤销重做、刷新持久化和重复点击无空历史");
    }

    const mobile = await browser.newPage({ viewport: { width: 375, height: 750 }, isMobile: true, hasTouch: true });
    trackReady(mobile);
    mobile.on("pageerror", (error) => errors.push(error.message));
    await mobile.goto(baseUrl);
    assert.ok(await mobile.locator("#library-home").evaluate((node) => node.scrollWidth <= node.clientWidth));
    const sample = JSON.stringify(example);
    await mobile.locator("#file-input").setInputFiles({ name: "mobile.json", mimeType: "application/json", buffer: Buffer.from(sample) });
    await mobile.waitForFunction(() => document.querySelectorAll(".topic").length === 15);
    await mobile.getByRole("button", { name: "文公系统", exact: true }).waitFor();
    assert.equal(await mobile.locator(".topic").count(), 15);
    assert.ok(await mobile.locator(".canvas-toolbar").evaluate((node) => node.scrollWidth <= node.clientWidth + 1));
    const mobileDocument = await mobile.getByRole("group", { name: "当前导图" }).boundingBox();
    const mobileNodeTools = await mobile.getByRole("group", { name: "节点工具" }).boundingBox();
    const mobileFileTools = await mobile.getByRole("group", { name: "文件操作" }).boundingBox();
    assert.ok(mobileDocument.x + mobileDocument.width < mobileFileTools.x);
    assert.ok(mobileNodeTools.y > mobileFileTools.y + mobileFileTools.height);
    assert.ok(await mobile.getByRole("button", { name: "导出导图" }).isVisible());
    assert.equal(await mobile.locator(".file-actions").getByText("导出", { exact: true }).isVisible(), false);
    for (const name of ["演示", "大纲视图", "概括"]) {
      assert.equal(await mobile.getByRole("button", { name, exact: true }).count(), 0);
    }
    assert.equal(await mobile.locator("#presentation, #outline-view, #inspector").count(), 0);
    await mobile.getByRole("button", { name: "关系线", exact: true }).tap();
    await mobile.getByRole("button", { name: "督办立项", exact: true }).tap();
    await mobile.getByRole("button", { name: "承办与审核", exact: true }).tap();
    assert.equal(await mobile.locator(".map-annotation").count(), 1);
    assert.equal(await mobile.locator("#relation-settings").isVisible(), false);
    const linePoint = await mobile.locator(".annotation-hit").evaluate((path) => {
      const point = path.getPointAtLength(path.getTotalLength() / 2).matrixTransform(path.getScreenCTM());
      return { x: point.x, y: point.y };
    });
    await mobile.touchscreen.tap(linePoint.x, linePoint.y);
    assert.ok(await mobile.getByRole("region", { name: "编辑关系线" }).isVisible());
    assert.equal(await mobile.locator("dialog[open]").count(), 0);
    await mobile.getByRole("button", { name: "关闭关系线设置" }).tap();
    await mobile.getByRole("button", { name: "撤销", exact: true }).tap();
    await mobile.getByRole("button", { name: "导图设置", exact: true }).tap();
    await mobile.getByRole("button", { name: "连线样式", exact: true }).tap();
    const mobileStyle = mobile.getByRole("button", { name: "扇形曲线", exact: true });
    await mobileStyle.tap();
    assert.equal(await mobileStyle.getAttribute("aria-pressed"), "true");
    await mobile.getByRole("button", { name: "关闭导图设置" }).tap();
    const mobileRoot = mobile.getByRole("button", { name: "文公系统", exact: true });
    const mobileRootBox = await mobileRoot.boundingBox();
    const touchSession = await mobile.context().newCDPSession(mobile);
    await touchSession.send("Input.dispatchTouchEvent", {
      type: "touchStart",
      touchPoints: [{ x: mobileRootBox.x + mobileRootBox.width / 2, y: mobileRootBox.y + mobileRootBox.height / 2 }],
    });
    await mobile.locator("#context-actions").waitFor({ state: "visible" });
    await touchSession.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    const mobileContext = mobile.locator("#context-actions");
    assert.ok(await mobileContext.isVisible());
    assert.ok(await mobile.getByRole("button", { name: "复制分支" }).isVisible());
    assert.equal(await mobile.getByRole("button", { name: "修改颜色", exact: true }).count(), 0);
    assert.equal(await mobile.getByRole("button", { name: "隐藏主题属性" }).count(), 0);
    assert.equal(await mobile.getByRole("button", { name: "概括", exact: true }).count(), 0);
    assert.equal(await mobile.getByRole("button", { name: "从此主题演示", exact: true }).count(), 0);
    assert.equal(await mobileContext.getByRole("button", { name: "查找与替换" }).count(), 0);
    await mobile.keyboard.press(`${shortcutModifier}+f`);
    await mobile.getByRole("searchbox").fill("文公系统");
    await mobile.locator("#search-results button").first().tap();
    assert.equal(await mobileRoot.getAttribute("aria-pressed"), "true");
    assert.ok(await mobileContext.isHidden());
    await touchSession.send("Input.dispatchTouchEvent", {
      type: "touchStart",
      touchPoints: [{ x: 6, y: 520 }],
    });
    await mobileContext.waitFor({ state: "visible" });
    await touchSession.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await touchSession.detach();
    await mobile.locator("#context-free").tap();
    await mobile.getByRole("textbox", { name: "编辑主题名称" }).fill("手机自由节点");
    await mobile.getByRole("textbox", { name: "编辑主题名称" }).press("Enter");
    assert.equal(await mobile.locator(".topic[data-free]").count(), 1);
    assert.deepEqual(errors, []);
    console.log("通过：移动端布局、两点触摸连线、搜索、设置、触摸菜单与自由节点，浏览器无 JavaScript 异常");
    await mobile.close();
    await page.close();
}

async function testFileStorage(browser, baseUrl, dataDir) {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  trackReady(page);
  await seedExample(page);
  page.setDefaultTimeout(10000);
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  try {
    const jsonFiles = async (directory = dataDir) => (await fs.readdir(directory))
      .filter((name) => name.endsWith(".json")).sort();
    const readJson = async (file) => JSON.parse(await fs.readFile(path.join(dataDir, file), "utf8"));
    const statusText = () => page.locator("#save-text").textContent();
    const waitForFileCount = async (count) => {
      const deadline = Date.now() + 8000;
      while (Date.now() < deadline) {
        if ((await jsonFiles()).length === count) return;
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      assert.fail(`data 目录应有 ${count} 个 JSON 文件，实际为 ${(await jsonFiles()).length}`);
    };
    const waitForSavedTitle = async (file, title) => {
      const deadline = Date.now() + 8000;
      while (Date.now() < deadline) {
        try {
          if ((await readJson(file)).title === title) return;
        } catch {
          // 等待写入完成。
        }
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      assert.fail(`文件 ${file} 未保存标题 ${title}`);
    };

    await page.goto(baseUrl);
    const topic = (name) => page.getByRole("button", { name, exact: true }).filter({ visible: true });
    await page.getByRole("main", { name: "我的导图" }).getByRole("button", { name: "文公系统", exact: true }).click();
    await page.locator("#board").waitFor();
    await waitForFileCount(1);
    const [initialFile] = await jsonFiles();
    assert.match(await statusText(), new RegExp(`已保存到 data/${initialFile.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`));
    assert.equal((await readJson(initialFile)).title, "文公系统");

    const title = page.getByRole("textbox", { name: "导图名称" });
    await title.fill("文件存储验收");
    await title.press("Enter");
    await waitForSavedTitle(initialFile, "文件存储验收");
    assert.match(await statusText(), /已保存到 data\//);
    assert.equal((await jsonFiles()).length, 1);

    await createBlankFromEditor(page);
    await waitForFileCount(2);
    const filesAfterNew = await jsonFiles();
    const secondFile = filesAfterNew.find((file) => file !== initialFile);
    await page.waitForFunction(() => document.querySelectorAll(".topic").length === 1);
    assert.equal((await readJson(secondFile)).title, "未命名导图");
    assert.equal((await readJson(initialFile)).title, "文件存储验收");
    await title.fill("第二张导图");
    await title.press("Enter");
    await waitForSavedTitle(secondFile, "第二张导图");
    assert.equal((await jsonFiles()).length, 2);

    await page.reload();
    await topic("中心主题").waitFor();
    assert.equal(await title.inputValue(), "第二张导图");
    assert.ok((await statusText()).endsWith(secondFile));

    const external = {
      version: 1, title: "外部放入", layout: "right", lineStyle: "rounded",
      root: { id: "external-root", text: "外部主题", note: "", color: 0, side: "right", children: [] },
      free: [],
    };
    await fs.writeFile(path.join(dataDir, "external.json"), JSON.stringify(external, null, 2), "utf8");
    await page.locator("#open-library").click();
    const library = page.getByRole("main", { name: "我的导图" });
    const externalEntry = library.getByRole("button", { name: "外部放入", exact: true });
    await externalEntry.waitFor();
    assert.ok(await library.locator(".library-file").filter({ hasText: "external.json" }).first().isVisible());
    await externalEntry.click();
    await topic("外部主题").waitFor();
    assert.equal(await title.inputValue(), "外部放入");
    assert.ok((await statusText()).endsWith("data/external.json"));

    const imported = await readJson(initialFile);
    imported.title = "导入新文件";
    await page.locator("#file-input").setInputFiles({
      name: "import.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(imported)),
    });
    await page.getByText("已导入导图。").waitFor();
    await waitForFileCount(4);
    const filesAfterImport = await jsonFiles();
    let importedFile = null;
    for (const file of filesAfterImport) {
      if ((await readJson(file)).title === "导入新文件") {
        importedFile = file;
        break;
      }
    }
    assert.ok(importedFile);
    assert.notEqual(importedFile, initialFile);

    await page.locator("#open-library").click();
    await libraryAction(library, "导入新文件", "复制");
    await page.waitForFunction(() => document.querySelector('input[aria-label="导图名称"]').value === "导入新文件 副本");
    await waitForFileCount(5);
    const copiedFile = (await jsonFiles()).find((file) => !filesAfterImport.includes(file));
    assert.ok(copiedFile);
    assert.equal((await readJson(copiedFile)).title, "导入新文件 副本");

    await page.locator("#open-library").click();
    await libraryAction(library, "外部放入", "重命名");
    const renameDialog = page.getByRole("dialog", { name: "重命名导图" });
    await renameDialog.getByRole("textbox").fill("外部改名");
    await renameDialog.getByRole("button", { name: "保存名称", exact: true }).click();
    await waitForSavedTitle("external.json", "外部改名");
    await renameDialog.waitFor({ state: "hidden" });

    await libraryAction(library, "导入新文件 副本", "移至回收站");
    await page.getByText("已移至回收站。").waitFor();
    await waitForFileCount(4);
    assert.ok(!(await jsonFiles()).includes(copiedFile));
    assert.ok((await jsonFiles(path.join(dataDir, ".trash"))).includes(copiedFile));
    await library.getByRole("button", { name: "回收站", exact: true }).click();
    await libraryAction(library, "导入新文件 副本", "恢复");
    await page.getByText("已恢复导图。").waitFor();
    const deadline = Date.now() + 8000;
    while (Date.now() < deadline && (await jsonFiles()).length !== 5) {
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    assert.equal((await jsonFiles()).length, 5);
    assert.ok((await jsonFiles()).includes(copiedFile));
    assert.deepEqual(errors, []);
    console.log("通过：data 目录自动读取、新建生成新 JSON、自动保存、外部文件、导入复制、重命名与回收站");
  } finally {
    await page.close();
  }
}

async function testLibraryHome(browser, baseUrl, browserStorage) {
  const page = await browser.newPage();
  trackReady(page);
  await seedExample(page);
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  if (browserStorage) await page.route("**/api/**", (route) => route.abort());
  const home = page.getByRole("main", { name: "我的导图" });
  const map = (name) => home.getByRole("button", { name, exact: true });
  const search = home.getByRole("searchbox");
  try {
    await page.goto(baseUrl);
    await map("文公系统").waitFor();
    assert.equal(await page.locator("#workspace").isVisible(), false);
    assert.equal(await page.locator("#library-header").count(), 0);
    assert.equal((await home.boundingBox()).y, 0);
    assert.equal(await home.getByRole("heading", { name: "我的导图" }).count(), 0);
    assert.equal(await home.getByRole("button", { name: "从示例新建" }).count(), 0);
    assert.equal(await home.locator('.library-row svg, use[href="#i-map"]').count(), 0);
    assert.ok(await map("重命名 文公系统").isHidden());
    await map("文公系统").press("Shift+F10");
    assert.ok(await map("重命名 文公系统").isVisible());
    await page.keyboard.press("Escape");
    assert.ok(await map("重命名 文公系统").isHidden());
    await map("新建导图").click();
    const title = page.getByRole("textbox", { name: "导图名称" });
    await title.fill("首页验收");
    await title.press("Enter");
    await page.getByRole("button", { name: "打开我的导图" }).click();
    await map("首页验收").waitFor();
    assert.equal(await home.locator(".library-entry").first().getAttribute("aria-label"), "首页验收");
    await search.fill("首页验");
    assert.equal(await home.locator(".library-entry").count(), 1);
    await search.fill("不存在");
    await home.getByText("没有匹配的导图。").waitFor();
    await search.clear();
    await map("首页验收").click();
    await title.waitFor();
    await page.locator("#zoom-in").click();
    const world = page.locator("#world");
    const transform = await world.evaluate((element) => element.style.transform);
    const preview = page.locator("#reload-preview");
    let releaseApp;
    const appPaused = new Promise((resolve) => { releaseApp = resolve; });
    await page.route("**/assets/controller.js", async (route) => {
      await appPaused;
      await route.continue();
    }, { times: 1 });
    const reloading = page.reload();
    try {
      await page.waitForFunction(() => document.getElementById("library-home") && !document.documentElement.dataset.ready);
      assert.equal(await home.isVisible(), false);
      assert.equal(await page.locator("#workspace").isVisible(), false);
      await page.waitForFunction(() => document.getElementById("reload-preview").naturalWidth > 0);
      assert.ok(await preview.isVisible());
      assert.equal(await page.title(), "首页验收 · MapMind");
      const snapshot = await preview.getAttribute("src");
      assert.ok(decodeURIComponent(snapshot).includes(transform));
    } finally {
      releaseApp();
      await reloading;
    }
    assert.equal(await title.inputValue(), "首页验收");
    assert.equal(await home.isVisible(), false);
    assert.equal(await preview.isVisible(), false);
    assert.equal(await world.evaluate((element) => element.style.transform), transform);
    await page.goBack();
    await map("首页验收").waitFor();

    for (const name of ["文公系统", "首页验收"]) {
      await libraryAction(home, name, "移至回收站");
      await libraryRow(home, name).waitFor({ state: "hidden" });
    }
    await page.reload();
    await home.getByText("还没有导图，可以新建或导入 JSON。").waitFor();
    await map("回收站").click();
    await page.reload();
    assert.equal(await map("回收站").getAttribute("aria-pressed"), "true");
    await libraryRow(home, "首页验收").waitFor();
    await page.goBack();
    await home.getByText("还没有导图，可以新建或导入 JSON。").waitFor();
    await page.goForward();
    await libraryAction(home, "首页验收", "恢复");
    await libraryRow(home, "首页验收").waitFor({ state: "hidden" });
    await map("最近编辑").click();
    await page.reload();
    assert.equal(await map("最近编辑").getAttribute("aria-pressed"), "true");
    await map("首页验收").waitFor();
    await page.goto(new URL("?missing=1#map=missing.json", baseUrl).href);
    await map("首页验收").waitFor();
    assert.equal(new URL(page.url()).hash, "");
    assert.equal(await page.title(), "我的导图 · MapMind");

    await map("回收站").click();
    const confirmation = page.locator("#trash-delete");
    await libraryAction(home, "文公系统", "永久删除");
    assert.match(await confirmation.textContent(), /文公系统/);
    assert.ok(await confirmation.getByRole("button", { name: "取消" }).evaluate((button) => button === document.activeElement));
    await confirmation.getByRole("button", { name: "取消" }).click();
    assert.ok(await libraryRow(home, "文公系统").isVisible());
    await libraryAction(home, "文公系统", "永久删除");
    await confirmation.getByRole("button", { name: "永久删除", exact: true }).click();
    await libraryRow(home, "文公系统").waitFor({ state: "detached" });
    assert.ok(await map("清空回收站").isHidden());

    await map("最近编辑").click();
    await map("新建导图").click();
    await title.fill("文公系统");
    await title.press("Enter");
    await page.getByRole("button", { name: "打开我的导图" }).click();
    const sort = home.getByRole("combobox", { name: "排序" });
    const visibleTitles = () => home.locator(".library-entry-details strong").allTextContents();
    assert.deepEqual(await visibleTitles(), ["文公系统", "首页验收"]);
    await sort.selectOption("name");
    assert.deepEqual(await visibleTitles(), ["首页验收", "文公系统"]);
    await sort.selectOption("modified");
    assert.deepEqual(await visibleTitles(), ["文公系统", "首页验收"]);
    for (const name of ["文公系统", "首页验收"]) {
      await libraryAction(home, name, "移至回收站");
      await libraryRow(home, name).waitFor({ state: "hidden" });
    }
    await map("回收站").click();
    await search.fill("首页验收");
    assert.ok(await libraryRow(home, "文公系统").isHidden());
    await map("回收站").click({ button: "right" });
    await map("清空回收站").click();
    assert.match(await confirmation.textContent(), /2 (个文件|张导图)/);
    await confirmation.getByRole("button", { name: "永久删除全部" }).click();
    await home.getByText("回收站为空。").waitFor();
    assert.ok(await map("清空回收站").isHidden());
    await page.reload();
    await home.getByText("回收站为空。").waitFor();
    await map("最近编辑").click();
    await home.getByText("还没有导图，可以新建或导入 JSON。").waitFor();
    assert.deepEqual(errors, []);
    console.log(`通过：${browserStorage ? "浏览器存储" : "本地文件"}导图库首页、搜索、恢复、永久删除和清空后刷新`);
  } finally {
    await page.close();
  }
}

async function testBranchInsertion(browser, baseUrl) {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  trackReady(page);
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const button = (name) => page.getByRole("button", { name, exact: true });
  const topic = (id, side = "right", children = []) => ({ id, text: id, note: "", color: 0, side, children });
  const source = topic("移入分支", "right", [topic("随分支移动", "right", [topic("保留深层主题")])]);
  const origin = topic("原父主题", "right", [source, topic("留在原处")]);
  const group = topic("二级父主题", "right", [topic("组内上分支"), topic("组内下分支")]);
  const single = topic("单节点组", "right", [topic("唯一分支")]);
  const roots = [
    origin, topic("左上分支", "left"), topic("右下分支", "right", [group, single]), topic("左下分支", "left"),
  ];
  const root = topic("插入位置测试中心", "right", roots);
  function find(node, id) {
    if (node.id === id) return node;
    return node.children.map((child) => find(child, id)).find(Boolean);
  }
  const cue = page.locator("#drop-cue");
  const treePaths = () => page.locator("#connections path").evaluateAll((lines) => lines.map((line) => line.getAttribute("d")));

  async function currentRoot() {
    await button("导出导图").click();
    const pending = page.waitForEvent("download");
    await button("JSON 源文件").click();
    return JSON.parse(await fs.readFile(await (await pending).path(), "utf8")).root;
  }

  try {
    for (const {
      layout = "right", parent = root.id, upper, lower, side = "right", edge = false,
    } of [
      { upper: origin.id, lower: "左上分支" },
      { layout: "balanced", upper: "左上分支", lower: "左下分支", side: "left" },
      { layout: "balanced", lower: "左上分支", side: "left", edge: true },
      { lower: origin.id },
      { layout: "balanced", upper: "左下分支", side: "left" },
      { parent: group.id, lower: "组内上分支" },
      { parent: group.id, upper: "组内上分支", lower: "组内下分支" },
      { parent: group.id, upper: "组内下分支" },
      { parent: group.id, lower: "组内上分支", edge: true },
      { parent: single.id, upper: "唯一分支" },
    ]) {
      await page.goto(baseUrl);
      await page.locator("#file-input").setInputFiles({
        name: "branch-insertion.json", mimeType: "application/json",
        buffer: Buffer.from(JSON.stringify({ version: 1, title: "插入位置测试", layout, root })),
      });
      await button(source.id).waitFor();
      const parentBox = await button(parent).boundingBox();
      const upperBox = upper ? await button(upper).boundingBox() : null;
      const lowerBox = lower ? await button(lower).boundingBox() : null;
      const anchor = lowerBox ?? upperBox;
      const sourceBox = await button(source.id).boundingBox();
      const before = await treePaths();
      const parentEdge = side === "right" ? parentBox.x + parentBox.width : parentBox.x;
      const anchorEdge = side === "right" ? anchor.x : anchor.x + anchor.width;
      let y = lowerBox ? lowerBox.y - 6 : upperBox.y + upperBox.height + 6;
      if (upperBox && lowerBox) y = (upperBox.y + upperBox.height + lowerBox.y) / 2;
      if (edge) y = anchor.y + anchor.height * .12;
      const point = { x: edge ? anchor.x + anchor.width / 2 : (parentEdge + anchorEdge) / 2, y };
      assert.equal(await page.evaluate(({ x, y }) => Boolean(document.elementFromPoint(x, y).closest(".topic")), point), edge);

      await page.mouse.move(sourceBox.x + sourceBox.width / 2, sourceBox.y + sourceBox.height / 2);
      await page.mouse.down();
      await page.mouse.move(point.x, point.y, { steps: 8 });
      assert.equal(await button(lower ?? upper).getAttribute("data-drop-side"), lower ? "before" : "after",
        `布局 ${layout}，父主题 ${parent}，落点 ${upper ?? ""} / ${lower ?? ""}`);
      assert.ok(await cue.isVisible());
      const parentOutline = page.locator(".topic.drop-parent");
      assert.equal(await parentOutline.count(), 1);
      assert.ok(await button(parent).evaluate((element) => element.matches(".drop-parent") &&
        getComputedStyle(element).outlineStyle === "solid"));
      assert.equal(await page.locator("#drag-preview").textContent(), source.id);
      assert.equal(await page.locator("dialog[open]").count(), 0);
      const marker = cue.locator("rect");
      const insertionLink = cue.locator("path");
      assert.ok(await marker.isVisible());
      assert.ok(await insertionLink.evaluate((path) => path.getTotalLength() > 0 && !path.hasAttribute("hidden")));
      if (upperBox && lowerBox) {
        const cueGeometry = () => cue.evaluate((svg) => svg.innerHTML);
        const gapGeometry = await cueGeometry();
        const farEdge = side === "right"
          ? Math.max(upperBox.x + upperBox.width, lowerBox.x + lowerBox.width)
          : Math.min(upperBox.x, lowerBox.x);
        const direction = side === "right" ? 1 : -1;
        const gapY = upperBox.y + upperBox.height + 2;
        await page.mouse.move(farEdge + 4 * direction, gapY);
        assert.equal(await cueGeometry(), gapGeometry);
        const outside = { x: farEdge + 12 * direction, y: gapY };
        assert.ok(await page.evaluate(({ x, y }) => !document.elementFromPoint(x, y).closest(".topic"), outside));
        await page.mouse.move(outside.x, outside.y);
        assert.equal(await page.locator(".drop-target").count(), 0, "鼠标留在同级间隙时不能切换成挂为子节点");
        assert.equal(await cueGeometry(), gapGeometry, "跟手轮廓仍覆盖同级间隙时落点提示应保持稳定");
        await page.mouse.move(upperBox.x + upperBox.width / 2, upperBox.y + upperBox.height * .9);
        assert.equal(await button(upper).getAttribute("data-drop-side"), "after");
        assert.equal(await cueGeometry(), gapGeometry, "同一插入位置在上方节点下沿应使用相同的落点提示");
        await page.mouse.move(lowerBox.x + lowerBox.width / 2, lowerBox.y + lowerBox.height * .1);
        assert.equal(await button(lower).getAttribute("data-drop-side"), "before");
        assert.equal(await cueGeometry(), gapGeometry, "同一插入位置在下方节点上沿应使用相同的落点提示");
        await page.mouse.move(outside.x, outside.y);
      }
      const box = await marker.evaluate((rect) => {
        const { x, y, width, height } = rect.getBBox();
        const matrix = rect.getScreenCTM();
        const topLeft = new DOMPoint(x, y).matrixTransform(matrix);
        return { x: topLeft.x, y: topLeft.y, width: width * matrix.a, height: height * matrix.d };
      });
      const link = await insertionLink.evaluate((path) => {
        const matrix = path.getScreenCTM();
        const start = path.getPointAtLength(0).matrixTransform(matrix);
        const end = path.getPointAtLength(path.getTotalLength()).matrixTransform(matrix);
        return { startX: start.x, endX: end.x, endY: end.y };
      });
      assert.ok(Math.abs(box.width - 38) < .1 && box.height > 0 && box.height <= 17.1);
      if (upperBox && lowerBox) {
        assert.ok(box.y >= upperBox.y + upperBox.height && box.y + box.height <= lowerBox.y);
      }
      assert.equal(await marker.evaluate((node) => getComputedStyle(node).fill), "rgb(255, 155, 91)");
      assert.ok(Math.abs(link.startX - parentEdge) < 1);
      assert.ok(Math.abs(link.endX - (side === "right" ? box.x : box.x + box.width)) < 1);
      assert.ok(Math.abs(link.endY - (box.y + box.height / 2)) < 1);
      if (edge) assert.ok(box.y + box.height <= anchor.y);
      assert.deepEqual(await treePaths(), before);
      assert.deepEqual(await button(source.id).boundingBox(), sourceBox);
      if (edge) {
        await page.keyboard.press("Escape");
        assert.equal(await parentOutline.count(), 0);
        assert.ok(await cue.isHidden());
        await page.mouse.up();
        assert.deepEqual(await currentRoot(), root);
        await page.mouse.move(sourceBox.x + sourceBox.width / 2, sourceBox.y + sourceBox.height / 2);
        await page.mouse.down();
        await page.mouse.move(point.x, point.y, { steps: 8 });
      }
      await page.mouse.up();
      await page.locator("#board[data-drop-motion]").waitFor({ state: "detached" });
      assert.ok(await cue.isHidden());
      assert.equal(await parentOutline.count(), 0);

      const moved = await currentRoot();
      const expected = structuredClone(root);
      find(expected, origin.id).children.shift();
      const destination = find(expected, parent).children;
      const index = lower ? destination.findIndex(({ id }) => id === lower) : destination.findIndex(({ id }) => id === upper) + 1;
      destination.splice(index, 0, { ...source, side });
      assert.deepEqual(moved, expected);
      await button("撤销").click();
      assert.deepEqual(await currentRoot(), root);
      await button("重做").click();
      assert.deepEqual(await currentRoot(), moved);
    }
    assert.deepEqual(errors, []);
    console.log("通过：各级分支首尾和中间插入、目标父主题描边、Esc 清理、双侧布局及撤销重做");
  } finally {
    await page.close();
  }
}

async function testRecordedDragSequence(browser, baseUrl) {
  const page = await browser.newPage({ viewport: { width: 1406, height: 810 }, reducedMotion: "reduce" });
  trackReady(page);
  const topic = (id) => page.locator(`#nodes [data-id="${id}"]`);
  const node = (id, text, children = []) => ({ id, text, note: "", color: 0, side: "right", children });
  const leaf = (id, number) => node(id, `分支主题 ${number}`);
  const dragged = leaf("dragged", 2);
  const root = node("root", "中心主题", [
    node("first", "分支主题 1", [leaf("first-a", 1), dragged]),
    leaf("second", 2),
    node("third", "分支主题 3", [leaf("third-a", 1), leaf("third-b", 2)]),
    node("fourth", "分支主题 4", [leaf("fourth-a", 1), leaf("fourth-b", 2), leaf("fourth-c", 3)]),
    leaf("fifth", 5),
  ]);
  const preview = page.locator("#drag-preview");
  const cue = page.locator("#drop-cue");
  const layout = () => page.locator("#world").evaluate((world) => ({
    transform: world.style.transform,
    topics: Array.from(world.querySelectorAll(".topic"), ({ style }) => [style.left, style.top]),
    connections: Array.from(world.querySelectorAll("#connections path"), (path) => path.getAttribute("d")),
  }));

  try {
    await page.goto(baseUrl);
    await page.locator("#file-input").setInputFiles({
      name: "recorded-drag.json", mimeType: "application/json",
      buffer: Buffer.from(JSON.stringify({ version: 1, title: "录屏拖动复测", layout: "right", root })),
    });
    await topic(dragged.id).waitFor();
    const source = await topic(dragged.id).boundingBox();
    const sourceLabel = await topic(dragged.id).locator("span").boundingBox();
    const grab = source.width * .8;
    const start = { x: source.x + grab, y: source.y + source.height / 2 };
    const before = await layout();
    const undo = page.getByRole("button", { name: "撤销", exact: true });
    await page.mouse.move(start.x, start.y);
    await page.mouse.down();

    async function move(x, y) {
      await page.mouse.move(x, y, { steps: 9 });
      assert.deepEqual(await layout(), before);
      const ghost = await preview.boundingBox();
      assert.ok(Math.abs(ghost.x + grab - x) < 1 && Math.abs(ghost.y + ghost.height / 2 - y) < 1);
      assert.equal(await preview.textContent(), dragged.text);
      assert.ok(Math.abs((await preview.locator("span").boundingBox()).height - sourceLabel.height) < 1);
      assert.ok(await undo.isDisabled());
    }

    // Sweep down the outer edge of two nested groups, including a hover beyond the ghost's edge.
    for (const id of ["third-b", "fourth-a", "fourth-b", "fourth-c"]) {
      const box = await topic(id).boundingBox();
      await move(box.x + box.width + grab + 12, box.y + box.height / 2);
      assert.ok(await topic(id).evaluate((element) => element.matches(".drop-target")), id);
      assert.ok(await cue.isVisible());
    }

    const fifth = await topic("fifth").boundingBox();
    await move(fifth.x + fifth.width / 2, fifth.y - 8);
    assert.equal(await topic("fifth").getAttribute("data-drop-side"), "before");
    const first = await topic("first").boundingBox();
    const second = await topic("second").boundingBox();
    await move(second.x + second.width / 2, (first.y + first.height + second.y) / 2);
    assert.equal(await topic("second").getAttribute("data-drop-side"), "before");
    await move(second.x + second.width / 2, second.y + second.height / 2);
    assert.ok(await topic("second").evaluate((element) => element.matches(".drop-target")));
    const center = await topic("root").boundingBox();
    await move(center.x + center.width * .75, center.y + center.height / 2);
    assert.ok((await cue.locator("rect").boundingBox()).y > fifth.y + fifth.height);
    await move(fifth.x + fifth.width + grab + 12, fifth.y + fifth.height / 2);
    assert.ok(await topic("fifth").evaluate((element) => element.matches(".drop-target")));

    await move(1230, 370);
    assert.ok(await cue.isHidden());
    await page.mouse.up();
    assert.ok(await preview.isHidden());
    assert.deepEqual(await layout(), before);
    assert.ok(await undo.isDisabled());

    await page.mouse.move(start.x, start.y);
    await page.mouse.down();
    await move(fifth.x + fifth.width + grab + 12, fifth.y + fifth.height / 2);
    await page.mouse.up();
    await expectParent("fifth");
    assert.ok(await cue.isHidden());
    assert.ok(await preview.isHidden());
    await undo.click();
    await expectParent("first");
    assert.deepEqual(await layout(), before);
    console.log("通过：按录屏路径拖过深层外侧、一级间隙、中心组尾和空白，验证取消、提交和撤销");
  } finally {
    await page.close();
  }

  async function expectParent(parentId) {
    await page.getByRole("button", { name: "导出导图", exact: true }).click();
    const pending = page.waitForEvent("download");
    await page.getByRole("button", { name: "JSON 源文件", exact: true }).click();
    const saved = JSON.parse(await fs.readFile(await (await pending).path(), "utf8"));
    const expected = structuredClone(root);
    if (parentId === "fifth") expected.children.at(-1).children.push(expected.children[0].children.pop());
    assert.deepEqual(saved.root, expected);
  }
}

async function testGroupDragAndEdgePan(browser, baseUrl) {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  trackReady(page);
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const button = (name) => page.getByRole("button", { name, exact: true });
  const topic = (id, children = []) => ({ id, text: id, note: "", color: 0, side: "right", children });
  const first = topic("甲分支", [topic("甲后代")]);
  const third = topic("丙分支", [topic("丙后代", [topic("丙的深层后代")])]);
  const parent = topic("原分组", [first, topic("乙分支"), third, topic("丁分支")]);
  const destination = topic("目标分组", [topic("目标第一项"), topic("目标第二项")]);
  const root = topic("分组拖拽测试中心", [parent, destination]);
  const cue = page.locator("#drop-cue");

  async function point(id, vertical = .5) {
    const box = await button(id).boundingBox();
    return { x: box.x + box.width / 2, y: box.y + box.height * vertical };
  }

  async function startDrag() {
    const from = await point(first.id);
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
  }

  async function currentRoot() {
    await button("导出导图").click();
    const pending = page.waitForEvent("download");
    await button("JSON 源文件").click();
    return JSON.parse(await fs.readFile(await (await pending).path(), "utf8")).root;
  }

  const viewPosition = () => page.locator("#world").evaluate((world) => {
    const matrix = new DOMMatrixReadOnly(world.style.transform);
    return { x: matrix.e, y: matrix.f, zoom: matrix.a };
  });

  try {
    await page.goto(baseUrl);
    await page.locator("#file-input").setInputFiles({
      name: "group-drag.json", mimeType: "application/json",
      buffer: Buffer.from(JSON.stringify({ version: 1, title: "分组拖拽验收", layout: "right", root })),
    });
    await button(third.id).click();
    await button(first.id).click({ modifiers: ["Shift"] });
    assert.equal(await page.locator(".topic.selected").count(), 2);

    await startDrag();
    const illegal = await point("丙后代");
    await page.mouse.move(illegal.x, illegal.y, { steps: 8 });
    assert.ok(await cue.isHidden());
    await page.mouse.up();
    assert.ok(await button("撤销").isDisabled());
    assert.deepEqual(await currentRoot(), root);

    const beforePan = await viewPosition();
    const grid = page.locator("#board-grid");
    const gridBeforePan = await grid.boundingBox();
    const boardBox = await page.locator("#board").boundingBox();
    const centerX = boardBox.x + boardBox.width / 2;
    const centerY = boardBox.y + boardBox.height / 2;
    await startDrag();
    await page.mouse.move(centerX, centerY, { steps: 8 });
    await page.locator("#drag-preview").waitFor();
    assert.deepEqual(await viewPosition(), beforePan);
    assert.deepEqual(await grid.boundingBox(), gridBeforePan);
    await page.mouse.move(boardBox.x + boardBox.width - 8, centerY, { steps: 8 });
    await page.waitForFunction((beforeX) => new DOMMatrixReadOnly(document.querySelector("#world").style.transform).e < beforeX - 40, beforePan.x);
    assert.deepEqual(await grid.boundingBox(), gridBeforePan);
    assert.equal(await page.locator(".topic.reparent-source").count(), 2);
    assert.ok(await page.locator("#drag-preview[data-group]").isVisible());
    await page.mouse.move(centerX, boardBox.y + 8);
    await page.waitForFunction((beforeY) => new DOMMatrixReadOnly(document.querySelector("#world").style.transform).f > beforeY + 30, beforePan.y);
    await page.mouse.move(centerX, centerY);
    const stopped = await viewPosition();
    await page.waitForTimeout(120);
    assert.deepEqual(await viewPosition(), stopped);
    assert.equal(stopped.zoom, beforePan.zoom);

    const last = await point("丁分支", .88);
    await page.mouse.move(last.x, last.y, { steps: 8 });
    assert.equal(await button("丁分支").getAttribute("data-drop-side"), "after");
    assert.ok(await button(parent.id).evaluate((node) => node.matches(".drop-parent")));
    await page.mouse.up();
    const reordered = structuredClone(root);
    reordered.children[0].children = [parent.children[1], parent.children[3], first, third];
    assert.deepEqual(await currentRoot(), reordered);
    assert.ok(await cue.isHidden());
    await button("撤销").click();
    assert.deepEqual(await currentRoot(), root);
    assert.ok(await button("撤销").isDisabled());

    await startDrag();
    const newGroup = await point("目标第一项", .12);
    await page.mouse.move(newGroup.x, newGroup.y, { steps: 8 });
    assert.equal(await button("目标第一项").getAttribute("data-drop-side"), "before");
    assert.ok(await button(destination.id).evaluate((node) => node.matches(".drop-parent")));
    await page.mouse.up();
    const moved = structuredClone(root);
    moved.children[0].children = [parent.children[1], parent.children[3]];
    moved.children[1].children = [first, third, ...destination.children];
    assert.deepEqual(await currentRoot(), moved);
    await button("撤销").click();
    assert.deepEqual(await currentRoot(), root);
    assert.ok(await button("撤销").isDisabled());
    await button("重做").click();
    assert.deepEqual(await currentRoot(), moved);
    await page.reload();
    assert.deepEqual(await currentRoot(), moved);

    await button(third.id).click();
    await button(first.id).click({ modifiers: ["Shift"] });
    await startDrag();
    const beforeCancel = await viewPosition();
    await page.mouse.move(boardBox.x + 8, centerY);
    await page.waitForFunction((beforeX) => new DOMMatrixReadOnly(document.querySelector("#world").style.transform).e > beforeX + 35, beforeCancel.x);
    await page.keyboard.press("Escape");
    const cancelled = await viewPosition();
    await page.waitForTimeout(120);
    assert.deepEqual(await viewPosition(), cancelled);
    await page.mouse.up();
    assert.ok(await cue.isHidden());
    assert.ok(await page.locator("#drag-preview").isHidden());

    await startDrag();
    await page.mouse.move(boardBox.x + 8, centerY);
    await page.waitForFunction((beforeX) => new DOMMatrixReadOnly(document.querySelector("#world").style.transform).e > beforeX + 25, cancelled.x);
    await page.mouse.up();
    const released = await viewPosition();
    await page.waitForTimeout(120);
    assert.deepEqual(await viewPosition(), released);
    assert.deepEqual(await currentRoot(), moved);
    assert.deepEqual(errors, []);
    console.log("通过：画布边缘连续平移、移开和取消时停止、同组多分支原顺序移动及整组撤销重做");
  } finally {
    await page.close();
  }
}

async function testLargeMapEditingAndDragging(browser, baseUrl) {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  trackReady(page);
  const node = (id, text, children = []) => ({ id, text, note: "", color: 0, side: "right", children });
  const root = node("large-root", "中心主题", [
    node("large-source", "拖动分支", [node("large-leaf", "末级主题")]),
    node("large-target", "放置分支"),
  ]);
  const free = Array.from({ length: 248 }, (_, index) => ({
    x: 420 + (index % 12) * 150,
    y: (Math.floor(index / 12) - 10) * 42,
    node: node(`large-free-${index}`, `备注 ${index}`, [node(`large-child-${index}`, "子主题")]),
  }));
  const relations = [{ id: "large-relation", from: root.id, to: "large-target", label: "跨主题说明", style: "curved", color: 2 }];
  const topic = (id) => page.locator(`.topic[data-id="${id}"]`);
  const board = page.locator("#board");
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  try {
    await page.goto(baseUrl);
    await page.locator("#file-input").setInputFiles({
      name: "large-map.json", mimeType: "application/json",
      buffer: Buffer.from(JSON.stringify({ version: 1, title: "大图性能测试", layout: "right", root, free, relations })),
    });
    await topic(root.id).waitFor();
    assert.equal(await page.locator(".topic").count(), 500);
    await topic(root.id).dblclick();
    const textarea = page.getByRole("textbox", { name: "编辑主题名称" });
    const edit = await textarea.evaluate((input) => {
      const unrelatedLine = document.querySelector('.connection[data-id="large-child-0"] path');
      const relation = document.querySelector('.map-annotation[data-id="large-relation"]');
      const descriptor = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "offsetWidth");
      const measured = new Set();
      Object.defineProperty(HTMLElement.prototype, "offsetWidth", {
        ...descriptor,
        get() {
          if (this.classList.contains("topic")) measured.add(this.dataset.id);
          return descriptor.get.call(this);
        },
      });
      try {
        input.value = `改过的中心主题\n${"中文 English ".repeat(8)}`;
        input.dispatchEvent(new Event("input", { bubbles: true }));
        return {
          measured: [...measured],
          sameLine: unrelatedLine === document.querySelector('.connection[data-id="large-child-0"] path'),
          sameRelation: relation === document.querySelector('.map-annotation[data-id="large-relation"]'),
        };
      } finally {
        Object.defineProperty(HTMLElement.prototype, "offsetWidth", descriptor);
      }
    });
    assert.deepEqual(edit, { measured: [root.id], sameLine: true, sameRelation: true });
    await textarea.press("Escape");
    assert.equal(await topic(root.id).locator("span").textContent(), root.text);

    const source = await topic("large-source").boundingBox();
    const target = await topic("large-target").boundingBox();
    const end = { x: target.x + target.width / 2, y: target.y + target.height / 2 };
    await board.evaluate((node) => {
      node.addEventListener("pointerdown", (event) => { node.dataset.testPointer = event.pointerId; }, { once: true });
    });
    await page.mouse.move(source.x + source.width / 2, source.y + source.height / 2);
    await page.mouse.down();
    await page.mouse.move(end.x, end.y);
    await page.locator("#drop-cue").waitFor({ state: "visible" });
    const hitTests = await board.evaluate((node, point) => new Promise((resolve) => {
      const original = document.elementFromPoint;
      let calls = 0;
      document.elementFromPoint = function (...args) {
        calls += 1;
        return original.apply(this, args);
      };
      for (let i = 0; i < 12; i += 1) {
        node.dispatchEvent(new PointerEvent("pointermove", {
          bubbles: true, pointerId: Number(node.dataset.testPointer), isPrimary: true,
          pointerType: "mouse", buttons: 1, clientX: point.x, clientY: point.y,
        }));
      }
      const immediate = calls;
      requestAnimationFrame(() => {
        document.elementFromPoint = original;
        resolve({ immediate, frame: calls });
      });
    }), end);
    assert.deepEqual(hitTests, { immediate: 0, frame: 1 });
    await page.evaluate(() => {
      const descriptor = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "offsetWidth");
      const measured = new Set();
      const relation = document.querySelector('.map-annotation[data-id="large-relation"]');
      const line = document.querySelector('.connection[data-id="large-child-0"] path');
      const getLength = line.getTotalLength.bind(line);
      let unchangedLineReads = 0;
      line.getTotalLength = () => {
        unchangedLineReads += 1;
        return getLength();
      };
      window.finishDropMeasurements = () => {
        Object.defineProperty(HTMLElement.prototype, "offsetWidth", descriptor);
        delete line.getTotalLength;
        return {
          measured: [...measured].sort(),
          sameRelation: relation === document.querySelector('.map-annotation[data-id="large-relation"]'),
          unchangedLineReads,
        };
      };
      Object.defineProperty(HTMLElement.prototype, "offsetWidth", {
        ...descriptor,
        get() {
          if (this.classList.contains("topic")) measured.add(this.dataset.id);
          return descriptor.get.call(this);
        },
      });
    });
    await page.mouse.up();
    assert.deepEqual(await page.evaluate(() => window.finishDropMeasurements()), {
      measured: ["large-source"], sameRelation: true, unchangedLineReads: 0,
    });
    await page.locator("#board[data-drop-motion]").waitFor({ state: "detached" });
    const sourceLevel = () => topic("large-source").getAttribute("data-level");
    assert.equal(await sourceLevel(), "2");
    await page.getByRole("button", { name: "撤销", exact: true }).click();
    assert.equal(await sourceLevel(), "1");
    assert.deepEqual(errors, []);
    console.log("通过：500 节点只测量正在编辑的主题、复用连线、连续拖动事件按帧命中检测及落点撤销");
  } finally {
    await page.close();
  }
}

async function run() {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_EXECUTABLE });
  try {
    await withServer((baseUrl) => testLargeMapEditingAndDragging(browser, baseUrl), { isolated: true });
    await withServer((baseUrl) => testAnnotationsAndRemovedUi(browser, baseUrl));
    await withServer((baseUrl) => testAppearanceAndExports(browser, baseUrl));
    await withServer((baseUrl) => runMainFlow(browser, baseUrl));
    await withServer((baseUrl) => testBranchInsertion(browser, baseUrl), { isolated: true });
    await withServer((baseUrl) => testRecordedDragSequence(browser, baseUrl), { isolated: true });
    await withServer((baseUrl) => testGroupDragAndEdgePan(browser, baseUrl), { isolated: true });
    await withServer((baseUrl, dataDir) => testFileStorage(browser, baseUrl, dataDir));
    await withServer((baseUrl) => testLibraryHome(browser, baseUrl, false), { isolated: true });
    await withServer((baseUrl) => testLibraryHome(browser, baseUrl, true), { isolated: true });
  } finally {
    await browser.close();
  }
}

run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
