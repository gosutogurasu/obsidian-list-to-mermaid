const Module = require('module');
const origLoad = Module._load;
Module._load = function (request, ...args) {
  if (request === 'obsidian') {
    return { Plugin: class {}, PluginSettingTab: class {}, Setting: class {}, Notice: class {}, Modal: class {}, MarkdownRenderer: class {}, getLanguage: () => 'zh' };
  }
  return origLoad.apply(this, arguments);
};

const path = require('path');
const main = require(path.join(__dirname, '..', 'main.js'));
const { parseList, buildMermaid, parseMermaid, treeToList, parseHeadings, detectMode, treeToHeadings, extractMermaid, ensureSvgNamespace } = main;
const { normalizeSvg, svgSize, svgToDataUrl } = require('./fm.js');

let failed = 0, passed = 0;
function ok(name, cond, info) {
  if (cond) { passed++; console.log('PASS ' + name); }
  else { failed++; console.log('FAIL ' + name); if (info !== undefined) console.log('     ' + info); }
}
function eq(name, actual, expected) {
  const a = JSON.stringify(actual), e = JSON.stringify(expected);
  ok(name, a === e, 'actual=' + a + ' expected=' + e);
}

console.log('=== A. Mermaid → 列表 ===');

// A1 往返：自己生成的图回到列表
const src = '- 项目\n  - 需求\n    - 登录\n  - 设计\n- 二期';
const mmd = buildMermaid(parseList(src), { direction: 'TD' });
const back = parseMermaid(mmd);
eq('A1 往返还原', treeToList(back.roots), src);
eq('A1 警告为空', back.warnings, []);

// A2 特殊字符：| 能还原，双引号变单引号（信息损失）
const special = '- 含|竖线\n  - 他说"你好"';
const back2 = parseMermaid(buildMermaid(parseList(special), {}));
console.log('A2 特殊字符还原 ->\n' + treeToList(back2.roots));
ok('A2 竖线可逆', treeToList(back2.roots).includes('含|竖线'));

// A3 手写 mermaid：带 init、classDef、style、注释
const hand = [
  '%%{init: {"flowchart":{"curve":"basis"}}}%%',
  'graph LR',
  '    A[开始] --> B{判断}',
  '    B --> C[结束]',
  '    classDef hot fill:#f00',
  '    class A hot',
  '    style C stroke:#0f0',
].join('\n');
const h3 = parseMermaid(hand);
eq('A3 同行写法+样式行', treeToList(h3.roots), '- 开始\n  - 判断\n    - 结束');
eq('A3 无多余警告', h3.warnings, []);

// A4 非树：一个节点两个父
const multi = ['graph TD', '    x-->y', '    z-->y'].join('\n');
const m4 = parseMermaid(multi);
ok('A4 多父被记录', m4.warnings.some((w) => w.includes('多个父节点')), m4.warnings.join('; '));
eq('A4 节点不丢', m4.nodeCount, 3);

// A5 环
const cyc = ['graph TD', '    a-->b', '    b-->c', '    c-->a'].join('\n');
const m5 = parseMermaid(cyc);
ok('A5 环不崩且提示', m5.warnings.length > 0, JSON.stringify(m5.warnings));
eq('A5 节点不丢', m5.nodeCount, 3);

// A6 只有边、没有节点定义
const m6 = parseMermaid('graph TD\n    foo --> bar');
eq('A6 无定义用 id 当标签', treeToList(m6.roots), '- foo\n  - bar');

console.log('\n=== B. 标题 → 树 ===');

const md = [
  '---',
  'title: 笔记',
  '---',
  '# 第一章',
  '正文',
  '## 1.1 小节',
  '```bash',
  '# 这是注释不是标题',
  '```',
  '### 1.1.1 细节',
  '# 第二章',
].join('\n');
const hb = parseHeadings(md);
eq('B1 基本层级', treeToList(hb.roots), '- 第一章\n  - 1.1 小节\n    - 1.1.1 细节\n- 第二章');
eq('B1 标题计数', hb.count, 4);

// B2 跳级 # -> ###
const hb2 = parseHeadings('# 一\n### 一的三\n## 一的二');
eq('B2 跳级挂到最近父级', treeToList(hb2.roots), '- 一\n  - 一的三\n  - 一的二');

// B3 全在代码块内
const hb3 = parseHeadings('```\n# 不是标题\n```');
eq('B3 代码块内不算', hb3.count, 0);

// B4 无标题
eq('B4 空文档', parseHeadings('只有正文').count, 0);

console.log('\n=== C. 导出（纯函数部分）===');

const svg = '<svg id="mermaid-1" viewBox="0 0 200 100"><g/></svg>';
const norm = normalizeSvg(svg);
ok('C1 补 xmlns', norm.includes('xmlns="http://www.w3.org/2000/svg"'));
ok('C1 补宽高', norm.includes('width="200"') && norm.includes('height="100"'));
eq('C2 尺寸解析', svgSize(norm), { width: 200, height: 100 });
ok('C3 data url', svgToDataUrl(svg).startsWith('data:image/svg+xml'));
ok('C3 data url 可解码', decodeURIComponent(svgToDataUrl(svg).split(',')[1]).includes('<svg'));

console.log('\n=== D. 组合：标题 → 树 → Mermaid → 树 ===');

const md2 = parseHeadings('# 第一章\n## 1.1 小节\n### 1.1.1 细节\n## 1.2 另一节\n# 第二章');
const mmd2 = buildMermaid(md2.roots, { direction: 'LR' });
const backD = parseMermaid(mmd2);
eq('D1 标题树可走生成链路', treeToList(backD.roots), '- 第一章\n  - 1.1 小节\n    - 1.1.1 细节\n  - 1.2 另一节\n- 第二章');
eq('D2 无警告', backD.warnings, []);
eq(
  'D3 能转回标题大纲',
  treeToHeadings(backD.roots),
  '# 第一章\n\n## 1.1 小节\n\n### 1.1.1 细节\n\n## 1.2 另一节\n\n# 第二章'
);

console.log('\n=== E. 选区自动判断 ===');

eq('E1 列表', detectMode('- a\n  - b'), 'list');
eq('E2 标题', detectMode('# 一\n## 二'), 'headings');
eq('E3 Mermaid 源码', detectMode('graph TD\n  a --> b'), 'reverse');
eq('E4 无节点行', detectMode('普通段落文字'), null);
eq('E5 裸连线', detectMode('a --> b'), 'reverse');

console.log('\n=== F. 导出：取源码与 svg 规范化 ===');

eq('F1 围栏内取源码', extractMermaid('```mermaid\ngraph TD\n    a --> b\n```'), 'graph TD\n    a --> b');
eq('F2 裸源码', extractMermaid('graph TD\n    a --> b'), 'graph TD\n    a --> b');
eq('F3 普通文本', extractMermaid('随便一段话'), '随便一段话');
ok('F4 补 xmlns', ensureSvgNamespace('<svg id="x"></svg>').includes('xmlns="http://www.w3.org/2000/svg"'));
ok('F5 已有 xmlns 不重复', (ensureSvgNamespace('<svg xmlns="http://www.w3.org/2000/svg"></svg>').match(/xmlns=/g) || []).length === 1);

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
