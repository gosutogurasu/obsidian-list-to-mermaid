/* 可行性原型：三个方向的纯逻辑实现，只用于评估，不接入插件 */

/* ---------- A. Mermaid 源码 → 树 ---------- */

const EDGE_SPLIT = /\s*(?:-->|---|==>)\s*/;
const SEG = /^([A-Za-z0-9_]+)\s*(?:\(\s*\[\s*["']?(.+?)["']?\s*\]\s*\)|\(\s*["']?(.+?)["']?\s*\)|\[\s*["']?(.+?)["']?\s*\]|\{\s*["']?(.+?)["']?\s*\})\s*$/;
const PLAIN = /^([A-Za-z0-9_]+)$/;

function parseSeg(seg) {
  seg = seg.trim().replace(/;+$/, '');
  if (!seg) return null;
  const m = seg.match(SEG);
  if (m) {
    const label = [m[2], m[3], m[4], m[5]].find((x) => x !== undefined);
    return { id: m[1], label: (label ?? m[1]).replace(/\\\|/g, '|').trim() };
  }
  const p = seg.match(PLAIN);
  if (p) return { id: p[1], label: p[1] };
  return null;
}

function parseMermaid(src) {
  const warnings = [];
  const labels = new Map();
  const order = [];
  const edges = [];

  const define = (id, label) => {
    if (!labels.has(id)) { order.push(id); labels.set(id, label); return; }
    // 边行里出现的裸 id 只是引用，不能覆盖之前解析出的真实标签
    if (labels.get(id) === id && label && label !== id) labels.set(id, label);
  };

  for (const raw of src.split(/\r?\n/)) {
    let line = raw.trim();
    if (!line) continue;
    if (line.startsWith('%%')) continue;
    if (/^(classDef|class|style|linkStyle)\b/.test(line)) continue;
    if (/^(graph|flowchart)\b/.test(line)) continue;
    if (/^subgraph\b/.test(line)) { warnings.push('不支持 subgraph 结构，内部节点按平铺处理'); continue; }
    if (/^end\b/.test(line)) continue;

    // 去掉边上的文字标签：-->|是|
    line = line.replace(/(-->|---|==>)\s*\|[^|]*\|/g, '$1');

    const segs = line.split(EDGE_SPLIT).map(parseSeg);
    if (segs.some((s) => s === null)) { warnings.push('未识别的行: ' + raw.trim()); continue; }

    for (const s of segs) define(s.id, s.label);
    for (let i = 0; i < segs.length - 1; i++) edges.push([segs[i].id, segs[i + 1].id]);
  }

  const indeg = new Map(order.map((id) => [id, 0]));
  const children = new Map(order.map((id) => [id, []]));
  for (const [a, b] of edges) {
    indeg.set(b, (indeg.get(b) || 0) + 1);
    children.get(a).push(b);
  }

  const roots = order.filter((id) => !indeg.get(id));
  const visited = new Set();
  const nodes = new Map();

  function build(id, depth) {
    if (depth > 200) { warnings.push('层级过深或存在环，已截断: ' + id); return null; }
    if (visited.has(id)) { warnings.push('节点有多个父节点，只保留第一次出现: ' + id); return null; }
    visited.add(id);
    const node = { label: labels.get(id), children: [] };
    nodes.set(id, node);
    for (const c of children.get(id)) {
      const child = build(c, depth + 1);
      if (child) node.children.push(child);
    }
    return node;
  }
  for (const r of roots) nodes.set(r, build(r, 0));

  const orphan = order.filter((id) => !visited.has(id));
  if (orphan.length) {
    warnings.push(`有 ${orphan.length} 个节点无法从根到达（可能是环或多父）`);
    for (const id of orphan) {
      nodes.set(id, { label: labels.get(id), children: [] });
    }
  }

  const rootNodes = roots.map((r) => nodes.get(r)).filter(Boolean);
  for (const id of orphan) rootNodes.push(nodes.get(id));

  return { roots: rootNodes, warnings, nodeCount: order.length, edgeCount: edges.length };
}

function treeToList(roots, indent = '  ') {
  const out = [];
  const walk = (node, depth) => {
    out.push(indent.repeat(depth) + '- ' + node.label);
    for (const c of node.children) walk(c, depth + 1);
  };
  for (const r of roots) walk(r, 0);
  return out.join('\n');
}

/* ---------- B. Markdown 标题 → 树 ---------- */

function parseHeadings(md) {
  const lines = md.split(/\r?\n/);
  const headings = [];
  let inFence = null;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];

    if (i === 0 && line.trim() === '---') {
      let j = 1;
      while (j < lines.length && lines[j].trim() !== '---') j++;
      i = j;
      continue;
    }

    const fence = line.match(/^\s*(```+|~~~+)/);
    if (fence) {
      if (!inFence) inFence = fence[1][0];
      else if (fence[1][0] === inFence) inFence = null;
      continue;
    }
    if (inFence) continue;

    const h = line.match(/^(#{1,6})\s+(.*?)\s*#*\s*$/);
    if (!h) continue;
    const text = h[2].trim();
    if (!text) continue;
    headings.push({ level: h[1].length, text, line: i + 1 });
  }

  const roots = [];
  const stack = [];
  for (const h of headings) {
    const node = { label: h.text, children: [] };
    while (stack.length && stack[stack.length - 1].level >= h.level) stack.pop();
    if (stack.length) stack[stack.length - 1].node.children.push(node);
    else roots.push(node);
    stack.push({ level: h.level, node });
  }
  return { roots, count: headings.length };
}

/* ---------- C. 导出：SVG 序列化 / 尺寸 / data URL ---------- */

function normalizeSvg(svg) {
  let s = String(svg).trim();
  if (!/^<svg\b/.test(s)) throw new Error('不是 svg 片段');
  if (!/xmlns=/.test(s)) s = s.replace(/^<svg/, '<svg xmlns="http://www.w3.org/2000/svg"');
  if (!/\bwidth=/.test(s.slice(0, s.indexOf('>') + 1))) {
    const vb = s.match(/viewBox="([^"]+)"/);
    if (vb) {
      const [, , w, h] = vb[1].trim().split(/\s+/).map(Number);
      s = s.replace(/^<svg/, `<svg width="${w}" height="${h}"`);
    }
  }
  return s;
}

function svgSize(svg) {
  const open = svg.slice(0, svg.indexOf('>') + 1);
  const w = open.match(/\bwidth="([\d.]+)/);
  const h = open.match(/\bheight="([\d.]+)/);
  if (w && h) return { width: Number(w[1]), height: Number(h[1]) };
  const vb = open.match(/viewBox="([^"]+)"/);
  if (vb) {
    const [, , ww, hh] = vb[1].trim().split(/\s+/).map(Number);
    return { width: ww, height: hh };
  }
  return null;
}

function svgToDataUrl(svg) {
  return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(normalizeSvg(svg));
}

module.exports = { parseMermaid, treeToList, parseHeadings, normalizeSvg, svgSize, svgToDataUrl };
