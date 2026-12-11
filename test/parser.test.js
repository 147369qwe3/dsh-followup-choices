import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const source = fs.readFileSync(new URL('../client.js', import.meta.url), 'utf8');
const start = source.indexOf('    const MAX_QUESTION_LENGTH');
const end = source.indexOf('    // ---- chat node identification', start);
assert.notEqual(start, -1, 'question parser section exists');
assert.notEqual(end, -1, 'question parser section has a boundary');
const parserSource = source.slice(start, end).replace(/^    /gm, '');
const context = vm.createContext({});
vm.runInContext(`${parserSource}\nthis.extractQuestion = extractQuestion;`, context);
const parse = input => JSON.parse(JSON.stringify(context.extractQuestion(input)));

test('English final question starts after the preceding sentence boundary', () => {
  assert.deepEqual(parse('We covered the background. Which option should we choose alpha or beta?'), {
    question: 'Which option should we choose alpha or beta?', candidates: ['alpha', 'beta'],
  });
});

test('a question containing an earlier question mark stays intact', () => {
  assert.equal(parse('Should we ask “why?” before we choose alpha or beta?').question,
    'Should we ask “why?” before we choose alpha or beta?');
});

test('Chinese three-item list yields three separate choices and strips 吗', () => {
  assert.deepEqual(parse('现在有三种颜色，你可以选红色、蓝色还是绿色吗？').candidates,
    ['红色', '蓝色', '绿色']);
});

test('labeled A/B/C Markdown list exposes each label for the trailing choice question', () => {
  const input = '要回答的问题\n## 要你拍板\n- A：接受这份计划\n- B：我重跑一次 preflight\n- C：先告诉我文件路径\n你选哪个？';
  assert.deepEqual(parse(input).candidates, ['A', 'B', 'C']);
});

test('ordinary Chinese two-item choice remains two choices', () => {
  assert.deepEqual(parse('你可以选择红色还是蓝色吗？').candidates, ['红色', '蓝色']);
});

test('direct 要我…还是要… question exposes both actions', () => {
  assert.deepEqual(parse('我读完交接了，建议下一步是先只做候选①：找真实 CI artifacts 核对实际运行数。要我继续做，还是要调整？').candidates,
    ['继续做', '调整']);
});

test('contextual two-or-three-way proposal ending in a statement exposes its actions', () => {
  const input = '要我接着往下走的话，我建议二选一：先提交现有改动（把成果变成可回滚的提交），或者先只查权威账本那一条。你说哪个，或者要不要先都停着。';
  assert.deepEqual(parse(input).candidates,
    ['先提交现有改动', '先只查权威账本那一条', '先都停着']);
});

test('contextual proposals inside blockquotes or fenced code do not trigger', () => {
  const input = '二选一：提交，或者暂停。你说哪个，或者要不要先停着。';
  assert.equal(parse(`> ${input}`), null);
  assert.equal(parse('```text\\n' + input + '\\n```'), null);
});

test('only the exact terminal reply instruction triggers without a question mark', () => {
  assert.deepEqual(parse('请按你的偏好调整。回复‘深色模式’即可'), {
    question: '请按你的偏好调整。', candidates: ['深色模式'], prompt: true,
  });
});

test('only the confirmed Chinese quote pair and exact suffix trigger', () => {
  assert.deepEqual(parse('回复‘继续’即可').candidates, ['继续']);
  assert.equal(parse('回复“继续”即可'), null);
  assert.equal(parse("回复'继续'即可"), null);
  assert.equal(parse('回复‘继续’即可。'), null);
  assert.equal(parse('回复‘继续’即可 '), null);
});

test('quoted mentions, code, and non-terminal instructions do not trigger', () => {
  assert.equal(parse('他说：“回复‘继续’即可”'), null);
  assert.equal(parse('> 回复‘继续’即可'), null);
  assert.equal(parse('`回复‘继续’即可`'), null);
  assert.equal(parse('```\n回复‘继续’即可\n```'), null);
  assert.equal(parse('回复‘继续’即可，然后我再说明。'), null);
  assert.equal(parse('回复‘继续"即可'), null);
  assert.equal(parse('回复即可'), null);
});

test('click handler captures insertion and inserts X without submit or send', () => {
  const startHandler = source.indexOf('    function createInsertChoiceHandler');
  const endHandler = source.indexOf('    /** Match only the exact', startHandler);
  const handlerSource = source.slice(startHandler, endHandler).replace(/^    /gm, '');
  const handlerContext = vm.createContext({});
  vm.runInContext(`${handlerSource}\nthis.createInsertChoiceHandler = createInsertChoiceHandler;`, handlerContext);

  const calls = [];
  const notices = [];
  const inputActions = {
    captureInsertion() { calls.push('capture'); return { start: 2, end: 2 }; },
    insertText(value, span) { calls.push(['insertText', value, span]); return true; },
    submit() { calls.push('submit'); },
    send() { calls.push('send'); },
  };
  const click = handlerContext.createInsertChoiceHandler({ phase: 'plain' }, inputActions, value => notices.push(value));
  click('X');

  assert.deepEqual(calls, ['capture', ['insertText', 'X', { start: 2, end: 2 }]]);
  assert.deepEqual(notices, ['inserted']);
  assert.match(source, /type:\s*'button'/);
  assert.match(source, /onClick:\s*\(\)\s*=>\s*insertChoice\(choice\)/);
  assert.doesNotMatch(handlerSource, /inputActions\.(?:submit|send|setDraft)\s*\(/);
});

test('open-ended questions without candidates do not render an answer card', () => {
  const startCard = source.indexOf('    function hasChoices');
  const endCard = source.indexOf('    function ChoiceAction', startCard);
  const cardSource = source.slice(startCard, endCard).replace(/^    /gm, '');
  const cardContext = vm.createContext({});
  vm.runInContext(`${cardSource}\nthis.hasChoices = hasChoices;`, cardContext);

  const openEnded = parse('你好！有什么我可以帮你的吗？');
  assert.deepEqual(openEnded.candidates, []);
  assert.equal(cardContext.hasChoices(openEnded), false);
  assert.equal(cardContext.hasChoices({ question: '选一个', candidates: ['X'] }), true);
  assert.match(source, /if \(!hasChoices\(parsed\)\) return null;/);
});

test('latest non-choice assistant reply does not hide the previous actionable reply', () => {
  const start = source.indexOf('    function contentText');
  const end = source.indexOf('    // ---- component', start);
  const helpers = source.slice(start, end).replace(/^    /gm, '');
  const parserStart = source.indexOf('    const MAX_QUESTION_LENGTH');
  const parserEnd = source.indexOf('    // ---- chat node identification', parserStart);
  const parser = source.slice(parserStart, parserEnd).replace(/^    /gm, '');
  const context = vm.createContext({});
  vm.runInContext(`${parser}\n${helpers}\nthis.findLatestReply = findLatestReply;\nthis.extractQuestion = extractQuestion;`, context);

  const actionable = {
    visibility: 'visible',
    data: { status: 'settled', blocks: [{ kind: 'text', text: '二选一：提交，或者暂停。你说哪个，或者要不要先停着。' }], turn: 1, step: 1,
      finalNode: { kind: 'assistant', messageId: 'actionable', seq: 10 } },
  };
  const laterExplanation = {
    visibility: 'visible',
    data: { status: 'settled', blocks: [{ kind: 'text', text: '刷新后应当看到三个按钮。' }], turn: 2, step: 1,
      finalNode: { kind: 'assistant', messageId: 'explanation', seq: 12 } },
  };
  const nodes = new Map([['actionable', actionable], ['explanation', laterExplanation]]);
  const snapshot = legacyNodes => ({ order: ['explanation', 'actionable'], nodes, legacy: { nodes: legacyNodes } });

  // Assistant addenda alone cannot invalidate the unanswered choice; reload uses
  // the same message snapshot and therefore leaves the card available.
  assert.deepEqual(JSON.parse(JSON.stringify(context.extractQuestion(
    actionable.data.blocks[0].text,
  ).candidates)), ['提交', '暂停', '先停着']);
  assert.equal(context.findLatestReply(snapshot([])), actionable);

  // A user message after the option invalidates it, including a short reply.
  for (const kind of ['user', 'steering']) {
    assert.equal(context.findLatestReply(snapshot([{ kind, seq: 11, content: '收到' }])), undefined);
  }

  // Older user history and late arrival of an older history node do not expire it.
  assert.equal(context.findLatestReply(snapshot([{ kind: 'user', seq: 8, content: '更早的问题' }])), actionable);
  const loadedLater = new Map([['actionable', actionable], ['explanation', laterExplanation]]);
  assert.equal(context.findLatestReply(snapshot([{ kind: 'user', seq: 8 }, { kind: 'user', seq: 9 }])), actionable);
  assert.equal(context.findLatestReply(snapshot([{ kind: 'user', seq: 11 }])), undefined);
  assert.equal(loadedLater.size, 2);
});

test('assistant reply filter rejects non-assistant and unsettled nodes', () => {
  const startReply = source.indexOf('    function isFinishedAssistantReply');
  const endReply = source.indexOf('    /** Read a finalized assistant reply', startReply);
  const replySource = source.slice(startReply, endReply).replace(/^    /gm, '');
  const replyContext = vm.createContext({});
  vm.runInContext(`${replySource}\nthis.isFinishedAssistantReply = isFinishedAssistantReply;`, replyContext);
  const valid = { data: { status: 'settled', blocks: [], turn: 1, step: 1, finalNode: { kind: 'assistant', messageId: 'm1', seq: 1 } } };
  assert.equal(replyContext.isFinishedAssistantReply(valid), true);
  assert.equal(replyContext.isFinishedAssistantReply({ ...valid, data: { ...valid.data, finalNode: { kind: 'user', messageId: 'm2' } } }), false);
  assert.equal(replyContext.isFinishedAssistantReply({ ...valid, data: { ...valid.data, status: 'running' } }), false);
});
