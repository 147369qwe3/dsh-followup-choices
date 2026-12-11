import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const source = fs.readFileSync(new URL('../client.js', import.meta.url), 'utf8');
const parserStart = source.indexOf('    function extractQuestion(');
const parserEnd = source.indexOf('    function contentText(', parserStart);
const helperEnd = source.indexOf('    function ChoiceAction', parserEnd);
assert.notEqual(parserStart, -1, 'question parser exists');
assert.notEqual(parserEnd, -1, 'parser boundary exists');
assert.notEqual(helperEnd, -1, 'content helper boundary exists');
const parser = source.slice(parserStart, parserEnd).replace(/^    /gm, '');
const helpers = source.slice(parserEnd, helperEnd).replace(/^    /gm, '');
const context = vm.createContext({ Number, Array, Math, String });
vm.runInContext(`${parser}\n${helpers}\nthis.isCurrentChoiceReply = isCurrentChoiceReply; this.extractQuestion = extractQuestion;`, context);

function reply(seq, messageId = `m${seq}`, text = '你可以选择红色还是蓝色？') {
  return { kind: 'assistant', data: {
    status: 'settled', blocks: [{ kind: 'text', text }],
    finalNode: { kind: 'assistant', messageId, seq },
  } };
}

function snapshot(replies, history = []) {
  return { nodes: new Map(replies.map((node, index) => [String(index), node])), legacy: { nodes: history } };
}

test('a newer assistant reply replaces the older choice card by numeric seq', () => {
  const oldReply = reply(8);
  const newestReply = reply(12);
  const chat = snapshot([oldReply, newestReply]);
  assert.equal(context.isCurrentChoiceReply(chat, oldReply), false);
  assert.equal(context.isCurrentChoiceReply(chat, newestReply), true);
  assert.deepEqual(JSON.parse(JSON.stringify(context.extractQuestion(newestReply.data.blocks[0].text).candidates)), ['红色', '蓝色']);
});

test('later user and steering history invalidate the reply without exposing parsed draft or candidates', () => {
  const oldReply = reply(10);
  for (const kind of ['user', 'steering']) {
    const chat = snapshot([oldReply], [{ kind, seq: 11, content: '收到' }]);
    const valid = context.isCurrentChoiceReply(chat, oldReply);
    assert.equal(valid, false);
    assert.equal(valid ? context.extractQuestion(oldReply.data.blocks[0].text) : null, null);
  }
});

test('rewritten message with the same messageId does not retain the old options', () => {
  const oldReply = reply(10, 'rewritten', '你可以选择红色还是蓝色吗？');
  const rewrittenReply = reply(12, 'rewritten', '刷新后应当看到三个按钮。');
  const chat = snapshot([oldReply, rewrittenReply]);
  assert.equal(context.isCurrentChoiceReply(chat, oldReply), false);
  assert.equal(context.isCurrentChoiceReply(chat, rewrittenReply), true);
  assert.equal(context.extractQuestion(rewrittenReply.data.blocks[0].text), null);
});

test('missing reply or input seq invalidates conservatively', () => {
  const missingReplySeq = reply(undefined);
  assert.equal(context.isCurrentChoiceReply(snapshot([missingReplySeq]), missingReplySeq), false);
  const validReply = reply(10);
  assert.equal(context.isCurrentChoiceReply(snapshot([validReply], [{ kind: 'user', content: 'unknown order' }]), validReply), false);
});
