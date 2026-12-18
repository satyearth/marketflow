import type { BuildUp } from './buildUp';

/** Sentence-case labels for each build-up classification. */
const BUILD_UP_WORDS: Record<BuildUp, string> = {
  LONG_BUILD: 'Long build-up',
  SHORT_BUILD: 'Short build-up',
  SHORT_COVER: 'Short covering',
  LONG_UNWIND: 'Long unwinding',
  NEUTRAL: 'No clear pattern',
};

export function buildUpWord(code: BuildUp | null | undefined): string {
  return BUILD_UP_WORDS[code ?? 'NEUTRAL'];
}

