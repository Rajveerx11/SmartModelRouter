// A fixed vocabulary of ways a task can be harder than it sounds. The names are
// the only part of a task the outcome store keeps. Never add free text, hashes
// of words or anything that could identify a person or project.
const patterns = {
  exceptions: /\b(?:except|unless|excluding|other than|apart from)\b/g,
  "tie-breaks": /\b(?:(?:but )?if (?:two|both|any two|several)|break ties|in case of a tie|ties? (?:go|goes|broken))\b/g,
  ordering: /\b(?:next to|adjacent to|(?:to the )?(?:left|right) of|(?:right|directly|immediately|never|not) (?:before|after)|(?:follows|following|precedes) (?:someone|something|a different|another)|not (?:at (?:an|the|either) end|first|last)|in a row so)\b/g,
  "per-item rules": /\b(?:each|every|no|none|all)\b[^.!?;\n]{0,40}\b(?:contains?|(?:starts?|ends?|begins?) with|(?:longer|shorter|larger|smaller) than|follows)\b/g,
  puzzle: /\b(?:label(?:l)?ed (?:wrongly|incorrectly)|(?:always|never) (?:lies?|tells? the truth)|(?:may|can) (?:only )?(?:open|ask|weigh|move) (?:only )?(?:one|once)|riddle|logic puzzle|exactly one (?:is|of them is) (?:true|false|lying))\b/g,
  letters: /\b(?:letters?|vowels?|consonants?|syllables?|rhym\w+|anagrams?|palindromes?|acrostic|backwards|spelled|revers(?:e|ed|ing) (?:spelling|words?|phrases?|text|names?))\b/g,
  "exact length": /\b(?:exactly \w+|\d+[- ](?:words?|letters?|characters?|lines?|syllables?|sentences?))\b/g,
  negation: /\b(?:without|never|avoid|do not|don['’]t|must not|cannot)\b/g,
  arithmetic: /\b(?:how many|how much|total|sum|average|percent(?:age)?|remainder|multipl\w+|divided?)\b|\d ?[%×*+] ?\d|\d%/g,
  dates: /\b(?:time ?zones?|utc|leap year|(?:days?|weeks?|months?) (?:from|until|before|after|between)|business days?|what day)\b/g,
  "casual framing": /\b(?:quick one|quick question|easy question|simple one|small favou?r|real quick|should be easy)\b|^just\b/g,
} as const;

export type Signal = keyof typeof patterns;
export const signalNames = Object.keys(patterns) as Signal[];

const count = (text: string, signal: Signal) => text.match(patterns[signal])?.length ?? 0;

export function signalsFor(task: string): Signal[] {
  const text = task.toLowerCase();
  return signalNames.filter((signal) => count(text, signal));
}

// One condition is easy to follow. Two or more can interact.
export function interacting(text: string) {
  const conditions = (["exceptions", "tie-breaks", "ordering", "per-item rules"] as const).reduce(
    (total, signal) => total + count(text, signal), 0);
  return conditions >= 2 || count(text, "puzzle") > 0;
}

// Candidate words for weaknesses nobody listed above. They describe the form of
// the work, never its topic, people or places. A word means nothing until failed
// checks single it out. The store keeps matches from this list and no other words.
export const formWords: ReadonlySet<string> = new Set(`
  align ascii binary bullet capitalize caption celsius checklist chronological citation classify column
  convert count csv currency decimal descending diagram dialogue duplicate estimate extract fahrenheit
  footnote formula fraction grid headline heading hexadecimal html json kilometer kilogram latex
  markdown matrix merge metaphor metric nested outline overlap paragraph paraphrase pseudocode python quote
  rank regex reorder roman rotate schedule script shuffle simulate slogan sort split spreadsheet sql
  subtitle summarize summary table timeline transcribe translate typescript javascript xml yaml
  arabic bengali chinese dutch english french german greek hindi italian japanese korean latin polish
  portuguese russian spanish turkish ukrainian vietnamese
`.trim().split(/\s+/));

export function wordsFor(task: string) {
  const found = new Set<string>();
  for (const [word] of task.toLowerCase().matchAll(/[a-z]+/g)) {
    const known = [word, word.replace(/s$/, "")].find((w) => formWords.has(w));
    if (known) found.add(known);
  }
  return [...found].sort();
}
