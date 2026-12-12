import {
  RewriteLanguage,
  type RewriteAsk,
  type RewriteTone,
} from '@ariadne/contracts';

/** Which list the Ask AI menu shows: its actions, the tones or languages. */
export type AskLevel = 'main' | 'tone' | 'translate';

/** One row of the Ask AI menu: an ask to run, or a list to open. */
export interface AskChoice {
  /** Stable within its list, for the row's element id. */
  id: string;
  label: string;
  /** More words typing finds it by. */
  keywords?: readonly string[];
  /** What it runs; undefined for a row that opens `opens`. */
  ask?: RewriteAsk;
  opens?: AskLevel;
}

const MAIN: readonly AskChoice[] = [
  {
    id: 'improve',
    label: 'Improve writing',
    keywords: ['better', 'clearer', 'rewrite'],
    ask: { action: 'improve' },
  },
  {
    id: 'fix',
    label: 'Fix spelling and grammar',
    keywords: ['typos', 'correct', 'proofread'],
    ask: { action: 'fix' },
  },
  {
    id: 'shorter',
    label: 'Make shorter',
    keywords: ['shorten', 'concise', 'trim', 'summarize'],
    ask: { action: 'shorter' },
  },
  {
    id: 'longer',
    label: 'Make longer',
    keywords: ['expand', 'lengthen', 'elaborate'],
    ask: { action: 'longer' },
  },
  {
    id: 'simplify',
    label: 'Simplify language',
    keywords: ['plain', 'easier', 'simple'],
    ask: { action: 'simplify' },
  },
  {
    id: 'tone',
    label: 'Change tone…',
    keywords: ['voice', 'style', 'formal', 'casual'],
    opens: 'tone',
  },
  {
    id: 'translate',
    label: 'Translate to…',
    keywords: ['language'],
    opens: 'translate',
  },
];

const TONE_LABELS: Record<RewriteTone, string> = {
  professional: 'Professional',
  casual: 'Casual',
  friendly: 'Friendly',
  confident: 'Confident',
};

/** Languages offered by name; any other can be typed. */
const LANGUAGES = [
  'English',
  'Dutch',
  'French',
  'German',
  'Spanish',
  'Italian',
  'Portuguese',
  'Polish',
  'Swedish',
  'Turkish',
  'Ukrainian',
  'Arabic',
  'Hindi',
  'Chinese',
  'Japanese',
  'Korean',
] as const;

const translateTo = (language: string): AskChoice => ({
  id: `language-${language.toLowerCase().replace(/[^\p{L}]+/gu, '-')}`,
  label: language,
  ask: { action: 'translate', language },
});

/** Whether `choice` is found by `query`, by its words or its keywords. */
function matches(choice: AskChoice, query: string): boolean {
  const words = [choice.label, ...(choice.keywords ?? [])].map((word) =>
    word.toLowerCase(),
  );
  return words.some((word) => word.includes(query));
}

/**
 * The rows the menu shows at `level` for what is typed, best first. In the
 * main list, typed words are also an instruction of the user's own; among
 * the languages, a language name that matches none listed is offered.
 * `lastLanguage` (the one translated to last) comes first among languages.
 */
export function askChoices(
  level: AskLevel,
  typed: string,
  lastLanguage?: string,
): AskChoice[] {
  const query = typed.trim().toLowerCase();
  if (level === 'tone') {
    return Object.entries(TONE_LABELS)
      .map(([tone, label]) => ({
        id: `tone-${tone}`,
        label,
        ask: { action: 'tone' as const, tone: tone as RewriteTone },
      }))
      .filter((choice) => matches(choice, query));
  }
  if (level === 'translate') {
    const last = RewriteLanguage.safeParse(lastLanguage).data;
    const names = last
      ? [
          last,
          ...LANGUAGES.filter(
            (name) => name.toLowerCase() !== last.toLowerCase(),
          ),
        ]
      : LANGUAGES;
    const listed = names
      .map(translateTo)
      .filter((choice) => matches(choice, query));
    const typedLanguage = RewriteLanguage.safeParse(typed);
    return listed.length === 0 && typedLanguage.success
      ? [translateTo(typedLanguage.data)]
      : listed;
  }
  const found = MAIN.filter((choice) => matches(choice, query));
  if (!query) return found;
  const own: AskChoice = {
    id: 'custom',
    label: typed.trim(),
    ask: { action: 'custom', instruction: typed.trim() },
  };
  // A sentence is an instruction; a word or two may name an action.
  return typed.trim().includes(' ') ? [own, ...found] : [...found, own];
}

/** What the suggestion panel says the assistant is doing for `ask`. */
export function askTitle(ask: RewriteAsk): string {
  switch (ask.action) {
    case 'improve':
      return 'Improve writing';
    case 'fix':
      return 'Fix spelling and grammar';
    case 'shorter':
      return 'Make shorter';
    case 'longer':
      return 'Make longer';
    case 'simplify':
      return 'Simplify language';
    case 'tidyMemory':
      return 'Tidy memory';
    case 'tone':
      return `Change tone: ${TONE_LABELS[ask.tone]}`;
    case 'translate':
      return `Translate to ${ask.language}`;
    case 'custom':
      return ask.instruction;
  }
}
