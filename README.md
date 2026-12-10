# Follow-up Choices Prototype

DSH Web Client plugin that adds a low-weight “回答这句…” (Answer this…) action to finalized assistant messages that end in a clear question. It opens an editable inline panel and inserts the chosen answer at the composer’s captured selection. It never submits the message.

## Behavior

- Uses the session-scoped `conversation.chat.assistant-actions` slot and reads the owning Chat and input selectors. It only offers the action for settled, non-interrupted assistant messages with durable message IDs.
- Limits detection to a final question sentence. Candidate choices are prefilled only when the question explicitly says “选/采用/用 A 还是 B” (or English “choose/use/pick A or B”). Otherwise the user writes their own answer. The detector is intentionally heuristic and may miss natural phrasings.
- Captures the composer insertion span at the explicit “放入输入框” click and uses `inputActions.insertText`; stale draft revisions are refused by the native insertion action. Existing text, reference chips, and attachments are preserved. It does not call `setDraft` or submit.
- The panel is inline and keyboard-operable, uses the host theme tokens and Client locale dictionaries for Chinese and English, and says the answer is only added to the draft.

## Use

The action appears below a settled assistant reply when its final sentence is a clear question. Open it, review or edit the question, then choose an explicitly listed option or enter your own answer. “放入输入框” inserts the response at the current cursor; check the draft and send it yourself if you want.

The detector is heuristic and can miss natural question phrasing. It only pre-fills choices when the source explicitly says “选/采用/用 A 还是 B” or “choose/use/pick A or B”; otherwise, write your own answer. The plugin does not send messages, make model requests, or send conversation content to an external service.

## Verification limits

The live slot contract and theme token set were read from the current DSH Host via Cordis Inspect. Installed `@deepseek-ai/dsh-client-ui-conversation` source confirms the input action contract: `captureInsertion()` + `insertText(text, span)` is revision-guarded and preserves structured content. Installed Chat source confirms the message node has `kind`, `data.status`, `data.blocks`, and `data.finalNode.messageId`.

This prototype has not been installed or exercised in the running GUI, so the rendered appearance and end-to-end interaction remain unverified. The live Host Inspect confirmed the slot exists and exposes `messageId`, `sessionId`, `useChat`, `useInput`, and `inputActions`. Installed Chat and input source confirm the message and revision-guarded insertion contracts. The UX review recommended a textual action, explicit preview, no automatic send, and safe session/draft handling; those requirements informed this draft.
