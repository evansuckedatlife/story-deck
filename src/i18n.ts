/** The plugin's words in English or Simplified Chinese. English text is the key, so English needs no list of its own. */

import { ZH } from './zh';

export const LANGUAGES = { en: 'English', zh: '中文（简体）' };
export type Language = keyof typeof LANGUAGES;

let language: Language = 'en';

export function setLanguage(to: Language): void {
	language = to;
}

/** Runs something in one language, whatever is chosen. */
export function inLanguage<T>(to: Language, run: () => T): T {
	const before = language;
	language = to;
	try {
		return run();
	} finally {
		language = before;
	}
}

/** Chinese is set apart from Latin letters and numbers by a space. */
function gap(before: string, after: string): string {
	const [a, b] = [before.slice(-1), after.slice(0, 1)];
	const han = /\p{Script=Han}/u;
	const latin = /[\p{Script=Latin}\d♠♥♦♣]/u;
	return (han.test(a) && latin.test(b)) || (latin.test(a) && han.test(b)) ? ' ' : '';
}

/** The words for this English text. `{name}` in it is filled in from `values`. */
export function t(text: string, values: Record<string, string | number> = {}): string {
	const words = (language === 'zh' && ZH[text]) || text;
	return words.replace(/\{(\w+)\}/g, (whole, key: string, at: number) => {
		const value = String(values[key] ?? whole);
		return `${gap(words.slice(0, at), value)}${value}${gap(value, words.slice(at + whole.length))}`;
	});
}

/** "a character" in English, and only the noun in Chinese. */
export function an(noun: string): string {
	return language === 'zh' ? t(noun) : `${/^[aeiou]/.test(noun) ? 'an' : 'a'} ${noun}`;
}

/** "a, b, c" */
export function listed(items: string[]): string {
	return items.join(language === 'zh' ? '、' : ', ');
}

/** "a, b and c" */
export function andList(items: string[]): string {
	if (items.length < 2) return items.join('');
	const [most, last] = [listed(items.slice(0, -1)), items[items.length - 1] as string];
	return language === 'zh' ? `${most}${gap(most, '和')}和${gap('和', last)}${last}` : `${most} and ${last}`;
}

/** "1 clue" or "3 clues". Both forms need `{n}`. */
export function count(n: number, one: string, many: string): string {
	return t(n === 1 ? one : many, { n });
}
