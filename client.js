window.__ModuleLoader__.load({
  id: '@local/dsh-followup-choices-prototype',
  factory(require) {
    const React = require('react');
    const h = React.createElement;
    const NS = '@local/dsh-followup-choices-prototype';
    const dictionaries = {
      zh: {
        action: '回答这句…', actionTitle: '准备可编辑的回答并放入输入框，不会发送',
        panelLabel: '编辑回答', confirm: '回答这个问题', question: '问题',
        choices: '候选答案', ownAnswer: '自己的回答', ownAnswerPlaceholder: '也可以补充自己的答案',
        noChoices: '原文没有明确列出候选项，请自行填写，避免插件替你猜。',
        draftOnly: '只会写入输入框，不会自动发送。', preserveDraft: '回答会插入到光标位置，原草稿和引用会保留。',
        cancel: '取消', insert: '放入输入框',
        switched: '会话或消息已切换，请重新打开此操作。', unavailable: '原消息已不可用，请重新打开此操作。',
        busy: '当前输入框正忙，请稍后再试。', recapture: '请重新点击“放入输入框”以确认当前插入位置。',
        chooseAnswer: '先选择一个选项，或填写自己的回答。', changed: '输入框已变化，内容未写入。请重新点击“放入输入框”以确认位置。',
        inserted: '已放入草稿，可修改后发送。', questionRequired: '请先填写问题。', editChoice: '编辑选项 {index}',
      },
      en: {
        action: 'Answer this…', actionTitle: 'Prepare an editable answer in the input; nothing is sent',
        panelLabel: 'Edit answer', confirm: 'Answer this question', question: 'Question',
        choices: 'Answer choices', ownAnswer: 'Your answer', ownAnswerPlaceholder: 'Or enter your own answer',
        noChoices: 'No explicit choices were found. Write your own answer rather than guessing.',
        draftOnly: 'This only inserts text into the input; it will not send automatically.',
        preserveDraft: 'The answer is inserted at the cursor. Existing draft text and citations stay intact.',
        cancel: 'Cancel', insert: 'Insert into input',
        switched: 'The session or message changed. Reopen this action.', unavailable: 'The original message is unavailable. Reopen this action.',
        busy: 'The input is busy. Try again shortly.', recapture: 'Click “Insert into input” again to confirm the insertion point.',
        chooseAnswer: 'Select a choice or enter your own answer first.', changed: 'The input changed, so nothing was inserted. Click “Insert into input” again to confirm the position.',
        inserted: 'Added to the draft. You can edit it before sending.', questionRequired: 'Enter a question first.', editChoice: 'Edit choice {index}',
      },
    };
    const css = `
      .dfc-root .dfc-action { border: 0; padding: 4px 7px; border-radius: 6px; color: var(--dsw-alias-label-secondary); background: transparent; font: inherit; font-size: 12px; cursor: pointer; }
      .dfc-root .dfc-action:hover, .dfc-root .dfc-action:focus-visible { color: var(--dsw-alias-label-primary); background: var(--dsw-alias-bg-layer-2); outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: 2px; }
      .dfc-root .dfc-panel { width: min(100%, 520px); margin: 8px 0; padding: 12px; border: 1px solid var(--dsw-alias-border-l1); border-radius: 10px; background: var(--dsw-alias-bg-layer-1); color: var(--dsw-alias-label-primary); font-size: 13px; }
      .dfc-title { margin: 0 0 8px; font-weight: 600; }
      .dfc-source { margin: 0 0 10px; color: var(--dsw-alias-label-secondary); white-space: pre-wrap; overflow-wrap: anywhere; }
      .dfc-question, .dfc-choice { box-sizing: border-box; width: 100%; border: 1px solid var(--dsw-alias-border-l1); border-radius: 7px; background: var(--dsw-alias-bg-base); color: var(--dsw-alias-label-primary); font: inherit; padding: 8px 10px; }
      .dfc-question { margin-bottom: 8px; }
      .dfc-list { display: grid; gap: 6px; margin: 0 0 8px; }
      .dfc-choice { display: flex; align-items: center; gap: 8px; text-align: left; cursor: pointer; }
      .dfc-choice[aria-pressed="true"] { border-color: var(--dsw-alias-brand-primary); }
      .dfc-choice-row { display: grid; grid-template-columns: 1fr minmax(120px, 1fr); gap: 6px; }
      .dfc-choice-edit { box-sizing: border-box; width: 100%; min-width: 0; border: 1px solid var(--dsw-alias-border-l1); border-radius: 7px; background: var(--dsw-alias-bg-base); color: var(--dsw-alias-label-primary); font: inherit; padding: 8px 10px; }
      .dfc-edit { display: grid; gap: 6px; margin: 8px 0; }
      .dfc-foot { color: var(--dsw-alias-label-secondary); margin: 8px 0; }
      .dfc-actions { display: flex; justify-content: flex-end; gap: 8px; margin-top: 10px; }
      .dfc-button { border: 1px solid var(--dsw-alias-border-l1); border-radius: 7px; padding: 7px 10px; background: var(--dsw-alias-bg-base); color: var(--dsw-alias-label-primary); cursor: pointer; font: inherit; }
      .dfc-button-primary { background: var(--dsw-alias-brand-primary); color: var(--dsw-alias-bg-base); border-color: transparent; }
      .dfc-button:disabled { opacity: .5; cursor: default; }
    `;

    function extractQuestion(text) {
      const clean = String(text || '').replace(/\s+/g, ' ').trim();
      if (!clean || clean.length > 600 || !/[?？]\s*$/.test(clean)) return null;
      const terminator = clean.match(/[?？]\s*$/)[0].trim();
      const withoutTerminator = clean.slice(0, clean.length - terminator.length).trim();
      const start = Math.max(withoutTerminator.lastIndexOf('。'), withoutTerminator.lastIndexOf('！'), withoutTerminator.lastIndexOf('!'), withoutTerminator.lastIndexOf('?'), withoutTerminator.lastIndexOf('？')) + 1;
      const question = withoutTerminator.slice(start).trim();
      if (question.length < 5) return null;
      const raw = `${question}${terminator}`;
      let candidates = [];
      // Only prefill when the source explicitly frames a choice (e.g. “选 A 还是 B”).
      const either = question.match(/(?:选(?:择)?|采用|用)\s*([^，,；;?？]{1,40}?)\s*(?:还是|或者|或)\s*([^，,；;?？]{1,40})\s*$/);
      if (either) candidates = [either[1], either[2]].map(x => x.trim().replace(/^[“「『]|[”」』]$/g, '')).filter(Boolean);
      const en = question.match(/(?:choose|use|pick)\s+(.{1,40}?)\s+or\s+(.{1,40})$/i);
      if (candidates.length !== 2 && en) candidates = [en[1].trim(), en[2].trim()];
      if (candidates.length !== 2 || candidates.some(x => x.length < 1 || x.length > 80)) candidates = [];
      return { source: raw, question, candidates };
    }

    function contentText(node) {
      const blocks = node && node.data && node.data.blocks;
      if (!Array.isArray(blocks)) return '';
      return blocks.filter(b => b && b.kind === 'text').map(b => b.text || '').join('\n').trim();
    }

    function isCurrentChoiceReply(chat, node) {
      const seq = node && node.data && node.data.finalNode && node.data.finalNode.seq;
      if (!Number.isInteger(seq)) return false;
      const nodes = chat && chat.nodes;
      if (!nodes || typeof nodes.values !== 'function') return false;
      const assistantSeqs = Array.from(nodes.values())
        .filter(item => item && item.kind === 'assistant' && item.data && item.data.finalNode)
        .map(item => item.data.finalNode.seq);
      if (!assistantSeqs.every(Number.isInteger) || Math.max(...assistantSeqs) !== seq) return false;
      const history = chat.legacy && chat.legacy.nodes;
      if (!Array.isArray(history)) return false;
      return !history.some(item => item && (item.kind === 'user' || item.kind === 'steering') &&
        (!Number.isInteger(item.seq) || item.seq > seq));
    }

    function ChoiceAction(props) {
      const { messageId, sessionId, useChat, useInput, inputActions, t } = props;
      const text = (key, params) => typeof t === 'function' ? t(key, params) : (dictionaries.zh[key] || key);
      const [open, setOpen] = React.useState(false);
      const [question, setQuestion] = React.useState('');
      const [choices, setChoices] = React.useState([]);
      const [selected, setSelected] = React.useState(null);
      const [custom, setCustom] = React.useState('');
      const [notice, setNotice] = React.useState('');
      const [success, setSuccess] = React.useState(false);
      const chat = useChat(snapshot => snapshot);
      const input = useInput(state => state);
      const match = React.useMemo(() => {
        if (!chat || !chat.nodes || typeof chat.nodes.values !== 'function') return undefined;
        return chat.nodes.values().find(n => n && n.kind === 'assistant' && n.data && n.data.finalNode &&
          n.data.finalNode.messageId === messageId && isCurrentChoiceReply(chat, n));
      }, [chat, messageId]);
      const parsed = match && match.data.status === 'settled' && !match.data.finalNode.interrupted
        ? extractQuestion(contentText(match))
        : null;
      const sourceKey = String(sessionId) + ':' + String(messageId) + ':' + String(match && match.data.finalNode.seq);
      const insertionRef = React.useRef(null);
      const openedSourceRef = React.useRef(null);
      const previousSourceRef = React.useRef(sourceKey);

      React.useEffect(() => {
        if (previousSourceRef.current !== sourceKey) {
          previousSourceRef.current = sourceKey;
          openedSourceRef.current = null;
          insertionRef.current = null;
          setOpen(false);
          setNotice('');
          setSuccess(false);
        }
      }, [sourceKey]);

      React.useEffect(() => {
        if (!open) return;
        openedSourceRef.current = sourceKey;
        setQuestion(parsed ? parsed.question : '');
        setChoices(parsed ? parsed.candidates : []);
        setSelected(null);
        setCustom('');
        setNotice('');
        setSuccess(false);
      }, [open, sourceKey]);

      if (!parsed) return null;
      const stale = !match || match.data.finalNode.messageId !== messageId;
      const busy = input.phase !== 'plain';

      function setChoice(index, value) {
        setChoices(items => items.map((item, i) => i === index ? value : item));
      }
      function applyDraft() {
        if (openedSourceRef.current !== sourceKey) { setNotice(text('switched')); return; }
        if (stale) { setNotice(text('unavailable')); return; }
        if (busy) { setNotice(text('busy')); return; }
        if (!insertionRef.current) { setNotice(text('recapture')); return; }
        const cleanQuestion = question.trim();
        if (!cleanQuestion) { setNotice(text('questionRequired')); return; }
        const answer = selected === 'custom' ? custom.trim() : selected != null ? choices[selected] : '';
        if (!answer) { setNotice(text('chooseAnswer')); return; }
        const insertion = `${cleanQuestion}：${answer}`;
        const accepted = inputActions.insertText(insertion, insertionRef.current);
        insertionRef.current = null;
        if (!accepted) { setNotice(text('changed')); return; }
        setNotice('');
        setSuccess(true);
        setOpen(false);
      }

      const control = h('div', { className: 'dfc-root' },
        h('style', null, css),
        h('button', {
          type: 'button', className: 'dfc-action', title: text('actionTitle'),
          onClick: () => { setSuccess(false); setOpen(v => !v); }, 'aria-expanded': open,
        }, text('action')),
        success && !open && h('p', { className: 'dfc-foot', role: 'status' }, text('inserted')),
        open && h('section', { className: 'dfc-panel', 'aria-label': text('panelLabel') },
          h('p', { className: 'dfc-title' }, text('confirm')),
          h('p', { className: 'dfc-source' }, parsed.source),
          h('label', null, text('question'), h('input', { className: 'dfc-question', value: question, onChange: e => setQuestion(e.target.value), maxLength: 300 })),
          choices.length > 0 && h('div', { className: 'dfc-list', role: 'group', 'aria-label': text('choices') },
            ...choices.map((choice, index) => h('div', { key: index, className: 'dfc-choice-row' },
              h('button', { type: 'button', className: 'dfc-choice', 'aria-pressed': selected === index, onClick: () => setSelected(index) },
                h('span', { 'aria-hidden': true }, selected === index ? '●' : '○'),
                h('span', null, choice)
              ),
              h('input', { className: 'dfc-choice-edit', value: choice, maxLength: 80, onChange: e => setChoice(index, e.target.value), 'aria-label': text('editChoice', { index: index + 1 }) })
            ))),
          choices.length === 0 && h('p', { className: 'dfc-foot' }, text('noChoices')),
          h('div', { className: 'dfc-edit' },
            h('label', null, text('ownAnswer'), h('input', { className: 'dfc-question', value: custom, onChange: e => { setCustom(e.target.value); if (e.target.value) setSelected('custom'); }, maxLength: 300, placeholder: text('ownAnswerPlaceholder') })),
          ),
          h('p', { className: 'dfc-foot' }, text('draftOnly')),
          notice && h('p', { className: 'dfc-foot', role: 'status' }, notice),
          h('div', { className: 'dfc-actions' },
            h('button', { type: 'button', className: 'dfc-button', onClick: () => setOpen(false) }, text('cancel')),
            input.draft.trim() && h('p', { className: 'dfc-foot' }, text('preserveDraft')),
            h('button', { type: 'button', className: 'dfc-button dfc-button-primary', disabled: busy || stale, onClick: () => {
              insertionRef.current = inputActions.captureInsertion();
              applyDraft();
            } }, text('insert'))
          )
        )
      );
      return control;
    }

    return {
      inject: ['slots'],
      apply(ctx) {
        ctx.effect(() => ctx.locale.register(NS, dictionaries), 'followup-choices-prototype: locale dictionaries');
        const t = ctx.locale.bind(NS);
        function LocalizedChoiceAction(props) {
          return h(ChoiceAction, { ...props, t });
        }
        ctx.slots.inject('conversation.chat.assistant-actions', () => ctx.slots.register({
          name: 'conversation.chat.assistant-actions', id: 'followup-choices-prototype', order: 30, locale: NS,
        }, LocalizedChoiceAction));
      },
    };
  },
});
