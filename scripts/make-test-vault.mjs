// Writes test-vault/: invented planes, books and characters, with deliberate mistakes.
// The mistakes are listed in tests/vault.test.ts. Only the note folders are replaced.
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', 'test-vault');
const link = (name) => (name ? `"[[${name}]]"` : '');
const list = (names = []) => `[${names.map(link).join(', ')}]`;

function write(folder, name, props, body = '') {
	const lines = Object.entries(props).map(([k, v]) => (v === '' || v === undefined ? `${k}:` : `${k}: ${v}`));
	mkdirSync(join(root, folder), { recursive: true });
	writeFileSync(join(root, folder, `${name}.md`), `---\n${lines.join('\n')}\n---\n${body}`);
}

for (const folder of ['Planes', 'Books', 'Characters', 'Events', 'Plotlines', 'Twists', 'Formulas', 'Loose notes']) {
	rmSync(join(root, folder), { recursive: true, force: true });
}

const EARTH = 'Old Earth';
const MERIDIAN = 'The Meridian';
const HOLLOW = 'The Hollow';
const SALT = 'The Salt Crown';
const ORBIT = 'Ninth Orbit';
const KINGS = 'Hollow Kings';

for (const plane of [EARTH, MERIDIAN, HOLLOW]) write('Planes', plane, { story: 'plane' });
write('Books', SALT, { story: 'book', planes: list([EARTH]), order: 1, cards: true });
write('Books', ORBIT, { story: 'book', planes: list([MERIDIAN]), order: 2 });
write('Books', KINGS, { story: 'book', planes: list([HOLLOW, EARTH]), order: 3 });

const thread = (name, opens, resolves) => write('Plotlines', name, { story: 'thread', opens: link(opens), resolves: link(resolves) });
thread('The Stolen Crown', 'The Siege', 'The Coronation');
thread('The Silent Station', 'Signal Lost', 'Station Reborn');
thread('The Door Between', 'The Door Opens', undefined); // mistake: never resolves
thread('The Harbour Debt', 'The Loan', 'The Truce');

const event = (name, plane, when, place, book, chapter, characters, threads = []) => write('Events', name, {
	story: 'event', plane: link(plane), when: when ? `"${when}"` : '', place: place ?? '', book: link(book),
	chapter: chapter ?? '', characters: list(characters), threads: list(threads),
});
event('The Loan', EARTH, '1181', 'Harbour', SALT, 1, ['Bram Teller', 'Odile Marsh'], ['The Harbour Debt']);
event('The Siege', EARTH, '1187-10-02', 'Salt Keep', SALT, 4, ['Aldric Vane', 'Mara Quill', 'King Osric'], ['The Stolen Crown']);
event('Harbour Fire', EARTH, '1187-10-02', 'Harbour', SALT, 5, ['Mara Quill', 'Bram Teller']); // mistake: Mara in two places
event('The Truce', EARTH, '1188-03-11', 'Harbour', SALT, 7, ['Aldric Vane', 'Mara Quill', 'Bram Teller'], ['The Harbour Debt']);
event('The Coronation', EARTH, '1189-05-01', 'Salt Keep', SALT, 9, ['Aldric Vane', 'Sister Wren', 'King Osric'], ['The Stolen Crown']); // mistake: Osric is dead
event('Signal Lost', MERIDIAN, '2431-02', 'Station Nine', ORBIT, 1, ['Ilse Tamm', 'Coda', 'Joss Renner'], ['The Silent Station']);
event('Mutiny', MERIDIAN, '2431-06', 'Station Nine', ORBIT, 6, ['Ilse Tamm', 'Joss Renner', 'Nadia Volk'], ['The Silent Station']);
event('Station Reborn', MERIDIAN, '2433', 'Station Nine', ORBIT, 12, ['Ilse Tamm', 'Coda'], ['The Silent Station']);
event('The Door Opens', HOLLOW, '12', 'The Lantern Gate', KINGS, 1, ['The Lamplighter', 'Mara Quill'], ['The Door Between']);
event('Feast of Ash', HOLLOW, '14', 'Ash Hall', KINGS, 5, ['Hollow King', 'Mara Quill', 'Thessaly'], ['The Door Between']);
event('The Bargain', HOLLOW, '15', 'Ash Hall', KINGS, 8, ['Hollow King', 'Thessaly', 'Pim']);
event('Birth of the Hollow', HOLLOW, '-300', undefined, undefined, undefined, ['The Lamplighter']);

function character(name, { home, born, died, stats = [], aliases, books = [], relationships = [], changes = [], prose = '' }) {
	// The numbers below are written out of 20 and stored out of 100.
	const [str, int, dex, beauty, cha, aura] = stats.map((n) => n * 5);
	changes = changes.map((c) => c.replace(/\b(str|dex|int|cha|beauty|aura) (\d+)/g, (_, stat, n) => `${stat} ${n * 5}`));
	const quote = (v) => (v === undefined ? '' : `"${v}"`);
	const section = (title, items) => (items.length ? `## ${title}\n${items.map((i) => `- ${i}`).join('\n')}\n` : '');
	write('Characters', name, {
		story: 'character', ...(aliases ? { aliases: `[${aliases.join(', ')}]` } : {}),
		home: link(home), born: quote(born), died: quote(died), str, dex, int, cha, beauty, aura,
	}, prose + section('Books', books.map(([b, card]) => `[[${b}]]${card ? `: ${card}` : ''}`))
		+ section('Relationships', relationships) + section('Changes', changes));
}

character('Aldric Vane', {
	home: EARTH, born: '1160', stats: [14, 11, 9, 12, 16, 7], aliases: ['The Falcon'], books: [[SALT, 'JS']],
	prose: 'Second son of a salt merchant. Counts exits before he sits down.\n\n',
	relationships: ['rival of [[Mara Quill]] (from [[The Siege]], until [[The Truce]])', 'ally of [[Mara Quill]] (from [[The Truce]])', 'student of [[Sister Wren]]'],
	changes: ['[[The Siege]]: str 10 (loses two fingers on his sword hand)', '[[The Coronation]]: card KS, cha 18 (takes the throne)'],
});
character('King Osric', { home: EARTH, born: '1121', died: '1188-12-20', stats: [9, 13, 6, 10, 15, 12], books: [[SALT, 'KS']], relationships: ['ruler of [[Aldric Vane]]'] });
character('Mara Quill', {
	home: EARTH, born: '1163', stats: [8, 17, 15, 9, 13, 14], books: [[SALT, 'QH'], [KINGS]],
	prose: 'Forger, letter-writer, and the only person to walk between planes twice.\n\n',
	changes: ['[[The Siege]]: aura 15 (hears the door for the first time)', '[[The Door Opens]]: aura 17, dex 14 (crosses into the Hollow)', '[[Feast of Ash]]: cha 11 (gives up her name)'],
});
character('Sister Wren', { home: EARTH, born: '1139', stats: [6, 16, 8, 11, 14, 16], books: [[SALT, 'AS']], relationships: ['mentor of [[Aldric Vane]]'] }); // mistake: written on both sides
character('Bram Teller', { home: EARTH, born: '1150', stats: [11, 14, 7, 10, 12, 5], books: [[SALT, '10D']], relationships: ['ally of [[Odile Marsh]]'] });
character('Odile Marsh', { home: EARTH, born: '1149', stats: [7, 15, 9, 8, 13, 6], books: [[SALT, '9D']], relationships: ['enemy of [[Bram Teller]]'] }); // mistake: contradicts Bram
character('Garrick Stone', { home: EARTH, stats: [18, 7, 8, 16, 9, 4], books: [[SALT, '9S']] });
character('Perrin Stone', { home: EARTH, stats: [15, 8, 10, 14, 8, 4], books: [[SALT, '9S']] }); // mistake: same card as Garrick
character('Little Hob', { home: EARTH, stats: [4, 10, 17, 5, 11, 8], books: [[SALT, 'Joker1']] });
character('Ysolde', { home: EARTH, stats: [6, 12, 11, 7], books: [[SALT]] }); // mistakes: two stats and a card missing

character('Ilse Tamm', { home: MERIDIAN, born: '2399', stats: [10, 16, 12, 11, 14, 8], books: [[ORBIT]], relationships: ['mentor of [[Joss Renner]] (until [[Mutiny]])'], changes: ['[[Mutiny]]: beauty 13, cha 12 (takes command alone)'] });
character('Joss Renner', { home: MERIDIAN, born: '2410', stats: [13, 11, 15, 10, 12, 6], aliases: ['The Falcon'], books: [[ORBIT]] }); // mistake: alias belongs to Aldric
character('Coda', { home: MERIDIAN, stats: [2, 20, 3, 14, 9, 25], books: [[ORBIT]] }); // mistake: aura 125
character('Nadia Volk', { home: MERIDIAN, born: '2395', stats: [12, 14, 11, 13, 15, 7], books: [[ORBIT]], changes: ['[[Station Reborn]]: str 11 (injured)', '[[Mutiny]]: cha 17 (leads the crew)'] }); // mistake: order
character('Doctor Amadi', { home: MERIDIAN, stats: [7, 18, 12, 9, 13, 9], books: [[ORBIT]] });
character('Pell', { home: MERIDIAN, stats: [9, 9, 16, 8, 10, 7], books: [[ORBIT]] });
character('Rook', { home: MERIDIAN, stats: [16, 10, 12, 15, 6, 5], books: [[ORBIT]], relationships: ['guards [[Captain Nobody]]'] }); // mistake: no such note
character('The Archivist', { home: MERIDIAN, stats: [3, 19, 5, 8, 7, 15], books: [[ORBIT]] });

character('Hollow King', { home: HOLLOW, born: '-280', stats: [17, 14, 9, 18, 16, 19], books: [[KINGS]], relationships: ['ruler of [[Thessaly]]'] });
character('Thessaly', { home: HOLLOW, stats: [9, 15, 14, 10, 17, 16], books: [[KINGS]], changes: ['[[The Bargain]]: cha 18 (changes sides)'] });
character('The Lamplighter', { home: HOLLOW, stats: [5, 18, 10, 12, 11, 20], books: [[KINGS]] });
character('Pim', { home: HOLLOW, stats: [3, 11, 18, 4, 14, 13], books: [[KINGS]] });
character('Orla of the Reeds', { home: HOLLOW, stats: [8, 13, 13, 9, 12, 14], books: [[KINGS]] });
character('Tinder', { home: HOLLOW, stats: [12, 8, 14, 9, 10, 11], books: [[KINGS]], changes: ['[[Feast of Ash]]: str +2 (fed by the fire)'] }); // mistake: a difference
character('The Ferryman', { home: HOLLOW, stats: [13, 12, 6, 15, 7, 17], books: [[KINGS]] });

const twist = (name, { believed, truth, reveal, clues = [], leads = [], guesses = [] }) => write('Twists', name, { story: 'twist' }, [
	['Readers think', [believed]], ['Truth', [truth]], ['Reveal', [`- ${reveal}`]], ['Clues', clues.map((c) => `- ${c}`)], ['False leads', leads.map((l) => `- ${l}`)], ['Guesses', guesses.map((g) => `- ${g}`)],
].map(([title, lines]) => `## ${title}\n${lines.map((l) => `${l}\n`).join('')}`).join('\n'));
twist('Who Burned the Harbour', {
	believed: 'King Osric had the harbour burned to hide his debts.', truth: 'Bram Teller burned it, to destroy the loan papers.',
	reveal: '[[The Coronation]]: Bram is wearing the missing harbour key',
	clues: ['[[The Loan]]: Bram asks where the papers are kept (he is already planning it)', '[[The Salt Crown]], chapter 6: Soot on Bram\'s good coat (he was there that night)'],
	leads: ['[[Harbour Fire]]: Royal guards are seen leaving the docks (they were looking for [[Mara Quill]])', '[[Harbour Fire]]: [[King Osric]] orders the docks closed (to keep people safe)'],
	guesses: ['[[Harbour Fire]]: The king sent his guards to burn it', '[[The Salt Crown]], chapter 6: Someone who owed money helped him'],
});
twist('The Voice Behind the Door', {
	believed: 'The voice calling [[Mara Quill]] belongs to [[The Lamplighter]].', truth: 'It is Mara herself, older, calling from the far side.',
	reveal: '[[The Bargain]]: The voice finishes Mara\'s sentence',
	clues: ['[[The Siege]]: The voice knows her childhood name (only she knows it)', '[[Signal Lost]]: The station records a woman humming (it is the tune Mara hums)'],
	leads: ['[[The Door Opens]]: The Lamplighter answers before the voice does (he hears it too)', '[[Hollow Kings]], chapter 3: His lamp dims when it calls'], // mistake: no explanation
	guesses: ['[[The Siege]]: Someone from her childhood is alive', '[[The Door Opens]]: The Lamplighter is pretending to be them'],
});
twist('The Forged Orders', { // mistakes: no truth, a clue after the reveal, a clue with no place, and nothing before the reveal
	believed: 'Ilse was ordered to abandon the station.', truth: '', reveal: '[[Mutiny]]: Joss finds the real orders',
	clues: ['[[Station Reborn]]: The seal on the orders is wrong', '[[Joss Renner]] avoids the radio room'],
});

write('Formulas', 'Story Formulas', { story: 'formulas' }, `## Formulas\n${[
	'war = 0.35 str + 0.25 dex + 0.2 int + 0.2 aura', 'tactics = avg(int, cha, dex)', 'command = (war + tactics) / 2', 'wisdom = int + luck', // mistake: no luck
].map((f) => `- \`${f}\`\n`).join('')}`);

// Not a story note: the plugin must leave it out completely.
write('Loose notes', 'Ideas', { tags: '[ideas]' }, 'Something about lighthouses. See [[Mara Quill]].\n');
writeFileSync(join(root, 'Loose notes', 'Broken properties.md'), '---\nstory: character\nhome: "[[Old Earth]]\naliases: [oops\n---\nText.\n'); // mistake: bad YAML

mkdirSync(join(root, '.obsidian'), { recursive: true });
writeFileSync(join(root, '.obsidian', 'community-plugins.json'), '["story-deck"]\n');
console.log('Wrote test-vault');
