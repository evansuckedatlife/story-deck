import { describe, expect, it } from 'vitest';
import { parse as parseYaml } from 'yaml';
import { reportText, runChecks } from '../src/model/checks';
import { addItemBeside, addListItem, replaceItem, setCardOnLine, takeItem } from '../src/model/edit';
import { buildWorld } from '../src/model/parse';
import { sections } from '../src/model/text';
import { stateAt } from '../src/model/state';
import { Character, RawNote, Rules, StoryEvent, World, compareDates, parseCard, parseDate, ranks } from '../src/model/types';

const RULES: Rules = {
	statMin: 1, statMax: 20,
	inverses: [['parent of', 'child of'], ['father of', 'child of'], ['mentor of', 'student of'], ['sibling of', 'sibling of']],
	opposites: [['ally of', 'enemy of']],
};
const FULL = 'str: 5\ndex: 5\nint: 5\ncha: 5\nbeauty: 5\naura: 5';

function world(files: Record<string, string>): World {
	const notes: RawNote[] = Object.entries(files).map(([name, content]) => {
		const block = /^---\r?\n([\s\S]*?)\r?\n---/.exec(content);
		let frontmatter: Record<string, unknown> | undefined;
		try {
			frontmatter = block ? (parseYaml(block[1] as string) as Record<string, unknown>) : {};
		} catch { /* unreadable, as Obsidian would report it */ }
		return { path: `${name}.md`, frontmatter, content };
	});
	return buildWorld(notes, (text) => (files[text] === undefined ? null : `${text}.md`));
}
const base = {
	P: '---\nstory: plane\n---\n', P2: '---\nstory: plane\n---\n', B: '---\nstory: book\norder: 1\ncards: true\n---\n', Plain: '---\nstory: book\norder: 2\n---\n',
};
const event = (when: string, extra = '', plane = 'P'): string =>
	`---\nstory: event\nplane: "[[${plane}]]"\n${when ? `when: "${when}"\n` : ''}${extra}\n---\n`;
const person = (body = '', props = ''): string => `---\nstory: character\nhome: "[[P]]"\n${FULL}\n${props}\n---\n${body}`;
const messages = (files: Record<string, string>): string[] =>
	runChecks(world({ ...base, ...files }), RULES).map((f) => `${f.path}: ${f.message}`);
const get = (w: World, name: string): Character => w.characters.get(`${name}.md`) as Character;
const ev = (w: World, name: string): StoryEvent => w.events.get(`${name}.md`) as StoryEvent;

describe('cards and dates', () => {
	it('reads card codes and symbols', () => {
		expect(['9s', '10H', 'A♠', 'joker 1', 'Joker2'].map(parseCard)).toEqual(['9S', '10H', 'AS', 'Joker1', 'Joker2']);
		expect(['1S', '11H', 'KX', '', 'Joker3'].map(parseCard)).toEqual([null, null, null, null, null]);
	});
	it('puts the ace first or last', () => {
		expect(ranks(true)[0]).toBe('A');
		expect(ranks(false)[12]).toBe('A');
		expect(ranks(true)).toHaveLength(13);
	});
	it('compares only what both dates say', () => {
		const cmp = (a: string, b: string): number => compareDates(parseDate(a) as number[], parseDate(b) as number[]);
		expect(cmp('-300', '12')).toBe(-1);
		expect(cmp('1187-10-02', '1187-09-30')).toBe(1);
		expect(cmp('1187', '1187-10-02')).toBe(0);
		expect(parseDate('spring 1187')).toBeNull();
	});
});

describe('parser', () => {
	it('reads every part of a character', () => {
		const w = world({
			...base, E: event('10'), E2: event('12'), Mara: person(),
			A: person('Prose stays.\n## Books\n- [[B]]: 9S\n## Relationships\n- rival of [[Mara|her]] (from [[E]], until [[E2]])\n## Changes\n- [[E]]: str 10, card KS (loses his hand (left))\n'),
		});
		const a = get(w, 'A');
		expect(w.readFindings).toEqual([]);
		expect(a.books[0]).toMatchObject({ card: '9S', book: { path: 'B.md' } });
		expect(a.relationships[0]).toMatchObject({ label: 'rival of', other: { path: 'Mara.md' }, from: { path: 'E.md' }, until: { path: 'E2.md' } });
		expect(a.changes[0]).toMatchObject({ stats: { str: 10 }, card: 'KS', note: 'loses his hand (left)' });
	});
	it('ignores notes without story: and prose or code inside sections', () => {
		expect(world({ X: '---\ntags: [a]\n---\n## Books\n- nonsense' }).readFindings).toEqual([]);
		expect(sections('## Books\nJust prose\n```\n- [[Not real]]: 9S\n```\n- [[B]]: 9S').get('books')).toHaveLength(1);
	});
	it.each([
		['bad kind', '---\nstory: charcter\n---\n', 'isn\'t a note kind'],
		['broken YAML', '---\nstory: character\nhome: "[[P]]\naliases: [x\n---\n', 'can\'t be read'],
		['bad card', person('## Books\n- [[B]]: 14S'), 'isn\'t a card'],
		['bad book line', person('## Books\n- B 9S'), 'under Books'],
		['bad relationship', person('## Relationships\n- hates everyone'), 'under Relationships'],
		['difference', person('## Changes\n- [[E]]: str +2'), 'is a difference'],
		['unknown stat', person('## Changes\n- [[E]]: luck 4'), 'Can\'t read "luck 4"'],
		['bad date', person('', 'born: spring'), 'isn\'t a date'],
		['link without quotes', '---\nstory: thread\nopens: [[Nowhere]]\n---\n', 'one link in quotes'],
		['name with no note', '---\nstory: thread\nopens: Nowhere\n---\n', '[[Nowhere]] is linked as an event, but there is no note with that name.'],
	])('reports %s', (_, content, expected) => {
		expect(messages({ E: event('10'), X: content }).join('\n')).toContain(expected);
	});
});

describe('state at an event', () => {
	const w = world({
		...base, E1: event('10'), E2: event('20'), E3: event('30'), H1: event('5', '', 'P2'), H2: event('7', '', 'P2'),
		Undated1: event('', 'book: "[[B]]"\nchapter: 1'), Undated3: event('', 'book: "[[B]]"\nchapter: 3'),
		A: person('## Books\n- [[B]]: 9S\n## Changes\n- [[E1]]: str 10\n- [[H1]]: aura 18\n- [[E2]]: str 7, card KS'),
		C: person('## Changes\n- [[Undated1]]: str 2'),
	});
	const at = (point: string | null) => stateAt(w, get(w, 'A'), point ? ev(w, point) : 'start');
	it('starts with the properties', () => expect(at(null)).toMatchObject({ stats: { str: 5, aura: 5 }, placed: true }));
	it('applies changes up to the event', () => {
		expect(at('E1').stats).toMatchObject({ str: 10, aura: 5 });
		expect(at('E3').stats).toMatchObject({ str: 7, aura: 18 });
		expect(at('E3').cards.get('B.md')).toBe('KS');
	});
	it('uses list order for a character who crosses planes', () => {
		expect(at('H1').stats).toMatchObject({ str: 10, aura: 18 });
		expect(at('H2').stats).toMatchObject({ str: 10, aura: 18 });
	});
	it('falls back to chapters when events have no dates', () => {
		expect(stateAt(w, get(w, 'C'), ev(w, 'Undated3')).stats.str).toBe(2);
	});
	it('says when nothing can be placed', () => {
		expect(stateAt(w, get(w, 'C'), ev(w, 'H1'))).toMatchObject({ stats: { str: 5 }, placed: false });
	});
});

describe('checks', () => {
	const cast = 'characters: ["[[A]]"]';
	const cases: [string, Record<string, string>, Record<string, string>, string][] = [
		['same card at the start', { A: person('## Books\n- [[B]]: 9S'), Z: person('## Books\n- [[B]]: 9S') },
			{ A: person('## Books\n- [[B]]: 9S'), Z: person('## Books\n- [[B]]: 9H') }, 'Holds 9♠ in B at the same time as A'],
		['same card after a change', { E: event('10', 'book: "[[B]]"'), A: person('## Books\n- [[B]]: 9S\n## Changes\n- [[E]]: card KS'), Z: person('## Books\n- [[B]]: KS') },
			{ E: event('10', 'book: "[[B]]"'), A: person('## Books\n- [[B]]: 9S\n## Changes\n- [[E]]: card KS'), Z: person('## Books\n- [[B]]: KS\n## Changes\n- [[E]]: card 9S') }, 'from E'],
		['card of someone who has died', { E: event('10', 'book: "[[B]]"'), A: person('## Books\n- [[B]]: 9S\n## Changes\n- [[E]]: card KS'), Z: person('## Books\n- [[B]]: KS', 'died: "11"') },
			{ E: event('10', 'book: "[[B]]"'), A: person('## Books\n- [[B]]: 9S\n## Changes\n- [[E]]: card KS'), Z: person('## Books\n- [[B]]: KS', 'died: "9"') }, 'Holds K♠'],
		['missing stat', { A: person().replace('aura: 5', 'aura:') }, { A: person() }, 'Missing stats: aura'],
		['stat out of range', { A: person().replace('aura: 5', 'aura: 25') }, { A: person() }, 'aura is 25'],
		['missing card', { A: person('## Books\n- [[B]]') }, { A: person('## Books\n- [[B]]: 9S\n- [[Plain]]') }, 'No card yet'],
		['cards in a book without a deck', { A: person('## Books\n- [[Plain]]: 9S'), Z: person('## Books\n- [[Plain]]: 9S') }, { A: person('## Books\n- [[Plain]]') }, 'isn\'t marked "cards: true"'],
		['book listed twice', { A: person('## Books\n- [[B]]: 9S\n- [[B]]: 8S') }, { A: person('## Books\n- [[B]]: 9S') }, 'listed twice'],
		['card change without a book', { E: event('10'), A: person('## Changes\n- [[E]]: card KS') },
			{ E: event('10', 'book: "[[B]]"'), A: person('## Changes\n- [[E]]: card KS') }, 'Can\'t tell which book'],
		['broken link', { A: person('## Relationships\n- knows [[Nobody]]') }, { A: person('## Relationships\n- knows [[Z]]'), Z: person() }, 'no note with that name'],
		['link to the wrong kind', { A: person('## Books\n- [[P]]: 9S') }, { A: person('## Books\n- [[B]]: 9S') }, 'isn\'t marked "story: book"'],
		['shared alias', { A: person('', 'aliases: [Fox]'), Z: person('', 'aliases: [fox]') }, { A: person('', 'aliases: [Fox]'), Z: person('', 'aliases: [Wolf]') }, 'also used by A'],
		['before birth', { E: event('10', cast), A: person('', 'born: "11"') }, { E: event('10', cast), A: person('', 'born: "10"') }, 'hasn\'t been born'],
		['after death', { E: event('10', cast), A: person('', 'died: "9"') }, { E: event('10', cast), A: person('', 'died: "10"') }, 'already died'],
		['two places', { E: event('10-1-1', `${cast}\nplace: Here`), F: event('10-1-1', `${cast}\nplace: There`), A: person() },
			{ E: event('10-1-1', `${cast}\nplace: Here`), F: event('10-1-1', `${cast}\nplace: here`), A: person() }, 'on the same day'],
		['changes out of order', { E: event('10'), F: event('20'), A: person('## Changes\n- [[F]]: str 1\n- [[E]]: str 2') },
			{ E: event('10'), F: event('20'), A: person('## Changes\n- [[E]]: str 1\n- [[F]]: str 2') }, 'is listed after it'],
		['contradictory relationship', { A: person('## Relationships\n- ally of [[Z]]'), Z: person('## Relationships\n- enemy of [[A]]') },
			{ E: event('10'), A: person('## Relationships\n- ally of [[Z]] (until [[E]])'), Z: person('## Relationships\n- enemy of [[A]] (from [[E]])') }, 'contradict each other'],
		['both claim one side', { A: person('## Relationships\n- father of [[Z]]'), Z: person('## Relationships\n- parent of [[A]]') },
			{ A: person('## Relationships\n- father of [[Z]]'), Z: person() }, 'can\'t both be true'],
		['written on both sides', { A: person('## Relationships\n- mentor of [[Z]]'), Z: person('## Relationships\n- student of [[A]]') },
			{ A: person('## Relationships\n- mentor of [[Z]]'), Z: person('## Relationships\n- friend of [[A]]') }, 'also written in A'],
		['open plotline', { E: event('10'), T: '---\nstory: thread\nopens: "[[E]]"\n---\n' },
			{ E: event('10'), T: '---\nstory: thread\nopens: "[[E]]"\nresolves: "[[E]]"\n---\n' }, 'no resolving event'],
		['event without a plane', { E: '---\nstory: event\n---\n' }, { E: event('10') }, 'No plane yet'],
	];
	it.each(cases)('%s', (_, bad, good, expected) => {
		expect(messages(bad).filter((m) => m.includes(expected))).toHaveLength(1);
		expect(messages(good)).toEqual([]);
	});
	it('does not call a mutual sibling link a contradiction', () => {
		const found = messages({ A: person('## Relationships\n- sibling of [[Z]]'), Z: person('## Relationships\n- sibling of [[A]]') });
		expect(found).toHaveLength(1);
		expect(found[0]).toContain('also written in A');
	});
	it('writes the same report whatever order the notes arrive in', () => {
		const files = { ...base, A: person('## Books\n- [[B]]'), Z: person('## Books\n- [[B]]') };
		const reversed = Object.fromEntries(Object.entries(files).reverse());
		const text = reportText(runChecks(world(files), RULES));
		expect(reportText(runChecks(world(reversed), RULES))).toBe(text);
		expect(text).toContain('`A.md` line 13: No card yet in B.');
	});
});

describe('edits', () => {
	const odd = '---\nstory: character\nmood:   "odd  spacing"\n---\n\nProse\twith a tab.  \n\n## Books\n- [[B|the book]]: 9S\n\n## Notes\n* mine, untouched\n';
	it('adds an item inside an existing section only', () => {
		expect(addListItem(odd, ['Books'], '[[C]]: KS')).toBe(odd.replace(': 9S\n', ': 9S\n- [[C]]: KS\n'));
	});
	it('keeps Windows line endings', () => {
		const crlf = odd.replace(/\n/g, '\r\n');
		expect(addListItem(crlf, ['books'], '[[C]]: KS')).toBe(crlf.replace(': 9S\r\n', ': 9S\r\n- [[C]]: KS\r\n'));
		expect(setCardOnLine(crlf, 8, 'B', 'KD')).toBe(crlf.replace('9S', 'KD'));
	});
	it('creates a missing section at the end', () => {
		expect(addListItem(odd, ['Changes'], 'x')).toBe(`${odd}## Changes\n- x\n`);
		expect(addListItem('text', ['Changes'], 'x')).toBe('text\n## Changes\n- x\n');
		expect(addListItem('## Changes', ['Changes'], 'x')).toBe('## Changes\n- x\n');
	});
	it('adds an item beside another and refuses a line that has moved', () => {
		const text = '## Changes\r\n- [[E1]]: str 1\r\n- [[E3]]: str 3';
		expect(addItemBeside(text, 1, 'E1', '[[E2]]: str 2', 'after')).toBe('## Changes\r\n- [[E1]]: str 1\r\n- [[E2]]: str 2\r\n- [[E3]]: str 3');
		expect(addItemBeside(text, 1, 'E1', '[[E0]]: str 0', 'before')).toBe('## Changes\r\n- [[E0]]: str 0\r\n- [[E1]]: str 1\r\n- [[E3]]: str 3');
		expect(addItemBeside(text, 2, 'E3', '[[E4]]: str 4', 'after')).toBe(`${text}\r\n- [[E4]]: str 4`);
		expect(addItemBeside(text, 0, 'E1', 'x', 'after')).toBeNull();
		expect(addItemBeside(text, 2, 'E1', 'x', 'after')).toBeNull();
	});
	it('replaces or removes an item and refuses one that has changed', () => {
		const text = '## Clues\r\n  * [[E]]: old  \r\n- last';
		expect(replaceItem(text, 1, '[[E]]: old', 'new')).toBe('## Clues\r\n  * new  \r\n- last');
		expect(takeItem(text, 1, '[[E]]: old')).toEqual({ rest: '## Clues\r\n- last', nested: [] });
		expect(replaceItem(text, 1, '[[E]]: other', 'new')).toBeNull();
		expect(replaceItem(text, 9, 'last', 'new')).toBeNull();
	});
	it('keeps what is nested under an item with it', () => {
		const text = '## Clues\r\n- a\r\n  - my note on a\r\n\twrapped\r\n- [ ] b\r\n\r\nProse\r\n## End';
		expect(addListItem(text.replace(/- \[ \] b\r\n/, ''), ['Clues'], 'c')).toBe('## Clues\r\n- a\r\n  - my note on a\r\n\twrapped\r\n- c\r\n\r\nProse\r\n## End');
		expect(replaceItem(text, 1, 'a', 'new')).toBe(text.replace('- a', '- new'));
		expect(replaceItem(text, 4, 'b', 'new')).toBe(text.replace('[ ] b', '[ ] new'));
		expect(takeItem(text, 1, 'a')).toEqual({ rest: '## Clues\r\n- [ ] b\r\n\r\nProse\r\n## End', nested: ['  - my note on a', '\twrapped'] });
		expect(addListItem('## Reveal\r\n', ['Reveal'], 'a', ['  - my note on a'])).toBe('## Reveal\r\n- a\r\n  - my note on a\r\n');
		expect(addItemBeside('- [[E]]: str 1\n  - why', 0, 'E', 'x', 'after')).toBe('- [[E]]: str 1\n  - why\n- x');
	});
	it('is not misled by a comment in the properties or by code', () => {
		const text = '---\n# Books\nstr: 1\n---\n```\n## Books\n- code\n```\n## Books\n- [[A]]\n';
		expect(addListItem(text, ['Books'], '[[B]]')).toBe(`${text}- [[B]]\n`);
	});
	it('sets a card and refuses a line that has moved', () => {
		expect(setCardOnLine(odd, 8, 'B', 'KD')).toBe(odd.replace('9S', 'KD'));
		expect(setCardOnLine('- [[B]]\n', 0, 'B', 'KD')).toBe('- [[B]]: KD\n');
		expect(setCardOnLine(odd, 7, 'B', 'KD')).toBeNull();
		expect(setCardOnLine(odd, 8, 'Other', 'KD')).toBeNull();
	});
});
