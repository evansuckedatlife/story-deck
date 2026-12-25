import cytoscape, { Core, ElementDefinition, StylesheetStyle } from 'cytoscape';
import { ItemView, ViewStateResult, WorkspaceLeaf } from 'obsidian';
import { count, t } from '../i18n';
import type StoryDeckPlugin from '../main';
import { Box, Point, buildGraph, packBoxes, settle } from '../model/story';
import { SUITS, SUIT_WORD, showCard } from '../model/types';
import { CONNECTIONS_VIEW, bookSelect, momentSelect, redraw, renderBar, suitSymbol, useUndo } from './bar';

/** Room for one character with their name underneath. */
const CELL: Box = { w: 130, h: 96 };

/** Who relates to whom at the chosen point in the story. */
export class ConnectionsView extends ItemView {
	private cy: Core | null = null;
	private barEl!: HTMLElement;
	private canvasEl!: HTMLElement;
	private legendEl!: HTMLElement;
	private planePath: string | null = null;
	/** The characters last arranged. Moving through the story keeps everyone in place. */
	private arranged = '';
	/** Until someone moves or zooms the map, it refits when the space changes. */
	private moved = false;

	constructor(leaf: WorkspaceLeaf, private readonly plugin: StoryDeckPlugin) {
		super(leaf);
		this.icon = 'network';
	}

	getViewType(): string {
		return CONNECTIONS_VIEW;
	}

	getDisplayText(): string {
		return t('Story connections');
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
		this.contentEl.addClasses(['story-deck', 'story-deck-map']);
		this.barEl = this.contentEl.createDiv();
		this.canvasEl = this.contentEl.createDiv({ cls: 'story-deck-canvas' });
		this.legendEl = this.contentEl.createDiv({ cls: 'story-deck-legend story-deck-muted' });
		this.cy = cytoscape({ container: this.canvasEl, minZoom: 0.05, maxZoom: 3, boxSelectionEnabled: false });
		this.cy.on('tap', 'node[kind = "character"]', (event) => this.plugin.showCharacter(event.target.id()));
		this.cy.on('dbltap', 'node[kind = "character"]', (event) => this.plugin.openNote(event.target.id()));
		this.cy.on('tap', (event) => {
			if (event.target === this.cy) this.plugin.select(null);
		});
		this.cy.on('dragpan scrollzoom pinchzoom', () => {
			this.moved = true;
		});
		for (const name of ['changed', 'focus']) this.registerEvent(this.plugin.index.events.on(name, () => this.drawMap()));
		this.registerEvent(this.plugin.index.events.on('selected', () => this.markSelected()));
		this.registerEvent(this.app.workspace.on('css-change', () => this.cy?.style(this.mapStyle())));
		this.drawMap();
	}

	async onClose(): Promise<void> {
		this.cy?.destroy();
		this.cy = null;
	}

	onResize(): void {
		if (!this.cy) return;
		const before = this.cy.width();
		this.cy.resize();
		// The first size arrives after the view opens, so arrange once there is room.
		if (before < 50 && this.cy.width() >= 50) this.arrange();
		else if (!this.moved) this.fitMap();
	}

	private drawMap(): void {
		const { plugin, cy } = this;
		if (!cy) return;
		const { world } = plugin.index;
		if (this.planePath && !world.planes.has(this.planePath)) this.planePath = null;

		redraw(this.barEl, () => {
			const filters = renderBar(plugin, this.leaf, this.barEl, CONNECTIONS_VIEW);
			bookSelect(plugin, filters, true);
			const plane = filters.createEl('select', { cls: 'dropdown', attr: { 'aria-label': t('Plane'), 'data-key': 'plane' } });
			plane.createEl('option', { text: t('All planes'), value: '' });
			for (const p of world.planes.values()) plane.createEl('option', { text: p.name, value: p.path });
			plane.value = this.planePath ?? '';
			plane.addEventListener('change', () => {
				this.planePath = plane.value || null;
				this.drawMap();
			});
			momentSelect(plugin, filters);
		});

		const graph = buildGraph(world, plugin.index.rules(), plugin.settings.aceHigh, {
			book: plugin.bookPath, plane: this.planePath, moment: plugin.moment,
		});
		const elements: ElementDefinition[] = [];
		const homes = new Map(graph.nodes.flatMap((n) => (n.home ? [[n.home.path, n.home.name] as const] : [])));
		for (const [path, name] of homes) elements.push({ group: 'nodes', data: { id: path, kind: 'plane', label: name } });
		for (const n of graph.nodes) {
			elements.push({
				group: 'nodes',
				data: {
					id: n.character.path, kind: 'character', parent: n.home?.path,
					label: `${n.card ? `${showCard(n.card)} ` : ''}${n.character.name}${n.dead ? ` ${t('(dead)')}` : ''}`,
					suit: n.suit ?? (n.card ? 'joker' : 'none'), size: n.card ? 22 + n.weight * 26 : 30,
				},
				classes: [n.crossesPlanes ? 'crosses' : '', n.severalBooks ? 'several' : '', n.dead ? 'dead' : ''].filter(Boolean).join(' '),
			});
		}
		graph.edges.forEach((e, i) => elements.push({
			group: 'edges',
			data: { id: `edge-${i}`, source: e.source, target: e.target, label: e.label },
			classes: [e.oneWay ? 'one-way' : '', e.certain ? '' : 'unsure'].filter(Boolean).join(' '),
		}));

		const places = new Map(cy.nodes('[kind = "character"]').map((n) => [n.id(), { ...n.position() }]));
		const cast = graph.nodes.map((n) => n.character.path).sort().join('\n');
		cy.batch(() => {
			cy.elements().remove();
			cy.add(elements);
		});
		cy.style(this.mapStyle());
		this.drawLegend(graph.nodes.length, graph.edges.length, graph.nodes.some((n) => n.card));
		cy.resize();
		if (cast === this.arranged) cy.nodes('[kind = "character"]').forEach((n) => void n.position(places.get(n.id()) ?? { x: 0, y: 0 }));
		else if (cy.width() >= 50) this.arrange();
		this.markSelected();
	}

	private arrange(): void {
		const { cy } = this;
		if (!cy) return;
		const people = cy.nodes('[kind = "character"]');
		this.arranged = people.map((n) => n.id()).sort().join('\n');
		if (people.length === 0) return;
		// Each plane is laid out alone, then the planes are set side by side so they never overlap.
		const groups = new Map<string, string[]>();
		people.forEach((n) => {
			const plane = (n.data('parent') as string | undefined) ?? '';
			groups.set(plane, [...(groups.get(plane) ?? []), n.id()]);
		});
		const laid = [...groups.values()].map((ids) => this.layOut(ids));
		const corners = packBoxes(laid.map((g) => g.box), { w: cy.width(), h: cy.height() }, 90);
		cy.batch(() => laid.forEach(({ places }, i) => {
			const corner = corners[i] as Point;
			for (const [id, at] of places) cy.getElementById(id).position({ x: corner.x + at.x, y: corner.y + at.y });
		}));
		this.moved = false;
		this.fitMap();
	}

	private fitMap(): void {
		const { cy } = this;
		if (!cy) return;
		cy.fit(undefined, 24);
		if (cy.zoom() > 1.3) {
			cy.zoom(1.3);
			cy.center();
		}
	}

	/** Places characters who are related by their relationships, and the rest in rows beside or below them. */
	private layOut(ids: string[]): { places: Map<string, Point>; box: Box } {
		const cy = this.cy as Core;
		const inside = new Set(ids);
		const links = cy.edges().map((e) => ({ source: e.data('source') as string, target: e.data('target') as string }))
			.filter(({ source, target }) => source !== target && inside.has(source) && inside.has(target));
		const linked = new Set(links.flatMap(({ source, target }) => [source, target]));
		const related = ids.filter((id) => linked.has(id));
		const places = new Map<string, Point>();
		let box: Box = { w: 0, h: 0 };
		if (related.length > 0) {
			// The same start each time, so the same story gives the same map.
			const start = (i: number): Point => {
				const angle = (2 * Math.PI * i) / related.length;
				return { x: 150 * Math.cos(angle), y: 150 * Math.sin(angle) };
			};
			const scratch = cytoscape({
				headless: true, styleEnabled: true,
				style: [{ selector: 'node', style: { width: 30, height: 30 } }],
				elements: [
					...related.map((id, i): ElementDefinition => ({ group: 'nodes', data: { id }, position: start(i) })),
					...links.map((data): ElementDefinition => ({ group: 'edges', data })),
				],
			});
			scratch.layout({
				name: 'cose', animate: false, randomize: false, fit: false,
				nodeRepulsion: () => 4000, idealEdgeLength: () => 40, componentSpacing: 20,
			}).run();
			const settled = settle(related.map((id) => scratch.getElementById(id).position()), CELL);
			scratch.destroy();
			const [xs, ys] = [settled.map((p) => p.x), settled.map((p) => p.y)];
			const corner = { x: Math.min(...xs) - CELL.w / 2, y: Math.min(...ys) - CELL.h / 2 };
			related.forEach((id, i) => places.set(id, { x: (xs[i] as number) - corner.x, y: (ys[i] as number) - corner.y }));
			box = { w: Math.max(...xs) + CELL.w / 2 - corner.x, h: Math.max(...ys) + CELL.h / 2 - corner.y };
		}
		const rest = ids.filter((id) => !places.has(id));
		if (rest.length === 0) return { places, box };
		const perRow = Math.ceil(Math.sqrt(rest.length));
		const rows = { w: perRow * CELL.w, h: Math.ceil(rest.length / perRow) * CELL.h };
		const corner = box.h > 0 ? packBoxes([box, rows], { w: cy.width(), h: cy.height() }, 0)[1] as Point : { x: 0, y: 0 };
		rest.forEach((id, i) => places.set(id, {
			x: corner.x + ((i % perRow) + 0.5) * CELL.w, y: corner.y + (Math.floor(i / perRow) + 0.5) * CELL.h,
		}));
		return { places, box: { w: Math.max(box.w, corner.x + rows.w), h: Math.max(box.h, corner.y + rows.h) } };
	}

	private markSelected(): void {
		const { cy, plugin } = this;
		if (!cy) return;
		cy.batch(() => {
			cy.elements().removeClass('faded chosen');
			const node = plugin.selected ? cy.getElementById(plugin.selected) : cy.collection();
			if (node.length === 0) return;
			node.addClass('chosen');
			cy.elements('edge, node[kind = "character"]').not(node.closedNeighborhood()).addClass('faded');
		});
	}

	private drawLegend(people: number, links: number, cards: boolean): void {
		const el = this.legendEl;
		el.empty();
		if (people === 0) {
			el.setText(t('No characters match these filters.'));
			return;
		}
		el.createSpan({ text: `${count(people, '{n} character', '{n} characters')}, ${count(links, '{n} relationship', '{n} relationships')}` });
		for (const suit of cards ? SUITS : []) {
			const item = el.createSpan();
			suitSymbol(item, suit);
			item.appendText(` ${this.plugin.settings.suits[suit].name || t(SUIT_WORD[suit])}`);
		}
		if (cards) el.createSpan({ text: t('Bigger: more important') });
		el.createSpan({ text: t('Solid ring: crosses planes') });
		el.createSpan({ text: t('Dotted ring: in several books') });
		el.createSpan({ text: t('Dashed line: unclear at this moment') });
		el.createEl('button', { text: t('Rearrange') }).addEventListener('click', () => this.arrange());
	}

	/** Cytoscape draws on a canvas, so theme colours have to be worked out first. */
	private mapStyle(): StylesheetStyle[] {
		const probe = this.contentEl.createDiv();
		const color = (name: string): string => {
			probe.style.color = `var(${name})`;
			return getComputedStyle(probe).color;
		};
		const text = color('--text-normal');
		const muted = color('--text-muted');
		const surface = color('--background-primary');
		const accent = color('--interactive-accent');
		const line = color('--text-faint');
		const suits = SUITS.map((s) => [s, color(`--story-deck-${s}`)] as const);
		probe.remove();
		const font = getComputedStyle(this.contentEl).fontFamily;
		return [
			{
				selector: 'node[kind = "character"]',
				style: {
					width: 'data(size)', height: 'data(size)', 'background-color': muted, label: 'data(label)', color: text,
					'font-family': font, 'font-size': 14, 'text-valign': 'bottom', 'text-margin-y': 4, 'text-wrap': 'wrap', 'text-max-width': '110px',
					'text-outline-color': surface, 'text-outline-width': 2, 'min-zoomed-font-size': 6,
				},
			},
			...suits.map(([s, c]): StylesheetStyle => ({ selector: `node[suit = "${s}"]`, style: { 'background-color': c } })),
			{ selector: 'node[suit = "joker"]', style: { 'background-color': surface, 'border-width': 3, 'border-color': muted } },
			{ selector: 'node[suit = "none"]', style: { 'background-color': surface, 'border-width': 1, 'border-color': muted } },
			{ selector: 'node.several', style: { 'outline-width': 2, 'outline-color': text, 'outline-offset': 3, 'outline-style': 'dotted' } },
			{ selector: 'node.crosses', style: { 'outline-width': 2, 'outline-color': text, 'outline-offset': 3, 'outline-style': 'solid' } },
			{ selector: 'node.dead', style: { opacity: 0.55 } },
			{
				selector: 'node[kind = "plane"]',
				style: {
					'background-opacity': 0.04, 'background-color': text, 'border-width': 1, 'border-color': line, shape: 'round-rectangle',
					label: 'data(label)', color: muted, 'font-family': font, 'font-size': 16, 'text-valign': 'top', 'text-margin-y': -6, padding: '24px',
				},
			},
			{
				selector: 'edge',
				style: {
					width: 1.5, 'line-color': line, 'curve-style': 'bezier', 'control-point-step-size': 100, label: 'data(label)', color: muted, 'font-family': font, 'font-size': 12,
					'text-background-color': surface, 'text-background-opacity': 0.9, 'text-background-padding': '2px', 'min-zoomed-font-size': 7,
				},
			},
			{ selector: 'edge.one-way', style: { 'target-arrow-shape': 'triangle', 'target-arrow-color': line, 'arrow-scale': 0.9 } },
			{ selector: 'edge.unsure', style: { 'line-style': 'dashed' } },
			{ selector: '.faded', style: { opacity: 0.18 } },
			{ selector: 'node.chosen', style: { 'border-width': 3, 'border-color': accent } },
		];
	}
}
