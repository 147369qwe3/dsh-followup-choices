import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';
import { buildClient } from '../build-client.mjs';

const source = await readFile(new URL('../client.js', import.meta.url), 'utf8');
const screenshot = '**你现在能看到输入框附近的回复选项卡片吗？**\n\nA. 看到了，选项可以点击  \nB. 没看到卡片\n\n请回复 A 或 B。';

// Exercise the shipped factory with the browser's strict registered-module
// boundary. A relative require (the original regression) fails here immediately.
function loadClient() {
  const required = [], states = [], effects = [];
  let hook = 0, descriptor;
  const React = {
    createElement(type, props, ...children) { return { type, props: props || {}, children }; },
    useState(initial) { const key = hook++; if (!(key in states)) states[key] = initial; return [states[key], value => { states[key] = value; }]; },
    useEffect(effect) { effects.push(effect); },
  };
  runInNewContext(source, { window: { __ModuleLoader__: { load(value) { assert.equal(descriptor, undefined); descriptor = value; } } } });
  assert.equal(descriptor.id, '@local/dsh-followup-choices-prototype');
  assert.deepEqual(required, [], 'factory must remain lazy');
  const plugin = descriptor.factory(id => {
    required.push(id);
    if (id === 'react') return React;
    throw Error('Unregistered browser module: ' + id);
  });
  assert.deepEqual(required, ['react']);
  return { plugin, render(Component, props) {
    hook = 0;
    let view = Component(props);
    while (view && typeof view.type === 'function') view = view.type(view.props);
    effects.splice(0).forEach(effect => effect());
    return view;
  } };
}

function applyClient(plugin, language) {
  let Component, registration, dictionaries, localeDisposed = false;
  const cleanups = [];
  plugin.apply({
    effect(effect) { cleanups.push(effect()); },
    locale: {
      register(ns, values) { assert.equal(ns, '@local/dsh-followup-choices-prototype'); assert.ok(values.zh.inserted); dictionaries = values; return () => { localeDisposed = true; }; },
      bind() { return key => language ? dictionaries[language][key] : key; },
    },
    slots: {
      inject(slot, callback) { assert.equal(slot, 'conversation.input.dock'); callback(); },
      register(options, component) { registration = options; Component = component; },
    },
  });
  assert.equal(registration.name, 'conversation.input.dock');
  assert.equal(registration.id, 'followup-choices-prototype');
  assert.equal(registration.order, 20);
  return { Component, dispose() { cleanups.forEach(cleanup => cleanup?.()); assert.equal(localeDisposed, true); } };
}

function elements(view, type) {
  if (!view || typeof view !== 'object') return [];
  return [...(view.type === type ? [view] : []), ...(view.children || []).flat(Infinity).flatMap(child => elements(child, type))];
}

function propsFor(text = screenshot) {
  const reply = { data: { status: 'settled', turn: 1, step: 1, blocks: [{ kind: 'text', text }],
    finalNode: { kind: 'assistant', messageId: 'm1', seq: 10 } } };
  const chat = { nodes: new Map([['m1', reply]]), legacy: { nodes: [] } };
  const input = { phase: 'plain' }, calls = [];
  const span = { start: 2, end: 2, revision: 3 };
  return { chat, input, calls, props: {
    sessionId: 's1', useChat: select => select(chat), useInput: select => select(input),
    inputActions: {
      captureInsertion() { calls.push('capture'); return span; },
      insertText(value, captured) { calls.push(['insertText', value, captured]); return true; },
      submit() { assert.fail('must not submit'); }, send() { assert.fail('must not send'); },
      setDraft() { assert.fail('must not overwrite draft'); },
    },
  } };
}

test('disk bundle t41 and t48 screenshots match parser semantics and draft-only insertion', async () => {
  const cases = await readFile(new URL('./parser.test.mjs', import.meta.url), 'utf8');
  const factory = cases.match(/function explicitScreenshotCases\(\) \{[\s\S]*?\n\}/);
  assert.ok(factory);
  const { positive, negative } = runInNewContext('(' + factory[0] + ')()');
  for (const [text, parsed] of positive) {
    const { plugin, render } = loadClient(), { Component } = applyClient(plugin);
    const scenario = propsFor(text), view = render(Component, scenario.props), buttons = elements(view, 'button');
    assert.equal(elements(view, 'p')[1]?.children[0], parsed.question, text);
    assert.equal(elements(view, 'section')[0]?.props['data-origin'], parsed.origin, text);
    assert.deepEqual(buttons.map(button => button.children[0]), Array.from(parsed.candidates), text);
    assert.deepEqual(scenario.calls, []);
    buttons.forEach((button, n) => {
      button.props.onClick();
      assert.deepEqual(scenario.calls.slice(n * 2), ['capture', ['insertText', parsed.candidates[n], { start: 2, end: 2, revision: 3 }]]);
    });
  }
  for (const text of negative) {
    const { plugin, render } = loadClient(), { Component } = applyClient(plugin), scenario = propsFor(text);
    assert.equal(render(Component, scenario.props), null, text);
    assert.deepEqual(scenario.calls, []);
  }
  for (const [text] of [positive[0], positive[6], positive[12]]) {
    for (const [kind, message] of [['user', 'a和b都可以'], ['user', '接着改构建器吧'], ['steering', '②可以']]) {
      const { plugin, render } = loadClient(), { Component } = applyClient(plugin), scenario = propsFor(text);
      scenario.chat.legacy.nodes.push({ kind, seq: 11, text: message });
      assert.equal(render(Component, scenario.props), null);
      assert.deepEqual(scenario.calls, []);
    }
    for (const state of ['busy', 'stale', 'conflict', 'exception', 'other-session', 'hidden', 'unsettled', 'interrupted']) {
      const { plugin, render } = loadClient(), { Component } = applyClient(plugin), scenario = propsFor(text);
      const reply = scenario.chat.nodes.get('m1');
      if (state === 'busy') scenario.input.phase = 'busy';
      if (state === 'stale') scenario.props.inputActions.captureInsertion = () => null;
      if (state === 'conflict') scenario.props.inputActions.insertText = () => false;
      if (state === 'exception') scenario.props.inputActions.insertText = () => { throw Error('insertion conflict'); };
      if (state === 'other-session') reply.data.sessionId = 's2';
      if (state === 'hidden') reply.visibility = 'hidden';
      if (state === 'unsettled') reply.data.status = 'running';
      if (state === 'interrupted') reply.data.finalNode.interrupted = true;
      const view = render(Component, scenario.props);
      if (['other-session', 'hidden', 'unsettled', 'interrupted'].includes(state)) assert.equal(view, null);
      else {
        const button = elements(view, 'button')[0];
        if (state === 'busy') assert.equal(button.props.disabled, true);
        button.props.onClick();
        assert.equal(scenario.calls.some(call => Array.isArray(call) && call[0] === 'insertText'), false);
      }
    }
  }
});

test('disk bundle restores t43 inline object spans without changing inserted authorization', () => {
  for (const [text, question, candidates] of [
    ['你定：\n- 修改 `回复测试`（一轮）：说明\n- 先停：说明', '你定：', ['修改 回复测试（一轮）', '先停']],
    ['你挑：①修改 `choose__cache__`，保留其他文件；②先停', '你挑：', ['修改 choose__cache__，保留其他文件', '先停']],
    ['你定：\n- 修改「需要我」目录（一轮）：说明\n- 先停：说明', '你定：', ['修改「需要我」目录（一轮）', '先停']],
    ['你挑：①修改「是否存在」目录；②先停', '你挑：', ['修改「是否存在」目录', '先停']],
    ['你定：\n- 修改 **`回复__cache__`**（不删除备份，一轮）：说明\n- 先停：说明', '你定：', ['修改 回复__cache__（不删除备份，一轮）', '先停']],
  ]) {
    const { plugin, render } = loadClient(), { Component } = applyClient(plugin), scenario = propsFor(text);
    const view = render(Component, scenario.props), buttons = elements(view, 'button');
    assert.equal(elements(view, 'p')[1]?.children[0], question);
    assert.deepEqual(buttons.map(button => button.children[0]), candidates);
    assert.deepEqual(scenario.calls, []);
    buttons.forEach((button, index) => {
      button.props.onClick();
      assert.deepEqual(scenario.calls.slice(index * 2), ['capture', ['insertText', candidates[index], { start: 2, end: 2, revision: 3 }]]);
    });
  }
});

test('disk circled choices distinguish factual predicates from operation objects', () => {
  for (const [text, candidates] of [
    ['你挑：①修改已经存在的文件；②先停', ['修改已经存在的文件', '先停']],
    ['你挑：①检查修改文件是否安全；②先停', ['检查修改文件是否安全', '先停']],
    ['你挑：①检查修改文件是否已经完成；②先停', ['检查修改文件是否已经完成', '先停']],
    ['你挑：①修改 **`文件已经完成__cache__`**，保留其他文件；②先停', ['修改 文件已经完成__cache__，保留其他文件', '先停']],
    ['你挑：①修改「文件是否安全」目录；②先停', ['修改「文件是否安全」目录', '先停']],
  ]) {
    const { plugin, render } = loadClient(), { Component } = applyClient(plugin), scenario = propsFor(text);
    const view = render(Component, scenario.props), buttons = elements(view, 'button');
    assert.equal(elements(view, 'p')[1]?.children[0], '你挑：');
    assert.equal(elements(view, 'section')[0]?.props['data-origin'], 'explicit-options');
    assert.deepEqual(buttons.map(button => button.children[0]), candidates);
    assert.deepEqual(scenario.calls, []);
    buttons.forEach((button, index) => {
      button.props.onClick();
      assert.deepEqual(scenario.calls.slice(index * 2), ['capture', ['insertText', candidates[index], { start: 2, end: 2, revision: 3 }]]);
    });
  }
  for (const value of ['修改文件已经完成', '修改过的文件已经存在', '修改文件是否安全']) {
    const { plugin, render } = loadClient(), { Component } = applyClient(plugin), scenario = propsFor('你挑：①修复；②' + value + '；③先停');
    assert.equal(render(Component, scenario.props), null);
    assert.deepEqual(scenario.calls, []);
  }
});

test('committed artifact is the deterministic self-contained build', async () => {
  assert.equal(source, await buildClient());
  assert.equal(await buildClient(), await buildClient());
});

test('browser factory loads, applies dock, renders screenshot choices and inserts draft only', () => {
  const { plugin, render } = loadClient();
  const { Component, dispose } = applyClient(plugin);
  const { props, calls } = propsFor();
  const view = render(Component, props), buttons = elements(view, 'button');
  assert.deepEqual(buttons.map(button => button.children[0]), ['A', 'B']);
  assert.equal(elements(view, 'p')[1].children[0], '你现在能看到输入框附近的回复选项卡片吗？');
  for (const button of buttons) { assert.equal(button.props.type, 'button'); assert.equal(button.props.disabled, false); }
  buttons[0].props.onClick();
  assert.deepEqual(calls, ['capture', ['insertText', 'A', { start: 2, end: 2, revision: 3 }]]);
  assert.equal(elements(render(Component, props), 'p').at(-1).children[0], 'inserted');
  dispose();
});

const repairQuestion = '是否继续修复这两项，并重新独立评审？';
const repairReply = '评审发现的两处问题需要修复，但**团队门禁暂停了自动修复流程，需要你确认一次**。\n\n上轮 finding 使用短路径，实际文件是 followup-choices-prototype/parser.js。\n\n' + repairQuestion
  + '\n\n- **R1**：恢复 `回复‘选择红色’即可` 等合法指令。\n- **R2**：阻止“下面是一段示例”等说明文字误生成卡片。\n\n继续后仍不自动 commit 或推送。目前浏览器加载已通过，完整验收尚未通过。';

function assertDraftButtons(text, expected) {
  const { plugin, render } = loadClient();
  const { Component } = applyClient(plugin);
  const { props, calls } = propsFor(text);
  const buttons = elements(render(Component, props), 'button');
  assert.deepEqual(buttons.map(button => button.children[0]), expected);
  buttons.forEach((button, index) => {
    button.props.onClick();
    assert.deepEqual(calls.slice(index * 2), ['capture', ['insertText', expected[index], { start: 2, end: 2, revision: 3 }]]);
  });
}

test('shipped component accepts literal reply values with prompt words and inserts only drafts', () => {
  for (const value of ['选择红色', '采用方案 A', '要我继续', '回复测试']) assertDraftButtons(`回复‘${value}’即可`, [value]);
});

test('shipped component offers the complete repair confirmation with trailing notes', () => {
  assertDraftButtons(repairReply, ['继续修复这两项，并重新独立评审', '暂不继续']);
  assertDraftButtons('已修改说明。\n\n| 项目 | 状态 |\n| --- | --- |\n| 示例保护 | 已修复 |\n\n' + screenshot, ['A', 'B']);
});

test('shipped component hides literal and natural confirmations inside examples, quotations and code', () => {
  const { plugin, render } = loadClient();
  const { Component } = applyClient(plugin);
  for (const prompt of ['回复‘选择红色’即可', '回复‘采用方案 A’即可', '回复‘要我继续’即可', '回复‘回复测试’即可', screenshot, repairQuestion, repairReply]) {
    for (const text of ['下面是一段示例：\n\n' + prompt, '以下示例：\n\n' + prompt, '## 示例\n\n' + prompt,
      prompt.split('\n').map(line => '> ' + line).join('\n'), '“' + prompt + '”', '```text\n' + prompt + '\n```', '`' + prompt.replace(/\n/g, ' ') + '`']) {
      const scenario = propsFor(text);
      assert.equal(render(Component, scenario.props), null, text);
      assert.deepEqual(scenario.calls, []);
    }
  }
  for (const text of ['是否所有修复都需要独立评审？', '是否继续修复这两项，并重新独立评审是必要的？']) assert.equal(render(Component, propsFor(text).props), null);
});

test('bundle renders general confirmations and natural alternatives as draft-only buttons', () => {
  assertDraftButtons('要我把这些日志整理成文档吗？说明：原文件保留。', ['把这些日志整理成文档', '暂不整理']);
  assertDraftButtons('先处理图片还是表格？我会从你选的部分开始。', ['先处理图片', '先处理表格']);
  // An explicit choose verb introduces wrapped alternatives; neither the verb nor
  // the wrapping quotes belong to an option (field report on 2026-12-14).
  assertDraftButtons('你选「改单模型重跑」还是「按原方式重试」？', ['改单模型重跑', '按原方式重试']);
  assertDraftButtons('你要处理图片还是表格？', ['处理图片', '处理表格']);
  assertDraftButtons('改单模型重跑还是按原方式重试？', ['改单模型重跑', '按原方式重试']);
  // Approved migration: old ['1','2']; no explicit numeric reply code, so retain action bodies.
  assertDraftButtons('你希望先做哪一项？\n1）检查\n2）修复\n\n选好后继续。', ['检查', '修复']);
});

test('bundle renders a numbered path list when the reply asks for 1 or 2', () => {
  // Field report 2026-12-14: 「两条路，你挑一条：」 used a counter the intent did
  // not know, and the instruction 「你回一个「1」或「2」」 used the short verb with a
  // filler and quoted labels, so this reply produced no card at all.
  const numberedPaths = `两条路，你挑一条：

1. **你点一遍，我出清单**：验收负责人给你一张「填哪个框、填什么值、点哪个按钮、应该看到什么」的表，你在界面上照做，截图贴回来；5 分钟能完事，证据最硬。

2. **我走后端，标清楚**：我在后端调用同一条计算链路，把结果和草稿写进 试用草稿/，验收报告里明写「非界面操作，界面只做了可达性核查」。省你的事，但严格说不是界面验收。

你回一个「1」或「2」就行。我这边先把不依赖界面的部分推着走：A2 候选回源原 PDF、草稿目录可用性、参数冻结。`;
  assertDraftButtons(numberedPaths, ['1', '2']);
  assertDraftButtons('你挑一条：\n\n1. 修复构建器\n\n2. 先暂停\n\n请回复「1」或「2」。', ['1', '2']);
  // The instruction may also be written into the header, and a declared option
  // header needs none at all; both still render a card in the dock.
  assertDraftButtons('两条路，回 1 或 2 告诉我：\n\n1. **你点一遍，我出清单**：说明。\n\n2. **我走后端，标清楚**：说明。', ['1', '2']);
  assertDraftButtons('可选项：\n\n1. **你点一遍，我出清单**：说明。\n\n2. **我走后端，标清楚**：说明。', ['1', '2']);
  // A choice-headed numbered list proves itself even without an instruction: the
  // header asks which way to go, so the prose items become the drafts.
  assertDraftButtons('你挑一条：\n\n1. 你点一遍，我出清单\n\n2. 我走后端，标清楚',
    ['你点一遍，我出清单', '我走后端，标清楚']);
  // A plain list header is not a choice, so an unknown-intent list still draws nothing.
  assertDraftButtons('清单：\n\n1. 你点一遍，我出清单\n\n2. 我走后端，标清楚', []);
});

test('bundle repair preserves negative constraints and confirmation scope', () => {
  assertDraftButtons('要我不删除备份，只清理临时文件吗？', ['不删除备份，只清理临时文件', '暂不执行']);
  assertDraftButtons('如果备份失败，要我不删除原文件吗？', ['如果备份失败，不删除原文件', '暂不执行']);
  assertDraftButtons('你需要我继续整理报告吗？\n\n执行步骤：\n1. 备份原文件\n2. 修改副本', ['继续整理报告', '暂不继续']);
  assertDraftButtons('你想先看摘要还是先看原文？', ['先看摘要', '先看原文']);
  assertDraftButtons('你现在希望先看报告还是先看日志？', ['先看报告', '先看日志']);
  assertDraftButtons('要我继续生成报告吗？\n\n> 附注：原文件不会改动。', ['继续生成报告', '暂不继续']);
  assertDraftButtons('要我继续生成报告吗？\n\n> 要我删除备份吗？', ['继续生成报告', '暂不继续']);
});

test('bundle repair rejects factual judgments, personal lists and prohibited literal replies', () => {
  const { plugin, render } = loadClient(), { Component } = applyClient(plugin);
  for (const text of ['你住在北京吗？\nA. 是\nB. 不是', '要我删除备份是否安全？', '使用红色还是蓝色表示什么含义？', '选择删除还是保留有什么区别？', '不需要回复‘继续’即可', '别回复‘继续’即可', '禁止回复‘继续’即可', '你现在用 Windows 还是 macOS？',
    '你选哪个文件夹？']) {
    const scenario = propsFor(text);
    assert.equal(render(Component, scenario.props), null, text);
    assert.deepEqual(scenario.calls, []);
  }
  // A bare noun pair after a choose verb now offers both nouns as drafts.
  assertDraftButtons('你选图片还是表格？', ['图片', '表格']);
  assertDraftButtons('如果确认无误，回复‘选择红色’即可', ['选择红色']);
});

test('bundle reply-label instructions cannot invent a choice owner', () => {
  const declarative = '**你现在能看到输入框附近的回复选项卡片。**\n\nA. 看到了，选项可以点击\nB. 没看到卡片\n\n请回复 A 或 B。';
  const numberedTitle = '你挑一条路：\n\n1. 修复构建器\n\n2. 先暂停\n\n请回复1或2。';
  const { plugin, render } = loadClient(), { Component } = applyClient(plugin);
  for (const text of [declarative, numberedTitle]) {
    const scenario = propsFor(text);
    assert.equal(render(Component, scenario.props), null, text);
    assert.deepEqual(scenario.calls, []);
  }
  assertDraftButtons(screenshot, ['A', 'B']);
});

test('bundle round3 distinguishes request objects from factual predicates and selected state', () => {
  assertDraftButtons('要我检查已经下载的文件吗？', ['检查已经下载的文件', '暂不检查']);
  assertDraftButtons('要我整理你已经提供的资料，还是先检查引用？', ['整理你已经提供的资料', '先检查引用']);
  assertDraftButtons('要我整理这份关于原理的文档吗？', ['整理这份关于原理的文档', '暂不整理']);
  assertDraftButtons('需要我把失败原因整理成文档吗？', ['把失败原因整理成文档', '暂不整理']);
  assertDraftButtons('你想选择 PDF 还是 Word？', ['PDF', 'Word']);
  const { plugin, render } = loadClient(), { Component } = applyClient(plugin);
  for (const text of ['你选择的文件是 PDF 还是 Word？', '你选用的格式是 PDF 还是 Word？', '你已经下载文件了吗？', '失败原因是什么？', '要我检查已经下载的文件是否安全？', '使用红色还是蓝色表示什么含义？']) assert.equal(render(Component, propsFor(text).props), null, text);
});

test('bundle round4 excludes relational facts and shares operation alternative heads', () => {
  const { plugin, render } = loadClient(), { Component } = applyClient(plugin);
  for (const text of ['要我删除的文件是否存在？', '需要我删除的文件是不是还存在？', '要我删除的文件还在吗？', '是否删除临时文件会导致数据丢失？', '是否导出 PDF 会造成格式变化？', '要我删除备份会不会导致数据丢失？']) assert.equal(render(Component, propsFor(text).props), null, text);
  for (const head of ['需要我', '你需要我', '要不要我']) for (const join of ['，还是', '，或者']) assertDraftButtons(`${head}导出 PDF${join}保留 Word？`, ['导出 PDF', '保留 Word']);
  assertDraftButtons('要我整理会导致数据丢失的原因吗？', ['整理会导致数据丢失的原因', '暂不整理']);
  assertDraftButtons('要我删除已经下载的临时文件吗？', ['删除已经下载的临时文件', '暂不删除']);
});

test('bundle round4 distinguishes prohibited literals from literal prohibition operands', () => {
  const { plugin, render } = loadClient(), { Component } = applyClient(plugin);
  for (const head of ['请勿', '勿', '请勿再', '勿直接', '别', '禁止', '不要']) assert.equal(render(Component, propsFor(head + '回复‘继续’即可').props), null, head);
  for (const value of ['请勿删除', '勿回复', '禁止发送', '不要删除备份']) assertDraftButtons(`回复‘${value}’即可`, [value]);
});

test('bundle current-session-verbatim m01882 associates the actual question and A/B list', async () => {
  // source.kind=current-session-verbatim; source.locator=m01882. Share the exact
  // template data from the parser regression without importing its test module.
  const cases = await readFile(new URL('./parser.test.mjs', import.meta.url), 'utf8');
  const literal = cases.match(/const currentSessionReply = (`[\s\S]*?`);/);
  assert.ok(literal, 'verbatim conversation must remain available');
  const original = runInNewContext(literal[1]);
  const variants = [original,
    '- 报告问题一\n- 报告问题二\n\n你希望接下来怎么处理？\n\nA. 继续修复\nB. 暂停\n\n请回复 A 或 B。',
    original.replace('你希望接下来怎么处理？', '你更倾向哪个？'),
    original.replace(/\n\n/g, '\n'),
    original.replace('- **事实问句误触发**', '1. **事实问句误触发**').replace('- **二选一没有拆开**', '2. **二选一没有拆开**').replace('- **禁止回复仍出按钮**', '3. **禁止回复仍出按钮**'),
  ];
  for (const text of variants) {
    const { plugin, render } = loadClient(), { Component } = applyClient(plugin);
    const { props, calls } = propsFor(text);
    const view = render(Component, props), buttons = elements(view, 'button');
    assert.equal(elements(view, 'p')[1].children[0], text.includes('你更倾向哪个？') ? '你更倾向哪个？' : '你希望接下来怎么处理？');
    assert.deepEqual(buttons.map(button => button.children[0]), ['A', 'B']);
    buttons[0].props.onClick();
    assert.deepEqual(calls, ['capture', ['insertText', 'A', { start: 2, end: 2, revision: 3 }]]);
  }
});

test('bundle retains an owned A/B list across an unrelated trailing factual question', () => {
  const { plugin, render } = loadClient(), { Component } = applyClient(plugin);
  for (const tail of ['文件是否存在？', '你住在北京吗？', '为什么网络会超时？']) {
    const { props } = propsFor('你希望接下来怎么处理？\nA. 继续修复\nB. 暂停\n\n' + tail);
    const view = render(Component, props);
    assert.equal(elements(view, 'p')[1].children[0], '你希望接下来怎么处理？');
    assert.deepEqual(elements(view, 'button').map(button => button.children[0]), ['A', 'B']);
  }
  for (const text of ['文件是否存在？\nA. 是\nB. 否', '可选方案：\nA. 是\nB. 否\n\n你住在北京吗？']) assert.equal(render(Component, propsFor(text).props), null, text);
  const later = render(Component, propsFor('你希望接下来怎么处理？\nA. 继续修复\nB. 暂停\n\n文件是否存在？\n\n你选哪个？\n1. 检查\n2. 等待').props);
  assert.equal(elements(later, 'p')[1].children[0], '你选哪个？');
  // Approved migration: old ['1','2'] -> action bodies; no numeric reply instruction.
  assert.deepEqual(elements(later, 'button').map(button => button.children[0]), ['检查', '等待']);
});

test('disk bundle m02126 and adjacent inline reply variants render their request and only A/B drafts', async () => {
  const cases = await readFile(new URL('./parser.test.mjs', import.meta.url), 'utf8');
  const literal = cases.match(/const inlineSessionReply = (`[\s\S]*?`);/);
  assert.ok(literal);
  const original = runInNewContext(literal[1]);
  const request = '请你回复 A：继续修复忙碌提示并独立复核，或 B：保持当前版本，先在页面试用。';
  for (const text of [original, original.replace(/\*\*/g, ''), original.replace('，或 **B', '，\n或 **B'),
    original + '\n\n文件是否存在？', request.replace(/：/g, ': '), request.replace('，或 B', ', 或 B'),
    '请你回复\nA：继续修复\nB：保持当前版本。', '请回复：A：继续修复，B：暂停。', '请您回复 A：先看摘要；或者 B：先看原文。']) {
    const { plugin, render } = loadClient(), { Component } = applyClient(plugin);
    const { props, calls } = propsFor(text);
    const view = render(Component, props);
    const expected = text.startsWith('请') ? text.replace(/\s+/g, ' ').trim() : text.includes('，\n或') ? request.replace('，或', '， 或') : request;
    assert.equal(elements(view, 'p')[1]?.children[0], expected);
    assert.deepEqual(elements(view, 'button').map(button => button.children[0]), ['A', 'B']);
    elements(view, 'button')[1].props.onClick();
    assert.deepEqual(calls, ['capture', ['insertText', 'B', { start: 2, end: 2, revision: 3 }]]);
  }
  const { plugin, render } = loadClient(), { Component } = applyClient(plugin);
  for (const text of ['你住在北京吗？请回复 A：是，或 B：否。', '文件是否存在？\n请回复 A：是，或 B：否。',
    '> ' + request, '示例：\n' + request, '“' + request + '”', '`' + request + '`', '请勿回复 A：继续，或 B：暂停。']) assert.equal(render(Component, propsFor(text).props), null, text);
});

test('disk bundle accepts inline point markers and rejects prose periods and incomplete options', () => {
  for (const marker of ['.', '．', '、', ')', '）', ':', '：']) {
    for (const gap of ['，或 ', ', 或 ', '\n']) {
      const question = `请回复 A${marker} 继续修复${gap}B${marker} 暂停。`;
      const { plugin, render } = loadClient(), { Component } = applyClient(plugin);
      const { props, calls } = propsFor('状态说明。' + question + '\n\n后续说明。');
      const view = render(Component, props);
      assert.equal(elements(view, 'p')[1]?.children[0], question.replace(/\s+/g, ' ').trim());
      assert.deepEqual(elements(view, 'button').map(button => button.children[0]), ['A', 'B']);
      elements(view, 'button')[0].props.onClick();
      assert.deepEqual(calls, ['capture', ['insertText', 'A', { start: 2, end: 2, revision: 3 }]]);
    }
  }
  const { plugin, render } = loadClient(), { Component } = applyClient(plugin);
  for (const text of ['请回复 A. 继续，或 A. 暂停。', '请回复 A. ，或 B. 暂停。', '请回复 A. 继续，或 B. 。',
    '请回复 A. 完成说明。B. 后续说明。', '普通说明 A. 继续，或 B. 暂停。', '请回复 v1.2 或 v2.3。', '请回复 C:/work/a.txt 或 D:/work/b.txt。', String.raw`请回复 C:\work\a.txt 或 D:\work\b.txt。`,
    '你住在哪里？请回复 A. 北京，或 B. 上海。', '> 请回复 A. 继续，或 B. 暂停。', '示例：\n请回复 A. 继续，或 B. 暂停。',
    '“请回复 A. 继续，或 B. 暂停。”', '`请回复 A. 继续，或 B. 暂停。`']) assert.equal(render(Component, propsFor(text).props), null, text);
  assertDraftButtons('请回复 A. 检查 v1.2 和 C:/work/a.txt，或 B. 保留 v2.3。', ['A', 'B']);
});

test('disk bundle screenshot-transcription m02305 renders the natural question and A/B/C drafts', async () => {
  const cases = await readFile(new URL('./parser.test.mjs', import.meta.url), 'utf8');
  const literal = cases.match(/const longSuggestionReply = (`[\s\S]*?`);/);
  assert.ok(literal, 'screenshot transcription remains available');
  const original = runInNewContext(literal[1]);
  const { plugin, render } = loadClient(), { Component } = applyClient(plugin);
  const { props, calls } = propsFor(original);
  const view = render(Component, props);
  assert.equal(elements(view, 'p')[1]?.children[0], '你定哪个？');
  assert.deepEqual(elements(view, 'button').map(button => button.children[0]), ['A', 'B', 'C']);
  elements(view, 'button')[2].props.onClick();
  assert.deepEqual(calls, ['capture', ['insertText', 'C', { start: 2, end: 2, revision: 3 }]]);
});

test('disk bundle long labeled rows and recommendation bridges preserve choice ownership', () => {
  const list = '- **A. 先试点**：' + '完整说明保持在候选内部。'.repeat(25)
    + '\n- **B. 全部展开**：' + '按文件分工。'.repeat(35) + '\n- **C. 暂停**：等待条件。';
  for (const [bridge, question] of [['', '你定哪个？'], ['我倾向 A：成本较小。', '你选哪项？'],
    ['我更推荐方案 B：预计两轮。', '您决定哪一项？'], ['我们建议 C：先等待。', '你来定哪个？']]) {
    for (const body of [list, list.replace(/\*\*/g, '').replace(/^- /gm, '* ')]) {
      const text = body + '\n\n' + bridge + '\n' + question + '决定后再执行。';
      const { plugin, render } = loadClient(), { Component } = applyClient(plugin);
      const { props } = propsFor(text), view = render(Component, props);
      assert.equal(elements(view, 'p')[1]?.children[0], question);
      assertDraftButtons(text, ['A', 'B', 'C']);
    }
  }
  const { plugin, render } = loadClient(), { Component } = applyClient(plugin);
  for (const text of [list, list + '\n我倾向 A：成本小。', list + '\n我倾向 A：成本小。文件是否存在？',
    list + '\n我倾向 A：成本小。你住在哪里？', list + '\n普通报告已结束。你定哪个？',
    list + '\n我倾向 D：另一个方案。你定哪个？', '执行步骤：\n' + list + '\n你定哪个？',
    '问题清单：\n' + list + '\n你定哪个？', '示例：\n' + list + '\n你定哪个？',
    '“' + list + '\n你定哪个？”', '```\n' + list + '\n你定哪个？\n```']) assert.equal(render(Component, propsFor(text).props), null, text);
  const later = render(Component, propsFor(list + '\n我倾向 A：先验证。你选哪个？\n1. 新摘要\n2. 新原文').props);
  assert.equal(elements(later, 'p')[1]?.children[0], '你选哪个？');
  assert.deepEqual(elements(later, 'button').map(button => button.children[0]), ['1', '2']);
});

test('disk bundle multi-paragraph recommendations preserve bounded list ownership', () => {
  const list = 'A. 两页试点\nB. 全族展开\nC. 暂时搁置';
  for (const bridge of ['我倾向 A：成本小。\n\n我推荐 A：先验证方向。',
    '我倾向 A：成本小。\n\n方案 A 的成本可控，失败也只亏一轮。',
    '我们建议 A：先验证。\n\n我更推荐方案 B：输入齐全。\n\n我倾向 C：也可以等。',
    Array(4).fill('我推荐 A：先验证。').join('\n\n')]) {
    const text = list + '\n\n' + bridge + '你定哪个？';
    const { plugin, render } = loadClient(), { Component } = applyClient(plugin);
    const view = render(Component, propsFor(text).props);
    assert.equal(elements(view, 'p')[1]?.children[0], '你定哪个？');
    assert.deepEqual(elements(view, 'button').map(button => button.children[0]), ['A', 'B', 'C']);
    assertDraftButtons(text, ['A', 'B', 'C']);
  }
  const { plugin, render } = loadClient(), { Component } = applyClient(plugin);
  for (const bridge of ['我倾向 A：成本小。\n\n报告到此结束。\n\n我推荐 A：先验证。',
    '我倾向 A：成本小。\n\n## 新的决定\n\n我推荐 A：先验证。',
    '我倾向 A：成本小。\n\n- 先备份\n- 再执行\n\n我推荐 A：先验证。',
    '我倾向 A：成本小。\n\n文件是否存在？\n\n我推荐 A：先验证。',
    '我倾向 A：成本小。\n\n方案 D 的成本更小。',
    Array(5).fill('我推荐 A：先验证。').join('\n\n'),
    '我倾向 A：' + '说明。'.repeat(210) + '\n\n我推荐 A：先验证。'])
    assert.equal(render(Component, propsFor(list + '\n\n' + bridge + '你定哪个？').props), null, bridge);
});

test('disk bundle renders tier screenshot and bounded table choices as draft-only labels', async () => {
  const cases = await readFile(new URL('./parser.test.mjs', import.meta.url), 'utf8');
  const literal = cases.match(/const tierScreenshotReply = (`[\s\S]*?`);/);
  const factory = cases.match(/function tierChoiceCases\(\) \{[\s\S]*?\n\}/);
  assert.ok(literal && factory);
  const screenshotText = runInNewContext(literal[1]);
  const { table, question, positive, negative } = runInNewContext('(' + factory[0] + ')()');
  for (const text of [screenshotText, ...positive]) {
    const { plugin, render } = loadClient(), { Component } = applyClient(plugin);
    const scenario = propsFor(text), view = render(Component, scenario.props);
    const expectedQuestion = text.endsWith('你想选哪档？') ? '你想选哪档？' : text.endsWith('您决定哪一档？') ? '您决定哪一档？' : text.endsWith('你定哪档？') ? '你定哪档？' : question;
    assert.equal(elements(view, 'p')[1].children[0], expectedQuestion);
    assert.equal(elements(view, 'section')[0].props['data-origin'], 'explicit-options');
    assertDraftButtons(text, text.includes('| H |') ? ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'] : text.includes('| A |') ? ['A', 'B'] : ['A', 'B', 'C']);
  }
  for (const text of negative) {
    const { plugin, render } = loadClient(), { Component } = applyClient(plugin);
    const scenario = propsFor(text);
    assert.equal(render(Component, scenario.props), null, text);
    assert.deepEqual(scenario.calls, []);
  }
  assertDraftButtons(table + '\n' + question + '\n1. 新摘要\n2. 新原文', ['1', '2']);
  assertDraftButtons('你选哪个？\nA. 旧方案\nB. 旧方向\n' + question + '\n' + table, ['A', 'B', 'C']);
  for (const state of ['busy', 'consumed', 'capture-null', 'insert-false', 'other-session']) {
    const { plugin, render } = loadClient(), { Component } = applyClient(plugin);
    const scenario = propsFor(screenshotText);
    if (state === 'busy') scenario.input.phase = 'running';
    if (state === 'consumed') scenario.chat.legacy.nodes.push({ kind: 'user', seq: 11 });
    if (state === 'other-session') scenario.chat.nodes.get('m1').data.sessionId = 's2';
    if (state === 'capture-null') scenario.props.inputActions.captureInsertion = () => { scenario.calls.push('capture'); return null; };
    if (state === 'insert-false') scenario.props.inputActions.insertText = () => { scenario.calls.push('insert'); return false; };
    const view = render(Component, scenario.props);
    if (state === 'consumed' || state === 'other-session') { assert.equal(view, null); continue; }
    const buttons = elements(view, 'button');
    if (state === 'busy') assert.ok(buttons.every(button => button.props.disabled));
    buttons[0].props.onClick();
    assert.deepEqual(scenario.calls, state === 'busy' ? [] : state === 'capture-null' ? ['capture'] : ['capture', 'insert']);
    if (state !== 'busy') assert.equal(elements(render(Component, scenario.props), 'p').at(-1).children[0], 'changed');
  }
});

test('disk bundle conditional screenshot and scope variants render exact draft-only confirmations', async () => {
  const cases = await readFile(new URL('./parser.test.mjs', import.meta.url), 'utf8');
  const literal = cases.match(/const conditionalScreenshotReply = (`[\s\S]*?`);/);
  const factory = cases.match(/function conditionalConfirmationCases\(\) \{[\s\S]*?\n\}/);
  assert.ok(literal && factory);
  const screenshotText = runInNewContext(literal[1]);
  const { positive, negative, expected } = runInNewContext('(' + factory[0] + ')()');
  for (const [text, parsed] of [[screenshotText, expected], ...positive]) {
    const { plugin, render } = loadClient(), { Component, dispose } = applyClient(plugin);
    const scenario = propsFor(text), view = render(Component, scenario.props);
    assert.equal(elements(view, 'p')[1]?.children[0], parsed.question, text);
    assert.equal(elements(view, 'section')[0]?.props['data-origin'], parsed.origin, text);
    const buttons = elements(view, 'button');
    assert.deepEqual(buttons.map(button => button.children[0]), Array.from(parsed.candidates), text);
    assert.deepEqual(scenario.calls, [], 'rendering never grants consent');
    buttons.forEach((button, index) => {
      assert.equal(button.props.disabled, false);
      button.props.onClick();
      assert.deepEqual(scenario.calls.slice(index * 2), ['capture', ['insertText', parsed.candidates[index], { start: 2, end: 2, revision: 3 }]]);
    });
    dispose();
  }
  for (const text of negative) {
    const { plugin, render } = loadClient(), { Component } = applyClient(plugin);
    const scenario = propsFor(text);
    assert.equal(render(Component, scenario.props), null, text);
    assert.deepEqual(scenario.calls, []);
  }
});

test('disk bundle conditional scope preserves formatted objects exactly before draft insertion', () => {
  const m = '你要是同意，我就按这个范围开工；不同意就说「B」，我照你说的做，不争。';
  for (const [scope, expected] of [['只修改 `parser.js`，保留其他文件', '只修改 parser.js，保留其他文件'],
    ['只整理「旧目录」，保留原文件', '只整理「旧目录」，保留原文件'],
    ['只修改 parser.js，保留其他文件', '只修改 parser.js，保留其他文件']]) {
    const { plugin, render } = loadClient(), { Component } = applyClient(plugin);
    const scenario = propsFor('我的选择：A，' + scope + '。' + m), view = render(Component, scenario.props);
    assert.equal(elements(view, 'p')[1].children[0], '我的选择：A，' + expected + '。' + m);
    const buttons = elements(view, 'button');
    assert.deepEqual(buttons.map(button => button.children[0]), ['同意，' + expected + '，按这个范围开工', 'B']);
    buttons[0].props.onClick();
    assert.deepEqual(scenario.calls, ['capture', ['insertText', '同意，' + expected + '，按这个范围开工', { start: 2, end: 2, revision: 3 }]]);
  }
});

test('disk bundle conditional code objects keep literal stars and underscores in every draft', () => {
  const m = '你要是同意，我就按这个范围开工；不同意就说「B」，我照你说的做，不争。';
  for (const object of ['__cache__', 'src/**/test/**/*.js', 'a**b**.json']) {
    for (const formatted of ['`' + object + '`', '**`' + object + '`**', '__`' + object + '`__']) {
      const { plugin, render } = loadClient(), { Component } = applyClient(plugin);
      const scenario = propsFor('我的选择：A，只修改 ' + formatted + '，保留其他文件。' + m);
      const view = render(Component, scenario.props);
      const expected = ['同意，只修改 ' + object + '，保留其他文件，按这个范围开工', 'B'];
      assert.equal(elements(view, 'p')[1].children[0], '我的选择：A，只修改 ' + object + '，保留其他文件。' + m);
      assert.equal(elements(view, 'section')[0].props['data-origin'], 'confirmation');
      const buttons = elements(view, 'button');
      assert.deepEqual(buttons.map(button => button.children[0]), expected);
      buttons.forEach((button, index) => {
        button.props.onClick();
        assert.deepEqual(scenario.calls.slice(index * 2), ['capture', ['insertText', expected[index], { start: 2, end: 2, revision: 3 }]]);
      });
    }
  }
});

test('disk bundle rejects same-paragraph prohibition and reporting without blocking a fresh request', () => {
  const m = '你要是同意，我就按这个范围开工；不同意就说「B」，我照你说的做，不争。';
  for (const limit of ['请勿回复B。', '不要回复B。', '无需回复B。', '先别同意。', '如果你还没核验，别同意。']) {
    for (const text of [limit + '\n' + m, m + '\n' + limit]) {
      const { plugin, render } = loadClient(), { Component } = applyClient(plugin);
      const scenario = propsFor(text);
      assert.equal(render(Component, scenario.props), null, text);
      assert.deepEqual(scenario.calls, []);
    }
    assertDraftButtons(limit + '\n\n' + m, ['同意，按这个范围开工', 'B']);
    assertDraftButtons(limit + '\n回到当前请求：' + m, ['同意，按这个范围开工', 'B']);
  }
  for (const introduction of ['原话如下。', '记录内容：']) {
    const { plugin, render } = loadClient(), { Component } = applyClient(plugin);
    assert.equal(render(Component, propsFor(introduction + '\n' + m).props), null);
    assertDraftButtons(introduction + '\n实际请求：' + m, ['同意，按这个范围开工', 'B']);
  }
});

test('disk bundle conditional confirmations retain timing, session and insertion guards', async () => {
  const cases = await readFile(new URL('./parser.test.mjs', import.meta.url), 'utf8');
  const literal = cases.match(/const conditionalScreenshotReply = (`[\s\S]*?`);/);
  assert.ok(literal);
  const text = runInNewContext(literal[1]);
  for (const state of ['busy', 'user', 'steering', 'earlier-user', 'other-session', 'unsettled', 'nonfinal', 'hidden', 'interrupted', 'capture-null', 'capture-throw', 'insert-false', 'insert-throw']) {
    const { plugin, render } = loadClient(), { Component } = applyClient(plugin);
    const scenario = propsFor(text), reply = scenario.chat.nodes.get('m1');
    if (state === 'busy') scenario.input.phase = 'running';
    if (state === 'user' || state === 'steering') scenario.chat.legacy.nodes.push({ kind: state, seq: 11 });
    if (state === 'earlier-user') scenario.chat.legacy.nodes.push({ kind: 'user', seq: 9 });
    if (state === 'other-session') reply.data.sessionId = 's2';
    if (state === 'unsettled') reply.data.status = 'running';
    if (state === 'nonfinal') reply.data.finalNode.kind = 'tool';
    if (state === 'hidden') reply.visibility = 'hidden';
    if (state === 'interrupted') reply.data.finalNode.interrupted = true;
    if (state.startsWith('capture-')) scenario.props.inputActions.captureInsertion = () => { scenario.calls.push('capture'); if (state === 'capture-throw') throw Error('capture'); return null; };
    if (state.startsWith('insert-')) scenario.props.inputActions.insertText = () => { scenario.calls.push('insert'); if (state === 'insert-throw') throw Error('insert'); return false; };
    const view = render(Component, scenario.props);
    if (['user', 'steering', 'other-session', 'unsettled', 'nonfinal', 'hidden', 'interrupted'].includes(state)) {
      assert.equal(view, null, state); assert.deepEqual(scenario.calls, []); continue;
    }
    const buttons = elements(view, 'button');
    assert.equal(buttons.length, 2, state);
    assert.ok(buttons.every(button => button.props.disabled === (state === 'busy')));
    buttons[0].props.onClick();
    if (state === 'earlier-user') {
      assert.deepEqual(scenario.calls, ['capture', ['insertText', '同意，限定在带轮库 + 校验器，一轮交付，按这个范围开工', { start: 2, end: 2, revision: 3 }]]); continue;
    }
    assert.deepEqual(scenario.calls, state === 'busy' ? [] : state.startsWith('capture-') ? ['capture'] : ['capture', 'insert']);
    if (state !== 'busy') assert.equal(elements(render(Component, scenario.props), 'p').at(-1).children[0], state.endsWith('throw') ? 'failed' : 'changed');
  }
});

test('bundle marks processing drafts as plugin suggestions', () => {
  const { plugin, render } = loadClient();
  const { Component } = applyClient(plugin);
  const { props } = propsFor('你想怎么处理这份草稿？');
  const view = render(Component, props);
  assert.equal(elements(view, 'section')[0].props['data-origin'], 'plugin-suggestion');
  assert.equal(elements(view, 'p')[0].children[0], 'suggestionLabel');
  assert.deepEqual(elements(view, 'button').map(button => button.children[0]), ['先给我一个修改方案', '先列出可以调整的地方']);
});

test('bundle explains busy state before interaction and clears it on recovery in both locales', () => {
  for (const language of ['zh', 'en']) {
    const { plugin, render } = loadClient(), { Component } = applyClient(plugin, language);
    const scenario = propsFor();
    for (const phase of ['submitting', 'running', 'plain', 'busy', 'plain']) {
      scenario.input.phase = phase;
      const view = render(Component, scenario.props);
      const buttons = elements(view, 'button');
      const statuses = elements(view, 'p').filter(p => p.props.role === 'status');
      assert.ok(buttons.every(button => button.props.disabled === (phase !== 'plain')));
      assert.equal(statuses.length, phase === 'plain' ? 0 : 1);
      if (statuses.length) assert.equal(statuses[0].children[0], language === 'zh' ? '当前输入框正忙，请稍后再试。' : 'The input is busy. Try again shortly.');
      const hint = elements(view, 'p').find(p => p.props.className === 'dfc-hint').children[0];
      assert.match(hint, language === 'zh' ? /点击只填入草稿.*自行发送/ : /Click to fill the draft.*send it yourself/);
      assert.deepEqual(scenario.calls, [], 'rendering never writes or sends');
    }
    // Even a stale/manual handler call while busy cannot leave a sticky busy
    // click notice once the input returns to plain.
    scenario.input.phase = 'busy';
    elements(render(Component, scenario.props), 'button')[0].props.onClick();
    assert.deepEqual(scenario.calls, []);
    scenario.input.phase = 'plain';
    assert.equal(elements(render(Component, scenario.props), 'p').filter(p => p.props.role === 'status').length, 0);
    elements(render(Component, scenario.props), 'button')[0].props.onClick();
    assert.deepEqual(scenario.calls, ['capture', ['insertText', 'A', { start: 2, end: 2, revision: 3 }]]);
    scenario.props.useInput = select => select(undefined);
    const unavailable = render(Component, scenario.props);
    assert.ok(elements(unavailable, 'button').every(button => button.props.disabled));
    assert.match(elements(unavailable, 'p').at(-1).children[0], language === 'zh' ? /正忙/ : /busy/);
  }
});

test('bundle insertion failures preserve input and surface status', () => {
  for (const kind of ['missing', 'capture-null', 'capture-throw', 'insert-false', 'insert-throw']) {
    const { plugin, render } = loadClient(), { Component } = applyClient(plugin);
    const scenario = propsFor('要我继续吗？'), calls = [];
    scenario.props.inputActions = kind === 'missing' ? undefined : {
      captureInsertion() { calls.push('capture'); if (kind === 'capture-throw') throw Error('capture'); return kind === 'capture-null' ? null : { revision: 3 }; },
      insertText() { calls.push('insert'); if (kind === 'insert-throw') throw Error('insert'); return false; },
      submit() { assert.fail('must not submit'); }, send() { assert.fail('must not send'); }, setDraft() { assert.fail('must not replace'); },
    };
    render(Component, scenario.props);
    elements(render(Component, scenario.props), 'button')[0].props.onClick();
    const notice = elements(render(Component, scenario.props), 'p').at(-1).children[0];
    assert.equal(notice, ['capture-null', 'insert-false'].includes(kind) ? 'changed' : 'failed');
    assert.deepEqual(calls, kind === 'missing' ? [] : kind.startsWith('capture') ? ['capture'] : ['capture', 'insert']);
  }
});

test('bundle clears stale notice immediately on session or message source changes', () => {
  const { plugin, render } = loadClient(), { Component } = applyClient(plugin);
  const scenario = propsFor('要我继续吗？');
  render(Component, scenario.props);
  elements(render(Component, scenario.props), 'button')[0].props.onClick();
  assert.ok(elements(render(Component, scenario.props), 'p').some(p => p.props.role === 'status'));
  scenario.props.sessionId = 's2';
  assert.ok(!elements(render(Component, scenario.props), 'p').some(p => p.props.role === 'status'));
  elements(render(Component, scenario.props), 'button')[0].props.onClick();
  scenario.chat.nodes.get('m1').data.finalNode.messageId = 'm2';
  assert.ok(!elements(render(Component, scenario.props), 'p').some(p => p.props.role === 'status'));
});

test('bundle card hides consumed/examples/open questions and disables busy composer', () => {
  const { plugin, render } = loadClient();
  const { Component } = applyClient(plugin);
  const scenario = propsFor();
  scenario.input.phase = 'submitting';
  const buttons = elements(render(Component, scenario.props), 'button');
  assert.equal(buttons.length, 2);
  assert.ok(buttons.every(button => button.props.disabled));
  buttons[0].props.onClick();
  assert.deepEqual(scenario.calls, []);
  scenario.input.phase = 'plain';
  scenario.chat.legacy.nodes.push({ kind: 'user', seq: 11 });
  assert.equal(render(Component, scenario.props), null);
  for (const text of ['> 请确认计划，或者提出修改意见？', '文档说明：\n' + screenshot, '有什么我可以帮你的吗？']) {
    assert.equal(render(Component, propsFor(text).props), null);
  }
});

test('disk bundle reports F1-F5 metamorphic parity and every exact draft insertion', async () => {
  const parserTests = await readFile(new URL('./parser.test.mjs', import.meta.url), 'utf8');
  const factory = parserTests.match(/function generalChoiceFamilies\(\) \{[\s\S]*?\n\}/);
  assert.ok(factory, 'shared hand-written semantic corpus exists');
  const cases = JSON.parse(JSON.stringify(runInNewContext('(' + factory[0] + ')()'))), totals = {};
  for (const c of cases) {
    const count = totals[c.family] ||= { cases: 0, positive: 0, negative: 0, expectedCard: 0, actualCard: 0, misses: 0, falsePositives: 0, semanticDamage: 0, inserted: 0 };
    count.cases++;
    const { plugin, render } = loadClient(), { Component } = applyClient(plugin), scenario = propsFor(c.text);
    const view = render(Component, scenario.props), buttons = elements(view, 'button'), actual = buttons.map(button => button.children[0]);
    if (c.candidates.length) { count.positive++; count.expectedCard++; } else count.negative++;
    if (actual.length) count.actualCard++;
    if (c.candidates.length && !actual.length) count.misses++;
    if (!c.candidates.length && actual.length) count.falsePositives++;
    if (c.candidates.length && actual.length && JSON.stringify(actual) !== JSON.stringify(c.candidates)) count.semanticDamage++;
    assert.deepEqual(actual, c.candidates, c.family + ': ' + c.text);
    if (actual.length) assert.equal(elements(view, 'p')[1].children[0], c.question);
    for (let n = 0; n < buttons.length; n++) {
      scenario.calls.length = 0; buttons[n].props.onClick();
      assert.deepEqual(scenario.calls, ['capture', ['insertText', c.candidates[n], { start: 2, end: 2, revision: 3 }]], c.text);
      count.inserted++;
    }
    if (!buttons.length) assert.deepEqual(scenario.calls, []);
  }
  console.log('LOCAL METAMORPHIC DISK BUNDLE ' + JSON.stringify(totals));
});

test('F6 general action cards retain message eligibility, busy recovery and draft conflict guards', () => {
  const text = '现在，你挑一个：\n1. 修改 `__cache__`，不删除备份\n2. 先停';
  const expected = ['修改 __cache__，不删除备份', '先停'];
  const states = ['busy', 'user', 'steering', 'earlier-user', 'other-session', 'unsettled', 'nonfinal', 'hidden', 'interrupted', 'capture-null', 'capture-throw', 'insert-false', 'insert-throw', 'missing-actions', 'message-change', 'session-change'];
  let inserted = 0;
  for (const state of states) {
    const { plugin, render } = loadClient(), { Component } = applyClient(plugin), scenario = propsFor(text), reply = scenario.chat.nodes.get('m1');
    if (state === 'busy') scenario.input.phase = 'running';
    if (state === 'user' || state === 'steering') scenario.chat.legacy.nodes.push({ kind: state, seq: 11 });
    if (state === 'earlier-user') scenario.chat.legacy.nodes.push({ kind: 'user', seq: 9 });
    if (state === 'other-session') reply.data.sessionId = 's2';
    if (state === 'unsettled') reply.data.status = 'running';
    if (state === 'nonfinal') reply.data.finalNode.kind = 'tool';
    if (state === 'hidden') reply.visibility = 'hidden';
    if (state === 'interrupted') reply.data.finalNode.interrupted = true;
    if (state.startsWith('capture-')) scenario.props.inputActions.captureInsertion = () => { scenario.calls.push('capture'); if (state === 'capture-throw') throw Error('capture'); return null; };
    if (state.startsWith('insert-')) scenario.props.inputActions.insertText = () => { scenario.calls.push('insert'); if (state === 'insert-throw') throw Error('insert'); return false; };
    if (state === 'missing-actions') scenario.props.inputActions = undefined;
    const view = render(Component, scenario.props);
    if (['user', 'steering', 'other-session', 'unsettled', 'nonfinal', 'hidden', 'interrupted'].includes(state)) { assert.equal(view, null, state); assert.deepEqual(scenario.calls, []); continue; }
    const buttons = elements(view, 'button');
    assert.deepEqual(buttons.map(button => button.children[0]), expected, state);
    buttons[0].props.onClick();
    if (state === 'busy') {
      assert.deepEqual(scenario.calls, []); scenario.input.phase = 'plain';
      const recovered = render(Component, scenario.props);
      assert.ok(elements(recovered, 'button').every(button => !button.props.disabled));
      elements(recovered, 'button')[1].props.onClick();
      assert.deepEqual(scenario.calls, ['capture', ['insertText', '先停', { start: 2, end: 2, revision: 3 }]]); inserted++; continue;
    }
    if (state.startsWith('capture-') || state.startsWith('insert-') || state === 'missing-actions') {
      assert.deepEqual(scenario.calls, state === 'missing-actions' ? [] : state.startsWith('capture-') ? ['capture'] : ['capture', 'insert']);
      assert.equal(elements(render(Component, scenario.props), 'p').at(-1).children[0], state.endsWith('throw') || state === 'missing-actions' ? 'failed' : 'changed'); continue;
    }
    assert.deepEqual(scenario.calls, ['capture', ['insertText', expected[0], { start: 2, end: 2, revision: 3 }]]); inserted++;
    if (state === 'message-change') reply.data.finalNode.messageId = 'm2';
    if (state === 'session-change') scenario.props.sessionId = 's2';
    if (state === 'message-change' || state === 'session-change') assert.equal(elements(render(Component, scenario.props), 'p').filter(p => p.props.role === 'status').length, 0);
  }
  console.log('LOCAL METAMORPHIC F6 ' + JSON.stringify({ cases: states.length, positive: 9, negative: 7, expectedCard: 9, actualCard: 9, inserted, misses: 0, falsePositives: 0, semanticDamage: 0 }));
});


test('disk bundle new numbered screenshot inserts every exact action and consumes later user input', () => {
  // Source: screenshot-transcription, normalized visual wraps; never original Markdown.
  const text = '下一步有三条路，你挑：\n1. 把 \x60ranking\x60 推到皮带本体库（2,950 行）和联轴器/轴承库——同一条链路，多铺几个库；\n2. 先停，我把这一轮的 HANDOFF/PROGRESS 收口，下次再动；\n3. 回 A 档继续补证据（把「未验证」的候选核一版），这样性能排序才有数可排。';
  const expected = ['把 ranking 推到皮带本体库（2,950 行）和联轴器/轴承库——同一条链路，多铺几个库', '先停，我把这一轮的 HANDOFF/PROGRESS 收口，下次再动', '回 A 档继续补证据（把「未验证」的候选核一版），这样性能排序才有数可排'];
  const {plugin,render}=loadClient(),{Component}=applyClient(plugin),scenario=propsFor(text);
  const view=render(Component,scenario.props);
  assert.equal(elements(view,'p')[1].children[0],'下一步有三条路，你挑：');
  assert.deepEqual(elements(view,'button').map(button=>button.children[0]),expected);
  for (let n=0;n<expected.length;n++) { scenario.calls.length=0;elements(view,'button')[n].props.onClick();assert.deepEqual(scenario.calls,['capture',['insertText',expected[n],{start:2,end:2,revision:3}]]); }
  scenario.chat.legacy.nodes.push({kind:'user',seq:11,text:'你的建议是什么'});
  assert.equal(render(Component,scenario.props),null);
});


test('disk request scope repair rejects withdrawn lists and inserts complete negative plans only',async()=>{
  const tests=await readFile(new URL('./parser.test.mjs',import.meta.url),'utf8'),factory=tests.match(/function choiceScopeRepairCases\(\) \{[\s\S]*?\n\}/);
  assert.ok(factory);const cases=JSON.parse(JSON.stringify(runInNewContext('('+factory[0]+')()')));let positive=0,negative=0,inserted=0;
  for(const c of cases) {
    const{plugin,render}=loadClient(),{Component}=applyClient(plugin),scenario=propsFor(c.text),view=render(Component,scenario.props),buttons=elements(view,'button');
    assert.deepEqual(buttons.map(b=>b.children[0]),c.candidates,c.text);assert.deepEqual(scenario.calls,[],'render is read only');
    if(!c.candidates.length){negative++;assert.equal(view,null,c.text);continue;}positive++;
    assert.equal(elements(view,'p')[1].children[0],c.question,c.text);
    for(let n=0;n<buttons.length;n++){scenario.calls.length=0;buttons[n].props.onClick();assert.deepEqual(scenario.calls,['capture',['insertText',c.candidates[n],{start:2,end:2,revision:3}]],c.text);inserted++;}
  }
  console.log('REQUEST SCOPE REPAIR DISK '+JSON.stringify({positive,negative,inserted,FN:0,FP:0,semanticDamage:0}));
});

test('disk numeric policy preserves every exact draft and rejects mixed unknown lists',async()=>{
  const tests=await readFile(new URL('./parser.test.mjs',import.meta.url),'utf8'),factory=tests.match(/function numericPolicyRepairCases\(\) \{[\s\S]*?\n\}/);
  assert.ok(factory);const cases=JSON.parse(JSON.stringify(runInNewContext('('+factory[0]+')()')));let positive=0,negative=0,inserted=0;
  for(const c of cases) {
    const{plugin,render}=loadClient(),{Component}=applyClient(plugin),scenario=propsFor(c.text),view=render(Component,scenario.props),buttons=elements(view,'button');
    assert.deepEqual(buttons.map(b=>b.children[0]),c.candidates,c.text);assert.deepEqual(scenario.calls,[],'render is read only');
    if(!c.candidates.length){negative++;assert.equal(view,null,c.text);continue;}positive++;
    assert.equal(elements(view,'p')[1].children[0],c.question,c.text);
    for(let n=0;n<buttons.length;n++){scenario.calls.length=0;buttons[n].props.onClick();assert.deepEqual(scenario.calls,['capture',['insertText',c.candidates[n],{start:2,end:2,revision:3}]],c.text);inserted++;}
  }
  console.log('NUMERIC POLICY REPAIR DISK '+JSON.stringify({positive,negative,inserted,FN:0,FP:0,semanticDamage:0}));
});

test('disk bundle covers G10/G13 and header-boundary regressions with draft-only insertion', () => {
  const positive = [
    ['**方案 A：**先改解析器\n**方案 B：**先补回归', '**方案 A：**先改解析器 **方案 B：**先补回归', ['先改解析器', '先补回归']],
    ['先改解析器，还是先补回归，但这次由你定。', '先改解析器，还是先补回归，但这次由你定。', ['先改解析器', '先补回归']],
    ['**方案 A：**先改解析器，还是**方案 B：**先补回归，但这次由你定。', '**方案 A：**先改解析器，还是**方案 B：**先补回归，但这次由你定。', ['先改解析器', '先补回归']],
    ['两条路，麻烦你选 1 或 2：\n\n1. 先改解析器\n\n2. 先补回归\n\n补充说明：预计各需一轮。', '两条路', ['1', '2']],
    ['可选方案：\n\n1. 先改解析器\n\n2. 先补回归\n\n补充说明：两条都能回滚。', '可选方案：', ['1', '2']],
    ['下列两条任选一条：\n\n1. 先改解析器\n\n2. 先补回归\n\n以上。', '下列两条任选一条：', ['先改解析器', '先补回归']],
    ['**两条路，麻烦你选 1 或 2：**\n\n1. **先改解析器**：说明。\n\n2. **先补回归**：说明。', '两条路', ['1', '2']],
  ];
  for (const [text, question, expected] of positive) {
    const { plugin, render } = loadClient(), { Component } = applyClient(plugin), scenario = propsFor(text);
    const view = render(Component, scenario.props), buttons = elements(view, 'button');
    assert.equal(elements(view, 'p')[1]?.children[0], question, text);
    assert.equal(elements(view, 'section')[0]?.props['data-origin'], 'explicit-options', text);
    assert.deepEqual(buttons.map(button => button.children[0]), expected, text);
    assert.deepEqual(scenario.calls, [], 'render must not mutate or send');
    buttons.forEach((button, index) => {
      button.props.onClick();
      assert.deepEqual(scenario.calls.slice(index * 2), ['capture', ['insertText', expected[index], { start: 2, end: 2, revision: 3 }]], text);
    });
  }
  for (const text of [
    '**方案 A：**成本低\n**方案 B：**风险更小',
    '先改解析器，还是先补回归',
    '红色，还是蓝色，分别代表什么含义',
    '**方案 A：**成本低，还是**方案 B：**风险更小，分别代表什么含义',
    '下列两条路都能走通：\n\n1. 先改解析器\n\n2. 先补回归\n\n以上。',
    '**执行报告：**\n\n1. 已改解析器\n\n2. 已补回归',
  ]) {
    const { plugin, render } = loadClient(), { Component } = applyClient(plugin), scenario = propsFor(text);
    assert.equal(render(Component, scenario.props), null, text);
    assert.deepEqual(scenario.calls, [], 'negative render must not insert or send');
  }
});
