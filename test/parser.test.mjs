import test from 'node:test';
import assert from 'node:assert/strict';
import { extractQuestion as parse, createInsertChoiceHandler, hasChoices, findLatestReply, isFinishedAssistantReply } from '../parser.js';
import { readFileSync } from 'node:fs';
const source = readFileSync(new URL('../client.js', import.meta.url), 'utf8');

// t40/t41 screenshot-transcription and t48 normalized screenshot fixture.
// Cropped pixels and visual wraps are not represented as original Markdown.
function explicitScreenshotCases() {
  const expected = (question, candidates) => ({ question, candidates, prompt: true, origin: 'explicit-options' });
  const first = '碰上型式区这种「一标签 + 多行注记」的结构必然串行。\n\n下一步，你点一个\n\n- A（推荐，B 类小改）：给 quotedTextBlocks 补 y0Pt/y1Pt，校验器改用「块自身 y ∩ 行」判归属，重跑对比。预计大量 MISS 转 PASS，剩下的才是真归属错误。\n- B（便宜，不动库）：只修校验器的 pageLevel 切分判定，把 1,650 个“本页别处”里混着的字形切分摘出来，MISS 数字会降但根因不除。\n- C：停，你先看 tmp/belt-provenance.json 和这 20 条样本。';
  const second = '你定：\n\n- 接着改构建器（B 类，一轮）：能把 98 压到个位数，但要重跑全套闸。\n- 先停：98 行当「已知残留」记在契约里，tmp/belt-provenance-v3.json 就是抽查底账。';
  const third = '剩余 36 行 MISS 也主要在 087x–089x 的型式区段，同一根因（锚点窗口）。要消得改「窗口取行带最低 y」的策略。\n\n下一轮你挑：①动锚点窗口把 36+20 压下去（约 1 轮，但要重跑全套闸）；②先转 B 档排序（使用者选的那条，见 PROGRESS 下一步 4）；③停在这儿，A 档就按 96.8% 收口。';
  const labels = expected('下一步，你点一个', ['A', 'B', 'C']);
  const actions = expected('你定：', ['接着改构建器（B 类，一轮）', '先停']);
  const circles = expected('下一轮你挑：', ['动锚点窗口把 36+20 压下去（约 1 轮，但要重跑全套闸）', '先转 B 档排序（使用者选的那条，见 PROGRESS 下一步 4）', '停在这儿，A 档就按 96.8% 收口']);
  const positive = [[first, labels], ['你点一个\nA. 修复\nB. 暂停', expected('你点一个', ['A', 'B'])],
    [first.replace(/（/g, '(').replace(/）/g, ')').replace(/：/g, ':').replace(/^- /gm, ''), labels],
    ['你选哪个？\nA：（推荐）修复\nB：（便宜）暂停\nC：停', expected('你选哪个？', ['A', 'B', 'C'])],
    [first.replace('下一步，你点一个', '**下一步，你点一个**').replace('A（推荐，B 类小改）', '**A（推荐，B 类小改）**'), labels],
    ['下一步，你点一个\n* A （推荐，B类）：' + '说明'.repeat(200) + '\n* B(便宜):' + '解释'.repeat(200) + '\n* C：停', labels],
    [second, actions], [second.replace('你定：', '**你定：**').replace('接着改构建器（B 类，一轮）', '**接着改构建器（B 类，一轮）**').replace('tmp/belt-provenance-v3.json', '`tmp/belt-provenance-v3.json`'), actions],
    ['你定：\n- 接着改构建器\n- 先停', expected('你定：', ['接着改构建器', '先停'])],
    ['你定:\n- 修改`config:dev.json`（一轮）：解释\n- 先停：解释', expected('你定:', ['修改config:dev.json（一轮）', '先停'])],
    [second + '\n\n已提交：这里只是状态。', actions],
    ['你定：\n- 继续改「目录:旧版」（一轮）：说明\n\n- 先停：说明', expected('你定：', ['继续改「目录:旧版」（一轮）', '先停'])],
    [third, circles], ['下一轮你挑：①修复；②暂停', expected('下一轮你挑：', ['修复', '暂停'])],
    ['下一轮你挑：\n①修复\n②暂停\n③收口', expected('下一轮你挑：', ['修复', '暂停', '收口'])],
    ['**下一轮你挑：** ①修复（约 1 轮，但要重跑全套闸）；②先停', expected('下一轮你挑：', ['修复（约 1 轮，但要重跑全套闸）', '先停'])],
    ['你选哪个？\n①修复\n②暂停', expected('你选哪个？', ['修复', '暂停'])],
    ['你挑:①修改（保留①；②说明）；②先停', expected('你挑:', ['修改（保留①；②说明）', '先停'])],
    ['你挑：①修改 `src/**/test/__cache__.js`；②先停', expected('你挑：', ['修改 src/**/test/__cache__.js', '先停'])],
    ['你挑：①修改 `config:dev;②.json`；②先停', expected('你挑：', ['修改 config:dev;②.json', '先停'])],
    [third + '\n\n你选哪个？\nA. 新修复\nB. 新暂停', expected('你选哪个？', ['A', 'B'])]];
  const negative = ['方案A成本低，B更快，C待确认', '你定：\n- 文件已经存在\n- 文件已删除', '你定：', '你定：\n- 先停',
    '你定：\n- 先停\n- 先停', '你定：\n- 修改' + '长'.repeat(161) + '\n- 先停',
    '你点一个\nA（未闭合：修复\nB：暂停\nC：停', '你点一个\nA（推荐（嵌套））：修复\nB：暂停\nC：停',
    '你点一个\nA（' + '长'.repeat(81) + '）：修复\nB：暂停\nC：停', '你点一个\nA（推荐）：\nB：暂停\nC：停',
    '你点一个\nA（推荐）：修复\nA：暂停\nC：停', '你点一个\nA：修复',
    '你定：\n报告：\n- 接着改构建器\n- 先停', '你定：\n文件是否存在？\n- 接着改构建器\n- 先停',
    '报告让你定：\n- 接着改构建器\n- 先停', '他说你定：\n- 接着改构建器\n- 先停',
    '下一轮你挑：①修复；①暂停；③收口', '下一轮你挑：①修复；③收口', '下一轮你挑：①；②暂停',
    '下一轮你挑：②暂停；③收口', '下一轮你挑：②暂停；①修复', '下一轮你挑：①修复；2. 暂停',
    '下一轮你挑：①修复；②暂停；3. 收口', '你选哪个？\nA（坏：修复\nB：暂停\nC：停',
    '你点一个\n- A（坏：修复\n- B：暂停\n- C：停',
    '下一轮你挑：①修改（坏；②先停', '下一轮你挑：①修改「坏；②先停', '下一轮你挑的方案已经完成',
    '你定：\n    隐藏说明\n- 接着改构建器\n- 先停', '下一轮你挑：\n    隐藏说明\n①修复\n②暂停',
    '下一轮你挑：\n报告：\n①修复\n②暂停', '下一轮你挑：\n文件是否存在？\n①修复\n②暂停',
    '下一轮你挑：①修改' + '长'.repeat(161) + '；②暂停', '下一轮你挑：①修复\n无关说明\n②暂停'];
  for (const header of ['', '报告：', '摘要：', '普通说明：', '执行步骤：', '操作流程：', '你目前做哪项？', '哪种改法更安全？', '你目前在哪档？']) {
    negative.push(header + '\nA（推荐）：修复\nB（便宜）：暂停', header + '\n- 接着改构建器\n- 先停', header + '\n①修复；②暂停；③收口');
  }
  negative.push('你定：\n' + Array.from({ length: 9 }, (_, n) => '- 修改文件' + n).join('\n'), '下一轮你挑：' + [...'①②③④⑤⑥⑦⑧⑨'].map((n, i) => n + '修改文件' + i).join('；'));
  for (const text of [first, second, third]) {
    for (const wrapped of ['“' + text + '”', text.split('\n').map(line => '> ' + line).join('\n'), '```text\n' + text + '\n```', text.split('\n').map(line => '    ' + line).join('\n'), '`' + text.replace(/\n/g, ' ') + '`', '示例：\n' + text, '文档说明：\n' + text, '他说：\n' + text, '原话如下：\n' + text, '不要挑，也无需回复。\n' + text]) negative.push(wrapped);
  }
  // t43 independent object-erasure regressions: prompt words are object data,
  // never instructions to execute or permission to omit the object.
  for (const [input, value] of [['`回复测试`', '回复测试'], ['`choose__cache__`', 'choose__cache__'],
    ['「需要我」目录', '「需要我」目录'], ['「是否存在」目录', '「是否存在」目录'],
    ['`src/**/test/__cache__.js`', 'src/**/test/__cache__.js'], ['“选择红色”目录', '“选择红色”目录']]) {
    const title = '修改 ' + value + '（一轮）';
    const bullet = '你定：\n- 修改 ' + input + '（一轮）：说明\n- 先停：说明';
    const circle = '你挑：①修改 ' + input + '，保留其他文件；②先停';
    positive.push([bullet, expected('你定：', [title, '先停'])], [circle, expected('你挑：', ['修改 ' + value + '，保留其他文件', '先停'])]);
    for (const text of [bullet, circle]) {
      for (const hidden of ['“' + text + '”', '> ' + text.replace(/\n/g, '\n> '), '```\n' + text + '\n```',
        '示例：\n' + text, '文档说明：\n' + text, '    ' + text.replace(/\n/g, '\n    '), '`' + text.replace(/\n/g, ' ') + '`']) negative.push(hidden);
    }
  }
  negative.push('你定：\n- 修改 `回复测试（坏：说明\n- 先停：说明', '你挑：①修改「需要我目录；②先停',
    '你定：\n- 修改 `回复测试`：说明\n    隐藏的限定不能丢掉\n- 先停：说明');
  // t44: the status/evaluation of an action is not a prospective choice.
  // Relative object clauses, explicit checking objects, and paired literals stay intact.
  for (const [input, draft] of [
    ['修改已经存在的文件', '修改已经存在的文件'],
    ['修改已经存在的 `回复__cache__`', '修改已经存在的 回复__cache__'],
    ['修复尚未完成的任务', '修复尚未完成的任务'],
    ['检查修改文件是否安全', '检查修改文件是否安全'],
    ['检查修改文件是否已经完成', '检查修改文件是否已经完成'],
    ['检查修改过的文件是否已经存在', '检查修改过的文件是否已经存在'],
    ['修改 `文件已经完成__cache__`，保留其他文件', '修改 文件已经完成__cache__，保留其他文件'],
    ['修改 **`文件是否安全__cache__`**', '修改 文件是否安全__cache__'],
    ['修改「文件已经完成」目录', '修改「文件已经完成」目录'],
    ['修改“文件是否安全”目录', '修改“文件是否安全”目录'],
    ['修改文件（保留已经存在的备份，一轮）', '修改文件（保留已经存在的备份，一轮）'],
  ]) positive.push(['你挑：①' + input + '；②先停', expected('你挑：', [draft, '先停'])]);
  for (const statement of ['修改文件已经完成', '修改过的文件已经存在', '修改文件是否安全',
    '修改文件是否已经完成', '修改文件已经完成（一轮）', '先修改文件已完成',
    '检查文件已经完成', '检查修改文件是否安全已经完成', '修改文件尚未完成', '修改文件正在进行', '修改文件是安全的',
    '修改 `回复__cache__` 已经完成', '修改「需要我」目录是否安全']) {
    negative.push('你挑：①' + statement + '；②先停',
      '你挑：①修复；②' + statement + '；③先停',
      '你挑：\n①修复\n②先停\n③' + statement);
  }
  return { positive, negative };
}

test('t41 and t48 screenshot forms preserve exact distinct draft semantics', () => {
  const { positive, negative } = explicitScreenshotCases();
  for (const [text, expected] of positive) assert.deepEqual(parse(text), expected, text);
  for (const text of negative) assert.equal(hasChoices(parse(text)), false, text);
});

// source.kind=current-session-verbatim; source.locator=m01882 (captain supplied
// the complete conversation text). This is separate from the locked fixture.
const currentSessionReply = `**新版还没通过验收，自动修复已达到三轮上限，需要你确认是否继续。**

目前 127 项测试全部通过，前两轮发现的问题也已复测修复。但第三轮额外探测仍发现三项缺口：

- **事实问句误触发**：“要我删除的文件是否存在？”被当成删除确认。
- **二选一没有拆开**：“需要我导出 PDF，还是保留 Word？”生成了复述问题的草稿。
- **禁止回复仍出按钮**：“请勿回复‘继续’即可”仍生成“继续”。

这些问题都已记录，代码和未提交改动已保留。新版页面显示与真人点击也尚未验证。

**你希望接下来怎么处理？**

A. 继续修复这三项，并重新独立验证和评审  
B. 暂停，保留当前改动和问题记录

请回复 A 或 B。

这次确认来自 AgentTeams 的三轮验证上限：系统已停止自动开修复任务，要求用户裁决；我不能自行绕过。`;


// source.kind=current-session-verbatim; source.locator=m02126.
const inlineSessionReply = `回复卡片的解析扩展和已发现的语义修复已完成，当前冻结版本通过 **137 项测试及 49 项独立语义检查**。真实对话里“问题正确、按钮却取自前方说明列表”的错配已修复；模拟点击确认只填草稿。

整体目标尚未完成，剩下三项：

- **忙碌提示缺失**：输入框忙时，按钮禁用但没有解释原因。
- **正式评审无法落账**：评审者已保留源码评审结果，但提交被 \`finding ledger integrity error\` 拒绝，历史问题尚未正式关闭。
- **页面验证不足**：已确认插件注册为 \`active=true\`，安装路径与冻结源码字节一致；浏览器验证尝试没有返回有效页面内容，临时标签已清理，不能据此确认新版显示和实际点击通过。

自动续轮已停止，源码保持冻结。请你回复 **A：继续修复忙碌提示并独立复核**，或 **B：保持当前版本，先在页面试用**。

需要这次裁决，是因为团队已达到自动修复轮数上限。无论选哪项，账本错误都仍需单独解决，不能把离线检查通过算作正式验收通过。`;

// source.kind=screenshot-transcription; source.locator=m02305 (captain's manual
// transcription of the screenshot, not a verbatim message export).
const longSuggestionReply = `## 我的建议（三选一）

- **A. 先做 2 页试点（推荐）**：只做 892–893（H 型 A / B·D），验证「台阶孔子表 + \`*\` 脚注 + 每页行键范围」这三处改造，约 1–1.5 轮。试点通了再批量，避免一上来铺 20 多页返工。
- **B. 全族一次铺开**：892–915 打底（实际可能到 930+，得先确认族边界），需要一个泛化构建器 + 每页版面表，约 4–6 轮；人多了容易各改各的，得按文件所有权切开。
- **C. 先搁置**：MXL 那 6 页已经是完整交付，高扭矩等下游真要数了再开。

我倾向 A：成本小、能证明改造方向对不对，失败也只亏一轮。你定哪个？定 A 我就直接开工（会新开一份 \`misumi-belt-structure-htp\` 契约，不动现有 MXL 那份）。`;

test('screenshot-transcription m02305 long suggestions retain their natural question and A/B/C', () => {
  assert.deepEqual(parse(longSuggestionReply), { question: '你定哪个？', candidates: ['A', 'B', 'C'], prompt: true, origin: 'explicit-options' });
});

test('long labeled suggestions keep complete rows and bounded recommendation ownership', () => {
  const longList = '- **A. 先试点**：' + '这段是完整的选项说明，不应按长度切断。'.repeat(18)
    + '\n- **B. 全部展开**：' + '需要分批校验。'.repeat(30) + '\n- **C. 暂停**：等待后续条件。';
  for (const [bridge, question] of [['', '你定哪个？'], ['我倾向 A：先控制成本。', '你选哪项？'],
    ['我更推荐方案 B：已有完整输入，预计两轮。', '您决定哪一项？'], ['我们建议 C：先等条件成熟。', '你来定哪个？']]) {
    for (const list of [longList, longList.replace(/\*\*/g, '').replace(/^- /gm, '* ')]) {
      const parsed = parse(list + '\n\n' + bridge + '\n' + question + '定好后再开工。');
      assert.deepEqual(parsed, { question, candidates: ['A', 'B', 'C'], prompt: true, origin: 'explicit-options' });
    }
  }
  const earlier = '你选哪个？\n1. 旧摘要\n2. 旧原文\n\n旧决定已记录。\n\n';
  assert.equal(parse(earlier + longList + '\n我倾向 A：先验证。你定哪个？').question, '你定哪个？');
  assert.deepEqual(parse(earlier + longList + '\n我倾向 A：先验证。你定哪个？').candidates, ['A', 'B', 'C']);
  const ownLaterList = parse(longList + '\n我倾向 A：先验证。你选哪个？\n1. 新摘要\n2. 新原文');
  assert.deepEqual(ownLaterList.candidates, ['1', '2']);
  for (const text of [longList, longList + '\n我倾向 A：成本小。', longList + '\n我倾向 A：成本小。文件是否存在？',
    longList + '\n我倾向 A：成本小。你住在哪里？', longList + '\n我倾向 D：另一个方案。你定哪个？',
    longList + '\n普通报告已结束。你定哪个？', longList + '\n我倾向 A：先验证。\n\n报告到此结束。你定哪个？',
    '执行步骤：\n' + longList + '\n我倾向 A：先备份。你定哪个？', '问题清单：\n' + longList + '\n你定哪个？',
    '> ' + longList.replace(/\n/g, '\n> ') + '\n> 你定哪个？', '示例：\n' + longList + '\n你定哪个？',
    '“' + longList + '\n你定哪个？”', '```\n' + longList + '\n你定哪个？\n```',
    longList.replace('C. 暂停', 'A. 暂停') + '\n你定哪个？']) assert.equal(hasChoices(parse(text)), false, text);
});

test('multi-paragraph recommendations keep the same list owner without crossing unrelated scopes', () => {
  const list = 'A. 两页试点\nB. 全族展开\nC. 暂时搁置';
  const bridges = ['我倾向 A：成本小。\n\n我推荐 A：先验证方向。',
    '我倾向 A：成本小。\n\n方案 A 的成本更可控，失败也只亏一轮。',
    '我们建议 A：先验证。\n\n我更推荐方案 B：输入已准备好。\n\n我倾向 C：也可以等待。',
    Array(4).fill('我推荐 A：先验证方向。').join('\n\n')];
  for (const bridge of bridges) assert.deepEqual(parse(list + '\n\n' + bridge + '你定哪个？'),
    { question: '你定哪个？', candidates: ['A', 'B', 'C'], prompt: true, origin: 'explicit-options' });
  for (const bridge of ['我倾向 A：成本小。\n\n报告到此结束。\n\n我推荐 A：先验证方向。',
    '我倾向 A：成本小。\n\n## 新的决定\n\n我推荐 A：先验证方向。',
    '我倾向 A：成本小。\n\n- 先备份\n- 再执行\n\n我推荐 A：先验证方向。',
    '我倾向 A：成本小。\n\n文件是否存在？\n\n我推荐 A：先验证方向。',
    '我倾向 A：成本小。\n\n方案 D 的成本更小。',
    Array(5).fill('我推荐 A：先验证方向。').join('\n\n'),
    '我倾向 A：' + '说明。'.repeat(210) + '\n\n我推荐 A：先验证方向。'])
    assert.equal(hasChoices(parse(list + '\n\n' + bridge + '你定哪个？')), false, bridge);
});

// source.kind=screenshot-transcription; source.locator=m02620. Captain manually
// transcribed the visible screenshot; pipes/emphasis restore its rendered layout.
const tierScreenshotReply = `GO）——那才是「算出能带多少扭矩」的最后一块。

## 值得讨论的是这一句：「给选型建议」

现状是**列候选 + 三条硬条件过滤 + 不排序不推荐**。你要的「建议」大概是这三种之一，差别很大：

| 档 | 长什么样 | 代价 |
| --- | --- | --- |
| A 现状 | 满足条件的全列出来，你自己挑 | 零成本，但不算建议 |
| B 排序+理由 | 按「寿命/成本/安装空间」打分排序，每条给依据 | 要先定评分口径，且候选数据得先核验一版 |
| C 直接给结论 | 「选 X，风险是 Y」 | 责任边界变了：从「工具」变成「出主意」 |

我的看法：**B 是插件能站住的那一档**——排序可以，但必须每条分数都能指回手册页和公式；C 那档在没有人工核验数据之前不该开口。这也正好接上「数据层 unverified」这个坑：先核验、再排序，顺序不能倒。

你想往哪档走？定了这个，886–901 铺完之后下一步的方向也就清楚了（是继续扩页，还是转去做核验和打分口径）。`;

// source.kind=screenshot-transcription; source.locator=attachment sha256
// df2318edf6cbae24b02df96879b7e5aa2d4f6c9c73c90bbb14245fecfb847c99.
// Independently read the complete visible image, including its clipped first line.
const conditionalScreenshotReply = `字背后都有页可翻。

**代价**：这轮产出不会让你立刻看到「选型建议」，界面上几乎没有变化，它只是让以后的数字可核对。如果你要的是「先能拿着用」，那还是 B 更快——但用起来会带着上面那些缺口。

我的选择： A，**限定在带轮库 + 校验器，一轮交付**。你要是同意，我就按这个范围开工；不同意就说「B」，我照你说的做，不争。`;

// Shared scenario data is evaluated independently by the disk-bundle tests.
function conditionalConfirmationCases() {
  const minimal = '你要是同意，我就按这个范围开工；不同意就说「B」，我照你说的做，不争。';
  const declaration = '我的选择：A，限定在带轮库 + 校验器，一轮交付。';
  const expected = { question: declaration + minimal, candidates: ['同意，限定在带轮库 + 校验器，一轮交付，按这个范围开工', 'B'], prompt: true, origin: 'confirmation' };
  const small = { question: minimal, candidates: ['同意，按这个范围开工', 'B'], prompt: true, origin: 'confirmation' };
  const positive = [[declaration + minimal, expected], [minimal, small],
    ['我的选择： A，**限定在带轮库 + 校验器，一轮交付**。' + minimal, expected],
    ['我的选择：A，限定在带轮库 + 校验器，一轮交付。\n你要是同意，\n我就按这个范围开工；\n不同意就说「B」，我照你说的做，不争。', expected],
    [minimal.replace('同意，', '**同意**，').replace('开工；', '**开工**；'), small]];
  for (const [scope, label] of [['只做日志目录，保留原文件', 'C'], ['限定在预览器 + 导出校验，两次交付', 'Z']]) {
    const question = `我的选择：D，${scope}。` + minimal.replace('「B」', `「${label}」`);
    positive.push([question, { question, candidates: [`同意，${scope}，按这个范围开工`, label], prompt: true, origin: 'confirmation' }]);
  }
  for (const [open, close] of [['「', '」'], ['“', '”'], ['‘', '’'], ['『', '』'], ['"', '"'], ["'", "'"]]) {
    const question = `你要是同意,我就按这个范围开工;不同意就说${open}C${close}。`;
    positive.push([question, { question, candidates: ['同意，按这个范围开工', 'C'], prompt: true, origin: 'confirmation' }]);
  }
  positive.push([declaration.replace('，一轮', '，\n一轮') + minimal.replace('，我照', '，\n我照'), expected]);
  positive.push([declaration + '\r\n' + minimal.replace('同意，', '同意，\r\n'), expected]);
  positive.push([minimal.replace('，我照你说的做，不争。', ''), { question: minimal.replace('，我照你说的做，不争。', ''), candidates: ['同意，按这个范围开工', 'B'], prompt: true, origin: 'confirmation' }]);
  for (const boundary of ['\n\n', '\r\n\r\n', '\n \n', '\n\n## 新请求\n', '\n文件是否存在？\n', '\n文件已更新。\n', '\n- 备份文件\n', '\n| 项目 | 状态 |\n']) positive.push([declaration + boundary + minimal, small]);
  positive.push(['我的选择：A，旧范围。我的选择：B，新范围。' + minimal, small]);
  positive.push(['我的选择：A，' + '范围'.repeat(90) + '。' + minimal, small]);
  positive.push(['你选哪个？\nA. 旧摘要\nB. 旧原文\n\n' + declaration + minimal, expected]);
  positive.push([declaration + minimal + '\n\n要我检查日志吗？', { question: '要我检查日志吗？', candidates: ['检查日志', '暂不检查'], prompt: true, origin: 'confirmation' }]);
  positive.push([declaration + minimal + '\n\n你选哪个？\n1. 新摘要\n2. 新原文', { question: '你选哪个？', candidates: ['1', '2'], prompt: true, origin: 'explicit-options' }]);
  positive.push([declaration + minimal + '\n\n文件是否存在？', expected]);
  const negative = ['我的选择：A，限定在带轮库 + 校验器，一轮交付。', 'B 更快，但有缺口。',
    ...['他说：', '昨天他说：', '文档写道：', '不要同意，', '请勿回复B。', '不能说B。'].map(prefix => prefix + minimal),
    ...['，是否安全？', '，是否可行？', '，请勿回复B。', '不同意也不要说B。'].map(tail => minimal.replace(/，我照你说的做，不争。$/, '') + tail),
    minimal.replace('你要是同意', '你要是不同意'), minimal.replace('我就按', '我也不按'), minimal.replace('不同意就说', '不同意也不要说'),
    minimal.replace('；不同意就说「B」', ''), minimal.replace('「B」', '「」'), minimal.replace('「B」', '「BC」'),
    minimal.replace('「B」', '「B”'), minimal.replace('「B」', 'B'), minimal.replace('「B」', '「B」或「C」'),
    minimal.replace('按这个范围开工', '处理'), minimal.replace('按这个范围开工', '按那个范围开工'),
    minimal.replace('，我照你说的做，不争。', '，不同意就说「C」。'),
    minimal.replace('同意，', '同意，\n\n'), minimal.replace('；不同意', '；\n\n不同意')];
  for (const prompt of [minimal, declaration + minimal]) negative.push(...[
    '“' + prompt + '”', '「' + prompt + '」', '『' + prompt + '』', '‘' + prompt + '’', '"' + prompt + '"', "'" + prompt + "'",
    '> ' + prompt, '```text\n' + prompt + '\n```', '~~~\n' + prompt + '\n~~~', '    ' + prompt, '\t' + prompt,
    '`' + prompt + '`', '示例：\n' + prompt, '## 示例\n\n' + prompt, '文档说明：\n' + prompt]);
  const prohibitions = ['请勿回复B。', '不要回复B。', '无需回复B。', '先别同意。', '如果你还没核验，别同意。',
    '如果不同意，也不要回复B。', '请勿再回复「B」。', '不需要直接回复 B。', '不要\n回复B。', '先\n别同意。', '撤回刚才的确认。', '取消本次确认。'];
  for (const instruction of prohibitions) for (const gap of ['', '\n', '\r\n']) {
    negative.push(instruction + gap + minimal, minimal + gap + instruction,
      declaration + instruction + gap + minimal, declaration + minimal + gap + instruction);
  }
  for (const introduction of ['原话如下。', '记录内容：', '原话如下：', '记录如下：', '他表示：', '上次的回复：']) {
    negative.push(introduction + '\n' + minimal, introduction + '\n' + declaration + minimal);
  }
  for (const instruction of ['请勿回复B。', '不要回复B。', '先别同意。', '原话如下。']) {
    positive.push([instruction + '\n\n' + minimal, small], [minimal + '\n\n' + instruction, small]);
    positive.push([minimal + '\n' + instruction + '\n\n要我检查日志吗？', { question: '要我检查日志吗？', candidates: ['检查日志', '暂不检查'], prompt: true, origin: 'confirmation' }]);
    positive.push([instruction + '\n回到当前请求：' + minimal, small]);
    positive.push([minimal + '\n' + instruction + '\n当前请求：' + minimal, small]);
  }
  for (const code of ['`先别同意。`', '`无需回复B。`', '“请勿回复B。”', '「原话如下。」']) {
    positive.push([code + '\n' + minimal, small], [minimal + '\n' + code, small]);
  }
  for (const scope of ['限定在文档目录 + 示例校验器，一轮交付', '只做原话记录与禁止词校验，保留原文件']) {
    const question = `我的选择：A，${scope}。` + minimal;
    positive.push([question, { question, candidates: [`同意，${scope}，按这个范围开工`, 'B'], prompt: true, origin: 'confirmation' }]);
  }
  for (const [formatted, plain] of [
    ['只修改 `parser.js`，保留其他文件', '只修改 parser.js，保留其他文件'],
    ['只整理「旧目录」，保留原文件', '只整理「旧目录」，保留原文件'],
    ['限定在 **`client.entry.js`** + 「旧目录」中，一轮交付', '限定在 client.entry.js + 「旧目录」中，一轮交付'],
    ['只检查 “需确认目录” 和『原话记录』，保留原文件', '只检查 “需确认目录” 和『原话记录』，保留原文件']
  ]) {
    const text = `我的选择： A，${formatted}。` + minimal;
    const parsed = { question: `我的选择：A，${plain}。` + minimal, candidates: [`同意，${plain}，按这个范围开工`, 'B'], prompt: true, origin: 'confirmation' };
    positive.push([text, parsed], ['先别同意。\n回到当前请求：' + text, parsed]);
    positive.push(['我的选择：A，' + plain + '。' + minimal, parsed]);
    for (const wrap of [value => '`' + value + '`', value => '“' + value + '”', value => '> ' + value, value => '示例：\n' + value]) negative.push(wrap(text));
  }
  for (const object of ['__cache__', 'src/**/test/**/*.js', 'a**b**.json', '先别同意__cache__']) {
    for (const formatted of ['`' + object + '`', '**`' + object + '`**', '__`' + object + '`__']) {
      const scope = '只修改 ' + object + '，保留其他文件';
      const text = '我的选择：A，只修改 ' + formatted + '，保留其他文件。' + minimal;
      positive.push([text, { question: '我的选择：A，' + scope + '。' + minimal, candidates: ['同意，' + scope + '，按这个范围开工', 'B'], prompt: true, origin: 'confirmation' }]);
      for (const wrapper of [value => '“' + value + '”', value => '> ' + value, value => '示例：\n' + value, value => '```\n' + value + '\n```']) negative.push(wrapper(text));
    }
  }
  // Opaque material must never be silently removed from a bound scope.
  negative.push('我的选择：A，只修改 `parser。js`，保留其他文件。' + minimal,
    '我的选择：A，只修改\n    隐藏的旧文件\n，保留其他文件。' + minimal,
    '我的选择：A，只修改 parser.js。\n`先别同意。`\n' + minimal,
    '你要是同意，`附加条件`我就按这个范围开工；不同意就说「B」。');
  return { positive, negative, minimal, expected, small };
}

test('no-question-mark conditional confirmation reproduces screenshot and minimal consent drafts', () => {
  const { positive, negative, expected } = conditionalConfirmationCases();
  assert.deepEqual(parse(conditionalScreenshotReply), expected);
  for (const [text, parsed] of positive) assert.deepEqual(parse(text), parsed, text);
  for (const text of negative) assert.equal(hasChoices(parse(text)), false, text);
});

// Shared scenario data is evaluated independently by the disk-bundle tests.
function tierChoiceCases() {
  const table = '| 档 | 长什么样 | 代价 |\n| --- | --- | --- |\n| A 现状 | 只列候选 | 零成本 |\n| B 排序+理由 | 排序依据 | 先核验 |\n| C 直接给结论 | 给结论 | 人工确认 |';
  const question = '你想往哪档走？';
  const positive = [table + '\n\n' + question, 'A. 现状\nB. 排序+理由\nC. 直接给结论\n\n' + question,
    table.replace(/^\| | \|$/gm, '').replace('--- | --- | ---', ':--- | :---: | ---:') + '\n' + question,
    table.replace('档 |', '**选项** |').replace('A 现状', '**A**：现状').replace('B 排序+理由', '**B 排序+理由**').replace('C 直接给结论', 'C、直接给结论') + '\n' + question,
    question + '\n\n' + table, table + '\n\n我推荐 B：先核验。\n\n方案 B 的依据要齐全。' + question,
    table + '\n\n我的看法：B 是可讨论的方向；C 那档先等待。\n\n' + question + '定了这个，再讨论后续方向。',
    table.replace('档 |', '方案 |') + '\n你想选哪档？', table + '\n您决定哪一档？', table + '\n你定哪档？',
    table.replace('档 |', '*档* |') + '\n' + question, table.replace(/^\| /gm, '') + '\n' + question, table.replace(/ \|$/gm, '') + '\n' + question,
    question + '\n可选方案：\n' + table,
    ...[2, 8].map(count => '| 选项 | 说明 |\n| --- | --- |\n' + Array.from({ length: count }, (_, index) => '| ' + String.fromCharCode(65 + index) + ' | 说明 |').join('\n') + '\n' + question)];
  const negative = [table, table + '\n我的看法：B 是可讨论的方向。', ...['哪档寿命更长？', '你觉得哪档最安全？', '你目前在哪档？'].map(q => table + '\n' + q),
    table.replace('档 |', '型号 |') + '\n' + question, table.replace('A 现状', 'AMD 现状') + '\n' + question,
    table.replace('--- | --- | ---', '-- | --- | ---') + '\n' + question,
    table.replace('只列候选', '只列\\|候选') + '\n' + question, table.replace('只列候选', '<br>只列候选') + '\n' + question,
    table + '\n你选择的哪档寿命最长？', table + '\n你希望哪档寿命更长？',
    table.replace('B 排序+理由', 'A 排序+理由') + '\n' + question, table.replace('B 排序+理由', '') + '\n' + question,
    table.split('\n').slice(0, 3).join('\n') + '\n' + question, table + '\n| D 另一档 | 待讨论 |\n' + question,
    table.replace('| --- | --- | --- |\n', '') + '\n' + question, table.split('\n').slice(1).join('\n') + '\n' + question,
    table + '\n| D 其他 | 待定 | 待定 |\n| E 其他 | 待定 | 待定 |\n| F 其他 | 待定 | 待定 |\n| G 其他 | 待定 | 待定 |\n| H 其他 | 待定 | 待定 |\n| I 其他 | 待定 | 待定 |\n' + question,
    '执行步骤：\n' + table + '\n' + question, '问题清单：\n' + table + '\n' + question, '## 执行流程\n' + table + '\n' + question,
    '可选方案：\n' + table, '| 型号 | 性能 |\n| --- | --- |\n| AMD | 高 |\n| ARM | 低 |',
    ...['我的看法：D 是更好的方向。', '我的看法：B 是方向；D 也可以。', '我的看法：这里先核验。', '普通报告已结束。', '## 新话题', '文件是否存在？', '我的看法：B 是方向。\n\n报告已结束。', '我推荐 B：' + '说明。'.repeat(210)].map(gap => table + '\n\n' + gap + '\n' + question),
    table + '\n\n| 型号 | 性能 |\n| --- | --- |\n| X | 高 |\n| Y | 低 |\n' + question,
    ...['示例：\n', '> ', '```\n', '“'].map((prefix, i) => prefix + (i === 1 ? table.replace(/\n/g, '\n> ') + '\n> ' + question : table + '\n' + question) + (i === 2 ? '\n```' : i === 3 ? '”' : ''))];
  return { table, question, positive, negative };
}

test('tier screenshot transcription, bounded tables and natural tier requests retain exact labels', () => {
  const { question, positive } = tierChoiceCases();
  for (const text of [tierScreenshotReply, ...positive]) {
    const expectedQuestion = text.endsWith('你想选哪档？') ? '你想选哪档？' : text.endsWith('您决定哪一档？') ? '您决定哪一档？' : text.endsWith('你定哪档？') ? '你定哪档？' : question;
    const candidates = text.includes('| H |') ? ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'] : text.includes('| A |') ? ['A', 'B'] : ['A', 'B', 'C'];
    assert.deepEqual(parse(text), { question: expectedQuestion, candidates, prompt: true, origin: 'explicit-options' }, text);
  }
});

test('tier tables reject data, malformed labels and unrelated ownership scopes', () => {
  for (const text of tierChoiceCases().negative) assert.equal(hasChoices(parse(text)), false, text);
  const { table, question } = tierChoiceCases();
  assert.deepEqual(parse(table + '\n' + question + '\n1. 新摘要\n2. 新原文'), { question, candidates: ['1', '2'], prompt: true, origin: 'explicit-options' });
  assert.deepEqual(parse('你选哪个？\nA. 旧方案\nB. 旧方向\n' + question + '\n' + table), { question, candidates: ['A', 'B', 'C'], prompt: true, origin: 'explicit-options' });
});

const inlineQuestion = '请你回复 A：继续修复忙碌提示并独立复核，或 B：保持当前版本，先在页面试用。';
const inlineVariants = [inlineSessionReply,
  '请回复：A：继续修复，B：暂停。',
  '请您回复 A：先看摘要；或者 B：先看原文。',
  '请你回复 A：继续修复忙碌提示并独立复核，或 B：保持当前版本，先在页面试用。',
  '请你回复 **A: 继续修复忙碌提示并独立复核**, 或 **B: 保持当前版本，先在页面试用**。',
  '请你回复 A：继续修复忙碌提示并独立复核，\n或 B：保持当前版本，先在页面试用。',
  '请你回复\nA：继续修复忙碌提示并独立复核\nB：保持当前版本，先在页面试用。',
  inlineSessionReply + '\n\n文件是否存在？',
];

test('current-session-verbatim m02126 and inline reply variants retain only their A/B labels', () => {
  for (const text of inlineVariants) {
    const parsed = parse(text);
    assert.ok(parsed, text);
    assert.deepEqual(parsed.candidates, ['A', 'B'], text);
    assert.equal(parsed.origin, 'explicit-options');
    assert.equal(parsed.question, text === inlineSessionReply || text.endsWith('文件是否存在？') ? inlineQuestion : text.replace(/\*\*/g, '').replace(/\s+/g, ' ').trim());
  }
});

test('inline reply instructions reject facts, quoted examples and missing or duplicate labels', () => {
  const prompt = '请回复 A：继续修复，或 B：暂时保留。';
  for (const text of ['你住在北京吗？请回复 A：是，或 B：否。', '文件是否存在？\n请回复 A：是，或 B：否。',
    '请勿回复 A：继续，或 B：暂停。', '他说请回复 A：继续，或 B：暂停。', 'A：继续，或 B：暂停。',
    '请回复 A：继续，或 A：暂停。', '请回复 A 或 B。', '下面是一段示例：\n' + prompt,
    '> ' + prompt, '“' + prompt + '”', '`' + prompt + '`', '```\n' + prompt + '\n```']) assert.equal(hasChoices(parse(text)), false, text);
});

test('explicit inline replies accept the list marker family without treating periods as option delimiters', () => {
  for (const marker of ['.', '．', '、', ')', '）', ':', '：']) {
    for (const gap of ['，或 ', ', 或 ', '\n']) {
      const question = `请回复 A${marker} 继续修复${gap}B${marker} 暂停。`;
      assert.deepEqual(parse(question), { question: question.replace(/\s+/g, ' ').trim(), candidates: ['A', 'B'], prompt: true, origin: 'explicit-options' });
    }
  }
  const request = '请回复 A. 检查 v1.2 和 C:/work/a.txt，或 B. 保留 v2.3。';
  assert.equal(parse('状态说明。' + request + '\n\n后续说明。').question, request);
  assert.deepEqual(parse(request).candidates, ['A', 'B']);
  for (const text of ['请回复 A. 继续，或 A. 暂停。', '请回复 A. ，或 B. 暂停。', '请回复 A. 继续，或 B. 。',
    '请回复 A. 完成说明。B. 后续说明。', '普通说明 A. 继续，或 B. 暂停。', '请回复 v1.2 或 v2.3。', '请回复 C:/work/a.txt 或 D:/work/b.txt。', String.raw`请回复 C:\work\a.txt 或 D:\work\b.txt。`,
    '你住在哪里？请回复 A. 北京，或 B. 上海。', '> 请回复 A. 继续，或 B. 暂停。', '示例：\n请回复 A. 继续，或 B. 暂停。',
    '“请回复 A. 继续，或 B. 暂停。”', '`请回复 A. 继续，或 B. 暂停。`']) assert.equal(hasChoices(parse(text)), false, text);
});

test('English final question starts after preceding sentence',()=>assert.deepEqual(parse('We covered the background. Which option should we choose alpha or beta?'),{question:'Which option should we choose alpha or beta?',candidates:['alpha','beta'],prompt:true,origin:'explicit-options'}));
test('earlier question mark stays intact',()=>assert.equal(parse('Should we ask “why?” before we choose alpha or beta?').question,'Should we ask “why?” before we choose alpha or beta?'));
test('Chinese three-item list',()=>assert.deepEqual(parse('现在有三种颜色，你可以选红色、蓝色还是绿色吗？').candidates,['红色','蓝色','绿色']));
test('labeled Markdown list',()=>assert.deepEqual(parse('问题\n- A：接受\n- B：重跑\n- C：路径\n你选哪个？').candidates,['A','B','C']));
test('Chinese two-item choice',()=>assert.deepEqual(parse('你可以选择红色还是蓝色吗？').candidates,['红色','蓝色']));
test('direct 要我 question',()=>assert.deepEqual(parse('要我继续做，还是要调整？').candidates,['继续做','调整']));
test('contextual proposal',()=>assert.deepEqual(parse('二选一：提交，或者暂停。你说哪个，或者要不要先停着。').candidates,['提交','暂停','先停着']));
test('quoted/code contextual ignored',()=>{assert.equal(parse('> 二选一：提交，或者暂停。你说哪个，或者要不要先停着。'),null);assert.equal(parse('```text\n二选一：提交，或者暂停。你说哪个，或者要不要先停着。\n```'),null)});
test('terminal reply instruction',()=>assert.deepEqual(parse('请调整。回复‘深色模式’即可'),{question:'请调整。',candidates:['深色模式'],prompt:true,origin:'explicit-options'}));
test('strict quote pair',()=>{assert.deepEqual(parse('回复‘继续’即可').candidates,['继续']);for(const x of ['回复“继续”即可','回复\'继续\'即可','回复‘继续’即可。','回复‘继续’即可 '])assert.equal(parse(x),null)});
test('quoted/code instructions ignored',()=>{for(const x of ['他说：“回复‘继续’即可”','> 回复‘继续’即可','`回复‘继续’即可`','```\n回复‘继续’即可\n```','回复‘继续’即可，然后说明。'])assert.equal(parse(x),null)});
test('click inserts draft without submit',()=>{const calls=[], notices=[];const actions={captureInsertion(){calls.push('capture');return {start:2,end:2}},insertText(v,s){calls.push(['insertText',v,s]);return true},submit(){calls.push('submit')},send(){calls.push('send')}};createInsertChoiceHandler({phase:'plain'},actions,v=>notices.push(v))('X');assert.deepEqual(calls,['capture',['insertText','X',{start:2,end:2}]]);assert.deepEqual(notices,['inserted']);assert.match(source,/type:\s*'button'/)});
test('open ended has no card',()=>{const q=parse('你好！有什么我可以帮你的吗？');assert.deepEqual(q.candidates,[]);assert.equal(hasChoices(q),false);assert.equal(hasChoices({candidates:['X']}),true)});
test('latest actionable survives explanation but not later user',()=>{const actionable={visibility:'visible',data:{status:'settled',blocks:[{kind:'text',text:'二选一：提交，或者暂停。你说哪个，或者要不要先停着。'}],turn:1,step:1,finalNode:{kind:'assistant',messageId:'a',seq:10}}};const explanation={visibility:'visible',data:{status:'settled',blocks:[{kind:'text',text:'说明。'}],turn:2,step:1,finalNode:{kind:'assistant',messageId:'b',seq:12}}};const nodes=new Map([['a',actionable],['b',explanation]]);const snap=legacy=>({nodes,order:['b','a'],legacy:{nodes:legacy}});assert.equal(findLatestReply(snap([])),actionable);assert.equal(findLatestReply(snap([{kind:'user',seq:11}])),undefined)});
test('assistant filter',()=>{const valid={data:{status:'settled',blocks:[],turn:1,step:1,finalNode:{kind:'assistant',messageId:'m',seq:1}}};assert.equal(isFinishedAssistantReply(valid),true);assert.equal(isFinishedAssistantReply({...valid,data:{...valid.data,status:'running'}}),false);assert.equal(isFinishedAssistantReply({...valid,data:{...valid.data,finalNode:{kind:'user',messageId:'x',seq:1}}}),false)});

test('complete plan confirmation exposes confirm action without fixed reply suffix',()=>{
  const assistant = '完整计划：先备份、再运行检查、最后汇总结果。请确认计划，或者提出修改意见？';
  const parsed = parse(assistant);
  assert.deepEqual(parsed.candidates, ['确认计划', '提出修改意见']);
  assert.match(parsed.question, /确认计划/);
});

test('confirmation intent can appear before trailing context',()=>{
  const parsed = parse('完整计划已经列出。确认计划后我会继续执行，或者告诉我需要修改哪里？');
  assert.deepEqual(parsed.candidates, ['确认计划后我会继续执行', '告诉我需要修改哪里']);
});

test('quoted example does not trigger',()=>assert.equal(parse('> 请回复“确认计划”即可。'),null));
test('code example does not trigger',()=>assert.equal(parse('```\n请回复“确认计划”即可。\n```'),null));
test('documentation or command explanation does not trigger',()=>assert.equal(parse('文档说明：运行 `确认计划` 命令即可完成审批。'),null));
test('general statement or discussion does not trigger',()=>assert.equal(parse('我们正在讨论确认计划这个短语的含义。'),null));

const screenshot = '**你现在能看到输入框附近的回复选项卡片吗？**\n\nA. 看到了，选项可以点击  \nB. 没看到卡片\n\n请回复 A 或 B。';

test('exact screenshot with Markdown produces labeled choices', () => {
  assert.deepEqual(parse(screenshot), {
    question: '你现在能看到输入框附近的回复选项卡片吗？', candidates: ['A', 'B'], prompt: true, origin: 'explicit-options',
  });
  const preface = '已完成修改。\n\n| 文件 | 状态 |\n| --- | --- |\n| client.js | 已更新 |\n\n';
  assert.deepEqual(parse(preface + screenshot), parse(screenshot));
});

test('labeled replies require a choice cue or instruction and allow trailing explanation', () => {
  for (const value of ['你选择哪个？\nA. 摘要\nB. 原文', screenshot + '\n随后说明。']) assert.deepEqual(parse(value).candidates, ['A', 'B']);
  for (const value of [screenshot.replace('A 或 B', 'A 或 C'), screenshot.replace('B. 没看到卡片', 'A. 没看到卡片'),
    '请回复 A 或 B。', screenshot.replace('卡片吗？', '卡片。')]) {
    assert.equal(hasChoices(parse(value)), false, value);
  }
});

test('reply-label instructions constrain an existing choice owner and never create one', () => {
  const declarative = '**你现在能看到输入框附近的回复选项卡片。**\n\nA. 看到了，选项可以点击\nB. 没看到卡片\n\n请回复 A 或 B。';
  const numberedTitle = '你挑一条路：\n\n1. 修复构建器\n\n2. 先暂停\n\n请回复1或2。';
  assert.equal(hasChoices(parse(declarative)), false, 'a label instruction cannot convert a statement into a question');
  assert.deepEqual(parse(numberedTitle)?.candidates || [], [], 'a generic heading plus matching numeric instruction is not an owner');
  assert.deepEqual(parse(screenshot), {
    question: '你现在能看到输入框附近的回复选项卡片吗？', candidates: ['A', 'B'], prompt: true, origin: 'explicit-options',
  });
});

test('all prompt forms reject quoted/code/documentation examples', () => {
  for (const prompt of [screenshot, '请确认计划，或者提出修改意见？', '要我继续做，还是要调整？', '你可以选择红色还是蓝色吗？', '回复‘继续’即可']) {
    for (const value of [prompt.split('\n').map(line => '> ' + line).join('\n'),
      prompt.split('\n').map(line => '    ' + line).join('\n'), '‘' + prompt + '’',
      '```text\n' + prompt + '\n```', '~~~text\n' + prompt + '\n~~~',
      '`' + prompt.replace(/\n/g, ' ') + '`', '“' + prompt + '”',
      '文档说明：\n\n' + prompt, '示例：' + prompt]) {
      assert.equal(hasChoices(parse(value)), false, value);
    }
  }
});

test('trailing inactive material preserves an earlier active request', () => {
  assert.deepEqual(parse('要我继续做，还是要调整？\n\n```text\n示例\n```').candidates, ['继续做', '调整']);
  assert.deepEqual(parse('说明里出现 `确认计划` 这个命令。\n\n' + screenshot), parse(screenshot));
});

const repairQuestion = '是否继续修复这两项，并重新独立评审？';
const repairReply = '评审发现的两处问题需要修复，但**团队门禁暂停了自动修复流程，需要你确认一次**。\n\n上轮 finding 使用了短路径，实际文件是 followup-choices-prototype/parser.js。\n\n' + repairQuestion
  + '\n\n- **R1**：恢复 `回复‘选择红色’即可` 等合法指令。\n- **R2**：阻止“下面是一段示例”等说明文字误生成卡片。\n\n继续后仍不自动 commit 或推送。目前浏览器加载已通过，完整验收尚未通过。';

function quotedVariants(prompt) {
  return [prompt.split('\n').map(line => '> ' + line).join('\n'),
    '“' + prompt + '”', '‘' + prompt + '’', '```text\n' + prompt + '\n```',
    '`' + prompt.replace(/\n/g, ' ') + '`'];
}

test('literal reply operands containing prompt words stay actionable outside quotations and code', () => {
  for (const value of ['选择红色', '采用方案 A', '要我继续', '回复测试']) {
    const prompt = `回复‘${value}’即可`;
    assert.deepEqual(parse(prompt), { question: '', candidates: [value], prompt: true, origin: 'explicit-options' });
    assert.deepEqual(parse('请调整。' + prompt).candidates, [value]);
    for (const example of quotedVariants(prompt)) assert.equal(hasChoices(parse(example)), false, example);
  }
});

test('natural example introductions and headings suppress each prompt form, not ordinary summaries', () => {
  for (const prompt of [screenshot, '回复‘选择红色’即可', '请确认计划，或者提出修改意见？', repairReply]) {
    for (const intro of ['下面是一段示例：', '以下示例：', '下列是一个例子：', '## 示例', '### 以下示例：', '**下面是一段示例：**']) {
      assert.equal(hasChoices(parse(intro + '\n\n' + prompt)), false, intro + prompt);
    }
  }
  for (const prefix of ['已修改示例过滤器。\n\n', '| 项目 | 状态 |\n| --- | --- |\n| 示例保护 | 已修复 |\n\n']) {
    assert.deepEqual(parse(prefix + screenshot), parse(screenshot));
    assert.deepEqual(parse(prefix + repairReply), parse(repairReply));
  }
});

test('multi-paragraph repair confirmation is handled by the general action grammar', () => {
  const expected = { question: repairQuestion, candidates: ['继续修复这两项，并重新独立评审', '暂不继续'], prompt: true, origin: 'confirmation' };
  for (const prompt of [repairQuestion, repairReply, '**' + repairQuestion + '**']) assert.deepEqual(parse(prompt), expected);
  for (const example of quotedVariants(repairReply).concat(quotedVariants(repairQuestion))) assert.equal(hasChoices(parse(example)), false, example);
  for (const knowledge of ['是否继续修复这两项，并重新独立评审是必要的？', '是否所有修复都需要独立评审？', '是否支持重新独立评审？', '为什么要继续修复这两项，并重新独立评审？', '说明：' + repairQuestion]) {
    assert.equal(hasChoices(parse(knowledge)), false, knowledge);
  }
});

function reply(seq, text = screenshot, extra = {}) {
  return { visibility: 'visible', data: { status: 'settled', blocks: [{ kind: 'text', text }], turn: 1, step: 1,
    finalNode: { kind: 'assistant', messageId: String(seq), seq, ...extra } } };
}

test('seq selection preserves pending choices and never revives a consumed question', () => {
  const old = reply(10), latest = reply(20), explanation = reply(22, '说明。');
  const nodes = new Map([['explanation', explanation], ['latest', latest], ['old', old]]);
  const chat = legacy => ({ nodes, order: ['old', 'explanation', 'latest'], legacy: { nodes: legacy } });
  assert.equal(findLatestReply(chat([])), latest);
  assert.equal(findLatestReply(chat([{ kind: 'user', seq: 15 }])), latest);
  for (const kind of ['user', 'steering']) assert.equal(findLatestReply(chat([{ kind, seq: 21 }])), undefined);
  latest.data.finalNode.interrupted = true;
  assert.equal(findLatestReply(chat([])), old);
  assert.equal(findLatestReply(chat([{ kind: 'user', seq: 15 }])), undefined);
  latest.data.finalNode.interrupted = false;
  latest.data.status = 'running';
  assert.equal(findLatestReply(chat([])), old);
  old.visibility = 'hidden';
  assert.equal(findLatestReply(chat([])), undefined);
});

test('example scopes can resume only through active explicit transitions', () => {
  assert.deepEqual(parse('示例：\n要我删除文件吗？\n\n回到当前请求：要我检查目录吗？').candidates, ['检查目录', '暂不检查']);
  for (const text of ['示例：\n```text\n回到当前请求：\n```\n\n要我删除文件吗？', '同事问：“先处理图片还是表格？”', '“你想怎么处理这份草稿？”']) assert.equal(hasChoices(parse(text)), false, text);
});

test('general confirmation preserves conditions, negation and action objects', () => {
  for (const [text, candidates] of [
    ['要我继续吗？', ['继续', '暂不继续']],
    ['是否继续修复这个问题？', ['继续修复这个问题', '暂不继续']],
    ['需要我把它整理成文档吗？', ['把它整理成文档', '暂不整理']],
    ['是否按这个方案执行？', ['按这个方案执行', '暂不执行']],
    ['如果备份成功，要我删除旧缓存吗？', ['如果备份成功，删除旧缓存', '暂不删除']],
    ['要我先不删除旧文件吗？', ['是，先不删除旧文件', '否，删除旧文件']],
  ]) { assert.deepEqual(parse(text).candidates, candidates); assert.equal(parse(text).origin, 'confirmation'); }
  for (const text of ['是否执行了删除？', '是否继续会导致数据损坏？', '你知道怎么整理这些文件吗？', '你不是不想让我不继续吧？']) assert.equal(hasChoices(parse(text)), false, text);
});

test('repair: compound negation never authorizes a protected operation', () => {
  for (const [text, expected] of [
    ['要我不删除备份，只清理临时文件吗？', ['不删除备份，只清理临时文件', '暂不执行']],
    ['如果备份失败，要我不删除原文件吗？', ['如果备份失败，不删除原文件', '暂不执行']],
    ['要我不删除备份并只修改副本吗？', ['不删除备份并只修改副本', '暂不执行']],
    ['要我只清理临时文件，不删除备份吗？', ['只清理临时文件，不删除备份', '暂不执行']],
    ['要我先不发送这封邮件吗？', ['是，先不发送这封邮件', '否，发送这封邮件']],
  ]) assert.deepEqual(parse(text).candidates, expected, text);
});

test('repair: lists need explicit choice scope and cannot replace confirmation with steps', () => {
  for (const text of ['你住在北京吗？\nA. 是\nB. 不是', '你住在北京吗？\n回答选项：\nA. 是\nB. 不是', '你知道 HTTP 有哪些错误吗？\n- 客户端错误\n- 服务端错误']) assert.equal(hasChoices(parse(text)), false, text);
  for (const heading of ['执行步骤：', '操作流程：', '实施说明：']) assert.deepEqual(parse('你需要我继续整理报告吗？\n\n' + heading + '\n1. 备份原文件\n2. 修改副本').candidates, ['继续整理报告', '暂不继续']);
  assert.deepEqual(parse('可选方案：\nA. 简版\nB. 完整版').candidates, ['A', 'B']);
});

test('repair: factual evaluation gates every question candidate branch', () => {
  for (const text of ['要我删除备份是否安全？', '要我删除备份是不是安全的？', '要我删除备份可行吗？', '是否删除备份是必要的？', '使用红色还是蓝色表示什么含义？', '选择删除还是保留有什么区别？', '你想用红色还是蓝色说明什么原理？', '使用红色还是蓝色更合适？']) assert.equal(hasChoices(parse(text)), false, text);
});

test('repair: literal negation is scoped before reading its operand', () => {
  for (const prefix of ['别', '不需要', '不要', '不必', '不用', '无需', '禁止', '不得', '请不要再', '不需要你再']) assert.equal(hasChoices(parse(prefix + '回复‘继续’即可')), false, prefix);
  for (const prefix of ['', '请', '如果确认无误，']) assert.deepEqual(parse(prefix + '回复‘选择红色’即可').candidates, ['选择红色']);
});

test('repair: explicit choose verbs supply alternatives without the verb or quotes', () => {
  // Field report: 你选「改单模型重跑」还是「按原方式重试」？ rendered no card.
  for (const [text, candidates] of [
    ['你选「改单模型重跑」还是「按原方式重试」？', ['改单模型重跑', '按原方式重试']],
    ['你选改单模型重跑还是按原方式重试？', ['改单模型重跑', '按原方式重试']],
    ['改单模型重跑还是按原方式重试？', ['改单模型重跑', '按原方式重试']],
    ['你要处理图片还是表格？', ['处理图片', '处理表格']],
    // The user asked for bare noun pairs behind a choose verb to open as well.
    ['你选图片还是表格？', ['图片', '表格']],
  ]) assert.deepEqual(parse(text).candidates, candidates, text);
  // The closed tier grammar stays intact: naming no pair, it stays a question.
  for (const text of ['你选哪个文件夹？']) assert.equal(hasChoices(parse(text)), false, text);
});

test('repair: prospective viewing choices and trailing quotes stay actionable', () => {
  for (const [text, candidates] of [['你想先看摘要还是先看原文？', ['先看摘要', '先看原文']], ['你现在希望先看报告还是先看日志？', ['先看报告', '先看日志']]]) assert.deepEqual(parse(text).candidates, candidates);
  for (const suffix of ['\n\n> 附注：原文件不会改动。', '\n\n> 要我删除备份吗？', '\n\n“这只是一段说明。”']) assert.deepEqual(parse('要我继续生成报告吗？' + suffix).candidates, ['继续生成报告', '暂不继续']);
  for (const text of ['你用 Windows 还是 macOS？', '你现在用 Windows 还是 macOS？', '> 要我继续生成报告吗？']) assert.equal(hasChoices(parse(text)), false, text);
});

test('round3: request objects may contain completed-state and knowledge topic words', () => {
  for (const [text, candidates] of [
    ['要我检查已经下载的文件吗？', ['检查已经下载的文件', '暂不检查']],
    ['要我整理你已经提供的资料，还是先检查引用？', ['整理你已经提供的资料', '先检查引用']],
    ['要我整理这份关于原理的文档吗？', ['整理这份关于原理的文档', '暂不整理']],
    ['需要我把失败原因整理成文档吗？', ['把失败原因整理成文档', '暂不整理']],
    ['要我检查原理说明中的所有引用吗？', ['检查原理说明中的所有引用', '暂不检查']],
    ['要我整理邮箱地址清单吗？', ['整理邮箱地址清单', '暂不整理']],
  ]) assert.deepEqual(parse(text).candidates, candidates, text);
  for (const text of ['你已经下载文件了吗？', '你提供的资料原理是什么？', '失败原因是什么？', '要我检查已经下载的文件是否安全？', '要我删除备份是否安全？', '使用红色还是蓝色表示什么含义？']) assert.equal(hasChoices(parse(text)), false, text);
});

test('round3: choice verbs must belong to a prospective preference request', () => {
  for (const text of ['你选择的文件是 PDF 还是 Word？', '你选用的格式是 PDF 还是 Word？', '你采用了 PDF 还是 Word？', '你使用过 PDF 还是 Word？']) assert.equal(hasChoices(parse(text)), false, text);
  for (const text of ['你想选择 PDF 还是 Word？', '你现在希望选用 PDF 还是 Word？', '请选择 PDF 还是 Word？']) assert.deepEqual(parse(text).candidates, ['PDF', 'Word'], text);
});

test('round4: relation, existence and consequence predicates ask for facts', () => {
  for (const text of [
    '要我删除的文件是否存在？', '需要我删除的文件是不是还存在？', '要我删除的文件还在吗？',
    '要我删除的文件存不存在？', '要我修改的文件是否已经完成？',
    '是否删除临时文件会导致数据丢失？', '是否删除临时文件导致数据丢失？',
    '是否导出 PDF 会造成格式变化？', '要我删除备份会不会导致数据丢失？',
  ]) assert.equal(hasChoices(parse(text)), false, text);
  for (const [text, candidates] of [
    ['要我删除已经下载的临时文件吗？', ['删除已经下载的临时文件', '暂不删除']],
    ['需要我整理关于原理的文档吗？', ['整理关于原理的文档', '暂不整理']],
    ['要我整理会导致数据丢失的原因吗？', ['整理会导致数据丢失的原因', '暂不整理']],
    ['需要我检查仍然存在的文件吗？', ['检查仍然存在的文件', '暂不检查']],
  ]) assert.deepEqual(parse(text).candidates, candidates, text);
});

test('round4: every operation request head shares the same alternative scope', () => {
  for (const head of ['要我', '需要我', '你需要我', '要不要我', '要不要', '你要我']) {
    for (const join of ['，还是', '，或者']) {
      const text = `${head}导出 PDF${join}保留 Word？`;
      assert.deepEqual(parse(text).candidates, ['导出 PDF', '保留 Word'], text);
      assert.equal(parse(text).origin, 'explicit-options');
    }
  }
  assert.deepEqual(parse('需要我导出 PDF，还是需要我保留 Word？').candidates, ['导出 PDF', '保留 Word']);
  for (const text of ['需要我导出 PDF 是否安全，还是保留 Word 更安全？', '需要我导出的文件是 PDF 还是 Word？']) assert.equal(hasChoices(parse(text)), false, text);
});

test('round4: prohibition belongs to the literal instruction, never its operand', () => {
  for (const head of ['请勿', '勿', '请勿再', '勿直接', '别', '禁止', '不要']) assert.equal(hasChoices(parse(head + '回复‘继续’即可')), false, head);
  for (const value of ['请勿删除', '勿回复', '别继续', '禁止发送', '不要删除备份']) assert.deepEqual(parse(`回复‘${value}’即可`).candidates, [value]);
});

test('current-session-verbatim m01882: later answer list wins over earlier finding report', () => {
  const parsed = parse(currentSessionReply);
  assert.equal(parsed.question, '你希望接下来怎么处理？');
  assert.deepEqual(parsed.candidates, ['A', 'B']);
  assert.equal(parsed.origin, 'explicit-options');
});

test('report/list scope variants preserve the actual last response list', () => {
  const variants = [
    currentSessionReply.replace('你希望接下来怎么处理？', '你更倾向哪个？'),
    currentSessionReply.replace('你希望接下来怎么处理？', '你选哪条路？').replace(/\n\n/g, '\n'),
    currentSessionReply.replace('这些问题都已记录，代码和未提交改动已保留。新版页面显示与真人点击也尚未验证。', '报告到此结束。'),
    currentSessionReply.replace('- **事实问句误触发**', '1. **事实问句误触发**').replace('- **二选一没有拆开**', '2. **二选一没有拆开**').replace('- **禁止回复仍出按钮**', '3. **禁止回复仍出按钮**'),
  ];
  for (const text of variants) {
    const expectedQuestion = text.includes('你更倾向哪个？') ? '你更倾向哪个？' : text.includes('你选哪条路？') ? '你选哪条路？' : '你希望接下来怎么处理？';
    assert.deepEqual(parse(text).candidates, ['A', 'B']); assert.equal(parse(text).question, expectedQuestion);
  }
  const sharedQuestionTie = '- 报告问题一\n- 报告问题二\n\n你希望接下来怎么处理？\n\nA. 继续修复\nB. 暂停\n\n请回复 A 或 B。';
  assert.equal(parse(sharedQuestionTie).question, '你希望接下来怎么处理？');
  assert.deepEqual(parse(sharedQuestionTie).candidates, ['A', 'B'], 'one request cannot designate both the preceding report and its following answer list');
  const withoutAnswerList = currentSessionReply.replace(/A\. 继续修复[\s\S]*?请回复 A 或 B。/, '');
  assert.equal(hasChoices(parse(withoutAnswerList)), false, 'an unrelated earlier report cannot borrow a later open request');
  assert.deepEqual(parse('- 故障一：运行失败？\n- 故障二：上传失败？\n\n报告说明已经结束。\n\n你希望怎么处理？\n- 先定位问题\n- 暂停').candidates, ['先定位问题', '暂停']);
  // Approved migration: old ['1','2'] -> ['修复','暂停']; action alternatives have no reply encoding.
  assert.deepEqual(parse('你选哪份？\nA. 摘要\nB. 原文\n\n另一个决定：\n你更倾向哪个？\n1. 修复\n2. 暂停').candidates, ['修复', '暂停']);
});

test('list owner alone decides information semantics despite a later independent fact question', () => {
  const question = '你希望接下来怎么处理？';
  for (const tail of ['文件是否存在？', '你住在北京吗？', '为什么网络会超时？']) {
    for (const instruction of ['', '\n请回复 A 或 B。']) {
      const parsed = parse(question + '\nA. 继续修复\nB. 暂停' + instruction + '\n\n' + tail);
      assert.equal(parsed.question, question);
      assert.deepEqual(parsed.candidates, ['A', 'B']);
    }
  }
  for (const text of ['文件是否存在？\nA. 是\nB. 否', '可选方案：\nA. 是\nB. 否\n\n你住在北京吗？']) assert.equal(hasChoices(parse(text)), false, text);
  const later = parse(question + '\nA. 继续修复\nB. 暂停\n\n文件是否存在？\n\n你选哪个？\n1. 检查\n2. 等待');
  // Approved migration: old ['1','2'] -> action bodies; no numeric reply instruction.
  assert.equal(later.question, '你选哪个？'); assert.deepEqual(later.candidates, ['检查', '等待']);
});

test('draft failure paths never submit or overwrite a changed input', () => {
  for (const scenario of [
    { phase: 'busy', expected: 'busy' },
    { missing: true, expected: 'failed' },
    { span: null, expected: 'changed' },
    { span: {}, inserted: false, expected: 'changed' },
    { throws: true, expected: 'failed' },
  ]) {
    const calls = [], notices = [];
    const actions = scenario.missing ? undefined : {
      captureInsertion() { calls.push('capture'); if (scenario.throws) throw Error('changed'); return scenario.span; },
      insertText() { calls.push('insert'); return scenario.inserted; },
      submit() { assert.fail('must never submit'); }, setDraft() { assert.fail('must never replace draft'); },
    };
    createInsertChoiceHandler({ phase: scenario.phase || 'plain' }, actions, value => notices.push(value))('A');
    assert.deepEqual(notices, [scenario.expected]);
    if (scenario.phase || scenario.missing) assert.deepEqual(calls, []);
  }
});

// Local-rule metamorphic contract, separate from the locked 75-case corpus.
// Returned expectations are hand-written semantics, never generated by parser output.
function generalChoiceFamilies() {
  const result = [], add = (family, text, question, candidates) => result.push({ family, text, question, candidates });
  const rows = '\n1. 修改配置，保留备份\n2. 先停';
  for (const question of ['你选一个：', '您选一个：', '下一步，你选一个：', '现在，你挑一个：', '接下来，请你选一个：', '这次，麻烦你挑一个：', '下一轮你挑：', '你来决定：', '你定哪个？', '你希望选哪项？', '请选一个：', '请你挑一个：']) add('F1', question + rows, question, ['修改配置，保留备份', '先停']);
  for (const question of ['你已经选了哪个？', '哪种方案更安全？', '你目前在哪档？', '你住在哪里？', '为什么选这个？', '请勿选一个：']) add('F1', question + rows, null, []);
  const question = '你选一个：';
  for (const delimiter of ['.', '、', '）', ')', '：', ':']) add('F2', question + '\n1' + delimiter + ' 修改配置，保留备份\n2' + delimiter + ' 先停', question, ['修改配置，保留备份', '先停']);
  for (const marker of ['-', '*']) add('F2', question + '\n' + marker + ' 修改配置，保留备份\n' + marker + ' 先停', question, ['修改配置，保留备份', '先停']);
  add('F2', question + '①修改配置，保留备份；②先停', question, ['修改配置，保留备份', '先停']);
  add('F2', question + '\n①修改配置，保留备份\n②先停', question, ['修改配置，保留备份', '先停']);
  add('F2', question + '\n1. 修改配置，保留备份\n2. 先停\n请回复 1 或 2。', question, ['1', '2']);
  add('F2', question + '\nA. 修改配置，保留备份\nB. 先停', question, ['A', 'B']);
  for (const text of ['**你选一个：**\n\n1. **修改配置**，保留备份\n\n2. 先停', '你选一个：\r\n1. 修改配置，保留备份\r\n2. 先停', '你选一个：\n1. 修改配置，保留备份；2. 先停']) add('F2', text, question, ['修改配置，保留备份', '先停']);
  add('F2', question+'\n1. 修改配置\n  只动当前目录\n2. 先停',question,['修改配置 只动当前目录','先停']);
  add('F2',question+'\n1. 修改配置\n2. 先停\n回复 1 或 2。',question,['1','2']);
  for (const text of ['1. 修改配置\n3. 先停', '1. 修改配置\n1. 先停', '①修改配置；③先停', '1. 修改配置\nB. 先停', '1. 修改配置\n2.', '1. 修改（配置\n2. 先停']) add('F2', question + '\n' + text, null, []);
  for (const [operation, fact] of [['修改已经存在的文件', '修改文件已经完成'], ['检查修改文件是否安全', '修改文件是否安全'], ['整理尚未完成的资料', '整理资料尚未完成'], ['运行已经生成的脚本', '运行脚本已经结束'], ['修复已存在的问题', '修复问题正在进行'], ['导出已经完成的报告', '导出报告已经完成']]) {
    for (const form of ['1. ITEM\n2. 先停', '①ITEM；②先停']) {
      add('F3', question + '\n' + form.replace('ITEM', operation), question, [operation, '先停']);
      add('F3', question + '\n' + form.replace('ITEM', fact), null, []);
    }
  }
  const list = 'A. 修改配置\nB. 先停';
  add('F4', '你选哪个？\n' + list, '你选哪个？', ['A', 'B']);
  add('F4', list + '\n\n你选哪个？', '你选哪个？', ['A', 'B']);
  add('F4', '你选哪个？\n' + list + '\n\n文件是否存在？', '你选哪个？', ['A', 'B']);
  add('F4', '问题清单：\n1. 缺少引用\n2. 缺少参数\n\n你选哪个？\n' + list, '你选哪个？', ['A', 'B']);
  add('F4', '你选哪个？\n' + list + '\n\n下一步你挑：\n1. 整理资料\n2. 先停', '下一步你挑：', ['整理资料', '先停']);
  add('F4', list + '\n\n我推荐 A：保留备份。\n\n我倾向 A：代价较低。\n\n你定哪个？', '你定哪个？', ['A', 'B']);
  for (const barrier of ['报告：', '执行步骤：', '文件是否存在？', '普通说明：这里只是在记录。', '# 新的话题', '    隐藏内容']) add('F4', '你选哪个？\n' + barrier + '\n' + list, null, []);
  add('F4', '你选哪个？\n' + list + '\n你定哪个？', null, []);
  for (const [raw, literal] of [['`__cache__`', '__cache__'], ['`src/**/test/**/*.js`', 'src/**/test/**/*.js'], ['`a**b**.json`', 'a**b**.json'], ['`回复测试`', '回复测试'], ['`config:dev;②.json`', 'config:dev;②.json'], ['「是否存在」目录', '「是否存在」目录'], ['「需要我」目录', '「需要我」目录'], ['“选择红色”目录', '“选择红色”目录'], ['`choose__cache__`', 'choose__cache__'], ['`backup-2026.json`', 'backup-2026.json'], ['`A. B. ①.log`', 'A. B. ①.log'], ['**`__store__`**', '__store__']]) add('F5', question + '\n1. 修改 ' + raw + '，不删除备份\n2. 先停', question, ['修改 ' + literal + '，不删除备份', '先停']);
  for (const [prefix, barrier] of [['本轮结果已汇总。\n\n', '报告：'], ['先保留原文件。\n\n', '执行步骤：'], ['前面的说明结束。\n\n', '# 新标题'], ['本轮只列出选择。\n\n', '文件是否存在？'], ['先记下代价。\n\n', '普通说明：这是记录。'], ['前一部分结束。\n\n', '    隐藏内容']]) {
    add('F4', prefix + '你选哪个？\n' + list, '你选哪个？', ['A', 'B']);
    add('F4', prefix + '你选哪个？\n' + barrier + '\n' + list, null, []);
  }
  for (const body of ['把 2,950 行数据导出，仅限本轮', '把 36+20 个条目合并，不删除原文', '把 96.8% 的记录保留，先停其他流程', '把本轮的报告写完，等确认后才运行', '保留版本 v1.2.3，不动 backup.json', '只修改当前目录，其他目录不动', '先不删除备份，保留本轮快照', '修改「禁止回复」文件，不发送消息', '运行 `task;②.js`，仅处理当前输入', '修改 `__cache__`（仅限本轮），保留旧值', '把「未验证」的候选核一版，不补造参数', '回 A 档继续补证据（只核这一轮）']) add('F5',question+'\n1. '+body+'\n2. 先停',question,[body.replace(/`/g,''),'先停']);
  const active = '你选哪个？\n' + list;
  for (const wrapper of [x => '> ' + x.replace(/\n/g, '\n> '), x => '```text\n' + x + '\n```', x => x.split('\n').map(l => '    ' + l).join('\n'), x => '示例：\n' + x, x => '文档说明：\n' + x, x => '他说：\n' + x]) add('F5', wrapper(active), null, []);
  return result;
}

test('general choice pipeline reports F1-F5 local metamorphic families', () => {
  const totals = {};
  for (const c of generalChoiceFamilies()) {
    const count = totals[c.family] ||= { cases: 0, positive: 0, negative: 0, expectedCard: 0, actualCard: 0, misses: 0, falsePositives: 0, semanticDamage: 0 };
    count.cases++;
    const actual = parse(c.text), candidates = actual?.candidates || [];
    if (c.candidates.length) { count.positive++; count.expectedCard++; } else count.negative++;
    if (candidates.length) count.actualCard++;
    if (c.candidates.length && !candidates.length) count.misses++;
    if (!c.candidates.length && candidates.length) count.falsePositives++;
    if (c.candidates.length && candidates.length && JSON.stringify([actual.question, candidates]) !== JSON.stringify([c.question, c.candidates])) count.semanticDamage++;
  }
  console.log('LOCAL METAMORPHIC PARSER ' + JSON.stringify(totals));
  for (const c of generalChoiceFamilies()) {
    const actual = parse(c.text);
    assert.deepEqual(actual?.candidates || [], c.candidates, c.family + ': ' + c.text);
    if (c.candidates.length) { assert.equal(actual.question, c.question); assert.equal(actual.origin, 'explicit-options'); }
  }
});

test('new numbered screenshot retains complete action bodies without numerical reply encoding', () => {
  // screenshot-transcription: line wraps normalized, not original Markdown.
  const text = '下一步有三条路，你挑：\n\n1. 把 `ranking` 推到皮带本体库（2,950 行）和联轴器/轴承库——同一条链路，多铺几个库；\n2. 先停，我把这一轮的 HANDOFF/PROGRESS 收口，下次再动；\n3. 回 A 档继续补证据（把「未验证」的候选核一版），这样性能排序才有数可排。';
  assert.deepEqual(parse(text), { question: '下一步有三条路，你挑：', candidates: ['把 ranking 推到皮带本体库（2,950 行）和联轴器/轴承库——同一条链路，多铺几个库', '先停，我把这一轮的 HANDOFF/PROGRESS 收口，下次再动', '回 A 档继续补证据（把「未验证」的候选核一版），这样性能排序才有数可排'], prompt: true, origin: 'explicit-options' });
});


function choiceScopeRepairCases() {
  const cases=[], add=(text,question,candidates)=>cases.push({text,question,candidates}), question='你选哪条？', list='\n1. 修复日志索引（只改副本）\n2. 先停', active=question+list;
  for (const veto of ['撤回此选择。','撤回这次选择。','取消本次选择。','取消刚才的选择。','请勿选择。','不要选择。']) {
    add(veto+'\n'+active,null,[]);
    add(active+'\n'+veto,null,[]);
  }
  for (const marker of ['当前请求：','实际请求：','实际操作：','回到当前请求：']) {
    add('禁止选择。\n'+marker+'\n'+active,question,['修复日志索引（只改副本）','先停']);
    add('撤回此选择。\n'+marker+active,question,['修复日志索引（只改副本）','先停']);
  }
  add('不要选择。\n'+active,null,[]);
  add('撤回此选择。\n'+active,null,[]);
  add(active+'\n撤回\n此选择。',null,[]);
  add('取消\n本次选择。\n'+active,null,[]);
  add('不要选择。\n当前请求：\n你选哪个？\nA. 摘要\nB. 原文','你选哪个？',['A','B']);
  add('不要选择。\n`当前请求：`\n'+active,null,[]);
  // The existing explicit transition resumes examples by design; an opaque
  // quoted transition is data and cannot reset the prohibition.
  add('禁止选择。\n「当前请求：」\n'+active,null,[]);
  add('你挑：①暂不发送这封邮件（先核验）；②先停','你挑：',['暂不发送这封邮件（先核验）','先停']);
  add('你挑：①暂不修改原文件；②先停','你挑：',['暂不修改原文件','先停']);
  add(active+'\n当前请求：\n撤回此选择。',question,['修复日志索引（只改副本）','先停']);
  for (const prefix of ['取消本次选择。','禁止选择。']) add(prefix+'\n你选哪个？\nA. 摘要\nB. 原文\n\n'+active,question,['修复日志索引（只改副本）','先停']);
  for (const data of ['文件名：\x60撤回此选择\x60。','记录：撤回此选择。','文件名：「取消本次选择」。']) add(data+'\n'+active,question,['修复日志索引（只改副本）','先停']);
  for (const object of ['\x60撤回此选择\x60','「取消本次选择」']) add(question+'\n1. 修改 '+object+' 文件\n2. 先停',question,['修改 '+object.replace(/\x60/g,'')+' 文件','先停']);
  for (const operation of ['不发送这封邮件（先核验）','暂不发送这封邮件（先核验）','先不发送这封邮件（等确认后再动）','暂时不修改原文件（仅核验副本）','先暂不删除备份（仅限本轮）']) {
    for (const [a,b] of [['1. ','2. '],['①','②'],['- ','- ']]) {
      const text='你挑：\n'+a+operation+'\n'+b+'先停';
      add(text,'你挑：',[operation,'先停']);
      add('请勿选择。\n'+text,null,[]);
    }
  }
  return cases;
}
test('request scope repair preserves withdrawal, explicit resume and complete negative action bodies',()=>{
  let positive=0,negative=0;
  for(const c of choiceScopeRepairCases()) {
    const actual=parse(c.text);assert.deepEqual(actual?.candidates||[],c.candidates,c.text);
    if(c.candidates.length) {positive++;assert.equal(actual.question,c.question,c.text);assert.equal(actual.origin,'explicit-options');} else negative++;
  }
  console.log('REQUEST SCOPE REPAIR PARSER '+JSON.stringify({positive,negative,FN:0,FP:0,semanticDamage:0}));
});

function numericPolicyRepairCases() {
  const cases=[], question='您选哪个？';
  const add=(bodies,markers,candidates,encoded=false)=>cases.push({text:question+'\n'+bodies.map((body,n)=>markers[n]+body).join('\n')+(encoded?'\n请回复 1 或 2。':''),question,candidates});
  for (const markers of [['1. ','2. '],['- ','- '],['* ','* ']]) {
    for (const bodies of [['修复日志','先处理'],['暂不修改原文件','只生成预览'],['修改 `src/**/__cache__.js`（只动副本）','先停'],['逐条解释','先给结论']]) add(bodies,markers,bodies.map(body=>body.replace(/`/g,'')));
    // Unknown is not nominal, even beside a known action, known noun, or alone.
    for (const pair of [['修复日志','手动处理'],['修复日志','文件已经存在'],['修复日志','候选待商议'],['修复日志','PDF'],['PDF','文件已经存在'],['PDF','候选待商议'],['手动处理','候选待商议'],['修改文件是否安全','先停']]) {
      add(pair,markers,[]);add([...pair].reverse(),markers,[]);
    }
    for (const pair of [['PDF','Word'],['新摘要','新原文'],['中文','英文'],['红色','蓝色']]) add(pair,markers,markers[0]==='1. '?['1','2']:pair);
  }
  // Explicit reply codes own draft policy, including actions outside the lexicon.
  for(const pair of [['修复日志','手动处理'],['修复日志','先处理'],['PDF','Word'],['修复日志','文件已经存在'],['手动处理','候选待商议']]) add(pair,['1. ','2. '],['1','2'],true);
  // Neither action text nor a noun prefix proves the entire item is nominal.
  for(const pair of [['PDF已生成','Word'],['PDF归档','Word'],['摘要处理','原文'],['修复日志','手动处理 PDF']]) add(pair,['1. ','2. '],[]);
  return cases;
}
test('numeric draft policy requires action or nominal proof instead of unknown fallback',()=>{
  let positive=0,negative=0;
  for(const c of numericPolicyRepairCases()) {
    const actual=parse(c.text);assert.deepEqual(actual?.candidates||[],c.candidates,c.text);
    if(c.candidates.length){positive++;assert.equal(actual.question,c.question,c.text);assert.equal(actual.origin,'explicit-options');}else negative++;
  }
  console.log('NUMERIC POLICY REPAIR PARSER '+JSON.stringify({positive,negative,FN:0,FP:0,semanticDamage:0}));
});

test('numbered path list accepts a 挑一条 header and a quoted short reply instruction',()=>{
  const paths = '两条路，你挑一条：\n\n1. **你点一遍，我出清单**：验收负责人给你一张「填哪个框、填什么值、点哪个按钮、应该看到什么」的表，你在界面上照做，截图贴回来；5 分钟能完事，证据最硬。\n\n2. **我走后端，标清楚**：我在后端调用同一条计算链路，把结果和草稿写进 试用草稿/，验收报告里明写「非界面操作，界面只做了可达性核查」。省你的事，但严格说不是界面验收。\n\n你回一个「1」或「2」就行。我这边先把不依赖界面的部分推着走：A2 候选回源原 PDF、草稿目录可用性、参数冻结。';
  assert.deepEqual(parse(paths),{question:'两条路，你挑一条：',candidates:['1','2'],prompt:true,origin:'explicit-options'});
  // 挑一条 is a counter like 挑一个; both spellings name the same choice intent.
  for (const head of ['你挑一条：','你挑一个：','你选一条：','两条路，你挑一条：','你点一条：']) {
    assert.deepEqual(parse(head+'\n\n1. 修复构建器\n\n2. 先暂停\n\n请回复1或2。')?.candidates,[ '1','2' ],head);
  }
  // The instruction may use 回, a filler counter, or wrapping quotes around the labels.
  for (const tail of ['请回复1或2。','请回复「1」或「2」。','你回一个「1」或「2」就行。','回一下1或2即可。','麻烦回复1、2。']) {
    assert.deepEqual(parse('你定：\n\n1. 修复构建器\n\n2. 先暂停\n\n'+tail)?.candidates,['1','2'],tail);
  }
  // Labels must still equal the markers, and a quoted, quoted-block, fenced or
  // example copy of the instruction must not turn the list into label replies:
  // those keep the action bodies they had before this change.
  for (const text of ['“请回复1或2。”','> 请回复1或2。','示例：\n请回复1或2。','\x60请回复1或2\x60']) {
    assert.deepEqual(parse('你定：\n\n1. 修复构建器\n\n2. 先暂停\n\n'+text)?.candidates,['修复构建器','先暂停'],text);
  }
  for (const text of ['你定：\n\n1. 修复构建器\n\n2. 先暂停\n\n请回复3或4。','你挑一条路：\n\n1. 修复构建器\n\n2. 先暂停\n\n请回复1或2。']) {
    assert.deepEqual(parse(text)?.candidates||[], [], text);
  }
});

test('numbered option lists follow sibling instruction spellings, declaration headers and header-embedded instructions', () => {
  // Prose items keep describing the assistant's own work; only an explicit reply
  // instruction (or a declared option header) makes their markers the answer.
  const prose = '1. **你点一遍，我出清单**：说明。\n\n2. **我走后端，标清楚**：说明。';
  // The instruction may be written into the header paragraph instead of after the
  // list; the card then names the choice and drops the instruction clause.
  for (const head of ['两条路，回 1 或 2 告诉我：','两条路，你回一个「1」或「2」就行：','两条路，直接回数字 1 或 2：','两条路，麻烦你选 1 或 2：']) {
    assert.deepEqual(parse(head+'\n\n'+prose),{question:'两条路',candidates:['1','2'],prompt:true,origin:'explicit-options'},head);
  }
  // A declared option header names the items itself, so no instruction is needed.
  for (const head of ['二选一：','三选一：','可选项：','可选方案：','备选方案：','候选方案：','选项：']) {
    assert.deepEqual(parse(head+'\n\n'+prose),{question:head,candidates:['1','2'],prompt:true,origin:'explicit-options'},head);
  }
  // Instruction spellings that name the markers instead of the verb phrasing.
  for (const tail of ['直接回数字 1 或 2。','回复序号 1 或 2。','选 1 或 2 告诉我。','告诉我 1 还是 2。','1 或 2，回一下。','回复第1项或第2项。','你说 1 还是 2？']) {
    assert.deepEqual(parse('你定：\n\n'+prose+'\n\n'+tail)?.candidates,['1','2'],tail);
  }
  // Counters and 从…里 that name the same choice intent as 你挑一条.
  for (const head of ['从这里挑一个：','下面两种走法，选一个：','你来拍板：']) {
    assert.deepEqual(parse(head+'\n\n'+prose+'\n\n请回复1或2。')?.candidates,['1','2'],head);
  }
  // A header instruction naming other or extra labels contradicts the list, and a
  // reported instruction belongs to whoever was quoted, not to this reply.
  for (const text of ['两条路，回 5 或 6 告诉我：','两条路，回 1 或 2 或 3 告诉我：','他说，回 1 或 2 告诉他：']) {
    assert.deepEqual(parse(text+'\n\n'+prose)?.candidates||[], [], text);
  }
});
test('reply instructions keep a first-person header, read English verbs and Chinese ordinals, and span nested sub-bullets', () => {
  // "你定，回 A 或 B 告诉我：" keeps 你定 as the named choice: the reply verb 回
  // outranks the 定 in 你定, which would otherwise leave an empty clause.
  assert.deepEqual(parse('你定，回 A 或 B 告诉我：\n\nA. 修复构建器\n\nB. 先暂停'),
    { question: '你定', candidates: ['A', 'B'], prompt: true, origin: 'explicit-options' });
  // An English instruction names the same markers; "or" is a word, not a label.
  assert.deepEqual(parse('你定：\n\n1. rebuild the plugin\n\n2. stop and look\n\nReply 1 or 2.'),
    { question: '你定：', candidates: ['1', '2'], prompt: true, origin: 'explicit-options' });
  // A positional reply names the markers by order.
  assert.deepEqual(parse('你定：\n\n1. 修复构建器\n\n2. 先暂停\n\n回复第一个或第二个。')?.candidates, ['1', '2']);
  // Sub-bullets indented under an option belong to that option, not to a sibling,
  // so the group keeps its two markers instead of turning every bullet into one.
  const nested = '请挑一个：\n\n1. **方案一**：\n   - 不含新依赖\n   - 改动小\n\n2. **方案二**：\n   - 需要迁移\n\n请回复1或2。';
  assert.deepEqual(parse(nested), { question: '请挑一个：', candidates: ['1', '2'], prompt: true, origin: 'explicit-options' });
  // Reported or quoted instructions belong to whoever said them.
  for (const head of ['他说，回 1 或 2 告诉他：', '原文如下：\n\n回 1 或 2。', '她在群里说，回 1 或 2：']) {
    assert.deepEqual(parse(head + '\n\n1. 修复构建器\n\n2. 先暂停')?.candidates || [], [], head);
  }
});

test('inline 要么 pairs and instruction-only headers supply alternatives', () => {
  const inline = parse('要么全部重跑，要么先只跑 parser，你选哪个？');
  assert.deepEqual(inline?.candidates, ['全部重跑', '先只跑 parser']);
  assert.deepEqual(parse('要么修好，要么回滚，选哪个？')?.candidates, ['修好', '回滚']);
  // Prose that merely mentions two outcomes is not a choice question at all.
  assert.equal(parse('这两条路要么修好要么回滚，是唯一的选择。'), null);
  // Without a naming clause the instruction itself becomes the title.
  assert.deepEqual(parse('回 1 或 2 告诉我：\n\n1. 重跑\n2. 暂停'),
    { question: '回 1 或 2 告诉我', candidates: ['1', '2'], prompt: true, origin: 'explicit-options' });
  assert.equal(parse('两条路，回 1 或 2 告诉我：\n\n1. 重跑\n2. 暂停')?.question, '两条路');
  // A table with no header question stays closed: comparison tables are everywhere.
  assert.equal(parse('| 做法 | 代价 |\n| --- | --- |\n| A | 小改 |\n| B | 大改 |'), null);
});

test('enumeration frames and bracketed letter markers supply their own pair', () => {
  for (const text of ['你可以先改代码，也可以先补测试。',
    '一是先改代码，二是先补测试。',
    '第一，先改代码；第二，先补测试。',
    '做法一：先改代码；做法二：先补测试。']) {
    assert.deepEqual(parse(text)?.candidates, ['先改代码', '先补测试'], text);
  }
  // A bracketed letter is a marker, in either case.
  assert.deepEqual(parse('你选一个：\n（A）先改代码\n（B）先补测试')?.candidates, ['A', 'B']);
  assert.deepEqual(parse('你选一个：\n（a）先改代码\n（b）先补测试')?.candidates, ['a', 'b']);
  // An explicit choose verb may head three branches.
  for (const join of ['，还是', '，或者']) {
    assert.deepEqual(parse(`你选先改代码${join}先补测试${join}先停？`)?.candidates,
      ['先改代码', '先补测试', '先停']);
  }
  // The same frames over prose stay closed.
  for (const text of ['这个方法可以节省时间，也可能会增加风险。',
    '结论：一是背景不足，二是数据偏差。',
    '那（1）和（2）分别是什么？',
    '一是先看文档，二是先跑验证，三是先问人。',
    '做法一：先跑测试；做法二：先写代码；做法三：先停。']) {
    assert.deepEqual(parse(text)?.candidates ?? [], [], text);
  }
});

test('plan, prefer, suggest and inline 二选一 frames name their own pair', () => {
  for (const text of ['方案 A：先改代码；方案 B：先补测试。',
    '方案 A：先改代码\n方案 B：先补测试',
    '首选先改代码，备选先补测试。',
    '我建议先改代码，或者先补测试。',
    '二选一：先改代码，还是先补测试。']) {
    assert.deepEqual(parse(text)?.candidates, ['先改代码', '先补测试'], text);
  }
  // One plan under a repeated label is not a pair, and advice for reading is not
  // an operation the user can authorize.
  for (const text of ['方案 A：先改代码；方案 A：先补测试。',
    '我建议先看一眼文档，或者问问人。']) {
    assert.deepEqual(parse(text)?.candidates ?? [], [], text);
  }
  // A frame that swallowed a second clause leaves the branches to the follow-up
  // ask instead of cutting the option in half.
  assert.deepEqual(parse('二选一：提交，或者暂停。你说哪个，或者要不要先停着。')?.candidates,
    ['提交', '暂停', '先停着']);
  // 你选一下 heads a numbered list, a question frame in front of the first branch
  // is not part of the option, and a trailing hand-back frame names the addressee.
  assert.deepEqual(parse('你选一下：\n1. 先改代码\n2. 先补测试')?.candidates, ['先改代码', '先补测试']);
  assert.deepEqual(parse('先做哪个：改代码还是补测试？')?.candidates, ['改代码', '补测试']);
  assert.deepEqual(parse('先改代码，还是先补测试，你定？')?.candidates, ['先改代码', '先补测试']);
  // A bare slash and a count prefix name the same pair; 扫 counts as an operation
  // so 继续扫… / 先停… is a pair rather than prose.
  for (const text of ['先改代码 / 先补测试，你挑。',
    '先改代码 / 先补测试',
    '两条：第一条，先改代码；第二条，先补测试。',
    '两条路：一是先改代码，二是先补测试。']) {
    assert.deepEqual(parse(text)?.candidates, ['先改代码', '先补测试'], text);
  }
  assert.deepEqual(parse('方案 A：继续扫写法；方案 B：先停。')?.candidates, ['继续扫写法', '先停']);
  for (const text of ['红色 / 蓝色', '背景不足 / 数据偏差',
    '两条：第一条，背景不足；第二条，数据偏差。']) {
    assert.deepEqual(parse(text)?.candidates ?? [], [], text);
  }
  // A bare letter list answers the question right above it, with no instruction
  // line of its own. Only a which-branch question qualifies, the list has to close
  // the message, and it stays at three items.
  for (const [text, expected] of [
    ['这两条走哪条？\nA. 先改代码\nB. 先补测试', ['A', 'B']],
    ['先做哪个？\nA. 改代码\nB. 补测试\nC. 先写文档', ['A', 'B', 'C']],
    ['用哪种导出？\nA. PDF\nB. Word', ['A', 'B']],
    ['这两条怎么走？\nA. 先改代码\nB. 先补测试', ['A', 'B']],
    // Markdown separates the question from its list with a blank line.
    ['这两条走哪条？\n\nA. 先改代码\nB. 先补测试', ['A', 'B']],
    ['一。\n\n二。\n\n这两条走哪条线？\n\nA. 接着扫剩下的写法\nB. 先停，明天再说', ['A', 'B']],
    // A header line names its own items without a question.
    ['两条：\n\nA. 先改代码\nB. 先补测试', ['A', 'B']],
    ['下列两条任选一条：\n\nA. 先改代码\nB. 先补测试', ['A', 'B']],
    ['两条路：\n\n- 先改代码\n- 先补测试', ['先改代码', '先补测试']],
    ['用哪个？\n\n- 先改代码\n- 先补测试', ['先改代码', '先补测试']],
    ['这两条走哪条？\n\n一、先改代码\n二、先补测试', ['先改代码', '先补测试']],
    ['二选一：提交还是暂停？', ['提交', '暂停']],
    ['这样吧：\n\nA. 先改代码\nB. 先补测试', ['A', 'B']],
    ['选一个吧：\n\nA. 先改代码\nB. 先补测试', ['A', 'B']],
    ['先改代码、先补测试，二选一', ['先改代码', '先补测试']],
    ['要么先改代码，要么先补测试，你说', ['先改代码', '先补测试']],
    ['是先改代码还是先补测试，你说', ['先改代码', '先补测试']],
    // Two clauses closed by an explicit ask name the pair without 还是/或者.
    ['先改代码（A），再补测试（B），你选哪个？', ['先改代码', '再补测试']],
    ['先改代码（A 方案），先补测试（B 方案），你说', ['先改代码', '先补测试']],
    ['A 更稳妥，B 更快，你选哪个？', ['A', 'B']],
    ['第一条 A，第二条 B，你走哪条？', ['A', 'B']],
    ['方案 A 更稳妥，方案 B 更快，你定', ['A', 'B']],
    ['前者先改代码，后者先补测试，你要哪个？', ['先改代码', '先补测试']],
  ]) {
    assert.deepEqual(parse(text)?.candidates, expected, text);
  }
  for (const text of ['这个文件在哪？\nA. src\nB. test',
    '这个文件在哪？\n\nA. src\nB. test',
    '你用 Windows 还是 Mac？\nA. Windows\nB. Mac',
    '计划如下：\nA. 先改代码\nB. 先补测试',
    'A. 先改代码\nB. 先补测试',
    '这两条走哪条？\nA. 先改代码\nB. 先补测试\n\n另外记得跑测试。',
    // A step header, a sequential header and a fact question about the user's
    // own setup all stay closed.
    '实施步骤：\n\nA. 先改代码\nB. 先补测试',
    '三条路，按顺序走：\n\n1. 先改代码\n2. 先补测试',
    '你用哪个浏览器？\n\nA. Chrome\nB. Edge']) {
    assert.deepEqual(parse(text)?.candidates ?? [], [], text);
  }
  // A tag on its own line, an equals-tag, a checkbox list and a plain prose
  // sentence with tags are not asks, so they stay closed.
  for (const text of ['先改代码（A）\n先补测试（B）',
    '先改代码 = A，先补测试 = B',
    '- [A] 先改代码\n- [B] 先补测试',
    '这版更稳妥（A），那版更快（B）',
    '先改代码（A），再补测试（B），第三项先停（C），你选哪个？']) {
    assert.deepEqual(parse(text)?.candidates ?? [], [], text);
  }
});

test('numbering markers and choice-headed numbered lists open as options', () => {
  // 汉字序号, bracketed numbers and fullwidth digits are all list markers.
  assert.deepEqual(parse('你选哪个：\n一、修复日志\n二、手动处理\n三、先停')?.candidates,
    ['修复日志', '手动处理', '先停']);
  assert.deepEqual(parse('你定：\n（1）接着改构建器\n（2）先停')?.candidates, ['接着改构建器', '先停']);
  assert.deepEqual(parse('你选哪个：\n１．修复日志\n２．手动处理')?.candidates, ['修复日志', '手动处理']);
  // A declared option list answers with its markers, as 一/二.
  assert.deepEqual(parse('两选一：\n一、接着改构建器\n二、先停')?.candidates, ['一', '二']);
  // A report outline and a plain list header stay closed even with the new markers.
  for (const text of ['报告：\n一、背景\n二、方法\n三、结论',
    '清单：\n1. 你点一遍，我出清单\n2. 我走后端，标清楚',
    '这三条路：\n1. 先在本地跑一遍\n2. 再推到远端\n3. 最后收口']) {
    assert.deepEqual(parse(text)?.candidates ?? [], [], text);
  }
});

test('multi-branch, semicolon and prefer-phrased pairs supply their options', () => {
  // Three branches split by 逗号, with a leading clause up to the colon.
  assert.deepEqual(parse('这里三条路：要么实时同步，要么定时批量，要么手动整理，你选哪个？')?.candidates,
    ['实时同步', '定时批量', '手动整理']);
  // 分号 splits branches just as well.
  assert.deepEqual(parse('要么实时同步；要么定时批量，你挑哪个？')?.candidates, ['实时同步', '定时批量']);
  // 倾向 asks for a preference between two named modes, so bare nouns qualify.
  assert.deepEqual(parse('你更倾向实时同步，还是定时批量？')?.candidates, ['实时同步', '定时批量']);
  // Behind 选/挑 a bare noun pair is a supplied alternative too.
  assert.deepEqual(parse('你选图片还是表格？')?.candidates, ['图片', '表格']);
  assert.deepEqual(parse('你选实时同步（代价小）还是定时批量（省事）？')?.candidates,
    ['实时同步', '定时批量']);
  // English frames that name the pair.
  assert.deepEqual(parse('Which do you prefer: the quick sync or the batch mode?')?.candidates,
    ['the quick sync', 'the batch mode']);
  assert.deepEqual(parse('Shall I retry the sync, or switch to batch mode?')?.candidates,
    ['retry the sync', 'switch to batch mode']);
});

test('a verbose numbered list keeps its card only when a reply instruction names the markers', () => {
  const verbose = '这三条我还没修，你回一个「1」「2」「3」就行。\n\n' +
    '1. **要么句式**：`要么全部重跑，要么先只跑 parser` 这类内联二选一现在完全不出卡，要单独一个分支。\n\n' +
    '2. **裸表**：只有表格、没有前置问句时无卡，改它得拿表头当标题。\n\n' +
    '3. **指令在前**：`回 1 或 2：` 单独打头、正文没有主题句时无卡。';
  const parsed = parse(verbose);
  assert.equal(parsed?.question, '这三条我还没修');
  assert.deepEqual(parsed?.candidates, ['1', '2', '3']);
  // Without the instruction the same block stays a report section: the length
  // guard exists so long numbered prose is never mistaken for options.
  assert.equal(parse(verbose.replace('，你回一个「1」「2」「3」就行', '')), null);
});

test('table options accept 选择 and 路径 column headers as labels', () => {
  for (const column of ['选项', '方案', '档', '选择', '路径', '做法']) {
    const table = '你挑一个：\n\n| ' + column + ' | 代价 |\n| --- | --- |\n| A | 小改 |\n| B | 大改 |\n\n请回复 A 或 B。';
    assert.deepEqual(parse(table)?.candidates, ['A', 'B'], column);
  }
});

test('explicit headers keep their card across a trailing paragraph', () => {
  const pad = (n) => '检查项'.repeat(n);
  // A long numbered body opens only when an instruction names its markers, so
  // the header has to survive both the length guard and a prose tail.
  const longBody = '1. **先改解析器**：' + pad(120) + '\n\n2. **先补回归**：' + pad(120);
  const twoItems = '1. **先改解析器**：说明。\n\n2. **先补回归**：说明。';
  const bullets = '- A：先改解析器，让半数候选落回草稿。\n- B：先补回归，把边界写成断言。';
  for (const [text, question] of [
    // The header ends in 1/2 labels but opens with a courtesy frame: the
    // courtesy is dropped once, the same way replyInstruction drops it.
    ['两条路，麻烦你选 1 或 2：\n\n' + twoItems, '两条路'],
    ['麻烦你选 1 或 2：\n\n' + twoItems, '麻烦你选 1 或 2'],
    // 回 1 或 2 告诉我 is the reply instruction, so the header is 你定.
    ['麻烦你定，回 1 或 2 告诉我：\n\n' + twoItems, '你定'],
    // Prose after the list is not a second instruction.
    ['两条路，麻烦你选 1 或 2：\n\n' + twoItems + '\n\n补充说明：两条都能回滚。', '两条路'],
    ['回 1 或 2 告诉我：\n\n' + longBody + '\n\n我先不动手，等你消息。', '回 1 或 2 告诉我'],
  ]) {
    assert.equal(parse(text)?.question, question, text);
    assert.deepEqual(parse(text)?.candidates, ['1', '2'], text);
  }
  // A long report-like body keeps its three markers and its header once the
  // instruction names them, even with a sentence trailing the list.
  const verbose = '这三条我还没修，你回一个「1」「2」「3」就行。\n\n' +
    '1. **要么句式**：' + pad(40) + '\n\n2. **裸表**：' + pad(40) + '\n\n3. **指令在前**：' + pad(40) +
    '\n\n贴回来我再看。';
  assert.equal(parse(verbose)?.question, '这三条我还没修');
  assert.deepEqual(parse(verbose)?.candidates, ['1', '2', '3']);
  // Declaration headers answer with their markers and read as headers.
  assert.equal(parse('两条：\n\n' + bullets + '\n\n我等你消息。')?.question, '两条：');
  assert.deepEqual(parse('两条：\n\n' + bullets + '\n\n我等你消息。')?.candidates, ['A', 'B']);
  assert.deepEqual(parse('下列两条任选一条：\n\n- A：先改解析器。\n- B：先补回归。\n\n你回哪个都行。')?.candidates,
    ['A', 'B']);
  assert.deepEqual(parse('两条路：\n\n' + bullets + '\n\n你选一个我就开工。')?.candidates, ['A', 'B']);
  assert.deepEqual(parse('可选方案：\n\n1. 先改解析器\n2. 先补回归\n\n做完告诉我。')?.candidates, ['1', '2']);
  assert.deepEqual(parse('你定：\n\n- A：小改\n- B：大改\n\n定了就回我。')?.candidates, ['A', 'B']);
  // A trailing instruction that names the same markers confirms the card.
  assert.deepEqual(parse('两条：\n\n' + bullets + '\n\n回 A 或 B 就行。')?.candidates, ['A', 'B']);
  assert.deepEqual(parse('两条：\n\n1. 小改\n2. 大改\n\n回 1 或 2 就行。')?.candidates, ['1', '2']);
});

test('report sections, mismatched markers and quoted blocks never open a card', () => {
  const pad = (n) => '检查项'.repeat(n);
  const bullets = '- A：先改解析器，让半数候选落回草稿。\n- B：先补回归，把边界写成断言。';
  const twoItems = '1. **先改解析器**：说明。\n\n2. **先补回归**：说明。';
  for (const text of [
    // A report/summary/plan section is prose, whatever its markers look like.
    '报告：\n\n' + bullets + '\n\n附注：以上两条都能回滚。',
    '执行步骤：\n\n1. 先改解析器\n2. 先补回归\n\n完成后贴日志。',
    '计划如下：\n\n1. 先改解析器\n2. 先补回归',
    '说明：\n\n- A：改解析器。\n- B：补回归。\n\n以上。',
    // 按顺序/依次 refuse to name alternatives.
    '两条路，按顺序走：\n\n1. 先改解析器\n2. 先补回归',
    // A whole quoted block reports someone else's text.
    '“两条：\n\n- A：小改\n- B：大改\n\n尾注：两条都能回滚。”',
    '「两条：\n\n- A：小改\n- B：大改\n\n尾注：两条都能回滚。」',
    '"两条：\n\n- A：小改\n- B：大改\n\n尾注。"',
    // No instruction at all: long numbered prose stays a section.
    '1. **先改解析器**：' + pad(120) + '\n\n2. **先补回归**：' + pad(120) + '\n\n3. 最后收口',
  ]) {
    assert.equal(parse(text), null, text);
  }
  // N7: the header asks for 5/6 while the markers are 1/2.
  assert.equal(parse('两条路，回 5 或 6 告诉我：\n\n' + twoItems), null);
  // The same mismatch on a letter list asks for markers that do not exist.
  assert.equal(parse('两条：\n\n' + bullets + '\n\n请回复 3 或 4。'), null);
  // A bare letter list and a yes/no question are not options either.
  assert.deepEqual(parse('A. 先改代码\nB. 先补测试\n\n这两条你挑。')?.candidates ?? [], []);
  assert.deepEqual(parse('文件是否存在？\n\n- 是\n- 否')?.candidates ?? [], []);
});

test('G10/G13 and rev2 parser boundaries require actionable choices and preserve selected headers', () => {
  const expected = (question, candidates) => ({ question, candidates, prompt: true, origin: 'explicit-options' });
  for (const [text, result] of [
    [
      '**方案 A：**先改解析器\n**方案 B：**先补回归',
      expected('**方案 A：**先改解析器 **方案 B：**先补回归', ['先改解析器', '先补回归']),
    ],
    [
      '先改解析器，还是先补回归，但这次由你定。',
      expected('先改解析器，还是先补回归，但这次由你定。', ['先改解析器', '先补回归']),
    ],
    [
      '**方案 A：**先改解析器，还是**方案 B：**先补回归，但这次由你定。',
      expected('**方案 A：**先改解析器，还是**方案 B：**先补回归，但这次由你定。', ['先改解析器', '先补回归']),
    ],
    [
      '两条路，麻烦你选 1 或 2：\n\n1. 先改解析器\n\n2. 先补回归\n\n补充说明：预计各需一轮。',
      expected('两条路', ['1', '2']),
    ],
    [
      '可选方案：\n\n1. 先改解析器\n\n2. 先补回归\n\n补充说明：两条都能回滚。',
      expected('可选方案：', ['1', '2']),
    ],
    [
      '下列两条任选一条：\n\n1. 先改解析器\n\n2. 先补回归\n\n以上。',
      expected('下列两条任选一条：', ['先改解析器', '先补回归']),
    ],
    [
      '**两条路，麻烦你选 1 或 2：**\n\n1. **先改解析器**：说明。\n\n2. **先补回归**：说明。',
      expected('两条路', ['1', '2']),
    ],
  ]) assert.deepEqual(parse(text), result, text);

  for (const text of [
    '**方案 A：**成本低\n**方案 B：**风险更小',
    '先改解析器，还是先补回归', // Without a closing question or hand-back, this is not a request.
    '红色，还是蓝色，分别代表什么含义',
    '**方案 A：**成本低，还是**方案 B：**风险更小，分别代表什么含义',
    '下列两条路都能走通：\n\n1. 先改解析器\n\n2. 先补回归\n\n以上。',
    '**执行报告：**\n\n1. 已改解析器\n\n2. 已补回归',
  ]) assert.equal(parse(text), null, text);
});

test('header prose prefixes and the 由 hand-back keep their full drafts', () => {
  const expected = (question, candidates) => ({ question, candidates, prompt: true, origin: 'explicit-options' });
  // Prose before the counted noun used to fall through the anchored header test,
  // which turned these previously supported lists back into plain numbered prose.
  for (const [text, result] of [
    [
      '我整理了一下，给你两个选项：\n1. 先改代码\n2. 先写文档',
      expected('我整理了一下，给你两个选项：', ['先改代码', '先写文档']),
    ],
    [
      '这里有两个选项：\n1. 先改代码\n2. 先写文档',
      expected('这里有两个选项：', ['先改代码', '先写文档']),
    ],
    [
      '下面给你两个方案：\n1. 先改代码\n2. 先写文档',
      expected('下面给你两个方案：', ['先改代码', '先写文档']),
    ],
    // A hand-back fronted by 由 is still grammar, not part of the second option:
    // the draft never keeps a dangling 「，由」.
    [
      '先改代码，还是先写文档，由你来定',
      expected('先改代码，还是先写文档，由你来定', ['先改代码', '先写文档']),
    ],
  ]) assert.deepEqual(parse(text), result, text);

  // The statement form still has to fail even though it counts the same roads.
  for (const text of [
    '下列两条路都能走通：\n1. 先改代码\n2. 先写文档\n\n以上。',
    '以下三个选项：\n1. 先改代码\n2. 先写文档\n3. 先补测试',
    '先改代码，还是先写文档',
  ]) assert.equal(parse(text), null, text);
});
