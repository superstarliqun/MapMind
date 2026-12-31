"use strict";
import MindMap from "../core/model";
import MapAnnotations from "../core/annotations";
import MapExport from "../core/map-export";


const $ = (id: string): any => document.getElementById(id) as any;
const board = $("board");
const panLayer = $("canvas-pan-layer");
const world = $("world");
const editorControls = $("editor-controls");
const canvasControls = ".editor-controls, .board-footer, #context-actions, textarea";
const libraryHome = $("library-home");
const libraryContext = $("library-context");
const nodeLayer = $("nodes");
const branchToggleLayer = $("branch-toggles");
const branchToggles = new Map();
const branchAnchors = new WeakMap();
const connections = $("connections");
const annotationLayer = $("annotations");
const relationSettings = $("relation-settings");
const relationLabel = $("annotation-label");
const relationPreview = $("relation-preview");
const collapsedCanvas = new Set();
const svgNamespace = "http://www.w3.org/2000/svg";
const storageKey = "zhixu.mindmap.v1";
const viewportKey = "zhixu.viewport.v1";
const versionsKey = "zhixu.versions.v1.";
const clipboardType = "application/x-zhixu-topics+json";
const clipboardKey = "zhixu.node-clipboard.v1";
const trashRoute = "#library=trash";
const undoStack = [];
const redoStack = [];
const libraryDate = new Intl.DateTimeFormat("zh-CN", { dateStyle: "medium", timeStyle: "short" });
const libraryNameOrder = new Intl.Collator("zh-CN", { numeric: true });
const view = { x: 0, y: 0, zoom: 1 };
const worldOrigin = { x: 0, y: 0 };
let viewFrame = null;
let viewSaveTimer;
let displayedZoom;
let library: any = createEmptyLibrary();
let activeId = null;
let listingRevision = 0;
let libraryContextTrigger;
let pendingTrashDeletion;
let workspace = null;
let fileMode = false;
let saveTimer = null;
let pendingWrite = null;
let writeChain = Promise.resolve();
let writesInFlight = 0;
let selection = null;
let selectedIds = new Set<string>();
let menuPoint;
let menuTarget;
let nodeClipboard = restoreClipboard();
let pendingClipboard;
let entries;
let positions;
let measurements;
let topicElements = new Map();
let treeLines = new Map();
let annotationShapes = [];
let relationSource;
let relationTrack = [];
let relationSampleStep = 6;
let relationTarget;
let editedRelationId;
let searchRoot;
let searchIndex = 0;
let searchMatches = [];
let editor;
let drag;
let dropMotion;
let contextHold;
let toastTimer;
let boardWidth = board.clientWidth;
let boardHeight = board.clientHeight;

function createEmptyLibrary() {
  return {
    documents: new Map(), trash: new Map(), modified: new Map(),
    meta: new Map(), trashMeta: new Map(), invalid: [], trashInvalid: [],
    directory: "", trashDirectory: "",
  };
}

function restoreLocal(): any {
  const result = createEmptyLibrary();
  const { documents, trash, modified } = result;
  try {
    const stored = localStorage.getItem(storageKey);
    if (stored) {
      const data = JSON.parse(stored);
      if (Array.isArray(data.documents)) {
        for (const [items, collection] of [[data.documents, documents], [data.trash, trash]]) {
          if (!Array.isArray(items)) continue;
          for (const item of items) {
            if (!Array.isArray(item)) continue;
            const [id, source] = item;
            try {
              if (typeof id === "string") collection.set(id, MindMap.parse(JSON.stringify(source)));
            } catch {
              // Restore valid maps even if another saved map is malformed.
            }
          }
        }
        for (const item of Array.isArray(data.modified) ? data.modified : []) {
          if (Array.isArray(item) && typeof item[0] === "string" && Number.isFinite(item[1])) modified.set(item[0], item[1]);
        }
        return { ...result, persisted: true };
      } else {
        const legacy = MindMap.parse(stored);
        documents.set(legacy.root.id, legacy);
        return { ...result, persisted: true };
      }
    }
  } catch {
    // Unavailable or invalid storage starts with an empty library.
  }
  return { ...result, persisted: false };
}

function setSaveStatus(message, failed = false) {
  $("save-status").classList.toggle("error", failed);
  $("save-text").textContent = message;
  $("save-backup").hidden = !failed;
}

async function apiRequest(pathname: string, { method = "GET", body = undefined }: { method?: string; body?: any } = {}): Promise<any> {
  const headers = body === undefined ? undefined : { "Content-Type": "application/json" };
  const response = await fetch(`/api${pathname}`, { method, headers, body });
  let payload = null;
  try {
    payload = await response.json();
  } catch {
    payload = null;
  }
  if (!response.ok) {
    const error = new Error(payload?.error || `本地文件服务请求失败（${response.status}）。`);
    (error as any).status = response.status;
    throw error;
  }
  if (!payload || typeof payload !== "object") throw new Error("本地文件服务返回的数据无效。");
  return payload;
}

async function fetchFileLibrary() {
  try {
    const [list, trash] = await Promise.all([apiRequest("/maps"), apiRequest("/trash")]);
    if (!Array.isArray(list.maps) || !Array.isArray(trash.maps)) return null;
    return { list, trash };
  } catch {
    return null;
  }
}

function applyFileListing(list, trashList, { reset = false } = {}) {
  if (reset) {
    library.meta.clear();
    library.trashMeta.clear();
  }
  for (const item of list.maps) {
    if (!item || typeof item.file !== "string") continue;
    const modified = Number.isFinite(item.modified) ? item.modified : Date.now();
    const current = library.meta.get(item.file);
    const pendingActive = item.file === activeId && (saveTimer || pendingWrite?.id === item.file || writesInFlight > 0);
    library.meta.set(item.file, {
      title: pendingActive && current ? current.title : item.title || current?.title || item.file,
      modified: pendingActive && current ? current.modified : modified,
    });
    if (!pendingActive) library.modified.set(item.file, modified);
  }
  library.trashMeta.clear();
  for (const item of trashList.maps) {
    if (!item || typeof item.file !== "string") continue;
    library.trashMeta.set(item.file, {
      title: item.title || item.file,
      modified: Number.isFinite(item.modified) ? item.modified : Date.now(),
    });
  }
  library.invalid = Array.isArray(list.invalid) ? list.invalid : [];
  library.trashInvalid = Array.isArray(trashList.invalid) ? trashList.invalid : [];
  library.directory = typeof list.directory === "string" ? list.directory : "";
  library.trashDirectory = typeof list.trashDirectory === "string" ? list.trashDirectory : "";
}

function joinLibraryPath(directory: string, name: string) {
  if (!directory) return name;
  const separator = directory.includes("\\") && !directory.includes("/") ? "\\" : "/";
  return directory.endsWith("/") || directory.endsWith("\\") ? `${directory}${name}` : `${directory}${separator}${name}`;
}

async function refreshFileLibrary() {
  if (!fileMode) return false;
  if (saveTimer || pendingWrite || writesInFlight) await flushFileSave();
  const revision = ++listingRevision;
  const payload = await fetchFileLibrary();
  if (!payload || revision !== listingRevision) return false;
  applyFileListing(payload.list, payload.trash, { reset: true });
  renderLibrary();
  return true;
}

async function readMapDocument(file) {
  const payload = await apiRequest(`/maps/${encodeURIComponent(file)}`);
  const map = MindMap.parse(JSON.stringify(payload.document));
  const modified = Number.isFinite(payload.modified) ? payload.modified : Date.now();
  const current = library.meta.get(file);
  library.meta.set(file, { title: map.title, modified });
  library.modified.set(file, modified);
  if (!current) library.trashMeta.delete(file);
  return map;
}

async function createMapFile(doc) {
  const payload = await apiRequest("/maps", { method: "POST", body: JSON.stringify(doc) });
  if (typeof payload.file !== "string") throw new Error("本地文件服务未返回文件名。");
  listingRevision += 1;
  const modified = Number.isFinite(payload.modified) ? payload.modified : Date.now();
  library.meta.set(payload.file, { title: doc.title, modified });
  library.modified.set(payload.file, modified);
  return payload.file;
}

function scheduleFileSave(id, doc) {
  pendingWrite = { id, doc };
  clearTimeout(saveTimer);
  setSaveStatus("正在保存…");
  saveTimer = setTimeout(() => {
    saveTimer = null;
    queueFileWrite();
  }, 300);
}

function queueFileWrite() {
  if (!pendingWrite) return writeChain;
  const job = pendingWrite;
  pendingWrite = null;
  writeChain = writeChain.then(async () => {
    writesInFlight += 1;
    try {
      const payload = await apiRequest(`/maps/${encodeURIComponent(job.id)}`, {
        method: "PUT", body: JSON.stringify(job.doc),
      });
      const modified = Number.isFinite(payload.modified) ? payload.modified : Date.now();
      const meta = library.meta.get(job.id);
      if (meta) library.meta.set(job.id, { title: job.doc.title, modified });
      library.modified.set(job.id, modified);
      if (!pendingWrite && !saveTimer && job.id === activeId) {
        setSaveStatus(`已保存到 data/${job.id}`);
      }
    } catch (error) {
      if (job.id === activeId) {
        setSaveStatus("保存失败", true);
        if (error.status === 404) toast("data 中的文件已不存在，请导出备份或新建导图。");
        else toast(`保存到 data 失败：${error.message}`);
      }
    } finally {
      writesInFlight -= 1;
    }
  });
  return writeChain;
}

async function flushFileSave() {
  if (!fileMode) return;
  if (saveTimer) {
    clearTimeout(saveTimer);
    saveTimer = null;
  }
  if (pendingWrite) queueFileWrite();
  await writeChain;
}

function flushFileSaveKeepalive() {
  if (!fileMode || !workspace) return;
  if (saveTimer) {
    clearTimeout(saveTimer);
    saveTimer = null;
  }
  const job = pendingWrite;
  pendingWrite = null;
  if (job) {
    writesInFlight += 1;
    fetch(`/api/maps/${encodeURIComponent(job.id)}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(job.doc),
      keepalive: true,
    }).then(async (response) => {
      let payload = null;
      try {
        payload = await response.json();
      } catch {
        payload = null;
      }
      if (!response.ok) throw new Error(payload?.error || "保存失败。");
      const modified = Number.isFinite(payload?.modified) ? payload.modified : Date.now();
      const meta = library.meta.get(job.id);
      if (meta) library.meta.set(job.id, { title: job.doc.title, modified });
      library.modified.set(job.id, modified);
      if (!pendingWrite && !saveTimer && job.id === activeId) {
        setSaveStatus(`已保存到 data/${job.id}`);
      }
    }).catch(() => {
      if (job.id === activeId) setSaveStatus("保存失败", true);
    }).finally(() => {
      writesInFlight -= 1;
    });
  }
  saveView(true);
}

function save(edited = false) {
  if (fileMode) {
    library.documents.set(activeId, workspace);
    const stamp = Date.now();
    if (edited) library.modified.set(activeId, stamp);
    library.meta.set(activeId, {
      title: workspace.title, modified: library.modified.get(activeId) ?? stamp,
    });
    saveView();
    scheduleFileSave(activeId, workspace);
    return;
  }
  library.documents.set(activeId, workspace);
  if (edited) library.modified.set(activeId, Date.now());
  persistLocalLibrary();
  saveView();
}

function persistLocalLibrary({ trash = library.trash, modified = library.modified } = {}) {
  let saved = false;
  try {
    localStorage.setItem(storageKey, JSON.stringify({
      activeId, documents: [...library.documents], trash: [...trash], modified: [...modified],
    }));
    saved = true;
  } catch {
    // The map remains editable when browser storage is unavailable.
  }
  setSaveStatus(saved ? "已保存到此浏览器" : "保存失败", !saved);
  if (!saved && !libraryHome.hidden) toast("保存到此浏览器失败。");
  return saved;
}

function storedVersions(id) {
  try {
    const versions = JSON.parse(localStorage.getItem(versionsKey + id));
    return Array.isArray(versions) ? versions : [];
  } catch {
    return [];
  }
}

function checkpoint(id, document) {
  const source = JSON.stringify(document);
  if (source.length > 120_000) return;
  try {
    const versions = storedVersions(id);
    if (versions[0]?.source === source) return;
    localStorage.setItem(versionsKey + id, JSON.stringify([{ source, time: Date.now() }, ...versions.slice(0, 3)]));
  } catch {
    // Optional version history must not block document edits.
  }
}

function toast(message) {
  clearTimeout(toastTimer);
  $("toast").textContent = message;
  $("toast").hidden = false;
  toastTimer = setTimeout(() => { $("toast").hidden = true; }, 3500);
}

function snapshot() {
  return { document: MindMap.clone(workspace), selection, selectedIds: [...selectedIds] };
}

function change(edit, { nodeMove = false } = {}) {
  const previous = snapshot();
  undoStack.push(previous);
  if (undoStack.length > 50) undoStack.shift();
  redoStack.length = 0;
  edit();
  if (libraryHome.hidden) render({ nodeMove });
  save(true);
  checkpoint(activeId, previous.document);
}

function applyHistory(source, destination) {
  if (!source.length) return;
  destination.push(snapshot());
  const previous = source.pop();
  workspace = previous.document;
  selection = previous.selection;
  selectedIds = new Set(previous.selectedIds);
  render();
  save(true);
}

function gradientBackground(stops) {
  return stops ? `linear-gradient(to bottom right, ${stops.join(", ")})` : "none";
}

function render({ nodeMove = false } = {}) {
  if (drag?.mode === "reparent" && drag.moved) clearGesture();
  stopDropMotion();
  // A committed drag changes positions and ancestry while keeping text and widths.
  const reuseTopics = nodeMove && !editor && !drag;
  const previousEntries = entries;
  const previousMeasurements = measurements;
  const previousPositions = positions;
  entries = MindMap.index(workspace.root, workspace.free);
  const theme = MindMap.themeFor(workspace);
  const appearance = MindMap.appearanceFor(workspace);
  if (!reuseTopics) {
    board.style.setProperty("--map-background", appearance.background);
    board.style.setProperty("--map-gradient", gradientBackground(appearance.gradient));
    board.style.setProperty("--map-grid", appearance.grid ? theme.grid : "transparent");
    board.classList.toggle("square-grid", theme.gridStyle === "lines");
    $("document-title").value = workspace.title;
    $("window-document-title").textContent = workspace.title;
    $("settings-layout").value = workspace.layout;
    document.title = `${workspace.title} · MapMind`;
  }
  MindMap.reconcileAnnotations(workspace, entries);
  selectedIds = new Set([...selectedIds].filter((id) => entries.has(id)));
  if (!selectedIds.has(selection)) selection = selectedIds.values().next().value ?? null;

  const existing = topicElements;
  measurements = new Map();
  const rendered = new Map();
  for (const [id, entry] of entries) {
    let button = existing.get(id);
    const previous = reuseTopics && button ? previousEntries.get(id) : undefined;
    if (!button) {
      button = document.createElement("button");
      button.type = "button";
      button.className = "topic";
      button.dataset.id = id;
      button.append(document.createElement("span"));
      for (const side of ["left", "right"]) {
        const handle = document.createElement("i");
        handle.className = "topic-resize";
        handle.dataset.side = side;
        handle.setAttribute("aria-hidden", "true");
        button.append(handle);
      }
      nodeLayer.append(button);
    }
    const level = String(entry.depth);
    if (button.dataset.level !== level) button.dataset.level = level;
    // The stylesheet gives all levels below the first branch the same metrics.
    const sameSizeTier = previous && Math.min(previous.depth, 2) === Math.min(entry.depth, 2);
    if (sameSizeTier) {
      measurements.set(id, previousMeasurements.get(id));
    }
    if (!previous) {
      button.toggleAttribute("data-free", entry.freeRoot === id);
      button.toggleAttribute("data-movable", Boolean(entry.parent));
      const editing = editor?.dataset.id === id;
      button.classList.toggle("editing", editing);
      setTopicText(button, editing ? editor.value : entry.node.text.replace(/\r\n?/g, "\n"));
      const resizeTarget = drag?.resizeTargets?.get(id);
      const width = resizeTarget?.node === entry.node && drag.widthDelta
        ? resizedTopicWidth(resizeTarget, drag.widthDelta)
        : entry.node.width;
      setTopicWidth(button, width);
    }
    if (!sameSizeTier || previous.color !== entry.color) setTopicColors(button, entry, theme);
    rendered.set(id, button);
    existing.delete(id);
  }
  for (const unused of existing.values()) unused.remove();
  topicElements = rendered;
  for (const [id, element] of rendered) {
    if (!measurements.has(id)) measurements.set(id, { width: element.offsetWidth, height: element.offsetHeight });
  }

  layoutTopics(appearance);
  let sameVisibility = reuseTopics;
  for (const [id, element] of rendered) {
    const visible = positions.has(id);
    if (reuseTopics && previousPositions.has(id) === visible) continue;
    sameVisibility = false;
    if (element.hasAttribute("data-collapsed-descendant") === visible) {
      element.toggleAttribute("data-collapsed-descendant", !visible);
    }
    const tabIndex = visible ? 0 : -1;
    if (element.tabIndex !== tabIndex) element.tabIndex = tabIndex;
  }
  selectedIds = new Set([...selectedIds].filter((id) => positions.has(id)));
  if (!selectedIds.has(selection)) selection = selectedIds.values().next().value ?? null;
  if (editor) alignEditor(rendered.get(editor.dataset.id));
  drawCanvasTree(theme);
  if (sameVisibility) {
    const changed = new Set();
    for (const [id, box] of positions) {
      const old = previousPositions.get(id);
      if (old.x !== box.x || old.y !== box.y || old.width !== box.width || old.height !== box.height) changed.add(id);
    }
    annotationShapes = MapAnnotations.moveGeometry(annotationShapes, previousPositions, positions, changed);
    MapAnnotations.updateGeometry(annotationLayer, annotationShapes);
  } else {
    annotationShapes = MapAnnotations.geometry(workspace, entries, positions);
    MapAnnotations.draw(annotationLayer, annotationShapes, entries, theme);
  }
  syncRelationSettings();
  if (!reuseTopics) {
    syncLineSettings();
    syncThemeSettings(theme);
    syncAppearanceSettings(appearance);
  }
  syncSelection();
}

function setTopicText(topic, text) {
  const label = topic.firstElementChild;
  if (label.textContent !== text) label.textContent = text;
  label.toggleAttribute("data-empty-line", !text || text.endsWith("\n"));
}

function setTopicWidth(topic, width) {
  topic.toggleAttribute("data-custom-width", width !== undefined);
  topic.style.setProperty("--topic-width", width === undefined ? "" : `${width}px`);
}

function layoutTopics(appearance) {
  const previous = positions;
  positions = MindMap.layout(workspace.root, measurements, workspace.layout, workspace.free, appearance, collapsedCanvas);
  for (const [id, { x, y }] of positions) {
    const element = topicElements.get(id);
    const old = previous?.get(id);
    if (old?.x !== x) element.style.left = `${x}px`;
    if (old?.y !== y) element.style.top = `${y}px`;
  }
  if (typeof relationSource === "string") {
    if (!positions.has(relationSource)) setRelationMode(undefined);
    else clearRelationPreview();
  }
}

function syncBranchToggles(paths, theme) {
  const forks = new Map(paths.filter(({ trunkDirection }) => trunkDirection)
    .map(({ id, trunkDirection, anchor }) => [`${trunkDirection}:${id}`, anchor]));
  const { horizontalGap } = MindMap.appearanceFor(workspace);
  const updates = [];
  for (const [id, box] of positions) {
    const { node, depth, color } = entries.get(id);
    if (!node.children.length) continue;
    const visibleChildren = node.children.filter((child) => positions.has(child.id));
    const child = visibleChildren.find(({ id }) => connectionDirection(box, positions.get(id)) === 1) ?? visibleChildren[0];
    const isCenter = node === workspace.root;
    const leftOnly = isCenter && workspace.layout === "balanced" && node.children.every(({ side }) => side === "left");
    const direction = child ? connectionDirection(box, positions.get(child.id)) : (leftOnly ? -1 : 1);
    const gap = horizontalGap + (isCenter ? 16 : 0);
    const branchY = theme.detail === "underline" && depth >= 2 ? box.y + box.height - 1 : box.y + box.height / 2;
    const edgeX = direction === 1 ? box.x + box.width : box.x;
    let anchor = forks.get(`${direction}:${id}`);
    if (!anchor && child) {
      const line = treeLines.get(`0:${child.id}`).firstElementChild;
      const path = line.getAttribute("d");
      let cached = branchAnchors.get(line);
      if (cached?.path !== path || cached.gap !== gap) {
        cached = { path, gap, anchor: line.getPointAtLength(Math.min(gap / 2, line.getTotalLength() / 2)) };
        branchAnchors.set(line, cached);
      }
      anchor = cached.anchor;
    }
    const stub = Math.min(18, gap / 2);
    updates.push({ id, node, color, direction, stub, left: `${(anchor as any)?.x ?? edgeX + direction * stub}px`, top: `${(anchor as any)?.y ?? branchY}px` });
  }
  // Finish SVG geometry reads before updating the branch buttons.
  for (const [id, control] of branchToggles) {
    if (positions.has(id) && entries.get(id).node.children.length) continue;
    control.remove();
    branchToggles.delete(id);
  }
  for (const { id, node, color, direction, stub, left, top } of updates) {
    let control = branchToggles.get(id);
    if (!control) {
      control = document.createElement("button");
      control.type = "button";
      control.className = "branch-toggle";
      control.dataset.id = id;
      branchToggleLayer.append(control);
      branchToggles.set(id, control);
    }
    const expanded = !collapsedCanvas.has(id);
    const count = expanded ? 0 : MindMap.index(node).size - 1;
    const text = expanded ? "−" : String(count);
    control.toggleAttribute("data-wide-count", count >= 100);
    const label = `${expanded ? "收起" : "展开"}「${node.text}」的子节点`;
    if (control.textContent !== text) control.textContent = text;
    if (control.getAttribute("aria-expanded") !== String(expanded)) control.setAttribute("aria-expanded", String(expanded));
    if (control.getAttribute("aria-label") !== label) {
      control.setAttribute("aria-label", label);
      control.title = label;
    }
    control.toggleAttribute("data-left", direction === -1);
    control.style.setProperty("--branch-color", theme.treeEdge ?? theme.colors[color].edge);
    control.style.setProperty("--branch-stub", `${stub}px`);
    if (control.style.left !== left) control.style.left = left;
    if (control.style.top !== top) control.style.top = top;
  }
}

function alignEditor(topic) {
  if (!topic || !positions.has(editor.dataset.id)) return;
  const frame = getComputedStyle(topic);
  const label = getComputedStyle(topic.firstElementChild);
  const { left, right } = topicTextInsets(frame, label);
  Object.assign(editor.style, {
    left: topic.style.left,
    top: topic.style.top,
    width: frame.width,
    height: frame.height,
    paddingBlock: `${(parseFloat(frame.height) - parseFloat(label.height)) / 2}px`,
    paddingLeft: `${left}px`,
    paddingRight: `${right}px`,
    color: frame.color,
  });
}

function relayoutMeasuredTopics(topics) {
  let changed = false;
  for (const topic of topics) {
    const id = topic.dataset.id;
    const width = topic.offsetWidth;
    const height = topic.offsetHeight;
    const previous = measurements.get(id);
    if (width === previous.width && height === previous.height) continue;
    measurements.set(id, { width, height });
    changed = true;
  }
  if (!changed) return;
  layoutTopics(MindMap.appearanceFor(workspace));
  drawCanvasTree(MindMap.themeFor(workspace));
  annotationShapes = MapAnnotations.geometry(workspace, entries, positions);
  MapAnnotations.updateGeometry(annotationLayer, annotationShapes);
}

function setTopicColors(button, entry, theme) {
  const visual = MindMap.topicVisual(theme, entry.depth, entry.color);
  button.dataset.shape = visual.shape;
  button.style.setProperty("--topic-bg", visual.background);
  button.style.setProperty("--topic-border", visual.border);
  button.style.setProperty("--topic-ink", visual.ink);
  button.style.setProperty("--topic-ring", visual.edge);
}

function drawCanvasTree(theme) {
  const paths = treeConnections(theme);
  drawTreeConnections(paths);
  syncBranchToggles(paths, theme);
}

function drawTreeConnections(paths) {
  const next = new Map();
  let cursor = connections.firstElementChild;
  for (const { id, path, color, strokeWidth, trunkDirection } of paths) {
    const key = `${trunkDirection ?? 0}:${id}`;
    let group = treeLines.get(key);
    if (group) {
      treeLines.delete(key);
    } else {
      group = document.createElementNS(svgNamespace, "g");
      group.classList.add(trunkDirection ? "connection-trunk" : "connection");
      group.dataset.id = id;
      const line = document.createElementNS(svgNamespace, "path");
      if (!trunkDirection) line.classList.add("connection-line");
      line.setAttribute("fill", "none");
      line.setAttribute("stroke-linecap", "round");
      group.append(line);
    }
    const line = group.firstElementChild;
    if (line.getAttribute("d") !== path) line.setAttribute("d", path);
    if (line.getAttribute("stroke") !== color) line.setAttribute("stroke", color);
    if (line.getAttribute("stroke-width") !== String(strokeWidth)) line.setAttribute("stroke-width", strokeWidth);
    if (group !== cursor) connections.insertBefore(group, cursor);
    cursor = group.nextElementSibling;
    next.set(key, group);
  }
  for (const group of treeLines.values()) group.remove();
  treeLines = next;
}

function topicTextInsets(frame, label) {
  if (frame.justifyContent === "center") {
    const inset = (parseFloat(frame.width) - parseFloat(label.width)) / 2;
    return { left: inset, right: inset };
  }
  return {
    left: parseFloat(frame.paddingLeft) + parseFloat(frame.borderLeftWidth),
    right: parseFloat(frame.paddingRight) + parseFloat(frame.borderRightWidth),
  };
}

function connectionDirection(parent, child) {
  return child.x + child.width / 2 >= parent.x + parent.width / 2 ? 1 : -1;
}

function treeConnections(theme, boxes = positions) {
  if (theme.detail === "underline") {
    boxes = new Map(Array.from(boxes, ([id, box]) => [
      id, entries.get(id).depth < 2 ? box : { ...box, y: box.y + box.height - 1, height: 0 },
    ]));
  }
  const paths = [];
  const branchPaths = new Map();
  if (workspace.lineStyle === "rounded") {
    for (const [id, parent] of boxes) {
      const { node, depth, color } = entries.get(id);
      if (node.children.length < 2) continue;
      const children = node.children.map((child) => boxes.get(child.id)).filter(Boolean);
      for (const direction of [-1, 1]) {
        const side = children.filter((child) => connectionDirection(parent, child) === direction);
        const fork = MindMap.roundedFork(parent, side, direction);
        if (!fork) continue;
        paths.push({
          id, path: fork.trunk, color: theme.treeEdge ?? theme.colors[color].edge,
          strokeWidth: depth === 0 ? 2.4 : 1.65, trunkDirection: direction,
          anchor: { x: fork.spine, y: parent.y + parent.height / 2 },
        });
        for (const [child, path] of fork.branches) branchPaths.set(child, path);
      }
    }
  }
  for (const [id, box] of boxes) {
    const { parent, depth, color } = entries.get(id);
    if (!parent) continue;
    const parentBox = boxes.get(parent.id);
    const path = branchPaths.get(box) ?? MindMap.edgePath(
      parentBox, { ...box, direction: connectionDirection(parentBox, box) }, workspace.lineStyle
    );
    paths.push({ id, path, color: theme.treeEdge ?? theme.colors[color].edge, strokeWidth: depth === 1 ? 2.4 : 1.65 });
  }
  return paths;
}

function syncSelection() {
  const entry = entries.get(selection);
  const single = selectedIds.size === 1;
  for (const element of nodeLayer.children) {
    const selected = selectedIds.has(element.dataset.id);
    element.classList.toggle("selected", selected);
    if (element.getAttribute("aria-pressed") !== String(selected)) element.setAttribute("aria-pressed", String(selected));
    element.toggleAttribute("data-annotation-source", element.dataset.id === relationSource);
  }
  $("undo").disabled = !undoStack.length;
  $("redo").disabled = !redoStack.length;
  const atLimit = entries.size >= MindMap.limits.nodes;
  $("add-sibling").disabled = !single || !entry.parent || atLimit;
  $("add-child").disabled = !single || entry.depth >= MindMap.limits.depth || atLimit;
  $("context-free").disabled = atLimit;
}

function selectedButton() {
  return topicElements.get(selection);
}

function setSelection(id, focus = false) {
  if (selection !== id || selectedIds.size !== 1) {
    selection = id;
    selectedIds = new Set([id]);
    syncSelection();
    saveView();
  }
  if (focus) selectedButton()?.focus({ preventScroll: true });
}

function selectGroup(ids: any, primary = undefined) {
  selectedIds = ids;
  selection = ids.has(primary) ? primary : ids.values().next().value ?? null;
  syncSelection();
  saveView();
  board.focus({ preventScroll: true });
}

function boardPoint(event) {
  const bounds = board.getBoundingClientRect();
  return { x: event.clientX - bounds.left, y: event.clientY - bounds.top };
}

function worldPoint(point) {
  return { x: (point.x - view.x) / view.zoom, y: (point.y - view.y) / view.zoom };
}

function clampCoordinate(value) {
  return Math.max(-MindMap.limits.coordinate, Math.min(MindMap.limits.coordinate, value));
}

function addFree(point) {
  if ($("context-free").disabled) return;
  const { x, y } = worldPoint(point);
  const node = MindMap.topic("自由节点", 2);
  change(() => {
    workspace.free.push({ x: clampCoordinate(x), y: clampCoordinate(y), node });
    selection = node.id;
    selectedIds = new Set([selection]);
  });
  revealSelected();
  editSelectedTopic();
}

function addTopic(sibling) {
  if ($(sibling ? "add-sibling" : "add-child").disabled) return;
  const { node, parent } = entries.get(selection);
  const owner = sibling ? parent : node;
  const rightCount = owner.children.filter((child) => child.side === "right").length;
  const side = sibling ? node.side : rightCount * 2 <= owner.children.length ? "right" : "left";
  const color = owner === workspace.root ? (owner.children.length % (MindMap.colors.length - 1)) + 1 : null;
  const names = new Set(Array.from(entries.values(), ({ node }) => node.text));
  let number = 1;
  while (names.has(`分支主题${number}`)) number += 1;
  const child = MindMap.topic(`分支主题${number}`, color, [], side);
  change(() => {
    const offset = sibling ? owner.children.indexOf(node) + 1 : owner.children.length;
    owner.children.splice(offset, 0, child);
    selection = child.id;
    selectedIds = new Set([selection]);
    collapsedCanvas.delete(owner.id);
  });
  revealSelected();
  editSelectedTopic();
}

function canDeleteSelection() {
  return [...selectedIds].some((id) => id !== workspace.root.id);
}

function deleteTopic() {
  if (!canDeleteSelection()) return;
  removeBranches(selectedIds);
}

function removeBranches(ids) {
  const removed = new Set([...ids].filter((id) => id !== workspace.root.id));
  const { parent } = entries.get(selection);
  change(() => {
    for (const { node } of entries.values()) {
      node.children = node.children.filter((child) => !removed.has(child.id));
    }
    workspace.free = workspace.free.filter(({ node }) => !removed.has(node.id));
    selection = parent?.id ?? workspace.root.id;
    selectedIds = new Set([selection]);
  });
  revealSelected();
  setSelection(selection, true);
}

function updateTopic(id, field, value) {
  const entry = entries.get(id);
  if (entry && entry.node[field] !== value) change(() => { entry.node[field] = value; });
}

function restoreClipboard() {
  try {
    const saved = JSON.parse(sessionStorage.getItem(clipboardKey));
    return typeof saved?.source === "string" ? saved : null;
  } catch {
    return null;
  }
}

function textClipboardTarget(target) {
  return target.closest?.("input, textarea, select, dialog, [contenteditable]");
}

function putSelectionOnClipboard(cut) {
  if (!selectedIds.size) return null;
  const ids = new Set(selectedIds);
  if (cut) ids.delete(workspace.root.id);
  if (!ids.size) {
    toast("中心主题不能剪切。");
    return null;
  }
  const branches = MindMap.copyBranches(entries, ids, workspace.free);
  const source = JSON.stringify({ version: 1, documentId: activeId, branches, cut });
  function outline(node, depth) {
    return [`${"  ".repeat(depth)}${node.text}`, ...node.children.flatMap((child) => outline(child, depth + 1))];
  }
  nodeClipboard = {
    source, text: branches.flatMap(({ node }) => outline(node, 0)).join("\n"),
    documentId: activeId, originId: cut ? null : selection,
  };
  try {
    sessionStorage.setItem(clipboardKey, JSON.stringify(nodeClipboard));
  } catch {
    // The in-memory clipboard remains available for this tab.
  }
  if (cut) removeBranches(branches.map(({ node }) => node.id));
  toast(`已${cut ? "剪切" : "复制"} ${branches.length} 个分支。`);
  return nodeClipboard;
}

function writeNativeClipboard(event) {
  if (!libraryHome.hidden || !event.clipboardData || textClipboardTarget(event.target)) return;
  const cut = event.type === "cut";
  const data = pendingClipboard?.cut === cut ? pendingClipboard.data : putSelectionOnClipboard(cut);
  pendingClipboard = null;
  if (!data) return;
  event.clipboardData.setData(clipboardType, data.source);
  event.clipboardData.setData("text/plain", data.text);
  event.preventDefault();
}

function pasteBranches(source: any, fromMenu = false, point = undefined) {
  if (!source) return toast("请先复制或剪切主题。");
  if (source.length > 8_000_000) return toast("剪贴板中的主题数据过大。");
  let target = entries.get(selection ?? workspace.root.id);
  if (!fromMenu && target.parent && nodeClipboard?.source === source &&
      nodeClipboard.documentId === activeId && nodeClipboard.originId === selection) {
    target = entries.get(target.parent.id);
  }
  let payload;
  try {
    payload = MindMap.readClipboard(source, entries.size, target.depth, entries);
  } catch (error) {
    return toast(error instanceof SyntaxError ? "剪贴板中的主题数据无效。" : error.message);
  }

  const { branches, documentId } = payload;
  const anchor = branches.find(({ position }) => position)?.position;
  let offsetX = 0;
  let offsetY = 0;
  if (anchor) {
    const origin = point ? worldPoint(point) : documentId === activeId
      ? { x: anchor.x + 36, y: anchor.y + 40 }
      : worldPoint({ x: board.clientWidth * .35, y: board.clientHeight * .3 });
    offsetX = origin.x - anchor.x;
    offsetY = origin.y - anchor.y;
    const overlaps = () => branches.some(({ position }) => position && workspace.free.some(({ x, y }) =>
      Math.abs(x - position.x - offsetX) < 10 && Math.abs(y - position.y - offsetY) < 10));
    while (overlaps()) offsetY += 40;
  }

  change(() => {
    collapsedCanvas.delete(target.node.id);
    for (const { node, position } of branches) {
      if (position) {
        workspace.free.push({ node, x: clampCoordinate(position.x + offsetX), y: clampCoordinate(position.y + offsetY) });
      } else {
        target.node.children.push(node);
      }
    }
    selection = branches[0].node.id;
    selectedIds = new Set(branches.map(({ node }) => node.id));
  });
  board.focus({ preventScroll: true });
  revealSelected();
  toast(`已粘贴 ${branches.length} 个分支。`);
}

function pasteNativeClipboard(event) {
  if (!libraryHome.hidden || !event.clipboardData || textClipboardTarget(event.target)) return;
  const source = event.clipboardData.getData(clipboardType);
  if (!source) return;
  event.preventDefault();
  pasteBranches(source);
}

function beginEdit() {
  if (editor || selectedIds.size !== 1) return;
  const id = selection;
  const original = entries.get(id).node.text;
  const topic = selectedButton();
  if (stopDropMotion()) paintDropConnections(positions, MindMap.themeFor(workspace));
  const input = document.createElement("textarea");
  input.className = "node-editor";
  input.dataset.id = id;
  input.dataset.level = topic.dataset.level;
  input.value = original;
  input.maxLength = 160;
  input.setAttribute("aria-label", "编辑主题名称");
  world.append(input);
  editor = input;
  topic.classList.add("editing");
  alignEditor(topic);
  function finish(commit, focus) {
    if (editor !== input) return;
    editor = null;
    input.remove();
    topic.classList.remove("editing");
    const value = input.value;
    if (commit && value.trim() && value !== original) updateTopic(id, "text", value);
    else if (topicElements.get(id) === topic) {
      setTopicText(topic, entries.get(id).node.text.replace(/\r\n?/g, "\n"));
      relayoutMeasuredTopics([topic]);
    }
    if (focus) setSelection(id, true);
  }
  input.addEventListener("input", () => {
    setTopicText(topic, input.value);
    relayoutMeasuredTopics([topic]);
    alignEditor(topic);
  });
  input.addEventListener("blur", () => finish(true, false));
  input.addEventListener("keydown", (event) => {
    if (event.isComposing) return;
    if (event.key === "Escape" || (event.key === "Enter" && !event.shiftKey)) {
      event.preventDefault();
      event.stopPropagation();
      finish(event.key === "Enter", true);
    }
  });
  input.focus({ preventScroll: true });
  input.select();
}

function editSelectedTopic() {
  beginEdit();
}

function paintView() {
  worldOrigin.x = view.x;
  worldOrigin.y = view.y;
  world.style.transform = `translate(${view.x}px, ${view.y}px) scale(${view.zoom})`;
  panLayer.style.removeProperty("transform");
  if (displayedZoom !== view.zoom) {
    displayedZoom = view.zoom;
    $("zoom-reset").textContent = `${Math.round(view.zoom * 100)}%`;
    $("zoom-in").disabled = view.zoom >= 2.75;
    $("zoom-out").disabled = view.zoom <= .12;
  }
}

function transform(storeView = true) {
  if (viewFrame !== null) {
    cancelAnimationFrame(viewFrame);
    viewFrame = null;
  }
  paintView();
  if (storeView) saveView();
}

function queueViewTransform() {
  if (viewFrame !== null) return;
  viewFrame = requestAnimationFrame(() => {
    viewFrame = null;
    if (drag?.mode === "pan" && drag.moved && displayedZoom === view.zoom) {
      const x = view.x - worldOrigin.x;
      const y = view.y - worldOrigin.y;
      panLayer.style.transform = `translate3d(${x}px, ${y}px, 0)`;
      return;
    }
    paintView();
    clearTimeout(viewSaveTimer);
    if (drag?.mode !== "pan" || !drag.moved) viewSaveTimer = setTimeout(saveView, 150);
  });
}

function saveView(persist = false) {
  clearTimeout(viewSaveTimer);
  const source = JSON.stringify({
    id: activeId, ...view, boardWidth, boardHeight,
    selection, selectedIds: [...selectedIds], collapsedCanvas: [...collapsedCanvas],
  });
  try {
    sessionStorage.setItem(`${viewportKey}.${activeId}`, source);
  } catch {
    // View storage is optional.
  }
  if (!persist) return;
  try {
    localStorage.setItem(`${viewportKey}.${activeId}`, source);
  } catch {
    // The canvas still works when browser storage is unavailable.
  }
}

function restoreView(allowLegacy = false) {
  const key = `${viewportKey}.${activeId}`;
  const sources = [() => sessionStorage.getItem(key), () => localStorage.getItem(key)];
  if (allowLegacy) sources.push(() => sessionStorage.getItem(viewportKey), () => localStorage.getItem(viewportKey));
  let saved = null;
  for (const read of sources) {
    let raw;
    try {
      raw = read();
    } catch {
      continue;
    }
    if (!raw) continue;
    try {
      const candidate = JSON.parse(raw);
      if (!candidate || (candidate.id !== undefined && candidate.id !== activeId)) continue;
      saved = candidate;
      break;
    } catch {
      continue;
    }
  }
  if (!saved || ![saved.x, saved.y].every(Number.isFinite) ||
      !Number.isFinite(saved.zoom) || saved.zoom < .12 || saved.zoom > 2.75) return false;

  if (Array.isArray(saved.collapsedCanvas)) {
    for (const id of saved.collapsedCanvas) collapsedCanvas.add(id);
  }
  if (Array.isArray(saved.selectedIds)) {
    selectedIds = new Set(saved.selectedIds);
    selection = saved.selection;
  }
  const savedWidth = Number.isFinite(saved.boardWidth) ? saved.boardWidth : board.clientWidth;
  const savedHeight = Number.isFinite(saved.boardHeight) ? saved.boardHeight : board.clientHeight;
  boardWidth = board.clientWidth;
  boardHeight = board.clientHeight;
  view.x = saved.x + (boardWidth - savedWidth) / 2;
  view.y = saved.y + (boardHeight - savedHeight) / 2;
  view.zoom = saved.zoom;
  transform();
  return saved;
}

function updateZoom(value, x, y) {
  const zoom = Math.min(2.75, Math.max(.12, value));
  const ratio = zoom / view.zoom;
  view.x = x - (x - view.x) * ratio;
  view.y = y - (y - view.y) * ratio;
  view.zoom = zoom;
}

function zoomTo(value) {
  updateZoom(value, board.clientWidth / 2, board.clientHeight / 2);
  transform();
}

function mapBounds(boxesById = positions, shapes = annotationShapes) {
  const boxes = [
    ...boxesById.values(),
    ...shapes.map(({ bounds, label }) => {
      const left = Math.min(bounds.left - 12, label ? label.x - label.width / 2 : Infinity);
      const right = Math.max(bounds.right + 12, label ? label.x + label.width / 2 : -Infinity);
      const top = Math.min(bounds.top - 12, label ? label.y - 12 : Infinity);
      const bottom = Math.max(bounds.bottom + 12, label ? label.y + 12 : -Infinity);
      return { x: left, y: top, width: right - left, height: bottom - top };
    }),
  ];
  return {
    left: Math.min(...boxes.map(({ x }) => x)),
    right: Math.max(...boxes.map(({ x, width }) => x + width)),
    top: Math.min(...boxes.map(({ y }) => y)),
    bottom: Math.max(...boxes.map(({ y, height }) => y + height)),
  };
}

function canvasTopInset() {
  return editorControls.offsetTop + editorControls.offsetHeight + 8;
}

function fit() {
  const { left, right, top, bottom } = mapBounds();
  boardWidth = board.clientWidth;
  boardHeight = board.clientHeight;
  const padding = boardWidth < 740 ? 34 : 116;
  const widthRatio = (boardWidth - padding) / (right - left);
  const topInset = Math.max(78, canvasTopInset());
  const heightRatio = (boardHeight - topInset - 77) / (bottom - top);
  view.zoom = Math.max(.12, Math.min(1.35, widthRatio, heightRatio));
  view.x = (boardWidth - (left + right) * view.zoom) / 2;
  view.y = (boardHeight + topInset - 78 - (top + bottom) * view.zoom) / 2;
  transform();
}

function revealSelected() {
  const box = positions.get(selection);
  if (!box) return;
  const { x, y, width, height } = box;
  const right = board.clientWidth;
  const bottom = board.clientHeight;
  const left = view.x + x * view.zoom;
  const top = view.y + y * view.zoom;
  const topInset = canvasTopInset();
  if (left < 22 || left + width * view.zoom > right - 22 ||
      top < topInset || top + height * view.zoom > bottom - 70) {
    view.x = right / 2 - (x + width / 2) * view.zoom;
    view.y = (bottom + topInset - 70) / 2 - (y + height / 2) * view.zoom;
    transform();
  }
}

function expandCanvasTo(id) {
  let expanded = false;
  for (let parent = entries.get(id)?.parent; parent; parent = entries.get(parent.id)?.parent) {
    if (collapsedCanvas.delete(parent.id)) expanded = true;
  }
  if (expanded) render();
}

function toggleCanvasBranch(id) {
  if (!entries.get(id)?.node.children.length) return;
  if (!collapsedCanvas.delete(id)) collapsedCanvas.add(id);
  render();
  saveView(true);
}

function tidyLayout() {
  const next = MindMap.clone(workspace);
  const changed = MindMap.tidy(next, measurements, MindMap.appearanceFor(workspace), collapsedCanvas);
  if (!changed) {
    toast("当前已是规则布局。");
    return;
  }
  change(() => { workspace = next; });
  fit();
  toast("已按规则整理布局。");
}

function centerRoot() {
  setSelection(workspace.root.id);
  const box = positions.get(workspace.root.id);
  view.x = board.clientWidth / 2 - (box.x + box.width / 2) * view.zoom;
  view.y = board.clientHeight / 2 - (box.y + box.height / 2) * view.zoom;
  transform();
}

function locateSearchResult({ node }) {
  $("map-search").close();
  expandCanvasTo(node.id);
  setSelection(node.id, true);
  revealSelected();
}

function renderSearch() {
  const query = $("search-query").value;
  const matches = searchMatches = MindMap.searchTopics(searchEntries(), query);
  searchIndex = Math.min(searchIndex, Math.max(0, matches.length - 1));
  $("search-status").textContent = matches.length ? `找到 ${matches.length} 项` : query ? "没有匹配的主题名称或备注" : "输入要查找的文字";
  $("replace-all").disabled = !matches.length;
  const results = document.createDocumentFragment();
  for (const match of matches) {
    const { node, field, source, index, length } = match;
    const item = document.createElement("li");
    const button = document.createElement("button");
    button.className = "button";
    const heading = document.createElement("span");
    heading.textContent = field === "note" ? `${node.text} · 备注` : "主题名称";
    const excerpt = document.createElement("span");
    const start = Math.max(0, index - 24);
    const end = Math.min(source.length, index + length + 24);
    const highlight = document.createElement("mark");
    highlight.textContent = source.slice(index, index + length);
    excerpt.append(start ? "…" : "", source.slice(start, index), highlight, source.slice(index + length, end), end < source.length ? "…" : "");
    button.append(heading, excerpt);
    button.onclick = () => locateSearchResult(match);
    item.append(button);
    results.append(item);
  }
  $("search-results").replaceChildren(results);
  updateSearchSelection();
  renderReplacementPreview();
}

function searchEntries() {
  const node = entries.get(searchRoot)?.node;
  return $("search-branch").checked && node ? MindMap.index(node) : entries;
}

function updateSearchSelection(scroll = false) {
  for (const id of ["search-previous", "search-next", "search-locate", "replace-current"]) {
    $(id).disabled = !searchMatches.length;
  }
  const buttons = $("search-results").querySelectorAll("button");
  buttons.forEach((button, index) => button.setAttribute("aria-current", String(index === searchIndex)));
  if (scroll) buttons[searchIndex]?.scrollIntoView({ block: "nearest" });
}

function moveSearch(offset) {
  searchIndex = (searchIndex + offset + searchMatches.length) % searchMatches.length;
  updateSearchSelection(true);
}

function renderReplacementPreview() {
  const query = $("search-query").value;
  const replacement = $("search-replacement").value;
  const changes = MindMap.searchTopics(searchEntries(), query, replacement).filter(({ source, value }) => source !== value);
  $("replace-preview").hidden = !changes.length;
  $("replace-preview-heading").textContent = `预览全部替换（${changes.length} 项）`;
  const rows = changes.slice(0, 6).map(({ source, value }) => {
    const row = document.createElement("li");
    row.textContent = `${source.slice(0, 72)} → ${value.slice(0, 72)}`;
    return row;
  });
  $("replace-preview-list").replaceChildren(...rows);
}

function openMapSearch() {
  const search = $("map-search");
  if (search.open) return;
  hideContext();
  if (!mapSettings.hidden) setMapSettings(false);
  searchRoot = selection;
  searchIndex = 0;
  $("search-branch").checked = false;
  $("search-branch").disabled = !entries.has(searchRoot);
  search.showModal();
  renderSearch();
  $("search-query").select();
}

function replaceSearchMatches(currentOnly = false) {
  const query = $("search-query").value;
  const replacement = $("search-replacement").value;
  const pattern = new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "giu");
  const matches = currentOnly
    ? [searchMatches[searchIndex]].filter(Boolean).map((match) => ({
      ...match, value: match.source.replace(pattern, () => replacement),
    }))
    : MindMap.searchTopics(searchEntries(), query, replacement);
  const changes = matches.filter(({ source, value }) => source !== value);
  if (!changes.length) {
    $("search-status").textContent = "没有需要替换的文字";
    return;
  }
  if (changes.some(({ field, value }) => field === "text" && (!value.trim() || value.length > 160))) {
    $("search-status").textContent = "主题名称需包含文字，且最多 160 字符。";
    return;
  }
  if (changes.some(({ field, value }) => field === "note" && value.length > 2000)) {
    $("search-status").textContent = "主题备注最多 2000 字符。";
    return;
  }
  change(() => {
    for (const { node, field, value } of changes) node[field] = value;
  });
  renderSearch();
  $("search-status").textContent = `已替换 ${changes.length} 项，可撤销`;
  $("search-query").focus();
}

async function openMap(next, id = MindMap.topic("").id) {
  closeAnnotation();
  if (workspace) saveView(true);
  if (fileMode) await flushFileSave();
  setMapSettings(false);
  setRelationMode(undefined);
  collapsedCanvas.clear();
  activeId = id;
  workspace = next;
  selection = null;
  selectedIds = new Set();
  undoStack.length = 0;
  redoStack.length = 0;
  if (fileMode) {
    library.documents.clear();
    library.documents.set(id, workspace);
    const meta = library.meta.get(id);
    library.meta.set(id, {
      title: workspace.title,
      modified: meta?.modified ?? library.modified.get(id) ?? Date.now(),
    });
  }
  showEditor();
  const restored = restoreView(true);
  render();
  if (!restored) fit();
  if (fileMode) setSaveStatus(`已保存到 data/${activeId}`);
  else save(!library.documents.has(id));
}

async function createAndOpen(doc) {
  if (!fileMode) {
    resetLibraryFilters();
    await openMap(doc);
    return true;
  }
  try {
    const file = await createMapFile(MindMap.clone(doc));
    resetLibraryFilters();
    await openMap(MindMap.clone(doc), file);
    return true;
  } catch (error) {
    toast(`创建导图失败：${error.message}`);
    return false;
  }
}

function resetLibraryFilters() {
  $("library-query").value = "";
}

function routeMapId() {
  return new URLSearchParams(location.hash.slice(1)).get("map");
}

function saveReloadPreview() {
  if (!workspace || !libraryHome.hidden || routeMapId() !== activeId) return;
  const width = board.clientWidth;
  const height = board.clientHeight;
  if (!width || !height) return;
  const key = $("reload-preview").dataset.storageKey;
  try {
    sessionStorage.removeItem(key);
    const image = document.createElementNS(svgNamespace, "svg");
    image.setAttribute("width", width);
    image.setAttribute("height", height);
    const styles = document.createElementNS(svgNamespace, "style");
    styles.textContent = [...document.styleSheets].flatMap((sheet) =>
      [...sheet.cssRules].map((rule) => rule.cssText)
    ).join("\n");
    const frame = document.createElementNS(svgNamespace, "foreignObject");
    frame.setAttribute("width", width);
    frame.setAttribute("height", height);
    const copy = board.cloneNode(true);
    copy.style.width = "100%";
    copy.style.height = "100%";
    copy.querySelector("#document-title").setAttribute("value", $("document-title").value);
    if (editor) copy.querySelector(".node-editor").textContent = editor.value;
    frame.append(copy);
    image.append(styles, document.querySelector("body .symbols").cloneNode(true), frame);
    const source = new XMLSerializer().serializeToString(image);
    const src = `data:image/svg+xml,${encodeURIComponent(source)}`;
    sessionStorage.setItem(key, JSON.stringify({ hash: location.hash, title: document.title, src }));
  } catch {
    // A blocked or full session cache should not prevent navigation.
  }
}

function setRoute(hash, replace = false) {
  if (location.hash === hash) return;
  const url = `${location.pathname}${location.search}${hash}`;
  if (replace) history.replaceState(null, "", url);
  else history.pushState(null, "", url);
}

function showEditor() {
  hideLibraryContext();
  setRoute(`#map=${encodeURIComponent(activeId)}`);
  libraryHome.hidden = true;
  $("workspace").hidden = false;
  board.focus({ preventScroll: true });
}

function showLibrary() {
  hideToolHint();
  closeAnnotation();
  if (workspace) {
    (document.activeElement as HTMLElement | null)?.blur();
    saveView(true);
    setMapSettings(false);
    setRelationMode(undefined);
    clearGesture();
    hideContext();
  }
  $("workspace").hidden = true;
  libraryHome.hidden = false;
  document.title = "我的导图 · MapMind";
  renderLibrary();
  libraryHome.focus({ preventScroll: true });
  if (fileMode && document.documentElement.dataset.ready === "true") refreshFileLibrary().catch(() => {});
}

function libraryEntries(inTrash) {
  if (fileMode) {
    const source = inTrash ? library.trashMeta : library.meta;
    return [...source.entries()].map(([id, info]) => ({
      id, title: info.title || id, modified: info.modified ?? 0,
    }));
  }
  const source = inTrash ? library.trash : library.documents;
  return [...source.entries()].map(([id, map]) => ({
    id, title: map.title, modified: library.modified.get(id) ?? 0,
  }));
}

async function openLibraryEntry(id) {
  try {
    if (id === activeId) {
      showEditor();
      render();
    } else {
      const map = fileMode ? await readMapDocument(id) : library.documents.get(id);
      if (!map) throw new Error("导图已移走或不存在。");
      await openMap(map, id);
    }
    return true;
  } catch (error) {
    toast(`打开导图失败：${error.message}`);
    await refreshFileLibrary().catch(() => {});
    return false;
  }
}

async function trashLibraryEntry(id) {
  if (!fileMode) {
    const map = library.documents.get(id);
    if (!map) return;
    library.trash.set(id, map);
    library.documents.delete(id);
    if (id === activeId) {
      activeId = null;
      workspace = null;
    }
    persistLocalLibrary();
    renderLibrary();
    toast("已移至回收站。");
    return;
  }
  try {
    if (id === activeId) await flushFileSave();
    const info = library.meta.get(id);
    const title = info?.title || (id === activeId ? workspace?.title : undefined) || id;
    const result = await apiRequest(`/maps/${encodeURIComponent(id)}/trash`, { method: "POST" });
    listingRevision += 1;
    library.meta.delete(id);
    library.documents.delete(id);
    library.modified.delete(id);
    library.trashMeta.set(result.file, {
      title, modified: Number.isFinite(result.modified) ? result.modified : Date.now(),
    });
    if (id === activeId) {
      activeId = null;
      workspace = null;
    }
    renderLibrary();
    toast("已移至回收站。");
  } catch (error) {
    toast(`移至回收站失败：${error.message}`);
  }
}

async function restoreTrashEntry(id) {
  if (!fileMode) {
    const map = library.trash.get(id);
    if (!map) return;
    library.trash.delete(id);
    library.documents.set(id, map);
    persistLocalLibrary();
    renderLibrary();
    toast("已恢复导图。");
    return;
  }
  try {
    const info = library.trashMeta.get(id);
    const result = await apiRequest(`/trash/${encodeURIComponent(id)}/restore`, { method: "POST" });
    listingRevision += 1;
    library.trashMeta.delete(id);
    const modified = Number.isFinite(result.modified) ? result.modified : Date.now();
    library.meta.set(result.file, { title: info?.title || result.file, modified });
    library.modified.set(result.file, modified);
    renderLibrary();
    toast("已恢复导图。");
  } catch (error) {
    toast(`恢复导图失败：${error.message}`);
  }
}

function confirmTrashDeletion(files: any, title = undefined) {
  if (!files.length) return;
  pendingTrashDeletion = { files, bulk: title === undefined };
  $("trash-delete-heading").textContent = title === undefined ? "清空回收站" : "永久删除导图";
  const unit = fileMode ? "个文件" : "张导图";
  $("trash-delete-message").textContent = title === undefined
    ? `永久删除回收站中的 ${files.length} ${unit}？此操作无法撤销。`
    : `永久删除「${title}」？此操作无法撤销。`;
  $("trash-delete-confirm").textContent = title === undefined ? "永久删除全部" : "永久删除";
  $("trash-delete").showModal();
}

async function purgeTrashEntries(files) {
  let removed = files;
  let failed = [];
  if (fileMode) {
    ({ removed, failed } = await apiRequest("/trash/purge", {
      method: "POST", body: JSON.stringify({ files }),
    }));
    listingRevision += 1;
    const removedIds = new Set(removed);
    library.trashInvalid = library.trashInvalid.filter(({ file }) => !removedIds.has(file));
    for (const id of removed) library.trashMeta.delete(id);
  } else {
    const trash = new Map(library.trash);
    const modified = new Map(library.modified);
    for (const id of files) {
      trash.delete(id);
      modified.delete(id);
    }
    if (!persistLocalLibrary({ trash, modified })) throw new Error("无法更新浏览器存储。");
    library.trash = trash;
    library.modified = modified;
  }

  for (const id of removed) {
    if (library.meta.has(id) || library.documents.has(id)) continue;
    try {
      localStorage.removeItem(versionsKey + id);
      localStorage.removeItem(`${viewportKey}.${id}`);
    } catch {
      // Optional caches may be unavailable in file mode.
    }
    try {
      sessionStorage.removeItem(`${viewportKey}.${id}`);
    } catch {
      // Session storage may be unavailable.
    }
  }
  try {
    const key = $("reload-preview").dataset.storageKey;
    const preview = JSON.parse(sessionStorage.getItem(key));
    const id = new URLSearchParams(preview?.hash?.slice(1)).get("map");
    if (removed.includes(id) && !library.meta.has(id) && !library.documents.has(id)) sessionStorage.removeItem(key);
  } catch {
    // Reload previews are optional.
  }
  return { removed, failed };
}

async function renameLibraryEntry(id, title) {
  if (!title) return false;
  if (!fileMode) {
    const map = library.documents.get(id);
    if (!map) return false;
    if (title !== map.title) {
      if (id === activeId) change(() => { workspace.title = title; });
      else {
        checkpoint(id, map);
        map.title = title;
        library.modified.set(id, Date.now());
        persistLocalLibrary();
      }
    }
    return true;
  }
  if (id === activeId) {
    if (title !== workspace.title) {
      change(() => { workspace.title = title; });
      listingRevision += 1;
      await flushFileSave();
    }
    return !$("save-status").classList.contains("error");
  }
  try {
    const map = await readMapDocument(id);
    if (title === map.title) return true;
    checkpoint(id, map);
    map.title = title;
    const result = await apiRequest(`/maps/${encodeURIComponent(id)}`, {
      method: "PUT", body: JSON.stringify(map),
    });
    listingRevision += 1;
    const modified = Number.isFinite(result.modified) ? result.modified : Date.now();
    library.meta.set(id, { title, modified });
    library.modified.set(id, modified);
    library.documents.delete(id);
    return true;
  } catch (error) {
    toast(`重命名失败：${error.message}`);
    return false;
  }
}

function startLibraryRename(id, title) {
  const entry: any = Array.from($("library-list").querySelectorAll(".library-entry"))
    .find((node: any) => node.dataset.id === id);
  if (!entry) return;
  const editing = document.createElement("div");
  editing.className = "library-entry library-entry-editing";
  const details = entry.querySelector(".library-entry-details").cloneNode(true);
  const name = details.querySelector("strong");
  const input = document.createElement("input");
  input.className = "library-rename-input";
  input.value = title;
  input.maxLength = 60;
  input.autocomplete = "off";
  input.spellcheck = false;
  input.setAttribute("aria-label", "导图名称");
  name.replaceWith(input);
  editing.append(details);
  entry.replaceWith(editing);
  const fit = () => {
    const style = getComputedStyle(input);
    const probe = document.createElement("span");
    probe.style.cssText = `position:absolute;visibility:hidden;white-space:pre;font-family:${style.fontFamily};font-size:${style.fontSize};font-weight:${style.fontWeight};letter-spacing:${style.letterSpacing};`;
    probe.textContent = input.value || " ";
    details.append(probe);
    const width = probe.getBoundingClientRect().width;
    probe.remove();
    const max = details.clientWidth || width;
    input.style.width = `${Math.min(Math.max(width + 16, 44), max)}px`;
  };
  fit();
  input.oninput = fit;
  input.focus();
  input.select();
  let finished = false;
  const restore = () => {
    if (editing.isConnected) editing.replaceWith(entry);
  };
  const finish = async (commit) => {
    if (finished) return;
    finished = true;
    const next = input.value.trim();
    if (!commit || !next || next === title) {
      restore();
      return;
    }
    if (await renameLibraryEntry(id, next)) renderLibrary();
    else restore();
  };
  input.onkeydown = (event) => {
    if (event.isComposing) return;
    if (event.key === "Enter") {
      event.preventDefault();
      finish(true);
    } else if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      finish(false);
    }
  };
  input.onblur = () => finish(true);
}

function renderLibrary() {
  hideLibraryContext();
  const list = $("library-list");
  const inTrash = location.hash === trashRoute;
  $("library-maps").setAttribute("aria-pressed", String(!inTrash));
  $("library-trash").setAttribute("aria-pressed", String(inTrash));
  $("library-location").textContent = inTrash ? "回收站" : "我的思维";
  const query = $("library-query").value.trim().toLocaleLowerCase();
  const entries = libraryEntries(inTrash);
  const compareName = (a, b) => libraryNameOrder.compare(a.title, b.title);
  $("library-trash-more").hidden = !inTrash || !(entries.length || library.trashInvalid.length);
  const maps = entries.filter(({ title }) => title.toLocaleLowerCase().includes(query))
    .sort((a, b) => b.modified - a.modified || compareName(a, b));
  $("library-count").textContent = query ? `找到 ${maps.length} 张导图，共 ${entries.length} 张` : `${entries.length} 张导图`;
  $("library-columns").hidden = maps.length === 0;
  list.replaceChildren();
  for (const { id, title, modified } of maps) {
    const row = document.createElement("li");
    row.className = "library-row";
    const entry: any = document.createElement(inTrash ? "div" : "button");
    entry.className = "library-entry";
    entry.dataset.id = id;
    entry.title = title;
    if (!inTrash) {
      entry.type = "button";
      entry.setAttribute("aria-label", title);
      entry.onclick = () => openLibraryEntry(id);
    } else {
      entry.tabIndex = 0;
    }
    entry.setAttribute("aria-describedby", "library-context-hint");
    const details = document.createElement("span");
    details.className = "library-entry-details";
    const name = document.createElement("strong");
    name.textContent = title;
    details.append(name);
    if (fileMode) {
      const filename = document.createElement("span");
      filename.className = "library-file";
      const directory = inTrash
        ? (library.trashDirectory || joinLibraryPath(library.directory, ".trash"))
        : library.directory;
      const fullPath = joinLibraryPath(directory, id);
      filename.textContent = fullPath;
      filename.title = fullPath;
      details.append(filename);
    }
    entry.append(details);
    row.append(entry);
    const date = new Date(modified);
    const hasDate = modified && Number.isFinite(date.getTime());
    const time: any = document.createElement(hasDate ? "time" : "span");
    time.className = "library-time";
    if (hasDate) {
      time.dateTime = date.toISOString();
      time.textContent = libraryDate.format(date);
    } else {
      time.textContent = "—";
    }
    row.append(time);
    const openActions = (trigger, x, y) => openLibraryContext({ id, title, inTrash }, trigger, x, y);
    const openBelow = (trigger) => openLibraryContextBelow({ id, title, inTrash }, trigger);
    row.oncontextmenu = (event) => {
      event.preventDefault();
      if (event.clientX || event.clientY) openActions(entry, event.clientX, event.clientY);
      else openBelow(entry);
    };
    entry.onkeydown = (event) => {
      if (event.key === "Delete" || event.key === "Backspace") {
        if (inTrash) return;
        event.preventDefault();
        trashLibraryEntry(id);
        return;
      }
      if (event.key !== "ContextMenu" && !(event.shiftKey && event.key === "F10")) return;
      event.preventDefault();
      openBelow(entry);
    };
    list.append(row);
  }
  const empty = $("library-empty");
  empty.hidden = maps.length > 0 || (inTrash && !query && library.trashInvalid.length > 0);
  $("library-empty-message").textContent = query ? "没有匹配的导图。" : inTrash ? "回收站为空。" : "还没有导图，可以新建或导入 JSON。";
  const warning = $("library-warning");
  const invalid = inTrash ? library.trashInvalid.length : library.invalid.length;
  warning.textContent = invalid ? `已跳过 ${invalid} 个无法读取的 JSON 文件。` : "";
  warning.hidden = !warning.textContent;
}

function hideLibraryContext(restoreFocus = false) {
  if (libraryContext.hidden) return;
  libraryContext.hidden = true;
  libraryContext.replaceChildren();
  if (restoreFocus) libraryContextTrigger?.focus({ preventScroll: true });
  libraryContextTrigger = undefined;
}

function openLibraryContextBelow(options: any, trigger: any) {
  const bounds = trigger.getBoundingClientRect();
  openLibraryContext(options, trigger, bounds.left, bounds.bottom);
}

function openLibraryContext({ id, title, inTrash }: any = {}, trigger: any, x: number, y: number) {
  hideLibraryContext();
  libraryContextTrigger = trigger;
  const positionMenu = () => {
    if (libraryContext.hidden) return;
    const width = libraryContext.offsetWidth;
    const height = libraryContext.offsetHeight;
    libraryContext.style.left = `${Math.max(8, Math.min(x, window.innerWidth - width - 8))}px`;
    libraryContext.style.top = `${Math.max(8, Math.min(y, window.innerHeight - height - 8))}px`;
  };
  const action = (label, handler, danger = false) => {
    const control = document.createElement("button");
    control.type = "button";
    control.className = "button quiet";
    control.classList.toggle("danger", danger);
    control.textContent = label;
    if (title) control.setAttribute("aria-label", `${label} ${title}`);
    control.onclick = () => {
      hideLibraryContext(true);
      handler();
    };
    libraryContext.append(control);
  };
  if (!id) {
    action("清空回收站", confirmEmptyLibraryTrash, true);
  } else if (inTrash) {
    action("恢复", () => restoreTrashEntry(id));
    action("永久删除", () => confirmTrashDeletion([id], title), true);
  } else {
    action("重命名", () => startLibraryRename(id, title));
    action("删除", () => trashLibraryEntry(id));
    const versions = storedVersions(id);
    if (versions.length) {
      const history = document.createElement("details");
      const heading = document.createElement("summary");
      heading.textContent = "最近版本";
      history.append(heading);
      for (const version of versions) {
        const restore = document.createElement("button");
        restore.className = "button quiet library-version";
        restore.type = "button";
        restore.textContent = `恢复 ${new Date(version.time).toLocaleString()}`;
        restore.onclick = () => {
          hideLibraryContext(true);
          restoreLibraryVersion(id, version.source);
        };
        history.append(restore);
      }
      history.ontoggle = positionMenu;
      libraryContext.append(history);
    }
    const map = id === activeId ? workspace : library.documents.get(id);
    if (map && JSON.stringify(map).length > 120_000) {
      const hint = document.createElement("p");
      hint.className = "library-hint";
      hint.textContent = "导图较大，不保留新的历史版本。";
      libraryContext.append(hint);
    }
  }
  libraryContext.hidden = false;
  positionMenu();
  libraryContext.querySelector("button").focus({ preventScroll: true });
}

document.addEventListener("pointerdown", (event) => {
  if (!libraryContext.contains(event.target)) hideLibraryContext();
});
libraryContext.addEventListener("keydown", (event) => {
  if (event.key === "Escape") {
    event.preventDefault();
    event.stopPropagation();
    hideLibraryContext(true);
  }
});
libraryHome.addEventListener("scroll", () => hideLibraryContext());
window.addEventListener("resize", () => hideLibraryContext());

async function restoreLibraryVersion(id, source) {
  try {
    const previous = MindMap.parse(source);
    if (!await openLibraryEntry(id)) return;
    change(() => { workspace = previous; });
    toast("已恢复版本，可撤销。");
  } catch {
    toast("无法读取这个版本。");
  }
}

function download(blob, extension, title = workspace.title) {
  const filename = title.replace(/[<>:"/\\|?*\x00-\x1f]/g, "_");
  const name = `${filename}.${extension}`;
  (window as any).__mapMindDownloadName = name;
  const nativeSave = (window as any).webkit?.messageHandlers?.mapMindSave;
  if (nativeSave) {
    blob.arrayBuffer().then((buffer) => {
      const bytes = new Uint8Array(buffer);
      let binary = "";
      const chunk = 0x8000;
      for (let index = 0; index < bytes.length; index += chunk) {
        binary += String.fromCharCode.apply(null, bytes.subarray(index, index + chunk));
      }
      nativeSave.postMessage({ name, base64: btoa(binary) });
    }).catch(() => toast("导出失败，请重试。"));
    return;
  }
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

(window as any).__mapMindExportSaved = (name) => {
  toast(`已导出：${name}`);
};

function exportDrawing() {
  const theme = MindMap.themeFor(workspace);
  const appearance = MindMap.appearanceFor(workspace);
  const context = document.createElement("canvas").getContext("2d");
  const boxes = positions.size === entries.size ? positions
    : MindMap.layout(workspace.root, measurements, workspace.layout, workspace.free, appearance);
  const shapes = boxes === positions ? annotationShapes : MapAnnotations.geometry(workspace, entries, boxes);
  const nodes = Array.from(nodeLayer.children, (element: any) => {
    const box = boxes.get(element.dataset.id);
    const style = getComputedStyle(element);
    const label = element.firstElementChild;
    const { left, right } = topicTextInsets(style, getComputedStyle(label));
    context.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
    const lines = MapExport.wrapText(label.textContent, parseFloat(style.width) - left - right, context);
    return {
      ...box, left, lines, radius: parseFloat(style.borderRadius), background: style.backgroundColor,
      border: style.borderTopColor, color: style.color, font: style.fontFamily, size: style.fontSize,
      weight: style.fontWeight, lineHeight: parseFloat(style.lineHeight), dashed: style.borderTopStyle === "dashed",
      underline: element.dataset.shape === "underline" ? style.borderBottomColor : undefined,
    };
  });
  return MapExport.svg({
    title: workspace.title, bounds: mapBounds(boxes, shapes), appearance,
    connections: treeConnections(theme, boxes), nodes, shapes, entries, theme,
  });
}

async function exportImage() {
  const title = workspace.title;
  try {
    download(await MapExport.png(exportDrawing()), "png", title);
  } catch {
    toast("图片生成失败，请重试。");
  }
}

function openPrintPreview(event) {
  event.preventDefault();
  const image = exportDrawing();
  $("print-image").replaceChildren(image);
  $("export-dialog").close();
  $("print-preview").showModal();
}

const contextActions = $("context-actions");
const marquee = $("marquee");
const dragPreview = $("drag-preview");
const dropCue = $("drop-cue");
const [dropCueLine, dropCueMarker] = dropCue.children;
const mapSettings = $("map-settings");
const settingsTrigger = $("open-map-settings");
const settingsCategories = $("settings-categories");
const toolHint = $("tool-hint");
const nodeTools = $("node-tools");
const hintTools = [...nodeTools.querySelectorAll("button[data-hint-title]")];
let hintedTool;
let hoveredTool;
let toolHintTimer;

function hideToolHint() {
  clearTimeout(toolHintTimer);
  hintedTool?.removeAttribute("aria-describedby");
  hintedTool = undefined;
  toolHint.hidden = true;
}

function showToolHint(button) {
  hideToolHint();
  if (!libraryHome.hidden) return;
  hintedTool = button;
  const { hintTitle, hintDescription, hintKey } = button.dataset;
  $("tool-hint-title").textContent = hintTitle;
  $("tool-hint-description").textContent = hintDescription;
  const shortcut = $("tool-hint-key");
  shortcut.textContent = hintKey ?? "";
  shortcut.hidden = !hintKey;
  button.setAttribute("aria-describedby", "tool-hint-description");
  toolHint.hidden = false;
  const anchor = button.getBoundingClientRect();
  const area = editorControls.getBoundingClientRect();
  const toolbarBottom = nodeTools.getBoundingClientRect().bottom;
  const left = Math.max(0, Math.min(anchor.left - area.left, area.width - toolHint.offsetWidth));
  toolHint.style.left = `${left}px`;
  toolHint.style.top = `${toolbarBottom - area.top + 12}px`;
}

function leaveHintTool() {
  clearTimeout(toolHintTimer);
  hoveredTool = undefined;
  if (hintedTool && !hintedTool.matches(":focus-visible")) toolHintTimer = setTimeout(hideToolHint, 120);
}

nodeTools.addEventListener("pointermove", (event) => {
  if (event.pointerType === "touch") return;
  const target = event.target.closest("button[data-hint-title]") ?? hintTools.find((button) => {
    if (!button.disabled) return false;
    const box = button.getBoundingClientRect();
    return event.clientX >= box.left && event.clientX < box.right && event.clientY >= box.top && event.clientY < box.bottom;
  });
  if (target === hoveredTool) return;
  if (target) {
    hoveredTool = target;
    clearTimeout(toolHintTimer);
    if (hintedTool === target) return;
    hideToolHint();
    toolHintTimer = setTimeout(() => showToolHint(target), 350);
  } else leaveHintTool();
});
nodeTools.addEventListener("pointerleave", leaveHintTool);

for (const button of hintTools) {
  button.addEventListener("focus", () => {
    if (button.matches(":focus-visible")) showToolHint(button);
  });
  button.addEventListener("blur", hideToolHint);
  button.addEventListener("pointerdown", hideToolHint);
  button.addEventListener("click", hideToolHint);
}
toolHint.addEventListener("pointerenter", () => clearTimeout(toolHintTimer));
toolHint.addEventListener("pointerleave", (event) => {
  if (!hintedTool?.contains(event.relatedTarget) && !hintedTool?.matches(":focus-visible")) hideToolHint();
});
window.addEventListener("resize", hideToolHint);

function setRelationMode(source: any) {
  const wasActive = relationSource !== undefined;
  relationSource = source;
  relationTrack = [];
  relationSampleStep = 6;
  const active = source !== undefined;
  clearRelationPreview();
  const button = $("add-relation");
  button.setAttribute("aria-pressed", String(active));
  const label = active ? "取消连线" : "关系线";
  button.setAttribute("aria-label", label);
  button.dataset.hintTitle = label;
  button.dataset.hintDescription = active ? "退出连线模式" : "在两个主题之间添加关系线";
  button.dataset.hintKey = active ? "Esc" : "";
  syncAnnotationMode();
  if (wasActive && !active) $("toast").hidden = true;
}

function syncAnnotationMode() {
  board.toggleAttribute("data-connecting", relationSource !== undefined);
  for (const element of nodeLayer.children) {
    element.toggleAttribute("data-annotation-source", element.dataset.id === relationSource);
  }
}

function startRelation() {
  if (relationSource !== undefined) return setRelationMode(undefined);
  closeAnnotation();
  setMapSettings(false);
  if (selectedIds.size === 2) return connectTopics(...([...selectedIds] as [string, string]));
  setRelationMode(selectedIds.size === 1 ? selection : null);
  toast(relationSource === null ? "点击关系线的起点。" : "移动鼠标画出路线，点击另一主题完成连线。按 Esc 取消。");
}

function chooseRelationTopic(id, followPointer = false) {
  if (relationSource === null) {
    setRelationMode(id);
    toast("移动鼠标画出路线，点击另一主题完成连线。按 Esc 取消。");
  } else if (id !== relationSource) {
    const route = followPointer ? MapAnnotations.storeRoute(positions, relationSource, id, relationTrack) : [];
    connectTopics(relationSource, id, route);
  } else {
    toast("请选择不同的终点主题。");
  }
}

function clearRelationPreview() {
  relationTarget?.removeAttribute("data-annotation-target");
  relationTarget = undefined;
  relationPreview.setAttribute("hidden", "");
}

function updateRelationPreview(event) {
  if (event.target.closest(canvasControls)) return clearRelationPreview();
  const target = event.target.closest(".topic");
  const id = target?.dataset.id;
  if (id === relationSource) {
    relationTrack = [];
    relationSampleStep = 6;
    return clearRelationPreview();
  }
  const point = worldPoint(boardPoint(event));
  const last = relationTrack.at(-1);
  if (!last || Math.hypot(point.x - last.x, point.y - last.y) * view.zoom >= relationSampleStep) {
    if (relationTrack.length === MindMap.limits.relationPoints) {
      relationTrack = relationTrack.filter((_, index) => index % 2 === 0);
      relationSampleStep *= 2;
    }
    relationTrack.push(point);
  }
  const shape = MapAnnotations.preview(positions, relationSource, id, point, relationTrack);
  if (!shape) return clearRelationPreview();
  if (relationTarget !== target) {
    relationTarget?.removeAttribute("data-annotation-target");
    relationTarget = target;
    relationTarget?.setAttribute("data-annotation-target", "");
  }
  relationPreview.toggleAttribute("data-snapped", Boolean(target));
  $("relation-preview-line").setAttribute("d", shape.path);
  $("relation-preview-arrow").setAttribute("d", shape.arrow);
  relationPreview.removeAttribute("hidden");
}

function connectTopics(from, to, route = []) {
  setRelationMode(undefined);
  const relations = workspace.relations ?? [];
  const existing = relations.find((item) => (item.from === from && item.to === to) || (item.from === to && item.to === from));
  if (existing) return toast("两个主题之间已有关系线，点击现有连线可编辑。");
  if (relations.length >= MindMap.limits.nodes) return toast("已达到关系线数量上限。");
  const relation: any = { id: MindMap.topic("").id, from, to, label: "", color: 2, style: "curved" };
  if (route.length) relation.route = route;
  change(() => { workspace.relations = [...relations, relation]; });
}

function selectedRelationElement() {
  return [...annotationLayer.children].find((line) => line.dataset.id === editedRelationId);
}

function syncRelationSettings() {
  if (editedRelationId === undefined) return;
  const item = workspace.relations?.find(({ id }) => id === editedRelationId);
  const line = selectedRelationElement();
  if (!item || !line) return closeAnnotation();
  line.setAttribute("aria-pressed", "true");
  $("annotation-scope").textContent = `${entries.get(item.from).node.text} → ${entries.get(item.to).node.text}`;
  if (relationLabel.defaultValue !== item.label) {
    relationLabel.defaultValue = item.label;
    relationLabel.value = item.label;
  }
  $("annotation-color").value = String(item.color);
  $("annotation-style").value = item.style ?? "curved";
}

function openAnnotation(id, focusLabel = false) {
  if (editedRelationId !== id) {
    closeAnnotation();
    const item = workspace.relations?.find((relation) => relation.id === id);
    if (!item) return;
    setMapSettings(false);
    editedRelationId = id;
    relationLabel.defaultValue = item.label;
    relationLabel.value = item.label;
    relationSettings.hidden = false;
    syncRelationSettings();
  }
  if (focusLabel) {
    relationLabel.focus({ preventScroll: true });
    relationLabel.select();
  }
}

function closeAnnotation(restoreFocus = false) {
  if (relationSettings.hidden) return;
  if (document.activeElement === relationLabel) relationLabel.blur();
  const line = selectedRelationElement();
  line?.removeAttribute("aria-pressed");
  editedRelationId = undefined;
  relationSettings.hidden = true;
  if (restoreFocus) (line ?? board).focus({ preventScroll: true });
}

function updateAnnotation(field, value) {
  const item = workspace.relations?.find(({ id }) => id === editedRelationId);
  if (!item || item[field] === value) return;
  change(() => {
    workspace.relations = workspace.relations.map((relation) => relation.id === item.id ? { ...relation, [field]: value } : relation);
  });
}

function syncLineSettings() {
  for (const button of $("line-style-options").children) {
    button.setAttribute("aria-pressed", String(button.dataset.style === workspace.lineStyle));
  }
}

function syncThemeSettings(theme) {
  for (const button of $("theme-options").children) {
    button.setAttribute("aria-pressed", String(button.dataset.theme === (workspace.theme ?? MindMap.defaultTheme)));
  }
  const annotationOptions = $("annotation-color").options;
  for (const [index, color] of theme.colors.entries()) annotationOptions[index].text = color.name;
}

function syncAppearanceSettings(appearance) {
  $("appearance-background").value = appearance.background;
  $("appearance-grid").checked = appearance.grid;
  $("reset-background").disabled = workspace.appearance?.background === undefined;
  $("reset-appearance").disabled = !workspace.appearance;
  for (const [axis, field] of [["horizontal", "horizontalGap"], ["vertical", "verticalGap"]]) {
    $(`appearance-${axis}`).value = appearance[field];
    $(`appearance-${axis}-value`).textContent = `${appearance[field]} px`;
  }
}

function changeAppearance(field, value) {
  const defaults = MindMap.appearanceFor({ theme: workspace.theme });
  if (value === defaults[field] && field !== "background") value = undefined;
  if (workspace.appearance?.[field] === value) return;
  change(() => {
    const appearance = { ...workspace.appearance };
    if (value === undefined) delete appearance[field];
    else appearance[field] = value;
    if (Object.keys(appearance).length) workspace.appearance = appearance;
    else delete workspace.appearance;
  });
}

function showSettingsCategory(category) {
  for (const button of settingsCategories.children) {
    const active = button.dataset.category === category;
    button.setAttribute("aria-pressed", String(active));
    $(button.getAttribute("aria-controls")).hidden = !active;
  }
}

function setMapSettings(open, restoreFocus = false) {
  if (open) closeAnnotation();
  mapSettings.hidden = !open;
  settingsTrigger.setAttribute("aria-expanded", String(open));
  if (open) settingsCategories.querySelector('[aria-pressed="true"]').focus();
  else if (restoreFocus) settingsTrigger.focus({ preventScroll: true });
}

function openContext(point, target) {
  if (target && !selectedIds.has(target)) setSelection(target);
  menuPoint = point;
  menuTarget = target;
  const multiple = !!target && selectedIds.size > 1;
  const canDelete = !!target && canDeleteSelection();
  $("context-free").hidden = !!target;
  $("context-paste").disabled = !nodeClipboard;
  $("context-copy").hidden = !target;
  $("context-cut").hidden = !canDelete;
  $("context-child").hidden = !target || multiple || $("add-child").disabled;
  $("context-auto-width").hidden = !target || !selectedTopicsWithCustomWidth().length;
  $("context-collapse").hidden = !target || multiple || !entries.get(target).node.children.length;
  $("context-collapse").textContent = target && collapsedCanvas.has(target) ? "展开分支" : "折叠分支";
  $("context-delete").hidden = !canDelete;
  $("context-relation").hidden = !target || (multiple && selectedIds.size !== 2);
  contextActions.hidden = false;
  contextActions.style.left = `${Math.max(0, Math.min(point.x, board.clientWidth - contextActions.offsetWidth))}px`;
  contextActions.style.top = `${Math.max(0, Math.min(point.y, board.clientHeight - contextActions.offsetHeight))}px`;
  contextActions.querySelector("button:not([disabled]):not([hidden])")?.focus({ preventScroll: true });
}

function hideContext() {
  contextActions.hidden = true;
}

function runContext(action) {
  hideContext();
  board.focus({ preventScroll: true });
  action();
}

function selectedTopicsWithCustomWidth() {
  return [...selectedIds].map((id) => entries.get(id).node).filter((node) => node.width !== undefined);
}

function restoreAutomaticWidth() {
  const topics = selectedTopicsWithCustomWidth();
  if (!topics.length) return;
  change(() => {
    for (const node of topics) delete node.width;
  });
}

function marqueeBox(start, end) {
  return {
    left: Math.min(start.x, end.x), right: Math.max(start.x, end.x),
    top: Math.min(start.y, end.y), bottom: Math.max(start.y, end.y),
  };
}

function previewMove(gesture, x, y) {
  const translate = `${x}px ${y}px`;
  for (const element of gesture.elements) element.style.translate = translate;
  if (!annotationShapes.length) return;
  if (gesture.basePositions !== positions) {
    gesture.basePositions = positions;
    gesture.shiftedPositions = new Map(positions);
  }
  const shifted = gesture.shiftedPositions;
  for (const id of gesture.moving) {
    const box = positions.get(id);
    if (!box) continue;
    shifted.set(id, { ...box, x: box.x + x, y: box.y + y });
  }
  MapAnnotations.updateGeometry(annotationLayer, MapAnnotations.moveGeometry(annotationShapes, positions, shifted, gesture.moving));
}

function dropZone(target, y, previous) {
  const box = positions.get(target.dataset.id);
  const relativeY = (y - box.y) / box.height;
  if (previous?.target === target) {
    const margin = Math.min(4 / (view.zoom * box.height), .1);
    if (previous.placement === "before" && relativeY < .25 + margin) return "before";
    if (previous.placement === "after" && relativeY > .75 - margin) return "after";
    if (previous.placement === "child" && relativeY >= .25 - margin && relativeY <= .75 + margin) return "child";
  }
  if (relativeY < .25) return "before";
  if (relativeY > .75) return "after";
  return "child";
}

function canMoveBranches(gesture, parentId) {
  const valid = gesture.validParents;
  if (!valid.has(parentId)) {
    valid.set(parentId, gesture.nodes.every(({ id }) => MindMap.canReparent(entries, id, parentId)));
  }
  return valid.get(parentId);
}

function canInsertBeside(gesture, targetId) {
  const parent = entries.get(targetId).parent;
  return !gesture.sourceIds.has(targetId) && Boolean(parent) &&
    (gesture.parent === parent || canMoveBranches(gesture, parent.id));
}

function visibleDropSiblings(parent, direction, gesture) {
  let sides = gesture.siblings.get(parent.id);
  if (!sides) {
    sides = { [-1]: [], 1: [] };
    for (const child of parent.children) {
      const side = positions.get(child.id)?.direction;
      if (side && !gesture.sourceIds.has(child.id)) sides[side].push(child);
    }
    gesture.siblings.set(parent.id, sides);
  }
  return sides[direction];
}

function branchGap(point, gesture, ghostLeft, ghostRight) {
  const { verticalGap } = MindMap.appearanceFor(workspace);
  let nearest = null;
  let nearestOverlapped = null;
  for (const { node, box: parentBox } of gesture.gapParents) {
    const endZone = Math.max(24 / view.zoom, dropSiblingGap(node, verticalGap) / 2);
    const direction = point.x < parentBox.x + parentBox.width / 2 ? -1 : 1;
    const parentEdge = direction === 1 ? parentBox.x + parentBox.width : parentBox.x;
    if ((point.x - parentEdge) * direction < 0) continue;

    const siblings = visibleDropSiblings(node, direction, gesture);
    for (let index = 0; index <= siblings.length; index += 1) {
      const previous = siblings[index - 1];
      const next = siblings[index];
      const anchor = next ?? previous;
      if (!anchor) continue;
      const upper = positions.get(previous?.id);
      const lower = positions.get(next?.id);
      const top = upper ? upper.y + upper.height : lower.y - endZone;
      const bottom = lower ? lower.y : top + endZone;
      if (top >= bottom || point.y < top || point.y > bottom) continue;

      const box = positions.get(anchor.id);
      const other = upper ?? box;
      const farEdge = direction === 1
        ? Math.max(box.x + box.width, other.x + other.width)
        : Math.min(box.x, other.x);
      const outside = (point.x - farEdge) * direction > 8 / view.zoom;
      if (outside) {
        const ghostEdge = direction === 1 ? ghostLeft : ghostRight;
        if ((ghostEdge - farEdge) * direction > 0) continue;
      }
      const y = upper && lower ? (top + bottom) / 2 : upper ? top : bottom;
      const horizontalDistance = Math.max(0, (point.x - farEdge) * direction);
      const distance = Math.hypot(horizontalDistance, y - point.y);
      const best = outside ? nearestOverlapped : nearest;
      if (best && distance >= best.distance) continue;
      if (!canInsertBeside(gesture, anchor.id)) continue;
      const candidate = { id: anchor.id, distance, placement: next ? "before" : "after" };
      if (outside) nearestOverlapped = candidate;
      else nearest = candidate;
    }
  }

  const gap = nearest ?? nearestOverlapped;
  if (!gap) return null;
  const target = topicElements.get(gap.id);
  return { target, placement: gap.placement };
}

function dropDirection(target, x) {
  return target.direction ?? (target === positions.get(workspace.root.id) && workspace.layout === "balanced" &&
    x < target.x + target.width / 2 ? -1 : 1);
}

function childDrop(target, x) {
  return { target, placement: "child", direction: dropDirection(positions.get(target.dataset.id), x) };
}

function outwardChildDrop(point, ghost, right, gesture) {
  let nearest = null;
  let distance = Infinity;
  for (const { id, target, box } of gesture.targets) {
    if (dropZone(target, point.y, gesture.drop) !== "child") continue;
    const direction = dropDirection(box, point.x);
    const edge = direction === 1 ? box.x + box.width : box.x;
    const outward = (point.x - edge) * direction;
    const ghostDistance = ((direction === 1 ? ghost.x : right) - edge) * direction;
    if (outward < 0 || Math.min(outward, ghostDistance) > 24 / view.zoom) continue;
    const score = Math.hypot(outward, point.y - box.y - box.height / 2);
    if (score >= distance || !canMoveBranches(gesture, id)) continue;
    nearest = { target, placement: "child", direction };
    distance = score;
  }
  return nearest;
}

function branchDrop(hit, point, gesture) {
  if (!hit || !board.contains(hit) || hit.closest(canvasControls)) return null;

  const { parent, sourceIds } = gesture;
  const world = worldPoint(point);
  const target = hit.closest(".topic");
  if (target) {
    const id = target.dataset.id;
    if (!entries.get(id).parent) return canMoveBranches(gesture, id) ? childDrop(target, world.x) : null;
    const placement = dropZone(target, world.y, gesture.drop);
    if (placement === "child") {
      return canMoveBranches(gesture, id) ? childDrop(target, world.x) : null;
    }
    return canInsertBeside(gesture, id) ? { target, placement } : null;
  }

  const ghost = worldPoint(dragGhostPoint(gesture, point));
  const right = ghost.x + gesture.preview.width / view.zoom;
  if (!hit.closest(".map-annotation")) {
    const gap = branchGap(world, gesture, ghost.x, right);
    if (gap) return gap;
    const child = outwardChildDrop(world, ghost, right, gesture);
    if (child) return child;
  }

  const bottom = ghost.y + gesture.preview.height / view.zoom;
  let largestOverlap = -1;
  let drop = null;
  for (const { id, target, box } of gesture.targets) {
    if (sourceIds.has(id)) continue;
    const width = Math.min(right, box.x + box.width) - Math.max(ghost.x, box.x);
    const height = Math.min(bottom, box.y + box.height) - Math.max(ghost.y, box.y);
    if (width < 0 || height < 0 || width * height <= largestOverlap) continue;
    const placement = dropZone(target, world.y, gesture.drop);
    if (entries.get(id).parent === parent && placement !== "child") {
      drop = { target, placement };
    } else if (canMoveBranches(gesture, id)) {
      drop = childDrop(target, world.x);
    } else {
      continue;
    }
    largestOverlap = width * height;
  }
  return drop;
}

function dragGhostPoint(gesture, point) {
  return {
    x: gesture.preview.x + point.x - gesture.point.x,
    y: gesture.preview.y + point.y - gesture.point.y,
  };
}

function clearDropIndicator(gesture) {
  const { drop } = gesture;
  drop?.target.classList.remove("drop-target");
  drop?.target.removeAttribute("data-drop-side");
  gesture.dropParent?.classList.remove("drop-parent");
  gesture.dropParent = null;
  dropCue.setAttribute("hidden", "");
}

function sameBranchDrop(first, second) {
  return first?.target === second?.target && first?.placement === second?.placement && first?.direction === second?.direction;
}

function dropSiblingGap(parent, verticalGap) {
  return verticalGap + (parent === workspace.root ? 14 : 0);
}

function visibleBranchSpan(node) {
  const box = positions.get(node.id);
  let top = box.y;
  let bottom = box.y + box.height;
  for (const child of node.children) {
    if (!positions.has(child.id)) continue;
    const span = visibleBranchSpan(child);
    top = Math.min(top, span.top);
    bottom = Math.max(bottom, span.bottom);
  }
  return { top, bottom };
}

function showDropCue(drop, destination, gesture) {
  const targetId = drop.target.dataset.id;
  const target = positions.get(targetId);
  const parent = positions.get(destination.id);
  const { horizontalGap, verticalGap } = MindMap.appearanceFor(workspace);
  const asChild = drop.placement === "child";
  const width = 38 / view.zoom;
  const maxHeight = 17 / view.zoom;
  const direction = drop.direction ?? target.direction;
  const { node } = entries.get(targetId);
  const siblings = visibleDropSiblings(destination, direction, gesture);
  const gap = dropSiblingGap(destination, verticalGap);
  const edgeGap = Math.max(gap / 2, maxHeight / 2 + 2 / view.zoom);

  let height = maxHeight;
  let edge, centerY;
  if (asChild) {
    const last = siblings.at(-1);
    const lastBox = positions.get(last?.id);
    const distance = Math.min(horizontalGap, 26 / view.zoom);
    edge = lastBox ? (direction === 1 ? lastBox.x : lastBox.x + lastBox.width)
      : (direction === 1 ? parent.x + parent.width + distance : parent.x - distance);
    centerY = last ? visibleBranchSpan(last).bottom + edgeGap : target.y + target.height / 2;
  } else {
    const before = drop.placement === "before";
    const neighbor = positions.get(siblings[siblings.indexOf(node) + (before ? -1 : 1)]?.id);
    const span = visibleBranchSpan(node);
    edge = direction === 1 ? target.x : target.x + target.width;
    centerY = before ? span.top - edgeGap : span.bottom + edgeGap;
    if (neighbor) {
      const upper = before ? neighbor : target;
      const lower = before ? target : neighbor;
      const top = upper.y + upper.height;
      const gap = lower.y - top;
      if (gap > 0) {
        edge = direction === 1 ? Math.min(edge, neighbor.x) : Math.max(edge, neighbor.x + neighbor.width);
        centerY = top + gap / 2;
        height = Math.min(maxHeight, gap * .75);
      }
    }
  }
  const x = direction === 1 ? edge : edge - width;
  const marker = { x, y: centerY - height / 2, width, height, direction };
  for (const attribute of ["x", "y", "width", "height"]) {
    dropCueMarker.setAttribute(attribute, marker[attribute]);
  }
  const children = destination.children.map(({ id }) => positions.get(id)).filter((box) => box?.direction === direction);
  const fork = workspace.lineStyle === "rounded" ? MindMap.roundedFork(parent, children, direction) : null;
  if (fork) {
    const start = direction === 1 ? parent.x + parent.width : parent.x;
    const startY = parent.y + parent.height / 2;
    dropCueLine.setAttribute("d", `M ${start} ${startY} H ${fork.spine} V ${centerY} H ${edge}`);
  } else {
    dropCueLine.setAttribute("d", MindMap.edgePath(parent, marker, workspace.lineStyle));
  }
  dropCue.removeAttribute("hidden");
}

function branchDropPlan(gesture, drop) {
  if (!drop) return null;
  const { nodes, parent, sourceIds } = gesture;
  const target = entries.get(drop.target.dataset.id);
  if (drop.placement === "child") {
    const side = workspace.layout === "balanced" && target.node === workspace.root
      ? (drop.direction === -1 ? "left" : "right") : undefined;
    return { destination: target.node, to: target.node.children.length, side };
  }

  const destination = target.parent;
  const siblings = destination === parent
    ? parent.children.filter(({ id }) => !sourceIds.has(id))
    : destination.children;
  const to = siblings.indexOf(target.node) + Number(drop.placement === "after");
  const side = workspace.layout === "balanced" && destination === workspace.root ? target.node.side : undefined;
  const unchanged = destination === parent && nodes.every((node, index) =>
    parent.children[to + index] === node && (side === undefined || node.side === side) && !node.offset);
  return unchanged ? null : { destination, to, side };
}

function paintDropConnections(boxes: any, theme: any, movingIds = undefined) {
  drawTreeConnections(treeConnections(theme, boxes));
  const shapes = movingIds ? MapAnnotations.moveGeometry(annotationShapes, positions, boxes, movingIds) : annotationShapes;
  MapAnnotations.updateGeometry(annotationLayer, shapes);
}

function stopDropMotion() {
  if (!dropMotion) return false;
  const { frame, moving } = dropMotion;
  cancelAnimationFrame(frame);
  for (const { topic, toggle } of moving) {
    topic.style.removeProperty("translate");
    toggle?.style.removeProperty("translate");
  }
  board.removeAttribute("data-drop-motion");
  dropMotion = null;
  return true;
}

function animateDropLayout(from) {
  const boxes = positions;
  const theme = MindMap.themeFor(workspace);
  const moving = Array.from(nodeLayer.children).flatMap((topic: any) => {
    const id = topic.dataset.id;
    const start = from.get(id);
    const end = boxes.get(id);
    if (!start || !end || (start.x === end.x && start.y === end.y)) return [];
    return [{ topic, toggle: branchToggles.get(id), id, end, dx: start.x - end.x, dy: start.y - end.y }];
  });
  if (!moving.length || matchMedia("(prefers-reduced-motion: reduce)").matches) return;

  const duration = 125;
  const started = performance.now();
  const frameBoxes = new Map(boxes);
  const movingIds = new Set(moving.map(({ id }) => id));
  const motion = { moving, frame: 0 };
  dropMotion = motion;
  board.setAttribute("data-drop-motion", "");
  function paint(now) {
    const progress = Math.min(1, (now - started) / duration);
    if (progress === 1) {
      stopDropMotion();
      paintDropConnections(boxes, theme);
      return;
    }
    const remaining = (1 - progress) ** 3;
    for (const { topic, toggle, id, end, dx, dy } of moving) {
      const x = dx * remaining;
      const y = dy * remaining;
      const offset = `${x}px ${y}px`;
      topic.style.translate = offset;
      if (toggle) toggle.style.translate = offset;
      frameBoxes.set(id, { ...end, x: end.x + x, y: end.y + y });
    }
    paintDropConnections(frameBoxes, theme, movingIds);
    motion.frame = requestAnimationFrame(paint);
  }
  paint(started);
}

function previewReparent(gesture, pointer, point) {
  const hit = document.elementFromPoint(pointer.clientX, pointer.clientY);
  const drop = branchDrop(hit, point, gesture);
  if (!sameBranchDrop(drop, gesture.drop)) {
    clearDropIndicator(gesture);
    gesture.drop = drop;
    const plan = branchDropPlan(gesture, drop);
    if (plan) {
      if (drop.placement === "child") {
        drop.target.classList.add("drop-target");
      } else {
        drop.target.dataset.dropSide = drop.placement;
        gesture.dropParent = topicElements.get(plan.destination.id);
        gesture.dropParent?.classList.add("drop-parent");
      }
      showDropCue(drop, plan.destination, gesture);
    }
  }
  const ghost = worldPoint(dragGhostPoint(gesture, point));
  dragPreview.style.translate = `${ghost.x}px ${ghost.y}px`;
  dragPreview.style.scale = gesture.preview.zoom / view.zoom;
}

function applyBranchDrop(gesture, plan) {
  const previous = positions;
  const { nodes, parent, sourceIds } = gesture;
  const { destination, to, side } = plan;
  change(() => {
    parent.children = parent.children.filter(({ id }) => !sourceIds.has(id));
    destination.children.splice(to, 0, ...nodes);
    for (const node of nodes) {
      if (side !== undefined) node.side = side;
      delete node.offset;
    }
    collapsedCanvas.delete(destination.id);
  }, { nodeMove: true });
  animateDropLayout(previous);
  saveView();
}

function nodeDragPanSpeed(point) {
  const width = board.clientWidth;
  const height = board.clientHeight;
  if (point.x < 0 || point.x >= width || point.y < 0 || point.y >= height) return { x: 0, y: 0 };
  const speed = (position, size) => {
    const zone = Math.min(48, size / 4);
    return 680 * (Math.max(0, 1 - position / zone) - Math.max(0, 1 - (size - position) / zone));
  };
  return { x: speed(point.x, width), y: speed(point.y, height) };
}

function updateNodeDragPreview(gesture, point) {
  if (gesture.mode === "reparent") {
    previewReparent(gesture, gesture.pointer, point);
  } else {
    const current = worldPoint(point);
    previewMove(gesture, current.x - gesture.start.x, current.y - gesture.start.y);
  }
}

function queueNodeDrag(gesture, event) {
  gesture.pointer = { clientX: event.clientX, clientY: event.clientY };
  if (gesture.frame !== undefined) return;
  function paint(now) {
    gesture.frame = undefined;
    if (drag !== gesture) return;
    const point = boardPoint(gesture.pointer);
    const speed = nodeDragPanSpeed(point);
    if (speed.x || speed.y) {
      if (gesture.panTime !== undefined) {
        const seconds = Math.max(0, Math.min(34, now - gesture.panTime)) / 1000;
        view.x += speed.x * seconds;
        view.y += speed.y * seconds;
        gesture.panned = true;
        transform(false);
      }
      gesture.panTime = now;
      gesture.frame = requestAnimationFrame(paint);
    } else {
      gesture.panTime = undefined;
    }
    updateNodeDragPreview(gesture, point);
  }
  gesture.frame = requestAnimationFrame(paint);
}

nodeLayer.addEventListener("focusin", (event) => {
  const node = event.target.closest(".topic");
  if (node) setSelection(node.dataset.id);
});
branchToggleLayer.addEventListener("click", (event) => {
  const control = event.target.closest(".branch-toggle");
  if (control) toggleCanvasBranch(control.dataset.id);
});
nodeLayer.addEventListener("click", (event) => {
  const node = event.target.closest(".topic");
  if (!node || event.target.closest(".topic-resize")) return;
  closeAnnotation();
  if (relationSource !== undefined) {
    chooseRelationTopic(node.dataset.id, event.detail > 0 && event.pointerType !== "touch");
    return;
  }
  if (event.shiftKey) {
    const ids = new Set(selectedIds);
    if (ids.has(node.dataset.id)) ids.delete(node.dataset.id);
    else ids.add(node.dataset.id);
    selectGroup(ids, node.dataset.id);
  } else {
    setSelection(node.dataset.id, true);
  }
});
nodeLayer.addEventListener("dblclick", (event) => {
  if (!board.hasAttribute("data-connecting") && !event.shiftKey && !event.target.closest(".topic-resize") &&
      event.target.closest(".topic")) beginEdit();
});

annotationLayer.addEventListener("pointerdown", (event) => {
  if (event.button === 0 && document.activeElement === relationLabel) event.preventDefault();
});
annotationLayer.addEventListener("click", (event) => editCanvasAnnotation(event.target));
annotationLayer.addEventListener("keydown", (event) => {
  if (event.key !== "Enter" && event.key !== " ") return;
  event.preventDefault();
  editCanvasAnnotation(event.target, true);
});

function editCanvasAnnotation(target, focusLabel = false) {
  if (relationSource !== undefined) return;
  const group = target.closest(".map-annotation");
  if (!group) return;
  openAnnotation(group.dataset.id, focusLabel);
}

document.addEventListener("pointerdown", (event) => {
  const target = event.target as Element;
  if (!target.closest("#context-actions")) hideContext();
  if (!mapSettings.hidden && !target.closest("#map-settings, #open-map-settings")) {
    setMapSettings(false);
  }
});
function cancelContextHold() {
  clearTimeout(contextHold?.timer);
  contextHold = null;
}

board.addEventListener("contextmenu", (event) => {
  if (!(event.target as Element).closest("input, textarea")) event.preventDefault();
});
board.addEventListener("pointerdown", (event) => {
  cancelContextHold();
  if (!event.isPrimary || (event.target as Element).closest(`${canvasControls}, .map-annotation, .branch-toggle`)) return;
  if (!drag && stopDropMotion()) paintDropConnections(positions, MindMap.themeFor(workspace));
  const point = boardPoint(event);
  const topic = event.target.closest(".topic");
  if (topic && event.button === 0 && board.hasAttribute("data-connecting")) return;
  if (relationSource !== undefined) clearRelationPreview();
  const resizeHandle = event.target.closest(".topic-resize");
  if (event.pointerType === "touch" && event.button === 0 && !resizeHandle) {
    const timer = setTimeout(() => {
      clearGesture();
      openContext(point, topic?.dataset.id);
    }, 500);
    contextHold = { id: event.pointerId, point, timer };
  }
  if (event.button === 2) {
    event.preventDefault();
    drag = { id: event.pointerId, mode: "select", point, target: topic?.dataset.id, additive: event.shiftKey };
  } else if (event.button === 0 && topic && event.shiftKey) {
    event.preventDefault();
    return;
  } else if (event.button === 0 && resizeHandle) {
    const resizeTargets = new Map();
    for (const element of nodeLayer.children) {
      const id = element.dataset.id;
      if (!selectedIds.has(id)) continue;
      const { node } = entries.get(id);
      const startWidth = positions.get(id).width;
      const minWidth = Math.max(MindMap.limits.minTopicWidth, parseFloat(getComputedStyle(element).minWidth) || 0);
      resizeTargets.set(id, { node, startWidth, minWidth });
    }
    const direction = resizeHandle.dataset.side === "left" ? -1 : 1;
    event.preventDefault();
    drag = { id: event.pointerId, mode: "resize", point, resizeTargets, direction, zoom: view.zoom, widthDelta: 0 };
    board.classList.add("resizing");
  } else if (event.button === 0 && topic?.hasAttribute("data-free")) {
    const id = topic.dataset.id;
    const desired = selectedIds.has(id) ? selectedIds : new Set([id]);
    const roots = workspace.free.filter(({ node }) => desired.has(node.id));
    const moving = new Set([...entries].filter(([, entry]) => roots.some(({ node }) => node.id === entry.freeRoot)).map(([key]) => key));
    const elements = [...nodeLayer.children, ...connections.children, ...branchToggleLayer.children]
      .filter((element) => moving.has(element.dataset.id));
    event.preventDefault();
    drag = { id: event.pointerId, mode: "move", point, start: worldPoint(point), roots, elements, moving, selection: desired, target: id };
    return;
  } else if (event.button === 0 && topic?.hasAttribute("data-movable")) {
    const source = topic.dataset.id;
    const { node, parent } = entries.get(source);
    const nodes = selectedIds.has(source) ? parent.children.filter(({ id }) => selectedIds.has(id)) : [node];
    const sourceIds = new Set(nodes.map(({ id }) => id));
    const elements = [...nodeLayer.children].filter((element) => sourceIds.has(element.dataset.id));
    event.preventDefault();
    drag = { id: event.pointerId, mode: "reparent", point, start: worldPoint(point), source: topic, parent, nodes, sourceIds, elements };
    return;
  } else if (event.button === 0 && !topic) {
    drag = { id: event.pointerId, mode: "pan", clientX: event.clientX, clientY: event.clientY, x: view.x, y: view.y };
    board.classList.add("panning");
  } else {
    return;
  }
  board.setPointerCapture(event.pointerId);
});

function moveCanvasPan(gesture, event) {
  const dx = event.clientX - gesture.clientX;
  const dy = event.clientY - gesture.clientY;
  if (!gesture.moved) {
    if (Math.hypot(dx, dy) < 5) return;
    gesture.moved = true;
    cancelContextHold();
    clearTimeout(viewSaveTimer);
  }
  view.x = gesture.x + dx;
  view.y = gesture.y + dy;
}

board.addEventListener("pointermove", (event) => {
  if (typeof relationSource === "string" && !drag && event.isPrimary && event.pointerType !== "touch") updateRelationPreview(event);
  if (drag?.id !== event.pointerId && contextHold?.id !== event.pointerId) return;
  if (drag?.id === event.pointerId && drag.mode === "pan") {
    moveCanvasPan(drag, event);
    if (drag.moved) queueViewTransform();
    return;
  }
  const point = boardPoint(event);
  if (contextHold?.id === event.pointerId && Math.hypot(point.x - contextHold.point.x, point.y - contextHold.point.y) >= 5) {
    cancelContextHold();
  }
  if (drag?.id !== event.pointerId) return;
  const dx = point.x - drag.point.x;
  const dy = point.y - drag.point.y;
  if (drag.mode === "resize") {
    if (!drag.moved && Math.abs(dx) < 5) return;
    drag.moved = true;
    const widthDelta = Math.round(dx * drag.direction / drag.zoom);
    if (widthDelta !== drag.widthDelta) {
      drag.widthDelta = widthDelta;
      const gesture = drag;
      if (gesture.frame === undefined) {
        gesture.frame = requestAnimationFrame(() => {
          gesture.frame = undefined;
          if (drag === gesture) previewTopicWidths(gesture);
        });
      }
    }
    return;
  }
  if (!drag.moved && Math.hypot(dx, dy) < 5) return;
  if (!drag.moved && drag.mode === "move") {
    board.setPointerCapture(event.pointerId);
    selectGroup(drag.selection, drag.target);
  } else if (!drag.moved && drag.mode === "reparent") {
    const id = drag.source.dataset.id;
    if (!entries.get(id)?.parent) return clearGesture();
    board.setPointerCapture(event.pointerId);
    selectGroup(drag.sourceIds, id);
    for (const element of drag.elements) element.classList.add("reparent-source");
    board.classList.add("reparenting");
    const box = positions.get(id);
    const frame = drag.source.getBoundingClientRect();
    const sourceLabel = drag.source.firstElementChild;
    const label = sourceLabel.cloneNode(true);
    label.style.width = `${Math.ceil(sourceLabel.getBoundingClientRect().width / view.zoom)}px`;
    drag.preview = {
      x: drag.point.x - (drag.start.x - box.x) * view.zoom,
      y: drag.point.y - (drag.start.y - box.y) * view.zoom,
      width: frame.width,
      height: frame.height,
      zoom: view.zoom,
    };
    drag.validParents = new Map();
    drag.siblings = new Map();
    drag.targets = [];
    drag.gapParents = [];
    // Keep the existing DOM order for tied overlap targets and layout order for tied gaps.
    for (const target of nodeLayer.children) {
      const id = target.dataset.id;
      const box = positions.get(id);
      if (box) drag.targets.push({ id, target, box });
    }
    for (const [id, box] of positions) {
      const { node } = entries.get(id);
      if (node.children.length && !collapsedCanvas.has(id)) drag.gapParents.push({ node, box });
    }
    dragPreview.style.cssText = drag.source.style.cssText;
    dragPreview.dataset.level = drag.source.dataset.level;
    dragPreview.dataset.shape = drag.source.dataset.shape;
    dragPreview.toggleAttribute("data-custom-width", drag.source.hasAttribute("data-custom-width"));
    dragPreview.replaceChildren(label);
    Object.assign(dragPreview.style, {
      left: "0px",
      top: "0px",
      width: `${frame.width / view.zoom}px`,
      height: `${frame.height / view.zoom}px`,
    });
    dragPreview.toggleAttribute("data-group", drag.nodes.length > 1);
    dragPreview.hidden = false;
  }
  drag.moved = true;
  if (drag.mode === "move" || drag.mode === "reparent") {
    queueNodeDrag(drag, event);
  } else {
    const { left, right, top, bottom } = marqueeBox(drag.point, point);
    marquee.hidden = false;
    Object.assign(marquee.style, { left: `${left}px`, top: `${top}px`, width: `${right - left}px`, height: `${bottom - top}px` });
  }
});
board.addEventListener("pointerleave", clearRelationPreview);

function resizedTopicWidth({ startWidth, minWidth }, widthDelta) {
  return Math.max(minWidth, Math.min(MindMap.limits.maxTopicWidth, startWidth + widthDelta));
}

function previewTopicWidths({ resizeTargets, widthDelta }) {
  const topics = [];
  for (const [id, target] of resizeTargets) {
    if (entries.get(id)?.node !== target.node) continue;
    const topic = topicElements.get(id);
    setTopicWidth(topic, widthDelta ? resizedTopicWidth(target, widthDelta) : target.node.width);
    topics.push(topic);
  }
  relayoutMeasuredTopics(topics);
  if (editor) alignEditor(topicElements.get(editor.dataset.id));
}

function clearGesture() {
  cancelContextHold();
  const resized = drag?.mode === "resize" && drag.moved ? drag : null;
  if (drag?.frame !== undefined) cancelAnimationFrame(drag.frame);
  if (drag?.mode === "pan" && drag.moved) transform();
  else if (drag?.panned) saveView();
  if (drag?.mode === "move") {
    for (const element of drag.elements) element.style.removeProperty("translate");
    if (drag.moved && annotationShapes.length) {
      MapAnnotations.updateGeometry(annotationLayer, annotationShapes);
    }
  } else if (drag?.mode === "reparent") {
    for (const element of drag.elements) element.classList.remove("reparent-source");
    clearDropIndicator(drag);
    dragPreview.hidden = true;
    dragPreview.replaceChildren();
  }
  drag = null;
  marquee.hidden = true;
  board.classList.remove("panning", "reparenting", "resizing");
  if (resized) {
    resized.widthDelta = 0;
    previewTopicWidths(resized);
  }
}

window.addEventListener("pointerup", (event) => {
  if (contextHold?.id === event.pointerId) cancelContextHold();
  if (drag?.id !== event.pointerId) return;
  const gesture = drag;
  if (gesture.mode === "pan") {
    if (gesture.moved) moveCanvasPan(gesture, event);
    clearGesture();
    if (!gesture.moved) {
      if (relationSource !== undefined) setRelationMode(undefined);
      closeAnnotation();
      selectGroup(new Set());
    }
    return;
  }
  const point = boardPoint(event);
  const reparenting = gesture.mode === "reparent" && gesture.moved;
  const plan = reparenting && gesture.nodes.every((node) => entries.get(node.id)?.node === node)
    ? branchDropPlan(gesture, branchDrop(document.elementFromPoint(event.clientX, event.clientY), point, gesture))
    : null;
  clearGesture();
  if (gesture.mode === "select") {
    if (!gesture.moved) {
      openContext(point, gesture.target);
      return;
    }
    const { left, right, top, bottom } = marqueeBox(worldPoint(gesture.point), worldPoint(point));
    const ids = gesture.additive ? new Set(selectedIds) : new Set();
    for (const [id, box] of positions) {
      if (box.x <= right && box.x + box.width >= left && box.y <= bottom && box.y + box.height >= top) ids.add(id);
    }
    selectGroup(ids, selection);
  } else if (gesture.mode === "reparent" && gesture.moved) {
    if (plan) applyBranchDrop(gesture, plan);
  } else if (gesture.mode === "move" && gesture.moved) {
    const end = worldPoint(point);
    const dx = end.x - gesture.start.x;
    const dy = end.y - gesture.start.y;
    change(() => {
      for (const floating of gesture.roots) {
        floating.x = clampCoordinate(floating.x + dx);
        floating.y = clampCoordinate(floating.y + dy);
      }
    }, { nodeMove: true });
  } else if (gesture.mode === "resize" && gesture.moved) {
    const widthDelta = Math.round((point.x - gesture.point.x) * gesture.direction / gesture.zoom);
    const changedWidths = new Map();
    for (const [id, target] of gesture.resizeTargets) {
      const width = resizedTopicWidth(target, widthDelta);
      if (width !== target.startWidth && entries.get(id)?.node === target.node) changedWidths.set(target.node, width);
    }
    if (changedWidths.size) {
      change(() => {
        for (const [node, width] of changedWidths) node.width = width;
      });
    }
  }
});
board.addEventListener("pointercancel", () => clearGesture());
board.addEventListener("lostpointercapture", (event) => {
  if (event.target === board) clearGesture();
});
let pinch = null;
window.addEventListener("blur", () => {
  clearGesture();
  pinch = null;
});

board.addEventListener("wheel", (event) => {
  if (event.target.closest(canvasControls)) return;
  event.preventDefault();
  const { deltaMode, deltaX, deltaY } = event;
  const verticalStep = deltaMode === 1 ? 16 : deltaMode === 2 ? board.clientHeight : 1;
  if (event.ctrlKey || event.metaKey) {
    // Safari can also send Ctrl+wheel during a pinch.
    if (pinch) return;
    const { x, y } = boardPoint(event);
    updateZoom(view.zoom * Math.exp(-deltaY * verticalStep * .0015), x, y);
    queueViewTransform();
    return;
  }

  const horizontalStep = deltaMode === 2 ? board.clientWidth : verticalStep;
  if (event.shiftKey) {
    view.x -= (deltaX || deltaY) * horizontalStep;
  } else {
    view.x -= deltaX * horizontalStep;
    view.y -= deltaY * verticalStep;
  }
  queueViewTransform();
}, { passive: false });

board.addEventListener("gesturestart", (event) => {
  if (event.target.closest(canvasControls)) return;
  event.preventDefault();
  pinch = { ...boardPoint(event), zoom: view.zoom };
}, { passive: false });

function updatePinch(event) {
  if (!pinch) return;
  event.preventDefault();
  if (Number.isFinite(event.scale) && event.scale > 0) {
    updateZoom(pinch.zoom * event.scale, pinch.x, pinch.y);
    queueViewTransform();
  }
}

board.addEventListener("gesturechange", updatePinch, { passive: false });
board.addEventListener("gestureend", (event) => {
  updatePinch(event);
  pinch = null;
}, { passive: false });

$("undo").onclick = () => { applyHistory(undoStack, redoStack); revealSelected(); };
$("redo").onclick = () => { applyHistory(redoStack, undoStack); revealSelected(); };
$("add-child").onclick = () => addTopic(false);
$("context-tidy").onclick = () => runContext(tidyLayout);
$("context-copy").onclick = () => runContext(() => putSelectionOnClipboard(false));
$("context-cut").onclick = () => runContext(() => putSelectionOnClipboard(true));
$("context-paste").onclick = () => runContext(() => pasteBranches(nodeClipboard?.source, true, menuTarget ? undefined : menuPoint));
$("context-relation").onclick = () => runContext(startRelation);
$("add-relation").onclick = startRelation;
MindMap.colors.forEach(({ name }, index) => $("annotation-color").add(new Option(name, String(index))));
MindMap.relationStyles.forEach(([value, name]) => $("annotation-style").add(new Option(name, value)));
relationLabel.onchange = () => {
  relationLabel.value = relationLabel.value.trim();
  updateAnnotation("label", relationLabel.value);
};
$("annotation-color").onchange = (event) => updateAnnotation("color", Number(event.currentTarget.value));
$("annotation-style").onchange = (event) => updateAnnotation("style", event.currentTarget.value);
$("close-relation-settings").onclick = () => closeAnnotation(true);
relationSettings.onkeydown = (event) => {
  if (event.isComposing) return;
  if (event.key === "Escape") {
    event.preventDefault();
    event.stopPropagation();
    relationLabel.value = relationLabel.defaultValue;
    closeAnnotation(true);
  } else if (event.key === "Enter" && event.target === relationLabel) {
    event.preventDefault();
    relationLabel.blur();
  }
};
$("remove-annotation").onclick = () => {
  const id = editedRelationId;
  closeAnnotation();
  board.focus({ preventScroll: true });
  change(() => { workspace.relations = workspace.relations.filter((value) => value.id !== id); });
};
$("close-map-search").onclick = () => $("map-search").close();
$("map-search").onkeydown = (event) => {
  if (event.key !== "Escape" || event.isComposing) return;
  event.preventDefault();
  $("map-search").close();
};
$("search-query").oninput = () => { searchIndex = 0; renderSearch(); };
$("search-branch").onchange = () => { searchIndex = 0; renderSearch(); };
$("search-replacement").oninput = renderReplacementPreview;
$("search-previous").onclick = () => moveSearch(-1);
$("search-next").onclick = () => moveSearch(1);
$("search-locate").onclick = () => locateSearchResult(searchMatches[searchIndex]);
$("replace-current").onclick = () => replaceSearchMatches(true);
$("replace-all").onclick = () => replaceSearchMatches();
$("context-free").onclick = () => runContext(() => addFree(menuPoint));
$("context-child").onclick = () => runContext(() => addTopic(false));
$("context-auto-width").onclick = () => runContext(restoreAutomaticWidth);
$("context-collapse").onclick = () => runContext(() => toggleCanvasBranch(menuTarget));
$("center-root").onclick = centerRoot;
$("context-delete").onclick = () => runContext(deleteTopic);
$("add-sibling").onclick = () => addTopic(true);
const zoomStep = 0.1;
$("zoom-in").onclick = () => zoomTo(view.zoom + zoomStep);
$("zoom-out").onclick = () => zoomTo(view.zoom - zoomStep);
$("zoom-reset").onclick = () => zoomTo(1);
settingsTrigger.onclick = () => setMapSettings(mapSettings.hidden);
$("close-map-settings").onclick = () => setMapSettings(false, true);
for (const button of settingsCategories.children) {
  button.onclick = () => showSettingsCategory(button.dataset.category);
}
$("open-library").onclick = () => { setRoute(""); showLibrary(); };
$("library-query").oninput = renderLibrary;
$("library-maps").onclick = () => { setRoute(""); renderLibrary(); };
$("library-trash").onclick = () => { setRoute(trashRoute); renderLibrary(); };
$("library-trash").oncontextmenu = (event) => {
  event.preventDefault();
  if (!library.trashMeta.size && !library.trash.size && !library.trashInvalid.length) return;
  if (event.clientX || event.clientY) openLibraryContext({}, event.currentTarget, event.clientX, event.clientY);
  else openLibraryContextBelow({}, event.currentTarget);
};
$("library-trash").onkeydown = (event) => {
  if (event.key !== "ContextMenu" && !(event.shiftKey && event.key === "F10")) return;
  event.preventDefault();
  if (library.trashMeta.size || library.trash.size || library.trashInvalid.length) openLibraryContextBelow({}, event.currentTarget as any);
};
$("library-trash-more").onclick = (event) => openLibraryContextBelow({}, event.currentTarget as any);
function confirmEmptyLibraryTrash() {
  const files = libraryEntries(true).map(({ id }) => id);
  for (const { file } of library.trashInvalid) files.push(file);
  confirmTrashDeletion(files);
}
$("trash-delete-cancel").onclick = () => $("trash-delete").close();
$("trash-delete").onclose = () => { pendingTrashDeletion = undefined; };
$("trash-delete").oncancel = (event) => {
  if ($("trash-delete-confirm").disabled) event.preventDefault();
};
$("trash-delete-form").onsubmit = async (event) => {
  event.preventDefault();
  const confirm = $("trash-delete-confirm");
  const cancel = $("trash-delete-cancel");
  if (!pendingTrashDeletion || confirm.disabled) return;
  const { files, bulk } = pendingTrashDeletion;
  confirm.disabled = cancel.disabled = true;
  try {
    const { removed, failed } = await purgeTrashEntries(files);
    if (bulk) $("library-query").value = "";
    renderLibrary();
    toast(failed.length ? `已删除 ${removed.length} 个文件，${failed.length} 个未能删除。`
      : bulk ? "已清空回收站。" : "已永久删除导图。");
  } catch (error) {
    toast(`永久删除失败：${error.message}`);
  } finally {
    $("trash-delete").close();
    confirm.disabled = cancel.disabled = false;
    $("library-trash").focus();
  }
};
$("library-blank").onclick = async () => {
  if (await createAndOpen(MindMap.blank())) setSelection(workspace.root.id, true);
};
$("settings-layout").onchange = (event) => {
  const value = event.currentTarget.value;
  if (workspace.layout !== value) {
    change(() => { workspace.layout = value; });
    fit();
  }
};
$("document-title").onchange = () => {
  const value = $("document-title").value.trim();
  if (value && value !== workspace.title) change(() => { workspace.title = value; });
  $("document-title").value = workspace.title;
};
$("document-title").onkeydown = (event) => {
  if (event.key === "Enter" && !event.isComposing) $("document-title").blur();
};
$("library-import").onclick = $("import-map").onclick = () => $("file-input").click();
$("file-input").onchange = async () => {
  const input = $("file-input");
  const file = input.files[0];
  input.value = "";
  if (!file) return;
  if (file.size > 5_000_000) return toast("JSON 文件超过 5 MB。");
  try {
    const parsed = MindMap.parse(await file.text());
    if (fileMode) {
      const file = await createMapFile(parsed);
      resetLibraryFilters();
      await openMap(parsed, file);
    } else {
      resetLibraryFilters();
      await openMap(parsed);
    }
    toast("已导入导图。");
  } catch (error) {
    toast(error instanceof SyntaxError ? "JSON 格式错误，导图未导入。" : error.message);
  }
};
$("export-map").onclick = () => $("export-dialog").showModal();
$("export-json").onclick = () => download(new Blob([JSON.stringify(workspace, null, 2)], { type: "application/json" }), "json");
$("save-backup").onclick = $("export-json").onclick;
$("export-png").onclick = exportImage;
$("export-svg").onclick = () => download(MapExport.svgBlob(exportDrawing()), "svg");
$("export-markdown").onclick = () => download(new Blob([MapExport.markdown(workspace, entries)], { type: "text/markdown;charset=utf-8" }), "md");
$("export-pdf").onclick = openPrintPreview;
$("print-map").onclick = () => {
  const nativePrint = (window as any).webkit?.messageHandlers?.mapMindPrint;
  if (nativePrint) {
    nativePrint.postMessage({});
    return;
  }
  window.print();
};
$("print-preview").onclose = () => $("print-image").replaceChildren();

$("appearance-background").onchange = (event) => changeAppearance("background", event.currentTarget.value);
$("appearance-grid").onchange = (event) => changeAppearance("grid", event.currentTarget.checked);
$("reset-background").onclick = () => changeAppearance("background", undefined);
$("reset-appearance").onclick = () => {
  if (workspace.appearance) change(() => { delete workspace.appearance; });
};
for (const [axis, field] of [["horizontal", "horizontalGap"], ["vertical", "verticalGap"]]) {
  const input = $(`appearance-${axis}`);
  const [min, max] = MindMap.appearanceLimits[field];
  input.min = min;
  input.max = max;
  input.step = 1;
  input.oninput = () => { $(`appearance-${axis}-value`).textContent = `${input.value} px`; };
  input.onchange = () => changeAppearance(field, Number(input.value));
}

for (const [style, name] of MindMap.lineStyles) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "button line-style-option";
  button.dataset.style = style;
  const icon = document.createElementNS(svgNamespace, "svg");
  icon.setAttribute("viewBox", "0 0 48 28");
  icon.setAttribute("aria-hidden", "true");
  const path = document.createElementNS(svgNamespace, "path");
  const parent = { x: 0, y: 14, width: 3, height: 0 };
  const children = [4, 24].map((y) => ({ x: 45, y, height: 0, direction: 1 }));
  const fork = style === "rounded" ? MindMap.roundedFork(parent, children, 1) : null;
  const paths = fork ? [fork.trunk, ...fork.branches.values()] : children.map((child) => MindMap.edgePath(parent, child, style));
  path.setAttribute("d", paths.join(" "));
  icon.append(path);
  button.append(icon, name);
  button.onclick = () => {
    if (workspace.lineStyle !== style) change(() => { workspace.lineStyle = style; });
  };
  $("line-style-options").append(button);
}

for (const [id, theme] of Object.entries(MindMap.themes) as [string, any][]) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "button theme-option";
  button.dataset.theme = id;
  const preview = document.createElement("span");
  preview.className = "theme-preview";
  preview.setAttribute("aria-hidden", "true");
  preview.style.setProperty("--preview-background", theme.background);
  preview.style.setProperty("--preview-gradient", gradientBackground(theme.gradient));
  preview.style.setProperty("--preview-grid", theme.showGrid === false ? "transparent" : theme.grid);
  preview.style.setProperty("--preview-line", theme.treeEdge ?? theme.colors[1].edge);
  preview.classList.toggle("square-grid", theme.gridStyle === "lines");
  for (const [depth, color] of [[0, 0], [1, 1], [1, 2], [2, 1]]) {
    const visual = MindMap.topicVisual(theme, depth, color);
    const node = document.createElement("i");
    node.dataset.shape = visual.shape;
    node.style.backgroundColor = visual.background;
    node.style.setProperty("--topic-border", visual.border);
    node.style.color = visual.ink;
    preview.append(node);
  }
  button.append(preview, theme.name);
  button.onclick = () => {
    if (MindMap.themeFor(workspace) === theme) return;
    change(() => { workspace.theme = id; });
  };
  $("theme-options").append(button);
}

document.addEventListener("copy", writeNativeClipboard);
document.addEventListener("cut", writeNativeClipboard);
document.addEventListener("paste", pasteNativeClipboard);
document.addEventListener("keyup", (event) => {
  if (["c", "x"].includes(event.key.toLowerCase())) pendingClipboard = null;
});

document.addEventListener("keydown", (event) => {
  if (event.key === "Escape") hideToolHint();
  if (!libraryHome.hidden || event.isComposing || event.defaultPrevented) return;
  const modifier = event.ctrlKey || event.metaKey;
  if (modifier && !event.altKey && ["+", "=", "-", "0"].includes(event.key) && !(event.target as Element).closest?.("dialog")) {
    event.preventDefault();
    if (event.key === "0") $("zoom-reset").onclick();
    else $(event.key === "-" ? "zoom-out" : "zoom-in").onclick();
    return;
  }
  if (textClipboardTarget(event.target)) return;
  if (event.key === "Escape" && board.hasAttribute("data-connecting")) {
    event.preventDefault();
    setRelationMode(undefined);
    return;
  }
  if (event.key === "Escape" && !relationSettings.hidden) {
    event.preventDefault();
    closeAnnotation(true);
    return;
  }
  if (event.key === "Escape" && drag?.moved && ["reparent", "move", "resize"].includes(drag.mode)) {
    event.preventDefault();
    clearGesture();
    return;
  }
  if (event.key === "Escape" && !mapSettings.hidden) {
    setMapSettings(false, mapSettings.contains(event.target));
    return;
  }
  if (event.key === "Escape" && !contextActions.hidden) {
    hideContext();
    board.focus({ preventScroll: true });
    return;
  }
  const shortcut = event.key.toLowerCase();
  if (modifier && !event.altKey && !event.shiftKey && shortcut === "a") {
    event.preventDefault();
    hideContext();
    selectGroup(new Set(positions.keys()), selection);
    return;
  }
  if (modifier && !event.altKey && !event.shiftKey && shortcut === "f") {
    event.preventDefault();
    openMapSearch();
    return;
  }
  if (modifier && !event.altKey && event.shiftKey && shortcut === "u") {
    event.preventDefault();
    if (!event.repeat) runContext(tidyLayout);
    return;
  }
  if (modifier && !event.altKey && !event.shiftKey && ["c", "x", "v"].includes(shortcut)) {
    if (event.repeat) {
      event.preventDefault();
    } else if (shortcut === "v") {
      if (nodeClipboard) {
        event.preventDefault();
        hideContext();
        pasteBranches(nodeClipboard.source);
      }
    } else {
      const cut = shortcut === "x";
      hideContext();
      const data = putSelectionOnClipboard(cut);
      pendingClipboard = { cut, data };
      if (!data) event.preventDefault();
    }
    return;
  }
  const topic = (event.target as Element).closest?.(".topic") as HTMLElement | null;
  let action;
  if (modifier && event.key.toLowerCase() === "z") action = event.shiftKey ? $("redo").onclick : $("undo").onclick;
  else if (modifier && event.key.toLowerCase() === "y") action = $("redo").onclick;
  else if (!modifier && !event.altKey && event.key === "0") action = fit;
  else if (!modifier && !event.altKey && ["Backspace", "Delete"].includes(event.key) && (topic || event.target === board)) action = deleteTopic;
  else if (!modifier && (event.key === "ContextMenu" || (event.shiftKey && event.key === "F10")) && (topic || event.target === board)) {
    action = () => {
      const box = positions.get(selection);
      const point = box
        ? { x: view.x + box.x * view.zoom, y: view.y + (box.y + box.height) * view.zoom }
        : { x: board.clientWidth / 2, y: board.clientHeight / 2 };
      openContext(point, topic?.dataset.id);
    };
  }
  else if (!modifier && !event.altKey && topic) {
    const entry = entries.get(selection);
    if (relationSource !== undefined && ["Enter", " "].includes(event.key)) action = () => chooseRelationTopic(topic.dataset.id);
    else if (event.key === "Tab" && !event.shiftKey && !$("add-child").disabled && !board.hasAttribute("data-connecting")) action = $("add-child").onclick;
    else if (event.key === "Enter" && !event.shiftKey) action = entry.parent ? $("add-sibling").onclick : $("add-child").onclick;
    else if (event.key === "F2") action = beginEdit;
    else if (event.key === "Escape") action = () => {
      $("add-child").focus();
    };
  }
  if (action) {
    event.preventDefault();
    action();
  }
});

async function migrateLegacyToFiles(legacy) {
  for (const doc of legacy.documents.values()) await createMapFile(MindMap.clone(doc));
  for (const doc of legacy.trash.values()) {
    const file = await createMapFile(MindMap.clone(doc));
    library.meta.delete(file);
    library.modified.delete(file);
    const trashed = await apiRequest(`/maps/${encodeURIComponent(file)}/trash`, { method: "POST" });
    const modified = Number.isFinite(trashed.modified) ? trashed.modified : Date.now();
    library.trashMeta.set(trashed.file, { title: doc.title, modified });
  }
}

async function followRoute() {
  const id = routeMapId();
  if (id && await openLibraryEntry(id)) return;
  if (location.hash !== trashRoute) setRoute("", true);
  if (libraryHome.hidden) showLibrary();
  else renderLibrary();
}

async function boot() {
  const payload = await fetchFileLibrary();
  if (payload) {
    fileMode = true;
    applyFileListing(payload.list, payload.trash, { reset: true });
    if (!payload.list.initialized && !library.meta.size && !library.trashMeta.size) {
      try {
        const legacy = restoreLocal();
        if (legacy.persisted) await migrateLegacyToFiles(legacy);
      } catch (error) {
        toast(`初始化 data 文件夹失败：${error.message}`);
      }
    }
  } else {
    library = restoreLocal();
    if (!library.persisted) persistLocalLibrary();
  }
  await followRoute();
}

boot().catch((error) => {
  console.error(error);
  if (libraryHome.hidden && $("workspace").hidden) showLibrary();
  toast("无法加载导图库。");
}).finally(() => {
  for (const button of libraryHome.querySelectorAll(".library-create button")) {
    button.disabled = false;
  }
  libraryHome.setAttribute("aria-busy", "false");
  const preview = $("reload-preview");
  preview.hidden = true;
  preview.removeAttribute("src");
  document.documentElement.dataset.ready = "true";
});
window.addEventListener("popstate", () => {
  if (document.documentElement.dataset.ready === "true") void followRoute();
});
const isDesktop = location.protocol === "zhixu:" || window.mapMindNative === true;
if (isDesktop) {
  window.prepareDesktopClose = async () => {
    (document.activeElement as HTMLElement | null)?.blur();
    await flushFileSave();
    if (workspace) saveView(true);
    return !$("save-status").classList.contains("error");
  };
}

window.addEventListener("pagehide", () => {
  if (fileMode) flushFileSaveKeepalive();
  else if (workspace) saveView(true);
  saveReloadPreview();
});
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState !== "hidden" || !fileMode) return;
  if (isDesktop) void flushFileSave();
  else flushFileSaveKeepalive();
});
window.addEventListener("focus", () => {
  if (!fileMode || libraryHome.hidden || document.documentElement.dataset.ready !== "true") return;
  refreshFileLibrary().catch(() => {});
});
new ResizeObserver(() => {
  if (!workspace || !libraryHome.hidden) return;
  const width = board.clientWidth;
  const height = board.clientHeight;
  if (width !== boardWidth || height !== boardHeight) {
    view.x += (width - boardWidth) / 2;
    view.y += (height - boardHeight) / 2;
    boardWidth = width;
    boardHeight = height;
    transform();
  }
}).observe(board);
