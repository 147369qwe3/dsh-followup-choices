import { extractQuestion, contentText, findLatestReply, hasChoices, createInsertChoiceHandler } from './parser.js';

export function createClient(React) {
  const h = React.createElement;
  const NS = '@local/dsh-followup-choices-prototype';
  // Full-width dock directly above the composer card: the card is laid out in
  // normal flow there, unlike `conversation.input.overlay` whose anchor is
  // `height:0; position:absolute` (a floating overlay, not a layout slot).
  const SLOT = 'conversation.input.dock';
  // Lower order renders higher up; keep this entry below the todo dock (order 0)
  // and above unrelated third-party docks that use larger orders.
  const SLOT_ORDER = 20;

  const dictionaries = {
    zh: {
      panelLabel: '需要回答的问题', choose: '点击只填入草稿，可修改后自行发送；也可直接在输入框作答。',
      suggestionLabel: '插件建议 · 快捷草稿', suggestionHint: '以下草稿由插件提供，可修改后发送。',
      inserted: '已将答案放入草稿，可修改后发送。', busy: '当前输入框正忙，请稍后再试。',
      changed: '输入框已变化，答案未写入。请重新选择。', failed: '无法写入草稿，请手动输入答案。',
    },
    en: {
      panelLabel: 'Question to answer', choose: 'Click to fill the draft, then edit and send it yourself, or type directly in the input.',
      suggestionLabel: 'Plugin suggestions · Quick drafts', suggestionHint: 'These drafts are provided by the plugin. Edit before sending.',
      inserted: 'Answer added to the draft. You can edit it before sending.', busy: 'The input is busy. Try again shortly.',
      changed: 'The input changed, so the answer was not inserted. Please choose again.',
      failed: 'The draft could not be written. Please type the answer instead.',
    },
  };

  const css = `
    .dfc-root { display: flex; flex-direction: column; align-items: center; padding: 0 var(--dsh-composer-side-clearance, 0px); }
    .dfc-panel { box-sizing: border-box; width: 100%; max-width: var(--dsh-composer-card-max-width, 100%); padding: 10px 12px; border: 1px solid var(--dsw-alias-border-l1); border-radius: var(--dsw-radius-md, 8px); background: var(--dsw-alias-bg-layer-1); color: var(--dsw-alias-label-primary); font-size: 13px; line-height: 20px; }
    .dfc-title { margin: 0 0 6px; font-weight: 600; }
    .dfc-question { margin: 0 0 6px; white-space: pre-wrap; overflow-wrap: anywhere; }
    .dfc-hint, .dfc-notice { color: var(--dsw-alias-label-secondary); margin: 6px 0 0; }
    .dfc-list { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 8px; }
    .dfc-choice { border: 1px solid var(--dsw-alias-border-l1); border-radius: 7px; padding: 6px 10px; background: var(--dsw-alias-bg-base); color: var(--dsw-alias-label-primary); cursor: pointer; font: inherit; text-align: left; }
    .dfc-choice:hover, .dfc-choice:focus-visible { border-color: var(--dsw-alias-brand-primary); outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: 1px; }
    .dfc-choice:disabled { cursor: default; opacity: 0.55; }
  `;


  // ---- component ---------------------------------------------------------
  function ChoiceAction(props) {
    const { sessionId, useChat, useInput, inputActions, t } = props;
    const text = key => typeof t === 'function' ? t(key) : (dictionaries.zh[key] || key);
    const [notice, setNotice] = React.useState('');
    const [lastSource, setLastSource] = React.useState('');
    const chat = useChat(snapshot => snapshot);
    const input = useInput(state => state);
    const latest = findLatestReply(chat, sessionId);
    const messageId = latest ? latest.data.finalNode.messageId : undefined;
    const parsed = latest ? extractQuestion(contentText(latest.data)) : null;
    const sourceKey = String(sessionId) + ':' + String(messageId || '');

    React.useEffect(() => {
      if (lastSource !== sourceKey) {
        setLastSource(sourceKey);
        setNotice('');
      }
    }, [sourceKey]);

    const insertChoice = createInsertChoiceHandler(input, inputActions, result => setNotice(result === 'busy' ? '' : text(result)));

    if (!hasChoices(parsed)) return null;
    const busy = !input || input.phase !== 'plain';
    const panelLabel = text(parsed.origin === 'plugin-suggestion' ? 'suggestionLabel' : 'panelLabel');
    // Busy feedback follows the live input phase, never a sticky click notice.
    const visibleNotice = busy ? text('busy') : lastSource === sourceKey ? notice : '';
    return h('div', { className: 'dfc-root' },
      h('style', null, css),
      h('section', { className: 'dfc-panel', 'aria-label': panelLabel, 'aria-live': 'polite', 'data-origin': parsed.origin },
        h('p', { className: 'dfc-title' }, panelLabel),
        h('p', { className: 'dfc-question' }, parsed.question),
        h('p', { className: 'dfc-hint' }, text(parsed.origin === 'plugin-suggestion' ? 'suggestionHint' : 'choose')),
        parsed.candidates.length > 0 && h('div', { className: 'dfc-list', role: 'group', 'aria-label': panelLabel },
          ...parsed.candidates.map((choice, index) => h('button', {
            key: `${sourceKey}:${index}`, type: 'button', className: 'dfc-choice', disabled: busy,
            onClick: () => insertChoice(choice),
          }, choice))
        ),
        visibleNotice && h('p', { className: 'dfc-notice', role: 'status' }, visibleNotice)
      )
    );
  }

  return {
    inject: ['slots', 'locale'],
    apply(ctx) {
      ctx.effect(() => ctx.locale.register(NS, dictionaries), 'followup-choices-prototype: locale dictionaries');
      const t = ctx.locale.bind(NS);
      function LocalizedChoiceAction(props) {
        return h(ChoiceAction, { ...props, t });
      }
      ctx.slots.inject(SLOT, () => ctx.slots.register({
        name: SLOT, id: 'followup-choices-prototype', order: SLOT_ORDER, locale: NS,
      }, LocalizedChoiceAction));
    },
  };
}
