import { ItemView, Menu, Notice, ViewStateResult, WorkspaceLeaf } from 'obsidian';
import { andList, count, t } from '../i18n';
import type StoryDeckPlugin from '../main';
import { PlotColumn, sortedBooks } from '../model/story';
import { TwistRow, chapterName, compareReading, plainText, readerSees, readingPlace, showPlace, twistGrid } from '../model/twists';
import { HINT_NAME, Hint, Twist } from '../model/types';
import { hintLine, removeHint, saveHint } from '../notes';
import { TWISTS_VIEW, bookSelect, chapterTable, isTyping, redraw, renderBar, select, useUndo } from './bar';
import { eventCard } from './event-card';
import { hoverCard } from './hover';
import { drawBoard, step, stopsOf } from './twist-board';
import { HintModal, TwistModal, placementOf } from './twist-forms';

interface Carried {
	twist: Twist;
	hint: Hint;
	chip?: HTMLElement;
}

function keyOf({ book, chapter }: PlotColumn): string {
	return `${book.path}\n${chapter}`;
}

/** What readers are led to think, and where each clue, false lead and reveal falls across the books. */
export class TwistsView extends ItemView {
	private carried: Carried | null = null;
	/** The chapter readers have got to. Empty shows the whole story. */
	private readTo = '';
	/** Twists whose chapters are filled in. A long series has thousands of cells, so the others wait until they are scrolled near. */
	private readonly filled = new Set<string>();
	private nearby: IntersectionObserver | null = null;

	constructor(leaf: WorkspaceLeaf, private readonly plugin: StoryDeckPlugin) {
		super(leaf);
		this.icon = 'drama';
	}

	getViewType(): string {
		return TWISTS_VIEW;
	}

	getDisplayText(): string {
		return t('Story foreshadowing');
	}

	getState(): Record<string, unknown> {
		return { ...super.getState(), book: this.plugin.bookKey, twist: this.plugin.twistKey };
	}

	async setState(state: unknown, result: ViewStateResult): Promise<void> {
		this.plugin.restoreBook(state);
		await super.setState(state, result);
	}

	async onOpen(): Promise<void> {
		const scope = useUndo(this, this.plugin);
		for (const [key, way] of [['ArrowLeft', 'step-back'], ['ArrowRight', 'step-next']] as const) {
			scope.register([], key, (event) => {
				const button = isTyping(event) ? null : this.contentEl.querySelector<HTMLButtonElement>(`[data-key="${way}"]`);
				button?.click();
				return button ? false : undefined;
			});
		}
		this.contentEl.addClasses(['story-deck', 'story-deck-plot', 'story-deck-twists']);
		this.registerEvent(this.plugin.index.events.on('changed', () => this.renderTwists()));
		this.registerEvent(this.plugin.index.events.on('book', () => {
			this.filled.clear();
			this.renderTwists();
			this.contentEl.querySelector('.story-deck-scroll')?.scrollTo(0, 0);
		}));
		this.register(() => this.nearby?.disconnect());
		this.renderTwists();
	}

	private renderTwists(): void {
		// Rows below the visible part can wait again. Those above stay filled, so the scroll position holds.
		const box = this.contentEl.querySelector('.story-deck-scroll');
		for (const row of Array.from(box?.querySelectorAll<HTMLElement>('tr[data-twist]') ?? [])) {
			if (box && row.offsetTop > box.scrollTop + box.clientHeight) this.filled.delete(row.dataset.twist as string);
		}
		redraw(this.contentEl, () => this.drawTwists());
	}

	private drawTwists(): void {
		const { contentEl, plugin } = this;
		const { world } = plugin.index;
		const filters = renderBar(plugin, this.leaf, contentEl, TWISTS_VIEW);
		const chosen = world.twists.get(plugin.twistKey ?? '');
		if (world.twists.size > 0) this.twistSelect(filters, chosen);
		if (chosen) {
			this.drawChosen(filters, chosen);
			return;
		}
		bookSelect(plugin, filters, true);

		const books = sortedBooks(world).filter((b) => !plugin.bookPath || b.path === plugin.bookPath);
		if (books.length === 0) {
			contentEl.createEl('p', { text: t('Add a book first. Its chapters become the columns here.'), cls: 'story-deck-muted' });
			return;
		}
		if (world.twists.size === 0) {
			const empty = contentEl.createDiv({ cls: 'story-deck-empty' });
			empty.createEl('p', { text: t('A twist is something readers are led to think, and the truth behind it. Add one, then place its clues and false leads in your chapters.') });
			empty.createEl('button', { text: t('Add a twist'), cls: 'mod-cta' }).addEventListener('click', () => new TwistModal(plugin, true).open());
			return;
		}

		const { columns, rows } = twistGrid(world, books);
		const upTo = this.readerSelect(filters, columns, books.length > 1);
		contentEl.createEl('p', { text: t('Click a clue to edit it, or drag it to another chapter. Choose how far readers have got to see what they think by then.'), cls: 'story-deck-muted' });
		const body = chapterTable(contentEl, columns, books.length > 1, ['', t('Not in a book yet')]);
		const waiting = new Map<Element, () => void>();
		this.nearby?.disconnect();
		this.nearby = new IntersectionObserver((entries, observer) => {
			for (const { isIntersecting, target } of entries) {
				if (!isIntersecting) continue;
				observer.unobserve(target);
				waiting.get(target)?.();
			}
		}, { root: body.closest('.story-deck-scroll'), rootMargin: '400px 0px' });
		rows.forEach((row, index) => {
			const el = body.createEl('tr', { attr: { 'data-twist': row.twist.path } });
			this.drawTwist(el, row, upTo);
			const fill = (): void => {
				this.filled.add(row.twist.path);
				this.drawCell(el, row.twist, null, row.loose, false);
				columns.forEach((column, i) => {
					const ahead = upTo !== null && (compareReading(column, upTo) ?? 0) > 0;
					this.drawCell(el, row.twist, column, row.cells[i] as Hint[], ahead).toggleClass('story-deck-reached', column === upTo);
				});
			};
			if (index < 6 || this.filled.has(row.twist.path)) {
				fill();
				return;
			}
			const blank = el.createEl('td', { attr: { colspan: String(columns.length + 1) } });
			waiting.set(el, () => {
				blank.remove();
				fill();
			});
			this.nearby?.observe(el);
		});
		contentEl.createEl('button', { text: t('Add twist'), attr: { 'data-key': 'add-twist' } })
			.addEventListener('click', () => new TwistModal(plugin, true).open());
	}

	/** Chooses between the table of all twists and the board of one. */
	private twistSelect(parent: HTMLElement, chosen: Twist | undefined): void {
		const el = select(parent, t('Twist'), 'twist');
		el.createEl('option', { text: t('All twists'), value: '' });
		const twists = [...this.plugin.index.world.twists.values()].sort((a, b) => (a.name < b.name ? -1 : 1));
		for (const { name, path } of twists) el.createEl('option', { text: name, value: path });
		el.value = chosen?.path ?? '';
		el.addEventListener('change', () => this.plugin.setTwist(el.value || null));
	}

	/** The board of one twist, with buttons that go through it a chapter at a time. */
	private drawChosen(filters: HTMLElement, twist: Twist): void {
		const { contentEl, plugin } = this;
		const { world } = plugin.index;
		const { columns, rows } = twistGrid(world, sortedBooks(world));
		const row = rows.find((r) => r.twist === twist) as TwistRow;
		const upTo = this.readerSelect(filters, columns, true);
		const stops = stopsOf(row, columns);
		const button = (key: string, text: string, to: PlotColumn | undefined): void => {
			const el = filters.createEl('button', { text, attr: { 'data-key': key } });
			el.disabled = !to;
			el.addEventListener('click', () => to && this.goTo(to));
		};
		if (upTo) button('step-back', t('Back'), step(stops, upTo, -1));
		button('step-next', upTo ? t('Next') : t('Step through'), step(stops, upTo, 1));

		const summary = contentEl.createDiv({ cls: 'story-deck-board-summary', attr: { 'aria-live': 'polite' } });
		if (upTo) summary.createDiv({ text: t('By the end of {place}', { place: showPlace(upTo) }), cls: 'story-deck-muted' });
		this.describe(summary, twist, upTo);
		drawBoard(contentEl, world, row, columns, upTo, {
			card: (parent, hint) => this.drawHint(parent, twist, hint, true),
			acceptDrop: (el, column) => this.acceptDrop(el, twist, (carried) => {
				if (this.moveHint(carried, column) && !column && carried.chip) el.append(carried.chip);
			}),
			acceptAnywhere: (el) => this.acceptDrop(el, twist, (carried) => new HintModal(plugin, carried).open()),
			add: (at) => new HintModal(plugin, { twist, at: { book: at?.book.path, chapter: at?.chapter } }).open(),
			placeReveal: (hint) => new HintModal(plugin, { twist, hint, kind: 'reveal' }).open(),
			openTwist: (e) => plugin.openNote(twist.path, e),
		});
	}

	/** Shows the story as it stands for readers at the end of this chapter. */
	private goTo(column: PlotColumn): void {
		this.readTo = keyOf(column);
		this.renderTwists();
		const calm = this.contentEl.win.matchMedia('(prefers-reduced-motion: reduce)').matches;
		if (!calm) this.contentEl.querySelector('.story-deck-board')?.addClass('is-stepping');
		this.contentEl.querySelector('.story-deck-reached')?.scrollIntoView({ block: 'nearest', inline: 'center', behavior: calm ? 'auto' : 'smooth' });
	}

	/** Chooses the chapter readers have got to, and returns it. */
	private readerSelect(parent: HTMLElement, columns: PlotColumn[], showBooks: boolean): PlotColumn | null {
		const el = select(parent, t('How far readers have got'), 'reader');
		el.createEl('option', { text: t('Whole story'), value: '' });
		const chapters = columns.filter((column) => column.chapter !== null);
		for (const column of chapters) {
			el.createEl('option', { text: t('Read to {place}', { place: showBooks ? showPlace(column) : chapterName(column.chapter) }), value: keyOf(column) });
		}
		const chosen = chapters.find((column) => keyOf(column) === this.readTo);
		el.value = chosen ? this.readTo : '';
		el.addEventListener('change', () => {
			this.readTo = el.value;
			this.renderTwists();
			this.contentEl.querySelector('.story-deck-reached')?.scrollIntoView({ block: 'nearest', inline: 'center' });
		});
		return chosen ?? null;
	}

	/** The twist itself, or what readers make of it by the chosen chapter. */
	private drawTwist(row: HTMLElement, { twist, elsewhere }: TwistRow, upTo: PlotColumn | null): void {
		const head = row.createEl('th', { attr: { scope: 'row' } });
		head.createEl('button', { text: twist.name, cls: 'story-deck-link' }).addEventListener('click', (e) => this.plugin.openNote(twist.path, e));
		this.describe(head, twist, upTo);
		if (elsewhere > 0) head.createDiv({ text: t('{n} more in other books', { n: elsewhere }), cls: 'story-deck-muted' });
		head.createEl('button', { text: t('Open board'), attr: { 'aria-label': t('Open the board for {name}', { name: twist.name }), 'data-key': `board-${twist.path}` } })
			.addEventListener('click', () => this.plugin.setTwist(twist.path));
	}

	/** What readers think and the truth, or what they make of it by the chosen chapter. */
	private describe(head: HTMLElement, twist: Twist, upTo: PlotColumn | null): void {
		const line = (label: string, text: string): void => {
			const el = head.createDiv();
			el.createSpan({ text: t('{label}: ', { label }), cls: 'story-deck-muted' });
			el.appendText(plainText(text) || t('not written yet'));
		};
		const seen = upTo && readerSees(this.plugin.index.world, twist, upTo);
		if (!seen) {
			line(t('Readers think'), twist.believed);
			line(t('Truth'), twist.truth);
		} else if (seen.knows) {
			line(t('Readers know'), twist.truth);
		} else if (seen.guess || seen.falseLeads > 0) {
			line(t('Readers think'), seen.guess || twist.believed);
			const shown = [...(seen.falseLeads ? [count(seen.falseLeads, '{n} false lead', '{n} false leads')] : []), ...(seen.clues ? [count(seen.clues, '{n} clue', '{n} clues')] : [])];
			if (shown.length > 0) head.createDiv({ text: t('After {hints}', { hints: andList(shown) }), cls: 'story-deck-muted' });
		} else {
			const text = seen.clues > 0 ? count(seen.clues, 'Readers have seen {n} clue and no false leads.', 'Readers have seen {n} clues and no false leads.') : t('Readers have seen nothing of this yet.');
			head.createDiv({ text, cls: 'story-deck-muted' });
		}
	}

	/** One chapter, or the place for hints that aren't in a book yet when `column` is null. */
	private drawCell(row: HTMLElement, twist: Twist, column: PlotColumn | null, hints: Hint[], ahead: boolean): HTMLElement {
		const cell = row.createEl('td');
		cell.toggleClass('is-ahead', ahead);
		for (const hint of hints) this.drawHint(cell, twist, hint);
		const where = column ? showPlace(column) : t('Not in a book yet');
		const add = cell.createEl('button', { text: '+', cls: 'story-deck-plus', attr: { 'aria-label': t('Add to {name}: {place}', { name: twist.name, place: where }) } });
		add.addEventListener('click', () => new HintModal(this.plugin, { twist, at: { book: column?.book.path, chapter: column?.chapter } }).open());

		this.acceptDrop(cell, twist, (carried) => {
			if (this.moveHint(carried, column) && carried.chip) cell.insertBefore(carried.chip, add);
		});
		return cell;
	}

	/** Lets one of this twist's cards be dropped here. Cards from other twists are refused. */
	private acceptDrop(el: HTMLElement, twist: Twist, onDrop: (carried: Carried) => void): void {
		el.addEventListener('dragover', (e) => {
			if (this.carried?.twist !== twist) return;
			e.preventDefault();
			el.addClass('is-target');
		});
		el.addEventListener('dragleave', () => el.removeClass('is-target'));
		el.addEventListener('drop', (e) => {
			e.preventDefault();
			el.removeClass('is-target');
			const { carried } = this;
			this.carried = null;
			if (carried?.twist === twist) onDrop(carried);
		});
	}

	private drawHint(cell: HTMLElement, twist: Twist, hint: Hint, onBoard = false): HTMLElement {
		const chip = cell.createEl('button', {
			cls: `story-deck-event is-${hint.kind.replace(' ', '-')}`, attr: { draggable: 'true', 'data-key': [twist.path, hint.kind, hint.text, hint.meaning].join('|') },
		});
		const event = hint.at?.path ? this.plugin.index.world.events.get(hint.at.path) : undefined;
		chip.createDiv({ text: event ? t('{kind}, at {event}', { kind: t(HINT_NAME[hint.kind]), event: event.name }) : t(HINT_NAME[hint.kind]), cls: 'story-deck-hint-kind' });
		if (hint.text) chip.createDiv({ text: plainText(hint.text) });
		if (hint.meaning) chip.createDiv({ text: t('Really: {meaning}', { meaning: plainText(hint.meaning) }), cls: 'story-deck-muted' });
		if (event) hoverCard(chip, eventCard(this.plugin, event), onBoard);
		chip.addEventListener('click', () => new HintModal(this.plugin, { twist, hint }).open());
		chip.addEventListener('contextmenu', (e) => {
			e.preventDefault();
			this.showHintMenu(e, { twist, hint });
		});
		chip.addEventListener('dragstart', (e) => {
			this.carried = { twist, hint, chip };
			e.dataTransfer?.setData('text/plain', plainText(hint.text));
			if (e.dataTransfer) e.dataTransfer.effectAllowed = 'move';
		});
		chip.addEventListener('dragend', () => {
			this.carried = null;
		});
		return chip;
	}

	private showHintMenu(at: MouseEvent, carried: Carried): void {
		const { twist, hint } = carried;
		const { world } = this.plugin.index;
		const event = placementOf(world, hint).event;
		const menu = new Menu();
		const add = (title: string, icon: string, run: () => void): void => {
			menu.addItem((item) => item.setTitle(title).setIcon(icon).onClick(run));
		};
		add(t('Edit'), 'pencil', () => new HintModal(this.plugin, carried).open());
		add(t('Open the twist\'s note'), 'file-text', () => this.plugin.openNote(twist.path));
		if (event) add(t('Open the event\'s note'), 'calendar', () => this.plugin.openNote(event));
		if (readingPlace(world, hint)) add(t('Take out of the book for now'), 'archive', () => this.moveHint(carried, null));
		add(t('Delete this {kind}', { kind: t(hint.kind) }), 'trash-2', () => void this.plugin.change(
			t('Deleted a {kind} from {name}.', { kind: t(hint.kind), name: twist.name }), () => removeHint(this.plugin, twist.path, hint),
		));
		menu.showAtMouseEvent(at);
	}

	/** Returns whether it is moving. */
	private moveHint({ twist, hint }: Carried, column: PlotColumn | null): boolean {
		const { plugin } = this;
		const { world } = plugin.index;
		const now = readingPlace(world, hint);
		if (column ? now?.book.path === column.book.path && now.chapter === column.chapter : !now) return false;
		const { event } = placementOf(world, hint);
		const item = hintLine(plugin, hint.text, hint.meaning, { event: null, book: column?.book.path ?? null, chapter: column?.chapter ?? null });
		if (!item) {
			new Notice(t('Write how readers find out first, so there is something to keep.'));
			return false;
		}
		const kind = t(HINT_NAME[hint.kind]);
		const moved = column ? t('{kind} moved to {place}.', { kind, place: showPlace(column) }) : t('{kind} taken out of the book.', { kind });
		const untied = event ? ` ${t('It is no longer tied to {event}.', { event: world.events.get(event)?.name ?? hint.at?.text ?? '' })}` : '';
		void plugin.change(moved + untied, () => saveHint(plugin, twist.path, hint.kind, item, hint));
		return true;
	}
}
