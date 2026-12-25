import { describe, expect, it } from 'vitest';
import { parse as parseYaml } from 'yaml';
import { DEFAULT_RULES } from '../src/model/defaults';
import { buildWorld } from '../src/model/parse';
import { Moment, booksOf, isDeadAt, stateAt } from '../src/model/state';
import { buildGraph, lanes, packBoxes, plotGrid, relationshipsOf, settle, showDate, sortedBooks } from '../src/model/story';
import { Character, StoryEvent, World } from '../src/model/types';

function world(files: Record<string, string>): World {
	const notes = Object.entries(files).map(([name, content]) => ({
		path: `${name}.md`, content, frontmatter: parseYaml(/^---\n([\s\S]*?)\n---/.exec(content)?.[1] ?? '{}') as Record<string, unknown>,
	}));
	return buildWorld(notes, (text) => (files[text] === undefined ? null : `${text}.md`));
}
const note = (props: string, body = ''): string => `---\n${props}\n---\n${body}`;
const event = (plane: string, when: string, extra = ''): string => note(`story: event\nplane: "[[${plane}]]"${when && `\nwhen: "${when}"`}${extra && `\n${extra}`}`);
const person = (home: string, body = '', extra = ''): string => note(`story: character\nhome: "[[${home}]]"${extra && `\n${extra}`}`, body);

const w = world({
	Earth: note('story: plane'), Void: note('story: plane'),
	One: note('story: book\norder: 1\ncards: true'), Two: note('story: book\norder: 2\ncards: true'), Extra: note('story: book'),
	Crown: note('story: thread\nopens: "[[Siege]]"'), Door: note('story: thread'), Unused: note('story: thread'),
	Siege: event('Earth', '1187-10-02', 'book: "[[One]]"\nchapter: 2\nthreads: ["[[Crown]]"]'),
	Truce: event('Earth', '1188', 'book: "[[One]]"\nchapter: 3\nthreads: ["[[Crown]]", "[[Door]]"]'),
	Loose: event('Earth', '1188-05', 'book: "[[One]]"'),
	Gate: event('Void', '-5', 'book: "[[Two]]"\nchapter: 7\nthreads: ["[[Door]]"]\ncharacters: ["[[Mara]]"]'),
	Dream: event('Void', ''),
	Aldric: person('Earth', '## Books\n- [[One]]: JS\n## Relationships\n- rival of [[Mara]] (until [[Truce]])\n- ally of [[Mara]] (from [[Truce]])\n- student of [[Wren]]\n## Changes\n- [[Siege]]: str 50\n- [[Truce]]: card KS'),
	Mara: person('Earth', '## Books\n- [[One]]: QH\n- [[Two]]: AH'),
	Wren: person('Earth', '## Books\n- [[One]]: 2C\n## Relationships\n- mentor of [[Aldric]]\n- guards [[Mara]]', 'died: "1187"'),
	Pim: person('Void', '## Books\n- [[Two]]: Joker1\n## Relationships\n- fears [[Mara]] (from [[Gate]])'),
});
const c = (name: string): Character => w.characters.get(`${name}.md`) as Character;
const e = (name: string): StoryEvent => w.events.get(`${name}.md`) as StoryEvent;
const names = (list: StoryEvent[]): string[] => list.map((x) => x.name);

describe('story order', () => {
	it('puts events in date order within each plane, undated last', () => {
		expect(lanes(w).map((l) => [l.plane?.name, names(l.events)])).toEqual([['Earth', ['Siege', 'Truce', 'Loose']], ['Void', ['Gate', 'Dream']]]);
	});
	it('orders books and writes dates', () => {
		expect(sortedBooks(w).map((b) => b.name)).toEqual(['One', 'Two', 'Extra']);
		expect([[-5], [1187, 10, 2], [1188, 5]].map(showDate)).toEqual(['-5', '1187-10-02', '1188-05']);
	});
	it('gives the state after everything', () => {
		expect(stateAt(w, c('Aldric'), 'end')).toMatchObject({ stats: { str: 50 }, applied: 2, placed: true });
		expect(stateAt(w, c('Aldric'), e('Siege')).applied).toBe(1);
	});
});

describe('books and deaths', () => {
	it('counts a book where only a change gives the card', () => {
		const x = world({
			P: note('story: plane'), B: note('story: book\ncards: true'), E: event('P', '10', 'book: "[[B]]"'),
			A: person('P', '## Changes\n- [[E]]: card 5D'),
		});
		const a = x.characters.get('A.md') as Character;
		expect([...booksOf(x, a)]).toEqual(['B.md']);
		expect(stateAt(x, a, 'end').cards.get('B.md')).toBe('5D');
	});
	it('gives a card change to the one book with a deck, wherever it happens', () => {
		const x = world({
			P: note('story: plane'), B: note('story: book\ncards: true'), Plain: note('story: book'), E: event('P', '10', 'book: "[[Plain]]"'),
			A: person('P', '## Books\n- [[B]]: 9S\n- [[Plain]]: 2C\n## Changes\n- [[E]]: card 5D'),
		});
		expect([...stateAt(x, x.characters.get('A.md') as Character, 'end').cards]).toEqual([['B.md', '5D']]);
	});
	it('counts a death only once the story reaches it', () => {
		const x = world({ P: note('story: plane'), E: event('P', '10'), A: person('P', '', 'died: "9"'), B: person('P', '', 'died: "11"') });
		const dead = (name: string, m: Moment): boolean => isDeadAt(x, x.characters.get(`${name}.md`) as Character, m);
		expect([dead('A', 'start'), dead('A', x.events.get('E.md') as StoryEvent), dead('A', 'end'), dead('B', 'end')]).toEqual([false, true, true, false]);
	});
});

describe('relationships', () => {
	it('shows both when each note covers a different time', () => {
		const x = world({
			P: note('story: plane'), E: event('P', '10'), F: event('P', '20'),
			A: person('P', '## Relationships\n- ally of [[B]] (until [[E]])'), B: person('P', '## Relationships\n- ally of [[A]] (from [[F]])'),
		});
		const seen = relationshipsOf(x, DEFAULT_RULES, x.characters.get('A.md') as Character, x.events.get('F.md') as StoryEvent);
		expect(seen.map((r) => `${r.time} ${r.label}`)).toEqual(['now ally of', 'past ally of']);
	});
	const read = (name: string, moment: Moment): string[] => relationshipsOf(w, DEFAULT_RULES, c(name), moment)
		.map((r) => `${r.time}: ${r.reversed ? `${r.other.name} ${r.label} me` : `${r.label} ${r.other.name}`}`);
	it('shows each one from this character\'s side, once', () => {
		expect(read('Aldric', 'start')).toEqual(['now: rival of Mara', 'now: student of Wren', 'later: ally of Mara']);
		expect(read('Wren', 'start')).toEqual(['now: mentor of Aldric', 'now: guards Mara']);
	});
	it('shows ones written in the other note, and says so when there is no inverse', () => {
		expect(read('Mara', 'end')).toEqual(['now: ally of Aldric', 'now: Pim fears me', 'now: Wren guards me', 'past: rival of Aldric']);
	});
	it('switches at the event that ends or begins one', () => {
		expect(read('Aldric', e('Siege'))).toEqual(['now: rival of Mara', 'now: student of Wren', 'later: ally of Mara']);
		expect(read('Aldric', e('Truce'))).toEqual(['now: ally of Mara', 'now: student of Wren', 'past: rival of Mara']);
	});
	it('says unknown across planes', () => expect(read('Pim', e('Siege'))).toEqual(['unknown: fears Mara']));
});

describe('connections map', () => {
	const graph = (book: string | null, plane: string | null, moment: Moment) =>
		buildGraph(w, DEFAULT_RULES, true, { book: book && `${book}.md`, plane: plane && `${plane}.md`, moment });
	const edges = (g: ReturnType<typeof graph>): string[] => g.edges.map((x) => `${x.source.slice(0, -3)} ${x.label} ${x.target.slice(0, -3)}${x.oneWay ? '' : ' (both)'}${x.certain ? '' : ' ?'}`);
	it('draws a relationship written on both sides once', () => {
		expect(edges(graph(null, null, 'start'))).toEqual(['Aldric rival of Mara (both)', 'Aldric student of Wren', 'Wren guards Mara']);
	});
	it('filters by book and plane', () => {
		expect(graph('Two', null, 'start').nodes.map((n) => [n.character.name, n.card])).toEqual([['Mara', 'AH'], ['Pim', 'Joker1']]);
		expect(graph(null, 'Void', 'start').nodes.map((n) => n.character.name)).toEqual(['Mara', 'Pim']);
	});
	it('marks importance, crossings and deaths at the moment', () => {
		const at = (moment: Moment, name: string) => graph('One', null, moment).nodes.find((n) => n.character.name === name);
		expect(at('start', 'Mara')).toMatchObject({ suit: 'H', crossesPlanes: true, severalBooks: true });
		expect(at('start', 'Aldric')).toMatchObject({ crossesPlanes: false, severalBooks: false, card: 'JS' });
		expect(at(e('Truce'), 'Aldric')?.card).toBe('KS');
		expect(at('start', 'Wren')).toMatchObject({ weight: 0, dead: false });
		expect(at(e('Truce'), 'Wren')?.dead).toBe(true);
		expect(edges(graph(null, null, e('Siege')))).toContain('Pim fears Mara ?');
	});
});

describe('packing characters', () => {
	const cell = { w: 130, h: 96 };
	const sets: [string, { x: number; y: number }[]][] = [
		['one', [{ x: 5, y: 5 }]], ['a line', [0, 1, 2, 3].map((x) => ({ x: x * 900, y: 0 }))], ['a tight pile', Array.from({ length: 30 }, (_, i) => ({ x: i % 6, y: Math.floor(i / 6) }))],
		['a spiral', Array.from({ length: 80 }, (_, i) => ({ x: i * Math.cos(i), y: i * Math.sin(i) }))],
	];
	it.each(sets)('keeps %s clear of each other and compact', (_, points) => {
		const placed = settle(points, cell);
		placed.forEach((a, i) => placed.slice(i + 1).forEach((b) => {
			expect(cell.w - Math.abs(a.x - b.x) <= 1 || cell.h - Math.abs(a.y - b.y) <= 1).toBe(true);
		}));
		expect(Math.max(...placed.map((p) => Math.abs(p.x - (placed[0]?.x ?? 0))))).toBeLessThan(points.length * 131);
	});
});

describe('packing the planes', () => {
	const boxes = [{ w: 400, h: 200 }, { w: 300, h: 500 }, { w: 200, h: 100 }, { w: 350, h: 300 }];
	it.each([[800, 600], [2000, 300], [200, 2000]])('never overlaps in %i by %i', (w, h) => {
		const corners = packBoxes(boxes, { w, h }, 50);
		expect(corners).toHaveLength(4);
		corners.forEach((a, i) => corners.slice(i + 1).forEach((b, n) => {
			const [p, q] = [boxes[i] as { w: number; h: number }, boxes[i + 1 + n] as { w: number; h: number }];
			expect(a.x + p.w <= b.x || b.x + q.w <= a.x || a.y + p.h <= b.y || b.y + q.h <= a.y).toBe(true);
		}));
	});
	it('is no taller than the tallest box when it is wide, and one column when it is tall', () => {
		expect(Math.max(...packBoxes(boxes, { w: 5000, h: 300 }, 50).map((c, i) => c.y + (boxes[i]?.h ?? 0)))).toBe(500);
		expect(new Set(packBoxes(boxes, { w: 300, h: 5000 }, 50).map((c) => c.x)).size).toBe(1);
	});
});

describe('plot grid', () => {
	it('counts an event that only the plotline names', () => {
		const x = world({
			B: note('story: book'), T: note('story: thread\nopens: "[[E]]"'), E: note('story: event\nbook: "[[B]]"\nchapter: 1'),
		});
		const { rows } = plotGrid(x, sortedBooks(x));
		expect(rows.map((r) => r.cells[0]?.length)).toEqual([1, 0]);
	});
	const books = sortedBooks(w);
	it('shows every chapter of one book, a spare, and events without a chapter', () => {
		const { columns, rows } = plotGrid(w, books.slice(0, 1));
		expect(columns.map((x) => x.chapter)).toEqual([1, 2, 3, 4, 5, null]);
		expect(rows.map((r) => r.thread?.name ?? 'none')).toEqual(['Crown', 'Door', 'Unused', 'none']);
		expect(rows[0]?.cells.map(names)).toEqual([[], ['Siege'], ['Truce'], [], [], []]);
		expect(rows[3]?.cells.map(names)).toEqual([[], [], [], [], [], ['Loose']]);
	});
	it('shows only chapters in use across several books', () => {
		const { columns, rows } = plotGrid(w, books);
		expect(columns.map((x) => `${x.book.name} ${x.chapter}`)).toEqual(['One 2', 'One 3', 'One null', 'Two 7', 'Extra null']);
		expect(rows[1]?.cells.map(names)).toEqual([[], ['Truce'], [], ['Gate'], []]);
	});
	it('leaves out plotlines that only run through other books, and keeps unused ones', () => {
		const { rows } = plotGrid(w, [books[1] as (typeof books)[0]]);
		expect(rows.map((r) => r.thread?.name ?? 'none')).toEqual(['Door', 'Unused', 'none']);
	});
	it('adds a spare chapter after the last one', () => {
		expect(plotGrid(w, [books[1] as (typeof books)[0]]).columns.map((x) => x.chapter)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
	});
});
