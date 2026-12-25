import { ItemView, Keymap, WorkspaceLeaf } from 'obsidian';
import { listed, t } from '../i18n';
import type StoryDeckPlugin from '../main';
import { showChange } from '../model/details';
import { Formula, Result, calculate, showResult } from '../model/formulas';
import { CharacterState, booksOf, stateAt } from '../model/state';
import { RelationshipView, relationshipsOf, showDate } from '../model/story';
import { Character, suitOf } from '../model/types';
import { CHARACTER_VIEW, cardFace, momentSelect, redraw, useUndo } from './bar';
import { eventCard } from './event-card';
import { hoverCard } from './hover';
import { ChangeModal, RelationshipModal } from './quick-add';

/** Everything about one character at the chosen point in the story. */
export class CharacterView extends ItemView {
	constructor(leaf: WorkspaceLeaf, private readonly plugin: StoryDeckPlugin) {
		super(leaf);
		this.icon = 'user';
	}

	getViewType(): string {
		return CHARACTER_VIEW;
	}

	getDisplayText(): string {
		return t('Story character');
	}

	async onOpen(): Promise<void> {
		useUndo(this, this.plugin);
		this.contentEl.addClass('story-deck-panel');
		for (const name of ['changed', 'focus', 'selected']) this.registerEvent(this.plugin.index.events.on(name, () => this.renderPanel()));
		this.renderPanel();
	}

	private renderPanel(): void {
		redraw(this.contentEl, () => this.drawPanel());
	}

	private drawPanel(): void {
		const { contentEl, plugin } = this;
		const character = plugin.selected ? plugin.index.world.characters.get(plugin.selected) : undefined;
		if (!character) {
			contentEl.createEl('p', { text: t('Click a character in the deck or the connections map, or open their note.'), cls: 'story-deck-muted' });
			return;
		}
		const { world } = plugin.index;
		const state = stateAt(world, character, plugin.moment);

		const head = contentEl.createDiv({ cls: 'story-deck-panel-head' });
		head.createEl('h4', { text: character.name });
		const home = character.home?.path ? world.planes.get(character.home.path)?.name : undefined;
		const life = [character.born && t('born {date}', { date: showDate(character.born) }), character.died && t('died {date}', { date: showDate(character.died) })];
		const about = [listed(character.aliases), home, ...life].filter(Boolean).join(' · ');
		if (about) head.createDiv({ text: about, cls: 'story-deck-muted' });

		const actions = contentEl.createDiv({ cls: 'story-deck-group' });
		const action = (text: string, run: (event: MouseEvent) => void): void => {
			actions.createEl('button', { text, attr: { 'data-key': text } }).addEventListener('click', run);
		};
		action(t('Open note'), (event) => plugin.openNote(character.path, event));
		action(t('Add change'), () => new ChangeModal(plugin, { who: character.path, event: plugin.momentEvent?.path }).open());
		action(t('Add relationship'), () => new RelationshipModal(plugin, character.path).open());

		const when = contentEl.createDiv({ cls: 'story-deck-moment' });
		momentSelect(plugin, when);
		if (!state.placed) {
			when.createDiv({ text: t('The notes don\'t say how this moment lines up with this character\'s story, so these are their starting values.'), cls: 'story-deck-muted' });
		}

		this.drawCards(character, state);
		this.drawStats(character, state);
		this.drawFormulas(character, state);
		this.drawRelationships(relationshipsOf(world, plugin.index.rules(), character, plugin.moment));
		this.drawChanges(character, state);
	}

	private heading(text: string): void {
		this.contentEl.createEl('h6', { text });
	}

	private drawCards(character: Character, state: CharacterState): void {
		const { index, settings } = this.plugin;
		const books = [...booksOf(index.world, character)].flatMap((path) => index.world.books.get(path) ?? []);
		if (books.length === 0) return;
		const list = this.contentEl.createDiv({ cls: 'story-deck-rows' });
		for (const book of books) {
			const row = list.createDiv({ cls: 'story-deck-row' });
			row.createSpan({ text: book.name });
			if (!book.cards) continue;
			const card = state.cards.get(book.path);
			if (!card) {
				row.createSpan({ text: t('No card yet'), cls: 'story-deck-muted' });
				continue;
			}
			const value = row.createSpan();
			cardFace(value, card);
			const suit = suitOf(card);
			const house = suit && settings.suits[suit].name;
			if (house) value.createSpan({ text: ` ${house}`, cls: 'story-deck-muted' });
		}
	}

	/** One scale for all six, with a tick where the character started. */
	private drawStats(character: Character, state: CharacterState): void {
		const { statMin, statMax } = this.plugin.settings;
		const base = Math.min(0, statMin);
		const place = (value: number): string => `${Math.max(0, Math.min(100, ((value - base) / (statMax - base)) * 100))}%`;
		this.heading(t('Stats'));
		const list = this.contentEl.createDiv({ cls: 'story-deck-meters' });
		for (const stat of this.plugin.index.world.format.stats) {
			const value = state.stats[stat];
			const start = character.stats[stat];
			list.createSpan({ text: stat });
			const track = list.createDiv({ cls: 'story-deck-track', attr: { 'aria-hidden': 'true' } });
			const numbers = list.createSpan({ cls: 'story-deck-number' });
			if (value === undefined) {
				numbers.createSpan({ text: t('not set'), cls: 'story-deck-muted' });
				continue;
			}
			track.createDiv({ cls: 'story-deck-fill' }).style.width = place(value);
			numbers.createSpan({ text: String(value) });
			if (start !== undefined && start !== value) {
				track.createDiv({ cls: 'story-deck-tick' }).style.left = place(start);
				numbers.createSpan({ text: ` ${t('was {n}', { n: start })}`, cls: 'story-deck-muted' });
			}
		}
	}

	/** Stats worked out from the formulas, once the character has any stats. */
	private drawFormulas(character: Character, state: CharacterState): void {
		const { formulas, format } = this.plugin.index.world;
		if (formulas.size === 0 || Object.keys(state.stats).length === 0) return;
		this.heading(t('From formulas'));
		const list = this.contentEl.createDiv({ cls: 'story-deck-rows' });
		const before = calculate(formulas, character.stats, format.stats);
		for (const [key, result] of calculate(formulas, state.stats, format.stats)) {
			const { name, text } = formulas.get(key) as Formula;
			const row = list.createDiv({ cls: 'story-deck-row', attr: { 'aria-label': `${name} = ${text}` } });
			row.createSpan({ text: name });
			const value = row.createSpan({ cls: 'story-deck-number' });
			const [now, start] = [showResult(result), showResult(before.get(key))];
			value.createSpan({ text: now, cls: 'value' in result ? '' : 'story-deck-muted' });
			if ('value' in result && start !== now && 'value' in (before.get(key) as Result)) value.createSpan({ text: ` ${t('was {n}', { n: start })}`, cls: 'story-deck-muted' });
		}
	}

	private drawRelationships(views: RelationshipView[]): void {
		if (views.length === 0) return;
		this.heading(t('Relationships'));
		const list = this.contentEl.createDiv({ cls: 'story-deck-rows' });
		for (const view of views) {
			const row = list.createDiv({ cls: 'story-deck-relationship' });
			row.toggleClass('story-deck-muted', view.time === 'past' || view.time === 'later');
			const name = (): void => {
				const button = row.createEl('button', { text: view.other.name, cls: 'story-deck-link' });
				button.addEventListener('click', (event) => this.plugin.showCharacter(view.other.path, event));
			};
			if (view.reversed) name();
			row.appendText(view.reversed ? t(' {label} them', { label: view.label }) : `${view.label} `);
			if (!view.reversed) name();
			const from = view.from ? t('from {event}', { event: view.from.text }) : '';
			const until = view.until ? t('until {event}', { event: view.until.text }) : '';
			const notes = {
				now: until, past: view.until ? t('ended at {event}', { event: view.until.text }) : '', later: from, unknown: listed([from, until].filter(Boolean)),
			}[view.time];
			if (notes) row.createSpan({ text: ` (${notes})`, cls: 'story-deck-muted' });
		}
	}

	private drawChanges(character: Character, state: CharacterState): void {
		if (character.changes.length === 0) return;
		this.heading(t('Changes'));
		const list = this.contentEl.createDiv({ cls: 'story-deck-rows' });
		const { momentEvent, index } = this.plugin;
		character.changes.forEach((change, i) => {
			const event = change.event.path ? index.world.events.get(change.event.path) : undefined;
			const row = list.createEl('button', { cls: 'story-deck-change', attr: { 'data-key': `change-${i}` } });
			row.toggleClass('is-later', i >= state.applied);
			row.toggleClass('is-current', Boolean(event && momentEvent?.path === event.path));
			row.createDiv({ text: change.event.text, cls: 'story-deck-change-name' });
			const text = showChange(index.world, change);
			if (text) row.createDiv({ text });
			if (event) hoverCard(row, eventCard(this.plugin, event));
			row.addEventListener('click', (click) => {
				if (!event) return;
				if (Keymap.isModEvent(click)) this.plugin.openNote(event.path, click);
				else this.plugin.setMoment(event.path);
			});
		});
	}
}
