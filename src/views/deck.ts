import { ItemView, Menu, SuggestModal, ViewStateResult, WorkspaceLeaf } from 'obsidian';
import { andList, listed, t } from '../i18n';
import type StoryDeckPlugin from '../main';
import { bookOfChange, booksOf, isDeadAt, stateAt } from '../model/state';
import { sortedBooks } from '../model/story';
import { Book, Character, JOKERS, SUITS, SUIT_WORD, Suit, ranks, showCard } from '../model/types';
import { assignCard, useCards } from '../notes';
import { DECK_VIEW, bookSelect, cardFace, momentSelect, redraw, renderBar, suitSymbol, useUndo } from './bar';
import { ChangeModal, CharacterModal, SimpleNoteModal } from './quick-add';

/** One book's 54 cards and who holds them at the chosen point in the story. */
export class DeckView extends ItemView {
	constructor(leaf: WorkspaceLeaf, private readonly plugin: StoryDeckPlugin) {
		super(leaf);
		this.icon = 'spade';
	}

	getViewType(): string {
		return DECK_VIEW;
	}

	getDisplayText(): string {
		return t('Story deck');
	}

	getState(): Record<string, unknown> {
		return { ...super.getState(), book: this.plugin.bookKey };
	}

	async setState(state: unknown, result: ViewStateResult): Promise<void> {
		this.plugin.restoreBook(state);
		await super.setState(state, result);
	}

	async onOpen(): Promise<void> {
		useUndo(this, this.plugin);
		this.contentEl.addClass('story-deck');
		for (const name of ['changed', 'focus', 'selected']) this.registerEvent(this.plugin.index.events.on(name, () => this.renderDeck()));
		this.renderDeck();
	}

	private renderDeck(): void {
		redraw(this.contentEl, () => this.drawDeck());
	}

	private drawDeck(): void {
		const { contentEl, plugin } = this;
		const filters = renderBar(plugin, this.leaf, contentEl, DECK_VIEW);
		const book = plugin.deckBook();
		if (!book) {
			const empty = contentEl.createDiv({ cls: 'story-deck-empty' });
			const books = sortedBooks(plugin.index.world);
			if (books.length === 0) {
				empty.createEl('p', { text: t('A book can have its own deck of 54 characters. Add a book first.') });
				empty.createEl('button', { text: t('Add a book'), cls: 'mod-cta' })
					.addEventListener('click', () => new SimpleNoteModal(plugin, 'book').open());
				return;
			}
			empty.createEl('p', { text: t('No book uses the deck of cards yet. Which one does?') });
			const choices = empty.createDiv({ cls: 'story-deck-chips' });
			for (const { name, path } of books) {
				choices.createEl('button', { text: name }).addEventListener('click', () => {
					void plugin.change(t('{book} now uses the deck of cards.', { book: name }), () => useCards(plugin, path));
				});
			}
			return;
		}
		bookSelect(plugin, filters, false);
		momentSelect(plugin, filters);

		const { world } = plugin.index;
		const { moment, momentEvent } = plugin;
		const held = new Map<string, Character[]>();
		const later = new Map<string, Character[]>();
		const uncarded: Character[] = [];
		const dead: Character[] = [];
		const unplaced: Character[] = [];
		const put = (map: Map<string, Character[]>, card: string, c: Character): void => {
			const list = map.get(card) ?? [];
			if (!list.includes(c)) map.set(card, [...list, c]);
		};
		for (const c of world.characters.values()) {
			if (!booksOf(world, c).has(book.path)) continue;
			if (isDeadAt(world, c, moment)) {
				dead.push(c);
				continue;
			}
			const { cards, applied, placed } = stateAt(world, c, moment);
			const card = cards.get(book.path);
			if (card) put(held, card, c);
			else uncarded.push(c);
			if (!placed) unplaced.push(c);
			for (const change of c.changes.slice(applied)) {
				if (change.card && change.card !== card && bookOfChange(world, c, change) === book.path) put(later, change.card, c);
			}
		}

		const { size: n } = held;
		const summary = momentEvent ? t('{n} of 54 cards held at {event}.', { n, event: momentEvent.name })
			: moment === 'end' ? t('{n} of 54 cards held at the end.', { n }) : t('{n} of 54 cards held at the start of the book.', { n });
		contentEl.createEl('p', { text: summary, cls: 'story-deck-muted' });
		if (unplaced.length > 0) {
			contentEl.createEl('p', {
				text: t('Showing starting cards for {names}, because the notes don\'t say how this moment lines up with their story.', { names: listed(unplaced.map((c) => c.name)) }),
				cls: 'story-deck-muted',
			});
		}

		const row = (cards: string[], suit: Suit | null): void => {
			const section = contentEl.createDiv({ cls: 'story-deck-suit' });
			const head = section.createDiv({ cls: 'story-deck-suit-head' });
			const custom = suit ? plugin.settings.suits[suit] : null;
			const name = head.createSpan({ cls: 'story-deck-suit-name' });
			if (suit) suitSymbol(name, suit);
			name.appendText(suit ? ` ${custom?.name || t(SUIT_WORD[suit])}` : t('Jokers'));
			if (custom?.meaning) head.createSpan({ text: custom.meaning, cls: 'story-deck-muted' });
			const slots = section.createDiv({ cls: 'story-deck-slots' });
			for (const card of cards) this.drawSlot(slots, book, card, held.get(card) ?? [], later.get(card) ?? []);
		};
		for (const suit of SUITS) row(ranks(plugin.settings.aceHigh).map((rank) => rank + suit), suit);
		row([...JOKERS], null);

		this.drawNames(t('No card yet: '), uncarded);
		this.drawNames(t('Dead by now: '), dead);
	}

	private drawNames(label: string, characters: Character[]): void {
		if (characters.length === 0) return;
		const section = this.contentEl.createDiv({ cls: 'story-deck-names' });
		section.createSpan({ text: label, cls: 'story-deck-muted' });
		for (const c of characters) {
			section.createEl('button', { text: c.name, attr: { 'data-key': `name-${c.path}` } })
				.addEventListener('click', (event) => this.plugin.showCharacter(c.path, event));
		}
	}

	private drawSlot(parent: HTMLElement, book: Book, card: string, holders: Character[], later: Character[]): void {
		const { plugin } = this;
		const names = andList(holders.map((c) => c.name));
		const laterNames = andList(later.map((c) => c.name));
		const state = holders.length > 1 ? 'is-clash' : holders.length === 1 ? 'is-held' : 'is-empty';
		const label = [`${showCard(card)}: ${names || t('empty, click to assign')}`, ...(laterNames ? [t('Later: {names}', { names: laterNames })] : [])].join('. ');
		const slot = parent.createEl('button', { cls: `story-deck-slot ${state}`, attr: { 'aria-label': label, 'data-key': `slot-${card}` } });
		slot.toggleClass('is-selected', holders.some((c) => c.path === plugin.selected));
		cardFace(slot.createDiv({ cls: 'story-deck-card' }), card);
		if (names) slot.createDiv({ text: names, cls: 'story-deck-name' });
		if (laterNames) slot.createDiv({ text: t('Later: {names}', { names: laterNames }), cls: 'story-deck-later' });
		slot.addEventListener('click', (event) => {
			const only = holders.length === 1 ? holders[0] : undefined;
			if (only) {
				plugin.showCharacter(only.path, event);
			} else if (holders.length > 1) {
				const menu = new Menu();
				for (const c of holders) menu.addItem((item) => item.setTitle(c.name).onClick(() => plugin.showCharacter(c.path, event)));
				menu.showAtMouseEvent(event);
			} else if (plugin.moment === 'start') {
				new AssignCardModal(plugin, book, card).open();
			} else {
				// Partway through the story, taking a card is a change. It only counts here if its event is in this book.
				const event = plugin.momentEvent;
				new ChangeModal(plugin, { card, event: event?.book?.path === book.path ? event.path : undefined }).open();
			}
		});
	}
}

type Choice = { character: Character } | { create: string };

/** Pick an existing character for an empty card, or type a new name. */
class AssignCardModal extends SuggestModal<Choice> {
	constructor(private readonly plugin: StoryDeckPlugin, private readonly book: Book, private readonly card: string) {
		super(plugin.app);
		this.setPlaceholder(t('Who holds {card} in {book}?', { card: showCard(card), book: book.name }));
		this.emptyStateText = t('Type a name to create a character.');
	}

	private cardHere(character: Character): string | null | undefined {
		return character.books.find((b) => b.book.path === this.book.path)?.card;
	}

	getSuggestions(query: string): Choice[] {
		const q = query.trim().toLowerCase();
		// Characters waiting for a card in this book, then those from other books, then those who would move.
		const order = (c: Character): number => {
			const card = this.cardHere(c);
			return card === null ? 0 : card === undefined ? 1 : 2;
		};
		const all = [...this.plugin.index.world.characters.values()];
		const found: Choice[] = all
			.filter((c) => [c.name, ...c.aliases].some((n) => n.toLowerCase().includes(q)))
			.sort((a, b) => order(a) - order(b) || (a.name < b.name ? -1 : 1))
			.map((character) => ({ character }));
		if (q && !all.some((c) => c.name.toLowerCase() === q)) found.push({ create: query.trim() });
		return found;
	}

	renderSuggestion(choice: Choice, el: HTMLElement): void {
		if ('create' in choice) {
			el.createDiv({ text: t('Create {name}', { name: choice.create }) });
			return;
		}
		const card = this.cardHere(choice.character);
		el.createDiv({ text: choice.character.name });
		const detail = card ? t('Moves from {card}', { card: showCard(card) }) : card === null ? t('In this book, no card yet') : t('Not in this book yet');
		el.createEl('small', { text: detail, cls: 'story-deck-muted' });
	}

	onChooseSuggestion(choice: Choice): void {
		if ('create' in choice) {
			new CharacterModal(this.plugin, { name: choice.create, bookPath: this.book.path, card: this.card }).open();
			return;
		}
		const { character } = choice;
		void this.plugin.change(t('{name} now holds {card}.', { name: character.name, card: showCard(this.card) }), () => assignCard(this.plugin, character, this.book.path, this.card));
	}
}
