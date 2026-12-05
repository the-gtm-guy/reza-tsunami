/** Single inclusive ceiling for the profile editor, advisory scanner and tailoring gate.
 * A word is one non-whitespace token (e.g. “$2.5M”, “year-over-year”, “120%”). */
export const MAX_BULLET_WORDS = 27;
export const bulletWords = (text: string): string[] => text.match(/\S+/gu) ?? [];
export const countBulletWords = (text: string): number => bulletWords(text).length;
