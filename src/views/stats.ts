import { ItemView, ViewStateResult, WorkspaceLeaf } from 'obsidian';
import { t } from '../i18n';
import type StoryDeckPlugin from '../main';
import { Formula, Formulas, Result, calculate, formulaLine, formulaProblem, readFormula, showResult, tidyName } from '../model/formulas';
import { booksOf, isDeadAt, stateAt } from '../model/state';
import { Character, Stats } from '../model/types';
import { UserError, saveError, saveFormula } from '../notes';
import { STATS_VIEW, bookSelect, momentSelect, redraw, renderBar, select, useUndo } from './bar';
import { FormModal, Read } from './form';

interface Row {
	character: Character;
	stats: Stats;
	results: Map<string, Result>;
}

/** The formulas, a row for trying numbers, and every character's stats at the chosen point in the story. */
export class StatsView extends ItemView {
	/** "name", a stat, or a formula's lower-case name. */
	private sortBy = 'name';
	private reversed = false;
	private trial: Stats = {};

	constructor(leaf: WorkspaceLeaf, private readonly plugin: StoryDeckPlugin) {
		super(leaf);
		this.icon = 'calculator';
	}

	getViewType(): string {
		return STATS_VIEW;
	}

	getDisplayText(): string {
		return t('Story stats');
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
		this.contentEl.addClasses(['story-deck', 'story-deck-plot']);
		for (const name of ['changed', 'focus']) this.registerEvent(this.plugin.index.events.on(name, () => this.renderStats()));
		this.renderStats();
	}

	private renderStats(): void {
		redraw(this.contentEl, () => this.drawStats());
	}

	private drawStats(): void {
		const { contentEl, plugin } = this;
		const { world } = plugin.index;
		const filters = renderBar(plugin, this.leaf, contentEl, STATS_VIEW);
		bookSelect(plugin, filters, true);
		momentSelect(plugin, filters);
		this.drawFormulas(world.formulas);

		const rows = [...world.characters.values()]
			.filter((c) => !plugin.bookPath || booksOf(world, c).has(plugin.bookPath))
			.map((character): Row => {
				const { stats } = stateAt(world, character, plugin.moment);
				return { character, stats, results: calculate(world.formulas, stats, world.format.stats) };
			})
			.filter(({ stats }) => Object.keys(stats).length > 0);
		this.sort(rows);
		this.drawTable(rows, world.formulas);
	}

	private drawFormulas(formulas: Formulas): void {
		const { contentEl, plugin } = this;
		contentEl.createEl('h6', { text: t('Formulas') });
		if (formulas.size === 0) {
			contentEl.createEl('p', { text: t('A formula makes a new stat out of the others, like war = avg(str, dex, int, aura).'), cls: 'story-deck-muted' });
		}
		const list = contentEl.createDiv({ cls: 'story-deck-rows' });
		for (const [key, formula] of formulas) {
			const row = list.createDiv();
			row.createEl('button', { text: formula.name, cls: 'story-deck-link', attr: { 'aria-label': t('Edit {name}', { name: formula.name }), 'data-key': `formula-${key}` } })
				.addEventListener('click', () => new FormulaModal(plugin, formula).open());
			row.appendText(` = ${formula.text}`);
			const problem = formulaProblem(formula, formulas, plugin.index.world.format.stats);
			if (problem) row.createDiv({ text: problem, cls: 'story-deck-error' });
		}
		const actions = contentEl.createDiv({ cls: 'story-deck-group story-deck-actions' });
		actions.createEl('button', { text: t('Add formula'), attr: { 'data-key': 'add-formula' } }).addEventListener('click', () => new FormulaModal(plugin).open());
		const path = plugin.index.world.formulasPath;
		if (path) actions.createEl('button', { text: t('Open formulas note') }).addEventListener('click', (e) => plugin.openNote(path, e));
	}

	/** Highest first, with anyone who has no value last. Names go from A to Z. */
	private sort(rows: Row[]): void {
		const valueOf = ({ stats, results }: Row): number | null => {
			const result = results.get(this.sortBy);
			return (result && 'value' in result ? result.value : stats[this.sortBy as keyof Stats]) ?? null;
		};
		const flip = this.reversed ? -1 : 1;
		rows.sort((a, b) => {
			const byName = a.character.name < b.character.name ? -1 : 1;
			if (this.sortBy === 'name') return byName * flip;
			const [x, y] = [valueOf(a), valueOf(b)];
			if (x === null || y === null) return x === y ? byName : x === null ? 1 : -1;
			return (y - x) * flip || byName;
		});
	}

	private drawTable(rows: Row[], formulas: Formulas): void {
		const { contentEl, plugin } = this;
		const table = contentEl.createDiv({ cls: 'story-deck-scroll' }).createEl('table', { cls: 'story-deck-grid story-deck-table' });
		const head = table.createEl('thead').createEl('tr');
		const heading = (key: string, text: string, help?: string): void => {
			const sorted = this.sortBy === key;
			const th = head.createEl('th', { attr: { scope: 'col', ...(sorted ? { 'aria-sort': (key === 'name') === this.reversed ? 'descending' : 'ascending' } : {}) } });
			const button = th.createEl('button', { text, cls: 'story-deck-link', attr: { 'data-key': `sort-${key}`, ...(help ? { 'aria-label': help } : {}) } });
			button.toggleClass('is-sorted', sorted);
			button.addEventListener('click', () => {
				this.reversed = sorted && !this.reversed;
				this.sortBy = key;
				this.renderStats();
			});
		};
		heading('name', t('Name'));
		const { stats: names } = plugin.index.world.format;
		for (const stat of names) heading(stat, stat);
		for (const [key, { name, text }] of formulas) heading(key, name, `${name} = ${text}`);

		const body = table.createEl('tbody');
		this.drawTrial(body.createEl('tr', { cls: 'story-deck-trial' }), rows, formulas);
		for (const { character, stats, results } of rows) {
			const row = body.createEl('tr');
			const name = row.createEl('th', { attr: { scope: 'row' } });
			name.createEl('button', { text: character.name, cls: 'story-deck-link', attr: { 'data-key': `name-${character.path}` } })
				.addEventListener('click', (e) => plugin.showCharacter(character.path, e));
			if (isDeadAt(plugin.index.world, character, plugin.moment)) name.createSpan({ text: ` ${t('(dead)')}`, cls: 'story-deck-muted' });
			for (const stat of names) row.createEl('td', { text: stats[stat]?.toString() ?? '' });
			for (const result of results.values()) showIn(row.createEl('td'), result);
		}
	}

	/** Numbers to change freely. Nothing here is saved. */
	private drawTrial(row: HTMLElement, rows: Row[], formulas: Formulas): void {
		const head = row.createEl('th', { attr: { scope: 'row' } });
		head.createDiv({ text: t('Try numbers') });
		const from = select(head, t('Start from a character'), 'trial-from');
		from.createEl('option', { text: t('Start from…'), value: '' });
		for (const { character } of [...rows].sort((a, b) => (a.character.name < b.character.name ? -1 : 1))) {
			from.createEl('option', { text: character.name, value: character.path });
		}
		const { format } = this.plugin.index.world;
		const inputs = format.stats.map((stat) => {
			const input = row.createEl('td').createEl('input', { type: 'number', attr: { 'aria-label': t('Try {stat}', { stat }), 'data-key': `try-${stat}` } });
			input.value = this.trial[stat]?.toString() ?? '';
			input.addEventListener('input', () => {
				if (input.value === '') delete this.trial[stat];
				else this.trial[stat] = Number(input.value);
				work();
			});
			return { stat, input };
		});
		const cells = [...formulas.keys()].map((key) => ({ key, cell: row.createEl('td', { attr: { 'aria-live': 'polite' } }) }));
		const work = (): void => {
			const results = Object.keys(this.trial).length > 0 ? calculate(formulas, this.trial, format.stats) : null;
			for (const { key, cell } of cells) showIn(cell, results?.get(key));
		};
		from.addEventListener('change', () => {
			const chosen = rows.find(({ character }) => character.path === from.value);
			if (!chosen) return;
			this.trial = { ...chosen.stats };
			for (const { stat, input } of inputs) input.value = this.trial[stat]?.toString() ?? '';
			work();
		});
		work();
	}
}

function showIn(cell: HTMLElement, result: Result | undefined): void {
	cell.setText(showResult(result));
	cell.toggleClass('story-deck-muted', !result || !('value' in result));
}

/** Adds a formula or edits one, showing what it gives while it is typed. */
class FormulaModal extends FormModal {
	private name!: Read<string>;
	private formula!: Read<string>;

	constructor(plugin: StoryDeckPlugin, private readonly old?: Formula) {
		super(plugin, old ? t('Edit {name}', { name: old.name }) : t('Add formula'));
		this.editing = Boolean(old);
	}

	protected build(): void {
		const onType = (): void => preview.setText(this.preview());
		this.name = this.text(t('Name'), { value: this.old?.name, hint: 'war', onType });
		this.formula = this.text(t('Formula'), {
			value: this.old?.text, hint: '0.4 str + 0.3 dex + 0.3 aura', wide: true, onType,
			desc: t('Use {stats}, your other formulas, numbers, + - * / and brackets. avg, min, max, round and sqrt work too, like avg(str, dex).', { stats: this.world.format.stats.join(', ') }),
		});
		const preview = this.contentEl.createDiv({ cls: 'story-deck-muted', attr: { 'aria-live': 'polite' } });
		onType();
	}

	/** Reads the form, and refuses anything that wouldn't work. */
	private check(): { name: string; text: string; formulas: Formulas } {
		const [name, text] = [this.name(), this.formula()];
		if (!name || !text) throw new UserError(t('Fill in a name and a formula.'));
		if (/[=`]/.test(name + text)) throw new UserError(t('Put only the part after the equals sign in Formula, and the name in Name.'));
		const formula = readFormula(formulaLine(name, text), '', 0) as Formula;
		const formulas = new Map(this.world.formulas);
		if (this.old) formulas.delete(tidyName(this.old.name));
		if (formulas.has(tidyName(name))) throw new UserError(t('There is already a formula called "{name}".', { name }));
		formulas.set(tidyName(name), formula);
		const problem = formulaProblem(formula, formulas, this.world.format.stats);
		if (problem) throw new UserError(problem);
		return { name, text, formulas };
	}

	private preview(): string {
		if (!this.name() || !this.formula()) return '';
		try {
			const { name, formulas } = this.check();
			const { selected, moment } = this.plugin;
			const { stats } = this.world.format;
			const people = [...this.world.characters.values()].sort((a, b) => Number(b.path === selected) - Number(a.path === selected));
			const sample = people.map((c) => ({ name: c.name, stats: stateAt(this.world, c, moment).stats })).find((c) => stats.every((s) => c.stats[s] !== undefined))
				?? { name: t('With every stat at 50'), stats: Object.fromEntries(stats.map((s) => [s, 50])) as Stats };
			return `${sample.name}: ${showResult(calculate(formulas, sample.stats, stats).get(tidyName(name)))}`;
		} catch (error) {
			return saveError(error);
		}
	}

	protected async save(): Promise<null> {
		const { name, text } = this.check();
		await saveFormula(this.plugin, name, text, this.old);
		return null;
	}
}
