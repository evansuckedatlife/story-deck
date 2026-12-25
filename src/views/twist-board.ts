import { t } from '../i18n';
import { PlotColumn } from '../model/story';
import { ReadingPlace, TwistRow, chapterName, compareReading, plainText, readingPlace, revealOf, showPlace } from '../model/twists';
import { Hint, World } from '../model/types';

/** What the board asks the view to do. */
export interface BoardActions {
	card(parent: HTMLElement, hint: Hint): HTMLElement;
	/** Lets a card be dropped here. A null column means "not in a book yet". */
	acceptDrop(el: HTMLElement, column: PlotColumn | null): void;
	/** Lets a card be dropped here, then asks which chapter it goes in. */
	acceptAnywhere(el: HTMLElement): void;
	add(at?: PlotColumn): void;
	placeReveal(reveal?: Hint): void;
	openTwist(event: MouseEvent): void;
}

/** The chapters where something happens in this twist, in reading order. */
export function stopsOf({ cells }: TwistRow, columns: PlotColumn[]): { column: PlotColumn; hints: Hint[] }[] {
	return columns.flatMap((column, i) => (cells[i]?.length ? [{ column, hints: cells[i] as Hint[] }] : []));
}

/** The next or last chapter to stop at, going through a twist as a reader does. */
export function step(stops: { column: PlotColumn }[], from: ReadingPlace | null, way: 1 | -1): PlotColumn | undefined {
	const places = stops.map(({ column }) => column).filter((column) => column.chapter !== null);
	if (!from) return places[0];
	const onward = places.filter((place) => compareReading(place, from) === way);
	return way === 1 ? onward[0] : onward.pop();
}

/**
 * One twist from left to right as readers meet it. Each chapter's evidence is
 * stacked, and joined to what readers guess from it, up to the reveal.
 */
export function drawBoard(parent: HTMLElement, world: World, row: TwistRow, columns: PlotColumn[], upTo: ReadingPlace | null, actions: BoardActions): void {
	const { twist } = row;
	const stops = stopsOf(row, columns);
	const grid = parent.createDiv({ cls: 'story-deck-scroll story-deck-board' }).createDiv({ cls: 'story-deck-board-grid' });
	const at = (cls: string, line: number, column: number, span = 1): HTMLElement => {
		const el = grid.createDiv({ cls });
		el.style.gridRow = String(line);
		el.style.gridColumn = `${column} / span ${span}`;
		return el;
	};
	const join = (el: HTMLElement): void => void el.createDiv({ cls: 'story-deck-join' });

	const start = at('story-deck-stop', 3, 1);
	start.createEl('button', { text: twist.name, cls: 'story-deck-event story-deck-board-start' }).addEventListener('click', (e) => actions.openTwist(e));

	stops.forEach(({ column, hints }, i) => {
		const { book, chapter } = column;
		if (stops[i - 1]?.column.book !== book) {
			at('story-deck-board-book', 1, i + 2, stops.filter((stop) => stop.column.book === book).length).createSpan({ text: book.name, cls: 'story-deck-stay' });
		}
		const ahead = upTo !== null && (compareReading(column, upTo) ?? 0) > 0;
		const reached = upTo !== null && compareReading(column, upTo) === 0;
		const place = (cls: string, line: number): HTMLElement => {
			const el = at(cls, line, i + 2);
			el.toggleClass('is-ahead', ahead);
			el.toggleClass('story-deck-reached', reached);
			return el;
		};
		place('story-deck-board-chapter', 2).setText(chapterName(chapter));

		const stop = place('story-deck-stop', 3);
		actions.acceptDrop(stop, column);
		const evidence = hints.filter(({ kind }) => kind === 'clue' || kind === 'false lead');
		if (evidence.length > 0) {
			join(stop);
			const stack = stop.createDiv({ cls: 'story-deck-stack' });
			stack.toggleClass('is-many', evidence.length > 1);
			for (const hint of evidence) actions.card(stack.createDiv({ cls: 'story-deck-branch' }), hint);
		}
		for (const hint of hints.filter((h) => !evidence.includes(h))) {
			join(stop);
			const card = actions.card(stop, hint);
			if (hint.kind === 'reveal' && twist.truth) card.createDiv({ text: t('Truth: {truth}', { truth: plainText(twist.truth) }), cls: 'story-deck-board-truth' });
		}
		place('story-deck-board-add', 4)
			.createEl('button', { text: '+', cls: 'story-deck-plus', attr: { 'aria-label': t('Add in {place}', { place: showPlace(column) }) } })
			.addEventListener('click', () => actions.add(column));
	});

	const end = at('story-deck-stop', 3, stops.length + 2);
	const reveal = revealOf(twist);
	if (!reveal || !readingPlace(world, reveal)) {
		join(end);
		end.createEl('button', { cls: 'story-deck-event story-deck-board-blank', text: reveal ? t('Choose where the reveal goes') : t('Add the reveal') })
			.addEventListener('click', () => actions.placeReveal(reveal));
	}
	join(end);
	const another = end.createEl('button', { cls: 'story-deck-event story-deck-board-blank', text: t('Another chapter') });
	another.addEventListener('click', () => actions.add());
	actions.acceptAnywhere(another);

	parent.createEl('h6', { text: t('Not in a book yet') });
	const drawer = parent.createDiv({ cls: 'story-deck-lane story-deck-drawer' });
	actions.acceptDrop(drawer, null);
	for (const hint of row.loose) actions.card(drawer, hint);
	if (row.loose.length === 0) drawer.createSpan({ text: t('Drag a card here to take it out of the book for now.'), cls: 'story-deck-muted' });
}
