// 独立的逻辑测试：用假的 obsidian 模块加载 main.js，只测解析与生成
const Module = require('module');
const origLoad = Module._load;
Module._load = function (request, ...args) {
  if (request === 'obsidian') {
    return {
      Plugin: class {},
      PluginSettingTab: class {},
      Setting: class {},
      Notice: class {},
    };
  }
  return origLoad.apply(this, arguments);
};

const { parseList, buildMermaid } = require('./main.js');

const INIT =
  '%%{init: {"flowchart":{"curve":"basis","nodeSpacing":28,"rankSpacing":50,"htmlLabels":true}}}%%';

let failed = 0;
function check(name, actual, expected) {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  if (!ok) {
    failed++;
    console.log(`FAIL ${name}`);
    console.log('--- 实际 ---\n' + actual);
    console.log('--- 期望 ---\n' + expected);
  } else {
    console.log(`PASS ${name}`);
  }
}

// 1. 两空格缩进，圆角节点
const t1 = '- 项目\n  - 需求\n    - 登录\n  - 设计\n- 二期';
check(
  '两空格嵌套',
  buildMermaid(parseList(t1), { direction: 'TD' }),
  [
    INIT,
    'graph TD',
    '    n0("项目")',
    '    n1("需求")',
    '    n2("登录")',
    '    n3("设计")',
    '    n4("二期")',
    '    n0 --> n1',
    '    n1 --> n2',
    '    n0 --> n3',
  ].join('\n')
);

// 2. tab 缩进 + 有序列表 + 方向 LR
const t2 = '1. 第一步\n\t1. 子步骤A\n\t2. 子步骤B\n2. 第二步';
check(
  'tab与有序列表',
  buildMermaid(parseList(t2), { direction: 'LR' }),
  [
    INIT,
    'graph LR',
    '    n0("第一步")',
    '    n1("子步骤A")',
    '    n2("子步骤B")',
    '    n3("第二步")',
    '    n0 --> n1',
    '    n0 --> n2',
  ].join('\n')
);

// 3. 体育场形状 + 柔和配色的层级 class
const t3 = '- 根\n  - 子\n    - 孙';
const out3 = buildMermaid(parseList(t3), {
  direction: 'TD',
  shape: 'stadium',
  colorScheme: 'soft',
});
check(
  '体育场形状',
  out3.includes('n0(["根"])') && out3.includes('n1(["子"])'),
  true
);
check(
  '柔和配色分层',
  out3.includes('classDef depth0') &&
    out3.includes('classDef depth1') &&
    out3.includes('classDef depth2') &&
    out3.includes('class n0 depth0') &&
    out3.includes('class n2 depth2'),
  true
);

// 4. 特殊字符转义
const t4 = '- 他说"你好"\n  - 含|竖线';
const out4 = buildMermaid(parseList(t4), { direction: 'TD' });
check(
  '特殊字符转义',
  out4.includes('n0("他说\'你好\'")') && out4.includes('n1("含\\|竖线")'),
  true
);

// 5. 空内容与非列表行
check('空内容', parseList('').length, 0);
check(
  '跳过非列表行',
  parseList('- A\n\n这是说明文字\n\n  - B').map((n) => n.label),
  ['A']
);

console.log(failed === 0 ? '\n全部通过' : `\n${failed} 个失败`);
process.exit(failed === 0 ? 0 : 1);
