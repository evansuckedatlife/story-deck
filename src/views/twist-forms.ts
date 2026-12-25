import { Setting } from 'obsidian';
import { t } from '../i18n';
import type StoryDeckPlugin from '../main';
import { headingNames } from '../model/format';
import { revealOf } from '../model/twists';
import { HINT_KINDS, HINT_NAME, Hint, HintKind, Twist, World } from '../model/types';
import { Placement, UserError, createNote, hintLine, saveHint } from '../notes';
import { FormModal, Read } from './form';

/** Where a hint is now, for filling in a form or moving it. */
export function placementOf(world: World, { at, chapter }: Hint): Placement {
	const path = at?.path ?? null;
	const inBook = path !== null && world.books.has(path);
	return { event: path && !inBook ? path : null, book: inBook ? path : null, chapter: inBook ? chapter : null };
}

/** Something readers will believe, and the truth. Its clues are added afterwards. */
export class TwistModal extends FormModal {
	private name!: Read<string>;
	private believed!: Read<string>;
	private truth!: Read<string>;
	private reveal!: Read<string>;
	private at!: Read<Placement>;

	constructor(plugin: StoryDeckPlugin, private readonly stay = false) {
		super(plugin, t('Add twist'));
	}

	protected build(): void {
		this.name = this.text(t('Name'), { hint: t('Who burned the harbour') });
		this.believed = this.area(t('Readers think'));
		this.truth = this.area(t('The truth'));
		new Setting(this.contentEl).setName(t('Reveal')).setHeading();
		this.reveal = this.area(t('How readers find out'));
		this.at = this.placeFields();
	}

	protected async save(): Promise<string | null> {
		const reveal = hintLine(this.plugin, this.reveal(), '', this.at());
		const parts = [
			['Readers think', this.believed()], ['Truth', this.truth()], ['Reveal', reveal && `- ${reveal}`], ['Clues', ''], ['False leads', ''], ['Guesses', ''],
		].map(([heading, text]) => `## ${headingNames(this.world.format, heading as string)[0]}\n${text && `${text}\n`}`);
		const file = await createNote(this.plugin, 'twist', this.name(), [], parts.join('\n'));
		return this.stay ? null : file.path;
	}
}

/** Adds a clue, false lead, guess or reveal, or edits one. */
export class HintModal extends FormModal {
	private twist!: Read<string | null>;
	private kind!: Read<HintKind>;
	private words!: Read<string>;
	private meaning!: Read<string>;
	private at!: Read<Placement>;

	constructor(plugin: StoryDeckPlugin, private readonly start: { twist?: Twist; hint?: Hint; kind?: HintKind; at?: Partial<Placement> } = {}) {
		const { twist, hint, kind } = start;
		const title = hint ? t('Edit {name}', { name: t(hint.kind) }) : kind ? t('Add {kind}', { kind: t(kind) }) : t('Add clue or false lead');
		super(plugin, twist ? `${title}: ${twist.name}` : title);
		this.editing = Boolean(hint?.text);
	}

	protected build(): void {
		const { twist, hint, kind, at } = this.start;
		this.twist = twist ? () => twist.path : this.note(t('Twist'), this.world.twists, 'twist', true);
		this.kind = this.choice(t('Kind'), Object.fromEntries(HINT_KINDS.map((k) => [k, t(HINT_NAME[k])])) as Record<HintKind, string>, hint?.kind ?? kind ?? HINT_KINDS[0]);
		this.words = this.area(t('What readers see'), { value: hint?.text, desc: t('For a guess, what they suspect by now.') });
		this.meaning = this.area(t('What it really means'), { value: hint?.meaning, desc: t('For a false lead, the innocent explanation. Not needed for a guess.') });
		this.at = this.placeFields(hint ? placementOf(this.world, hint) : at);
	}

	protected async save(): Promise<null> {
		const { hint } = this.start;
		const path = this.twist() as string;
		const kind = this.kind();
		const at = this.at();
		const words = this.words();
		if (!words && kind !== 'reveal') throw new UserError(kind === 'guess' ? t('Write what readers suspect.') : t('Write what readers see.'));
		if (!words && !at.event && !at.book) throw new UserError(t('Write how readers find out, or choose where.'));
		const twist = this.world.twists.get(path);
		const other = kind === 'reveal' && twist ? revealOf(twist) : undefined;
		if (other && other !== hint) throw new UserError(t('This twist already has a reveal. Click that one to edit it.'));
		await saveHint(this.plugin, path, kind, hintLine(this.plugin, words, this.meaning(), at), hint);
		return null;
	}
}
