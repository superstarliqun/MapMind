const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { _electron: electron } = require("playwright");

async function main() {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), "zhixu-desktop-"));
  const profile = path.join(temp, "枝序");
  let application;
  async function open() {
    const executablePath = process.env.ZHIXU_DESKTOP_EXECUTABLE;
    const args = executablePath ? [] : [path.resolve(__dirname, "..")];
    application = await electron.launch({
      executablePath,
      args: [...args, `--user-data-dir=${profile}`],
    });
    const page = await application.firstWindow();
    await page.waitForFunction(() => document.documentElement.dataset.ready === "true");
    return page;
  }

  try {
    await fs.mkdir(profile);
    let page = await open();
    assert.equal(page.url(), "zhixu://app/");
    const appInfo = await application.evaluate(({ app }) => ({
      name: app.getName(),
      profile: app.getPath("userData"),
    }));
    assert.equal(appInfo.name, "MapMind");
    assert.equal(await fs.realpath(appInfo.profile), await fs.realpath(profile));
    if (process.env.ZHIXU_REQUIRE_GPU === "1") {
      const gpu = await application.evaluate(async ({ app }) => {
        const { auxAttributes } = await app.getGPUInfo("complete");
        const status = app.getGPUFeatureStatus();
        return {
          hardware: app.isHardwareAccelerationEnabled(),
          compositing: status.gpu_compositing,
          rasterization: status.rasterization,
          renderer: auxAttributes?.glRenderer,
        };
      });
      assert.equal(gpu.hardware, true);
      assert.equal(gpu.compositing, "enabled");
      assert.equal(gpu.rasterization, "enabled");
      if (process.platform === "darwin" && process.arch === "arm64") {
        assert.match(gpu.renderer, /Metal/i);
      }
      console.log(`GPU 合成和光栅化已启用 (${gpu.renderer})`);
    }
    const windowTitlebar = page.locator(".window-titlebar");
    const windowTitle = page.locator("#window-document-title");
    if (process.platform === "darwin") {
      const topInset = await application.evaluate(({ BrowserWindow }) => {
        const [window] = BrowserWindow.getAllWindows();
        return window.getContentBounds().y - window.getBounds().y;
      });
      assert.equal(topInset, 0);
      const windowDragHeight = await windowTitlebar.evaluate((bar) => {
        const drag = getComputedStyle(bar);
        return drag.webkitAppRegion === "drag" ? parseFloat(drag.height) : 0;
      });
      assert.equal(windowDragHeight, 28);
      assert.equal(await windowTitle.isVisible(), false);
      assert.ok((await page.getByRole("button", { name: "新建导图" }).boundingBox()).y > windowDragHeight);
    }
    const library = page.getByRole("main", { name: "我的导图" });
    await library.getByText("还没有导图，可以新建或导入 JSON。").waitFor();
    const data = path.join(profile, "data");
    assert.deepEqual((await fs.readdir(data)).filter((name) => name.endsWith(".json")), []);
    await library.getByRole("button", { name: "新建导图", exact: true }).click();
    const title = page.getByRole("textbox", { name: "导图名称" });
    await title.waitFor();
    if (process.platform === "darwin") {
      assert.ok((await title.boundingBox()).y > 28);
      assert.ok(await windowTitle.isVisible());
      assert.equal(await windowTitle.textContent(), await title.inputValue());
      assert.equal(await windowTitlebar.evaluate((bar) => getComputedStyle(bar).borderBottomWidth), "1px");
      const box = await windowTitle.boundingBox();
      assert.ok(Math.abs(box.x + box.width / 2 - await page.evaluate(() => innerWidth / 2)) < 1);
    }
    assert.match(await page.locator("#save-text").textContent(), /已保存到 data\//);
    const zoom = () => page.locator("#world").evaluate((world) => new DOMMatrixReadOnly(world.style.transform).a);
    const pageZoom = () => application.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.zoomFactor);
    const modifier = process.platform === "darwin" ? "Meta" : "Control";
    await page.keyboard.press(`${modifier}+0`);
    assert.equal(await zoom(), 1);
    await page.keyboard.press(`${modifier}+Equal`);
    assert.ok(Math.abs(await zoom() - 1.1) < 0.00001);
    assert.equal(await pageZoom(), 1);
    await page.keyboard.press(`${modifier}+Minus`);
    await page.keyboard.press(`${modifier}+Minus`);
    assert.ok(Math.abs(await zoom() - 0.9) < 0.00001);
    assert.equal(await pageZoom(), 1);
    await page.getByRole("button", { name: "放大", exact: true }).click();
    await page.getByRole("button", { name: "放大", exact: true }).click();
    assert.ok(Math.abs(await zoom() - 1.1) < 0.00001);
    await page.getByRole("button", { name: "缩小", exact: true }).click();
    assert.ok(Math.abs(await zoom() - 1) < 0.00001);
    await page.getByRole("button", { name: "缩小", exact: true }).click();
    await page.keyboard.press(`${modifier}+0`);
    assert.equal(await zoom(), 1);
    assert.equal(await pageZoom(), 1);
    await page.evaluate(() => localStorage.setItem("desktop-test", "保留"));
    if (process.platform === "darwin") {
      await title.fill("标题栏验收");
      await title.press("Enter");
      assert.equal(await windowTitle.textContent(), "标题栏验收");
    }
    await title.fill("桌面保存验收");
    await application.close();
    application = undefined;

    const [file] = (await fs.readdir(data)).filter((name) => name.endsWith(".json"));
    assert.equal(JSON.parse(await fs.readFile(path.join(data, file), "utf8")).title, "桌面保存验收");

    page = await open();
    await page.getByRole("main", { name: "我的导图" }).getByRole("button", { name: "桌面保存验收", exact: true }).click();
    await page.getByRole("textbox", { name: "导图名称" }).waitFor();
    assert.equal(await page.getByRole("textbox", { name: "导图名称" }).inputValue(), "桌面保存验收");
    if (process.platform === "darwin") assert.equal(await page.locator("#window-document-title").textContent(), "桌面保存验收");
    assert.equal(await page.evaluate(() => localStorage.getItem("desktop-test")), "保留");
    console.log("通过：桌面画布快捷键缩放、本地文件保存与重开恢复");
  } finally {
    if (application) await application.close();
    await fs.rm(temp, { recursive: true, force: true });
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
