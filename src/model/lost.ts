/** Finds writing that was in a note before an import and isn't anywhere now. */

/** Words only, with a link as the text it shows, so new links and formatting don't count as a difference. */
function words(text: string): string {
	return text.replace(/\[\[(?:[^\]|]*\|)?([^\]]*)\]\]/g, '$1').toLowerCase()
		.replace(/\p{Script=Han}/gu, ' $& ').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

/** Chinese is counted by the character, at about two to a word. */
function lengthOf(tidy: string): number {
	return tidy.split(' ').reduce((sum, word) => sum + (/^\p{Script=Han}$/u.test(word) ? 0.5 : 1), 0);
}

export interface Vault {
	/** A note's words now, or undefined when it is gone. */
	of(path: string): string | undefined;
	everywhere: string;
}

export function vaultWords(notes: Iterable<{ path: string; content: string }>): Vault {
	const byPath = new Map([...notes].map(({ path, content }): [string, string] => [path, ` ${words(content)} `]));
	return { of: (path) => byPath.get(path), everywhere: [...byPath.values()].join('\n') };
}

/** Shorter lines are mostly names and labels, which an import changes. */
const ENOUGH = 4;

/** Whether any line is long enough to look for. */
export function hasSentences(text: string): boolean {
	return text.split(/\r?\n/).some((line) => lengthOf(words(line)) >= ENOUGH);
}

/** Lines of four words or more that aren't in the note or anywhere else. */
export function lostLines(path: string, original: string, vault: Vault): string[] {
	const here = vault.of(path) ?? '';
	const kept = (text: string): boolean => here.includes(` ${text} `) || vault.everywhere.includes(` ${text} `);
	return original.split(/\r?\n/).filter((line) => {
		const all = words(line);
		if (!all || lengthOf(all) < ENOUGH || kept(all)) return false;
		// A renamed label or property is fine when what comes after it is still there. A short value is common, so it has to be in the same note.
		const at = line.search(/[:：]/);
		const [label, value] = [words(line.slice(0, Math.max(at, 0))), words(line.slice(at + 1))];
		if (at < 0 || !value || lengthOf(label) >= ENOUGH) return true;
		return !(lengthOf(value) < ENOUGH ? here.includes(` ${value} `) : kept(value));
	});
}
