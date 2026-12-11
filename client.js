window.__ModuleLoader__.load({
  id: '@local/dsh-followup-choices-prototype',
  factory(require) {
    const React = require('react');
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
        panelLabel: '需要回答的问题', choose: '点选答案，或直接在输入框作答。',
        inserted: '已将答案放入草稿，可修改后发送。', busy: '当前输入框正忙，请稍后再试。',
        changed: '输入框已变化，答案未写入。请重新选择。', failed: '无法写入草稿，请手动输入答案。',
      },
      en: {
        panelLabel: 'Question to answer', choose: 'Choose an answer, or type directly in the input.',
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

    // ---- question parsing (pure) -------------------------------------------
    /** Longest question text kept; applies to the cut-out question, not the reply. */
    const MAX_QUESTION_LENGTH = 600;
    /** Shortest question text kept, to avoid surfacing stray fragments. */
    const MIN_QUESTION_LENGTH = 5;
    /** A reply qualifies only when it ends with a question mark (plus closers). */
    const QUESTION_TERMINATOR = /[?？][」』”"'）)】\]]*\s*$/;
    /** Sentence boundaries used to isolate the trailing question. Question marks
     *  are deliberately absent: the last question mark ends the reply, so treating
     *  `?？` as a boundary would truncate a multi-sentence question. */
    const SENTENCE_BOUNDARIES = ['。', '！', '!', '.'];

    /** Drop inline code and bold markers so wording comparisons stay literal. */
    function stripInlineMarkdown(text) {
      return String(text || '')
        .replace(/`([^`]+)`/g, '$1')
        .replace(/\*\*([^*]+)\*\*/g, '$1')
        .replace(/__([^_]+)__/g, '$1');
    }

    /** Remove decorative quotes/brackets wrapping one alternative. */
    function trimWrappedQuotes(text) {
      return String(text || '')
        .trim()
        .replace(/^[“「『"'（(【\[]+/, '')
        .replace(/[”」』"'）)】\]]+$/, '')
        .trim();
    }

    /**
     * Read alternatives from a contextual proposal followed by an explicit
     * selection prompt, e.g. “二选一：A，或者 B。你说哪个，或者要不要先都停着。”
     */
    function extractContextualChoices(text) {
      const original = String(text || '');
      // Do not turn quoted examples or Markdown code samples into live actions.
      if (/^\s*>/m.test(original) && /(?:二选一|你说哪个|你选哪个|告诉我选哪个)/m.test(original)) return [];
      const source = stripInlineMarkdown(original).replace(/\s+/g, ' ').trim();
      const promptIndex = source.search(/(?:你说哪个|你选哪个|告诉我选哪个)/);
      if (promptIndex < 0) return [];
      const beforePrompt = source.slice(0, promptIndex);
      const afterPrompt = source.slice(promptIndex);
      if ((beforePrompt.match(/```/g) || []).length % 2 !== 0) return [];
      const wrappedFence = source.match(/```[\s\S]*?```/g) || [];
      if (wrappedFence.some(block => block.includes('二选一') && block.includes('你说哪个'))) return [];
      const promptLine = original.split(/\r?\n/).find(line => /(?:你说哪个|你选哪个|告诉我选哪个)/.test(line));
      if (promptLine && /^\s*>/.test(promptLine)) return [];
      if (!/(?:你说哪个|你选哪个|告诉我选哪个)[，,]?\s*(?:(?:或者|还是|或)\s*(?:要不要|是否)?[^。！？!?]*[。！？!?]?)?$/.test(afterPrompt.trim())) return [];
      const proposal = source.match(/二选一\s*[:：]\s*([^。！？!?]+)[。！？!?]/);
      if (!proposal) return [];
      const choices = proposal[1].split(/\s*(?:，|,)\s*(?:或者|还是|或)\s*/).map(choice =>
        trimWrappedQuotes(choice.replace(/[（(][^）)]*[）)]/g, '').trim())
      );
      const pause = source.match(/(?:你说哪个|你选哪个|告诉我选哪个)[，,]\s*(?:或者|还是|或)\s*(?:要不要|是否)\s*([^。！？!?]+)[。！？!?]?$/);
      if (pause) choices.push(trimWrappedQuotes(pause[1].replace(/^(?:先)?/, '先').trim()));
      if (choices.length < 2 || choices.length > 8 || choices.some(choice => !choice || choice.length > 80)) return [];
      return [...new Set(choices)].length === choices.length ? choices : [];
    }

    /** Read explicitly offered alternatives from one question sentence. */
    function extractCandidates(text, contextText = text) {
      const source = stripInlineMarkdown(text);
      const context = stripInlineMarkdown(contextText);
      if (/(?:你)?选(?:哪一个|哪个)(?:？|\?)?\s*$/.test(source)) {
        const labels = [...context.matchAll(/(?:^|\n)\s*[-*]\s*([A-Z])\s*[:：]/g)].map(match => match[1]);
        if (labels.length >= 2 && labels.length <= 8 && new Set(labels).size === labels.length) return labels;
      }
      const zh = source.match(/(?:选(?:择)?|采用|选用|用)\s*([^，,；;:：.。?？]{1,80}?)\s*(?:，|,)?\s*(?:还是|或者|或)\s*([^，,；;:：.。?？]{1,40}?)\s*(?:吗)?\s*$/);
      let raw = null;
      if (zh) {
        const prefix = zh[1].split(/[、，,]/).map(trimWrappedQuotes).filter(Boolean);
        raw = [...prefix, trimWrappedQuotes(zh[2])];
      } else {
        // Also recognize a direct either/or question such as “要我继续做，还是要调整？”
        // without requiring a separate 选/采用/用 cue. Strip the conversational
        // lead-in and modal 要 so the buttons contain the actual alternatives.
        const directZh = source.match(/^(?:要我|我该)\s*([^，,；;:：.。?？]{1,40}?)\s*(?:，|,)?\s*(?:还是|或者)\s*(?:要)?\s*([^，,；;:：.。?？]{1,40}?)\s*(?:吗)?\s*$/);
        if (directZh) {
          raw = [directZh[1], directZh[2]].map(trimWrappedQuotes);
        } else {
          const en = source.match(/(?:choose|use|pick)\s+(.{1,40}?)\s*,?\s+or\s+(.{1,40})$/i);
          if (en) raw = [en[1], en[2]].map(trimWrappedQuotes);
        }
      }
      if (!raw || raw.length < 2 || raw.length > 8) return [];
      if (raw.some(item => item.length < 1 || item.length > 80)) return [];
      if (new Set(raw).size !== raw.length) return [];
      return raw;
    }

    /** Build the card's draft-only click handler from the current composer APIs. */
    function createInsertChoiceHandler(input, inputActions, onResult) {
      return function insertChoice(choice) {
        if (!input || input.phase !== 'plain') { onResult('busy'); return; }
        if (!inputActions || typeof inputActions.captureInsertion !== 'function' || typeof inputActions.insertText !== 'function') {
          onResult('failed');
          return;
        }
        try {
          const span = inputActions.captureInsertion();
          if (!span) { onResult('changed'); return; }
          onResult(inputActions.insertText(choice, span) ? 'inserted' : 'changed');
        } catch (error) {
          onResult('failed');
        }
      };
    }

    /** Match only the exact, terminal instruction confirmed for the card. */
    function extractReplyInstruction(text) {
      const plain = String(text || '');
      const match = plain.match(/回复‘([^‘’“”"'`\r\n]{1,80})’即可$/);
      if (!match) return null;
      const value = match[1].trim();
      if (!value) return null;
      const prefix = plain.slice(0, match.index);
      const codeFences = prefix.match(/```/g) || [];
      const inlineTicks = prefix.match(/`/g) || [];
      if (codeFences.length % 2 !== 0 || inlineTicks.length % 2 !== 0) return null;
      const suffixStart = plain.lastIndexOf('回复', match.index);
      if (suffixStart < 0) return null;
      const lineStart = plain.lastIndexOf('\n', suffixStart) + 1;
      const line = plain.slice(lineStart, match.index);
      if (/^\s*>/.test(line)) return null;
      const beforeAction = plain.slice(0, suffixStart);
      if (/[“\"'][^”\"']*$/.test(beforeAction)) return null;
      return { question: prefix.trim(), candidates: [value], prompt: true };
    }

    /**
     * Extract the trailing question of one assistant reply.
     * @returns `{ question, candidates }`, or null when the reply has no usable question.
     */
    function extractQuestion(text) {
      const instruction = extractReplyInstruction(text);
      if (instruction) return instruction;
      const contextualChoices = extractContextualChoices(text);
      if (contextualChoices.length > 0) {
        const question = stripInlineMarkdown(String(text || '')).trim();
        if (question.length <= MAX_QUESTION_LENGTH) return { question, candidates: contextualChoices, prompt: true };
      }
      const flattened = String(text || '').replace(/\s+/g, ' ').trim();
      if (!flattened) return null;
      const terminatorMatch = flattened.match(QUESTION_TERMINATOR);
      if (!terminatorMatch) return null;
      const terminator = terminatorMatch[0].replace(/\s+$/, '');
      const body = flattened.slice(0, flattened.length - terminatorMatch[0].length).trim();
      if (!body) return null;
      let boundary = -1;
      for (const marker of SENTENCE_BOUNDARIES) {
        if (marker === '.') {
          const sentencePeriods = body.matchAll(/\.(?=\s+[A-Z])/g);
          for (const match of sentencePeriods) boundary = Math.max(boundary, match.index);
          continue;
        }
        boundary = Math.max(boundary, body.lastIndexOf(marker));
      }
      const display = body.slice(boundary + 1).trim();
      const question = `${display}${terminator}`;
      if (question.length < MIN_QUESTION_LENGTH || question.length > MAX_QUESTION_LENGTH) return null;
      return { question: stripInlineMarkdown(question), candidates: extractCandidates(display, String(text || '')) };
    }

    // ---- chat node identification (pure) ----------------------------------
    /** Concatenate the plain-text blocks of one assistant data payload. */
    function contentText(data) {
      const blocks = data && data.blocks;
      if (!Array.isArray(blocks)) return '';
      return blocks.filter(block => block && block.kind === 'text').map(block => block.text || '').join('\n').trim();
    }

    /**
     * Whether one Chat Node is a finished, non-interrupted assistant reply.
     * Detection is feature-based: the closed `'assistant-step'` payload carries
     * `status: 'settled'` plus a durable `finalNode` whose own kind is
     * `'assistant'` (`AssistantMessageNode.kind`). Node `kind` strings are never
     * compared against `'assistant'`, because that value only exists on the
     * nested message node.
     */
    function isFinishedAssistantReply(node) {
      if (!node || typeof node !== 'object') return false;
      if (node.visibility === 'hidden') return false;
      const data = node.data;
      if (!data || typeof data !== 'object') return false;
      if (data.status !== 'settled') return false;
      if (!Array.isArray(data.blocks)) return false;
      if (!Number.isInteger(data.turn) || !Number.isInteger(data.step)) return false;
      const finalNode = data.finalNode;
      if (!finalNode || typeof finalNode !== 'object') return false;
      if (finalNode.kind !== 'assistant') return false;
      if (!finalNode.messageId) return false;
      if (!Number.isInteger(finalNode.seq)) return false;
      if (finalNode.interrupted === true) return false;
      return true;
    }

    /** Read a finalized assistant reply from ChatNodeStore without assuming iteration order. */
    function getChatNodes(chat) {
      if (!chat || !chat.nodes) return [];
      if (typeof chat.nodes.values === 'function') return Array.from(chat.nodes.values());
      if (Array.isArray(chat.order) && typeof chat.nodes.get === 'function') {
        return chat.order.map(key => chat.nodes.get(key)).filter(Boolean);
      }
      return [];
    }

    /** A real user input after the reply makes its still-pending actions obsolete. */
    function hasLaterUserInput(chat, reply) {
      const replySeq = reply && reply.data && reply.data.finalNode && reply.data.finalNode.seq;
      const legacyNodes = chat && chat.legacy && chat.legacy.nodes;
      if (!Number.isInteger(replySeq) || !Array.isArray(legacyNodes)) return false;
      return legacyNodes.some(node => node && (node.kind === 'user' || node.kind === 'steering') &&
        Number.isInteger(node.seq) && node.seq > replySeq);
    }

    /** Latest actionable assistant reply not superseded by a later user input. */
    function findLatestReply(chat) {
      const actionable = getChatNodes(chat)
        .filter(node => isFinishedAssistantReply(node))
        .map(node => ({ node, parsed: extractQuestion(contentText(node.data)) }))
        .filter(entry => entry.parsed && Array.isArray(entry.parsed.candidates) && entry.parsed.candidates.length > 0)
        .sort((left, right) => right.node.data.finalNode.seq - left.node.data.finalNode.seq);
      return actionable.find(entry => !hasLaterUserInput(chat, entry.node))?.node;
    }

    // ---- component ---------------------------------------------------------
    /** A question card is useful only when it can offer at least one action. */
    function hasChoices(parsed) {
      return Boolean(parsed && Array.isArray(parsed.candidates) && parsed.candidates.length > 0);
    }

    function ChoiceAction(props) {
      const { sessionId, useChat, useInput, inputActions, t } = props;
      const text = key => typeof t === 'function' ? t(key) : (dictionaries.zh[key] || key);
      const [notice, setNotice] = React.useState('');
      const [lastSource, setLastSource] = React.useState('');
      const chat = useChat(snapshot => snapshot);
      const input = useInput(state => state);
      const latest = findLatestReply(chat);
      const messageId = latest ? latest.data.finalNode.messageId : undefined;
      const parsed = latest ? extractQuestion(contentText(latest.data)) : null;
      const sourceKey = String(sessionId) + ':' + String(messageId || '');

      React.useEffect(() => {
        if (lastSource !== sourceKey) {
          setLastSource(sourceKey);
          setNotice('');
        }
      }, [sourceKey]);

      const insertChoice = createInsertChoiceHandler(input, inputActions, result => setNotice(text(result)));

      if (!hasChoices(parsed)) return null;
      const busy = !input || input.phase !== 'plain';
      return h('div', { className: 'dfc-root' },
        h('style', null, css),
        h('section', { className: 'dfc-panel', 'aria-label': text('panelLabel'), 'aria-live': 'polite' },
          h('p', { className: 'dfc-title' }, text('panelLabel')),
          h('p', { className: 'dfc-question' }, parsed.question),
          h('p', { className: 'dfc-hint' }, text('choose')),
          parsed.candidates.length > 0 && h('div', { className: 'dfc-list', role: 'group', 'aria-label': text('panelLabel') },
            ...parsed.candidates.map((choice, index) => h('button', {
              key: `${sourceKey}:${index}`, type: 'button', className: 'dfc-choice', disabled: busy,
              onClick: () => insertChoice(choice),
            }, choice))
          ),
          notice && h('p', { className: 'dfc-notice', role: 'status' }, notice)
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
  },
});
