const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const test = require("node:test");
const { resolve } = require("node:path");

const source = fs.readFileSync(resolve(__dirname, "../model.js"), "utf8");
const model = vm.runInNewContext(`${source}\nMindMap;`);
const example = require("./fixtures/example-map.json");
const parse = (document) => model.parse(JSON.stringify(document));

test("外观覆盖随导图保存，旧导图和默认间距兼容", () => {
  const document = model.clone(example);
  assert.equal(model.appearanceFor(parse(document)).horizontalGap, 44);
  document.theme = "briefing";
  document.appearance = { background: "#224466", grid: false, horizontalGap: 96, verticalGap: 34 };
  assert.equal(JSON.stringify(parse(document).appearance), JSON.stringify(document.appearance));
  const entries = model.index(document.root);
  const sizes = new Map(Array.from(entries.keys(), (id) => [id, { width: 100, height: 40 }]));
  const legacy = model.layout(document.root, sizes, "right");
  const custom = model.layout(document.root, sizes, "right", [], model.appearanceFor(document));
  const [first, second] = document.root.children;
  assert.equal(custom.get(first.id).x - legacy.get(first.id).x, 52);
  assert.ok(custom.get(second.id).y - custom.get(first.id).y > legacy.get(second.id).y - legacy.get(first.id).y);
  document.appearance.background = "url(https://example.com)";
  assert.throws(() => parse(document), /背景色无效/);
  document.appearance.background = "#224466";
  document.appearance.verticalGap = -1;
  assert.throws(() => parse(document), /间距无效/);
});

test("关系线往返，并随节点删除和分支排序清理", () => {
  const document = model.clone(example);
  const [first, second, third] = document.root.children;
  document.relations = [{ id: "link", from: first.id, to: third.id, label: "依赖", color: 2, style: "dashed" }];
  assert.equal(JSON.stringify(parse(document)), JSON.stringify(document));
  document.relations[0].to = "missing";
  assert.throws(() => parse(document), /关系线数据无效/);
  document.relations[0].to = third.id;
  document.relations[0].route = [{ x: 40, y: -20 }, { x: 80, y: -40 }];
  assert.equal(JSON.stringify(parse(document)), JSON.stringify(document));
  document.relations[0].route[0].x = model.limits.coordinate + 1;
  assert.throws(() => parse(document), /关系线数据无效/);
  document.relations[0].route[0].x = 40;
  document.root.children.splice(1, 2, third, second);
  assert.equal(JSON.stringify(parse(document)), JSON.stringify(document));
  document.root.children = [second];
  model.reconcileAnnotations(document, model.index(document.root));
  assert.equal(document.relations.length, 0);
  assert.doesNotThrow(() => parse(document));
});

test("旧导图中的分支概括导入时忽略", () => {
  const document = model.clone(example);
  const [first, second] = document.root.children;
  document.relations = [{ id: "link", from: first.id, to: second.id, label: "依赖", color: 2, style: "curved" }];
  document.summaries = [{ id: "group", parent: document.root.id, members: [first.id, second.id], label: "审批", color: 4 }];
  const parsed = parse(document);
  assert.equal(parsed.summaries, undefined);
  assert.equal(parsed.relations.length, 1);
  const summariesOnly = model.clone(example);
  summariesOnly.summaries = [{ id: "group", parent: summariesOnly.root.id, members: [summariesOnly.root.children[0].id, summariesOnly.root.children[1].id], label: "审批", color: 4 }];
  const withoutRelations = parse(summariesOnly);
  assert.equal(withoutRelations.summaries, undefined);
  assert.equal(withoutRelations.relations, undefined);
});

test("保留备注、分支方向与导图版本", () => {
  const document = model.clone(example);
  document.root.children[1].note = "验收备注";
  document.layout = "balanced";
  assert.equal(JSON.stringify(parse(document)), JSON.stringify(document));
});

test("兼容旧导图，保留有效线型并拒绝无效线型", () => {
  const document = model.blank();
  delete document.lineStyle;
  assert.equal(parse(document).lineStyle, "rounded");
  for (const [style] of model.lineStyles) {
    document.lineStyle = style;
    assert.equal(parse(document).lineStyle, style);
  }
  document.lineStyle = "unknown";
  assert.throws(() => parse(document), /连线样式无效/);
});

test("旧导图沿用经典主题，已保存的主题支持 JSON 往返", () => {
  const document = model.blank();
  assert.equal(model.themeFor(parse(document)).name, "经典夜色");
  for (const [id, theme] of Object.entries(model.themes)) {
    document.theme = id;
    assert.equal(parse(document).theme, id);
    assert.equal(model.themeFor(parse(document)), theme);
    assert.equal(theme.colors.length, model.colors.length);
  }
  const original = { ...document, appearance: { background: "#224466", grid: false } };
  delete original.theme;
  for (const theme of ["mist", "paper", "forest"]) {
    assert.equal(JSON.stringify(parse({ ...original, theme })), JSON.stringify(parse(original)));
  }
  assert.equal(model.appearanceFor({ theme: "midnight" }).grid, false);
  assert.equal(model.appearanceFor({ theme: "midnight", appearance: { grid: true } }).grid, true);
  assert.equal(model.appearanceFor({ theme: "midnight" }).gradient.length, 3);
  assert.equal(model.appearanceFor({ theme: "midnight", appearance: { background: "#224466" } }).gradient, undefined);
  document.theme = "constructor";
  assert.throws(() => parse(document), /主题预设无效/);
});

test("各线型使用不同路径并连接左右两侧的正确端点", () => {
  const parent = { x: 0, y: 0, width: 100, height: 40 };
  for (const direction of [-1, 1]) {
    const child = { x: direction === 1 ? 160 : -160, y: 60, width: 100, height: 40, direction };
    const paths = model.lineStyles.map(([style]) => model.edgePath(parent, child, style));
    assert.equal(new Set(paths).size, 10);
    for (const path of paths) {
      assert.ok(path.startsWith(`M ${direction === 1 ? 100 : 0} 20 `));
      assert.match(path, direction === 1 ? /(?:160 80|V 80 H 160|80 H 160)$/ : /(?:-60 80|V 80 H -60|80 H -60)$/);
    }
  }
});

test("圆角折线让错开摆放的同侧主题共用主干并保留原端点", () => {
  const parent = { x: 0, y: 0, width: 100, height: 40 };
  for (const direction of [-1, 1]) {
    const start = direction === 1 ? 100 : 0;
    const child = (gap, y) => ({ x: start + direction * gap - (direction === 1 ? 0 : 80), y, width: 80, height: 40 });
    const upper = child(96, -60);
    const lower = child(50, 60);
    const overlapping = child(-4, 120);
    const { trunk, branches } = model.roundedFork(parent, [upper, lower, overlapping], direction);
    const spine = start + direction * 20;
    const turn = spine + direction * 10;
    assert.equal(trunk, `M ${start} 20 H ${spine} M ${spine} -30 V 70`);
    assert.equal(branches.get(upper), `M ${spine} -30 Q ${spine} -40 ${turn} -40 H ${start + direction * 96}`);
    assert.equal(branches.get(lower), `M ${spine} 70 Q ${spine} 80 ${turn} 80 H ${start + direction * 50}`);
    assert.equal(branches.has(overlapping), false);
    assert.equal(model.roundedFork(parent, [upper, overlapping], direction), null);
  }
});

test("旧版单条线型在导入和粘贴时迁移到全局线型", () => {
  const document = model.clone(example);
  const [child] = document.root.children;
  child.lineStyle = "arc";
  assert.equal(parse(document).lineStyle, "rounded");
  assert.equal(parse(document).root.children[0].lineStyle, undefined);
  const branches = model.copyBranches(model.index(document.root), new Set([child.id]), []);
  const payload = JSON.stringify({ version: 1, documentId: "map", branches });
  assert.equal(model.readClipboard(payload, 1, 0).branches[0].node.lineStyle, undefined);
});

test("导图和剪贴板保留节点宽度，导入拒绝超出范围的宽度", () => {
  const document = model.clone(example);
  const [child] = document.root.children;
  child.width = 320;
  assert.equal(parse(document).root.children[0].width, 320);
  const branches = model.copyBranches(model.index(document.root), new Set([child.id]), []);
  const payload = JSON.stringify({ version: 1, documentId: "map", branches });
  assert.equal(model.readClipboard(payload, 1, 0).branches[0].node.width, 320);
  child.width = model.limits.maxTopicWidth + 1;
  assert.throws(() => parse(document), /主题宽度无效/);
});

test("查找标题和备注，按字面替换自由节点中的特殊字符", () => {
  const document = model.blank();
  const node = model.topic("A+B a+b");
  node.note = "搜索 A+B";
  document.free.push({ x: 0, y: 0, node });
  const entries = model.index(document.root, document.free);
  const matches = model.searchTopics(entries, "a+b", "$&");
  assert.deepEqual(Array.from(matches, ({ field, value }) => [field, value]), [
    ["text", "$& $&"],
    ["note", "搜索 $&"],
  ]);
  assert.equal(model.searchTopics(entries, "").length, 0);
  assert.equal(model.searchTopics(entries, ".").length, 0);
  assert.equal(node.text, "A+B a+b");
});

test("拒绝重复 ID、未知版本和无效颜色", () => {
  const duplicate = model.clone(example);
  duplicate.root.children[0].id = duplicate.root.id;
  assert.throws(() => parse(duplicate), /主题数据无效/);
  const wrongVersion = model.blank();
  wrongVersion.version = 2;
  assert.throws(() => parse(wrongVersion), /有效的枝序导图/);
  const wrongColor = model.blank();
  wrongColor.root.color = -1;
  assert.throws(() => parse(wrongColor), /主题数据无效/);
});

test("支持最多 500 个主题及 32 层分支", () => {
  const large = model.blank();
  for (let i = 1; i < model.limits.nodes; i++) large.root.children.push(model.topic(`主题 ${i}`));
  assert.equal(model.index(parse(large).root).size, model.limits.nodes);
  large.root.children.push(model.topic("超出总量"));
  assert.throws(() => parse(large), /最多支持/);

  const deep = model.blank();
  let node = deep.root;
  for (let i = 1; i <= model.limits.depth; i++) {
    const child = model.topic(`第 ${i} 层`);
    node.children.push(child);
    node = child;
  }
  assert.equal(model.index(parse(deep).root).get(node.id).depth, model.limits.depth);
  node.children.push(model.topic("超出层数"));
  assert.throws(() => parse(deep), /最多支持/);
});

test("多行高主题在向右布局中留出完整高度", () => {
  const document = model.clone(example);
  const entries = model.index(document.root);
  const measurements = new Map([...entries].map(([id]) => [id, { width: 130, height: 42 }]));
  const [first, second] = document.root.children;
  measurements.set(first.id, { width: 280, height: 150 });
  const layout = model.layout(document.root, measurements, "right");
  const upper = layout.get(first.id);
  const lower = layout.get(second.id);
  assert.ok(upper.y + upper.height < lower.y);
  assert.ok(layout.get(first.children[0].id).x > upper.x + upper.width);
});

test("手动移动分支会带动后代，保持父子关系和其他分支位置", () => {
  const document = model.clone(example);
  const [branch, sibling] = document.root.children;
  const [child] = branch.children;
  const measurements = new Map([...model.index(document.root).keys()].map((id) => [id, { width: 100, height: 40 }]));
  const before = model.layout(document.root, measurements, "right");
  branch.offset = { x: 42, y: 71 };
  const restored = parse(document);
  const after = model.layout(restored.root, measurements, "right");
  for (const node of [branch, child]) {
    assert.equal(after.get(node.id).x - before.get(node.id).x, 42);
    assert.equal(after.get(node.id).y - before.get(node.id).y, 71);
  }
  assert.deepEqual(after.get(sibling.id), before.get(sibling.id));
  assert.equal(model.index(restored.root).get(branch.id).parent.id, document.root.id);
  branch.offset.x = model.limits.coordinate + 1;
  assert.throws(() => parse(document), /主题偏移无效/);
});

test("兼容无自由节点字段的旧文件，校验独立节点及坐标", () => {
  const document = model.blank();
  delete document.free;
  assert.equal(parse(document).free.length, 0);
  const independent = model.topic("自由节点", 2, [model.topic("自由分支")]);
  document.free = [{ x: 150, y: -90, node: independent }];
  const restored = parse(document);
  const entries = model.index(restored.root, restored.free);
  const sizes = new Map([...entries].map(([id]) => [id, { width: 100, height: 40 }]));
  const positions = model.layout(restored.root, sizes, "balanced", restored.free);
  const position = positions.get(independent.id);
  assert.equal(position.x, 100);
  assert.equal(position.y, -110);
  assert.equal(entries.get(independent.children[0].id).freeRoot, independent.id);
  document.free[0].x = 200000;
  assert.throws(() => parse(document), /坐标无效/);
  document.free[0].x = 150;
  independent.id = document.root.id;
  assert.throws(() => parse(document), /主题数据无效/);
});

test("复制合并祖先和后代的选择，保留备注、颜色与自由位置", () => {
  const document = model.clone(example);
  const parent = document.root.children[0];
  parent.note = "复制备注";
  const child = parent.children[0];
  const free = model.topic("浮动主题");
  document.free = [{ x: 15, y: -25, node: free }];
  const entries = model.index(document.root, document.free);
  const branches = model.copyBranches(entries, new Set([child.id, parent.id, free.id]), document.free);
  assert.equal(branches.length, 2);
  assert.equal(branches[0].node.children.length, 2);
  const source = JSON.stringify({ version: 1, documentId: "map", branches });
  const pasted = model.readClipboard(source, 1, 0);
  assert.equal(pasted.branches[0].node.note, "复制备注");
  assert.equal(pasted.branches[0].node.color, parent.color);
  assert.notEqual(pasted.branches[0].node.id, parent.id);
  assert.notEqual(pasted.branches[0].node.children[0].id, child.id);
  assert.equal(pasted.branches[1].position.x, 15);
  assert.equal(pasted.branches[1].position.y, -25);

  assert.throws(() => model.readClipboard(source, model.limits.nodes - 1, 0), /最多支持/);
  assert.throws(() => model.readClipboard(source, 1, model.limits.depth - 1), /最多支持/);
  assert.equal(parent.children.length, 2);
});

test("剪切的主题保留原 ID，已存在的 ID 会重新生成", () => {
  const node = model.topic("待移动主题", 2, [model.topic("随主题移动")]);
  node.note = "随主题移动的备注";
  const source = JSON.stringify({
    version: 1, documentId: "source", cut: true, branches: [{ node, position: null }],
  });
  const moved = model.readClipboard(source, 1, 0).branches[0].node;
  assert.equal(JSON.stringify(moved), JSON.stringify(node));
  const collision = model.readClipboard(source, 2, 0, new Set([node.id])).branches[0].node;
  assert.notEqual(collision.id, node.id);
  assert.equal(collision.children[0].id, node.children[0].id);
});

test("换父节点允许跨分支，但拒绝中心、重复挂载、循环和超深层级", () => {
  const document = model.clone(example);
  const [source, target] = document.root.children;
  const descendant = source.children[0];
  const free = model.topic("自由主题");
  document.free = [{ x: 0, y: 300, node: free }];
  let parent = target;
  let tooDeep;
  let atLimit;
  for (let depth = 2; depth <= model.limits.depth; depth++) {
    const child = model.topic(`第 ${depth} 层`);
    parent.children.push(child);
    parent = child;
    if (depth === model.limits.depth - 2) atLimit = child;
    if (depth === model.limits.depth - 1) tooDeep = child;
  }
  const entries = model.index(document.root, document.free);
  assert.equal(model.canReparent(entries, source.id, target.id), true);
  assert.equal(model.canReparent(entries, source.id, free.id), true);
  assert.equal(model.canReparent(entries, descendant.id, document.root.id), true);
  assert.equal(model.canReparent(entries, source.id, document.root.id), false);
  assert.equal(model.canReparent(entries, document.root.id, source.id), false);
  assert.equal(model.canReparent(entries, free.id, source.id), false);
  assert.equal(model.canReparent(entries, source.id, source.id), false);
  assert.equal(model.canReparent(entries, source.id, descendant.id), false);
  assert.equal(model.canReparent(entries, source.id, atLimit.id), true);
  assert.equal(model.canReparent(entries, source.id, tooDeep.id), false);
});

test("同级排序移除源位置后仍能按目标的上方或下方插入", () => {
  const document = model.clone(example);
  const [first, second, third, fourth] = document.root.children;
  const entries = model.index(document.root);
  const order = (source, target, place, adoptSide = false) =>
    model.siblingOrder(entries, source.id, target.id, place, adoptSide);
  for (const [source, target, place, from, to] of [
    [fourth, second, "before", 3, 1],
    [fourth, second, "after", 3, 2],
    [first, third, "before", 0, 1],
    [first, third, "after", 0, 2],
    [first, second, "before", 0, 0],
    [third, second, "after", 2, 2],
  ]) {
    const result = order(source, target, place);
    assert.equal(result.from, from);
    assert.equal(result.to, to);
    assert.equal(result.side, source.side);
  }
  assert.equal(order(fourth, first, "before", true).side, first.side);
  assert.equal(order(first, first, "before"), null);
  assert.equal(order(first, second.children[0], "after"), null);
  assert.equal(order(document.root, first, "before"), null);
});

test("一键整理清除偏移并规范根分支方向，重复调用无变化", () => {
  const document = model.clone(example);
  const entries = model.index(document.root);
  const measurements = new Map([...entries.keys()].map((id) => [id, { width: 100, height: 40 }]));
  const clean = model.layout(document.root, measurements, "right");
  const [first, second] = document.root.children;
  document.root.offset = { x: 1, y: 2 };
  first.offset = { x: 50, y: 20 };
  first.children[0].offset = { x: -8, y: 9 };
  second.children[1].offset = { x: 4, y: -6 };
  assert.equal(model.tidy(document, measurements, model.appearanceFor(document)), true);
  for (const { node } of entries.values()) assert.equal(Object.hasOwn(node, "offset"), false);
  assert.ok(document.root.children.every((child) => child.side === "right"));
  const restored = model.layout(document.root, measurements, "right");
  for (const [id, box] of clean) {
    assert.equal(restored.get(id).x, box.x);
    assert.equal(restored.get(id).y, box.y);
  }
  assert.equal(model.tidy(document, measurements, model.appearanceFor(document)), false);

  const balanced = model.clone(example);
  const balancedEntries = model.index(balanced.root);
  const balancedSizes = new Map([...balancedEntries.keys()].map((id) => [id, { width: 100, height: 40 }]));
  balanced.layout = "balanced";
  const order = balanced.root.children.map((child) => child.id);
  for (const child of balanced.root.children) child.side = "right";
  assert.equal(model.tidy(balanced, balancedSizes, model.appearanceFor(balanced)), true);
  assert.deepEqual(Array.from(balanced.root.children, (child) => child.id), Array.from(order));
  assert.deepEqual(Array.from(balanced.root.children, (child) => child.side), ["right", "left", "right", "left"]);
  const positions = model.layout(balanced.root, balancedSizes, "balanced");
  const rootBox = positions.get(balanced.root.id);
  assert.ok(positions.get(balanced.root.children[0].id).x > rootBox.x);
  assert.ok(positions.get(balanced.root.children[1].id).x < rootBox.x);
  assert.equal(model.tidy(balanced, balancedSizes, model.appearanceFor(balanced)), false);
});

test("一键整理按画面顺序排列自由节点，按子树高度对齐并保持其他字段", () => {
  const document = model.blank();
  document.title = "整理测试";
  document.theme = "briefing";
  document.lineStyle = "elbow";
  document.appearance = { horizontalGap: 60, verticalGap: 20 };
  const first = model.topic("主分支一");
  const second = model.topic("主分支二");
  document.root.children.push(first, second);
  first.offset = { x: 33, y: -22 };
  second.side = "left";
  const one = model.topic("自由一");
  const two = model.topic("自由二");
  const three = model.topic("自由三");
  two.note = "保留备注";
  two.color = 3;
  two.width = 180;
  one.children.push(model.topic("自由一子一"), model.topic("自由一子二"), model.topic("自由一子三"));
  document.free = [
    { x: 0, y: 300, node: one },
    { x: 20, y: 100, node: two },
    { x: 10, y: 100, node: three },
  ];
  document.relations = [{ id: "relation-1", from: first.id, to: second.id, label: "", color: 2, style: "curved" }];
  const entries = model.index(document.root, document.free);
  const measurements = new Map([...entries.keys()].map((id) => [id, { width: 90, height: 40 }]));
  measurements.set(one.id, { width: 110, height: 40 });
  measurements.set(two.id, { width: 180, height: 40 });
  measurements.set(three.id, { width: 70, height: 40 });
  for (const child of one.children) measurements.set(child.id, { width: 80, height: 30 });
  const appearance = model.appearanceFor(document);
  const preserved = model.clone(document);
  assert.equal(model.tidy(document, measurements, appearance), true);
  assert.deepEqual(Array.from(document.free, ({ node }) => node.id), [three.id, two.id, one.id]);
  assert.equal(first.offset, undefined);
  assert.equal(document.title, preserved.title);
  assert.equal(document.theme, preserved.theme);
  assert.equal(document.lineStyle, preserved.lineStyle);
  assert.equal(JSON.stringify(document.appearance), JSON.stringify(preserved.appearance));
  assert.equal(JSON.stringify(document.relations), JSON.stringify(preserved.relations));
  assert.equal(two.note, "保留备注");
  assert.equal(two.color, 3);
  assert.equal(two.width, 180);

  const main = model.layout(document.root, measurements, "right", [], appearance);
  const boxes = [...main.values()];
  const mainRight = Math.max(...boxes.map(({ x, width }) => x + width));
  const mainTop = Math.min(...boxes.map(({ y }) => y));
  const all = model.layout(document.root, measurements, "right", document.free, appearance);
  const left = mainRight + appearance.horizontalGap + 16;
  const extent = (node) => {
    let top = Infinity;
    let bottom = -Infinity;
    (function visit(current) {
      const box = all.get(current.id);
      top = Math.min(top, box.y);
      bottom = Math.max(bottom, box.y + box.height);
      current.children.forEach(visit);
    })(node);
    return { top, bottom };
  };
  let top = mainTop;
  for (const item of document.free) {
    const rootBox = all.get(item.node.id);
    assert.equal(rootBox.x, left);
    assert.ok(rootBox.x > mainRight);
    const span = extent(item.node);
    assert.equal(span.top, top);
    top = span.bottom + appearance.verticalGap;
  }
  const snapshot = model.clone(document);
  assert.equal(model.tidy(document, measurements, appearance), false);
  assert.equal(JSON.stringify(document), JSON.stringify(snapshot));
});

test("一键整理遵守折叠高度且不展开折叠分支", () => {
  const document = model.blank();
  const open = model.topic("展开分支");
  const folded = model.topic("折叠分支");
  folded.children.push(model.topic("折叠子一"), model.topic("折叠子二"), model.topic("折叠子三"));
  const sizes = new Map([document.root, open, folded, ...folded.children].map((node) => [node.id, { width: 100, height: 40 }]));
  document.free = [{ x: 0, y: 50, node: open }, { x: 500, y: 300, node: folded }];
  const collapsed = new Set([folded.id]);
  const appearance = { ...model.appearanceDefaults, verticalGap: 12, horizontalGap: 44 };
  const mainTop = model.layout(document.root, sizes, "right", [], appearance, collapsed).get(document.root.id).y;
  assert.equal(model.tidy(document, sizes, appearance, collapsed), true);
  assert.equal(collapsed.has(folded.id), true);
  assert.equal(folded.children.length, 3);
  assert.deepEqual(Array.from(document.free, ({ node }) => node.id), [open.id, folded.id]);
  const all = model.layout(document.root, sizes, "right", document.free, appearance, collapsed);
  assert.equal(all.get(open.id).y, mainTop);
  assert.equal(all.get(folded.id).y, mainTop + 40 + 12);
  assert.equal(all.has(folded.children[0].id), false);
});
