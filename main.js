const { Plugin, PluginSettingTab, Setting, Notice } = require('obsidian');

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

/* ---------- 插件主体 ---------- */

class ListToMermaidPlugin extends Plugin {
  async onload() {
    await this.loadSettings();

    this.addCommand({
      id: 'convert-list-to-mermaid',
      name: '转换选中列表为 Mermaid 树状图',
      editorCallback: (editor) => this.convert(editor),
    });

    this.registerEvent(
      this.app.workspace.on('editor-menu', (menu, editor) => {
        if (!editor.getSelection().trim()) return;
        menu.addItem((item) =>
          item
            .setTitle('转换为 Mermaid 树状图')
            .setIcon('git-fork')
            .onClick(() => this.convert(editor))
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

  convert(editor) {
    const selected = editor.getSelection();
    if (!selected.trim()) {
      new Notice('请先选中一段嵌套列表');
      return;
    }

    const roots = parseList(selected);
    if (roots.length === 0) {
      new Notice('选中的内容里没有识别到列表（需要 - 或 1. 开头的行）');
      return;
    }

    const body = buildMermaid(roots, this.settings);
    const output = this.settings.includeCodeFence
      ? '```mermaid\n' + body + '\n```'
      : body;

    if (this.settings.insertMode === 'append') {
      editor.replaceSelection(selected + '\n\n' + output);
    } else {
      editor.replaceSelection(output);
    }
    new Notice(`已转换 ${countNodes(roots)} 个节点`);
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
