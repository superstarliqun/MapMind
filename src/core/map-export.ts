"use strict";
import MapAnnotations from "./annotations";

export const MapExport = (() => {
  const svgNamespace = "http://www.w3.org/2000/svg";

  function svgElement(tag, attributes, text?) {
    const element = document.createElementNS(svgNamespace, tag);
    for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, value);
    if (text !== undefined) element.textContent = text;
    return element;
  }

  function svg({ title, bounds, appearance, connections, nodes, shapes, entries, theme }) {
    const left = bounds.left - 36;
    const top = bounds.top - 36;
    const width = bounds.right - left + 36;
    const height = bounds.bottom - top + 36;
    const image = svgElement("svg", { width, height, viewBox: `${left} ${top} ${width} ${height}`, role: "img" });
    image.append(svgElement("title", {}, title));
    const frame = { x: left, y: top, width, height };
    const definitions = svgElement("defs", {});
    let fill = appearance.background;
    if (appearance.gradient) {
      const gradient = svgElement("linearGradient", { id: "map-export-gradient", x2: "100%", y2: "100%" });
      appearance.gradient.forEach((color, index, stops) => gradient.append(svgElement("stop", {
        offset: index / (stops.length - 1), "stop-color": color,
      })));
      definitions.append(gradient);
      fill = "url(#map-export-gradient)";
    }
    image.append(svgElement("rect", { ...frame, fill }));
    if (appearance.grid && theme.gridStyle === "lines") {
      const grid = svgElement("pattern", {
        id: "map-export-grid", x: left, y: top, width: 24, height: 24, patternUnits: "userSpaceOnUse",
      });
      grid.append(svgElement("path", { d: "M0 24 V0 H24", fill: "none", stroke: theme.grid, "stroke-width": 2 }));
      definitions.append(grid);
      image.append(svgElement("rect", { ...frame, fill: "url(#map-export-grid)" }));
    }
    if (definitions.hasChildNodes()) image.prepend(definitions);
    for (const { path, color, strokeWidth } of connections) {
      image.append(svgElement("path", {
        d: path, fill: "none", stroke: color, "stroke-width": strokeWidth, "stroke-linecap": "round",
      }));
    }
    const annotations = svgElement("g", {});
    MapAnnotations.draw(annotations, shapes, entries, theme, false);
    image.append(annotations);
    for (const node of nodes) {
      const { x, y, width, height, radius, background, border, color, font, size, weight, left, lineHeight, lines, dashed, underline } = node;
      const box = svgElement("rect", { x: x + .5, y: y + .5, width: width - 1, height: height - 1, rx: radius, fill: background, stroke: border });
      if (dashed) box.setAttribute("stroke-dasharray", "4 3");
      image.append(box);
      if (underline) {
        const bottom = y + height - 1;
        image.append(svgElement("path", { d: `M${x} ${bottom} H${x + width}`, stroke: underline }));
      }
      const text = svgElement("text", {
        fill: color, "font-family": font, "font-size": size, "font-weight": weight, "dominant-baseline": "central",
      });
      text.setAttributeNS("http://www.w3.org/XML/1998/namespace", "xml:space", "preserve");
      lines.forEach((line, index) => {
        const baseline = y + height / 2 + (index - (lines.length - 1) / 2) * lineHeight;
        text.append(svgElement("tspan", { x: x + left, y: baseline }, line));
      });
      image.append(text);
    }
    return image;
  }

  function wrapText(text, width, context) {
    const lines = [];
    for (const paragraph of text.split("\n")) {
      let line = "";
      const pieces = paragraph.match(/\s+|[\p{Script=Latin}\p{N}]+|./gsu) ?? [];
      for (const piece of pieces) {
        if (line && context.measureText(line + piece).width > width + 1) {
          lines.push(line);
          line = "";
        }
        if (context.measureText(piece).width <= width + 1) {
          line += piece;
          continue;
        }
        for (const letter of piece) {
          if (line && context.measureText(line + letter).width > width + 1) {
            lines.push(line);
            line = "";
          }
          line += letter;
        }
      }
      lines.push(line);
    }
    return lines;
  }

  function svgBlob(image) {
    const source = new XMLSerializer().serializeToString(image);
    const validXml = source.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ud800-\udfff\ufffe\uffff]/gu, "\ufffd");
    return new Blob([validXml], { type: "image/svg+xml;charset=utf-8" });
  }

  async function png(image) {
    const width = Number(image.getAttribute("width"));
    const height = Number(image.getAttribute("height"));
    const scale = Math.min(2, 8192 / width, 8192 / height, Math.sqrt(16_000_000 / (width * height)));
    const canvas = document.createElement("canvas");
    canvas.width = Math.ceil(width * scale);
    canvas.height = Math.ceil(height * scale);
    image.setAttribute("width", canvas.width);
    image.setAttribute("height", canvas.height);
    const url = URL.createObjectURL(svgBlob(image));
    try {
      const source = new Image();
      source.src = url;
      await source.decode();
      canvas.getContext("2d").drawImage(source, 0, 0);
      const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/png"));
      if (!blob) throw new Error("PNG 图片生成失败。");
      return blob;
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  function markdown(map, entries) {
    const plain = (text) => text.replaceAll("&", "&amp;")
      .replace(/[\\`*_{}\[\]()<>#+.!|~]/g, "\\$&").replace(/\r\n?|\n/g, "<br>");
    const lines = [`# ${plain(map.title)}`, ""];
    function visit(node, depth) {
      const indent = "  ".repeat(depth);
      lines.push(`${indent}- ${plain(node.text)}`);
      if (node.note.trim()) lines.push(`${indent}  - 备注：${plain(node.note)}`);
      node.children.forEach((child) => visit(child, depth + 1));
    }
    visit(map.root, 0);
    if (map.free.length) {
      lines.push("", "## 自由节点", "");
      map.free.forEach(({ node }) => visit(node, 0));
    }
    if (map.relations?.length) {
      lines.push("", "## 关系线", "");
      for (const link of map.relations) {
        const label = link.label ? ` · ${plain(link.label)}` : "";
        lines.push(`- ${plain(entries.get(link.from).node.text)} → ${plain(entries.get(link.to).node.text)}${label}`);
      }
    }
    return lines.join("\n") + "\n";
  }

  return { svg, svgBlob, png, wrapText, markdown };
})();

export default MapExport;
