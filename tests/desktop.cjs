const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { _electron: electron } = require("playwright");

async function main() {
  const profile = await fs.mkdtemp(path.join(os.tmpdir(), "zhixu-desktop-"));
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
    let page = await open();
    assert.equal(page.url(), "zhixu://app/");
    assert.equal(await application.evaluate(({ app }) => app.getName()), "枝序");
    await page.getByRole("main", { name: "我的导图" }).getByRole("button", { name: "文公系统", exact: true }).click();
    const title = page.getByRole("textbox", { name: "导图名称" });
    await title.waitFor();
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
    await title.fill("桌面保存验收");
    await application.close();
    application = undefined;

    const data = path.join(profile, "data");
    const [file] = (await fs.readdir(data)).filter((name) => name.endsWith(".json"));
    assert.equal(JSON.parse(await fs.readFile(path.join(data, file), "utf8")).title, "桌面保存验收");

    page = await open();
    await page.getByRole("main", { name: "我的导图" }).getByRole("button", { name: "桌面保存验收", exact: true }).click();
    await page.getByRole("textbox", { name: "导图名称" }).waitFor();
    assert.equal(await page.getByRole("textbox", { name: "导图名称" }).inputValue(), "桌面保存验收");
    assert.equal(await page.evaluate(() => localStorage.getItem("desktop-test")), "保留");
    console.log("通过：桌面画布快捷键缩放、本地文件保存与重开恢复");
  } finally {
    if (application) await application.close();
    await fs.rm(profile, { recursive: true, force: true });
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
