import { AbstractInputSuggest, App, Modal, Setting } from 'obsidian';
import { an, t } from '../i18n';
import type StoryDeckPlugin from '../main';
import { notACard } from '../model/parse';
import { parseCard, parseDate } from '../model/types';
import { showPlace } from '../model/twists';
import { Placement, UserError, saveError } from '../notes';

interface Named {
	path: string;
	name: string;
}

/** What to show for each note: its name, or its path when two notes share the name. */
function labels(notes: Map<string, Named>): Map<string, string> {
	const count = new Map<string, number>();
	for (const n of notes.values()) count.set(n.name, (count.get(n.name) ?? 0) + 1);
	return new Map([...notes.values()].map((n): [string, string] => [count.get(n.name) === 1 ? n.name : n.path, n.path])
		.sort(([a], [b]) => (a < b ? -1 : 1)));
}

class TextSuggest extends AbstractInputSuggest<string> {
	constructor(app: App, input: HTMLInputElement, private readonly options: () => string[], private readonly pick: (value: string) => void) {
		super(app, input);
	}

	protected getSuggestions(query: string): string[] {
		const q = query.trim().toLowerCase();
		return this.options().filter((o) => o.toLowerCase().includes(q)).slice(0, 50);
	}

	renderSuggestion(value: string, el: HTMLElement): void {
		el.setText(value);
	}

	selectSuggestion(value: string): void {
		this.pick(value);
		this.close();
	}
}

export type Read<T> = () => T;

/** A small form. Problems are shown above the button and nothing is saved until they are fixed. */
export abstract class FormModal extends Modal {
	protected readonly world = this.plugin.index.world;
	private errorEl!: HTMLElement;
	private saving = false;
	/** Boxes that open a list when they get the focus. */
	private readonly listed = new Set<HTMLElement>();
	/** For something that is already written, rather than new. */
	protected editing = false;

	constructor(protected readonly plugin: StoryDeckPlugin, private readonly title: string) {
		super(plugin.app);
	}

	protected abstract build(): void;
	/** Saves, and returns the note to open afterwards, if any. */
	protected abstract save(): Promise<string | null>;

	onOpen(): void {
		this.titleEl.setText(this.title);
		this.modalEl.addClass('story-deck-form');
		this.build();
		this.errorEl = this.contentEl.createDiv({ cls: 'story-deck-error', attr: { role: 'alert' } });
		new Setting(this.contentEl).addButton((b) => b.setButtonText(t('Save')).setCta().onClick(() => void this.submit()));
		// Start at the first thing left to fill in. When editing, start at the text, because an open list would cover the button.
		// Obsidian focuses the first field after this, so wait for that.
		window.setTimeout(() => {
			const fields = Array.from(this.contentEl.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>('input, textarea'));
			const first = fields.find((field) => (this.editing ? !this.listed.has(field) : !field.value));
			first?.focus();
			if (first && first.type.startsWith('text')) first.setSelectionRange(first.value.length, first.value.length);
		});
		this.scope.register(['Mod'], 'Enter', () => {
			void this.submit();
			return false;
		});
	}

	onClose(): void {
		this.contentEl.empty();
	}

	private async submit(): Promise<void> {
		if (this.saving) return;
		this.saving = true;
		this.errorEl.setText('');
		try {
			const open = await this.plugin.history.act(this.title, () => this.save());
			this.close();
			if (open) await this.app.workspace.openLinkText(open, '', 'tab');
		} catch (error) {
			this.errorEl.setText(saveError(error));
		} finally {
			this.saving = false;
		}
	}

	protected text(
		name: string, options: { value?: string; hint?: string; desc?: string; suggest?: () => string[]; onType?: () => void; wide?: boolean } = {},
	): Read<string> {
		let read: Read<string> = () => '';
		const setting = new Setting(this.contentEl).setName(name).addText((input) => {
			input.setPlaceholder(options.hint ?? '').setValue(options.value ?? '');
			read = () => input.getValue().trim();
			if (options.suggest) {
				this.listed.add(input.inputEl);
				new TextSuggest(this.app, input.inputEl, options.suggest, (v) => input.setValue(v));
			}
			if (options.onType) input.onChange(options.onType);
		});
		if (options.wide) setting.setClass('story-deck-area');
		if (options.desc) setting.setDesc(options.desc);
		return read;
	}

	/** Room for a sentence or two, returned as one line. */
	protected area(name: string, options: { value?: string; desc?: string } = {}): Read<string> {
		let read: Read<string> = () => '';
		const setting = new Setting(this.contentEl).setName(name).setClass('story-deck-area').addTextArea((input) => {
			input.setValue(options.value ?? '');
			input.inputEl.rows = 3;
			read = () => input.getValue().trim().replace(/\s*\n\s*/g, ' ');
		});
		if (options.desc) setting.setDesc(options.desc);
		return read;
	}

	protected choice<T extends string>(name: string, options: Record<T, string>, value: T): Read<T> {
		let read: Read<T> = () => value;
		new Setting(this.contentEl).setName(name).addDropdown((d) => {
			d.addOptions(options).setValue(value);
			read = () => d.getValue() as T;
		});
		return read;
	}

	/** Where something is in the books: at an event, or in a book and chapter. */
	protected placeFields(start: Partial<Placement> = {}): Read<Placement> {
		const { events, books } = this.world;
		const event = this.note(t('At event'), events, 'event', false, start.event ?? undefined, t('Or choose a book and chapter. Leave all three empty if you don\'t know yet.'));
		const book = this.dropdown(t('In book'), books, start.book ?? '');
		const chapter = this.text(t('Chapter'), { value: start.chapter?.toString() });
		return () => {
			const at: Placement = { event: event(), book: book(), chapter: this.whole(t('Chapter'), chapter()) };
			const chosen = at.event ? events.get(at.event) : undefined;
			if (chosen) {
				if ((at.book && chosen.book?.path !== at.book) || (at.chapter !== null && chosen.chapter !== at.chapter)) {
					const its = chosen.book?.path ? books.get(chosen.book.path) : undefined;
					const where = its && showPlace({ book: its, chapter: chosen.chapter });
					throw new UserError(where ? t('{event} is in {place}. Clear the event, or the book and chapter.', { event: chosen.name, place: where })
						: t('{event} is not in a book. Clear the event, or the book and chapter.', { event: chosen.name }));
				}
				return { event: at.event, book: null, chapter: null };
			}
			if (at.chapter !== null && !at.book) throw new UserError(t('Choose the book this chapter is in.'));
			return at;
		};
	}

	protected whole(name: string, value: string): number | null {
		if (value && !/^\d+$/.test(value)) throw new UserError(t('{name} should be a whole number.', { name }));
		return value ? Number(value) : null;
	}

	protected dropdown(name: string, notes: Map<string, Named>, value = ''): Read<string | null> {
		let read: Read<string | null> = () => null;
		new Setting(this.contentEl).setName(name).addDropdown((d) => {
			d.addOption('', t('None'));
			for (const [label, path] of labels(notes)) d.addOption(path, label);
			d.setValue(value);
			read = () => d.getValue() || null;
		});
		return read;
	}

	/** One existing note, typed with autocomplete. Unknown names are refused so typos don't become broken links. */
	protected note(name: string, notes: Map<string, Named>, kind: string, required = false, start?: string, desc?: string): Read<string | null> {
		const known = labels(notes);
		const read = this.text(name, { value: [...known].find(([, path]) => path === start)?.[0], suggest: () => [...known.keys()], desc });
		return () => {
			const value = read();
			if (!value && required) throw new UserError(t('Choose {a} for "{name}".', { a: an(kind), name }));
			return value ? this.find(known, value, kind) : null;
		};
	}

	/** Several existing notes, shown as removable buttons. */
	protected notes(name: string, notes: Map<string, Named>, kind: string, start: string[] = []): Read<string[]> {
		const known = labels(notes);
		const chosen = [...known].filter(([, path]) => start.includes(path)).map(([label]) => label);
		let pending: Read<string> = () => '';
		const setting = new Setting(this.contentEl).setName(name);
		const chips = setting.controlEl.createDiv({ cls: 'story-deck-chips' });
		const draw = (): void => {
			chips.empty();
			for (const label of chosen) {
				const chip = chips.createEl('button', { text: `${label} ×`, attr: { 'aria-label': t('Remove {name}', { name: label }) } });
				chip.addEventListener('click', () => {
					chosen.remove(label);
					draw();
				});
			}
		};
		setting.addText((input) => {
			input.setPlaceholder(t('Type a name'));
			pending = () => input.getValue().trim();
			this.listed.add(input.inputEl);
			new TextSuggest(this.app, input.inputEl, () => [...known.keys()].filter((k) => !chosen.includes(k)), (v) => {
				chosen.push(v);
				input.setValue('');
				draw();
			});
		});
		draw();
		return () => {
			const left = pending();
			const paths = chosen.map((label) => known.get(label) as string);
			const extra = left ? this.find(known, left, kind) : null;
			return extra && !paths.includes(extra) ? [...paths, extra] : paths;
		};
	}

	protected stats(placeholder: (stat: string) => string = () => '', desc = ''): Read<Partial<Record<string, number>>> {
		const grid = new Setting(this.contentEl).setName(t('Stats')).setDesc(desc).controlEl.createDiv({ cls: 'story-deck-stats' });
		const inputs = this.world.format.stats.map((stat) => {
			const label = grid.createEl('label', { text: stat });
			return { stat, input: label.createEl('input', { type: 'number', placeholder: placeholder(stat) }) };
		});
		const { statMin, statMax } = this.plugin.settings;
		return () => {
			const values: Partial<Record<string, number>> = {};
			for (const { stat, input } of inputs) {
				if (input.value.trim() === '') continue;
				const value = Number(input.value);
				if (!(value >= statMin && value <= statMax)) throw new UserError(t('{stat} should be {min} to {max}.', { stat, min: statMin, max: statMax }));
				values[stat] = value;
			}
			return values;
		};
	}

	/** Leaves the field out when no book uses cards. */
	protected card(name: string, options: { value?: string; hint: string; desc?: string }): Read<string | null> {
		if (![...this.world.books.values()].some((book) => book.cards)) return () => null;
		const read = this.text(name, options);
		return () => {
			const value = read();
			const card = value ? parseCard(value) : null;
			if (value && !card) throw new UserError(notACard(value));
			return card;
		};
	}

	protected date(name: string, value: string): string {
		if (value && !parseDate(value)) throw new UserError(t('{name} should be a year or year-month-day, like 1187 or 1187-10-02.', { name }));
		return value && JSON.stringify(value);
	}

	private find(known: Map<string, string>, value: string, kind: string): string {
		const path = known.get(value) ?? [...known].find(([label]) => label.toLowerCase() === value.toLowerCase())?.[1];
		if (!path) throw new UserError(t('There is no {kind} called "{name}". Add it first, or check the spelling.', { kind: t(kind), name: value }));
		return path;
	}
}
