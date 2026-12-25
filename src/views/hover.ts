/** One small card beside whatever the pointer rests on. */

const REST = 350;
/** Long enough to move the pointer from the item onto its card. */
const LEAVE = 150;
const GAP = 8;

let card: HTMLElement | null = null;
let timer = 0;
let shownFor: HTMLElement | null = null;
let stopWatching = (): void => undefined;

export function hideCard(): void {
	window.clearTimeout(timer);
	stopWatching();
	shownFor?.removeAttribute('aria-describedby');
	card?.remove();
	card = null;
	shownFor = null;
}

/**
 * Shows a card when the pointer rests on `target` or the keyboard reaches it.
 * It goes beside the target, or under it with `below`.
 */
export function hoverCard(target: HTMLElement, draw: (el: HTMLElement) => void, below = false): void {
	const soon = (): void => {
		if (shownFor === target) {
			window.clearTimeout(timer);
			return;
		}
		// Going from one item to the next shows the next card straight away.
		const wait = card ? 80 : REST;
		window.clearTimeout(timer);
		timer = window.setTimeout(() => show(target, draw, below), wait);
	};
	const later = (): void => {
		window.clearTimeout(timer);
		timer = window.setTimeout(hideCard, LEAVE);
	};
	target.addEventListener('pointerenter', (e) => {
		if (e.pointerType === 'mouse' && e.buttons === 0) soon();
	});
	target.addEventListener('pointerleave', later);
	target.addEventListener('focus', () => {
		if (target.matches(':focus-visible')) soon();
	});
	target.addEventListener('blur', later);
	for (const type of ['pointerdown', 'dragstart', 'contextmenu', 'click']) target.addEventListener(type, hideCard);
}

function show(target: HTMLElement, draw: (el: HTMLElement) => void, below: boolean): void {
	hideCard();
	if (!target.isConnected) return;
	const { doc, win } = target;
	const el = doc.body.createDiv({ cls: 'story-deck-hover', attr: { role: 'tooltip', id: 'story-deck-hover' } });
	draw(el);
	card = el;
	shownFor = target;
	target.setAttribute('aria-describedby', el.id);
	place(el, target.getBoundingClientRect(), { w: win.innerWidth, h: win.innerHeight }, below);

	el.addEventListener('pointerenter', () => window.clearTimeout(timer));
	el.addEventListener('pointerleave', () => {
		timer = window.setTimeout(hideCard, LEAVE);
	});
	const onKey = (e: KeyboardEvent): void => {
		if (e.key === 'Escape') hideCard();
	};
	const onScroll = (e: Event): void => {
		if (!el.contains(e.target as Node)) hideCard();
	};
	doc.addEventListener('keydown', onKey, true);
	doc.addEventListener('scroll', onScroll, true);
	stopWatching = () => {
		doc.removeEventListener('keydown', onKey, true);
		doc.removeEventListener('scroll', onScroll, true);
	};
}

function place(el: HTMLElement, at: DOMRect, room: { w: number; h: number }, below: boolean): void {
	const { width, height } = el.getBoundingClientRect();
	const keepIn = (value: number, size: number, most: number): number => Math.max(GAP, Math.min(value, most - size - GAP));
	const right = at.right + GAP + width <= room.w;
	const left = at.left - GAP - width >= 0;
	let x = keepIn(at.left, width, room.w);
	let y = at.bottom + GAP;
	if (!below && (right || left)) {
		x = right ? at.right + GAP : at.left - GAP - width;
		y = keepIn(at.top, height, room.h);
	} else if (y + height > room.h - GAP) {
		y = keepIn(at.top - GAP - height, height, room.h);
	}
	el.style.left = `${x}px`;
	el.style.top = `${y}px`;
}
