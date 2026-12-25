import { ItemView, Menu, ViewStateResult, WorkspaceLeaf } from 'obsidian';
import { t } from '../i18n';
import type StoryDeckPlugin from '../main';
import { usesCards } from '../model/state';
import { PlotColumn, lanes, plotGrid, showDate, sortedBooks } from '../model/story';
import { withoutChapter } from '../model/text';
import { chapterName, showPlace } from '../model/twists';
import { StoryEvent, Thread } from '../model/types';
import { moveEvent, setThreadEvent } from '../notes';
import { CONNECTIONS_VIEW, DECK_VIEW, PLOT_VIEW, bookSelect, chapterTable, redraw, renderBar, useUndo } from './bar';
import { eventCard } from './event-card';
import { hoverCard } from './hover';
import { EventModal, SimpleNoteModal } from './quick-add';

interface Carried {
	event: StoryEvent;
	/** The row it was picked up from. */
	from: Thread | null;
	chip: HTMLElement;
}

/** Plotlines against chapters, or every event in date order. */
export class PlotView extends ItemView {
	private byDate = false;
	private carried: Carried | null = null;

	constructor(leaf: WorkspaceLeaf, private readonly plugin: StoryDeckPlugin) {
		super(leaf);
		this.icon = 'table';
	}

	getViewType(): string {
		return PLOT_VIEW;
	}

	getDisplayText(): string {
		return t('Story plot');
	}

	getState(): Record<string, unknown> {
		return { ...super.getState(), book: this.plugin.bookKey, byDate: this.byDate };
	}

	async setState(state: unknown, result: ViewStateResult): Promise<void> {
		this.plugin.restoreBook(state);
		this.byDate = (state as { byDate?: unknown } | null)?.byDate === true;
		await super.setState(state, result);
		this.renderPlot();
	}

	async onOpen(): Promise<void> {
		useUndo(this, this.plugin);
		this.contentEl.addClasses(['story-deck', 'story-deck-plot']);
		for (const name of ['changed', 'book']) this.registerEvent(this.plugin.index.events.on(name, () => this.renderPlot()));
		this.renderPlot();
	}

	private renderPlot(): void {
		redraw(this.contentEl, () => this.drawPlot());
	}

	private drawPlot(): void {
		const { contentEl, plugin } = this;
		const { world } = plugin.index;
		const filters = renderBar(plugin, this.leaf, contentEl, PLOT_VIEW);
		bookSelect(plugin, filters, true);
		const layout = filters.createEl('select', { cls: 'dropdown', attr: { 'aria-label': t('Arrange by'), 'data-key': 'layout' } });
		layout.createEl('option', { text: t('By chapter'), value: 'chapter' });
		layout.createEl('option', { text: t('By date'), value: 'date' });
		layout.value = this.byDate ? 'date' : 'chapter';
		layout.addEventListener('change', () => {
			this.byDate = layout.value === 'date';
			void this.app.workspace.requestSaveLayout();
			this.renderPlot();
		});

		const books = sortedBooks(world).filter((b) => !plugin.bookPath || b.path === plugin.bookPath);
		if (books.length === 0) {
			contentEl.createEl('p', { text: t('Add a book first. Its chapters become the columns here.'), cls: 'story-deck-muted' });
			return;
		}
		if (this.byDate) {
			this.drawLanes();
			return;
		}
		contentEl.createEl('p', { text: t('Drag an event to another chapter or plotline. Right-click it for more.'), cls: 'story-deck-muted' });
		this.drawGrid(books.length > 1, plotGrid(world, books));
		contentEl.createEl('button', { text: t('Add plotline'), attr: { 'data-key': 'add-plotline' } })
			.addEventListener('click', () => new SimpleNoteModal(plugin, 'thread', true).open());
	}

	private drawGrid(showBooks: boolean, { columns, rows }: ReturnType<typeof plotGrid>): void {
		const body = chapterTable(this.contentEl, columns, showBooks, ['']);
		for (const { thread, cells } of rows) {
			const row = body.createEl('tr');
			const name = row.createEl('th', { attr: { scope: 'row' } });
			if (thread) {
				name.createEl('button', { text: thread.name, cls: 'story-deck-link' }).addEventListener('click', (e) => this.plugin.openNote(thread.path, e));
				name.createDiv({ text: thread.resolves ? t('Resolved') : t('Not resolved yet'), cls: 'story-deck-muted' });
			} else {
				name.createSpan({ text: t('No plotline'), cls: 'story-deck-muted' });
			}
			cells.forEach((events, i) => this.drawCell(row, thread, columns[i] as PlotColumn, events));
		}
	}

	private drawCell(row: HTMLElement, thread: Thread | null, column: PlotColumn, events: StoryEvent[]): void {
		const cell = row.createEl('td');
		for (const event of events) this.drawEvent(cell, event, thread, true);
		const where = `${thread ? thread.name : t('No plotline')}, ${chapterName(column.chapter)}`;
		const add = cell.createEl('button', { text: '+', cls: 'story-deck-plus', attr: { 'aria-label': t('Add event: {place}', { place: where }) } });
		add.addEventListener('click', () => {
			new EventModal(this.plugin, { book: column.book, chapter: column.chapter, thread: thread?.path }).open();
		});

		cell.addEventListener('dragover', (e) => {
			if (!this.carried) return;
			e.preventDefault();
			cell.addClass('is-target');
		});
		cell.addEventListener('dragleave', () => cell.removeClass('is-target'));
		cell.addEventListener('drop', (e) => {
			e.preventDefault();
			cell.removeClass('is-target');
			const { carried } = this;
			this.carried = null;
			if (!carried) return;
			const { event, from, chip } = carried;
			if (event.book?.path === column.book.path && event.chapter === column.chapter && from === thread) return;
			// Put it there straight away. The notes catch up a moment later.
			cell.insertBefore(chip, add);
			const { name } = event;
			const done = from === thread ? t('Moved {name} to {place}.', { name, place: showPlace(column) })
				: thread ? t('Moved {name} to {place}.', { name, place: thread.name }) : t('Took {name} out of {plotline}.', { name, plotline: from?.name ?? '' });
			void this.plugin.change(done, () => moveEvent(this.plugin, event, {
				bookPath: column.book.path, chapter: column.chapter, from: from?.path ?? null, to: thread?.path ?? null,
			}));
		});
	}

	private drawEvent(parent: HTMLElement, event: StoryEvent, thread: Thread | null, draggable: boolean): void {
		const chip = parent.createEl('button', { cls: 'story-deck-event', attr: { draggable: String(draggable), 'data-key': `${thread?.path ?? ''}|${event.path}` } });
		chip.createDiv({ text: withoutChapter(event.name) });
		const roles = [thread?.opens?.path === event.path && t('Opens'), thread?.resolves?.path === event.path && t('Resolves')].filter(Boolean);
		const about = [event.when && showDate(event.when), !draggable && event.book?.text, !draggable && event.chapter !== null && chapterName(event.chapter), ...roles]
			.filter(Boolean).join(' · ');
		if (about) chip.createDiv({ text: about, cls: 'story-deck-muted' });
		hoverCard(chip, eventCard(this.plugin, event));
		chip.addEventListener('click', (e) => this.plugin.openNote(event.path, e));
		chip.addEventListener('contextmenu', (e) => {
			e.preventDefault();
			this.showEventMenu(e, event, thread);
		});
		if (!draggable) return;
		chip.addEventListener('dragstart', (e) => {
			this.carried = { event, from: thread, chip };
			e.dataTransfer?.setData('text/plain', event.name);
			if (e.dataTransfer) e.dataTransfer.effectAllowed = 'move';
		});
		chip.addEventListener('dragend', () => {
			this.carried = null;
		});
	}

	private showEventMenu(at: MouseEvent, event: StoryEvent, thread: Thread | null): void {
		const menu = new Menu();
		const add = (title: string, icon: string, run: () => void): void => {
			menu.addItem((item) => item.setTitle(title).setIcon(icon).onClick(run));
		};
		add(t('Edit'), 'pencil', () => new EventModal(this.plugin, { event }).open());
		add(t('Open note'), 'file-text', () => this.plugin.openNote(event.path));
		const show = (type: string): void => {
			if (event.book?.path) this.plugin.setBook(event.book.path);
			this.plugin.setMoment(event.path);
			void this.plugin.openMain(type);
		};
		add(t('Show the connections at this point'), 'network', () => show(CONNECTIONS_VIEW));
		if (usesCards(this.plugin.index.world, event.book?.path)) add(t('Show the deck at this point'), 'spade', () => show(DECK_VIEW));
		if (thread) {
			const names = { plotline: thread.name, event: event.name };
			const set = (key: 'opens' | 'resolves', done: string): void => void this.plugin.change(done, () => setThreadEvent(this.plugin, thread, key, event));
			add(t('{plotline} opens here', names), 'play', () => set('opens', t('{plotline} now opens at {event}.', names)));
			add(t('{plotline} resolves here', names), 'check', () => set('resolves', t('{plotline} now resolves at {event}.', names)));
		}
		menu.showAtMouseEvent(at);
	}

	private drawLanes(): void {
		const { contentEl, plugin } = this;
		const { world } = plugin.index;
		const events = [...world.events.values()].filter((e) => !plugin.bookPath || e.book?.path === plugin.bookPath);
		if (events.length === 0) {
			contentEl.createEl('p', { text: t('No events here yet.'), cls: 'story-deck-muted' });
			return;
		}
		contentEl.createEl('p', { text: t('Each plane keeps its own calendar, so dates in different rows don\'t line up.'), cls: 'story-deck-muted' });
		for (const { plane, events: list } of lanes(world, events)) {
			contentEl.createEl('h6', { text: plane?.name ?? t('No plane yet') });
			const lane = contentEl.createDiv({ cls: 'story-deck-lane' });
			for (const event of list) this.drawEvent(lane, event, null, false);
		}
	}
}
