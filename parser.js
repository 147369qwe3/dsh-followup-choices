const MAX_QUESTION_LENGTH = 600;
const MIN_QUESTION_LENGTH = 5;
// Confirmation and alternative parsing share the same operation-request heads.
const OPERATION_REQUEST_HEAD = /^(?:你)?(?:需要我|要不要(?:我)?|要我)\s*/;

export function stripInlineMarkdown(text) {
  return String(text || '').replace(/`([^`]+)`/g, '$1').replace(/\*\*([^*]+)\*\*/g, '$1').replace(/__([^_]+)__/g, '$1');
}
function trimWrappedQuotes(text) {
  return String(text || '').trim().replace(/^[“「『"'（(【\[]+/, '').replace(/[”」』"'）)】\]]+$/, '').trim();
}
function extractContextualChoices(text) {
  const original = String(text || '');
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
  const choices = proposal[1].split(/\s*(?:，|,)\s*(?:或者|还是|或)\s*/).map(choice => trimWrappedQuotes(choice.replace(/[（(][^）)]*[）)]/g, '').trim()));
  const pause = source.match(/(?:你说哪个|你选哪个|告诉我选哪个)[，,]\s*(?:或者|还是|或)\s*(?:要不要|是否)\s*([^。！？!?]+)[。！？!?]?$/);
  if (pause) choices.push(trimWrappedQuotes(pause[1].replace(/^(?:先)?/, '先').trim()));
  if (choices.length < 2 || choices.length > 8 || choices.some(choice => !choice || choice.length > 80)) return [];
  return [...new Set(choices)].length === choices.length ? choices : [];
}
export function extractCandidates(text, contextText = text) {
  const source = stripInlineMarkdown(text); const context = stripInlineMarkdown(contextText);
  if (isInformationQuestion(source)) return [];
  if (/(?:你)?选(?:哪一个|哪个)(?:？|\?)?\s*$/.test(source)) {
    const labels = [...context.matchAll(/(?:^|\n)\s*[-*]\s*([A-Z])\s*[:：]/g)].map(match => match[1]);
    if (labels.length >= 2 && labels.length <= 8 && new Set(labels).size === labels.length) return labels;
  }
  // Only a prospective head may introduce the legacy choice verb. Never
  // search inside an arbitrary subject such as 你选择的文件是… .
  const choiceScope = source.replace(/^(?:(?:现在|这次)[^，,]{0,20}[，,]\s*)?(?:你(?:现在|接下来)?(?:可以|更想|想|希望|打算)|请|我们(?:应该|可以)?)?\s*/, '');
  const zh = choiceScope.match(/^(?:选择|选用|采用|使用|选|用)(?!的|了|过)\s*([^，,；;:：.。?？]{1,80}?)\s*(?:，|,)?\s*(?:还是|或者|或)\s*([^，,；;:：.。?？]{1,40}?)\s*(?:吗)?\s*$/);
  let raw = null;
  if (zh) raw = [...zh[1].split(/[、，,]/).map(trimWrappedQuotes).filter(Boolean), trimWrappedQuotes(zh[2])];
  else {
    const directScope = source.replace(OPERATION_REQUEST_HEAD, '').replace(/^我该\s*/, '');
    const directZh = directScope !== source && directScope.match(/^([^，,；;:：.。?？]{1,80}?)\s*(?:，|,)?\s*(?:还是|或者)\s*(?:要)?\s*([^，,；;:：.。?？]{1,80}?)\s*(?:吗)?\s*$/);
    if (directZh) raw = [directZh[1], directZh[2]].map(value => trimWrappedQuotes(value.replace(OPERATION_REQUEST_HEAD, '')));
    else {
      // English states the choice either as an instruction (Choose A or B) or as
      // a question whose frame (Which … prefer / Shall I …) already names the
      // alternatives; the frame is not part of either option.
      const en = source.match(/(?:choose|use|pick)\s+(.{1,40}?)\s*,?\s+or\s+(.{1,40})$/i)
        || source.match(/(?:which|what)(?:\s+one)?\s+(?:would|do|shall|should)\s+(?:you\s+)?(?:prefer|like|choose|pick|want)[:：]?\s*(.{1,80}?)\s*,?\s+or\s+(.{1,80}?)\s*[?？]?\s*$/i)
        || source.match(/(?:shall|should)\s+i\s+(.{1,60}?)\s*,?\s+or\s+(.{1,60}?)\s*[?？]?\s*$/i);
      if (en) raw = [en[1], en[2]].map(value => trimWrappedQuotes(value.trim()));
    }
  }
  if (!raw || raw.length < 2 || raw.length > 8 || raw.some(item => item.length < 1 || item.length > 80) || new Set(raw).size !== raw.length) return [];
  return raw;
}
function extractReplyInstruction(text) {
  const plain = String(text || ''); const match = plain.match(/回复‘([^‘’“”"'`\r\n]{1,80})’即可$/); if (!match) return null;
  const value = match[1].trim(); if (!value) return null; const prefix = plain.slice(0, match.index);
  // Negation governs the instruction, not the quoted operand. Read the local
  // clause before 回复 so 别/不需要/禁止 cannot become affirmative buttons.
  const clause = prefix.split(/[。！？!?\n]/).at(-1);
  if (/(?:请勿|勿|别|不必|不用|不要|无需|不需要|不能|不可|不得|禁止|避免|停止)(?:(?:你|您|我|再|继续|直接|仅|只|去|尝试|进行|任何)\s*)*$/.test(clause.trim())) return null;
  if ((prefix.match(/```/g) || []).length % 2 !== 0 || (prefix.match(/`/g) || []).length % 2 !== 0) return null;
  const suffixStart = plain.lastIndexOf('回复', match.index); if (suffixStart < 0) return null;
  const lineStart = plain.lastIndexOf('\n', suffixStart) + 1; if (/^\s*>/.test(plain.slice(lineStart, match.index))) return null;
  if (/[“"'][^”"']*$/.test(plain.slice(0, suffixStart))) return null;
  return { question: prefix.trim(), candidates: [value], prompt: true };
}
// Remove examples before every parsing branch. Keep character positions and line
// boundaries so an earlier prompt cannot become terminal when trailing code is hidden.
function activePromptText(text, conditional = false) {
  const original = String(text || '');
  const blank = value => value.replace(/[^\r\n]/g, ' ');
  let fence = null, example = false;
  let source = original.split('\n').map(line => {
    const plain = stripInlineMarkdown(line).trim();
    const outerPairs = { '`': '`', '“': '”', '「': '」', '『': '』', '"': '"', "'": "'" };
    const trimmed = line.trim();
    if (conditional && outerPairs[trimmed[0]] === trimmed.at(-1) && /你要是同意|不同意就说/.test(line)) return blank(line);
    if (!fence && !/^\s*>|^(?: {4}|\t)/.test(line) && /^(?:回到当前请求|实际操作|当前请求|实际请求)[:：]/.test(plain)) {
      example = false;
      // Leave the prefix intact until after code indentation checks.
    }
    if (/^(?:#{1,6}\s*)?(?:(?:下面|以下|下列)(?:是)?(?:一段|一个|一份|一些)?\s*)?(?:文档说明|命令说明|示例|例子|例如|用法|格式说明|documentation|examples?)\s*(?:[:：]|$)/i.test(plain)) example = true;
    const marker = line.match(/^\s{0,3}(`{3,}|~{3,})/);
    if (marker) {
      if (!fence) fence = { char: marker[1][0], length: marker[1].length };
      else if (marker[1][0] === fence.char && marker[1].length >= fence.length) fence = null;
      return blank(line);
    }
    if (example || fence || /^\s*>/.test(line) || /^(?: {4}|\t)/.test(line)) return blank(line);
    return conditional ? line : line.replace(/^(\s*)(?:回到当前请求|实际操作|当前请求|实际请求)[:：]\s*/, value => blank(value));
  }).join('\n');
  source = source.replace(/(`+)[^\r\n]*?\1/g, value => conditional || /[?？]|回复|确认计划|二选一|你(?:说|选)哪个|要我|你要是同意|不同意就说|你点一个|你定[:：]|你挑[:：]|choose|pick/i.test(value) ? blank(value) : value);
  source = source.replace(/“[^”]*”|‘[^’]*’|「[^」]*」|『[^』]*』|"[^"\r\n]*"|'[^'\r\n]*'/g,
    (value, index) => {
      // A literal instruction's operand is data, even when it contains prompt
      // words. Only this exact terminal curly-quote form is exempt; an outer
      // quotation, blockquote, or code span still hides the whole instruction.
      const instructionValue = /^‘[^‘’“”"'`\r\n]{1,80}’$/.test(value)
        && source.slice(0, index).endsWith('回复') && source.slice(index + value.length) === '即可';
      if (instructionValue) return value;
      if (conditional) return /^[「『“‘"'][A-Z][」』”’"']$/.test(value) ? value : blank(value);
      return /回复|确认[^’”」』]*[?？，,]|二选一|你(?:说|选)哪个|需要我|要不要|要我|你要是同意|不同意就说|你点一个|你定[:：]|你挑[:：]|我该|选择?|采用|选用|是否|还是|或者|怎么|[吗么][？?]|choose|pick|use\s/i.test(value) ? blank(value) : value;
    });
  // Masked trailing quotes/code are outside the active request scope. Do not
  // invalidate earlier active questions merely because that tail was hidden.
  return source;
}

// Action vocabulary is shared by confirmations and natural alternatives. It
// describes operations, never factual predicates such as 支持/需要/已经/是.
const ACTION = /^(?:(?:先|再|继续|接着|直接|顺手|重新|只|暂时|暂|不)\s*)*(?:把[^，,？?]{1,80}|按(?:这个|这两步|当前|上述|此)[^，,？?]{0,50}|继续|整理|合并|检查|跑|扫|运行|执行|修复|修好|生成|导出|发送|删除|取消|保留|重试|补上|调整|修改|写|处理|清理|补充|统一|缩短|列|做|看|展开|停|提交|暂停|换成|确认计划|提出|告诉我)/;
// Classify the question's speech act before any candidate branch runs. A
// requested operation may itself contain 是否 or 选择; a following evaluation
// predicate makes that a factual question rather than consent to execute it.
function isInformationQuestion(question) {
  const body = stripInlineMarkdown(question).replace(/[？?]$/, '').replace(/[吗么]$/, '').trim();
  const evaluation = '(?:安全|危险|可行|正确|合理|必要|合适|有效|可靠|合法|正常|有必要|有风险|需要|支持|允许|可用)';
  // Interrogative heads and referential completed-state subjects ask for facts.
  // Object modifiers after an operation (已经下载的文件/关于原理的文档) do not.
  if (/^(?:为什么|为何|你(?:现在|目前)?(?:知道|了解|听说|已经|曾经)|是否所有)/.test(body)) return true;
  if (/^(?:你|您)?(?:已经|之前|曾经)?(?:选(?:择|用)?|采用|使用|用)(?:了|过|的)/.test(body)) return true;
  const request = OPERATION_REQUEST_HEAD.test(body) || /^(?:.*[，,])?(?:是否|确认)\s*/.test(body);
  const requestedAction = body.replace(OPERATION_REQUEST_HEAD, '');
  const operation = requestedAction !== body && ACTION.exec(requestedAction);
  if (operation && /^(?:完|过)?的/.test(requestedAction.slice(operation[0].length))) return true;
  // Terminal existence/state predicates and consequence assertions are facts
  // about the proposed/referred action, even when a relative clause starts 要我.
  // Keep nominal modifiers (会导致…的原因/存在的文件) outside this predicate scope.
  if (/(?:是否|是不是|有没有|还|仍然)(?:还|仍然|确实|已经)?\s*(?:存在|丢失|缺失|可见|完成|成功|生效)(?:了|着)?$/.test(body) || /(?:存不存在|在不在|有没有丢失)$/.test(body)) return true;
  if (/(?:会|会不会|可能|能)(?:导致|造成|引起|带来|影响)[^，,的]{1,100}$/.test(body)
    || /^(?:是否|是不是)[^，,]*(?:导致|造成|引起|带来|影响)[^，,的]{1,100}$/.test(body)) return true;
  // Predicate scope is signalled by a copula/evaluation or interrogative
  // complement, rather than the mere presence of a topic word in an object.
  if (new RegExp('(?:是否|是不是|会不会|能不能|可不可以|能否|是否会|是否能)\\s*' + evaluation).test(body)) return true;
  if (new RegExp('(?:是|更|很|会|是否)?' + evaluation + '(?:的|一点|一些)?$').test(body)) return true;
  if (/(?:表示|说明|意味着).*(?:什么|哪些|何种)|(?:有|是|有什么|是什么|有何)(?:什么|哪些|何种)?(?:含义|意思|原理|原因|区别)|(?:含义|意思|原理|原因|区别)(?:是什么|有哪些|是啥)$/.test(body)) return true;
  if (!request && /(?:是什么|有哪些|有几|多少|多大|哪里工作|住在|邮箱|年龄|生日|手机号)/.test(body)) return true;
  return false;
}
function extractConfirmation(question, context) {
  const body = stripInlineMarkdown(question).trim().replace(/[？?]$/, '').replace(/[吗么]\s*$/, '');
  if (/难道|不是不|不想让|按那个/.test(body) || /^(?:说明|补充背景)[:：]/.test(body)) return null;
  const match = body.match(/^(.*?)(?:((?:你)?(?:需要我|要不要(?:我)?|要我))|是否|确认)\s*(.+)$/);
  if (!match || (match[1] && !/[，,]$/.test(match[1]))) return null;
  const requestBody = body.slice(match[1].length);
  let action = (OPERATION_REQUEST_HEAD.test(requestBody) ? requestBody.replace(OPERATION_REQUEST_HEAD, '') : match[3]).trim();
  // A parallel alternative is never an affirmative confirmation draft. If its
  // choice scope cannot be resolved, prefer no card to authorizing both paths.
  if (/还是|或者/.test(action)) return null;
  if (!ACTION.test(action) || action.length > 160) return null;
  if (/^(?:(?:先|再|继续|重新)\s*)*(?:运行|执行|删除|发送|生成|导出|修改)了/.test(action)) return null;
  if (action === '继续') {
    const proposal = (context + match[1]).match(/我可以(?:接着|继续)?\s*([^。！？?，,\n]+)[，,]?\s*$/);
    if (proposal && ACTION.test(proposal[1])) action += proposal[1];
  }
  // Keep conditions verbatim. A contextual proposal is only used to resolve a
  // bare 继续, never to invent an object for a different request.
  const condition = match[1] && !/^我可以/.test(match[1]) ? match[1] : '';
  const negative = action.match(/^(先|暂时)?不(.+)$/);
  if (negative) {
    const operand = negative[2];
    // Removing 不 is only a reliable complement for one unconditional action.
    // Compound constraints (只/并/条件/second negation) must never reverse a
    // protected operation such as 不删除备份 when the user declines the plan.
    const single = !condition && !/[，,；;、]|并|同时|然后|再|只|仅|除了|如果|若|当|等|才|不|别|没|且|但|而|和|及/.test(operand)
      && /^(?:发送|删除|取消|保留|导出|修改|运行|生成|整理|检查)[^？?]{1,100}$/.test(operand);
    return { question, candidates: single ? ['是，' + action, '否，' + operand] : [condition + action, '暂不执行'], prompt: true, origin: 'confirmation' };
  }
  const operation = action.match(/继续|合并|整理|检查|执行|修复|修好|重试|导出|列成表格|生成预览|生成|发送|删除|修改|处理|运行|跑/);
  const verb = operation?.[0] === '修好' ? '修复' : operation?.[0] === '跑' ? '检查' : operation?.[0] || '开始';
  const constrained = /(?:^只|^仅)|[，,；;].*(?:不|只|仅)|(?:并|且).*(?:不|只|仅)/.test(action);
  const decline = constrained ? '暂不执行' : action.startsWith('取消') ? '不' + action : '暂不' + verb;
  return { question, candidates: [condition + action, decline], prompt: true, origin: 'confirmation' };
}

// Locate questions independently of trailing explanations. Quoted punctuation is
// masked during segmentation so an embedded “why?” stays in its outer question.
function questionSegments(source) {
  const masked = source.replace(/“[^”]*”|‘[^’]*’/g, value => value.replace(/[?？]/g, '\u0001'));
  const segments = [];
  for (const match of masked.matchAll(/[^。！!？?\n]+[？?]/g)) {
    let start = match.index;
    const englishBoundary = [...match[0].matchAll(/\.(?=\s+[A-Z])/g)].at(-1);
    if (englishBoundary) start += englishBoundary.index + 1;
    const question = source.slice(start, match.index + match[0].length).trim();
    if (question.length >= MIN_QUESTION_LENGTH && question.length <= MAX_QUESTION_LENGTH) segments.push({ question, index: start, end: match.index + match[0].length });
  }
  // A closing hand-back asks the same thing without a question mark
  // (先改代码还是先补测试，你说). Only the final paragraph qualifies, and the pair
  // still has to parse as supplied alternatives, so prose ending this way stays inert.
  const tail = source.replace(/\s+$/, '');
  if (!/[？?]$/.test(tail)) {
    const lastPara = tail.split(/\n\s*\n/).at(-1) ?? '';
    const text = lastPara.trim();
    if (/(?:你说|你定|你挑|你看着办|你说了算|二选一)\s*[。.]?$/.test(text)
      && text.length >= MIN_QUESTION_LENGTH && text.length <= MAX_QUESTION_LENGTH) {
      segments.push({ question: text, index: tail.length - lastPara.length, end: tail.length });
    }
  }
  return segments;
}
function validChoices(values) {
  return values.length >= 2 && values.length <= 8 && values.every(value => value && value.length <= 160) && new Set(values).size === values.length;
}
// Everyday enumeration frames name both branches themselves: 你可以…也可以…,
// 一是…二是…, 第一，…；第二，…, 做法一：…；做法二：…, 方案A：…；方案B：…,
// 首选…，备选…, 建议…，或者… and 二选一：…，还是…. The frame replaces the closing
// choice question, so no trailing 你选哪个 is required. Each reader returns the two
// branches it matched, or null when the shape does not apply.
const ENUMERATION_LABELS = '(?:做法|方案|办法|思路|路径|选项|选择)';
const ENUMERATION_LABELS_CLASS = '[A-Za-z一二三四五六七八九1-9]';
const ENUMERATION_FRAMES = [
  body => body.match(/^(?:你|您)?(?:也)?(?:可以|可)\s*(.{1,40}?)\s*[，,]\s*(?:也|还)(?:可以|可|能)\s*(.{1,40}?)\s*[。.]?$/),
  body => body.match(/^第?[一1][是、,，:：]\s*(.{1,40}?)\s*[，,；;]\s*第?[二2][是、,，:：]\s*(.{1,40}?)\s*[。.]?$/),
  body => body.match(/^第一\s*[，,：:]\s*(.{1,40}?)\s*[；;]\s*第二\s*[，,：:]\s*(.{1,40}?)\s*[。.]?$/),
  body => body.match(new RegExp(`^${ENUMERATION_LABELS}一\\s*[：:]\\s*(.{1,40}?)\\s*[；;]\\s*${ENUMERATION_LABELS}二\\s*[：:]\\s*(.{1,40}?)\\s*[。.]?$`)),
  // Two plan branches may carry their own labels (方案 A：…；方案 B：…), possibly on
  // separate lines, which enumerationRequests joins with a space.
  body => body.match(new RegExp(`^${ENUMERATION_LABELS}\\s*(${ENUMERATION_LABELS_CLASS})\\s*[：:]\\s*(.{1,50}?)\\s*(?:[；;，,]|\\s+)\\s*${ENUMERATION_LABELS}\\s*(${ENUMERATION_LABELS_CLASS})\\s*[：:]\\s*(.{1,50}?)\\s*[。.]?$`)),
  body => body.match(/^首选\s*(.{1,50}?)\s*[，,；;]\s*备选\s*(.{1,50}?)\s*[。.]?$/),
  body => body.match(/^(?:我)?建议\s*(.{1,50}?)\s*[，,]\s*(?:或者|还是|也可以|也可以考虑)\s*(.{1,50}?)\s*[。.]?$/),
  body => body.match(/^二选一\s*[：:]\s*(.{1,50}?)\s*[，,]\s*(?:还是|或者)\s*(.{1,50}?)\s*[。.]?$/),
  body => body.match(/^(?:两条|两个选项|两条路|两种走法)\s*[：:]\s*第?一\s*条?\s*[，,：:]\s*(.{1,50}?)\s*[；;]\s*第?二\s*条?\s*[，,：:]\s*(.{1,50}?)\s*[。.]?$/),
  // Two operations joined by a bare slash (先改代码 / 先补测试), a shape that also
  // appears in paths, so both sides must read as operations and stay short.
  body => body.replace(/[，,]?\s*(?:(?:你|您)(?:来)?(?:挑|定|选|决定)(?:一个|一下)?|二选一)[？?]?\s*$/, '')
    .replace(/[。.]\s*$/, '')
    .match(/^([^/]{1,40}?)\s*\/\s*([^/]{1,40})$/),
];
function frameChoices(body) {
  // A count prefix names the same pair (两条路：一是…，二是…).
  const stripped = body.replace(/^(?:两条|两个选项|两条路|两种走法)\s*[：:]\s*/, '');
  for (const variant of stripped === body ? [body] : [body, stripped]) {
    for (const frame of ENUMERATION_FRAMES) {
      const match = frame(variant);
      if (!match) continue;
      // The labelled-plan reader captures both labels; equal labels name one plan,
      // not a pair.
      if (match.length === 5 && match[1] === match[3]) return [];
      // A trailing hand-back frame (…，你定) names the addressee, not the branch.
      const handBack = /[，,]?\s*(?:(?:你|您)(?:来)?(?:挑|定|选|决定)(?:一个|一下)?|二选一)[？?]?\s*$/;
      const values = (match.length === 5 ? [match[2], match[4]] : [match[1], match[2]])
        .map(text => trimWrappedQuotes(text.trim().replace(handBack, '').trim()));
      // A branch that spans a sentence boundary means the frame swallowed a second
      // clause (二选一：提交，或者暂停。你说哪个，或者要不要先停着。); the follow-up
      // ask owns those extra branches, so this reader must not answer for it.
      if (values.some(text => /[。！!]/.test(text))) return null;
      // A three-item run (一是…二是…三是…) has no two-option frame; leaving it
      // closed is safer than swallowing the third item into the second option.
      const thirdLabel = /(?:第?[一二三四五六七八九十][是、,，:：])|(?:(?:做法|方案|办法|思路|路径|选项|选择)[一二三四五六七八九十])/;
      if (values.some(text => thirdLabel.test(text))) return [];
      // A frame labels prose too (结论：一是背景不足，二是数据偏差), so both branches
      // still have to read as operations before they may become drafts.
      if (!values.every(isActionOption)) return [];
      return validChoices(values) ? values : [];
    }
  }
  return null;
}
function naturalChoices(question) {
  const body = question.replace(/[？?。.]$/, '').replace(/[吗么]$/, '').trim()
    // A short trailing hand-back may follow an explanatory note. Remove that
    // note only when it explicitly returns the choice to the addressee.
    .replace(/[，,]\s*但(?:是)?[^。！？?]{0,48}(?:由)?(?:你|您)(?:来)?(?:挑|定|选|决定)(?:一个|一下)?$/, '');
  if (/^(?:你已经|你(?:现在|目前|平时)?用\s|为什么|是否所有)|难道/.test(body)) return [];
  const legacy = extractCandidates(body);
  if (legacy.length) return legacy;
  const framed = frameChoices(body);
  if (framed) return framed;
  // A trailing 二选一 marker names the pair itself (先改代码、先补测试，二选一), so
  // 顿号 or 逗号 separated branches count as supplied alternatives without a verb.
  const marked = body.replace(/[，,]?\s*二选一\s*[。.]?\s*$/, '');
  if (marked !== body) {
    const pair = marked.split(/\s*[、，,；;]\s*/).map(text => text.trim()).filter(Boolean);
    if (pair.length === 2 && pair.every(isActionOption)) return validChoices(pair) ? pair : [];
  }
  // A leading clause may introduce the pair ("这里两条路：要么A，要么B"), the pair
  // may carry more than two branches, and branches may be split by 分号 or 顿号.
  // The closing choice question is what turns them into supplied alternatives, so
  // it is required; report prose with 要么…要么… never ends with one.
  const segments = body.split(/\s*[，,；;、]\s*/).map(text => text.trim()).filter(Boolean);
  // An explicit choose verb may head a run of three or more branches
  // (你选先改代码、先补测试，还是先停); the verb owns the question, not an option.
  const headed = segments[0].match(/^(?:你|您)(?:现在|接下来|这次)?\s*(?:更)?\s*(?:要|想|希望|打算|选择|选用|采用|选|挑|点|定|决定)\s*(.+)$/);
  if (headed && segments.length >= 3) {
    const values = [headed[1], ...segments.slice(1).map(text => text.replace(/^(?:要么|或者|还是)\s*/, ''))]
      .map(text => trimWrappedQuotes(text.replace(/[。.]$/, '').trim()));
    if (values.length >= 2 && values.every(isActionOption)) return validChoices(values) ? values : [];
  }
  const branches = segments.map(text => text.replace(/^[^：:]{0,20}[：:]\s*/, ''))
    .filter(text => /^(?:要么|或者)\s*\S/.test(text))
    .map(text => trimWrappedQuotes(text.replace(/^(?:要么|或者)\s*/, '').trim()));
  // A bare hand-back ("要么 A，要么 B，你说") closes the enumeration the same way
  // 你选哪个 does; it names the addressee, not a third branch.
  const asks = segments.some(text => /^(?:你|您)?(?:现在|接下来|这次)?\s*(?:更)?\s*(?:要|想|希望|打算|选|挑|点|定|倾向|偏|决定)\s*(?:哪个|哪一个|哪一条|哪一条路|哪项|哪样|哪一样|一个|一条)$/.test(text))
    || segments.some(text => /^(?:你|您)(?:来)?(?:说说|说|定|看着办|说了算|挑|选)(?:吧|了算)?[。.]?$/.test(text));
  if (branches.length >= 2 && asks) return validChoices(branches) ? branches : [];
  // Two clauses closed by an explicit ask name the pair even without 还是/或者:
  // 先改代码（A），再补测试（B），你选哪个？ and A 更稳妥，B 更快，你选哪个？. A
  // trailing label (（A）, [B], = A, → B, —— C) is a tag, not part of the draft, and
  // a clause that leads with its own label drafts just that label.
  {
    const askTail = /^(?:你|您)?(?:现在|接下来|这次|来)?\s*(?:更)?\s*(?:要|想|选|挑|点|定|决定|倾向|偏|走|用|说)\s*(?:哪(?:个|一个|一条)|哪(?:条|项|样)|定|说吧?)?[？?]?$/;
    const stripLabel = text => {
      const bare = String(text)
        .replace(/\s*(?:[（(\[【]\s*(?:[A-Za-z0-9一二三四五六七八九十]{1,2})\s*(?:方案)?\s*[）)\]】]|[=＝]+\s*(?:[A-Za-z0-9一二三四五六七八九十]{1,2})|(?:→|->|——|—)\s*(?:[A-Za-z0-9一二三四五六七八九十]{1,2}))\s*$/, '')
        .replace(/^\s*(?:前者|后者|第[一二]条|[一二]者)\s*/, '')
        .trim();
      const leading = bare.match(/^(?:方案|选项|做法|办法)?\s*[（(\[【]?\s*([A-Za-z0-9一二三四五六七八九])\s*[）)\]】]?\s+(?=\S)/);
      return leading ? leading[1] : bare;
    };
    if (segments.length >= 3 && askTail.test(segments.at(-1))) {
      const pair = segments.slice(0, -1);
      // A run of three branches is a multi-branch question the pair reader must
      // not answer for.
      if (pair.length === 2) {
        const values = pair.map(stripLabel);
        if (values.every(text => isActionOption(text) || /^[A-Za-z0-9一二三四五六七八九]$/.test(text))) return validChoices(values) ? values : [];
      }
    }
  }
  const parts = body.split(/\s*[，,]?\s*(?:还是|或者|或(?!许))\s*/);
  if (parts.length !== 2) return [];
  // The addressee and an explicit choose verb introduce the supplied
  // alternatives; neither is part of either option. Wrapping quotes belong to
  // the option as a whole (你选「X」还是「Y」), so they are removed before the
  // action test instead of after it.
  let left = parts[0].replace(/^(?:另外[，,]\s*)?(?:这次|这部分)?\s*/, '')
    .replace(/^(?:明天|今天|今晚|明早|下午|上午|稍后|回头|下周|本周)\s*/, '')
    .replace(/^(?:你|您)?(?:说的|想要的|选的|问的|挑的)\s*/, '')
    // 是先改代码还是先补测试 puts a copula in front of the first branch.
    .replace(/^是\s*(?=\S)/, '')
    // A question frame may front the first branch (先做哪个：改代码还是补测试);
    // it asks which of the branches, which is the pair itself, not an option.
    // An 二选一 header names the pair itself (二选一：提交还是暂停？).
    .replace(/^(?:二|两|三)选一\s*[：:]\s*/, '')
    .replace(/^[^：:]{0,12}哪(?:一)?(?:个|项|条|条路|步|样)?[^：:]{0,6}[：:]\s*/, '')
    // 你是想先改代码还是先补测试 keeps a copula between the address and the verb.
    .replace(/^(?:你|您)(?:现在|接下来|这次)?\s*(?:是|在)?\s*(?:更)?\s*(?:要|想|希望|打算|选择|选用|采用|选|挑|倾向|偏|用|定|决定)?\s*/, '')
    .replace(/^(?:要我|我该|请)\s*/, '').replace(/^要(?=继续)/, '').replace(/^要(?=调整)/, '');
  let right = parts[1].replace(/^要(?=调整)/, '').replace(/^要(?=继续)/, '')
    // A trailing hand-back frame names the addressee, not the option.
    .replace(/[，,]?\s*(?:(?:由)?(?:你|您)(?:来)?(?:挑|定|选|决定)(?:一个|一下)?|二选一)\s*$/, '')
    .replace(/[，,]?\s*(?:你|您)(?:来)?(?:说|说说)(?:吧|了算)?\s*$/, '');
  // Plan labels identify the alternative, not the action body.
  const stripPlanLabel = text => text.replace(/^(?:方案|选项|做法|办法|思路|路径)\s*[A-Z0-9一二三四五六七八九]\s*[：:]\s*/, '').trim();
  left = stripPlanLabel(left);
  right = stripPlanLabel(right);
  // A separator left dangling by the split and a bare modal in front of a label are
  // punctuation and grammar, not part of the option (要 A 还是 B / 先改代码；还是…).
  const tidy = text => text.replace(/[，,；;、]\s*$/, '').trim()
    .replace(/^(?:要|想|选|挑|用|走)\s+(?=[A-Za-z0-9一二三四五六七八九]{1,2}$)/, '')
    .replace(/[（(](?:推荐|备选|可选|推荐项|备选项)[）)]\s*$/, '').trim();
  left = tidy(left);
  right = tidy(right);
  // A choose or preference verb asks which of the two named things the user
  // wants, so the pair is a supplied alternative even when both sides are bare
  // nouns (你选图片还是表格). The 20-character cap and the rejection of 哪个/哪一
  // keep an unresolved question (你更倾向于哪个方案，还是先等等) out.
  // Brackets are removed before trimWrappedQuotes, which strips any trailing
  // bracket character on its own and would leave 实时同步（代价小 unbalanced.
  const addressed = /^(?:另外[，,]\s*)?(?:这次|这部分)?\s*(?:你|您)?(?:现在|接下来|这次)?\s*(?:更)?\s*(?:要|想|希望|打算|选择|选用|采用|选|挑|点|定|倾向|偏|决定)\s*\S/.test(parts[0].trim());
  if (addressed) {
    const bare = text => String(text).replace(/[（(][^（()）]*[）)]/g, ' ').replace(/\s+/g, ' ').trim();
    const strippedLeft = bare(left), strippedRight = bare(right);
    if (strippedLeft && strippedRight) { left = strippedLeft; right = strippedRight; }
  }
  left = trimWrappedQuotes(left);
  right = trimWrappedQuotes(right);
  // Share an explicit operation only for a bare object on the right (图片/表格).
  const operation = left.match(/^(先处理|处理|先看|看|保留|选择|选用|采用|用|选)(.+)$/);
  if (operation && !ACTION.test(right) && !isActionOption(right)) right = operation[1] + right;
  // A prospective output-format request has an explicit deliverable and 要/用;
  // unlike a personal-state question (你用 Windows...), it asks for a choice.
  const output = left.match(/^(?:这份|最终|输出的)?(?:报告|文档|摘要|预览|材料|结果)(?:要|用)(.+)$/);
  if (output) left = output[1];
  // An alternative request needs a named operation on the left, never a bare
  // noun. isActionOption admits verbs the picker list uses but ACTION omits
  // (改…, 按…), so 改单模型重跑还是按原方式重试 is a supplied pair.
  const short = text => Boolean(text) && text.length <= 24 && !/[？?。！!]|哪个|哪一|哪条|哪项/.test(text);
  if (!ACTION.test(left) && !isActionOption(left) && !output && !(addressed && short(left) && short(right))) return [];
  const values = [left, right].map(text => trimWrappedQuotes(String(text).replace(/[，,]?\s*(?:由)?(?:你|您)(?:来)?(?:挑|定|选|决定)(?:一个|一下)?[？?]?\s*$/, '').trim()));
  return validChoices(values) ? values : [];
}
function isListChoiceRequest(question) {
  if (isInformationQuestion(question)) return false;
  // Tier questions have a closed prospective grammar; the word 档 alone must
  // not widen factual, evaluative or personal-state questions into choices.
  if (/哪(?:一)?档/.test(question)) return /^(?:你|您)(?:现在|接下来)?(?:来|想|希望)?(?:定|决定|选定|选)哪(?:一)?档[？?]$/.test(question)
    || /^(?:你|您)(?:现在|接下来)?(?:想|希望)?往哪(?:一)?档走[？?]$/.test(question);
  return /(?:你.*(?:选|挑|倾向|更想.*哪|希望.*(?:哪|怎么))|请.*选)/.test(question)
    || /^(?:你|您)(?:现在|接下来)?(?:来|想|希望)?(?:定|决定|选定)哪(?:一)?(?:个|项|条|种)[？?]$/.test(question)
    // 用／走／做 + 哪X asks the same question in plainer words (用哪种导出？). 选／挑
    // stay out: 您选哪个？ must keep working as the header of a list whose items
    // still have to prove their own intent.
    || /^(?:那么|那|这)?\s*(?:你|您)?(?:现在|接下来)?(?:要|想)?(?:用|走|做)哪(?:一)?(?:个|项|条|种)[？?]$/.test(question);
}
// A deliberately small pipe-table grammar. Escaped pipes, HTML and multiline
// cells are outside this branch; uncertain structure never supplies labels.
function tableCells(line) {
  const text = line.trim();
  if (!text.includes('|') || /\\|[<>]/.test(text)) return null;
  const cells = text.replace(/^\|/, '').replace(/\|$/, '').split('|').map(cell => cell.trim());
  return cells.length >= 2 ? cells : null;
}
function tableOptions(lines, start) {
  const header = tableCells(lines[start]), divider = tableCells(lines[start + 1] || '');
  let end = start + 1;
  while (end < lines.length && lines[end].includes('|') && lines[end].trim()) end++;
  if (!header || !divider || !/^(?:档|选项|方案|选择|路径|做法)$/.test(header[0].replace(/^(\*|_)([^*_]+)\1$/, '$2'))
    || divider.length !== header.length || !divider.every(cell => /^:?-{3,}:?$/.test(cell))) return { end, options: [] };
  const rows = lines.slice(start + 2, end).map(tableCells);
  if (rows.length < 2 || rows.length > 8 || rows.some(row => !row || row.length !== header.length)) return { end, options: [] };
  const labels = rows.map(row => row[0].match(/^([A-Z])(?:$|[\s.．、:：)）,，;；—–-])/)?.[1]);
  if (labels.some(label => !label) || new Set(labels).size !== labels.length) return { end, options: [] };
  return { end, options: labels.map(label => ({ label })) };
}
// Scan structural separators before removing inline code delimiters. Symbols in
// paired objects are data, including colons in filenames and circled numbers.
function choiceStructure(text) {
  const pairs = { '（': '）', '(': ')', '[': ']', '【': '】', '“': '”', '‘': '’', '「': '」', '『': '』', '"': '"', "'": "'" };
  const stack = [], top = new Set();
  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (char === '`') {
      const run = text.slice(i).match(/^`+/)[0], end = text.indexOf(run, i + run.length);
      if (end < 0 || text.slice(i, end).includes('\n')) return null;
      i = end + run.length - 1; continue;
    }
    if (stack.at(-1) === char) { stack.pop(); continue; }
    if (pairs[char]) { stack.push(pairs[char]); continue; }
    if (/[）)\]】”’」』]/.test(char)) return null;
    if (!stack.length) top.add(i);
  }
  return stack.length ? null : top;
}
function choiceDisplay(text) { return conditionalSources(text).raw.trim(); }
function actionTitle(text) {
  const top = choiceStructure(text);
  if (!top) return null;
  const colon = [...top].find(index => /[:：]/.test(text[index]));
  const title = choiceDisplay(text.slice(0, colon ?? text.length));
  return title && title.length <= 160 && /^(?:(?:先|再|继续|接着|只|暂时)\s*)*(?:改|修改|修复|整理|检查|保留|暂停|停|运行|执行|生成|导出|处理|清理|补充|收口|动|转)/.test(title)
    && !/已经|已(?:完成|存在|删除)|[？?]/.test(title) ? title : null;
}
function letterChoiceRow(line) {
  const plain = choiceDisplay(line).replace(/^[-*]\s+/, '').trim();
  const annotated = plain.match(/^([A-Za-z])\s*(?:（([^（）()\r\n]{1,80})）|\(([^（）()\r\n]{1,80})\))\s*[:：]\s*(\S.*)$/);
  const ordinary = plain.match(/^([A-Za-z])[.．、:：)）]\s*(\S.*)$/);
  return annotated ? annotated[1] : ordinary ? ordinary[1] : null;
}
function isActionOption(text) {
  // Classify the predicate before display normalization removes object markers.
  // Paired code/quotes/brackets are literal data, not assertions about the action.
  const source = conditionalSources(text, true).raw.trim(), top = choiceStructure(source);
  if (!top) return false;
  const predicate = source.split('').map((char, index) => top.has(index) ? char : ' ').join('');
  const action = predicate.match(/^(?:(?:先|再|继续|接着|直接|顺手|重新|逐条|只|暂时|暂|不)\s*)*(修改|修复|修好|整理|合并|检查|跑|扫|运行|执行|生成|导出|发送|删除|取消|保留|暂停|重试|补上|补|调整|解释|给|修|写|处理|清理|补充|统一|缩短|列|做|看|展开|提交|换成|收口|定位|等待|回|把|按|改|停|动|转)/);
  if (!action) return false;
  const object = predicate.slice(action[0].length);
  // 是否 is an object only when governed by an explicit checking operation.
  // “修改文件是否安全” instead evaluates the proposed action itself.
  const evaluation = object.search(/是否|能否|(?:是|更|很)(?:安全|可行)|(?:安全|可行)(?:吗|么|$)/);
  if (evaluation >= 0 && action[1] !== '检查') return false;
  for (const status of object.matchAll(/(?:已经|早已|现已|已|尚未|还未|未|正在)\s*(?:完成|存在|删除|修改|修复|生成|导出|运行|执行|停止|结束|生效|通过|进行)/g)) {
    // A relative clause still names the object to operate on: 已经存在的文件.
    const afterStatus = action[0].length + status.index + status[0].length;
    if (/^\s*的\s*\S/.test(source.slice(afterStatus))) continue;
    // In 检查…是否已经完成, completion belongs to the question being checked.
    if (action[1] === '检查' && evaluation >= 0 && /^(?:是否|能否)\s*$/.test(object.slice(evaluation, status.index))) continue;
    return false;
  }
  return true;
}
// A missed verb is uncertainty, not evidence that an item is a noun preference.
// Nominal proof deliberately uses a small full-item vocabulary, never a generic
// short-string/Latin-word fallback (which could also describe an unknown action).
function choiceItemIntent(text) {
  if (isActionOption(text)) return 'action';
  const display = choiceDisplay(text).replace(/[;；。.]\s*$/, '').trim();
  const top = choiceStructure(display);
  if (!top) return 'unknown';
  const predicate = display.split('').map((char, index) => top.has(index) ? char : ' ').join('');
  if (/是否|能否|(?:已经|早已|现已|尚未|还未|正在)|已(?:完成|存在|删除)|(?:是|更|很)(?:安全|可行)/.test(predicate)) return 'factual';
  if (/^(?:(?:新|旧|原始)?(?:摘要|原文)|PDF|Word|Markdown|HTML|TXT|JSON|CSV|DOCX|XLSX|PPTX|PNG|JPEG|SVG|中文|英文|简体中文|繁体中文|红色|蓝色|绿色|黑色|白色)$/i.test(display)) return 'nominal';
  return 'unknown';
}
function circledChoices(body) {
  if (body.length > MAX_QUESTION_LENGTH || /\n\s*\n|(?:^|\n)\s*(?:#|[-*]\s|\d+[.、)）]|报告[:：]|摘要[:：])|[？?]/.test(body)) return [];
  const top = choiceStructure(body);
  if (!top) return [];
  if ([...top].some(index => /[;；\n]/.test(body[index]) && /^\s*(?:\d+|[A-Z])[.．、:：)）]/.test(body.slice(index + 1)))) return [];
  const markers = [...top].filter(index => /[①-⑨]/.test(body[index]));
  if (markers.length < 2 || markers.length > 8 || body.slice(0, markers[0]).trim()) return [];
  const values = [];
  for (let n = 0; n < markers.length; n++) {
    const index = markers[n];
    if (body[index] !== '①②③④⑤⑥⑦⑧'[n]) return [];
    if (n && !/[;；\n]/.test(body[index - 1]) && !/[;；]\s*$|\n\s*$/.test(body.slice(markers[n - 1] + 1, index))) return [];
    const end = markers[n + 1] ?? body.length;
    let value = body.slice(index + 1, end).trim();
    if (n < markers.length - 1) value = value.replace(/[;；]\s*$/, '').trim();
    else value = value.replace(/[。.]$/, '').trim();
    // A bare soft line break is accepted only inside an already paired object.
    // Other continuation prose cannot silently become part of an authorization.
    if ([...top].some(offset => offset > index && offset < end && body[offset] === '\n' && body.slice(offset + 1, end).trim())) return [];
    if (!isActionOption(value)) return [];
    value = choiceDisplay(value).replace(/\s*\n\s*/g, ' ');
    if (!value || value.length > 160) return [];
    values.push(value);
  }
  return validChoices(values) ? values : [];
}
// Structural adapters share one ownership pipeline while draftPolicy retains
// letter labels, the legacy 定 bullet title contract and complete action bodies. They never infer
// options from the user's later reply or the assistant's recommendation.
// activePromptText preserves original coordinates. Restore only inline object
// spans on an otherwise active row; whole hidden rows and structural differences
// cannot be promoted back into executable-looking choices.
function recoverChoiceLine(masked, raw) {
  if (masked === raw) return raw;
  if (!masked.trim() || masked.length !== raw.length) return null;
  const objects = new Set();
  for (const match of raw.matchAll(/(`+)[^\r\n]*?\1|“[^”]*”|‘[^’]*’|「[^」]*」|『[^』]*』|"[^"\r\n]*"|'[^'\r\n]*'/g)) {
    for (let n = match.index; n < match.index + match[0].length; n++) objects.add(n);
  }
  for (let n = 0; n < raw.length; n++) if (masked[n] !== raw[n] && !objects.has(n)) return null;
  return raw;
}
// Finite slots compose choice intent; prefixes are never screenshot identities.
const CHOICE_SLOTS = {
  time: '(?:(?:接下来|下一步|下一轮|这一轮|这次|现在|接着)[，,\\s]*)*',
  polite: '(?:(?:请|麻烦|劳烦)[，,\\s]*)*',
  subject: '(?:(?:由)?[你您](?:来)?|请(?:你|您)?|麻烦(?:你|您)?)',
  core: '(?:选择|挑选|点选|决定|选定|拍板|拿主意|选|挑|点|定)',
  object: '(?:哪(?:一)?(?:个|项|条|种|步|档|份)|一(?:个|条|下)|其一|这些方案|接下来执行哪一步)',
};
function choiceIntent(text) {
  const question = choiceDisplay(text).replace(/^(?:\*\*|__)|(?:\*\*|__)$/g, '').trim(), { time, polite, subject, core, object } = CHOICE_SLOTS;
  if (!question || question.length > MAX_QUESTION_LENGTH || /^[#>]/.test(question) || isInformationQuestion(question)) return null;
  if (/(?:不要|别|请勿|无需|不能|禁止|不必|撤回|取消).{0,20}(?:选|挑|点|定|回复)|(?:他说|她说|写道|原话如下|原文如下)\s*[:：]|(?:已经|曾经|之前|正在).*(?:选|挑|用)|更安全|更可行|性能更好/.test(question)) return null;
  // The addressee may be dropped ("下面两种走法，选一个：") or implied by 从…里.
  const from = '(?:从(?:这|下面|上面|以上|其中|这些|下列)[里中]?[，,]?\\s*)?';
  const imperative = new RegExp('(?:^|[，,])\\s*' + from + time + polite + '(?:' + subject + ')?' + time + '(?:更想|希望|想|打算)?\\s*' + core + '(?!的|了|过)(?:' + object + ')?(?:就行)?[:：？?。.]?$');
  const direct = new RegExp('^' + from + time + polite + '(?:请(?:你|您)?|麻烦(?:你|您)?)' + core + object + '[:：？?。.]?$');
  const declaration = /^(?:两|二|三|四|五|六|七|八|九|几)选一|^可选项|^可选方案|^备选方案|^候选方案|^选项|^(?:可选(?:的)?(?:处理)?(?:方式|选项|路径|方案)?|回答选项|选择项)\s*[:：]$/.test(question);
  if (!imperative.test(question) && !direct.test(question) && !declaration && !(isListChoiceRequest(question) && /(?:选(?:择|定)?哪|挑哪|用哪|走哪|做哪|要哪|更想.*哪|希望.*(?:哪|怎么)|更倾向哪|往哪.*走|你挑一个)/.test(question))) return null;
  return { role: 'choice', mode: 'action-body', polarity: 'positive', certainty: 'explicit', question, declaration };
}
// A reply instruction is read from the raw text (quotes around labels are blanked
// out of scan.masked) and must name exactly the group's markers once each, so a
// mismatched or additional label keeps the list on its action bodies.
function parseInstructionLine(line, markers) {
  if (!line || /^[「“"'‘>`#*>]/.test(line)) return undefined;
  const sentence = line.split(/[。！？!?]/)[0].trim();
  if (!sentence || sentence.length > 60) return undefined;
  // A quoted or reported instruction belongs to whoever said it, not to this reply.
  if (/(?:[他她它]|对方|别人|群里|同事|用户)[^\n。！？，,]{0,8}说|写道|原话|原文如下|引用/.test(sentence)) return undefined;
  if (!/(?:回复|回|选|挑|告诉|说|定|拍板|reply|respond|choose|pick|use)/i.test(sentence)) return undefined;
  // English verbs are words, not labels; Chinese ordinals name a position.
  const spoken = sentence.replace(/\b(?:reply|respond|choose|pick|use|go with|take)\b/gi, ' ');
  // Only single-character tokens can be item labels; a connective such as "or"
  // is a word, not a marker, and must not turn an exact instruction into a mismatch.
  const labels = (spoken.match(/[A-Za-z0-9①-⑨]+/g) || []).filter(token => token.length === 1);
  const ordinals = spoken.match(/第(?:一|二|三|四|五|六|七|八|九|1|2|3|4|5|6|7|8|9)(?:个|项|条|种|方案|选项)?/g) || [];
  if (!labels.length && ordinals.length === markers.length) return { labels: markers, clause: sentence };
  if (labels.length !== markers.length || labels.slice().sort().join('|') !== markers.slice().sort().join('|')) {
    // A sentence that names no label contradicts nothing: 回滚/说明/贴回来 merely
    // contain a reply character, and a hand-back tail (你回哪个都行) names no
    // marker of its own. Only a sentence with labels or ordinals can disagree.
    if (!labels.length && !ordinals.length) return undefined;
    // An explicit 回复/回 instruction naming other labels contradicts the list, so
    // the whole group stays out instead of falling back to its item bodies.
    return /(?:回复|回|reply|respond)/i.test(sentence) ? 'mismatch' : undefined;
  }
  return { labels: markers, clause: sentence };
}
// The clause in front of the reply verb names the choice; the polite head, the
// addressee and the adverb that introduced the instruction are not part of it.
// Stripping repeats because "两条路，麻烦你选 1 或 2：" carries both, and a clause
// with nothing left makes the whole instruction line the question instead.
function instructionClause(line) {
  const verb = (() => {
    for (const pattern of [/回复|回/, /拍板|选|挑|告诉|说/, /定/]) {
      const at = line.search(pattern);
      if (at >= 0) return at;
    }
    return -1;
  })();
  let rest = (verb < 0 ? '' : line.slice(0, verb)).replace(/^[\s，,、：:；;]+/, '');
  // 麻烦/请 at the head is politeness, not the choice: 麻烦你定，回 … → 你定.
  rest = rest.replace(/^(?:麻烦|劳烦|请)[\s，,、：:；;]*/, '');
  for (;;) {
    const trimmed = rest.replace(/[\s，,、：:；;]*(?:你|您|请|麻烦|直接|先|那么|那|就|吧|呢)[\s，,、：:；;]*$/, '').trim();
    if (trimmed === rest.trim()) break;
    rest = trimmed;
  }
  rest = rest.replace(/[\s，,、：:；;]+$/, '').trim();
  if (rest.length >= 2) return rest;
  // An instruction-only header ("回 1 或 2 告诉我：") leaves no clause to name the
  // choice, so the instruction itself becomes the question.
  const whole = line.replace(/[\s，,、：:；;]+$/, '').trim();
  return whole.length >= 2 ? whole : '';
}
function replyInstruction(scan, group) {
  const markers = group.items.map(item => item.marker);
  if (markers.length < 2 || markers.some(marker => !marker)) return undefined;
  const tail = scan.raw.slice(group.span.end, group.span.end + MAX_QUESTION_LENGTH);
  const after = parseInstructionLine((tail.split('\n').find(text => text.trim()) || '').trim(), markers);
  if (after) return after;
  // The instruction may instead sit in the header paragraph above the list, as in
  // "两条路，回 1 或 2 告诉我："; the clause is stripped so the card still names the
  // choice instead of repeating the instruction.
  const paragraph = (scan.raw.slice(0, group.span.start).replace(/\s+$/, '').split(/\n\s*\n/).at(-1) || '').replace(/^\s+/, '');
  const headerLine = choiceDisplay(paragraph.split('\n').map(text => text.trim()).filter(Boolean).at(-1) || '');
  const before = parseInstructionLine(headerLine, markers);
  // A header instruction that names other labels contradicts the list, exactly as a
  // trailing one does; neither may fall back to the item bodies.
  if (before === 'mismatch') return 'mismatch';
  if (before) {
    // Only the clause from the instruction word on is dropped, so a header such as
    // "两条路，回 1 或 2 告诉我：" still names the choice as "两条路".
    // Strong reply verbs win over the 定 in "你定", so "你定，回 1 或 2 告诉我："
    // still names the choice as "你定" instead of leaving an empty clause.
    const named = instructionClause(headerLine);
    return named ? { ...before, question: named } : undefined;
  }
  return after === 'mismatch' ? 'mismatch' : undefined;
}
function choiceSource(text) {
  const raw = String(text || ''), masked = activePromptText(raw), masks = masked.split('\n');
  let offset = 0;
  const lines = raw.split('\n').map((raw, n) => {
    const line = { raw, masked: masks[n], span: { start: offset, end: offset + raw.length } };
    offset = line.span.end + 1; return line;
  });
  // Default prompt masking removes transition labels from the displayed request.
  // Retain their original coordinates first, so earlier prohibitions cannot leak
  // through an explicit return to the current request.
  const transitions = [], activeTransitions = activePromptText(raw, true);
  for (const match of activeTransitions.matchAll(/(?:^|\n)[ \t]*(?:回到当前请求|实际操作|当前请求|实际请求)[:：][ \t]*/g)) {
    transitions.push({ start: match.index, end: match.index + match[0].length });
  }
  return { raw, masked, lines, transitions };
}
function optionGroup(kind, items, start, end, valid = true) {
  const identities = items.map(item => item.marker);
  valid = valid && items.length >= 2 && items.length <= 8 && items.every(item => item.body != null);
  if (kind === 'decimal-list') valid = valid && identities.every((v, n) => v === String(n + 1));
  if (kind === 'cjk-list') valid = valid && identities.every((v, n) => v === '一二三四五六七八九十'[n]);
  if (kind === 'circled-list') valid = valid && identities.every((v, n) => v === '①②③④⑤⑥⑦⑧'[n]);
  if (kind !== 'bullet-list') valid = valid && new Set(identities).size === items.length;
  return { kind, span: { start, end }, items, valid, reason: valid ? '' : 'invalid' };
}
function choiceItem(marker, body, start, end, sourceOrder) {
  return { marker, body, bodySpan: { start, end }, sourceOrder, displayLabel: marker, draftText: null, draftPolicy: null };
}
// Structure adapters produce one data contract before language ownership.
function rowStructure(raw, start, order = 0) {
  const projection = conditionalSources(raw, true), leading = projection.raw.length - projection.raw.trimStart().length;
  const text = projection.raw.trim();
  const label = letterChoiceRow(raw);
  let match, marker, body, kind, valid = true;
  if (label) { marker = label; body = text; kind = 'letter-list'; }
  else if (/^(?:[-*]\s+)?[A-Za-z](?:\s*[（(]|[.．、:：)）])/.test(text)) { marker = text.replace(/^[-*]\s+/, '')[0]; body = ''; kind = 'letter-list'; valid = false; }
  // A bracketed letter marker (（A）修缮、（b）先补测试) is not the annotated
  // form above, where the letter comes first and the bracket holds a note.
  else if ((match = text.match(/^[（(]\s*([A-Za-z])\s*[)）]\s*([\s\S]*)$/))) { marker = match[1]; body = match[2]; kind = 'letter-list'; }
  // Numbered markers accept a leading bracket and fullwidth digits: （1）, (1),
  // １．and 1、 all name the same label, so the marker is normalized to ASCII.
  else if ((match = text.match(/^(?:[-*]\s+)?(?:[（(]\s*)?([0-9０-９]+)\s*[.．、:：)）]\s*([\s\S]*)$/))) { marker = match[1].replace(/[０-９]/g, digit => String(digit.charCodeAt(0) - 0xFF10)); body = match[2]; kind = 'decimal-list'; }
  else if ((match = text.match(/^([①-⑨])\s*([\s\S]*)$/))) { marker = match[1]; body = match[2]; kind = 'circled-list'; }
  else if ((match = text.match(/^(?:[-*]\s+)?([一二三四五六七八九十])\s*[、.．)）]\s*([\s\S]*)$/))) { marker = match[1]; body = match[2]; kind = 'cjk-list'; }
  else if ((match = text.match(/^[-*]\s+([\s\S]*)$/))) { marker = null; body = match[1]; kind = 'bullet-list'; }
  else return null;
  const bodyIndex = text.length - body.length, from = leading + bodyIndex, to = from + body.length;
  const bodyStart = start + (projection.offsets[from] ?? raw.length), bodyEnd = start + (projection.offsets[to - 1] ?? raw.length - 1) + 1;
  const item = choiceItem(marker, body, bodyStart, bodyEnd, order);
  const top = choiceStructure(body), colon = top && [...top].find(index=>/[:：]/.test(body[index]));
  item.titleSpan = {start:bodyStart,end:colon===undefined?bodyEnd:start+(projection.offsets[from+colon] ?? raw.length)};
  item.descriptionSpan = colon===undefined?null:{start:start+(projection.offsets[from+colon+1] ?? raw.length),end:bodyEnd};
  item.span = { start, end: start + raw.length }; item.kind = kind; item.valid = valid && Boolean(body.trim());
  return item;
}
function extractOptionGroups(scan) {
  const groups = [];
  for (let i = 0; i < scan.lines.length;) {
    const firstLine = scan.lines[i];
    if (!firstLine.masked.trim()) { i++; continue; }
    if (firstLine.raw.includes('|') && !rowStructure(firstLine.raw, firstLine.span.start)) {
      const table = tableOptions(scan.lines.map(line => stripInlineMarkdown(line.raw)), i), end = scan.lines[table.end - 1]?.span.end ?? firstLine.span.end;
      const items = table.options.map((item, n) => choiceItem(item.label, '', firstLine.span.start, end, n));
      groups.push(optionGroup('pipe-table', items, firstLine.span.start, end, Boolean(items.length)));
      i = table.end; continue;
    }
    let start = firstLine.span.start, row = rowStructure(firstLine.raw, start);
    if (!row) {
      const top = choiceStructure(firstLine.raw), marker = top && [...top].find(n => /[①-⑨]/.test(firstLine.raw[n]));
      if (top && marker !== undefined) { start += marker; row = rowStructure(firstLine.raw.slice(marker), start); }
    }
    if (!row) { i++; continue; }
    let end = firstLine.span.end, j = i + 1, recoverable = true;
    while (j < scan.lines.length) {
      let line = scan.lines[j];
      if (!line.raw.trim()) {
        let next = j; while (next < scan.lines.length && !scan.lines[next].raw.trim()) next++;
        if (next >= scan.lines.length || !rowStructure(scan.lines[next].raw, scan.lines[next].span.start)) break;
        j = next; line = scan.lines[j];
      }
      const unbalanced = choiceStructure(scan.raw.slice(start, end)) === null;
      if (!rowStructure(line.raw, line.span.start) && !unbalanced && !/^ {1,3}\S/.test(line.raw)) break;
      if (recoverChoiceLine(line.masked, line.raw) === null) recoverable = false;
      end = line.span.end; j++;
    }
    const raw = scan.raw.slice(start, end);
    const structural = raw.replace(/^(\s*(?:[-*]\s+)?(?:\d+|[A-Z]))[)）]/gm, (value, label) => label + ' ');
    const top = choiceStructure(structural), starts = [0];
    // A line indented deeper than the group itself belongs to the item above it,
    // as in a numbered option carrying its own sub-bullets; it is not a sibling.
    const baseIndent = (firstLine.raw.match(/^\s*/) || [''])[0].length;
    const nested = (pos) => ((raw.slice(0, pos).split('\n').at(-1) || '').match(/^\s*/)[0].length) > baseIndent;
  if (row.kind === 'letter-list') for (const match of raw.matchAll(/\n\s*(?=(?:[-*]\s+)?[A-Za-z](?:\s*[（(]|[.．、:：)）]))/g)) {
      const pos = match.index + match[0].length;
      if (!nested(pos)) starts.push(pos);
    }
    if (top) for (const n of top) {
      if (!/[;；\n]/.test(raw[n])) continue;
      const pos = n + 1 + raw.slice(n + 1).match(/^\s*/)[0].length;
      if (!nested(pos) && !starts.includes(pos) && rowStructure(raw.slice(pos).split('\n')[0], start + pos)) starts.push(pos);
    }
    starts.sort((a,b) => a-b);
    const items = starts.map((from,n) => {
      const part = raw.slice(from, starts[n+1] ?? raw.length).replace(/[;；]\s*$/, '').trimEnd();
      const item = rowStructure(part, start + from, n);
      if (item && recoverChoiceLine(scan.masked.slice(item.span.start,item.span.end), scan.raw.slice(item.span.start,item.span.end)) === null) recoverable = false;
      return item;
    });
    const kind = row.kind;
    let valid = recoverable && (Boolean(top) || kind === 'letter-list') && items.every(item => item && item.valid && item.kind === kind);
    if (kind === 'circled-list') valid = valid && Boolean(circledChoices(raw).length);
    const group = optionGroup(kind, items.filter(Boolean), start, end, valid);
    group.raw = raw;
    groups.push(group); i = j;
  }
  return groups;
}
function extractChoiceIntents(scan, groups) {
  const intents = [];
  for (const line of scan.lines) {
    if (!line.masked.trim() || rowStructure(line.raw,line.span.start) || line.raw.includes('|') || /^[\x60“「『"']/.test(line.masked.trim())) continue;
    const group = groups.find(group => group.span.start >= line.span.start && group.span.start < line.span.end);
    const end = group ? group.span.start : line.span.end;
    const transition = scan.transitions.find(marker=>marker.start<=end && marker.end>line.span.start && marker.end<=end);
    const lineStart = transition ? transition.end : line.span.start;
    const raw = scan.raw.slice(lineStart,end), masked = scan.masked.slice(lineStart,end);
    if (recoverChoiceLine(masked,raw) === null) continue;
    const display = choiceDisplay(raw);
    const segments = questionSegments(masked).map(q => ({ text: q.question, start: lineStart + q.index, end: lineStart + q.end }));
    const head = display.split(/(?<=[。！!])\s*/).filter(Boolean).at(-1) || display;
    if (!segments.length) segments.push({ text: head, start: lineStart + Math.max(0, raw.indexOf(head)), end });
    for (const segment of segments) {
      const intent = choiceIntent(segment.text);
      if (intent) intents.push({ ...intent, span: { start: segment.start, end: segment.end + (scan.raw.slice(segment.end,end).match(/^(?:\*\*|__)/)?.[0].length || 0) } });
    }
  }
  return intents;
}
function recommendationBridge(value, group) {
  const text = stripInlineMarkdown(value).trim();
  if (!text) return true;
  if (!group.items.every(item => /^[A-Z]$/.test(item.marker)) || /[？?|]|(?:^|\n)\s*(?:#|[-*]\s|\d+[.、)）])/.test(text)) return false;
  const labels = group.items.map(item => item.marker), paragraphs = text.split(/\n\s*\n/).map(p=>p.trim());
  if (paragraphs.length > 4) return false;
  return paragraphs.every((paragraph,index)=>{
    const recommendation = paragraph.match(/^(?:(?:我|我们)(?:更)?(?:倾向(?:于)?|建议|推荐|优先考虑)\s*|我的看法\s*[:：]\s*)(?:方案|选项)?\s*([A-Z]|\d+)(?=\s|[:：，,。；;]|$)/);
    const continuation = index > 0 && paragraph.match(/^(?:方案|选项)\s*([A-Z]|\d+)(?=\s|的|[:：，,。；;]|$)/);
    const referenced = [...paragraph.matchAll(/(?:^|[\s:：;；,，。]|方案|选项)([A-Z])(?=\s|是|那档|的|[:：，,。；;]|$)/g)].map(m=>m[1]);
    const label = (recommendation || continuation)?.[1];
    return label && labels.includes(label) && referenced.every(label=>labels.includes(label));
  });
}
function emptyChoiceBridge(value) { return /^\s*(?:(?:可选(?:的)?(?:处理)?(?:方式|选项|路径|方案)?|回答选项|选择项)\s*[:：]\s*)?$/.test(value); }
// A list header may be introduced by prose on the same line ("我整理了一下，给你
// 两个选项：") or carry a filler noun ("这里有两个选项："). The statement form
// ("下列两条路都能走通：") still has to fail, so the clause must end on the
// counted noun itself rather than on a predicate about it.
function declaredHeaderText(value) {
  const flat = String(value || '').replace(/\s+/g, ' ').trim();
  let head = flat.split(/[。！？；;\n]/).map(text => text.trim()).filter(Boolean).at(-1) || '';
  const strip = text => text
    .replace(/^(?:我)?(?:整理了一下|看了一下|想了下)?\s*[，,]\s*/, '')
    .replace(/^(?:这里|下面|这样|那么|我)\s*/, '')
    .replace(/^(?:有|给你|给|列出|给出|提供)\s*/, '');
  for (let steps = 0; steps < 3; steps += 1) {
    const next = strip(head);
    if (next === head) break;
    head = next;
  }
  return /^(?:(?:两|三|四|五|几)(?:条|个|种|项)(?:选项|方案|做法|办法|思路|路径|路)?|两条路|两个选项)(?:如下|如下所示|以下)?\s*[：:]$/.test(head)
    || /^(?:二|两|三|四|五|六|七|八|九|几)选一\s*[：:]$/.test(head)
    || /^(?:可选项|可选方案|备选方案|候选方案|选项)(?:如下|如下所示|以下)?\s*[：:]$/.test(head)
    || /^(?:下列|以下)(?:(?:两|三|四|五|几)(?:条|个|种|项|个选项)?|两条路|两个选项|三个方案)?\s*(?:任选|任意选)一条\s*[：:]$/.test(head);
}
function choiceRequest(owner, group, candidates) {
  return {index:owner.span.start,parsed:{question:owner.question,candidates,prompt:true,origin:'explicit-options'},request:{intent:owner,group,span:{start:Math.min(owner.span.start,group.span.start),end:Math.max(owner.span.end,group.span.end)},barriers:[]}};
}
function choiceScope(scan, owner, group, intents, groups) {
  const requestStart = Math.min(owner.span.start, group.span.start), requestEnd = Math.max(owner.span.end, group.span.end);
  // A previous completed request owns its own cancellation. A leading veto with
  // no previous request still governs the first list, even across soft lines.
  let start = 0, end = scan.raw.length;
  for (const transition of scan.transitions) {
    if (transition.end <= requestStart) start = Math.max(start, transition.end);
    if (transition.start >= requestEnd) end = Math.min(end, transition.start);
  }
  for (const intent of intents) {
    if (intent === owner || intent.declaration) continue;
    if (intent.span.end <= requestStart) {
      const prior = groups.filter(candidate => candidate.span.start >= intent.span.end && candidate.span.end < requestStart && emptyChoiceBridge(scan.masked.slice(intent.span.end,candidate.span.start))).at(-1);
      if (prior) start = Math.max(start, requestStart);
    }
    if (intent.span.start >= requestEnd) end = Math.min(end, intent.span.start);
  }
  const mask = scan.masked.slice(start,end);
  // Objects stay opaque even when they contain instruction words. List bodies
  // are supplied alternatives, so an option such as 取消本次选择 is not itself a veto.
  const opaque = mask.replace(/(`+)[^\r\n]*?\1|“[^”]*”|‘[^’]*’|「[^」]*」|『[^』]*』|"[^"\r\n]*"|'[^'\r\n]*'/g, value=>value.replace(/[^\r\n]/g,' '));
  return opaque.split('').map((char,index)=>groups.some(candidate=>start+index>=candidate.span.start && start+index<candidate.span.end)?' ':char).join('');
}
function choiceVeto(text) {
  const prohibition = /(?:^|[。！？!?；;\n])\s*(?:不要|请勿|别|无需|不必|禁止|不能).{0,20}(?:挑|选|点|定|回复)/;
  const withdrawal = /(?:^|[。！？!?；;\n])\s*(?:撤回|取消)\s*(?:刚才|前面|此前|这次|本次|这个|此|该)?(?:的)?\s*(?:选择|选项|选择请求|选择指令|挑选请求)(?:[。！？!?；;\n]|\s|$)/;
  return prohibition.test(text) || withdrawal.test(text);
}
function resolveChoiceRequests(scan) {
  const groups = extractOptionGroups(scan), intents = extractChoiceIntents(scan,groups), requests = [];
  // These reasons stay internal; the normal card never exposes parser jargon.
  requests.diagnostics = {groups,intents,reasons:[]};
  if (!scan.masked.trim()) requests.diagnostics.reasons.push('inactive');
  if (!groups.length) requests.diagnostics.reasons.push('no-structure');
  if (!intents.length) requests.diagnostics.reasons.push('no-intent');
  for (const group of groups) {
    if (!group.valid) { requests.diagnostics.reasons.push('invalid'); continue; }
    const instruction = replyInstruction(scan, group);
    // An explicit reply instruction naming this group's markers is strong enough
    // evidence to keep a verbose list together: without it, a long block of prose
    // numbered items is far more likely to be a report section than a set of options.
    if (group.span.end-group.span.start>MAX_QUESTION_LENGTH && !instruction?.labels && group.kind!=='letter-list' && group.kind!=='pipe-table') { requests.diagnostics.reasons.push('too-long'); continue; }
    const before = intents.filter(intent=>intent.span.end <= group.span.start && group.span.start-intent.span.end < MAX_QUESTION_LENGTH && emptyChoiceBridge(scan.masked.slice(intent.span.end,group.span.start)));
    const after = intents.filter(intent=>intent.span.start >= group.span.end && intent.span.start-group.span.end < MAX_QUESTION_LENGTH && recommendationBridge(scan.masked.slice(group.span.end,intent.span.start),group)
      && !groups.some(next=>next.span.start >= intent.span.end && next.span.start-intent.span.end < MAX_QUESTION_LENGTH && emptyChoiceBridge(scan.masked.slice(intent.span.end,next.span.start))));
    let owners = [...before,...after];
    if (owners.length > 1) { const real = owners.filter(intent=>!intent.declaration); owners = real.length===1 ? real : []; }
    if (!owners.length) requests.diagnostics.reasons.push('ambiguous-or-unowned');
    let owner = owners[0];
    // A reply instruction is read from the raw text because quote characters
    // around the labels are blanked out of scan.masked. The match stays anchored at
    // the start of the tail, so a quoted instruction ("“请回复…”) cannot switch
    // a group to labels, and the labels must still equal the group markers.
    // A reply instruction may spell the labels with any wording: 回复/回/选/告诉我,
    // an optional 数字/序号/一个 filler, labels before or after the verb, and wrapping
    // quotes, so it is matched on what it names rather than on one phrasing.
    if (instruction === 'mismatch') continue;
    const encoding = instruction?.labels;
    if (encoding && encoding.join('|') !== group.items.map(item=>item.marker).join('|')) continue;
    if (owner?.declaration) {
      const adjacent=questionSegments(scan.masked).filter(q=>q.end<=owner.span.start && /^\s*$/.test(scan.masked.slice(q.end,owner.span.start)) || q.index>=group.span.end && /^\s*$/.test(scan.masked.slice(group.span.end,q.index)));
      if (group.kind==='pipe-table' || adjacent.some(q=>isInformationQuestion(q.question))) continue;
    }
    if (!owner && encoding) {
      const preceding = questionSegments(scan.masked).filter(q=>q.end<=group.span.start && emptyChoiceBridge(scan.masked.slice(q.end,group.span.start).replace(/^[*_]+/,''))).at(-1);
      if (preceding && !isInformationQuestion(preceding.question)) owner={question:choiceDisplay(preceding.question).replace(/^(?:\*\*|__)|(?:\*\*|__)$/g,''),span:{start:preceding.index,end:preceding.end}};
      // A header reply instruction may be the only text that names the choice
      // ("这三条我还没修，你回一个「1」「2」「3」就行。"). Only a clause read from the
      // paragraph above the list can supply it; a trailing instruction has none, so
      // it can never turn a statement into a choice owner.
      if (!owner && typeof instruction === 'object' && instruction.question && !isInformationQuestion(instruction.question)) {
        const paragraph = scan.raw.slice(0, group.span.start).replace(/\s+$/, '').split(/\n\s*\n/).at(-1) || '';
        if (paragraph.trim()) owner = { question: instruction.question, span: { start: Math.max(0, group.span.start - paragraph.length), end: group.span.start } };
      }
    }
    // The paragraph directly above a group may introduce it on its own: a question
    // (这两条走哪条？) or a bare header line (两条：). Markdown puts a blank line
    // between that paragraph and the list, so the separator is trimmed first;
    // otherwise the last segment is empty and nothing is seen.
    const precedingText=scan.masked.slice(0,group.span.start).replace(/\s+$/, '');
    const precedingParagraph=precedingText.split(/\n\s*\n/).at(-1) || '';
    const precedingLine=precedingParagraph.split('\n').map(text=>text.trim()).filter(Boolean).at(-1) || '';
    const precedingInstruction=parseInstructionLine(precedingLine, group.items.map(item=>item.marker));
    const normalizedHeader = choiceDisplay(precedingParagraph).trim();
    const declaredHeader = declaredHeaderText(normalizedHeader);
    const explicitHeader = declaredHeader
      || precedingInstruction
      || /^(?:这样|这么办|那就这样|就这么办|选一个|挑一个|你选一个|你挑一个|请你选|请你定|你来定|你自己定)[吧啊了]?\s*[：:]$/.test(normalizedHeader);
    if (!owner && (!scan.masked.slice(group.span.end).trim() || explicitHeader)) {
      const above = scan.masked.slice(0, group.span.start).replace(/\s+$/, '');
      const segment = above.split(/\n\s*\n/).at(-1) ?? '';
      const paragraph = segment.trim();
      const at = { start: Math.max(0, above.length - segment.length), end: group.span.start };
      // A header line names its own items without a question (两条：／下列两条任选一条：
      // ／两条路：). A sequential header (按顺序／依次／步骤) lists steps, not branches.
      const normalizedParagraph = choiceDisplay(paragraph).trim();
      const countHeader = declaredHeaderText(normalizedParagraph);
      // An offer line (这样吧：／选一个吧：) heads the options it introduces; the items
      // below still have to prove their own intent.
      const offerHeader = /^(?:这样|这么办|那就这样|就这么办|选一个|挑一个|你选一个|你挑一个|请你选|请你定|你来定|你自己定)[吧啊了]?\s*[：:]$/.test(normalizedParagraph);
      // Quoted labels are blanked out of scan.masked, so the instruction and its
      // clause are read from the raw header line, exactly as replyInstruction does.
      const rawLine = (scan.raw.slice(0, group.span.start).replace(/\s+$/, '').split(/\n\s*\n/).at(-1) || '')
        .split('\n').map(text => text.trim()).filter(Boolean).at(-1) || '';
      const normalizedLine = choiceDisplay(rawLine);
      const headerInstruction = parseInstructionLine(normalizedLine, group.items.map(item => item.marker));
      const headerQuestion = headerInstruction && typeof headerInstruction === 'object' && /[：:]$/.test(normalizedParagraph)
        ? instructionClause(normalizedLine).replace(/^(?:\*\*|__)|(?:\*\*|__)$/g, '')
        : '';
      const header = paragraph && /[：:]$/.test(normalizedParagraph) && (countHeader || offerHeader || headerQuestion)
        && !/(?:按顺序|依次|顺序执行|步骤|流程|清单)/.test(normalizedParagraph) && !isInformationQuestion(normalizedParagraph);
      // A bare letter list answers the question above it; letters are the strongest
      // marker of a labelled answer, so no separate instruction is needed. Its cap
      // stays at three, and the answer text still has to be present.
      const reads = /[？?]\s*$/.test(paragraph) && /哪(?:条|个|种|样|边|一种)|怎么走|二选一/.test(paragraph)
        && /^(?:letter-list|cjk-list)$/.test(group.kind) && group.items.length <= 3 && group.items.every(item => Boolean(item.body.trim()))
        // A question about the user's own setup (你用哪个浏览器？) asks for a fact,
        // not for the next branch, even when it is phrased as 用哪.
        && !/(?:浏览器|电脑|手机|系统|版本|软件|账号|名字|住在|多大|多久)/.test(paragraph);
      if ((header || reads) && !isInformationQuestion(paragraph)) owner = { question: headerQuestion || choiceDisplay(paragraph).replace(/^(?:\*\*|__)|(?:\*\*|__)$/g, ''), span: at };
    }
    if (!owner) continue;
    if (owner.span.end<=group.span.start && scan.raw.slice(owner.span.end,group.span.start).split('\n').some(line=>line.trim() && !/^(?:可选|回答选项|选择项)/.test(line.trim()) && !/^\*{1,2}$/.test(line.trim()))) continue;
    const scope = choiceScope(scan,owner,group,intents,groups);
    if (choiceVeto(scope) || /(?:^|\n)\s*(?:他说|她说|写道|原话如下|原文如下)\s*[:：]/.test(scope)) continue;
    const section=scan.masked.slice(0,group.span.start).split(/\n\s*\n/).at(-1).trim();
    if (/(?:步骤|流程|实施说明|执行说明|操作说明|说明|报告|问题清单|问题汇总|发现[^。\n]{0,30}(?:问题|缺口))\s*[:：]\s*$/.test(section) || group.kind==='pipe-table' && /(?:^|\n)\s*#{1,6}\s*[^\n]*(?:步骤|流程|问题清单|问题汇总)\s*[:：]?\s*$/.test(section)) continue;
    for (const item of group.items) item.intent = choiceItemIntent(item.body);
    const actionItems=group.items.every(item=>item.intent==='action');
    const nominalItems=group.items.every(item=>item.intent==='nominal');
    // Unencoded numeric/bullet lists use the same proof rule. Mixed intent or
    // unknown items cannot silently change a whole group's drafts to numbers.
    // A declared option list (二选一/可选项/备选方案) names its own items as
    // options, so prose items still answer it with their markers. A numbered
    // list headed by a choice question (你选哪个：) says the same thing about
    // itself: the numbers are the answer, even when the items are prose.
    const numbered = group.kind==='decimal-list' || group.kind==='cjk-list';
    const declaredOptions = Boolean(owner?.declaration) && numbered;
    // A numbered list headed by a choice question passes the proof gate even when
    // its items are prose; the drafts stay complete bodies, because the header
    // asks which way to go rather than for a number.
    const headedOptions = numbered && Boolean(owner) && isListChoiceRequest(owner.question);
    if (!encoding && (numbered || group.kind==='bullet-list') && !actionItems && !nominalItems && !declaredOptions && !headedOptions) continue;
    if ((numbered || group.kind==='bullet-list') && group.items.some(item=>ACTION.test(choiceDisplay(item.body)) && !isActionOption(item.body))) continue;
    const policy=encoding || declaredOptions || group.kind==='letter-list' || group.kind==='pipe-table' || numbered && nominalItems ? 'label-response' : group.kind==='bullet-list' && /定[:：]$/.test(owner.question) ? 'action-title' : 'action-body';
    group.draftPolicy=policy;
    const candidates=group.items.map(item=>{
      const body=item.body.replace(/[;；。.]\s*$/,'').trim();
      item.draftPolicy=policy; item.draftText=policy==='label-response'?item.marker:policy==='action-title'?actionTitle(body):choiceDisplay(body).replace(/\s*\n\s*/g,' ');
      return item.draftText;
    });
    if (!validChoices(candidates) || candidates.length < 2) continue;
    requests.push(choiceRequest(owner,group,candidates));
  }
  return requests;
}
// An imperative reply request can supply labeled alternatives within a
// sentence, without a question mark or one-item-per-line formatting. Keep its
// own sentence as the scope; surrounding reports and trailing notes are not
// answers. This branch only inserts explicit labels, never inferred facts.
function inlineReplyRequests(source, questions) {
  const results = [];
  for (const match of source.matchAll(/(?:^|[。！？!?\n])[ \t]*(请(?:你|您)?回复\s*(?:[:：]\s*)?)/g)) {
    const index = match.index + match[0].indexOf(match[1]);
    const span = source.slice(index).match(/^[^。！？!?]+[。！？!?]?/)?.[0];
    if (!span || span.length > MAX_QUESTION_LENGTH || /\n\s*\n/.test(span)) continue;
    // Explicit yes/no labels do not turn an adjacent factual/personal question
    // into supplied truth. Independent prose breaks this association.
    const before = questions.filter(q => q.end <= index && /^\s*$/.test(source.slice(q.end, index))).at(-1);
    if (before && isInformationQuestion(before.question)) continue;
    const body = span.slice(match[1].length).replace(/[。！？!?]$/, '').trim();
    // A dot is a label marker only before whitespace. Embedded dots in
    // versions, filenames and paths remain data, not additional labels.
    const markers = [...body.matchAll(/(?:^|(?:[，,；;]\s*(?:或者|或)?|(?:或者|或)|\n)\s*)([A-Z])\s*(?:[:：](?![/\\])\s*|[、)）]\s*|[.．]\s+)/g)];
    if (!markers.length || markers[0].index !== 0) continue;
    const labels = markers.map(marker => marker[1]);
    const values = markers.map((marker, n) => body.slice(marker.index + marker[0].length, markers[n + 1]?.index ?? body.length).trim());
    if (!validChoices(labels) || values.some(value => !value || value.length > 160)) continue;
    const items=markers.map((marker,n)=>{const start=index+match[1].length+marker.index;const item=choiceItem(marker[1],values[n],start,start+marker[0].length+values[n].length,n);item.draftText=marker[1];item.draftPolicy='label-response';return item;});
    const group=optionGroup('inline-options',items,index,index+span.length);
    group.draftPolicy='label-response';
    const owner={span:{start:index,end:index+span.length},question:span.replace(/\s+/g,' ').trim(),role:'choice',mode:'label-response',polarity:'positive',certainty:'explicit',replyEncoding:labels};
    results.push(choiceRequest(owner,group,labels));
  }
  return results;
}
// Strip presentation delimiters from both views at identical original offsets.
// The detector keeps opaque code/quotes blank; only the raw view supplies drafts.
function conditionalSources(text, keepCode = false) {
  let raw = String(text || ''), masked = activePromptText(raw, true);
  let objects = raw.replace(/(`+)[^\r\n]*?\1|“[^”]*”|‘[^’]*’|「[^」]*」|『[^』]*』|"[^"\r\n]*"|'[^'\r\n]*'/g, value => value.replace(/[^\r\n]/g, ' '));
  // Decide all delimiter removals in original coordinates. Code interiors are
  // opaque to emphasis parsing, including glob stars and dunder identifiers.
  const removed = new Set();
  const removeEdges = (index, length, width) => {
    for (let n = 0; n < width; n++) { removed.add(index + n); removed.add(index + length - width + n); }
  };
  let emphasis = raw.split('');
  for (const match of raw.matchAll(/(`+)([^\r\n]*?)\1/g)) {
    if (!keepCode) removeEdges(match.index, match[0].length, match[1].length);
    for (let n = match.index; n < match.index + match[0].length; n++) emphasis[n] = 'x';
  }
  emphasis = emphasis.join('');
  for (const pattern of [/\*\*([^*]+)\*\*/g, /__([^_]+)__/g]) {
    for (const match of emphasis.matchAll(pattern)) removeEdges(match.index, match[0].length, 2);
  }
  const project = value => value.split('').filter((_, index) => !removed.has(index)).join('');
  return { raw: project(raw), masked: project(masked), objects: project(objects), offsets: Array.from({length:raw.length},(_,index)=>index).filter(index=>!removed.has(index)) };
}
// A closed conditional grammar for the no-question-mark consent request. Its
// negative label is explicit data; the assistant's own A recommendation is not
// a user answer. Run only on activePromptText, at the actual clause position.
function conditionalConfirmations(source, rawSource = source, objects = rawSource) {
  const results = [];
  const balancedScope = value => {
    if ((value.split('`').length - 1) % 2 !== 0) return false;
    for (const [open, close] of [['“', '”'], ['「', '」'], ['『', '』'], ['‘', '’'], ['"', '"']]) {
      const opens = value.split(open).length - 1, closes = value.split(close).length - 1;
      if (open === close ? opens % 2 !== 0 : opens !== closes) return false;
    }
    return true;
  };
  const pairs = { '「': '」', '『': '』', '“': '”', '‘': '’', '"': '"', "'": "'" };
  for (const match of source.matchAll(/你要是同意\s*[，,]\s*我就按这个范围开工\s*[；;]\s*不同意就说\s*([「『“‘"'])([A-Z])([」』”’"'])/g)) {
    if (pairs[match[1]] !== match[3] || /\r?\n[ \t]*\r?\n/.test(match[0])) continue;
    const index = match.index, clauseEnd = index + match[0].length;
    const before = source.slice(0, index);
    const start = [...rawSource.slice(0, index).matchAll(/\r?\n[ \t]*\r?\n/g)].at(-1);
    let prefixStart = start ? start.index + start[0].length : 0;
    let prefix = before.slice(prefixStart);
    const transition = /(?:^|\n)[ \t]*(?:回到当前请求|实际操作|当前请求|实际请求)[:：][ \t]*/g;
    const resumed = [...prefix.matchAll(transition)].at(-1);
    if (resumed) {
      prefixStart += resumed.index + resumed[0].length;
      prefix = prefix.slice(resumed.index + resumed[0].length);
    }
    const rawPrefix = rawSource.slice(prefixStart, index);
    // Masking must never turn hidden text inside the conditional grammar into
    // valid whitespace. The raw clause itself must be exactly recoverable.
    if (rawSource.slice(index, clauseEnd) !== match[0]) continue;
    const remaining = source.slice(clauseEnd);
    const paragraphEnd = rawSource.slice(clauseEnd).search(/\r?\n[ \t]*\r?\n/);
    const sameParagraph = paragraphEnd < 0 ? remaining : remaining.slice(0, paragraphEnd);
    const nextTransition = [...sameParagraph.matchAll(transition)][0];
    const after = nextTransition ? sameParagraph.slice(0, nextTransition.index) : sameParagraph;
    const suffix = after.match(/^[^。！？!?]*[。！？!?]?/)?.[0] || '';
    if (!/^(?:\s*[，,]\s*我照你说的做\s*[，,]\s*不争)?\s*[。.]?\s*$/.test(suffix)) continue;
    // Inspect the whole active paragraph on both sides, including soft lines.
    // Only instruction-shaped negation governs consent; names of directories,
    // checks, etc. are data. Never strip a negation in order to match the clause.
    const prohibition = /(?:请勿|勿|别|不要|不用|无需|不必|不需要|不能|不可|不得|禁止|避免|停止)\s*(?:(?:你|您|我|再|继续|直接|仅|只|去|尝试|进行|任何|也|先)\s*)*(?:同意|答应|确认|回复|回答|说)(?!词|字|校验|检测|规则|列表)/;
    const withdrawal = /(?:撤回|取消)\s*(?:刚才|前面|此前|本次|这个|该)?(?:的)?\s*(?:确认|请求|同意|开工)/;
    if (prohibition.test(prefix) || prohibition.test(after) || withdrawal.test(prefix) || withdrawal.test(after)) continue;
    // Explicit reporting introductions cannot grant present-tense consent.
    // Anchor them as clauses, rather than rejecting a normal scope containing
    // words like 文档目录 or 原话记录.
    const reported = /(?:^|[。！？!?；;\n])\s*(?:[^。！？!?；;\n]{0,30}(?:他说|她说|写道|他表示|她表示)|(?:原话|原文|记录内容|记录|上次的回复|此前的回复)(?:如下|内容)?)\s*[。:：]/;
    if (reported.test(prefix)) continue;
    const boundary = source[index - 1];
    if (index && !/[。！？!?\n\s]/.test(boundary) && !(resumed && !prefix.trim())) continue;
    const tail = after.slice(suffix.length);
    if (/^\s*(?:不同意|是否)/.test(tail)) continue;
    const rawSuffix = rawSource.slice(clauseEnd, clauseEnd + suffix.length);
    if (rawSuffix !== suffix) continue;
    let question = (match[0] + rawSuffix).replace(/\s*[\r\n]+\s*/g, '').replace(/\s+/g, ' ').trim();
    let scope = '';
    // Bind only a unique declaration in the same paragraph, immediately before
    // this clause. A title/list/question/report or blank line cannot be crossed.
    const declarationPattern = /(?:^|\n)\s*我的选择\s*[:：]\s*[A-Z]\s*[，,]\s*([^。！？!?]{1,160})。\s*$/;
    const declaration = prefix.match(declarationPattern);
    if (declaration && (prefix.match(/我的选择\s*[:：]/g) || []).length === 1) {
      const original = rawPrefix.match(declarationPattern);
      // Only inline objects may differ from the detector. A hidden code line,
      // broken delimiter or swallowed sentence cannot be reconstructed safely.
      if (!original || original.index !== declaration.index || !balancedScope(original[1])) continue;
      const from = prefixStart + original.index, to = index;
      const objectView = objects.slice(from, to);
      const maskView = source.slice(from, to);
      let recoverable = true;
      for (let offset = 0; offset < maskView.length; offset++) {
        if (rawSource[from + offset] !== maskView[offset] && !/[ \r\n]/.test(objectView[offset])) { recoverable = false; break; }
      }
      if (!recoverable) continue;
      const candidateScope = original[1].replace(/\s*[\r\n]+\s*/g, '').trim();
      if (!/[|]|^\s*[-*#]|\n\s*[-*#]|你要是|不同意/.test(original[1]) && ('同意，' + candidateScope + '，按这个范围开工').length <= 160) {
        scope = candidateScope;
        question = original[0].replace(/\s*[\r\n]+\s*/g, '').replace(/\s+/g, ' ').trim().replace(/我的选择\s*[:：]\s*/, '我的选择：') + question;
      }
    }
    if (question.length > MAX_QUESTION_LENGTH) continue;
    results.push({ index, parsed: { question, candidates: ['同意，' + (scope ? scope + '，' : '') + '按这个范围开工', match[2]], prompt: true, origin: 'confirmation' } });
  }
  return results;
}
function processingSuggestions(question) {
  // Only prospective processing with a concrete task object. These drafts ask
  // for guidance; no classification, facts, or execution consent is invented.
  if (!/(?:怎么|什么样)/.test(question) || !/(?:你.*(?:想|希望|打算)|你.*怎么处理)/.test(question)) return null;
  let candidates;
  if (/(?:排查|调试).*任务/.test(question)) candidates = ['先给我下一步排查方案', '先列出目前还缺的信息'];
  else if (/整理/.test(question) && /(?:照片|文件|材料|目录)/.test(question)) candidates = /什么样/.test(question) ? ['先给我几个整理方向', '先帮我明确输出要求'] : ['先给我几个整理方案', '先列出需要确认的信息'];
  else if (/(?:处理|修改|改).*(?:草稿|报告|这段|文稿)/.test(question)) candidates = ['先给我一个修改方案', '先列出可以调整的地方'];
  if (!candidates) return null;
  return { question, candidates, prompt: true, origin: 'plugin-suggestion' };
}
// An enumeration frame usually ends with 。 rather than ？, so it is not a
// question segment; scan the last paragraph for one instead.
function enumerationRequests(source) {
  const paragraphs = String(source || '').split(/\n\s*\n/).map(text => text.trim()).filter(Boolean);
  const last = paragraphs.at(-1);
  if (!last) return null;
  const single = last.replace(/\s*\n\s*/g, ' ').trim();
  const readable = choiceDisplay(single);
  // A short action pair joined by 还是 is explicit even without a question
  // mark. Do not promote arbitrary comma-separated prose into an option set.
  const closedHandoff = /(?:由)?(?:你|您)(?:来)?(?:挑|定|选|决定)(?:一个|一下)?[。.]?$/.test(readable);
  const candidates = frameChoices(readable)
    || (closedHandoff && /[，,]\s*还是\s*/.test(readable) ? naturalChoices(readable) : null);
  return candidates && candidates.length
    ? { question: single, candidates, prompt: true, origin: 'explicit-options' }
    : null;
}
export function extractQuestion(text) {
  // A message that is entirely one quoted block is quoted material: its headers and
  // lists describe someone else's text, so it offers no card of its own.
  const whole = String(text || '').trim(), closing = { '“': '”', '「': '」', '『': '』', '‘': '’', '"': '"', "'": "'" };
  if (whole.length >= 2 && closing[whole[0]] === whole.at(-1)) return null;
  const active = activePromptText(text);
  if (active === null) return null;
  const conditional = conditionalSources(text);
  const display = conditionalSources(active), source = display.raw, questions = questionSegments(source);
  // Every branch competes using original UTF-16 positions, even after emphasis
  // delimiters were projected out of a question or conditional literal.
  const originalIndex = (view, index) => view.offsets[index] ?? String(text || '').length;
  const projected = (records, view) => records.map(record => ({ ...record, index: originalIndex(view, record.index) }));
  const requests = [...resolveChoiceRequests(choiceSource(text)), ...projected(inlineReplyRequests(source, questions), display), ...projected(conditionalConfirmations(conditional.masked, conditional.raw, conditional.objects), conditional)];
  const instruction = extractReplyInstruction(active);
  if (instruction) requests.push({ index: source.length, parsed: { ...instruction, origin: 'explicit-options' } });
  const enumeration = enumerationRequests(active);
  if (enumeration) requests.push({ index: source.length, parsed: enumeration });
  const contextual = extractContextualChoices(active);
  if (contextual.length) requests.push({ index: originalIndex(display, source.lastIndexOf('你')), parsed: { question: source.trim(), candidates: contextual, prompt: true, origin: 'explicit-options' } });
  for (const { question, index } of questions) {
    if (isInformationQuestion(question)) continue;
    const candidates = naturalChoices(question);
    if (candidates.length) requests.push({ index: originalIndex(display, index), parsed: { question, candidates, prompt: true, origin: 'explicit-options' } });
    else {
      const parsed = extractConfirmation(question, source.slice(0, index)) || processingSuggestions(question);
      if (parsed) requests.push({ index: originalIndex(display, index), parsed });
    }
  }
  if (requests.length) return requests.sort((a, b) => b.index - a.index)[0].parsed;
  // Preserve the public parser's empty-question result; the UI uses hasChoices.
  const last = questions.at(-1);
  return last ? { question: last.question, candidates: [] } : null;
}
export function contentText(data) { const blocks = data && data.blocks; if (!Array.isArray(blocks)) return ''; return blocks.filter(block => block && block.kind === 'text').map(block => block.text || '').join('\n'); }
export function isFinishedAssistantReply(node) { if (!node || typeof node !== 'object' || node.visibility === 'hidden') return false; const data = node.data; if (!data || typeof data !== 'object' || data.status !== 'settled' || !Array.isArray(data.blocks) || !Number.isInteger(data.turn) || !Number.isInteger(data.step)) return false; const finalNode = data.finalNode; return Boolean(finalNode && typeof finalNode === 'object' && finalNode.kind === 'assistant' && finalNode.messageId && Number.isInteger(finalNode.seq) && finalNode.interrupted !== true); }
export function getChatNodes(chat) { if (!chat || !chat.nodes) return []; if (typeof chat.nodes.values === 'function') return Array.from(chat.nodes.values()); if (Array.isArray(chat.order) && typeof chat.nodes.get === 'function') return chat.order.map(key => chat.nodes.get(key)).filter(Boolean); return []; }
export function hasLaterUserInput(chat, reply) { const replySeq = reply?.data?.finalNode?.seq; const legacyNodes = chat?.legacy?.nodes; if (!Number.isInteger(replySeq) || !Array.isArray(legacyNodes)) return false; return legacyNodes.some(node => node && (node.kind === 'user' || node.kind === 'steering') && Number.isInteger(node.seq) && node.seq > replySeq); }
export function findLatestReply(chat, sessionId) { const actionable = getChatNodes(chat).filter(isFinishedAssistantReply).filter(node => !sessionId || !node.data.sessionId || node.data.sessionId === sessionId).map(node => ({ node, parsed: extractQuestion(contentText(node.data)) })).filter(entry => hasChoices(entry.parsed)).sort((a,b) => b.node.data.finalNode.seq - a.node.data.finalNode.seq); return actionable.find(entry => !hasLaterUserInput(chat, entry.node))?.node; }
export function hasChoices(parsed) { return Boolean(parsed && Array.isArray(parsed.candidates) && parsed.candidates.length > 0); }
export function createInsertChoiceHandler(input, inputActions, onResult) { return function insertChoice(choice) { if (!input || input.phase !== 'plain') { onResult('busy'); return; } if (!inputActions || typeof inputActions.captureInsertion !== 'function' || typeof inputActions.insertText !== 'function') { onResult('failed'); return; } try { const span = inputActions.captureInsertion(); if (!span) { onResult('changed'); return; } onResult(inputActions.insertText(choice, span) ? 'inserted' : 'changed'); } catch { onResult('failed'); } }; }
