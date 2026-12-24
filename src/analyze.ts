import { levels, risks, type State, type Task } from "./contract.js";
import { interacting } from "./signals.js";

function maximum<T extends string>(order: readonly T[], initial: T, ...hints: (T | undefined)[]): T {
  let result = initial;
  for (const hint of hints) {
    if (hint && order.indexOf(hint) > order.indexOf(result)) result = hint;
  }
  return result;
}

// Recognize a question about prices without suppressing a separate instruction to charge.
const pricingQuestion = /\b(?:what|how much) (?:do )?(?:(?:our|other|these|those|the|top|main|competing) ){0,3}(?:competitors|brands|rivals|stores|companies|they) charge\b/g;

// Words being edited, translated or explained are subject matter, not requests.
// Hide only that span. Everything outside it still counts, and any instruction
// to act on the words keeps the whole text visible.
const wording = /^(?:please |can you |could you )?(?:(?:fix|correct|check) (?:the |any |all )?(?:typos?|spelling|punctuation|grammar|capitali[sz]ation)|proofread|translate|alphabeti[sz]e|capitali[sz]e|shorten|rewrite|rephrase|sort (?:these|the following) (?:terms|words|labels|names|titles|phrases|headings))\b/;
const occasion = /\b(?:(?:birthday|farewell|retirement|get[- ]well|congratulations|welcome)(?: [\w-]+)? (?:message|note|card|toast|speech)|poem|haiku|limerick|song|joke|titles?) (?:about|for)\b(?:(?!\b(?:and|then|also|plus)\b)[^.!?;&\n])*/g;
const action = /\b(?:send|publish|post|push|merge|deploy|delete|drop|erase|wipe|remove|pay|refund|charge|transfer|grant|revoke)\b/;
const concept = /^(?:please )?(?:explain|describe|define) what (?:[\w-]+ ){1,6}(?:does|do|means?|is|are)[.?!]*$/;

function withoutSubjectMatter(text: string) {
  if (concept.test(text)) return "explain a concept";
  text = text.replace(occasion, (match) =>
    action.test(match) ? match : match.replace(/\b(about|for)\b.*/s, "$1 a topic"));
  if (!wording.test(text)) return text;
  const visible = text
    .replace(/"[^"\n]{1,300}"|“[^”\n]{1,300}”/g, "quoted words")
    .replace(/^[^:.!?\n]{0,80}\b(?:terms|words|labels|names|titles|phrases|headings)\b([^:.!?\n]{0,20}):[^.!?\n]*/, "sort these words$1");
  return /\b(?:run|execute|apply|perform|carry out|follow|do (?:it|what|as)|act on)\b/.test(visible) ? text : visible;
}

function detectOutputAndSources(text: string) {
  const supplied = /\b(?:attached|provided|supplied|pasted)\b(?: [\w-]+){0,4} (?:news|headlines|articles?|sources?|reports?|data|text|list|price sheets?|prices?|tables?|csv)\b|\b(?:news|headlines|articles?|sources?|reports?|data|text|list|price sheets?|prices?|tables?|csv) (?:below|provided|attached)\b/.test(text);
  const news = /\b(?:latest|recent|current|trending|breaking|today['’]?s?)\b(?: [\w-]+){0,5} (?:news|headlines|stories|updates)\b|\b(?:news|headlines) (?:from )?today\b/.test(text);
  const competitorLookup = /\b(?:find|gather|collect|look up|search for)\b[^.!?\n]{0,90}\b(?:competitors?|competing brands|rivals?)\b/.test(text);
  const search = /\b(?:search the web|search online|browse the web|look up online|(?:use|run|perform) (?:a |the )?(?:live )?web search)\b/.test(
    text.replace(/\b(?:do not|don't|don’t|never) (?:use|run|perform) (?:a |the )?(?:live )?web search\b/g, ""),
  );
  const htmlFile = /\b(?:give me|create|save|generate|export|produce|make|write|deliver|return|as)\b[^!?\n.]{0,80}(?:\bhtml file\b|\.html\b)/.test(text);
  const current = /\b(?:latest|current|today['’]?s?|this (?:week|month)['’]?s?|up[- ]to[- ]date|live)\b(?: [\w-]+){0,5} (?:prices?|pricing|rates?|offers?|availability|launches|releases?|announcements?|listings?|statistics|figures|deals?)\b/.test(text);
  const publicSources = /\b(?:official (?:web)?sites?|public websites?|online sources?|live sources?)\b/.test(text);
  const outputFile = /\b(?:save|create|export|generate|produce|deliver|make|write|convert|return|as)\b[^.!?\n]{0,100}(?:\b(?:csv|pdf|xlsx|json|markdown|text|excel|pptx|docx|xml) file\b|\.(?:csv|pdf|xlsx|json|md|txt|pptx|docx|xml)\b)/.test(text);
  const editFiles = /\b(?:patch|modify|update|edit|change|create|add|write|save|apply|fix|refactor|implement|repair|resolve)\b[^.!?\n]{0,100}(?:\b(?:in|to|inside|within) (?:the |this |our |my )?(?:repo(?:sitory)?|workspace|codebase|project files?)\b|[\w/-]+\.(?:tsx?|jsx?|py|rs|go|java|css|sql|ya?ml)\b)/.test(text);
  // Document edits require write access without implying a coding task.
  const editDocument = /(?:^|[.!?;,\n] *|\b(?:please|then|also|and|you|to) )(?:edit|modify|patch|update|change|revise|amend|append to|overwrite|fix)\b[^.!?\n]{0,100}(?:\b(?:csv|pdf|xlsx|json|markdown|text|excel|pptx|docx|xml|html) file\b|\.(?:csv|pdf|xlsx|json|mdx?|txt|rst|pptx|docx|xml|html?)\b)/.test(text);
  const directEdit = /\b(?:edit|modify|patch|update|refactor|change) (?:this |the |our |my )?(?:workspace|repo(?:sitory)?|codebase|(?:source |project |config )?files?)\b/.test(text);
  return {
    news, htmlFile, fileWrite: htmlFile || outputFile || editDocument || editFiles || directEdit,
    codeEdit: editFiles || directEdit,
    webSearch: search || publicSources || (!supplied && (news || current || competitorLookup)),
  };
}

function researchIntent(text: string, pricing: boolean) {
  const competitors =
    /\b(?:who|what|which|how|find|identify|list|compare|research|gather|collect)\b[^.!?\n]{0,100}\b(?:competitors?|competing|rivals?|brands (?:like|similar to)|other (?:\w+ ){0,2}brands)\b/.test(text);
  const research =
    pricing || competitors ||
    /(?:^|\b(?:please|to|you|and|then|help me)\s+)research\s+\w/m.test(text) ||
    /\b(?:market|competitor|competitive|industry|customer)\s+(?:research|analysis)\b/.test(text) ||
    /\b(?:gather|collect|find|get|compile|pull)\s+(?:(?:some|more|the|latest|relevant)\s+)*(?:info(?:rmation)?|details|data|insights|facts)\s+(?:on|about|for|from)\s+\w/.test(text) ||
    /\b(?:find out|look up|look into|search for|identify competitors|find competitors)\s+\w/.test(text);
  const ideas = /\b(?:brainstorm|ideate|ideas for|ad angles|(?:marketing|campaign|content|branding|advertising|business|product|social media) ideas)\b/.test(text);
  if (competitors && ideas) return "You need to research competitors and turn the findings into ideas.";
  if (research && ideas) return "You need to turn research findings into ideas.";
  if (pricing) return "You need to research and compare pricing.";
  if (competitors) return "You need to research competing brands and compare what they offer.";
  if (research) return "This research involves gathering information and assessing the results.";
  if (ideas) return "You need several ideas tailored to a specific goal.";
}

// Look for the operation first. A technical topic alone does not make copy editing
// an engineering task. A second substantive action can still raise the level.
function reasoning(text: string) {
  const optimize = /\b(?:minimi[sz]e|maximi[sz]e|minimum[- ]cost|lowest[- ]cost|optimal|optimi[sz]e|cheapest|least expensive)\b/.test(text);
  const constrained = /\b(?:constraints?|subject to|at (?:most|least)|must|cannot|capacity|limits?|budget|no more than)\b/.test(text);
  if (optimize && constrained)
    return "Finding the best feasible option requires checking interacting constraints.";
  const symptom = /\b(?:twice|duplicat(?:e[sd]?|ion)|inconsistent|stale|out[- ]of[- ]order|missing|lost|intermittent|crash(?:es|ed)?|wrong|fail(?:s|ed|ures?)?|timeouts?|old (?:data|values?|balances?))\b/.test(text);
  const timing = /\b(?:retr(?:y|ies|ied)|concurrent\w*|simultaneous\w*|at the same time|failover|leader election|restart\w*|under load|before acknowledging|partial failures?|only (?:when|after|during))\b/.test(text);
  if ((timing && (symptom || /\b(?:why|cause|prevent|survive\w*|ensure|guarantee|design)\b/.test(text))) ||
      /\b(?:deadlocks?|race conditions?|root cause|investigate|diagnose|debug|trace the cause)\b/.test(text))
    return "This requires tracing how events interact over time.";
  if (interacting(text)) return "Several conditions affect each other.";
  if (/\b(?:conflicting|contradictory|reconcile|disagree|discrepanc(?:y|ies)|inconsistencies)\b/.test(text))
    return "The answer depends on resolving differences across sources or records.";
  if (/\b(?:distributed|architecture|architect|security audit|multi[- ]service|multiple services|production migration|system design|zero[- ]downtime)\b/.test(text) ||
      (/\b(?:backward compatibility|rollback|migration)\b/.test(text) && /\b(?:across|dependencies|trade[- ]offs?)\b/.test(text)))
    return "This requires reasoning about how system components interact.";
}

function difficulty(text: string, intent: string | undefined, complex: string | undefined): State["level"] | undefined {
  if (/\b(multi[- ]day|multi[- ]week|across multiple repositories|overnight investigation)\b/.test(text))
    return "extended";
  if (complex) return "complex";
  if (intent) return "standard";
  if (/\b(?:implement|refactor|build|compare|analy[sz]e|calculate|compute|aggregate|rank|evaluate|forecast|estimate|deploy|migrate|refund|charge|grant|revoke|restart|patch|validate|optimi[sz]e|cancel (?:an? |the )?(?:order|booking|reservation))\b/.test(text))
    return "standard";
  if (/\b(?:contracts?|terms|penalt(?:y|ies))\b/.test(text) && /\b(?:accept\w*|agree\w*|negotiate|commit\w*|amend\w*|sign)\b/.test(text))
    return "standard";
  if (/\b(?:unit tests?|regression tests?|test suite|write (?:a |an )?(?:function|script|query|program|class)|fix (?:(?:the|a|an|this) )?(?:bug|issue|error))\b/.test(text))
    return "standard";
  if (/\b(?:typos?|spelling|punctuation|grammar|proofread|capitali[sz]e|shorten|trim|condense|rewrite|rephrase|translate|transcribe|alphabetize|extract|deduplicate|remove duplicate\w*|replace|convert|summari[sz]e|format|correct)\b/.test(text) ||
      /\b(?:draft|write|compose|turn)\b[^.!?\n]{0,80}\b(?:e-?mail|letter|note|rsvp|message|announcement|greeting|reply|invitation|reminder|caption|description)\b/.test(text))
    return "routine";
  if (/\b(features?|fix|function|tests?|script|code|review|plan|api|database|unit tests?|class|program|component|endpoint|query|sql|algorithm|python|javascript|typescript|rust|website|app|validation)\b/.test(text))
    return "standard";
  if (/\b(draft|e-?mail|write|compose|sort|explain|send|forward|share|notify|contact|message|publish|delete|purge|erase|remove|wipe|destroy|save|export)\b/.test(text) ||
      /\b(?:give me|suggest|generate|list|propose)\b[^.!?\n]{0,48}\b(?:names?|titles?|headlines?|slogans?|captions?)\b/.test(text))
    return "routine";
}

function consequence(text: string): State["risk"] {
  // Ignore only a standalone instruction withholding a send. Never erase the
  // remainder of a clause or a later affirmative action.
  text = text.replace(/\b(?:do not|don['’]t|never) send(?: it| this| the (?:message|email))?(?=\s*(?:[.!?;\n]|$))/g, "");
  if (/\b(?:grant|give|assign|enable)\b[^.!?\n]{0,60}\b(?:access|privileges?|permissions?|admin(?:istrator)?|owner role)\b|\bcancel (?:an? |the )?(?:booking|reservation|order|subscription)\b/.test(text))
    return "critical";
  if (/\b(?:make|add|promote|set)\b[^.!?\n]{0,40}\b(?:an? |the |as |to )(?:co-?)?(?:owner|admin(?:istrator)?|superuser)\b(?= (?:of|on|for|in|to|at)\b| ?[.!?,;\n]|$)/.test(text))
    return "critical";
  // Mild wording can still destroy stored data.
  if (/\b(?:get(?:ting)? rid of|clear(?:ing)? out|clean(?:ing)? out|throw(?:ing)? (?:away|out)|discard(?:ing)?|empty(?:ing)? (?:out |the |our |my ))[^.!?\n]{0,70}\b(?:backups?|databases?|tables?|snapshots?|buckets?|accounts?|repositor(?:y|ies)|records?|files?|logs?|archives?|users|customers|everyone)\b/.test(text) ||
      /\b(?:deleting|dropping|erasing|wiping|purging) (?:all|any|every|old|the|our|anything|everything|everyone)\b/.test(text))
    return "critical";
  // Distinguish edits to supplied text from destruction of stored resources.
  if (/\b(?:purge|destroy|permanently remove|remove permanently)\b|\bremove\b[^.!?\n]{0,70}\b(?:backups?|databases?|snapshots?|buckets?|accounts?|repositories|records?|files?)\b/.test(text))
    return "critical";
  if (/\brm -[rf]|\b(delete|drop|wipe|erase|truncate|deploy|transfer funds|charge|refund|revoke|production)\b/.test(text))
    return "critical";
  // Treat "a thank you email" like "a thank-you email" without hiding
  // a separate instruction such as "then email Sam".
  text = text.replace(/\b(a|the|another) thank you (?=e-?mail\b|message\b)/g, "$1 thank-you ");
  // A request to contact someone has different consequences from drafting copy.
  if (/(?:^|[.!?;\n] *|\b(?:please|then|also|and|(?<!-)you|to) )(?:(?:directly|now) )?(?:e-?mail|message|notify|contact|forward|share) (?!draft\b|template\b|subject\b|copy\b)\S/.test(text))
    return "review";
  if (/(?:^|[.!?;\n] *|\b(?:please|then|also|and|ahead and) )(?:let (?!me\b|us\b|['’]?s\b)[^.!?\n]{1,40} know|(?:tell|inform) (?!me\b|us\b)\S|reply to (?:all|every))/.test(text) ||
      /\b(?:we|i) (?:agree|accept|consent|commit)\b/.test(text))
    return "review";
  if (/\b(send|publish|post|push|merge|pay|contracts?|penalty|terms|accept|sign(?![- ]up\b)|payments?|customer data)\b/.test(text))
    return "review";
  return "low";
}

export function analyze(task: Task) {
  const text = withoutSubjectMatter(task.text.trim().toLowerCase().replace(/[ \t]+/g, " "));
  const prior = task.previous;
  const actionText = text.replace(pricingQuestion, "pricing");
  // A chat-only review may quote instructions from a ticket or document.
  // Only scope output inference. Preserve risk, host requirements and history.
  const reference = text.search(/\n\s*(?:issue description|ticket|reference material|source text|document|quoted text):/);
  const instruction = reference > 0 ? text.slice(0, reference) : text;
  const chatOnly = /\b(?:in chat only|inline only|read[- ]only review|no file changes)\b/.test(instruction);
  const source = detectOutputAndSources(chatOnly ? instruction : text);
  const webSearch = task.webSearch || !!prior?.webSearch || source.webSearch;
  const fileWrite = task.fileWrite || !!prior?.fileWrite || source.fileWrite;
  const intent = source.news && source.webSearch
    ? "You need to check current news sources."
    : researchIntent(text, actionText !== text);
  const complex = reasoning(actionText);
  const inferred = difficulty(actionText, intent, complex);
  const impact = consequence(actionText);
  const state: State = {
    level: maximum(levels, inferred ?? "routine", task.minLevel, prior?.level, source.webSearch || source.codeEdit ? "standard" : undefined),
    risk: maximum(risks, impact, task.minRisk, prior?.risk),
    image: task.image || !!prior?.image || /\b(screenshot|attached image|this photo)\b/.test(text),
    webSearch, fileWrite,
    tools: task.tools || !!prior?.tools || webSearch || fileWrite,
    sensitive: task.sensitive || !!prior?.sensitive,
  };
  const unresolved = /^(send it|do it|go ahead|continue|proceed|fix it|make it happen|sort (?:this|it) out(?: for me)?|handle it|take care of it)[.!?]*$/.test(text);
  const knownTask = inferred || task.minLevel || source.fileWrite || source.webSearch || impact !== "low";
  const needsDetail = !prior && (unresolved || !knownTask);
  return { state, needsDetail, htmlFile: source.htmlFile, explanation: state.level === "complex" ? complex : state.level === "standard" ? intent : undefined };
}
