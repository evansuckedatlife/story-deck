import { ItemView, Scope, WorkspaceLeaf } from 'obsidian';
import { t } from '../i18n';
import type StoryDeckPlugin from '../main';
import { PlotColumn, lanes, showDate, sortedBooks } from '../model/story';
import { chapterName } from '../model/twists';
import { SUIT_SYMBOL, Suit, showCard, suitOf } from '../model/types';
import { hideCard } from './hover';
import { ImportModal } from './import';

export const TWISTS_VIEW = 'story-deck-twists';
export const PLOT_VIEW = 'story-deck-plot';
export const CONNECTIONS_VIEW = 'story-deck-connections';
export const STATS_VIEW = 'story-deck-stats';
export const DECK_VIEW = 'story-deck-deck';
export const CHARACTER_VIEW = 'story-deck-character';
export const CHECKS_VIEW = 'story-deck-checks';

export const TABS: [string, string][] = [
	[TWISTS_VIEW, 'Foreshadowing'], [PLOT_VIEW, 'Plot'], [CONNECTIONS_VIEW, 'Connections'], [STATS_VIEW, 'Stats'], [DECK_VIEW, 'Deck'],
];

export function isTyping(event: Event): boolean {
	return event.target instanceof HTMLElement && event.target.matches('input, textarea, select, [contenteditable]');
}

/** Lets Ctrl+Z (Cmd+Z on a Mac) take back a change while one of the plugin's views is in use. */
export function useUndo(view: ItemView, plugin: StoryDeckPlugin): Scope {
	const scope = new Scope(view.app.scope);
	scope.register(['Mod'], 'z', (event) => {
		if (isTyping(event)) return undefined;
		void plugin.undo();
		return false;
	});
	view.scope = scope;
	return scope;
}

const MOST_TO_MOVE = 400;

/** Where each card is now. Empty when the person has asked for less motion. */
function placesOf(el: HTMLElement): Map<string, { card: HTMLElement; at: DOMRect }> {
	const cards = Array.from(el.querySelectorAll<HTMLElement>('.story-deck-event[data-key]'));
	if (cards.length > MOST_TO_MOVE || el.win.matchMedia('(prefers-reduced-motion: reduce)').matches) return new Map();
	return new Map(cards.map((card) => [card.dataset.key as string, { card, at: card.getBoundingClientRect() }]));
}

/** Slides cards from where they were, and points out one that is new. */
function glide(el: HTMLElement, before: ReturnType<typeof placesOf>): void {
	if (before.size === 0) return;
	const { innerWidth, innerHeight } = el.win;
	const seen = (r: DOMRect): boolean => r.right > 0 && r.bottom > 0 && r.left < innerWidth && r.top < innerHeight;
	const fresh: HTMLElement[] = [];
	for (const [key, { card, at }] of placesOf(el)) {
		const old = before.get(key)?.at;
		if (!old) {
			fresh.push(card);
			continue;
		}
		const [x, y] = [old.left - at.left, old.top - at.top];
		if (Math.abs(x) + Math.abs(y) < 2 || (!seen(old) && !seen(at))) continue;
		card.animate([{ transform: `translate(${x}px, ${y}px)` }, { transform: 'none' }], { duration: 220, easing: 'ease-out' });
	}
	if (fresh.length <= 2) for (const card of fresh) card.addClass('is-new');
}

/** Redraws an element without losing the scroll position or keyboard focus. */
export function redraw(el: HTMLElement, draw: () => void): void {
	hideCard();
	const before = placesOf(el);
	const { scrollTop, scrollLeft } = el;
	const inner = el.querySelector('.story-deck-scroll');
	const [left, top] = [inner?.scrollLeft ?? 0, inner?.scrollTop ?? 0];
	const active = el.doc.activeElement;
	const key = active instanceof HTMLElement && el.contains(active) ? active.dataset.key : undefined;
	el.empty();
	draw();
	const first = el.querySelector<HTMLElement>('.story-deck-grid thead td:first-child');
	if (first) el.setCssProps({ '--story-deck-first': `${first.offsetWidth}px`, '--story-deck-head': `${first.closest('thead')?.offsetHeight ?? 0}px` });
	el.scrollTop = scrollTop;
	el.scrollLeft = scrollLeft;
	el.querySelector('.story-deck-scroll')?.scrollTo(left, top);
	if (key) el.querySelector<HTMLElement>(`[data-key="${CSS.escape(key)}"]`)?.focus({ preventScroll: true });
	glide(el, before);
}

/** The row every main view starts with. Returns the space for that view's own filters. */
export function renderBar(plugin: StoryDeckPlugin, leaf: WorkspaceLeaf, parent: HTMLElement, current: string): HTMLElement {
	const bar = parent.createDiv({ cls: 'story-deck-bar' });
	const left = bar.createDiv({ cls: 'story-deck-group' });
	const tabs = left.createDiv({ cls: 'story-deck-tabs' });
	for (const [type, label] of TABS) {
		const tab = tabs.createEl('button', { text: t(label), attr: { 'aria-pressed': String(type === current), 'data-key': `tab-${type}` } });
		tab.toggleClass('is-active', type === current);
		tab.addEventListener('click', () => {
			if (type !== current) void leaf.setViewState({ type, active: true });
		});
	}
	const filters = left.createDiv({ cls: 'story-deck-group' });

	const right = bar.createDiv({ cls: 'story-deck-group' });
	const problems = plugin.index.findings.filter((f) => f.severity === 'problem').length;
	const checks = right.createEl('button', { text: problems > 0 ? t('Checks: {n} to fix', { n: problems }) : t('Checks'), attr: { 'data-key': 'checks' } });
	checks.toggleClass('is-problem', problems > 0);
	checks.addEventListener('click', () => void plugin.openChecks());
	const add = right.createEl('button', { text: t('Add'), cls: 'mod-cta', attr: { 'data-key': 'add' } });
	add.addEventListener('click', (event) => plugin.showAddMenu(event));

	// The first thing to do in a vault that already has notes.
	const { read, unread } = plugin.index.counts();
	if (read === 0 && unread.size > 0) {
		const row = parent.createDiv({ cls: 'story-deck-group story-deck-import' });
		row.createSpan({ text: t('Story Deck doesn\'t read any of your notes yet.') });
		row.createEl('button', { text: t('Import this vault'), cls: 'mod-cta', attr: { 'data-key': 'import' } }).addEventListener('click', () => new ImportModal(plugin).open());
	}
	return filters;
}

export function select(parent: HTMLElement, label: string, key: string): HTMLSelectElement {
	return parent.createEl('select', { cls: 'dropdown', attr: { 'aria-label': label, 'data-key': key } });
}

/** Chooses the book for every view. Without `all`, it is for the deck and lists only books that use cards. */
export function bookSelect(plugin: StoryDeckPlugin, parent: HTMLElement, all: boolean): void {
	const el = select(parent, t('Book'), 'book');
	if (all) el.createEl('option', { text: t('All books'), value: '' });
	for (const book of sortedBooks(plugin.index.world)) if (all || book.cards) el.createEl('option', { text: book.name, value: book.path });
	el.value = (all ? plugin.bookPath : plugin.deckBook()?.path) ?? '';
	el.addEventListener('change', () => plugin.setBook(el.value || null));
}

/** A table with chapters across the top. `lead` names the columns before them. */
export function chapterTable(parent: HTMLElement, columns: PlotColumn[], showBooks: boolean, lead: string[]): HTMLElement {
	const table = parent.createDiv({ cls: 'story-deck-scroll' }).createEl('table', { cls: 'story-deck-grid' });
	const head = table.createEl('thead');
	if (showBooks) {
		const row = head.createEl('tr');
		for (let i = 0; i < lead.length; i++) row.createEl('td');
		for (const book of new Set(columns.map((c) => c.book))) {
			row.createEl('th', { attr: { colspan: String(columns.filter((c) => c.book === book).length), scope: 'colgroup' } }).createSpan({ text: book.name, cls: 'story-deck-stay' });
		}
	}
	const row = head.createEl('tr');
	for (const text of lead) row.createEl(text ? 'th' : 'td', { text });
	for (const { chapter } of columns) row.createEl('th', { text: chapterName(chapter), attr: { scope: 'col' } });
	return table.createEl('tbody');
}

/** Chooses the point in the story that the deck, map, stats and character panel show. */
export function momentSelect(plugin: StoryDeckPlugin, parent: HTMLElement): void {
	const el = select(parent, t('Point in the story'), 'moment');
	el.createEl('option', { text: t('At the start'), value: 'start' });
	for (const { plane, events } of lanes(plugin.index.world)) {
		if (!plane) continue;
		const group = el.createEl('optgroup', { attr: { label: plane.name } });
		for (const event of events) {
			group.createEl('option', { text: event.when ? `${event.name} (${showDate(event.when)})` : event.name, value: event.path });
		}
	}
	el.createEl('option', { text: t('At the end'), value: 'end' });
	el.value = plugin.momentEvent?.path ?? (plugin.moment as string);
	el.addEventListener('change', () => plugin.setMoment(el.value));
}

export function suitSymbol(parent: HTMLElement, suit: Suit): void {
	parent.createSpan({ text: SUIT_SYMBOL[suit], cls: `story-deck-symbol is-${suit}` });
}

/** J♠, with only the symbol in the suit's colour. */
export function cardFace(parent: HTMLElement, card: string): void {
	const suit = suitOf(card);
	parent.appendText(suit ? card.slice(0, -1) : showCard(card));
	if (suit) suitSymbol(parent, suit);
}
