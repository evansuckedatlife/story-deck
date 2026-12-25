import { readFileSync, readdirSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import { andList, an, count, inLanguage, setLanguage, t } from '../src/i18n';
import { HINT_HEADING, HINT_KINDS, HINT_NAME, KINDS, KIND_PLURAL, SUIT_WORD, showCard } from '../src/model/types';
import { ZH } from '../src/zh';

const source = readdirSync('src', { recursive: true, encoding: 'utf8' }).filter((f) => f.endsWith('.ts') && !f.endsWith('zh.ts'))
	.map((f) => readFileSync(`src/${f}`, 'utf8')).join('\n');
const STRING = "'((?:[^'\\\\\\n]|\\\\.)*)'";
const found = (pattern: string): string[] => [...source.matchAll(new RegExp(pattern, 'g'))].flatMap((m) => m.slice(1))
	.filter((s) => s !== undefined).map((s) => s.replace(/\\(.)/g, '$1'));

/** Everything the plugin can ask for: written in t() or count(), or built from one of these lists. */
export const keys = new Set([
	...found(`\\bt\\(${STRING}`), ...found(`\\bt\\([^'()]+\\? ${STRING} : ${STRING}\\)`), ...found(`\\bcount\\([^'()]+, ${STRING}, ${STRING}\\)`),
	...found("\\{ id: 'add-[a-z]+', name: '([^']+)'"),
	...found("_VIEW, '([^']+)'\\]").flatMap((label) => [label, `Open ${label.toLowerCase()}`]),
	...KINDS, ...Object.values(KIND_PLURAL), 'plotline', 'event or book', ...HINT_KINDS, ...Object.values(HINT_NAME), ...Object.values(SUIT_WORD),
	...HINT_KINDS.filter((kind) => kind !== 'reveal').flatMap((kind) => [`{n} ${kind}`, `{n} ${HINT_HEADING[kind].toLowerCase()}`]),
]);

afterEach(() => setLanguage('en'));

describe('two languages', () => {
	it('has Chinese for everything the plugin says, and nothing left over', () => {
		expect([...keys].filter((key) => !ZH[key])).toEqual([]);
		expect(Object.keys(ZH).filter((key) => !keys.has(key))).toEqual([]);
	});
	it('fills in the same values in both', () => {
		const values = (text: string): string[] => [...new Set(text.match(/\{\w+\}/g) ?? [])].sort();
		// "{a} for {name}" may need fewer in Chinese, but never one that English doesn't give.
		for (const [en, zh] of Object.entries(ZH)) expect(values(zh).filter((v) => !values(en).includes(v)), en).toEqual([]);
		const missing = Object.entries(ZH).filter(([en, zh]) => values(en).some((v) => !values(zh).includes(v))).map(([en]) => en);
		expect(missing).toEqual([]);
	});
	it('starts in English and switches', () => {
		const said = (): string[] => [t('Chapter {chapter}', { chapter: 4 }), an('event'), an('plane'), andList(['x', 'y', 'z']), count(1, '{n} clue', '{n} clues'), count(2, '{n} clue', '{n} clues'), showCard('Joker1')];
		expect(said()).toEqual(['Chapter 4', 'an event', 'a plane', 'x, y and z', '1 clue', '2 clues', 'Joker 1']);
		setLanguage('zh');
		expect(said()).toEqual(['第 4 章', '事件', '位面', 'x、y 和 z', '1 条线索', '2 条线索', '大王']);
		expect(inLanguage('en', () => t('Chapter {chapter}', { chapter: 4 }))).toBe('Chapter 4');
		expect(t('Chapter {chapter}', { chapter: 4 })).toBe('第 4 章');
	});
	it('puts a space between Chinese and Latin words, and leaves the values alone', () => {
		setLanguage('zh');
		const move = (name: string, place: string): string => t('Moved {name} to {place}.', { name, place });
		expect([move('The Siege', '第 4 章'), move('围城', '第 4 章'), move('第4章A', 'Ch 4')]).toEqual(['已把 The Siege 移到第 4 章。', '已把围城移到第 4 章。', '已把第4章A 移到 Ch 4。']);
		expect(andList(['围城', '停战'])).toBe('围城和停战');
	});
	it('never fills in braces that came from a note', () => {
		expect(t('{name} ({note})', { name: '{note}', note: 'x' })).toBe('{note} (x)');
	});
});
