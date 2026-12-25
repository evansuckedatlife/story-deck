/**
 * Stats worked out from other stats, such as "war = 0.4 str + 0.3 dex + 0.3 aura".
 * Formulas are read and worked out here, and never run as code.
 */

import { listed, t } from '../i18n';
import { Stats } from './types';

type Operator = '+' | '-' | '*' | '/' | '^';

type Expr =
	| { op: 'number'; value: number }
	| { op: 'name'; name: string }
	| { op: 'negative'; of: Expr }
	| { op: 'call'; fn: string; args: Expr[] }
	| { op: Operator; left: Expr; right: Expr };

export interface Formula {
	name: string;
	text: string;
	path: string;
	line: number;
	/** The list item exactly as written. */
	raw: string;
	expr: Expr | null;
	/** Why the text can't be read, when it can't. */
	unreadable: string | null;
	/** Stats and formulas it uses, in lower case. */
	uses: string[];
}

/** Lower-case name to formula. */
export type Formulas = ReadonlyMap<string, Formula>;

export type Result = { value: number } | { needs: string[] } | { problem: string };

const mean = (values: number[]): number => values.reduce((a, b) => a + b, 0) / values.length;
const FUNCTIONS: Record<string, (values: number[]) => number> = {
	avg: mean, average: mean,
	min: (values) => Math.min(...values),
	max: (values) => Math.max(...values),
	round: (values) => Math.round(values[0] as number),
	sqrt: (values) => Math.sqrt(values[0] as number),
};
const ONE_VALUE = ['round', 'sqrt'];

const isFunction = (name: string): boolean => Object.prototype.hasOwnProperty.call(FUNCTIONS, name);

/* ---------- Reading ---------- */

class Unreadable extends Error {}

interface Token {
	type: 'number' | 'name' | 'symbol';
	text: string;
}

/** Words side by side make one name, so a formula can be called "battle sense". */
const TOKEN = /\s*(?:(?<number>\d+(?:\.\d+)?|\.\d+)|(?<name>[\p{L}_][\p{L}\p{N}_]*(?:\s+[\p{L}_][\p{L}\p{N}_]*)*)|(?<symbol>[-+*/^(),%]))/uy;

function tokens(text: string): Token[] {
	const found: Token[] = [];
	const source = text.replace(/[×·]/g, '*').replace(/÷/g, '/').replace(/[−–]/g, '-').trimEnd();
	TOKEN.lastIndex = 0;
	while (TOKEN.lastIndex < source.length) {
		const from = TOKEN.lastIndex;
		const groups = TOKEN.exec(source)?.groups;
		if (!groups) throw new Unreadable(t('Can\'t read "{text}" in this formula.', { text: source.slice(from).trim() }));
		if (groups.number) found.push({ type: 'number', text: groups.number });
		else if (groups.name) found.push({ type: 'name', text: tidyName(groups.name) });
		else found.push({ type: 'symbol', text: groups.symbol as string });
	}
	return found;
}

const missingBefore = (token: Token): string => t('Something is missing before "{text}".', { text: token.text });

function read(text: string): Expr {
	const list = tokens(text);
	let at = 0;
	const next = (): Token | undefined => list[at];
	const take = (...symbols: string[]): string | null => {
		const token = next();
		if (token?.type !== 'symbol' || !symbols.includes(token.text)) return null;
		at++;
		return token.text;
	};
	const close = (): void => {
		if (!take(')')) throw new Unreadable(next() ? missingBefore(next() as Token) : t('A bracket isn\'t closed.'));
	};

	const sum = (): Expr => {
		let left = product();
		for (let op = take('+', '-'); op; op = take('+', '-')) left = { op: op as Operator, left, right: product() };
		return left;
	};
	const product = (): Expr => {
		let left = signed();
		for (;;) {
			const op = take('*', '/');
			const token = next();
			if (op) left = { op: op as Operator, left, right: signed() };
			// "0.4 str" and "2 (str + dex)" mean times.
			else if (token?.type === 'name' || token?.text === '(') left = { op: '*', left, right: signed() };
			else return left;
		}
	};
	const signed = (): Expr => (take('-') ? { op: 'negative', of: signed() } : power());
	const power = (): Expr => {
		const left = percent();
		return take('^') ? { op: '^', left, right: signed() } : left;
	};
	const percent = (): Expr => {
		let value = single();
		while (take('%')) value = { op: '/', left: value, right: { op: 'number', value: 100 } };
		return value;
	};
	const single = (): Expr => {
		const token = next();
		if (!token) throw new Unreadable(t('Something is missing at the end of this formula.'));
		if (token.type === 'symbol' && token.text !== '(') throw new Unreadable(missingBefore(token));
		at++;
		if (token.type === 'number') return { op: 'number', value: Number(token.text) };
		if (token.type === 'symbol') {
			const inside = sum();
			close();
			return inside;
		}
		if (!isFunction(token.text)) return { op: 'name', name: token.text };
		if (!take('(')) throw new Unreadable(t('Put brackets after {name}, like {name}(str, dex).', { name: token.text }));
		const args = [sum()];
		while (take(',')) args.push(sum());
		close();
		if (ONE_VALUE.includes(token.text) && args.length > 1) throw new Unreadable(t('{name} takes one value.', { name: token.text }));
		return { op: 'call', fn: token.text, args };
	};

	const whole = sum();
	const extra = next();
	if (extra) throw new Unreadable(extra.type === 'number' ? missingBefore(extra) : t('"{text}" doesn\'t belong there.', { text: extra.text }));
	return whole;
}

function namesIn(expr: Expr): string[] {
	switch (expr.op) {
		case 'number': return [];
		case 'name': return [expr.name];
		case 'negative': return namesIn(expr.of);
		case 'call': return expr.args.flatMap(namesIn);
		default: return [...namesIn(expr.left), ...namesIn(expr.right)];
	}
}

export function tidyName(name: string): string {
	return name.trim().replace(/\s+/g, ' ').toLowerCase();
}

/** Reads "war = 0.4 str + 0.6 dex". Null when it isn't a name, an equals sign and something after it. */
export function readFormula(raw: string, path: string, line: number): Formula | null {
	// ChatGPT may escape the star, and the plugin saves formulas between backticks so stars don't turn into italics.
	const m = /^([^=]+)=(.+)$/.exec(raw.replace(/`/g, '').replace(/\\([*_])/g, '$1'));
	if (!m || !(m[1] as string).trim() || !(m[2] as string).trim()) return null;
	const formula: Formula = {
		name: (m[1] as string).trim().replace(/\s+/g, ' '), text: (m[2] as string).trim(), path, line, raw, expr: null, unreadable: null, uses: [],
	};
	try {
		formula.expr = read(formula.text);
		formula.uses = [...new Set(namesIn(formula.expr))];
	} catch (error) {
		if (!(error instanceof Unreadable)) throw error;
		formula.unreadable = error.message;
	}
	return formula;
}

export function formulaLine(name: string, text: string): string {
	return `\`${name.trim()} = ${text.trim()}\``;
}

/* ---------- Checking and working out ---------- */

/** What is wrong with a formula itself, or null. A formula that only uses a broken one isn't broken itself. */
export function formulaProblem(formula: Formula, formulas: Formulas, statNames: string[]): string | null {
	const name = tidyName(formula.name);
	if (statNames.includes(name) || isFunction(name)) return t('"{name}" already means something else. Give this formula another name.', { name: formula.name });
	if (!/^[\p{L}_][\p{L}\p{N}_ ]*$/u.test(name) || / \d/.test(name)) return t('"{name}" can\'t be a name. Use letters, and start each word with one.', { name: formula.name });
	if (formula.unreadable) return formula.unreadable;
	const unknown = formula.uses.find((used) => !statNames.includes(used) && used !== name && !formulas.has(used));
	if (unknown) return t('There is no stat or formula called "{name}".', { name: unknown });
	const seen = new Set<string>();
	const reaches = (used: string): boolean => {
		if (used === name) return true;
		if (seen.has(used)) return false;
		seen.add(used);
		return formulas.get(used)?.uses.some(reaches) ?? false;
	};
	return formula.uses.some(reaches) ? t('This formula depends on itself.') : null;
}

/** Every formula's value for one set of stats, in the order they are written. */
export function calculate(formulas: Formulas, stats: Stats, statNames: string[]): Map<string, Result> {
	const results = new Map<string, Result>();
	const resultOf = (key: string): Result => {
		const known = results.get(key);
		if (known) return known;
		const formula = formulas.get(key) as Formula;
		const result = formulaProblem(formula, formulas, statNames) ? { problem: t('This formula has a problem.') } : workOut(formula);
		results.set(key, result);
		return result;
	};
	const workOut = (formula: Formula): Result => {
		const values = new Map<string, number>();
		const needs = new Set<string>();
		for (const name of formula.uses) {
			if (statNames.includes(name)) {
				const value = stats[name];
				if (value === undefined) needs.add(name);
				else values.set(name, value);
				continue;
			}
			const result = resultOf(name);
			if ('problem' in result) return { problem: t('This uses "{name}", which has a problem.', { name }) };
			if ('needs' in result) result.needs.forEach((stat) => needs.add(stat));
			else values.set(name, result.value);
		}
		if (needs.size > 0) return { needs: statNames.filter((stat) => needs.has(stat)) };
		const value = evaluate(formula.expr as Expr, values);
		return Number.isFinite(value) ? { value } : { problem: t('This can\'t be worked out with these numbers.') };
	};
	const ordered = new Map<string, Result>();
	for (const key of formulas.keys()) ordered.set(key, resultOf(key));
	return ordered;
}

function evaluate(expr: Expr, values: Map<string, number>): number {
	const of = (e: Expr): number => evaluate(e, values);
	switch (expr.op) {
		case 'number': return expr.value;
		case 'name': return values.get(expr.name) as number;
		case 'negative': return -of(expr.of);
		case 'call': return (FUNCTIONS[expr.fn] as (list: number[]) => number)(expr.args.map(of));
		case '+': return of(expr.left) + of(expr.right);
		case '-': return of(expr.left) - of(expr.right);
		case '*': return of(expr.left) * of(expr.right);
		case '/': return of(expr.left) / of(expr.right);
		case '^': return of(expr.left) ** of(expr.right);
	}
}

/** One decimal place at most. */
export function showNumber(value: number): string {
	return String(Math.round(value * 10) / 10 + 0);
}

/** A value, or a short reason there isn't one. */
export function showResult(result: Result | undefined): string {
	if (!result) return '';
	if ('value' in result) return showNumber(result.value);
	return 'needs' in result ? t('needs {stats}', { stats: listed(result.needs) }) : t('problem');
}
