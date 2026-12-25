import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { beforeAll, expect, it } from 'vitest';
import { parse as parseYaml } from 'yaml';
import { runChecks } from '../src/model/checks';
import { buildWorld } from '../src/model/parse';
import { RawNote, World } from '../src/model/types';
import { DEFAULT_RULES } from '../src/model/defaults';

let world: World;

beforeAll(() => {
	execFileSync(process.execPath, ['scripts/make-test-vault.mjs']);
	const root = 'test-vault';
	const files = readdirSync(root, { recursive: true, encoding: 'utf8' })
		.map((f) => f.replace(/\\/g, '/')).filter((f) => f.endsWith('.md') && !f.startsWith('.obsidian') && f.includes('/'));
	const byName = new Map(files.map((f) => [(f.split('/').pop() as string).slice(0, -3), f]));
	const notes: RawNote[] = files.map((path) => {
		const content = readFileSync(join(root, path), 'utf8');
		const block = /^---\n([\s\S]*?)\n---/.exec(content);
		try {
			return { path, content, frontmatter: parseYaml(block?.[1] ?? '{}') as Record<string, unknown> };
		} catch {
			return { path, content, frontmatter: undefined };
		}
	});
	world = buildWorld(notes, (text) => byName.get(text) ?? null);
});

it('reads the whole vault', () => {
	expect([world.planes.size, world.books.size, world.characters.size]).toEqual([3, 3, 25]);
});

it('finds every deliberate mistake and nothing else', () => {
	const found = runChecks(world, DEFAULT_RULES).map((f) => `${f.severity} ${f.path.split('/')[1]?.slice(0, -3)}: ${f.message}`);
	const expected: [string, string][] = [
		['problem Coda', 'aura is 125, outside 1 to 100'],
		['problem Joss Renner', '"The Falcon" is also used by Aldric Vane'],
		['problem Nadia Volk', 'Mutiny happens before Station Reborn'],
		['problem Odile Marsh', 'contradict each other'],
		['problem Perrin Stone', 'Holds 9♠ in The Salt Crown at the same time as Garrick Stone'],
		['problem Rook', '[[Captain Nobody]]'],
		['problem Tinder', 'is a difference'],
		['problem The Coronation', 'King Osric is in this event but has already died'],
		['problem Broken properties', 'can\'t be read'],
		['gap Sister Wren', 'also written in Aldric Vane'],
		['problem Story Formulas', 'wisdom: There is no stat or formula called "luck"'],
		['problem The Forged Orders', 'This clue is in chapter 12 of Ninth Orbit, after the reveal in chapter 6'],
		['gap The Forged Orders', 'The truth isn\'t written down yet'],
		['gap The Forged Orders', 'No clue comes before the reveal'],
		['gap The Forged Orders', 'No false lead comes before the reveal'],
		['gap The Forged Orders', 'Not in a book yet: 1 clue'],
		['gap The Voice Behind the Door', '1 false lead has no real explanation yet'],
		['gap Ysolde', 'Missing stats: cha, aura'],
		['gap Ysolde', 'No card yet in The Salt Crown'],
		['gap The Siege', 'Mara Quill is at Salt Keep here and at Harbour in Harbour Fire'],
		['gap The Door Between', 'no resolving event'],
	];
	for (const [who, text] of expected) {
		expect(found.filter((f) => f.startsWith(`${who}:`) && f.includes(text)), `${who}: ${text}`).toHaveLength(1);
	}
	expect(found).toHaveLength(expected.length);
});
