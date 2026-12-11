# Follow-up Choices Prototype

DSH Web Client plugin that automatically shows the final question of the latest settled, non-interrupted assistant reply in a card directly above the composer, in the composer's normal layout flow. When the question explicitly offers two alternatives, the user can choose one to insert into the draft; the answer is never submitted automatically.

## Behavior

- Registers on the session-scoped `conversation.input.dock` slot (`order: 20`), which the host documents as "Full-width entries above the composer card" and renders in the composer stack, before the composer card itself. It reads the current session's Chat and input selectors and follows the latest finished assistant reply.
- **No longer** uses `conversation.input.overlay`. That slot's anchor is `height: 0; position: absolute` inside the composer card, so entries there float over the card and do not participate in layout. It is only suitable for floating hints, not for a card above the input.
- Automatically displays a detected trailing question, without a separate action button.

## Reply selection

The card is driven only by a reply that satisfies every condition below; anything else hides the card.

- The node is visible (hidden nodes are skipped).
- Its payload reports `status: 'settled'`.
- Its payload carries `finalNode` with a durable `messageId`.
- `finalNode.interrupted` is not set, so an aborted turn never surfaces a stale question.
- `finalNode.kind` is `'assistant'` — that field is the nested message node's own kind, **not** the Chat row kind. The Chat row kind (`'assistant-step'`) is never compared to `'assistant'`; detection works from the settled/`finalNode`/`messageId` features instead, so it does not depend on a kind literal.

The newest actionable finished assistant message by its underlying event `seq` wins; Chat store iteration/render order is not used as a chronology signal. A later ordinary assistant explanation does not consume that reply's pending choices. Any later finalized `user` or `steering` message whose `seq` is greater than the reply's `finalNode.seq` invalidates its choices, including a short acknowledgment. A page reload alone does not invalidate choices because it adds no user message. If the snapshot does not contain a later user/steering node, the plugin does not infer one from absence.

If the newest reply is still running or was interrupted, the search continues backwards to the previous finished reply, unless a later user/steering message has already made that reply's actions obsolete.

## Question detection

- A finished assistant reply may also end with the exact literal instruction `回复‘X’即可` (with `X` a non-empty, single-line value of at most 80 characters). The action card displays the preceding context and one button whose inserted value is exactly `X`. No alternate quote marks, trailing punctuation, or trailing whitespace are accepted.
- The no-question instruction is ignored when it appears only inside Markdown inline/fenced code, inside ordinary quotation marks, or before later reply text. It is available only from the latest finished assistant reply; user messages do not qualify.
- Otherwise the reply must end with `?` or `？` (trailing closing quotes/brackets and whitespace allowed).
- The question is cut from the last `。`, `！`, `!` or `.`. Question marks are **not** treated as sentence boundaries, so a question containing an earlier `?` keeps its full text instead of collapsing into a fragment.
- The cut-out question must be at least 5 and at most 600 characters. The 600-character cap applies to the question sentence, **not** to the whole reply, so long answers whose question sits at the end still display.
- Alternatives are read from the cut-out question after removing inline code and bold markers. Chinese matches require an explicit choice cue such as `选/选择/采用/选用/用 A 还是 B`; lists joined by `、` before `还是/或` are split into separate choices (for example, `选红色、蓝色还是绿色吗？` yields three buttons). A trailing `吗` is question wording, not part of the last choice.
  - Direct Chinese prompts such as `要我继续做，还是要调整？` are recognized without a separate choice verb. Contextual proposals such as `二选一：A，或者 B。你说哪个，或者要不要先都停着。` expose the listed actions and the explicit pause option.
  - Options are stripped of wrapping quotes/brackets, must be distinct, and must be 1–80 characters. A question card is shown only when at least one selectable action was extracted; open-ended questions such as `有什么我可以帮你的吗？` do not render an empty answer card.
- Detection is heuristic and may miss natural phrasings. When it finds no selectable action, no card is rendered.

## Interaction

- Choosing an alternative inserts it at the composer's captured cursor through `inputActions.captureInsertion()` + `inputActions.insertText()`. The normal input remains available for a free-form answer.
- The plugin never sends the message automatically: it does not call `submit()` and does not call `setDraft()`.
- Guarded failure paths all leave the draft untouched and show a status line: a non-`plain` input phase reports "input is busy", a missing/rejected insertion span or `insertText` returning `false` reports that the draft changed, and a missing `inputActions` or a thrown insertion reports that the answer could not be written.
- The inline card uses host theme tokens and Client locale dictionaries for Chinese and English.

## Verification limits

The slot contract, Chat Node shape, and input action face were confirmed by reading the installed `@deepseek-ai/dsh-client-ui-conversation` and `@deepseek-ai/dsh-client-ui-chat` type declarations and renderer code, and the parsing/selection logic was exercised directly. `node --check` passes. The rendered appearance and end-to-end interaction in a running GUI have **not** been visually verified.
