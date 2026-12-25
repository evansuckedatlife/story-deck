import { Rules } from './types';

/** Each line of these settings is a pair, written "one = other". */
export const DEFAULT_INVERSES = [
	'parent of = child of', 'father of = child of', 'mother of = child of', 'mentor of = student of',
	'ruler of = subject of', 'master of = servant of', 'killer of = killed by',
	// The same from both sides.
	'sibling of = sibling of', 'cousin of = cousin of', 'married to = married to', 'rival of = rival of',
	'ally of = ally of', 'friend of = friend of', 'enemy of = enemy of',
	'朋友 = 朋友', '盟友 = 盟友', '对手 = 对手', '敌人 = 敌人', '配偶 = 配偶', '兄弟姐妹 = 兄弟姐妹',
].join('\n');

export const DEFAULT_OPPOSITES = ['ally of = enemy of', 'friend of = enemy of', '盟友 = 敌人', '朋友 = 敌人'].join('\n');

export function parsePairs(text: string): [string, string][] {
	return text.split(/\r?\n/).flatMap((line): [string, string][] => {
		const [a, b, ...rest] = line.split('=').map((part) => part.trim().toLowerCase());
		return a && b && rest.length === 0 ? [[a, b]] : [];
	});
}

export const DEFAULT_RULES: Rules = {
	statMin: 1,
	statMax: 100,
	inverses: parsePairs(DEFAULT_INVERSES),
	opposites: parsePairs(DEFAULT_OPPOSITES),
};
