import { describe, expect, it } from 'vitest';
import { parse as parseYaml } from 'yaml';
import { runChecks } from '../src/model/checks';
import { DEFAULT_RULES } from '../src/model/defaults';
import { eventDetails } from '../src/model/details';
import { addListItem } from '../src/model/edit';
import { kindOf } from '../src/model/format';
import { hasSentences, lostLines, vaultWords } from '../src/model/lost';
import { buildWorld, isStoryNote } from '../src/model/parse';
import { stateAt } from '../src/model/state';
import { SurveyNote, describeVault, guessFormat, readWith } from '../src/model/survey';
import { bodyLines, labels, noteName, wholeNumber, withoutChapter } from '../src/model/text';
import { Character, RawNote, StoryEvent, World, parseCard, parseDate } from '../src/model/types';

type Files = Record<string, string>;

function notesOf(files: Files): RawNote[] {
	return Object.entries(files).map(([name, content]) => {
		const block = /^---\n([\s\S]*?)\n---/.exec(content);
		let frontmatter: Record<string, unknown> | undefined;
		try {
			frontmatter = block ? (parseYaml(block[1] as string) as Record<string, unknown>) ?? undefined : undefined;
		} catch { /* unreadable, as Obsidian would report it */ }
		return { path: `${name}.md`, frontmatter, content, tags: content.match(/(?<=\s)#[a-z/]+/g) ?? [] };
	});
}
function world(files: Files): World {
	const notes = notesOf(files);
	return buildWorld(notes, (text) => notes.find((n) => noteName(n.path) === text || n.path === `${text}.md`)?.path ?? null);
}
const format = (body: string): string => `---\nstory: format\n---\n${body}`;
const messages = (files: Files): string[] => runChecks(world(files), DEFAULT_RULES).map((f) => `${noteName(f.path)}: ${f.message}`);
const person = (w: World, name: string): Character => [...w.characters.values()].find((c) => c.name === name) as Character;
const event = (w: World, name: string): StoryEvent => [...w.events.values()].find((e) => e.name === name) as StoryEvent;

describe('which notes are read', () => {
	it('leaves out a skipped folder even when the note has a tag', () => {
		const w = world({
			F: format('## Notes\n- character: tag #person\n- character: folder People\n- skip: folder Templates\n- skip: tag #old\n- character: note Kept\n'),
			'People/Mara': 'x #person', 'People/Templates/Blank': 'x #person', 'People/Templates/Kept': 'x #person', 'People/Bram': 'x #person #old',
		});
		expect([...w.characters.values()].map((c) => c.name)).toEqual(['Mara', 'Kept']);
	});
	const files: Files = {
		F: format('## Notes\n- character: folder `People`\n- skip: folder People/Templates\n- skip: note [[List]]\n- event: tag #scene\n- **thread**: property `type = Plot`\n- event: folder People/Dreams\n'),
		'Vol 1/People/Mara': 'Text.', 'people/Old/Bram': '', 'People/Templates/Blank': '', 'People/List': '- [[Mara]]',
		'People/Fire': 'x #scene/big', 'Notes/Crown': '---\ntype: ["[[plot]]"]\n---\n', 'People/Dreams/Falling': '', 'People/Own': '---\nstory: plane\n---\n',
		'Notes/Loose': 'Text.',
	};
	it('uses the closest rule, and a note\'s own property first', () => {
		const w = world(files);
		expect([...w.characters.values()].map((c) => c.name)).toEqual(['Mara', 'Bram']);
		expect([...w.events.values()].map((e) => e.name)).toEqual(['Falling', 'Fire']);
		expect([w.threads.size, w.planes.size]).toEqual([1, 1]);
	});
	it('reads nothing extra without a format note', () => {
		const { F, ...rest } = files;
		expect(F).toBeDefined();
		expect(world(rest).characters.size).toBe(0);
		expect(notesOf(rest).filter((n) => isStoryNote(world(rest).format, n)).map((n) => n.path)).toEqual(['People/Own.md']);
	});
	it('puts up with a "story" property that means something else', () => {
		const other = { 'People/Mara': '---\nstory: The Salt Crown\n---\n' };
		expect(messages(other)).toEqual([expect.stringContaining('isn\'t a note kind')]);
		expect(world({ ...other, F: files.F as string }).characters.size).toBe(1);
	});
	it('reports broken properties in a note it should read', () => {
		expect(messages({ F: format('## Notes\n- plane: folder Worlds\n'), 'Worlds/Earth': '---\nname: "Earth\n---\n' })).toEqual([expect.stringContaining('can\'t be read')]);
	});
	it('says what is wrong in the format note', () => {
		expect(messages({
			F: format('## Notes\n- hero: folder People\n- character: People\n- character: folder Peeple\n## Properties\n- birth: Born\n## Headings\n- Links: Ties\n## Stats\n- 2x\n'),
			G: format(''),
		})).toEqual([
			'F: Can\'t read "hero: folder People" under Notes. Write it like "character: folder Characters", "character: tag #character" or "character: property type = character".',
			expect.stringContaining('F: Can\'t read "character: People"'),
			expect.stringContaining('F: "birth" isn\'t a property Story Deck uses.'),
			expect.stringContaining('F: "links" isn\'t a heading Story Deck uses.'),
			expect.stringContaining('F: "2x" can\'t be a stat\'s name.'),
			'G: F.md already sets the format, so this note isn\'t used.',
			'F: "character: folder Peeple" doesn\'t match any note.',
		]);
	});
});

describe('notes that use other names', () => {
	const F = format([
		'## Notes', '- character: folder People', '- event: folder Chapters', '- twist: folder Secrets', '- plane: folder Universes', '- book: folder Novels', '',
		'## Properties', '- born: `Date of birth`', '- home: Universe', '- threads: plotlines', '',
		'## Headings', '- Relationships: Ties, `Family`', '- False leads: Red herrings', '- Changes: Growth', '',
		'## Stats', '- str: Strength', '- luck', '- battle sense: BS', '',
	].join('\n'));
	const base: Files = { F, 'Universes/Earth': '', 'Novels/Salt': '---\ncards: yes\n---\n', 'People/Bram': '', 'Chapters/Siege': '---\nbook: Salt\nchapter: 2\ndate: 1\n---\n' };

	it('reads properties, headings and stats by those names', () => {
		const w = world({
			...base,
			'People/Mara': '---\nUniverse: Earth\ndate of birth: 2 October 1187\nstats:\n  STRENGTH: 70/100\n  Luck: 5\n---\n## 🔗 **Ties:**\n- rival of [[Bram]]\n## Family\n- child of [[Bram]]\n## Growth\n- [[Siege]]: Strength 50, BS 9\n',
			'Secrets/Who': '## Truth\nBram did it.\n## Red Herrings\n- [[Siege]]: a (b)\n',
		});
		const mara = person(w, 'Mara');
		expect(mara).toMatchObject({ home: { path: 'Universes/Earth.md' }, born: [1187, 10, 2], stats: { str: 70, luck: 5 } });
		expect(mara.relationships.map((r) => r.label)).toEqual(['rival of', 'child of']);
		expect(stateAt(w, mara, 'end').stats).toEqual({ str: 50, luck: 5, 'battle sense': 9 });
		expect([...w.twists.values()][0]).toMatchObject({ truth: 'Bram did it.', hints: [{ kind: 'false lead', text: 'a', meaning: 'b' }] });
		expect(w.format.stats).toEqual(['str', 'luck', 'battle sense']);
	});
	it('names a property as the note does when something is wrong', () => {
		expect(messages({ ...base, 'People/Mara': '---\nDate of birth: spring\nUniverse: [[Nowhere]]\nstrength: high\n---\n' })).toEqual(expect.arrayContaining([
			'Mara: "Universe" should be one link in quotes, like Universe: "[[Name]]".', expect.stringContaining('"Date of birth: spring" isn\'t a date'), 'Mara: "strength: high" isn\'t a number.',
		]));
	});
	it('takes names without links when they match a note', () => {
		const w = world({ ...base, 'Chapters/Feast': '---\ncharacters: Bram, Mara\nbook: "[[Salt]]"\n---\n', 'Chapters/Two': '---\ncharacters: "[[Bram]], [[Mara]]"\n---\n', 'People/Mara': '' });
		for (const name of ['Feast', 'Two']) expect(event(w, name).characters.map((c) => c.path)).toEqual(['People/Bram.md', 'People/Mara.md']);
	});
	it('adds to a section under the name it has there', () => {
		expect(addListItem('## Ties\n- a\n\n## End\n', ['Bonds', 'Ties'], 'b')).toBe('## Ties\n- a\n- b\n\n## End\n');
		expect(addListItem('## **Ties** 🔗\n', ['Bonds', 'Ties'], 'b')).toBe('## **Ties** 🔗\n- b\n');
		expect(addListItem('Text\n', ['Bonds', 'Ties'], 'b')).toBe('Text\n## Bonds\n- b\n');
	});
});

describe('facts written in the text', () => {
	const read = (body: string): Record<string, string> => Object.fromEntries(labels(bodyLines(body)));
	it('reads labels, lines of several, and tables', () => {
		expect(read('**STR:** 70\n- Dex:: 45\n* `Int` = 55\nCHA 80 | Aura: 35\nBorn: 2 October, 1187')).toMatchObject({ str: '70', dex: '45', int: '55', cha: '80', aura: '35', born: '2 October, 1187' });
		expect(read('| STR | DEX |\n|---|:-:|\n| 70 | **45** |')).toMatchObject({ str: '70', dex: '45' });
		expect(read('| Stat | Value |\n| --- | --- |\n| Strength | 70 |\n| Dexterity | 45 |')).toMatchObject({ strength: '70', dexterity: '45' });
	});
	const files = (body: string, props = ''): Files => ({
		F: format('## Notes\n- character: folder People\n## Stats\n- str: Strength\n- int\n'), Salt: '---\nstory: book\ncards: true\n---\n', Earth: '---\nstory: plane\n---\n',
		'People/Mara': `${props}${body}`,
	});
	it('fills in a character from them', () => {
		const w = world(files('**Strength:** 70 (strong)\nINT: 55/100\n**Card:** Jack of Spades\nHome: [[Earth]]\nBorn: c. 1160\n'));
		expect(person(w, 'Mara')).toMatchObject({ stats: { str: 70, int: 55 }, home: { path: 'Earth.md' }, born: [1160], books: [{ card: 'JS', book: { path: 'Salt.md' } }] });
	});
	it('prefers the property, and never takes a sentence for a fact', () => {
		const w = world(files('Strength: 70\nInt: the inn\nBorn: in a storm\nCard: a letter\n## Changes\n- [[Earth]]: str 5, int 9\n', '---\nstrength: 20\n---\n'));
		expect(person(w, 'Mara')).toMatchObject({ stats: { str: 20 }, born: null, books: [] });
	});
	it('asks which book a card is for, and points out two different cards', () => {
		expect(messages({ ...files('Card: QH\n'), Two: '---\nstory: book\ncards: true\n---\n' })).toContainEqual(expect.stringContaining('Can\'t tell which book Q♥ is for'));
		expect(messages(files('Card: QH\n## Books\n- [[Salt]]: KS\n'))).toContainEqual(expect.stringContaining('This note says Q♥, but K♠ under Books'));
		expect(person(world(files('Card: QH\n## Books\n- [[Salt]]\n')), 'Mara').books).toMatchObject([{ card: 'QH' }]);
	});
	it('reads more ways to write cards and dates', () => {
		expect(['Jack of Spades', '10 of hearts', 'the Queen of Diamonds', 'K of clubs', 'Ten of Hats', 'House of Hearts'].map(parseCard)).toEqual(['JS', '10H', 'QD', 'KC', null, null]);
		expect(['2 October 1187', '2nd of Oct 1187', 'October 2, 1187', 'Sept 1187', '1187 AD', 'AD 1187', '44 BC', '15 March 44 BCE', '-300', 'May', 'Octember 1187'].map(parseDate))
			.toEqual([[1187, 10, 2], [1187, 10, 2], [1187, 10, 2], [1187, 9], [1187], [1187], [-44], [-44, 3, 15], [-300], null, null]);
	});
});

describe('facts from folders and names', () => {
	const F = format('## Notes\n- character: folder Characters\n- event: folder Chapters\n');
	const files: Files = {
		F, 'Old Earth/Old Earth': '---\nstory: plane\n---\n', 'Old Earth/Salt/Salt': '---\nstory: book\nplanes: ["[[Old Earth]]"]\norder: 1\n---\n',
		'Orbit': '---\nstory: book\nplanes: ["[[Far]]"]\n---\n', Far: '---\nstory: plane\n---\n',
		'Old Earth/Salt/Characters/Mara': '', 'Old Earth/Salt/Characters/Bram': '## Books\n- [[Orbit]]\n',
		'Old Earth/Salt/Chapters/Chapter 4 - The Siege': '', 'Old Earth/Salt/Chapters/Ch. 12': '---\nchapter:\nbook:\n---\n', 'Chapters/Chapter 1': '---\nbook: Orbit\n---\n',
	};
	it('fills in what the note leaves out', () => {
		const w = world(files);
		expect(event(w, 'Chapter 4 - The Siege')).toMatchObject({ chapter: 4, book: { text: 'Salt' }, plane: { text: 'Old Earth' } });
		expect(event(w, 'Chapter 1')).toMatchObject({ chapter: 1, book: { text: 'Orbit' }, plane: { text: 'Far' } });
		expect(person(w, 'Mara')).toMatchObject({ home: { text: 'Old Earth' }, books: [{ book: { text: 'Salt' }, card: null }] });
	});
	it('leaves alone what the note says, even when that is nothing', () => {
		const w = world(files);
		expect(event(w, 'Ch. 12')).toMatchObject({ chapter: null, book: null });
		expect(person(w, 'Bram').books.map((b) => b.book.text)).toEqual(['Orbit']);
	});
});

describe('importing without rewording', () => {
	const who = '---\nstory: character\n---\n## Relationships\n';
	it('stops listing a sentence once either note says the same', () => {
		const files: Files = { A: `${who}- [[B]]: rival, until [[Truce]]\n- He was taught by [[C]].\n- He hates the sea.\n`, B: `${who}- [[A]]: rival\n`, C: who };
		const unread = (more: Files): string[] => world({ ...files, ...more }).readFindings.map((f) => `${f.path} ${f.severity} ${f.line}`);
		expect(unread({})).toEqual(['A.md problem 4', 'A.md problem 5', 'A.md gap 6', 'B.md problem 4']);
		expect(unread({ B: `${who}- rival of [[A]]\n` })).toEqual(['A.md problem 5', 'A.md gap 6']);
		expect(unread({ C: `${who}- mentor of [[A]]\n`, B: `${files.B}- rival of [[A]]\n` })).toEqual(['A.md gap 6']);
	});
	it('does not put a card in a book from another plane', () => {
		const files: Files = {
			P: '---\nstory: plane\n---\n', Q: '---\nstory: plane\n---\n', One: '---\nstory: book\nplanes: ["[[P]]"]\ncards: true\n---\n', Two: '---\nstory: book\n---\n',
			Here: '---\nstory: character\nhome: "[[P]]"\ncard: 9S\n---\n', There: '---\nstory: character\nhome: "[[Q]]"\ncard: KS\n---\n', Other: '---\nstory: character\ncard: 2C\n---\n## Books\n- [[Two]]\n',
		};
		const w = world(files);
		expect(['Here', 'There', 'Other'].map((name) => person(w, name).books.map((b) => [b.book.text, b.card]))).toEqual([[['One', '9S']], [], [['Two', null]]]);
		expect(w.readFindings.map((f) => f.path)).toEqual(['Other.md', 'There.md']);
		expect(w.readFindings.every((f) => f.message.includes('cards: true'))).toBe(true);
	});
	it('takes a change that only says what happened', () => {
		expect(person(world({ E: '---\nstory: event\n---\n', A: '---\nstory: character\n---\n## Changes\n- [[E]]: (loses two fingers)\n' }), 'A').changes).toMatchObject([{ stats: {}, card: null, note: 'loses two fingers' }]);
	});
});

describe('surveying a vault', () => {
	const sheet = (extra = ''): string => `---\nBirth Year: 1160\n---\n#cast\n**Strength:** 70\n## Relations\n- [[Bram]]: rival\n${extra}`;
	const files: Files = {
		'Saga/01 Characters/Mara': sheet(), 'Saga/01 Characters/Bram': sheet('## Look\n'), 'Books/One': '', 'Saga/Scenes/Fire': '---\nlocation: Harbour\n---\n',
		'Worlds/Earth/Rivers': '', 'Research/Ships': '---\ntype: article\n---\n', Plan: '---\nkind: Plot twist\n---\n',
	};
	const notes = (extra: Files = {}): SurveyNote[] => notesOf({ ...files, ...extra }).map((n) => ({ ...n, kind: null }));
	it('guesses a format that then works', () => {
		const guess = guessFormat(notes());
		expect(guess.split('\n').filter((l) => l.startsWith('- '))).toEqual([
			'- book: folder `Books`', '- character: folder `01 Characters`', '- event: folder `Scenes`', '- character: tag `#cast`', '- twist: property `kind = Plot twist`',
			'- born: `Birth Year`', '- place: `location`', '- Relationships: `Relations`', '- str: `strength`', '- dex', '- int', '- cha', '- beauty', '- aura',
		]);
		const w = world({ ...files, 'Story Deck/Story Format': guess });
		expect(w.readFindings.filter((f) => f.path.includes('Format'))).toEqual([]);
		expect([w.characters.size, w.books.size, w.events.size, w.twists.size, w.planes.size]).toEqual([2, 1, 1, 1, 0]);
		expect(person(w, 'Mara')).toMatchObject({ born: [1160], stats: { str: 70 } });
	});
	it('works most of a real vault out by itself', () => {
		const messy: Files = {
			'People/Mara': '---\nUniverse: "[[Old Earth]]"\n---\n**Strength:** 70\n**Dexterity:** 40\n', 'People/Bram': '---\nUniverse: "[[Old Earth]]"\n---\n**Strength:** 35\n',
			'People/Wren': '---\nUniverse: The Meridian\n---\nNobody knows how old she is. Str 20, dex 30, aura 95.', 'People/List of characters': '- [[Mara]]', 'People/Templates/Blank': '**Strength:**\n',
			'Old Earth': 'The historical one.', 'Salt/Chapter 1 - The Loan': 'Date: 1181\nLocation: Harbour\nCharacters: [[Mara]], [[Bram]]\nBram lends the crown too much.',
			'Salt/Chapter 4: The Siege': 'Date: 2 October 1187\n', 'Salt/Outline': '- Ch 1 the loan\n', 'Journal/Monday': 'Wrote nothing.', 'Journal/Chapter ideas': 'None.',
		};
		const guess = guessFormat(notesOf(messy).map((n) => ({ ...n, kind: null })));
		expect(guess.split('\n').filter((l) => l.startsWith('- '))).toEqual([
			'- character: folder `People`', '- event: folder `Salt`', '- plane: note `Old Earth`', '- skip: note `List of characters`', '- skip: folder `Templates`', '- skip: note `Outline`',
			'- home: `Universe`', '- when: `date`', '- place: `location`', '- str: `strength`', '- dex: `dex`, `dexterity`', '- int', '- cha', '- beauty', '- aura',
		]);
		const w = world({ ...messy, 'Story Deck/Story Format': guess });
		expect(['Mara', 'Bram', 'Wren'].map((name) => person(w, name).stats)).toEqual([{ str: 70, dex: 40 }, { str: 35 }, { str: 20, dex: 30, aura: 95 }]);
		expect(event(w, 'Chapter 1 - The Loan')).toMatchObject({ chapter: 1, when: [1181], place: { text: 'Harbour' }, characters: [{ text: 'Mara' }, { text: 'Bram' }], about: 'Bram lends the crown too much.' });
		expect([w.planes.size, w.events.size, w.characters.size]).toEqual([1, 2, 3]);
		expect(w.readFindings).toEqual([]);
	});
	it('keeps two names apart when one note uses both', () => {
		const guess = guessFormat(notesOf({ 'People/A': '---\nhome: Harbour\nworld: Earth\n---\n', 'People/B': '---\nhome: Keep\naka: X\n---\n' }).map((n) => ({ ...n, kind: null })));
		expect(guess).not.toContain('- home:');
		expect(guess).toContain('- aliases: `aka`');
	});
	it('describes each folder', () => {
		const text = describeVault(readWith(guessFormat(notes()), notes()));
		expect(text).toContain('### `Saga/01 Characters`\n\n- Notes: 2 (character 2)\n- Properties: `Birth Year` (2)\n- Headings: `Relations` (2), `Look` (1)\n- Labels in the text: `strength` (2)');
		expect(text).toContain('### Top of the vault\n\n- Notes: 1 (twist 1)');
		expect(text).toContain('- Notes: 1 (not read 1)');
	});
});

describe('finding lost writing', () => {
	const original = '---\nbio: She grew up by the docks\nStrength: 70\n---\nMara walked with Bram to the old harbour.\n- She never forgave the king for it.\nShort line\n';
	const lost = (now: string, others: { path: string; content: string }[] = []): string[] =>
		lostLines('Mara.md', original, vaultWords([{ path: 'Mara.md', content: now }, ...others]));
	it('ignores new links, formatting, renamed labels and new text', () => {
		expect(lost('---\nstory: character\nstr: 70\nabout: She grew up by the docks\n---\nMara walked with [[Bram Teller|Bram]] to the **old harbour**.\n\nNew text.\n* She never forgave the king for it.')).toEqual([]);
	});
	it('ignores writing that moved to another note', () => {
		expect(lost('bio: She grew up by the docks', [{ path: 'B.md', content: 'Mara walked with Bram to the old harbour. She never forgave the king for it.' }])).toEqual([]);
	});
	it('shows lines that were reworded or removed', () => {
		expect(lost('Mara walked to the harbour. She grew up by the docks.')).toEqual(['Mara walked with Bram to the old harbour.', '- She never forgave the king for it.']);
	});
});

describe('finding lost lines that have a label', () => {
	const lost = (line: string, now: string): boolean => lostLines('a.md', line, vaultWords([{ path: 'a.md', content: now }, { path: 'b.md', content: 'Everyone is dead. No. Osric.' }])).length > 0;
	it('is not fooled by a common word after the colon', () => {
		expect(lost('Marcus betrayed the king after the long siege: dead', 'Marcus')).toBe(true);
		expect(lost('Her real father, secretly: Osric', '')).toBe(true);
		expect(lost('玛拉在黎明时离开了旧港口：Osric', '')).toBe(true);
	});
	it('still allows a renamed label', () => {
		expect(lost('Date of birth: 1160', 'born: 1160')).toBe(false);
		expect(lost('Notes: she grew up by the docks', 'About her: she grew up by the docks')).toBe(false);
	});
	it('knows when a note is too short to look for', () => {
		expect([hasSentences('Mara\nstr: 70'), hasSentences('She grew up here.')]).toEqual([false, true]);
	});
});

describe('headings and lists as people write them', () => {
	const files: Files = {
		Book: '---\nstory: book\n---\n', E: '---\nstory: event\n---\n', Mara: '---\nstory: character\n---\n## Relationships\n### Family\n- sister of [[Bram]]\n  - [[Osric]] doesn\'t know\n#### Others\n* rival of [[Osric]]\n## Notes\n- [[Bram]] again\n',
		Bram: '---\nstory: character\n---\n', Osric: '---\nstory: character\n---\n',
		T: '---\nstory: twist\n---\n# Clues\n## Chapter 1\n- [[E]]: Soot (he was there)\n\t- check the pacing\n- [ ] [[Book]], chapter 2: A key\n## False leads\n- Guards\n# Truth\n### Short\nBram did it.\n',
	};
	const w = world(files);
	it('reads through headings inside a section, up to the next one it uses', () => {
		expect(person(w, 'Mara').relationships.map((r) => [r.label, r.other.text])).toEqual([['sister of', 'Bram'], ['rival of', 'Osric']]);
		expect([...w.twists.values()][0]).toMatchObject({ truth: 'Bram did it.' });
	});
	it('leaves out notes nested under an item, and reads past a checkbox', () => {
		expect([...w.twists.values()][0]?.hints.map((h) => [h.kind, h.text, h.chapter])).toEqual([['clue', 'Soot', null], ['clue', 'A key', 2], ['false lead', 'Guards', null]]);
		expect(w.readFindings).toEqual([]);
	});
	it('keeps speech in the beginning of an event, but not labels', () => {
		const about = (text: string): string => event(world({ E: `---\nstory: event\n---\n${text}` }), 'E').about;
		expect(about('他说：门开了。\n地点：港口\n雨停了。')).toBe('他说：门开了。 雨停了。');
		expect(about('**Mood:** tense\nShe said: go.')).toBe('She said: go.');
	});
	it('reads an escaped bar in a table', () => {
		const table = '| What | Is |\n| --- | --- |\n| Home | [[Earth\\|the old one]] |\n| Born | 1160 |\n';
		const w = world({ A: `---\nstory: character\n---\n${table}`, Earth: '---\nstory: plane\n---\n' });
		expect(person(w, 'A')).toMatchObject({ home: { path: 'Earth.md' }, born: [1160] });
		expect(Object.fromEntries(labels(bodyLines('力量70，敏捷 45')))).toEqual({ 力量: '70', 敏捷: '45' });
	});
});

describe('Chinese notes', () => {
	const files: Files = {
		格式: format('## Notes\n- character：folder `人物`\n- event: folder 章节\n- twist: folder 伏笔\n## Properties\n- characters: 出场人物、角色\n## Headings\n- Relationships: 关系\n- Changes: 变化\n- Truth: 真相\n- False leads: 误导\n## Stats\n- 力量：`力`\n- 智力\n'),
		'盐冠/盐冠': '---\nstory: book\ncards: 是\norder: 1\n---\n',
		'盐冠/人物/玛拉': '力：70，智力：55\n出生：1160\nborn：1187年10月2日\ncard：黑桃J\n## 关系\n- 对手：[[布兰]]（自[[第二章 围城]]，至[[第十二章]]）\n## 变化\n- [[第二章 围城]]：力 50，牌 红心Q（断了两根手指）\n',
		'盐冠/人物/布兰': '', '盐冠/章节/第二章 围城': '---\n出场人物: 玛拉、布兰\n---\n城墙在黎明时倒下。', '盐冠/章节/第十二章': '',
		'伏笔/谁放的火': '## 真相\n是布兰。\n## 误导\n- [[盐冠]]，第三章：卫兵离开码头（他们在找人）\n- [[第二章 围城]]：有人喊叫\n',
	};
	it('reads Chinese names, numbers and punctuation', () => {
		const w = world(files);
		expect(w.readFindings).toEqual([]);
		expect(person(w, '玛拉')).toMatchObject({ stats: { 力量: 70, 智力: 55 }, born: [1187, 10, 2], books: [{ card: 'JS', book: { text: '盐冠' } }] });
		expect(person(w, '玛拉').relationships).toMatchObject([{ label: '对手', from: { text: '第二章 围城' }, until: { text: '第十二章' } }]);
		expect(person(w, '玛拉').changes).toMatchObject([{ stats: { 力量: 50 }, card: 'QH', note: '断了两根手指' }]);
		expect(event(w, '第二章 围城')).toMatchObject({ chapter: 2, book: { text: '盐冠' }, about: '城墙在黎明时倒下。', characters: [{ text: '玛拉' }, { text: '布兰' }] });
		expect(event(w, '第十二章').chapter).toBe(12);
		expect([...w.twists.values()][0]).toMatchObject({ truth: '是布兰。', hints: [{ chapter: 3, text: '卫兵离开码头', meaning: '他们在找人' }, { chapter: null, text: '有人喊叫' }] });
	});
	it('reads Chinese numbers, cards and dates', () => {
		expect(['一', '十', '十二', '二十', '九十九', '一百零三', '二百一十', '12', '山', ''].map(wholeNumber)).toEqual([1, 10, 12, 20, 99, 103, 210, 12, null, null]);
		expect(['黑桃J', '红桃10', '红心q', '方块A', '梅花 2', '大王', '小王', '黑桃1'].map(parseCard)).toEqual(['JS', '10H', 'QH', 'AD', '2C', 'Joker1', 'Joker2', null]);
		expect(['公元前44年', '1187年10月', '公元1187年', '昨天'].map(parseDate)).toEqual([[-44], [1187, 10], [1187], null]);
	});
	it('shows a name without its chapter', () => {
		expect(['Chapter 4 - The Siege', 'ch. 12: Ash', '第四章 围城', '第四章', 'Chapter 9', 'Chapter ideas'].map(withoutChapter)).toEqual(['The Siege', 'Ash', '围城', '第四章', 'Chapter 9', 'Chapter ideas']);
	});
	it('notices lost Chinese writing', () => {
		const lost = (now: string): string[] => lostLines('a.md', '玛拉在黎明时离开了旧港口。\n力量：70\n', vaultWords([{ path: 'a.md', content: now }]));
		expect(lost('[[玛拉·奎尔|玛拉]]在黎明时离开了**旧港口**。')).toEqual([]);
		expect(lost('玛拉离开了港口。')).toEqual(['玛拉在黎明时离开了旧港口。']);
	});
	it('guesses from Chinese folders', () => {
		const guess = guessFormat(notesOf({ '人物/玛拉': '**力量：** 70\n## 人物关系\n', '章节/第一章': '---\n地点: 港口\n---\n' }).map((n) => ({ ...n, kind: null })));
		for (const line of ['- character: folder `人物`', '- event: folder `章节`', '- str: `力量`', '- Relationships: `人物关系`', '- place: `地点`']) expect(guess).toContain(line);
	});
});

describe('hover cards', () => {
	it('gathers everything about an event', () => {
		const w = world({
			P: '---\nstory: plane\n---\n', B: '---\nstory: book\ncards: true\n---\n', T: '---\nstory: thread\nopens: "[[E]]"\n---\n', T2: '---\nstory: thread\n---\n', T3: '---\nstory: thread\n---\n',
			E: '---\nstory: event\nplane: "[[P]]"\nbook: "[[B]]"\nchapter: 2\ncharacters: ["[[C]]", "[[Gone]]"]\nthreads: ["[[T2]]"]\n---\n# E\nMood: tense\n- a list\nThe **wall** falls to [[C|the captain]].\n',
			C: '---\nstory: character\n---\n## Books\n- [[B]]: 9S\n## Changes\n- [[E]]: str 50, card KS (loses a hand)\n', W: '---\nstory: twist\n---\n## Clues\n- [[E]]: smoke (it was a signal)\n- [[B]]: other\n',
		});
		const e = event(w, 'E');
		expect(e.about).toBe('The wall falls to the captain.');
		const details = eventDetails(w, e);
		expect(details).toMatchObject({ planeName: 'P', book: { name: 'B' }, characters: ['C', 'Gone'] });
		expect(details.threads.map(({ thread, opens }) => [thread.name, opens])).toEqual([['T', true], ['T2', false]]);
		expect(details.hints.map(({ twist, hint }) => [twist.name, hint.text])).toEqual([['W', 'smoke']]);
		expect(details.changes.map(({ character, text }) => [character.name, text])).toEqual([['C', 'str 50, K♠ (loses a hand)']]);
	});
});
