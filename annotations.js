"use strict";

const MapAnnotations = (() => {
  const namespace = "http://www.w3.org/2000/svg";
  const font = '12px "PingFang SC", "Microsoft YaHei", system-ui, sans-serif';
  const drawnLayers = new WeakMap();

  function center(box) {
    return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  }

  function boundary(box, origin, dx, dy) {
    const distance = 1 / Math.max(Math.abs(dx) / (box.width / 2), Math.abs(dy) / (box.height / 2));
    return { x: origin.x + dx * distance, y: origin.y + dy * distance };
  }

  function labelAt(text, x, y, side = 0) {
    if (!text.trim()) return null;
    const letters = Array.from(text.replace(/\s+/g, " "));
    const content = letters.length > 21 ? letters.slice(0, 20).join("") + "…" : letters.join("");
    const width = Math.max(32, Array.from(content).length * 13 + 14);
    return { text: content, x: x + side * (width / 2 + 8), y, width };
  }

  function labelClearance(label, boxes, dx, dy) {
    let distance = 0;
    const halfWidth = label.width / 2 + 5;
    const halfHeight = 16;
    while (true) {
      const x = label.x + dx * distance;
      const y = label.y + dy * distance;
      let shift = 0;
      for (const box of boxes.values()) {
        const left = box.x - halfWidth;
        const right = box.x + box.width + halfWidth;
        const top = box.y - halfHeight;
        const bottom = box.y + box.height + halfHeight;
        if (x <= left || x >= right || y <= top || y >= bottom) continue;
        const offsetX = dx ? ((dx > 0 ? right : left) - x) / dx : Infinity;
        const offsetY = dy ? ((dy > 0 ? bottom : top) - y) / dy : Infinity;
        shift = Math.max(shift, Math.min(offsetX, offsetY));
      }
      if (!shift) return distance;
      distance += shift + 1;
    }
  }

  function relationShape(relation, positions, pointer) {
    const first = positions.get(relation.from);
    const second = positions.get(relation.to);
    if (!first || (!second && !pointer)) return null;
    const source = center(first);
    const target = second ? center(second) : pointer;
    const dx = target.x - source.x;
    const dy = target.y - source.y;
    const horizontal = dx || Number(!dy);
    const length = Math.hypot(horizontal, dy);
    const start = boundary(first, source, horizontal, dy);
    const end = second ? boundary(second, target, -horizontal, -dy) : target;
    const mid = { x: (start.x + end.x) / 2, y: (start.y + end.y) / 2 };
    const normalX = -dy / length;
    const normalY = horizontal / length;
    const straight = relation.style === "straight";
    const bend = straight ? 0 : Math.min(125, Math.max(28, length * 0.31));
    const label = labelAt(relation.label, mid.x + normalX * bend / 2, mid.y + normalY * bend / 2);
    let offset = 0;
    if (label) {
      const forward = labelClearance(label, positions, normalX, normalY);
      const backward = labelClearance(label, positions, -normalX, -normalY);
      offset = forward <= backward ? forward : -backward;
      label.x += normalX * offset;
      label.y += normalY * offset;
    }
    const curve = straight ? 0 : bend + 2 * offset;
    const control = { x: mid.x + normalX * curve, y: mid.y + normalY * curve };
    const path = `M ${start.x} ${start.y} Q ${control.x} ${control.y} ${end.x} ${end.y}`;
    const angle = Math.atan2(end.y - control.y, end.x - control.x);
    const wing = (rotation) => `${end.x - 10 * Math.cos(angle + rotation)} ${end.y - 10 * Math.sin(angle + rotation)}`;
    const leader = straight && offset ? ` M ${mid.x} ${mid.y} L ${label.x} ${label.y}` : "";
    return {
      item: relation, path, arrow: `M ${wing(-0.46)} L ${end.x} ${end.y} L ${wing(0.46)}${leader}`,
      label,
      bounds: boundsOf([start, end, control]),
    };
  }

  function boundsOf(points) {
    return {
      left: Math.min(...points.map(({ x }) => x)),
      right: Math.max(...points.map(({ x }) => x)),
      top: Math.min(...points.map(({ y }) => y)),
      bottom: Math.max(...points.map(({ y }) => y)),
    };
  }

  function geometry(document, entries, positions) {
    return (document.relations ?? []).map((relation) => relationShape(relation, positions)).filter(Boolean);
  }

  function preview(positions, from, to, pointer) {
    return relationShape({ from, to, label: "", style: "curved" }, positions, pointer);
  }

  function svg(tag, attributes) {
    const element = document.createElementNS(namespace, tag);
    for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, value);
    return element;
  }

  function draw(layer, shapes, entries, theme, interactive = true) {
    const fragment = document.createDocumentFragment();
    const elements = new Map();
    for (const shape of shapes) {
      const { item, path, arrow, label } = shape;
      const name = `编辑关系线：${entries.get(item.from).node.text} → ${entries.get(item.to).node.text}${item.label ? `（${item.label}）` : ""}`;
      const color = theme.colors[item.color].edge;
      const group = svg("g", interactive ? { class: "map-annotation", role: "button", tabindex: "0", "aria-label": name } : {});
      if (interactive) group.dataset.id = item.id;
      const title = svg("title", {});
      title.textContent = name;
      const dash = item.style === "dashed" ? "7 5" : "none";
      const stroke = { class: "annotation-line", stroke: color, fill: "none", "stroke-width": 2, "stroke-linecap": "round", "stroke-linejoin": "round" };
      const line = svg("path", { ...stroke, d: path, "stroke-dasharray": dash });
      group.append(title, line);
      const arrowLine = arrow && svg("path", { ...stroke, d: arrow });
      if (arrowLine) group.append(arrowLine);
      const hit = interactive && svg("path", { class: "annotation-hit", d: path, "vector-effect": "non-scaling-stroke" });
      if (hit) group.append(hit);
      let background, text;
      if (label) {
        background = svg("rect", {
          class: "annotation-label", x: label.x - label.width / 2, y: label.y - 11, width: label.width,
          height: 22, rx: 5, fill: theme.labelBackground, stroke: color,
        });
        text = svg("text", { x: label.x, y: label.y, fill: theme.labelInk, "text-anchor": "middle", "dominant-baseline": "central" });
        text.style.font = font;
        text.textContent = label.text;
        group.append(background, text);
      }
      elements.set(item.id, { line, arrowLine, hit, background, text });
      fragment.append(group);
    }
    layer.replaceChildren(fragment);
    drawnLayers.set(layer, elements);
  }

  // Preview layouts move existing relations while their endpoints and labels stay the same.
  function updateGeometry(layer, shapes) {
    const elements = drawnLayers.get(layer);
    for (const { item, path, arrow, label } of shapes) {
      const { line, arrowLine, hit, background, text } = elements.get(item.id);
      if (line.getAttribute("d") !== path) {
        line.setAttribute("d", path);
        hit?.setAttribute("d", path);
      }
      if (arrowLine && arrowLine.getAttribute("d") !== arrow) arrowLine.setAttribute("d", arrow);
      if (label && (text.getAttribute("x") !== String(label.x) || text.getAttribute("y") !== String(label.y))) {
        background.setAttribute("x", label.x - label.width / 2);
        background.setAttribute("y", label.y - 11);
        text.setAttribute("x", label.x);
        text.setAttribute("y", label.y);
      }
    }
  }

  return { geometry, draw, updateGeometry, preview };
})();
