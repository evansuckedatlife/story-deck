import { describe, expect, it } from 'vitest';
import { Formula, calculate, formulaLine, formulaProblem, readFormula, showResult, tidyName } from '../src/model/formulas';
import { DEFAULT_STATS, Stats } from '../src/model/types';

const STATS: Stats = { str: 80, dex: 60, int: 40, cha: 50, beauty: 30, aura: 20 };

function set(...lines: string[]): Map<string, Formula> {
	return new Map(lines.map((line, i) => {
		const formula = readFormula(line, 'F.md', i) as Formula;
		return [tidyName(formula.name), formula];
	}));
}
const result = (text: string, stats = STATS): string => showResult(calculate(set(`x = ${text}`), stats, DEFAULT_STATS).get('x'));
const problem = (...lines: string[]): (string | null)[] => {
	const formulas = set(...lines);
	return [...formulas.values()].map((f) => formulaProblem(f, formulas, DEFAULT_STATS));
};

describe('working out formulas', () => {
	it.each([
		['str', '80'], ['0.4 str + 0.3 dex + 0.2 int + 0.1 aura', '60'], ['0.4*str+0.3*dex', '50'], ['40% str + 60% dex', '68'],
		['avg(str, dex, int, aura)', '50'], ['average(str, dex)', '70'], ['(int + cha + dex) / 3', '50'], ['2 (str - dex)', '40'],
		['str - dex - int', '-20'], ['str / dex / 2', '0.7'], ['-str + 100', '20'], ['2 + 3 * 4', '14'], ['2 ^ 3 ^ 2', '512'], ['-2 ^ 2', '-4'],
		['max(str, dex) - min(int, aura)', '60'], ['round(str / 7)', '11'], ['sqrt(str * beauty)', '49'], ['STR × Dex ÷ 100', '48'],
		['str \\* 2', '160'], ['.5 cha', '25'], ['str * 0', '0'],
	])('%s is %s', (text, expected) => expect(result(text)).toBe(expected));

	it('uses other formulas, in any order and with names of several words', () => {
		const formulas = set('command = (battle sense + tactics) / 2', 'Battle  Sense = avg(str, dex)', 'tactics = avg(int, cha)');
		expect([...calculate(formulas, STATS, DEFAULT_STATS)].map(([name, r]) => [name, showResult(r)])).toEqual([['command', '57.5'], ['battle sense', '70'], ['tactics', '45']]);
	});
	it('says which stats are missing, even through another formula', () => {
		const results = calculate(set('war = str + aura', 'command = war + cha'), { str: 5 }, DEFAULT_STATS);
		expect([...results.values()].map(showResult)).toEqual(['needs aura', 'needs cha, aura']);
	});
	it('gives no number when dividing by zero', () => expect(result('str / (dex - 60)')).toBe('problem'));
	it('keeps the other formulas working when one is broken', () => {
		const results = calculate(set('war = str + luck', 'command = war * 2', 'tactics = int'), STATS, DEFAULT_STATS);
		expect([...results.values()].map(showResult)).toEqual(['problem', 'problem', '40']);
	});
});

describe('finding mistakes', () => {
	it.each([
		['x = str + luck', 'no stat or formula called "luck"'], ['x = str dex', 'called "str dex"'], ['x = str +', 'missing at the end'],
		['x = (str + dex', 'bracket isn\'t closed'], ['x = str + dex)', 'doesn\'t belong'], ['x = * str', 'missing before "*"'], ['x = str $ 2', 'Can\'t read "$ 2"'],
		['x = avg', 'Put brackets after avg'], ['x = round(str, dex)', 'takes one value'], ['x = 2 3', 'missing before "3"'], ['x = x + 1', 'depends on itself'],
		['str = dex', 'already means something else'], ['avg = dex', 'already means something else'], ['war 2 = str', 'can\'t be a name'],
	])('%s', (line, expected) => expect(problem(line)[0]).toContain(expected));

	it('finds a circle of formulas, and not one that only leads into it', () => {
		expect(problem('a = b', 'b = a', 'c = a + str')).toEqual(['This formula depends on itself.', 'This formula depends on itself.', null]);
		expect([...calculate(set('a = b', 'b = a', 'c = a + str'), STATS, DEFAULT_STATS).values()].map(showResult)).toEqual(['problem', 'problem', 'problem']);
	});
	it('refuses a line that isn\'t a formula, and reads back what it writes', () => {
		expect(['war', '= str', 'war =', ''].map((line) => readFormula(line, '', 0))).toEqual([null, null, null, null]);
		expect(readFormula(formulaLine('War', 'str * 2 * dex'), '', 0)).toMatchObject({ name: 'War', text: 'str * 2 * dex', uses: ['str', 'dex'], unreadable: null });
	});
	it('never runs anything as code', () => {
		expect(problem('x = constructor')[0]).toContain('no stat or formula');
		expect(problem('x = toString(str)')[0]).toContain('no stat or formula');
		expect(problem('x = str; alert(1)')[0]).toContain('Can\'t read');
	});
});
