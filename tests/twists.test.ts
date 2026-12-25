import { describe, expect, it } from 'vitest';
import { parse as parseYaml } from 'yaml';
import { runChecks } from '../src/model/checks';
import { DEFAULT_RULES } from '../src/model/defaults';
import { buildWorld } from '../src/model/parse';
import { PlotColumn, sortedBooks } from '../src/model/story';
import { TwistRow, plainText, readerSees, readingPlace, twistGrid } from '../src/model/twists';
import { Book, Twist, World } from '../src/model/types';
import { step, stopsOf } from '../src/views/twist-board';

function world(files: Record<string, string>): World {
	const notes = Object.entries(files).map(([name, content]) => ({
		path: `${name}.md`, content, frontmatter: parseYaml(/^---\n([\s\S]*?)\n---/.exec(content)?.[1] ?? '{}') as Record<string, unknown>,
	}));
	return buildWorld(notes, (text) => (files[text] === undefined ? null : `${text}.md`));
}
const note = (props: string, body = ''): string => `---\n${props}\n---\n${body}`;
const event = (book: string, chapter?: number): string => note(`story: event\nplane: "[[P]]"${book && `\nbook: "[[${book}]]"`}${chapter ? `\nchapter: ${chapter}` : ''}`);
const twist = (clues: string[], leads: string[], reveal: string[], believed = 'The king did it.', truth = 'The queen did it.'): string => note('story: twist', [
	'Some notes of mine.', '## Readers think', believed, '## Truth', truth, '## Reveal', ...reveal.map((l) => `- ${l}`),
	'## Clues', ...clues.map((l) => `- ${l}`), '## False leads', ...leads.map((l) => `- ${l}`), '',
].join('\n'));
const base = {
	P: note('story: plane'), One: note('story: book\norder: 1'), Two: note('story: book\norder: 2'), Three: note('story: book\norder: 3'), Extra: note('story: book'),
	Feast: event('One', 2), Trial: event('Three', 4), Backstory: event(''), Vague: event('One'),
};
const GOOD = twist(['[[Feast]]: Her cup is untouched (she knew)'], ['[[One]], chapter 3: The king burns a letter (a love letter)'], ['[[Trial]]: The cup is found']);
const read = (content: string, extra = {}): { w: World; t: Twist } => {
	const w = world({ ...base, ...extra, T: content });
	return { w, t: w.twists.get('T.md') as Twist };
};
const findings = (content: string, extra = {}): string[] => runChecks(read(content, extra).w, DEFAULT_RULES).filter((f) => f.path === 'T.md').map((f) => `${f.severity}: ${f.message}`);

it('asks for the order of books once there is more than one', () => {
	const missing = (files: Record<string, string>): string[] => runChecks(world(files), DEFAULT_RULES).filter((f) => f.message.startsWith('No order')).map((f) => f.path);
	expect(missing({ A: note('story: book') })).toEqual([]);
	expect(missing({ A: note('story: book'), B: note('story: book\norder: 2') })).toEqual(['A.md']);
});

describe('reading a twist', () => {
	it('reads what readers think, the truth and every hint', () => {
		const { t } = read(GOOD);
		expect(t).toMatchObject({ believed: 'The king did it.', truth: 'The queen did it.' });
		expect(t.hints.map((h) => [h.kind, h.at?.path, h.chapter, h.text, h.meaning])).toEqual([
			['clue', 'Feast.md', null, 'Her cup is untouched', 'she knew'],
			['false lead', 'One.md', 3, 'The king burns a letter', 'a love letter'],
			['reveal', 'Trial.md', null, 'The cup is found', ''],
		]);
	});
	it('reads a hint with no place, no words, a chapter written short, and brackets inside brackets', () => {
		const { t } = read(twist(['[[Mara]] hums a tune', '[[One]], ch 5: A bell (it rang (twice))', '[[Two]], Chapter 6: x (y) z'], [], ['[[Trial]]']), { Mara: 'x' });
		expect(t.hints.map((h) => [h.at?.text ?? null, h.chapter, h.text, h.meaning])).toEqual([
			[null, null, '[[Mara]] hums a tune', ''], ['One', 5, 'A bell', 'it rang (twice)'], ['Two', 6, 'x (y) z', ''], ['Trial', null, '', ''],
		]);
	});
	it('takes the place from the event, and has none when the event isn\'t in a book', () => {
		const { w, t } = read(twist(['[[Feast]]: a', '[[Vague]]: b', '[[Backstory]]: c', '[[Two]]: d', 'e'], [], []));
		expect(t.hints.map((h) => readingPlace(w, h)).map((p) => p && [p.book.name, p.chapter])).toEqual([['One', 2], ['One', null], null, ['Two', null], null]);
	});
	it('shows links as words', () => expect(plainText('[[Mara|She]] saw [[King Osric]].')).toBe('She saw King Osric.'));
});

describe('checking a twist', () => {
	it('finds nothing wrong with a good one', () => expect(findings(GOOD)).toEqual([]));
	it.each([
		['a clue after the reveal', twist(['[[Feast]]: a', '[[Three]], chapter 5: b'], ['[[One]]: c (d)'], ['[[Trial]]: e']), ['problem: This clue is in chapter 5 of Three, after the reveal in chapter 4 of Three.']],
		['no clue or false lead first', twist(['[[Trial]]: a'], ['[[Three]], chapter 4: b (c)'], ['[[Trial]]: e']), [
			'gap: No clue comes before the reveal, so it may seem to come from nowhere.', 'gap: No false lead comes before the reveal, so nothing points readers at what they should think.']],
		['no false lead when readers aren\'t misled', twist(['[[Feast]]: a'], [], ['[[Trial]]: e'], ''), []],
		['no reveal or truth yet', twist(['[[Feast]]: a'], ['[[One]]: b (c)'], [], 'x', ''), ['gap: The reveal has no place in a book yet.', 'gap: The truth isn\'t written down yet.']],
		['hints without a place', twist(['[[Feast]]: a', 'b', '[[Backstory]]: c'], ['[[One]]: d (e)', 'f (g)'], ['[[Trial]]: h']), ['gap: Not in a book yet: 2 clues and 1 false lead.']],
		['a false lead with no explanation', twist(['[[Feast]]: a'], ['[[One]]: b'], ['[[Trial]]: c']), ['gap: 1 false lead has no real explanation yet.']],
		['books without an order', twist(['[[Extra]]: a'], ['[[One]]: b (c)'], ['[[Trial]]: d']), ['gap: Can\'t tell whether everything here comes before the reveal. Give each place a chapter, and each book an order.']],
		['two reveals', GOOD.replace('- [[Trial]]: The cup is found', '- [[Trial]]: a\n- [[Trial]]: b'), ['gap: Only the first reveal is used. Make a separate twist for a second one.']],
		['a missing note', twist(['[[Feast]]: a', '[[Nowhere]]: b'], ['[[One]]: c (d)'], ['[[Trial]]: e']), ['problem: [[Nowhere]] is linked as an event or book, but there is no note with that name.', 'gap: Not in a book yet: 1 clue.']],
		['a chapter that can\'t be read', twist(['[[Feast]]: a', '[[One]], chapter three: b'], ['[[One]]: c (d)'], ['[[Trial]]: e']), ['problem: Can\'t read "[[One]], chapter three: b" under Clues. Write it like "[[Book]], chapter 4: what readers see (what it really means)".']],
	])('%s', (_, content, expected) => expect(findings(content)).toEqual(expected));
});

describe('what readers have seen', () => {
	it('grows chapter by chapter, across books', () => {
		const { w, t } = read(GOOD);
		const at = (book: string, chapter: number) => readerSees(w, t, { book: w.books.get(`${book}.md`) as Book, chapter });
		expect(at('One', 1)).toEqual({ knows: false, clues: 0, falseLeads: 0, guess: '' });
		expect(at('One', 2)).toEqual({ knows: false, clues: 1, falseLeads: 0, guess: '' });
		expect(at('Two', 1)).toEqual({ knows: false, clues: 1, falseLeads: 1, guess: '' });
		expect(at('Three', 3).knows).toBe(false);
		expect(at('Three', 4).knows).toBe(true);
	});
});

describe('guesses', () => {
	const content = `${GOOD}## Guesses\n- [[Two]], chapter 1: The king is hiding something\n- [[Feast]]: She was ill\n- [[Extra]], chapter 2: Never placed in order\n- Someone new\n`;
	it('shows the latest one readers have reached, whatever order they are written in', () => {
		const { w, t } = read(content);
		const at = (book: string, chapter: number): string => readerSees(w, t, { book: w.books.get(`${book}.md`) as Book, chapter }).guess;
		expect([at('One', 1), at('One', 2), at('One', 9), at('Two', 1), at('Three', 9)])
			.toEqual(['', 'She was ill', 'She was ill', 'The king is hiding something', 'The king is hiding something']);
	});
	it('checks them like clues, and never counts one as a clue', () => {
		expect(findings(`${GOOD}## Guesses\n- [[Three]], chapter 5: a\n- b\n- c\n`)).toEqual([
			'problem: This guess is in chapter 5 of Three, after the reveal in chapter 4 of Three.', 'gap: Not in a book yet: 2 guesses.',
		]);
		expect(findings(`${twist([], ['[[One]]: b (c)'], ['[[Trial]]: d'])}## Guesses\n- [[Feast]]: a\n`)).toEqual([
			'gap: No clue comes before the reveal, so it may seem to come from nowhere.']);
	});
});

describe('stepping through the board', () => {
	const w = world({ ...base, T: `${GOOD}## Guesses\n- [[Two]]: a\n` });
	const { columns, rows } = twistGrid(w, sortedBooks(w));
	const stops = stopsOf(rows[0] as TwistRow, columns);
	const name = (c?: PlotColumn): string | undefined => c && `${c.book.name} ${c.chapter}`;
	it('stops only where something happens, in reading order', () => {
		expect(stops.map(({ column }) => name(column))).toEqual(['One 2', 'One 3', 'Two null', 'Three 4']);
	});
	it('goes forward and back, past places without a chapter', () => {
		const [first, second, , last] = stops.map(({ column }) => column) as [PlotColumn, PlotColumn, PlotColumn, PlotColumn];
		expect([step(stops, null, 1), step(stops, first, 1), step(stops, second, 1), step(stops, last, 1)].map(name)).toEqual(['One 2', 'One 3', 'Three 4', undefined]);
		expect([step(stops, last, -1), step(stops, first, -1)].map(name)).toEqual(['One 3', undefined]);
		expect(name(step(stops, { book: first.book, chapter: 9 }, -1))).toBe('One 3');
	});
});

describe('foreshadowing grid', () => {
	const w = world({
		...base, Long: GOOD, Idea: twist(['somewhere'], [], []),
		Early: twist(['[[Feast]]: a'], [], ['[[One]], chapter 6: b']),
	});
	const grid = (...names: string[]) => twistGrid(w, sortedBooks(w).filter((b) => names.length === 0 || names.includes(b.name)));
	const shape = (g: ReturnType<typeof grid>) => g.rows.map((r) => [r.twist.name, r.loose.length, r.cells.map((c) => c.length).join(''), r.elsewhere]);
	it('shows every book, even one the twists pass over', () => {
		const g = grid();
		expect(g.columns.map((c) => `${c.book.name} ${c.chapter}`)).toEqual(['One 2', 'One 3', 'One 6', 'Two null', 'Three 4', 'Extra null']);
		expect(shape(g)).toEqual([['Early', 0, '101000', 0], ['Long', 0, '110010', 0], ['Idea', 1, '000000', 0]]);
	});
	it('shows every chapter of one book, and a twist that passes over it in silence', () => {
		expect(grid('One').columns.map((c) => c.chapter)).toEqual([1, 2, 3, 4, 5, 6, 7]);
		expect(shape(grid('Two'))).toEqual([['Idea', 1, '00000', 0], ['Long', 0, '00000', 3]]);
		expect(shape(grid('Extra')).map(([name]) => name)).toEqual(['Idea']);
	});
});
