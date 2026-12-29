"use strict";

const MindMap = (() => {
  const colors = [
    { name: "奶油黄", solid: "#f5dda0", edge: "#d7b979", surface: "#41392c", ink: "#fff1ce" },
    { name: "玫瑰粉", solid: "#f3b7c9", edge: "#db91ad", surface: "#41313c", ink: "#ffdeeb" },
    { name: "薰衣草", solid: "#cbbcf6", edge: "#a995df", surface: "#35304a", ink: "#eee5ff" },
    { name: "薄荷绿", solid: "#aee1ce", edge: "#77bea7", surface: "#293e3b", ink: "#d3f7ec" },
    { name: "晴空蓝", solid: "#b0d2f4", edge: "#82afd7", surface: "#2b3a4c", ink: "#dceeff" },
    { name: "杏橙色", solid: "#f5c3a5", edge: "#d7a280", surface: "#43352f", ink: "#ffe6d8" },
  ];
  const palette = (ink, entries) => entries.map(([name, solid, edge, surface]) => ({ name, solid, edge, surface, ink }));
  const defaultTheme = "classic";
  const themes = {
    classic: {
      name: "经典夜色", background: "#171a20", grid: "#4c50605e",
      primaryInk: "#231d2b", labelBackground: "#252336", labelInk: "#f0eef7", colors,
    },
    briefing: {
      name: "政务汇报", background: "#fffdf9", grid: "#a58c7340", showGrid: false,
      root: { solid: "#83232e", ink: "#ffffff" },
      primaryInk: "#ffffff", labelBackground: "#fffaf2", labelInk: "#422a27",
      colors: palette("#29272a", [
        ["绛红", "#912d39", "#912d39", "#fcf2f1"],
        ["朱砂", "#9f343c", "#9f343c", "#fbefee"],
        ["藏蓝", "#284465", "#36567b", "#f0f4f8"],
        ["松墨", "#2e5550", "#3d6863", "#edf5f2"],
        ["赭金", "#775322", "#9a713d", "#faf3e6"],
        ["黛青", "#374d60", "#4d677b", "#f0f4f7"],
      ]),
    },
    goldenGrid: {
      name: "暖黄方格", background: "#fdf5dd", grid: "#dec67035", gridStyle: "lines",
      root: { solid: "#c65706", ink: "#ffffff" },
      primaryInk: "#18120c", labelBackground: "#fffdf8", labelInk: "#262018",
      branch: "outline", detail: "outline",
      colors: palette("#18120c", [
        ["玫粉", "#fffdf9", "#e63379", "transparent"],
        ["亮橙", "#fffdf9", "#db6c14", "transparent"],
        ["金黄", "#fffdf9", "#b78a00", "transparent"],
        ["翠绿", "#fffdf9", "#15966f", "transparent"],
        ["靛蓝", "#fffdf9", "#536bea", "transparent"],
        ["紫罗兰", "#fffdf9", "#8a5ac6", "transparent"],
      ]),
    },
    pastelNight: {
      name: "暗夜粉彩", background: "#0e101d", grid: "#8b91ba40", showGrid: false,
      root: { solid: "#e6faff", ink: "#101521" },
      primaryInk: "#101521", labelBackground: "#23273f", labelInk: "#f8faff",
      detail: "underline",
      colors: palette("#f8faff", [
        ["冰青", "#a4e6e5", "#a4e6e5", "transparent"],
        ["樱粉", "#f6aaba", "#f6aaba", "transparent"],
        ["丁香", "#beb5eb", "#beb5eb", "transparent"],
        ["海沫", "#a7e4da", "#a7e4da", "transparent"],
        ["冰蓝", "#b0cdf5", "#b0cdf5", "transparent"],
        ["杏粉", "#f9caaa", "#f9caaa", "transparent"],
      ]),
    },
    garden: {
      name: "清新绿意", background: "#fdfefd", grid: "#70a48b40", showGrid: false,
      root: { solid: "#105721", ink: "#ffffff" },
      primaryInk: "#ffffff", labelBackground: "#f6fcf7", labelInk: "#1f4635",
      detail: "plain",
      colors: palette("#262d29", [
        ["橄榄绿", "#527a28", "#6d9842", "transparent"],
        ["嫩绿", "#597e2d", "#7dae41", "transparent"],
        ["草木绿", "#267545", "#46a36a", "transparent"],
        ["青碧", "#007876", "#008f8d", "transparent"],
        ["湖绿", "#006f81", "#00859a", "transparent"],
        ["杉绿", "#3e7156", "#5a9476", "transparent"],
      ]),
    },
    aqua: {
      name: "晴蓝描边", background: "#90d7e8", grid: "#284e7440", showGrid: false,
      root: { solid: "#232f53", ink: "#ffffff" },
      primaryInk: "#14223b", labelBackground: "#d6f3fa", labelInk: "#14223b",
      branch: "outline", detail: "outline", treeEdge: "#232f53",
      colors: palette("#14223b", [
        ["靛青", "transparent", "#232f53", "transparent"],
        ["深莓", "transparent", "#793351", "transparent"],
        ["藏紫", "transparent", "#513f82", "transparent"],
        ["墨绿", "transparent", "#225c4a", "transparent"],
        ["深蓝", "transparent", "#1f5387", "transparent"],
        ["赭石", "transparent", "#82482c", "transparent"],
      ]),
    },
    midnight: {
      name: "深空渐变", background: "#080b18", gradient: ["#020304", "#052235", "#19103b"],
      grid: "#91add140", showGrid: false,
      root: { solid: "#f5f8fc", ink: "#0e1725" },
      primaryInk: "#0d1623", labelBackground: "#242b48", labelInk: "#f1f5fc",
      detail: "flat", treeEdge: "#83bffc",
      colors: colors.map((color) => ({ ...color, solid: "#83bffc", surface: "#ffffff26", ink: "#f2f5fc" })),
    },
  };
  const retiredThemes = new Set(["mist", "paper", "forest"]);
  const appearanceDefaults = { horizontalGap: 44, verticalGap: 16, grid: true };
  const appearanceLimits = { horizontalGap: [24, 160], verticalGap: [8, 80] };
  const themeFor = (doc) => Object.hasOwn(themes, doc.theme) ? themes[doc.theme] : themes[defaultTheme];

  function appearanceFor(doc) {
    const theme = themeFor(doc);
    return {
      ...appearanceDefaults, background: theme.background, grid: theme.showGrid ?? appearanceDefaults.grid,
      ...doc.appearance, gradient: doc.appearance?.background === undefined ? theme.gradient : undefined,
    };
  }

  function topicVisual(theme, depth, index) {
    const color = theme.colors[index];
    const root = depth === 0 ? theme.root : undefined;
    const edge = theme.treeEdge ?? color.edge;
    const shape = depth === 0 ? "solid" : depth === 1 ? theme.branch ?? "solid" : theme.detail ?? "card";
    const background = {
      solid: root?.solid ?? color.solid, outline: depth === 1 ? color.solid : color.surface,
      card: color.surface, flat: color.surface, plain: "transparent", underline: "transparent",
    }[shape];
    const border = {
      solid: background, outline: edge, card: `${edge}65`,
      flat: "transparent", plain: "transparent", underline: edge,
    }[shape];
    const ink = root?.ink ?? (depth < 2 ? theme.primaryInk : color.ink);
    return { shape, background, border, ink, edge };
  }

  const defaultLineStyle = "rounded";
  const lineStyles = [
    ["arc", "弧形"],
    ["straight", "直线"],
    ["smooth", "平滑曲线"],
    ["elbow", "直角折线"],
    ["rounded", "圆角折线"],
    ["angled", "斜角折线"],
    ["curved", "曲线分叉"],
    ["fan", "扇形曲线"],
    ["bus", "靠边折线"],
    ["soft", "柔和折线"],
  ];
  const limits = { nodes: 500, depth: 32, coordinate: 100000, minTopicWidth: 32, maxTopicWidth: 800 };
  const relationStyles = [["curved", "曲线"], ["dashed", "虚线"], ["straight", "直线"]];
  const clone = (value) => JSON.parse(JSON.stringify(value));
  const validLineStyle = (style) => lineStyles.some(([id]) => id === style);

  function topic(text, color = null, children = [], side = "right") {
    const id = globalThis.crypto?.randomUUID?.() ?? `topic-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    return { id, text, note: "", color, side, children };
  }

  function example() {
    const root = topic("文公系统", 0, [
      topic("督办立项", 1, [topic("起草督办事项"), topic("批量导入")]),
      topic("任务分办与异议处理", 2, [topic("按部门分派"), topic("登记与复核异议")], "left"),
      topic("承办与审核", 3, [topic("待办事项"), topic("提交审核")]),
      topic("督办监控", 4, [topic("部门任务库", null, [topic("查看本部门在办与办结事项")]), topic("督办工作台", null, [topic("查看分管范围内的督办事项")])], "left"),
    ]);
    return { version: 1, title: "文公系统", layout: "right", lineStyle: defaultLineStyle, root, free: [] };
  }

  function blank() {
    return { version: 1, title: "未命名导图", layout: "right", lineStyle: defaultLineStyle, root: topic("中心主题", 0), free: [] };
  }

  function nodeReader(existingCount = 0) {
    const used = new Set();
    function read(node, depth) {
      if (depth > limits.depth || existingCount + used.size >= limits.nodes) throw new Error("导图最多支持 500 个主题、32 层分支。");
      if (!node || typeof node.id !== "string" || !node.id || node.id.length > 100 || used.has(node.id) ||
          typeof node.text !== "string" || !node.text.trim() || node.text.length > 160 ||
          typeof node.note !== "string" || node.note.length > 2000 || !Array.isArray(node.children) ||
          (node.color !== null && (!Number.isInteger(node.color) || !colors[node.color])) ||
          !["left", "right"].includes(node.side)) {
        throw new Error("导图中的主题数据无效。");
      }
      if (node.width !== undefined && (!Number.isInteger(node.width) ||
          node.width < limits.minTopicWidth || node.width > limits.maxTopicWidth)) {
        throw new Error("导图中的主题宽度无效。");
      }
      used.add(node.id);
      return {
        id: node.id, text: node.text, note: node.note, color: node.color, side: node.side,
        children: node.children.map((child) => read(child, depth + 1)),
        ...(node.width === undefined ? {} : { width: node.width }),
        ...(node.offset === undefined ? {} : { offset: readPosition(node.offset, "主题偏移无效。") }),
      };
    }
    return read;
  }

  function readPosition(position, message = "自由节点坐标无效。") {
    if (!position || ![position.x, position.y].every((value) => Number.isFinite(value) && Math.abs(value) <= limits.coordinate)) {
      throw new Error(message);
    }
    return { x: position.x, y: position.y };
  }

  function parse(source) {
    const doc = JSON.parse(source);
    if (doc?.version !== 1 || typeof doc.title !== "string" || !doc.title.trim() || doc.title.length > 60 ||
        !["right", "balanced"].includes(doc.layout)) {
      throw new Error("请选择有效的枝序导图 JSON 文件。");
    }
    const lineStyle = doc.lineStyle === undefined ? defaultLineStyle : doc.lineStyle;
    if (!validLineStyle(lineStyle)) throw new Error("导图中的连线样式无效。");
    const read = nodeReader();
    const root = read(doc.root, 0);
    const free = doc.free === undefined ? [] : doc.free;
    if (!Array.isArray(free)) throw new Error("自由节点数据无效。");
    const floating = free.map((item) => ({ ...readPosition(item), node: read(item.node, 0) }));
    const result = { version: 1, title: doc.title, layout: doc.layout, lineStyle, root, free: floating };
    if (doc.theme !== undefined && !retiredThemes.has(doc.theme)) {
      if (typeof doc.theme !== "string" || !Object.hasOwn(themes, doc.theme)) throw new Error("导图主题预设无效。");
      result.theme = doc.theme;
    }
    if (doc.appearance !== undefined) {
      const values = doc.appearance;
      if (!values || typeof values !== "object" || Array.isArray(values)) throw new Error("导图外观设置无效。");
      const appearance = {};
      if (values.background !== undefined) {
        if (typeof values.background !== "string" || !/^#[0-9a-f]{6}$/i.test(values.background)) throw new Error("导图背景色无效。");
        appearance.background = values.background.toLowerCase();
      }
      if (values.grid !== undefined) {
        if (typeof values.grid !== "boolean") throw new Error("导图网格设置无效。");
        appearance.grid = values.grid;
      }
      for (const [field, [min, max]] of Object.entries(appearanceLimits)) {
        const value = values[field];
        if (value === undefined) continue;
        if (!Number.isInteger(value) || value < min || value > max) throw new Error("导图分支间距无效。");
        appearance[field] = value;
      }
      if (Object.keys(appearance).length) result.appearance = appearance;
    }
    if (doc.relations !== undefined) {
      readAnnotations(doc, result, index(root, floating));
    }
    return result;
  }

  function index(root, free = []) {
    const entries = new Map();
    function visit(node, parent, depth, color, freeRoot) {
      const actualColor = node.color ?? color;
      entries.set(node.id, { node, parent, depth, color: actualColor, freeRoot });
      node.children.forEach((child) => visit(child, node, depth + 1, actualColor, freeRoot));
    }
    visit(root, null, 0, 0, null);
    free.forEach(({ node }) => visit(node, null, 0, 0, node.id));
    return entries;
  }

  function readAnnotations(source, result, entries) {
    const ids = new Set();
    const pairs = new Set();
    const error = "导图中的关系线数据无效。";
    if (!Array.isArray(source.relations) || source.relations.length > limits.nodes) throw new Error(error);
    result.relations = source.relations.map((item) => {
      if (!item || typeof item.id !== "string" || !item.id || item.id.length > 100 || ids.has(item.id) ||
          typeof item.label !== "string" || item.label.length > 120 || !Number.isInteger(item.color) || !colors[item.color]) {
        throw new Error(error);
      }
      const { id, label, color } = item;
      ids.add(id);
      const { from, to, style } = item;
      if (from === to || !entries.has(from) || !entries.has(to) || !relationStyles.some(([value]) => value === style)) {
        throw new Error(error);
      }
      const pair = JSON.stringify([from, to].sort());
      if (pairs.has(pair)) throw new Error(error);
      pairs.add(pair);
      return { id, from, to, label, color, style };
    });
  }

  function reconcileAnnotations(document, entries) {
    if (document.relations) {
      document.relations = document.relations.filter(({ from, to }) => entries.has(from) && entries.has(to));
    }
  }

  function canReparent(entries, sourceId, targetId) {
    const source = entries.get(sourceId);
    const target = entries.get(targetId);
    if (!source?.parent || !target || source.parent.id === targetId) return false;
    for (let ancestor = target; ancestor; ancestor = entries.get(ancestor.parent?.id)) {
      if (ancestor.node.id === sourceId) return false;
    }
    function branchDepth(node) {
      return node.children.reduce((height, child) => Math.max(height, 1 + branchDepth(child)), 0);
    }
    return target.depth + 1 + branchDepth(source.node) <= limits.depth;
  }

  function siblingOrder(entries, sourceId, targetId, placement, adoptTargetSide) {
    const source = entries.get(sourceId);
    const target = entries.get(targetId);
    if (!source?.parent || sourceId === targetId || target?.parent !== source.parent) return null;
    const siblings = source.parent.children;
    const from = siblings.indexOf(source.node);
    const targetIndex = siblings.indexOf(target.node);
    const to = targetIndex + Number(placement === "after") - Number(from < targetIndex);
    return { from, to, side: adoptTargetSide ? target.node.side : source.node.side };
  }

  function copyBranches(entries, selectedIds, free) {
    const anchors = new Map(free.map(({ node, x, y }) => [node.id, { x, y }]));
    const branches = [];
    for (const [id, entry] of entries) {
      if (!selectedIds.has(id)) continue;
      let ancestor = entry.parent;
      while (ancestor && !selectedIds.has(ancestor.id)) ancestor = entries.get(ancestor.id).parent;
      if (ancestor) continue;
      branches.push({ node: { ...entry.node, color: entry.color }, position: anchors.get(id) ?? null });
    }
    return branches;
  }

  function readClipboard(source, existingCount, targetDepth, occupied = new Set()) {
    const payload = JSON.parse(source);
    if (payload?.version !== 1 || typeof payload.documentId !== "string" ||
        !Array.isArray(payload.branches) || !payload.branches.length || payload.branches.length > limits.nodes) {
      throw new Error("剪贴板中的主题数据无效。");
    }
    const read = nodeReader(existingCount);
    function prepareNode(node) {
      const children = node.children.map(prepareNode);
      if (payload.cut === true && !occupied.has(node.id)) return { ...node, children };
      const result = topic(node.text, node.color, children, node.side);
      result.note = node.note;
      if (node.width !== undefined) result.width = node.width;
      if (node.offset !== undefined) result.offset = node.offset;
      return result;
    }
    const branches = payload.branches.map((branch) => {
      const position = branch?.position === null ? null : readPosition(branch?.position);
      const node = read(branch.node, position ? 0 : targetDepth + 1);
      return { node: prepareNode(node), position };
    });
    return { branches, documentId: payload.documentId };
  }

  function searchTopics(entries, query, replacement) {
    if (!query) return [];
    const pattern = new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "giu");
    const matches = [];
    for (const { node } of entries.values()) {
      for (const field of ["text", "note"]) {
        const source = node[field];
        const match = source.matchAll(pattern).next().value;
        if (!match) continue;
        const value = replacement === undefined ? source : source.replace(pattern, () => replacement);
        matches.push({ node, field, source, index: match.index, length: match[0].length, value });
      }
    }
    return matches;
  }

  function layout(root, measurements, mode, free = [], appearance = appearanceDefaults, collapsed = new Set()) {
    const positions = new Map();
    const spans = new Map();
    const { verticalGap, horizontalGap } = appearance;
    const childrenOf = (node) => collapsed.has(node.id) ? [] : node.children;
    function height(node) {
      const children = childrenOf(node);
      const childrenHeight = children.reduce((sum, child) => sum + height(child), 0);
      const span = Math.max(measurements.get(node.id).height, childrenHeight + verticalGap * (children.length - 1));
      spans.set(node.id, span);
      return span;
    }
    height(root);

    const rootSize = measurements.get(root.id);
    positions.set(root.id, { x: -rootSize.width / 2, y: -rootSize.height / 2, ...rootSize });
    function place(children, parent, direction, gap, distance) {
      const groupHeight = children.reduce((sum, child) => sum + spans.get(child.id), 0) + gap * (children.length - 1);
      let top = parent.y + (parent.height - groupHeight) / 2;
      children.forEach((child) => {
        const size = measurements.get(child.id);
        const span = spans.get(child.id);
        const x = direction === 1 ? parent.x + parent.width + distance : parent.x - distance - size.width;
        const box = {
          x: x + (child.offset?.x ?? 0),
          y: top + (span - size.height) / 2 + (child.offset?.y ?? 0),
          ...size,
          direction,
        };
        positions.set(child.id, box);
        place(childrenOf(child), box, direction, verticalGap, horizontalGap);
        top += span + gap;
      });
    }
    const rootChildren = childrenOf(root);
    const left = mode === "balanced" ? rootChildren.filter((child) => child.side === "left") : [];
    const right = mode === "balanced" ? rootChildren.filter((child) => child.side === "right") : rootChildren;
    place(left, positions.get(root.id), -1, verticalGap + 14, horizontalGap + 16);
    place(right, positions.get(root.id), 1, verticalGap + 14, horizontalGap + 16);
    for (const { node, x, y } of free) {
      height(node);
      const size = measurements.get(node.id);
      const box = { x: x - size.width / 2, y: y - size.height / 2, ...size };
      positions.set(node.id, box);
      place(childrenOf(node), box, 1, verticalGap, horizontalGap);
    }
    return positions;
  }

  function roundedFork(parent, children, direction) {
    const start = direction === 1 ? parent.x + parent.width : parent.x;
    const startY = parent.y + parent.height / 2;
    const endpoints = children.map((child) => ({
      child,
      x: direction === 1 ? child.x : child.x + child.width,
      y: child.y + child.height / 2,
    })).filter(({ x }) => direction * (x - start) >= 12);
    if (endpoints.length < 2) return null;

    const clearance = Math.min(...endpoints.map(({ x }) => direction * (x - start)));
    const spine = start + direction * Math.min(28, clearance * .4);
    const branches = new Map();
    const joins = [startY];
    for (const { child, x, y } of endpoints) {
      const radius = Math.min(10, Math.abs(y - startY), Math.abs(x - spine) / 2);
      const joinY = y - Math.sign(y - startY) * radius;
      joins.push(joinY);
      const turn = radius ? ` Q ${spine} ${y} ${spine + direction * radius} ${y}` : "";
      branches.set(child, `M ${spine} ${joinY}${turn} H ${x}`);
    }
    const top = Math.min(...joins);
    const bottom = Math.max(...joins);
    const vertical = top === bottom ? "" : ` M ${spine} ${top} V ${bottom}`;
    return { trunk: `M ${start} ${startY} H ${spine}${vertical}`, branches, spine };
  }

  function edgePath(parent, child, style = defaultLineStyle) {
    const direction = child.direction;
    const start = direction === 1 ? parent.x + parent.width : parent.x;
    const end = direction === 1 ? child.x : child.x + child.width;
    const startY = parent.y + parent.height / 2;
    const endY = child.y + child.height / 2;
    const move = `M ${start} ${startY}`;
    const x = (fraction) => start + (end - start) * fraction;
    const mid = x(0.5);
    if (Math.abs(endY - startY) < 2 || style === "straight") return `${move} L ${end} ${endY}`;

    switch (style) {
      case "arc":
        return `${move} H ${x(0.2)} Q ${x(0.25)} ${endY} ${end} ${endY}`;
      case "smooth":
        return `${move} C ${x(0.6)} ${startY} ${x(0.4)} ${endY} ${end} ${endY}`;
      case "elbow":
        return `${move} H ${mid} V ${endY} H ${end}`;
      case "angled":
        return `${move} H ${x(0.24)} L ${x(0.78)} ${endY} H ${end}`;
      case "curved":
        return `${move} H ${x(0.26)} C ${x(0.43)} ${startY} ${x(0.47)} ${endY} ${end} ${endY}`;
      case "fan":
        return `${move} Q ${x(0.48)} ${startY} ${end} ${endY}`;
      case "bus":
        return `${move} H ${x(0.84)} V ${endY} H ${end}`;
      case "soft":
        return `${move} H ${x(0.18)} C ${x(0.72)} ${startY} ${x(0.28)} ${endY} ${x(0.82)} ${endY} H ${end}`;
    }

    const down = Math.sign(endY - startY);
    const radius = Math.min(13, Math.abs(endY - startY) / 2, Math.abs(end - start) / 4);
    return `${move} H ${mid - direction * radius} Q ${mid} ${startY} ${mid} ${startY + down * radius} V ${endY - down * radius} Q ${mid} ${endY} ${mid + direction * radius} ${endY} H ${end}`;
  }

  function tidy(document, measurements, appearance = appearanceDefaults, collapsed = new Set()) {
    let changed = false;
    function clearOffset(node) {
      if (Object.hasOwn(node, "offset")) {
        delete node.offset;
        changed = true;
      }
      node.children.forEach(clearOffset);
    }
    clearOffset(document.root);
    document.root.children.forEach((child, index) => {
      const side = document.layout === "balanced" ? (index % 2 === 0 ? "right" : "left") : "right";
      if (child.side !== side) {
        child.side = side;
        changed = true;
      }
    });

    const free = Array.isArray(document.free) ? document.free : [];
    const ordered = free
      .map((item, index) => ({ item, index }))
      .sort((first, second) => first.item.y - second.item.y || first.item.x - second.item.x || first.index - second.index)
      .map(({ item }) => item);
    ordered.forEach(({ node }) => clearOffset(node));

    const { horizontalGap, verticalGap } = appearance;
    const childrenOf = (node) => collapsed.has(node.id) ? [] : node.children;
    function height(node) {
      const children = childrenOf(node);
      const childrenHeight = children.reduce((sum, child) => sum + height(child), 0);
      return Math.max(measurements.get(node.id).height, childrenHeight + verticalGap * (children.length - 1));
    }
    const main = layout(document.root, measurements, document.layout, [], appearance, collapsed);
    let mainRight = -Infinity;
    let mainTop = Infinity;
    for (const box of main.values()) {
      mainRight = Math.max(mainRight, box.x + box.width);
      mainTop = Math.min(mainTop, box.y);
    }
    const clamp = (value) => Math.max(-limits.coordinate, Math.min(limits.coordinate, value));
    let cursor = mainTop;
    for (const item of ordered) {
      const size = measurements.get(item.node.id);
      const span = height(item.node);
      const x = clamp(mainRight + horizontalGap + 16 + size.width / 2);
      const y = clamp(cursor + span / 2);
      if (item.x !== x || item.y !== y) {
        item.x = x;
        item.y = y;
        changed = true;
      }
      cursor += span + verticalGap;
    }
    if (Array.isArray(document.free) && ordered.some((item, index) => item !== free[index])) {
      document.free = ordered;
      changed = true;
    }
    return changed;
  }

  return {
    colors, themes, defaultTheme, themeFor, appearanceFor, topicVisual, appearanceDefaults, appearanceLimits,
    lineStyles, relationStyles, limits, clone, topic, example, blank, parse, index,
    reconcileAnnotations, canReparent, siblingOrder, copyBranches, readClipboard, searchTopics, layout, tidy, edgePath, roundedFork,
  };
})();
