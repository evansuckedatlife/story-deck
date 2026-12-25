import { Setting } from 'obsidian';
import { t } from '../i18n';
import type StoryDeckPlugin from '../main';
import { stateAt, usesCards } from '../model/state';
import { showDate } from '../model/story';
import { Book, StoryEvent, showCard } from '../model/types';
import { UserError, addChange, addToSection, createNote, linkTo, propertyLink, saveEvent } from '../notes';
import { FormModal, Read } from './form';

export class CharacterModal extends FormModal {
	private name!: Read<string>;
	private home!: Read<string | null>;
	private born!: Read<string>;
	private book!: Read<string | null>;
	private newCard!: Read<string | null>;
	private values!: Read<Partial<Record<string, number>>>;

	constructor(plugin: StoryDeckPlugin, private readonly start: { name?: string; bookPath?: string; card?: string } = {}) {
		super(plugin, t('Add character'));
	}

	protected build(): void {
		this.name = this.text(t('Name'), { value: this.start.name });
		this.home = this.dropdown(t('Home plane'), this.world.planes);
		this.born = this.text(t('Born'), { hint: t('1187 or 1187-10-02') });
		this.book = this.dropdown(t('Book'), this.world.books, this.start.bookPath);
		this.newCard = this.card(t('Card'), { value: this.start.card, hint: '9S, 10H, KC, Joker1' });
		this.values = this.stats();
	}

	protected async save(): Promise<string> {
		const card = this.newCard();
		const book = this.book();
		const stats = this.values();
		if (card && !usesCards(this.world, book)) throw new UserError(t('Choose a book that uses cards, or leave the card empty.'));
		if (card) {
			const holder = [...this.world.characters.values()].find((c) => c.books.some((b) => b.book.path === book && b.card === card));
			if (holder) throw new UserError(t('{name} already holds {card} in that book.', { name: holder.name, card: showCard(card) }));
		}
		const file = await createNote(this.plugin, 'character', this.name(), [
			['home', propertyLink(this.plugin, this.home())],
			['born', this.date(t('Born'), this.born())],
			['died', ''],
			...this.world.format.stats.map((stat): [string, string] => [stat, stats[stat] === undefined ? '' : String(stats[stat])]),
		], book ? `## Books\n- ${linkTo(this.plugin, book)}${card ? `: ${card}` : ''}\n` : '');
		return file.path;
	}
}

export class EventModal extends FormModal {
	private name!: Read<string>;
	private plane!: Read<string | null>;
	private when!: Read<string>;
	private place!: Read<string>;
	private book!: Read<string | null>;
	private chapter!: Read<string>;
	private characters!: Read<string[]>;
	private threads!: Read<string[]>;

	/** Started from the plot grid, it fills in where it was started and stays there after saving. With `event`, it edits that one. */
	constructor(plugin: StoryDeckPlugin, private readonly start: { book?: Book; chapter?: number | null; thread?: string; event?: StoryEvent } = {}) {
		super(plugin, start.event ? t('Edit {name}', { name: start.event.name }) : t('Add event'));
		this.editing = Boolean(start.event);
	}

	protected build(): void {
		const places = [...new Set([...this.world.events.values()].flatMap((e) => (e.place ? [e.place.text] : [])))].sort();
		const { event, thread } = this.start;
		const book = event ? event.book?.path : this.start.book?.path;
		const chapter = event ? event.chapter : this.start.chapter;
		const onlyPlane = this.start.book?.planes.length === 1 ? this.start.book.planes[0]?.path : null;
		const paths = (refs: { path: string | null }[] = []): string[] => refs.flatMap((ref) => ref.path ?? []);
		if (!event) this.name = this.text(t('Name'));
		this.plane = this.dropdown(t('Plane'), this.world.planes, event ? event.plane?.path ?? '' : onlyPlane ?? '');
		this.when = this.text(t('When'), { value: event?.when ? showDate(event.when) : '', hint: t('1187 or 1187-10-02'), desc: t('In that plane\'s own calendar.') });
		this.place = this.text(t('Place'), { value: event?.place?.text, suggest: () => places });
		this.book = this.dropdown(t('Book'), this.world.books, book ?? '');
		this.chapter = this.text(t('Chapter'), { value: chapter?.toString(), desc: t('Leave the book and chapter empty for backstory.') });
		this.characters = this.notes(t('Characters'), this.world.characters, 'character', paths(event?.characters));
		this.threads = this.notes(t('Plotlines'), this.world.threads, 'plotline', event ? paths(event.threads) : thread ? [thread] : []);
	}

	protected async save(): Promise<string | null> {
		const chapter = this.whole(t('Chapter'), this.chapter());
		if (this.start.event) {
			this.date(t('When'), this.when());
			await saveEvent(this.plugin, this.start.event, {
				plane: this.plane(), when: this.when(), place: this.place(), book: this.book(), chapter,
				characters: this.characters(), threads: this.threads(),
			});
			return null;
		}
		const list = (paths: string[]): string => (paths.length > 0 ? `[${paths.map((p) => propertyLink(this.plugin, p)).join(', ')}]` : '');
		const file = await createNote(this.plugin, 'event', this.name(), [
			['plane', propertyLink(this.plugin, this.plane())],
			['when', this.date(t('When'), this.when())],
			['place', this.place() && JSON.stringify(this.place())],
			['book', propertyLink(this.plugin, this.book())],
			['chapter', chapter?.toString() ?? ''],
			['characters', list(this.characters())],
			['threads', list(this.threads())],
		]);
		return this.start.book ? null : file.path;
	}
}

export class RelationshipModal extends FormModal {
	private who!: Read<string | null>;
	private label!: Read<string>;
	private other!: Read<string | null>;
	private from!: Read<string | null>;
	private until!: Read<string | null>;

	constructor(plugin: StoryDeckPlugin, private readonly startWith?: string) {
		super(plugin, t('Add relationship'));
	}

	protected build(): void {
		const pairs = `${this.plugin.settings.inverses}\n${this.plugin.settings.opposites}`.split(/[=\n]/).map((p) => p.trim()).filter(Boolean);
		const used = [...this.world.characters.values()].flatMap((c) => c.relationships.map((r) => r.label));
		const known = [...new Set([...used, ...pairs])].sort();
		this.who = this.note(t('Character'), this.world.characters, 'character', true, this.startWith);
		this.label = this.text(t('Is'), { hint: t('rival of'), suggest: () => known });
		this.other = this.note(t('Other character'), this.world.characters, 'character', true);
		this.from = this.note(t('From event'), this.world.events, 'event');
		this.until = this.note(t('Until event'), this.world.events, 'event');
	}

	protected async save(): Promise<null> {
		const who = this.who() as string;
		const other = this.other() as string;
		const label = this.label();
		if (!label || /[[\]]/.test(label)) throw new UserError(t('Describe the relationship in a few words, like "rival of".'));
		if (who === other) throw new UserError(t('Choose two different characters.'));
		const from = this.from();
		const until = this.until();
		const span = [from && `from ${linkTo(this.plugin, from)}`, until && `until ${linkTo(this.plugin, until)}`].filter(Boolean).join(', ');
		await addToSection(this.plugin, who, 'Relationships', `${label} ${linkTo(this.plugin, other)}${span ? ` (${span})` : ''}`);
		return null;
	}
}

export class ChangeModal extends FormModal {
	private who!: Read<string | null>;
	private event!: Read<string | null>;
	private values!: Read<Partial<Record<string, number>>>;
	private newCard!: Read<string | null>;
	private reason!: Read<string>;

	constructor(plugin: StoryDeckPlugin, private readonly start: { who?: string; event?: string; card?: string } = {}) {
		super(plugin, t('Add change to a character'));
	}

	protected build(): void {
		const { who, event, card } = this.start;
		const character = who ? this.world.characters.get(who) : undefined;
		const at = (event ? this.world.events.get(event) : undefined) ?? 'end';
		const now = character ? stateAt(this.world, character, at).stats : {};
		this.who = this.note(t('Character'), this.world.characters, 'character', true, who);
		this.event = this.note(t('Event'), this.world.events, 'event', true, event);
		const help = [t('Fill in only what changes, with the new values.'), character && t('Grey numbers are the values before this change.')];
		this.values = this.stats((stat) => now[stat]?.toString() ?? '', help.filter(Boolean).join(' '));
		this.newCard = this.card(t('New card'), { value: card, hint: 'KS' });
		this.reason = this.text(t('What happened'));
	}

	protected async save(): Promise<null> {
		const character = this.world.characters.get(this.who() as string);
		const event = this.world.events.get(this.event() as string);
		if (!character || !event) throw new UserError(t('That note is no longer there.'));
		const values = this.values();
		const card = this.newCard();
		const reason = this.reason();
		const parts = this.world.format.stats.filter((s) => values[s] !== undefined).map((s) => `${s} ${values[s]}`);
		if (card) parts.push(`card ${card}`);
		if (parts.length === 0 && !reason) throw new UserError(t('Fill in at least one new value or what happened.'));
		const item = `${linkTo(this.plugin, event.path)}: ${[parts.join(', '), reason && `(${reason})`].filter(Boolean).join(' ')}`;
		await addChange(this.plugin, character, event, item);
		return null;
	}
}

/** Planes, books and plotlines need little more than a name. */
export class SimpleNoteModal extends FormModal {
	private name!: Read<string>;
	private props: Read<[string, string][]> = () => [];

	constructor(plugin: StoryDeckPlugin, private readonly kind: 'plane' | 'book' | 'thread', private readonly stay = false) {
		super(plugin, { plane: t('Add plane'), book: t('Add book'), thread: t('Add plotline') }[kind]);
	}

	protected build(): void {
		this.name = this.text(t('Name'));
		if (this.kind === 'book') {
			const planes = this.notes(t('Planes'), this.world.planes, 'plane');
			const order = this.text(t('Order'), { hint: '1', desc: t('Its place among your books, in the order readers will read them.') });
			let cards = false;
			new Setting(this.contentEl).setName(t('Uses the deck of cards')).addToggle((toggle) => toggle.onChange((on) => (cards = on)));
			this.props = () => {
				const links = planes().map((p) => propertyLink(this.plugin, p)).join(', ');
				const place = this.whole(t('Order'), order())?.toString() ?? '';
				return [['planes', links && `[${links}]`], ['order', place], ...(cards ? [['cards', 'true'] as [string, string]] : [])];
			};
		} else if (this.kind === 'thread') {
			const opens = this.note(t('Opens at'), this.world.events, 'event');
			const resolves = this.note(t('Resolves at'), this.world.events, 'event');
			this.props = () => [['opens', propertyLink(this.plugin, opens())], ['resolves', propertyLink(this.plugin, resolves())]];
		}
	}

	protected async save(): Promise<string | null> {
		const file = await createNote(this.plugin, this.kind, this.name(), this.props());
		return this.kind === 'thread' && !this.stay ? file.path : null;
	}
}
