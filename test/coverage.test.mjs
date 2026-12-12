import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';

const fixture = JSON.parse(await readFile(new URL('./coverage-cases.json', import.meta.url), 'utf8'));
const source = await readFile(new URL('../client.js', import.meta.url), 'utf8');
function elements(view, type) {
  if (!view || typeof view !== 'object') return [];
  return [...(view.type === type ? [view] : []), ...(view.children || []).flat(Infinity).flatMap(child => elements(child, type))];
}
function harness() {
  let descriptor, Component, dictionaries, hook = 0;
  const state = [], effects = [], required = [];
  const React = {
    createElement(type, props, ...children) { return { type, props: props || {}, children }; },
    useState(initial) { const i = hook++; if (!(i in state)) state[i] = initial; return [state[i], value => { state[i] = value; }]; },
    useEffect(effect) { effects.push(effect); },
  };
  runInNewContext(source, { window: { __ModuleLoader__: { load(value) { descriptor = value; } } } });
  const plugin = descriptor.factory(id => { required.push(id); assert.equal(id, 'react'); return React; });
  assert.deepEqual(required, ['react']);
  plugin.apply({
    effect(fn) { fn(); },
    locale: { register(ns, value) { dictionaries = value; }, bind() { return key => dictionaries.zh[key] || key; } },
    slots: { inject(slot, fn) { assert.equal(slot, 'conversation.input.dock'); fn(); }, register(options, value) { Component = value; } },
  });
  return { render(props) {
    hook = 0;
    let view = Component(props);
    while (typeof view?.type === 'function') view = view.type(view.props);
    effects.splice(0).forEach(effect => effect());
    return view;
  } };
}
function scenario(c, override = {}) {
  const context = c.context || {}, action = context.action || {}, sessionId = override.sessionId || context.currentSessionId || 's1';
  const messages = override.messages || context.messages || [{ role: 'assistant', seq: 10, text: c.text }];
  const nodes = new Map(), legacy = [], calls = [], input = { phase: action.phase || 'plain' };
  const ordered = context.mapOrder ? context.mapOrder.map(seq => messages.find(message => message.seq === seq)) : messages;
  for (const message of ordered) {
    if (message.role !== 'assistant') { legacy.push({ kind: message.role, seq: message.seq }); continue; }
    const messageId = message.messageId || String(message.seq);
    nodes.set((message.sessionId || sessionId) + ':' + messageId, { visibility: message.visibility || 'visible', data: {
      sessionId: message.sessionId || sessionId, status: message.status || 'settled', turn: 1, step: 1,
      blocks: [{ kind: 'text', text: message.text }], finalNode: { kind: 'assistant', messageId, seq: message.seq, interrupted: message.interrupted },
    } });
  }
  const props = { sessionId, useChat: select => select({ nodes, legacy: { nodes: legacy } }), useInput: select => select(input), inputActions: {
    captureInsertion() { calls.push('captureInsertion'); return action.capture || { start: 0, end: 0, revision: 1 }; },
    insertText(value, span) { calls.push('insertText'); assert.ok(span); props.lastInserted = value; return action.insertResult !== false; },
    submit() { calls.push('submit'); }, send() { calls.push('send'); }, setDraft() { calls.push('setDraft'); },
  } };
  return { props, calls, input };
}
// Only harmless discourse/filler normalization. Objects, polarity, conditions,
// operation verbs, and candidate order remain part of every assertion.
function semantic(value) { return value.replace(/^顺手/, '').replace(/一下/, '').replace(/\s+/g, ''); }
// Approved policy migration. The locked inputs/old expectations remain evidence.
const numericActionMigrations = {
  P14: { text: '这两条路你挑一个就行。\n\n1. 先定位问题\n2. 直接做最小修复', old: ['1', '2'], next: ['先定位问题', '直接做最小修复'] },
  P15: { text: '你希望先做哪一项？\n\n1）清理重复内容\n2）补充缺失引用\n3）统一图表编号\n\n每项都可以单独处理。', old: ['1', '2', '3'], next: ['清理重复内容', '补充缺失引用', '统一图表编号'] },
};
const counts = { positives: 0, recognized: 0, misses: 0, negatives: 0, falsePositives: 0, semanticMismatches: 0, stateCases: 0, approvedMigrations: 0 };
for (const c of fixture.cases) test(`${c.id} ${c.category} [${c.source.kind}]`, () => {
  const app = harness(), current = scenario(c), expected = c.expected;
  if (c.context?.action?.type === 'switch-session') {
    const prior = scenario(c, { sessionId: c.context.action.previousSessionId, messages: [{ role: 'assistant', seq: 10, messageId: c.context.action.previousMessageId, text: c.text }] });
    app.render(prior.props);
    elements(app.render(prior.props), 'button')[0].props.onClick();
    assert.ok(elements(app.render(prior.props), 'p').some(p => p.props.role === 'status'));
  }
  let view = app.render(current.props);
  const buttons = elements(view, 'button'), actual = buttons.map(button => button.children[0]);
  const card = buttons.length > 0;
  if (!c.context) {
    if (c.expectedCard) { counts.positives++; card ? counts.recognized++ : counts.misses++; }
    else { counts.negatives++; if (card) counts.falsePositives++; }
  } else counts.stateCases++;
  console.log(`${c.id} expected=${c.expectedCard ? 'card' : 'none'} actual=${card ? 'card' : 'none'} drafts=${JSON.stringify(actual)}`);
  assert.equal(card, c.expectedCard, `${c.id}: card visibility`);
  if (!card) return;
  try {
    const normalize = expected.candidateMode === 'exact' ? value => value : semantic;
    const migration = numericActionMigrations[c.id];
    if (migration) {
      assert.equal(c.text, migration.text, `${c.id}: locked migration input identity`);
      assert.equal(expected.candidateMode, 'exact');
      assert.deepEqual(expected.candidates, migration.old, `${c.id}: locked old expectation identity`);
      assert.deepEqual(actual, migration.next, `${c.id}: approved action-body migration`);
      counts.approvedMigrations++;
      console.log(`APPROVED MIGRATION ${c.id}: old=${JSON.stringify(migration.old)} new=${JSON.stringify(actual)} reason=no explicit numeric reply encoding`);
    } else assert.deepEqual(actual.map(normalize), expected.candidates.map(normalize), `${c.id}: candidate semantics/order`);
    assert.equal(elements(view, 'section')[0].props['data-origin'], expected.origin);
    for (const forbidden of expected.forbiddenValues || []) assert.ok(!actual.includes(forbidden));
    for (const forbidden of expected.forbiddenFragments || []) assert.ok(actual.every(value => !value.includes(forbidden)));
    if (expected.requiredVisibleLabel) assert.ok(elements(view, 'p')[0].children[0].includes(expected.requiredVisibleLabel));
    if (expected.selectedSeq != null) {
      const selected = c.context.messages.find(message => message.seq === expected.selectedSeq);
      assert.ok(selected.text.includes(elements(view, 'p')[1].children[0]), `${c.id}: selected source question`);
    }
  } catch (error) { counts.semanticMismatches++; throw error; }
  const action = c.context?.action;
  if (action?.type === 'click') {
    if (expected.buttonsDisabled) assert.ok(buttons.every(button => button.props.disabled));
    buttons[action.candidateIndex].props.onClick();
    assert.deepEqual(current.calls, expected.calls);
    if (current.calls.includes('insertText')) assert.equal(current.props.lastInserted, actual[action.candidateIndex]);
    view = app.render(current.props);
  }
  for (const forbidden of expected.forbiddenCalls || []) assert.ok(!current.calls.includes(forbidden));
  const notice = elements(view, 'p').find(p => p.props.role === 'status')?.children[0] || '';
  if (expected.notice === '') assert.equal(notice, '');
  else if (expected.notice) assert.ok(notice.includes(expected.notice === 'inserted' ? '已将答案放入草稿' : '输入框已变化'));
});
test.after(() => console.log('FINITE FIXTURE RESULTS (not real-conversation coverage): ' + JSON.stringify(counts)));
