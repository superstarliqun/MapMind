"use strict";
import MindMap from "./model";

export const MapAnnotations = (() => {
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

  function placeLabel(label, positions, nx, ny) {
    if (!label) return { offset: 0, labelRegion: null };
    const forward = labelClearance(label, positions, nx, ny);
    const backward = labelClearance(label, positions, -nx, -ny);
    // Include both searches so moving an obstacle can change which side wins.
    const labelRegion = boundsOf([
      { x: label.x + nx * forward, y: label.y + ny * forward },
      { x: label.x - nx * backward, y: label.y - ny * backward },
    ]);
    const halfWidth = label.width / 2 + 5;
    labelRegion.left -= halfWidth;
    labelRegion.right += halfWidth;
    labelRegion.top -= 16;
    labelRegion.bottom += 16;
    const offset = forward <= backward ? forward : -backward;
    label.x += nx * offset;
    label.y += ny * offset;
    return { offset, labelRegion };
  }

  function inside(box, point) {
    return point.x >= box.x && point.x <= box.x + box.width && point.y >= box.y && point.y <= box.y + box.height;
  }

  function intermediatePoints(points, first, second) {
    const start = points.findIndex((point) => !inside(first, point));
    if (start === -1) return [];
    const end = second ? points.findLastIndex((point) => !inside(second, point)) + 1 : points.length;
    return points.slice(start, end);
  }

  function interpolate(first, second, index, count) {
    const t = (index + 1) / (count + 1);
    return { x: first.x + (second.x - first.x) * t, y: first.y + (second.y - first.y) * t };
  }

  function simplifyRoute(points, start = 0, end = points.length - 1) {
    const first = points[start];
    const last = points[end];
    const dx = last.x - first.x;
    const dy = last.y - first.y;
    const lengthSquared = dx * dx + dy * dy;
    let split = -1;
    let farthest = 5 ** 2;
    for (let index = start + 1; index < end; index += 1) {
      const { x, y } = points[index];
      const fraction = lengthSquared ? ((x - first.x) * dx + (y - first.y) * dy) / lengthSquared : 0;
      const t = Math.max(0, Math.min(1, fraction));
      const distance = (x - first.x - t * dx) ** 2 + (y - first.y - t * dy) ** 2;
      if (distance <= farthest) continue;
      split = index;
      farthest = distance;
    }
    if (split === -1) return [first, last];
    return [...simplifyRoute(points, start, split).slice(0, -1), ...simplifyRoute(points, split, end)];
  }

  function roundedRoute(points) {
    const [start] = points;
    let path = `M ${start.x} ${start.y}`;
    for (let index = 1; index < points.length - 1; index += 1) {
      const corner = points[index];
      const before = points[index - 1];
      const after = points[index + 1];
      const incoming = Math.hypot(before.x - corner.x, before.y - corner.y);
      const outgoing = Math.hypot(after.x - corner.x, after.y - corner.y);
      const radius = Math.min(12, incoming / 3, outgoing / 3);
      if (!radius) continue;
      const enter = radius / incoming;
      const exit = radius / outgoing;
      path += ` L ${corner.x + (before.x - corner.x) * enter} ${corner.y + (before.y - corner.y) * enter}`;
      path += ` Q ${corner.x} ${corner.y} ${corner.x + (after.x - corner.x) * exit} ${corner.y + (after.y - corner.y) * exit}`;
    }
    const end = points.at(-1);
    return `${path} L ${end.x} ${end.y}`;
  }

  // Offset the waypoints from the line between the two node centers, so the route follows layout changes.
  function storeRoute(positions, from, to, points) {
    const first = positions.get(from);
    const second = positions.get(to);
    if (!first || !second) return [];
    const source = center(first);
    const target = center(second);
    const clamp = (value) => Math.max(-MindMap.limits.coordinate, Math.min(MindMap.limits.coordinate, value));
    return intermediatePoints(points, first, second).map((point, index, route) => {
      const origin = interpolate(source, target, index, route.length);
      return { x: clamp(point.x - origin.x), y: clamp(point.y - origin.y) };
    });
  }

  function routedShape(relation, positions, first, second, pointer, waypoints) {
    const source = center(first);
    const target = second ? center(second) : pointer;
    const route = intermediatePoints(waypoints, first, second);
    if (!route.length) return null;
    const points = simplifyRoute([source, ...route, target]);
    const head = points[1];
    const tail = points.at(-2);
    const start = head.x !== source.x || head.y !== source.y
      ? boundary(first, source, head.x - source.x, head.y - source.y) : source;
    const end = second && (tail.x !== target.x || tail.y !== target.y)
      ? boundary(second, target, tail.x - target.x, tail.y - target.y) : target;
    points[0] = start;
    points[points.length - 1] = end;
    const path = roundedRoute(points);
    const tangent = points.findLast((point) => point.x !== end.x || point.y !== end.y) ?? start;
    const angle = Math.atan2(end.y - tangent.y, end.x - tangent.x);
    const wing = (rotation) => `${end.x - 10 * Math.cos(angle + rotation)} ${end.y - 10 * Math.sin(angle + rotation)}`;
    const middle = Math.floor((points.length - 1) / 2);
    const left = points[middle];
    const right = points[middle + 1];
    const mid = { x: (left.x + right.x) / 2, y: (left.y + right.y) / 2 };
    const label = labelAt(relation.label, mid.x, mid.y);
    const direction = Math.atan2(right.y - left.y, right.x - left.x);
    const { offset, labelRegion } = placeLabel(label, positions, -Math.sin(direction), Math.cos(direction));
    const leader = offset ? ` M ${mid.x} ${mid.y} L ${label.x} ${label.y}` : "";
    return { item: relation, path, arrow: `M ${wing(-0.46)} L ${end.x} ${end.y} L ${wing(0.46)}${leader}`, label, labelRegion, bounds: boundsOf(points) };
  }

  function relationShape(relation, positions, pointer = undefined) {
    const first = positions.get(relation.from);
    const second = positions.get(relation.to);
    if (!first || (!second && !pointer)) return null;
    const source = center(first);
    const target = second ? center(second) : pointer;
    if (relation.route && relation.style !== "straight") {
      const points = relation.route.map((offset, index, route) => {
        const origin = interpolate(source, target, index, route.length);
        return { x: origin.x + offset.x, y: origin.y + offset.y };
      });
      const shape = routedShape(relation, positions, first, second, pointer, points);
      if (shape) return shape;
    }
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
    const { offset, labelRegion } = placeLabel(label, positions, normalX, normalY);
    const curve = straight ? 0 : bend + 2 * offset;
    const control = { x: mid.x + normalX * curve, y: mid.y + normalY * curve };
    const path = `M ${start.x} ${start.y} Q ${control.x} ${control.y} ${end.x} ${end.y}`;
    const angle = Math.atan2(end.y - control.y, end.x - control.x);
    const wing = (rotation) => `${end.x - 10 * Math.cos(angle + rotation)} ${end.y - 10 * Math.sin(angle + rotation)}`;
    const leader = straight && offset ? ` M ${mid.x} ${mid.y} L ${label.x} ${label.y}` : "";
    return {
      item: relation, path, arrow: `M ${wing(-0.46)} L ${end.x} ${end.y} L ${wing(0.46)}${leader}`,
      label, labelRegion,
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

  // Preview and position-only commits keep the same visible nodes and relationships.
  function moveGeometry(shapes, previous, current, movingIds) {
    if (!shapes.length || !movingIds.size) return shapes;
    const obstacles = [];
    for (const id of movingIds) {
      if (previous.has(id)) obstacles.push(previous.get(id));
      if (current.has(id)) obstacles.push(current.get(id));
    }
    return shapes.map((shape) => {
      const { item, labelRegion: area } = shape;
      const endpointMoved = movingIds.has(item.from) || movingIds.has(item.to);
      const labelAffected = !endpointMoved && area && obstacles.some((box) =>
        box.x <= area.right && box.x + box.width >= area.left && box.y <= area.bottom && box.y + box.height >= area.top);
      return endpointMoved || labelAffected ? relationShape(item, current) : shape;
    });
  }

  function preview(positions, from, to, pointer, points = []) {
    const relation: any = { from, to, label: "", style: "curved" };
    if (to) relation.route = storeRoute(positions, from, to, points);
    else if (positions.has(from)) {
      const shape = routedShape(relation, positions, positions.get(from), null, pointer, points);
      if (shape) return shape;
    }
    return relationShape(relation, positions, pointer);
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
      elements.set(item.id, { shape, line, arrowLine, hit, background, text });
      fragment.append(group);
    }
    layer.replaceChildren(fragment);
    drawnLayers.set(layer, elements);
  }

  // Preview layouts move existing relations while their endpoints and labels stay the same.
  function updateGeometry(layer, shapes) {
    const elements = drawnLayers.get(layer);
    for (const shape of shapes) {
      const { item, path, arrow, label } = shape;
      const element = elements.get(item.id);
      if (element.shape === shape) continue;
      element.shape = shape;
      const { line, arrowLine, hit, background, text } = element;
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

  return { geometry, moveGeometry, draw, updateGeometry, preview, storeRoute };
})();

export default MapAnnotations;
