const { Plugin, PluginSettingTab, Setting, Notice, Modal, MarkdownRenderer } = require('obsidian');

const DEFAULT_SETTINGS = {
  direction: 'TD',
  shape: 'rounded',
  curve: 'basis',
  colorScheme: 'auto',
  center: true,
  insertMode: 'replace',
  includeCodeFence: true,
};

/* ---------- 解析 ---------- */

const LIST_RE = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/;

/**
 * 把嵌套列表解析成树。
 * 返回顶层节点数组，每个节点 { label, children }
 */
function parseList(text) {
  const roots = [];
  const stack = [{ indent: -1, node: null }];
  const lines = text.split(/\r?\n/);

  for (const raw of lines) {
    const line = raw.replace(/\t/g, '    '); // tab 视作 4 空格
    const m = line.match(LIST_RE);
    if (!m) continue;

    const indent = m[1].length;
    const label = m[3].trim();
    if (!label) continue;

    while (stack.length > 1 && indent <= stack[stack.length - 1].indent) {
      stack.pop();
    }

    const node = { label, children: [] };
    const parent = stack[stack.length - 1].node;
    if (parent) {
      parent.children.push(node);
    } else {
      roots.push(node);
    }
    stack.push({ indent, node });
  }

  return roots;
}

/* ---------- 标题解析（笔记大纲 → 树） ---------- */

/**
 * 把 Markdown 标题层级解析成树。
 * 跳过 frontmatter 和代码围栏里的 # 号。
 * 返回 { roots, count }，节点结构与 parseList 一致：{ label, children }
 */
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

/* ---------- 反向解析（Mermaid → 列表） ---------- */

const EDGE_SPLIT = /\s*(?:-->|---|==>)\s*/;
const NODE_SEG = /^([A-Za-z0-9_]+)\s*(?:\(\s*\[\s*["']?(.+?)["']?\s*\]\s*\)|\(\s*["']?(.+?)["']?\s*\)|\[\s*["']?(.+?)["']?\s*\]|\{\s*["']?(.+?)["']?\s*\})\s*$/;
const PLAIN_ID = /^([A-Za-z0-9_]+)$/;

function parseSegment(seg) {
  seg = seg.trim().replace(/;+$/, '');
  if (!seg) return null;
  const m = seg.match(NODE_SEG);
  if (m) {
    const label = [m[2], m[3], m[4], m[5]].find((x) => x !== undefined);
    return { id: m[1], label: (label ?? m[1]).replace(/\\\|/g, '|').trim() };
  }
  const p = seg.match(PLAIN_ID);
  if (p) return { id: p[1], label: p[1] };
  return null;
}

/**
 * 把 Mermaid flowchart 源码解析回树。
 * 返回 { roots, warnings, nodeCount, edgeCount }
 * 非树结构（多父、环）会降级成并列项并记 warning。
 */
function parseMermaid(src) {
  const warnings = [];
  const labels = new Map();
  const order = [];
  const edges = [];

  const define = (id, label) => {
    if (!labels.has(id)) { order.push(id); labels.set(id, label); return; }
    // 边行里的裸 id 只是引用，不覆盖之前解析出的真实标签
    if (labels.get(id) === id && label && label !== id) labels.set(id, label);
  };

  for (const raw of src.split(/\r?\n/)) {
    let line = raw.trim();
    if (!line) continue;
    if (line.startsWith('%%')) continue;
    if (/^(classDef|class|style|linkStyle)\b/.test(line)) continue;
    if (/^(graph|flowchart)\b/.test(line)) continue;
    if (/^subgraph\b/.test(line)) { warnings.push('不支持 subgraph，内部节点按平铺处理'); continue; }
    if (/^end\b/.test(line)) continue;

    line = line.replace(/(-->|---|==>)\s*\|[^|]*\|/g, '$1');

    const segs = line.split(EDGE_SPLIT).map(parseSegment);
    if (segs.some((s) => s === null)) { warnings.push('未识别的行：' + raw.trim()); continue; }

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
  const built = new Map();

  function build(id, depth) {
    if (depth > 200) { warnings.push('层级过深或存在环，已截断：' + id); return null; }
    if (visited.has(id)) { warnings.push('节点有多个父节点，只保留第一次出现：' + id); return null; }
    visited.add(id);
    const node = { label: labels.get(id), children: [] };
    built.set(id, node);
    for (const c of children.get(id)) {
      const child = build(c, depth + 1);
      if (child) node.children.push(child);
    }
    return node;
  }
  for (const r of roots) built.set(r, build(r, 0));

  const orphan = order.filter((id) => !visited.has(id));
  if (orphan.length) warnings.push(`有 ${orphan.length} 个节点无法从根到达（环或多父）`);

  const rootNodes = roots.map((r) => built.get(r)).filter(Boolean);
  for (const id of orphan) rootNodes.push({ label: labels.get(id), children: [] });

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

/**
 * 把树写回标题大纲。
 * 按深度输出 # / ## / ###；原始文档里的跳级（# 直接到 ###）无法从树还原。
 */
function treeToHeadings(roots) {
  const out = [];
  const walk = (node, depth) => {
    out.push('#'.repeat(depth + 1) + ' ' + node.label);
    for (const c of node.children) walk(c, depth + 1);
  };
  for (const r of roots) walk(r, 0);
  return out.join('\n\n');
}

/* ---------- 生成 Mermaid ---------- */

function escapeLabel(label) {
  return label
    .replace(/"/g, "'")
    .replace(/\|/g, '\\|')
    .replace(/\r?\n/g, ' ')
    .trim();
}

const SHAPES = {
  rounded: (id, label) => `${id}("${label}")`,
  stadium: (id, label) => `${id}(["${label}"])`,
  rect: (id, label) => `${id}["${label}"]`,
};

// 柔和配色：按深度分三档，暗色主题用另一套
const PALETTES = {
  light: [
    'fill:#6366f1,stroke:#4f46e5,stroke-width:2px,color:#ffffff',
    'fill:#e0e7ff,stroke:#a5b4fc,color:#3730a3',
    'fill:#f8fafc,stroke:#cbd5e1,color:#475569',
  ],
  dark: [
    'fill:#6366f1,stroke:#818cf8,stroke-width:2px,color:#ffffff',
    'fill:#312e81,stroke:#6366f1,color:#c7d2fe',
    'fill:#1e293b,stroke:#475569,color:#cbd5e1',
  ],
};

function isDarkTheme() {
  try {
    return document.body.classList.contains('theme-dark');
  } catch (e) {
    return false;
  }
}

/**
 * 生成 Mermaid flowchart 源码（不含 ``` 围栏）
 */
function buildMermaid(roots, opts = {}) {
  const direction = opts.direction || 'TD';
  const shape = SHAPES[opts.shape] || SHAPES.rounded;
  const curve = opts.curve || 'basis';
  const colorScheme = opts.colorScheme || 'auto';

  const init = {
    flowchart: {
      curve,
      nodeSpacing: 28,
      rankSpacing: 50,
      htmlLabels: true,
    },
  };

  const lines = [];
  lines.push(`%%{init: ${JSON.stringify(init)}}%%`);
  lines.push(`graph ${direction}`);

  // 第一遍：前序编号，记录深度
  const nodes = [];
  const edges = [];
  const idMap = new Map();
  let seq = 0;

  function walk(node, depth) {
    const id = `n${seq++}`;
    idMap.set(node, id);
    nodes.push({ id, label: node.label, depth });
    for (const child of node.children) walk(child, depth + 1);
  }

  // 第二遍：按父→子顺序收集连线
  function collectEdges(node) {
    const id = idMap.get(node);
    for (const child of node.children) {
      edges.push(`${id} --> ${idMap.get(child)}`);
      collectEdges(child);
    }
  }

  for (const root of roots) walk(root, 0);
  for (const root of roots) collectEdges(root);

  for (const n of nodes) {
    lines.push(`    ${shape(n.id, escapeLabel(n.label))}`);
  }
  for (const e of edges) {
    lines.push(`    ${e}`);
  }

  // 柔和配色：同一深度共用一套 classDef
  if (colorScheme === 'soft') {
    const palette = isDarkTheme() ? PALETTES.dark : PALETTES.light;
    const maxDepth = Math.min(2, Math.max(...nodes.map((n) => n.depth)));
    for (let d = 0; d <= maxDepth; d++) {
      lines.push(`    classDef depth${d} ${palette[d]}`);
    }
    const groups = new Map();
    for (const n of nodes) {
      const d = Math.min(n.depth, 2);
      if (!groups.has(d)) groups.set(d, []);
      groups.get(d).push(n.id);
    }
    for (const [d, ids] of groups) {
      lines.push(`    class ${ids.join(',')} depth${d}`);
    }
  }

  return lines.join('\n');
}

/* ---------- 导出 SVG / PNG ---------- */

/** 从选区里取出 Mermaid 源码：有 ```mermaid 围栏就取中间，否则整段当源码 */
function extractMermaid(text) {
  const fenced = text.match(/```mermaid\s*\n([\s\S]*?)```/);
  if (fenced) return fenced[1].trim();
  const t = text.trim();
  if (!t) return '';
  return t;
}

/** 序列化后的 svg 补上 xmlns，保证当图片加载时不报错 */
function ensureSvgNamespace(svgText) {
  let s = String(svgText).trim();
  if (!/^<svg\b/.test(s)) throw new Error('不是 svg 片段');
  if (!/\sxmlns=/.test(s.slice(0, s.indexOf('>') + 1))) {
    s = s.replace(/^<svg/, '<svg xmlns="http://www.w3.org/2000/svg"');
  }
  return s;
}

/** 把 svg 文本转成 PNG Blob（2 倍分辨率，Electron 的 canvas 里跑） */
function svgToPngBlob(svgText, size) {
  return new Promise((resolve, reject) => {
    const scale = 2;
    const w = Math.max(1, Math.round(size.width * scale));
    const h = Math.max(1, Math.round(size.height * scale));
    const img = new Image();
    img.onload = () => {
      try {
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, w, h);
        ctx.drawImage(img, 0, 0, w, h);
        canvas.toBlob((blob) => {
          if (blob) resolve(blob);
          else reject(new Error('canvas.toBlob 返回空'));
        }, 'image/png');
      } catch (e) {
        reject(e);
      }
    };
    img.onerror = () => reject(new Error('SVG 图片加载失败'));
    img.src =
      'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(ensureSvgNamespace(svgText));
  });
}

/* ---------- 插件主体 ---------- */

/** 同名文件已存在时的确认框 */
class ConfirmModal extends Modal {
  constructor(app, message, onDone) {
    super(app);
    this.message = message;
    this.onDone = onDone;
  }

  onOpen() {
    const { contentEl } = this;
    contentEl.createEl('p', { text: this.message });
    const row = contentEl.createDiv({ cls: 'modal-button-container' });
    const cancel = row.createEl('button', { text: '取消' });
    cancel.onclick = () => {
      this.onDone(false);
      this.close();
    };
    const ok = row.createEl('button', { text: '继续生成', cls: 'mod-cta' });
    ok.onclick = () => {
      this.onDone(true);
      this.close();
    };
  }

  onClose() {
    this.contentEl.empty();
  }
}

class ListToMermaidPlugin extends Plugin {
  async onload() {
    await this.loadSettings();

    this.addCommand({
      id: 'convert-list-to-mermaid',
      name: '列表转 Mermaid 树状图',
      editorCallback: (editor) => this.convert(editor, 'list'),
    });

    this.addCommand({
      id: 'convert-headings-to-mermaid',
      name: '标题大纲转 Mermaid 树状图',
      editorCallback: (editor) => this.convert(editor, 'headings'),
    });

    this.addCommand({
      id: 'convert-mermaid-to-list',
      name: 'Mermaid 转回嵌套列表',
      editorCallback: (editor) => this.convert(editor, 'reverse-list'),
    });

    this.addCommand({
      id: 'convert-mermaid-to-headings',
      name: 'Mermaid 转回标题大纲',
      editorCallback: (editor) => this.convert(editor, 'reverse-headings'),
    });

    this.addCommand({
      id: 'export-mermaid-svg',
      name: '导出选中 Mermaid 为 SVG',
      editorCallback: (editor) => this.exportDiagram(editor, 'svg'),
    });

    this.addCommand({
      id: 'export-mermaid-png',
      name: '导出选中 Mermaid 为 PNG',
      editorCallback: (editor) => this.exportDiagram(editor, 'png'),
    });

    this.registerEvent(
      this.app.workspace.on('editor-menu', (menu, editor) => {
        const selected = editor.getSelection();
        if (!selected.trim()) return;
        const mode = detectMode(selected);
        if (!mode) return;
        if (mode === 'reverse') {
          menu.addItem((item) =>
            item
              .setTitle('Mermaid 转回嵌套列表')
              .setIcon('list')
              .onClick(() => this.convert(editor, 'reverse-list'))
          );
          menu.addItem((item) =>
            item
              .setTitle('Mermaid 转回标题大纲')
              .setIcon('heading')
              .onClick(() => this.convert(editor, 'reverse-headings'))
          );
          menu.addSeparator();
          menu.addItem((item) =>
            item
              .setTitle('导出为 SVG')
              .setIcon('download')
              .onClick(() => this.exportDiagram(editor, 'svg'))
          );
          menu.addItem((item) =>
            item
              .setTitle('导出为 PNG')
              .setIcon('image')
              .onClick(() => this.exportDiagram(editor, 'png'))
          );
          return;
        }
        const titles = {
          list: '转换为 Mermaid 树状图',
          headings: '标题大纲转为 Mermaid 树状图',
        };
        menu.addItem((item) =>
          item
            .setTitle(titles[mode])
            .setIcon('git-fork')
            .onClick(() => this.convert(editor, mode))
        );
      })
    );

    this.addSettingTab(new ListToMermaidSettingTab(this.app, this));
    this.applyCenterStyle();
  }

  // 通过全局样式让 Mermaid 图水平居中（不影响其它插件的逻辑）
  applyCenterStyle() {
    const id = 'list-to-mermaid-center';
    const existing = document.getElementById(id);
    if (this.settings.center) {
      if (!existing) {
        const el = document.createElement('style');
        el.id = id;
        el.textContent = `
.markdown-rendered .mermaid,
.markdown-source-view .mermaid,
.mermaid {
  text-align: center;
}
.markdown-rendered .mermaid svg,
.markdown-source-view .mermaid svg,
.mermaid svg {
  display: block;
  margin-left: auto !important;
  margin-right: auto !important;
  max-width: 100%;
}
`;
        document.head.appendChild(el);
      }
    } else if (existing) {
      existing.remove();
    }
  }

  convert(editor, mode = 'list') {
    const selected = editor.getSelection();
    if (!selected.trim()) {
      new Notice('请先选中一段内容');
      return;
    }

    // 反向：Mermaid → 列表 / 标题大纲
    if (mode === 'reverse-list' || mode === 'reverse-headings') {
      const res = parseMermaid(selected);
      if (res.nodeCount === 0) {
        new Notice('没识别到 Mermaid 的节点或连线');
        return;
      }
      if (res.warnings.length) {
        new Notice('结构已降级：' + res.warnings[0]);
      }
      const output =
        mode === 'reverse-headings' ? treeToHeadings(res.roots) : treeToList(res.roots);
      this.applyInsert(editor, selected, output);
      new Notice(
        `已转回${mode === 'reverse-headings' ? '标题大纲' : '列表'}：${res.nodeCount} 个节点`
      );
      return;
    }

    let roots;
    if (mode === 'headings') {
      const res = parseHeadings(selected);
      if (res.count === 0) {
        new Notice('选中的内容里没有 # 开头的标题');
        return;
      }
      roots = res.roots;
    } else {
      roots = parseList(selected);
      if (roots.length === 0) {
        new Notice('选中的内容里没有识别到列表（需要 - 或 1. 开头的行）');
        return;
      }
    }

    const body = buildMermaid(roots, this.settings);
    const output = this.settings.includeCodeFence
      ? '```mermaid\n' + body + '\n```'
      : body;

    this.applyInsert(editor, selected, output);
    new Notice(`已转换 ${countNodes(roots)} 个节点`);
  }

  applyInsert(editor, original, output) {
    if (this.settings.insertMode === 'append') {
      editor.replaceSelection(original + '\n\n' + output);
    } else {
      editor.replaceSelection(output);
    }
  }

  /**
   * 把选中的 Mermaid 源码渲染并导出成文件。
   * SVG 走 DOM 序列化；PNG 再经 canvas 转一次。
   */
  async exportDiagram(editor, format) {
    const selected = editor.getSelection().trim();
    if (!selected) {
      new Notice('请先选中 Mermaid 代码块');
      return;
    }
    const code = extractMermaid(selected);
    if (!code) {
      new Notice('没找到 Mermaid 源码');
      return;
    }

    const holder = document.createElement('div');
    // 留在文档里并给足尺寸，mermaid 要测量文本宽度才能正确渲染
    holder.style.cssText =
      'position:fixed;left:0;top:0;width:1400px;z-index:-1;opacity:0.01;pointer-events:none;';
    document.body.appendChild(holder);

    try {
      await MarkdownRenderer.render(
        this.app,
        '```mermaid\n' + code + '\n```',
        holder,
        this.app.workspace.getActiveFile()?.path || '',
        this
      );

      let svg = null;
      for (let i = 0; i < 60; i++) {
        svg = holder.querySelector('svg');
        if (svg) break;
        await new Promise((r) => setTimeout(r, 50));
      }
      if (!svg) {
        new Notice('渲染超时，没拿到 SVG');
        return;
      }

      const svgText = ensureSvgNamespace(new XMLSerializer().serializeToString(svg));

      const target = await this.resolveExportPath(format);
      if (!target) return; // 用户取消

      if (format === 'svg') {
        const file = await this.safeCreate(target, svgText);
        new Notice('已导出 SVG：' + file.path);
        return;
      }

      const box = svg.getBoundingClientRect();
      const size = {
        width: Math.max(1, svg.viewBox?.baseVal?.width || box.width || 800),
        height: Math.max(1, svg.viewBox?.baseVal?.height || box.height || 600),
      };
      const blob = await svgToPngBlob(svgText, size);
      const buf = await blob.arrayBuffer();
      const file = await this.safeCreate(target, buf, true);
      new Notice('已导出 PNG：' + file.path);
    } catch (e) {
      console.error('[list-to-mermaid] export failed', e);
      new Notice('导出失败：' + (e?.message || e));
    } finally {
      holder.remove();
    }
  }

  exportTargetPath(ext, index = 0) {
    const active = this.app.workspace.getActiveFile();
    const folder = active?.parent?.path || '';
    const base = active?.basename || 'mermaid';
    const prefix = folder ? folder + '/' : '';
    const suffix = index > 0 ? `(${index})` : '';
    return `${prefix}${base}-diagram${suffix}.${ext}`;
  }

  confirmOverwrite(path) {
    return new Promise((resolve) => {
      new ConfirmModal(this.app, `文件已存在：\n${path}\n\n是否继续生成？`, resolve).open();
    });
  }

  /** 直接查磁盘找可用的文件名，避开 vault 索引延迟 */
  async nextFreePath(ext, start = 0) {
    let i = start;
    let path = this.exportTargetPath(ext, i);
    while (await this.app.vault.adapter.exists(path)) {
      i++;
      path = this.exportTargetPath(ext, i);
    }
    return path;
  }

  /** 目标文件已存在时先问用户；确认后改用 (1)、(2)… 后缀 */
  async resolveExportPath(ext) {
    const first = this.exportTargetPath(ext, 0);
    if (!(await this.app.vault.adapter.exists(first))) return first;

    const ok = await this.confirmOverwrite(first);
    if (!ok) return null;

    return this.nextFreePath(ext, 1);
  }

  /** 创建文件；万一仍然撞名（索引与磁盘不一致），自动换下一个序号 */
  async safeCreate(path, content, binary = false) {
    const write = (p) =>
      binary ? this.app.vault.createBinary(p, content) : this.app.vault.create(p, content);
    try {
      return await write(path);
    } catch (e) {
      if (!/already exists/i.test(String(e?.message || e))) throw e;
      const ext = path.slice(path.lastIndexOf('.') + 1);
      return write(await this.nextFreePath(ext));
    }
  }

  async loadSettings() {
    this.settings = Object.assign({}, DEFAULT_SETTINGS, await this.loadData());
  }

  async saveSettings() {
    await this.saveData(this.settings);
  }
}

function countNodes(roots) {
  let n = 0;
  const walk = (node) => {
    n += 1;
    for (const c of node.children) walk(c);
  };
  for (const r of roots) walk(r);
  return n;
}

/** 根据选中内容判断该走哪个转换 */
function detectMode(text) {
  if (/^\s*(graph|flowchart)\b/m.test(text)) return 'reverse';
  if (/^\s*[A-Za-z0-9_]+\s*(-->|---|==>)/m.test(text)) return 'reverse';
  if (/^#{1,6}\s+\S/m.test(text)) return 'headings';
  if (/^\s*([-*+]|\d+[.)])\s+\S/m.test(text)) return 'list';
  return null;
}

/* ---------- 设置页 ---------- */

class ListToMermaidSettingTab extends PluginSettingTab {
  constructor(app, plugin) {
    super(app, plugin);
    this.plugin = plugin;
  }

  display() {
    const { containerEl } = this;
    containerEl.empty();

    // —— 外观 ——
    new Setting(containerEl).setName('外观').setHeading();

    new Setting(containerEl)
      .setName('图表方向')
      .setDesc('节点从哪往哪长')
      .addDropdown((dd) =>
        dd
          .addOption('TD', '从上到下')
          .addOption('LR', '从左到右')
          .addOption('BT', '从下到上')
          .addOption('RL', '从右到左')
          .setValue(this.plugin.settings.direction)
          .onChange(async (v) => {
            this.plugin.settings.direction = v;
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName('节点形状')
      .setDesc('圆角更柔和，体育场适合短标签')
      .addDropdown((dd) =>
        dd
          .addOption('rounded', '圆角矩形')
          .addOption('stadium', '体育场（胶囊）')
          .addOption('rect', '直角矩形')
          .setValue(this.plugin.settings.shape)
          .onChange(async (v) => {
            this.plugin.settings.shape = v;
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName('连线样式')
      .setDesc('平滑曲线最耐看，折线更规整')
      .addDropdown((dd) =>
        dd
          .addOption('basis', '平滑曲线')
          .addOption('step', '直角折线')
          .addOption('linear', '直线')
          .setValue(this.plugin.settings.curve)
          .onChange(async (v) => {
            this.plugin.settings.curve = v;
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName('配色')
      .setDesc('跟随主题用 Obsidian 默认色；柔和配色按层级分深浅')
      .addDropdown((dd) =>
        dd
          .addOption('auto', '跟随主题')
          .addOption('soft', '柔和配色（按层级）')
          .setValue(this.plugin.settings.colorScheme)
          .onChange(async (v) => {
            this.plugin.settings.colorScheme = v;
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName('居中显示')
      .setDesc('让渲染出来的图表在笔记里水平居中（对所有 Mermaid 图生效）')
      .addToggle((t) =>
        t.setValue(this.plugin.settings.center).onChange(async (v) => {
          this.plugin.settings.center = v;
          await this.plugin.saveSettings();
          this.plugin.applyCenterStyle();
        })
      );

    // —— 插入 ——
    new Setting(containerEl).setName('插入').setHeading();

    new Setting(containerEl)
      .setName('插入方式')
      .setDesc('替换选中的列表，还是保留原列表并在下面追加')
      .addDropdown((dd) =>
        dd
          .addOption('replace', '替换选区')
          .addOption('append', '保留原文并追加')
          .setValue(this.plugin.settings.insertMode)
          .onChange(async (v) => {
            this.plugin.settings.insertMode = v;
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName('包裹代码块')
      .setDesc('开启则输出 ```mermaid 围栏，关闭只输出源码')
      .addToggle((t) =>
        t.setValue(this.plugin.settings.includeCodeFence).onChange(async (v) => {
          this.plugin.settings.includeCodeFence = v;
          await this.plugin.saveSettings();
        })
      );

    // —— 快捷键说明 ——
    new Setting(containerEl).setName('快捷键').setHeading();
    containerEl.createEl('p', {
      text: '设置 → 快捷键 → 搜索「Mermaid 树状图」即可绑定。',
      cls: 'setting-item-description',
    });
  }
}

module.exports = ListToMermaidPlugin;
module.exports.parseList = parseList;
module.exports.buildMermaid = buildMermaid;
module.exports.parseHeadings = parseHeadings;
module.exports.parseMermaid = parseMermaid;
module.exports.treeToList = treeToList;
module.exports.treeToHeadings = treeToHeadings;
module.exports.detectMode = detectMode;
module.exports.extractMermaid = extractMermaid;
module.exports.ensureSvgNamespace = ensureSvgNamespace;
