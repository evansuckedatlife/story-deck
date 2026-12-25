import { App, Keymap, Menu, Notice, Plugin, TFile, View, WorkspaceLeaf } from 'obsidian';
import { History, Step } from './history';
import { LANGUAGES, Language, setLanguage, t } from './i18n';
import { VaultIndex } from './index';
import { propertyNames } from './model/format';
import { Moment } from './model/state';
import { sortedBooks } from './model/story';
import { Book, StoryEvent } from './model/types';
import { saveError } from './notes';
import { DEFAULT_SETTINGS, StoryDeckSettingTab, StoryDeckSettings, rulesFrom } from './settings';
import { CHARACTER_VIEW, CHECKS_VIEW, CONNECTIONS_VIEW, DECK_VIEW, PLOT_VIEW, STATS_VIEW, TABS, TWISTS_VIEW } from './views/bar';
import { CharacterView } from './views/character';
import { ChecksView } from './views/checks';
import { ConnectionsView } from './views/connections';
import { DeckView } from './views/deck';
import { hideCard } from './views/hover';
import { ImportModal } from './views/import';
import { PlotView } from './views/plot';
import { ChangeModal, CharacterModal, EventModal, RelationshipModal, SimpleNoteModal } from './views/quick-add';
import { StatsView } from './views/stats';
import { HintModal, TwistModal } from './views/twist-forms';
import { TwistsView } from './views/twists';

interface TypeManager {
	getAssignedWidget(property: string): string | null;
	setType(property: string, type: string): Promise<void>;
}

export default class StoryDeckPlugin extends Plugin {
	settings!: StoryDeckSettings;
	index!: VaultIndex;
	/** What every view is showing. The paths may point at notes that aren't read yet, or are gone. */
	bookKey: string | null = null;
	/** The twist on the board, or null for the table of all twists. */
	twistKey: string | null = null;
	private momentKey = 'start';
	private selectedKey: string | null = null;
	/** A note that was opened before the index had read it, such as a new character. */
	private unread: string | null = null;
	private datesAreText = false;
	readonly history = new History(this.app);
	private undoNotice: Notice | null = null;
	private ribbon: HTMLElement | null = null;

	private readonly forms: { id: string; name: string; icon: string; open: () => void }[] = [
		{ id: 'add-twist', name: 'Add twist', icon: 'drama', open: () => new TwistModal(this).open() },
		{ id: 'add-clue', name: 'Add clue or false lead', icon: 'search', open: () => new HintModal(this).open() },
		{ id: 'add-character', name: 'Add character', icon: 'user-plus', open: () => new CharacterModal(this).open() },
		{ id: 'add-event', name: 'Add event', icon: 'calendar-plus', open: () => new EventModal(this).open() },
		{ id: 'add-relationship', name: 'Add relationship', icon: 'link', open: () => new RelationshipModal(this).open() },
		{ id: 'add-change', name: 'Add change to a character', icon: 'trending-up', open: () => new ChangeModal(this).open() },
		{ id: 'add-plotline', name: 'Add plotline', icon: 'git-branch', open: () => new SimpleNoteModal(this, 'thread').open() },
		{ id: 'add-book', name: 'Add book', icon: 'book', open: () => new SimpleNoteModal(this, 'book').open() },
		{ id: 'add-plane', name: 'Add plane', icon: 'globe', open: () => new SimpleNoteModal(this, 'plane').open() },
	];

	async onload(): Promise<void> {
		const saved = (await this.loadData()) as Partial<StoryDeckSettings> | null;
		this.settings = { ...structuredClone(DEFAULT_SETTINGS), ...saved };
		if (!(this.settings.language in LANGUAGES)) this.settings.language = 'en';
		setLanguage(this.settings.language);
		this.register(hideCard);
		this.index = new VaultIndex(this.app, () => rulesFrom(this.settings));

		this.registerView(TWISTS_VIEW, (leaf) => new TwistsView(leaf, this));
		this.registerView(PLOT_VIEW, (leaf) => new PlotView(leaf, this));
		this.registerView(CONNECTIONS_VIEW, (leaf) => new ConnectionsView(leaf, this));
		this.registerView(STATS_VIEW, (leaf) => new StatsView(leaf, this));
		this.registerView(DECK_VIEW, (leaf) => new DeckView(leaf, this));
		this.registerView(CHARACTER_VIEW, (leaf) => new CharacterView(leaf, this));
		this.registerView(CHECKS_VIEW, (leaf) => new ChecksView(leaf, this));
		this.addSettingTab(new StoryDeckSettingTab(this.app, this));
		this.ribbon = this.addRibbonIcon('spade', t('Open Story Deck'), () => void this.openMain(this.mainLeaf()?.view.getViewType() ?? TWISTS_VIEW));
		this.addCommands();

		this.registerEvent(this.index.events.on('changed', () => {
			void this.keepDatesAsText();
			const file = this.app.workspace.getActiveFile();
			if (!this.selected || file?.path === this.unread) this.follow(file);
		}));
		// Closing or changing a tab takes away what the card was for.
		this.registerEvent(this.app.workspace.on('layout-change', hideCard));
		this.registerEvent(this.app.workspace.on('active-leaf-change', hideCard));
		this.registerEvent(this.app.workspace.on('file-open', (file) => this.follow(file)));
		this.registerEvent(this.app.vault.on('rename', (file, oldPath) => {
			if (this.bookKey === oldPath) this.bookKey = file.path;
			if (this.twistKey === oldPath) this.twistKey = file.path;
			if (this.momentKey === oldPath) this.momentKey = file.path;
			if (this.selectedKey === oldPath) this.selectedKey = file.path;
			this.history.moved(oldPath, file.path);
		}));
		if (!saved) await this.welcome();
		this.app.workspace.onLayoutReady(() => this.addChild(this.index));
	}

	/** The first time, offers to import a vault whose notes can't be read yet. */
	private async welcome(): Promise<void> {
		await this.saveData(this.settings);
		const first = this.index.events.on('changed', () => {
			this.index.events.offref(first);
			if (this.index.counts().read === 0 && this.index.files().length > 0) new ImportModal(this).open();
		});
	}

	/** Adding a command again replaces it, which is how the names change language. */
	private addCommands(): void {
		for (const [type, label] of TABS) {
			this.addCommand({ id: `open-${label.toLowerCase()}`, name: t(`Open ${label.toLowerCase()}`), callback: () => void this.openMain(type) });
		}
		this.addCommand({ id: 'open-character', name: t('Open character panel'), callback: () => void this.openPanel() });
		this.addCommand({ id: 'open-checks', name: t('Open checks'), callback: () => void this.openChecks() });
		for (const { id, name, open } of this.forms) this.addCommand({ id, name: t(name), callback: open });
		this.addCommand({ id: 'undo', name: t('Undo the last change'), callback: () => void this.undo() });
		this.addCommand({ id: 'import-vault', name: t('Import this vault with ChatGPT'), callback: () => new ImportModal(this).open() });
	}

	/* ---------- Changing notes ---------- */

	/** Makes one change to the notes outside a form. Says what was done with a way back, or why it couldn't be. */
	async change(done: string, run: () => Promise<unknown>): Promise<void> {
		this.undoNotice?.hide();
		const before = this.history.latest;
		try {
			await this.history.act(done, run);
		} catch (error) {
			new Notice(saveError(error));
			// Puts back a card that was moved before the change was saved.
			this.index.rebuild();
			return;
		}
		const step = this.history.latest;
		this.undoNotice = new Notice(createFragment((el) => {
			el.createSpan({ text: done });
			if (step && step !== before) el.createEl('button', { text: t('Undo'), cls: 'story-deck-undo' }).addEventListener('click', () => void this.undo(step));
		}), 8000);
	}

	async undo(step?: Step): Promise<void> {
		this.undoNotice?.hide();
		new Notice(await this.history.undo(step));
	}

	/* ---------- What the views show ---------- */

	/** Null means all books. */
	get bookPath(): string | null {
		return this.bookKey && this.index.world.books.has(this.bookKey) ? this.bookKey : null;
	}

	/** The deck shows one book that uses cards, so it falls back to the first. */
	deckBook(): Book | undefined {
		const books = sortedBooks(this.index.world).filter((book) => book.cards);
		return books.find((book) => book.path === this.bookPath) ?? books[0];
	}

	get momentEvent(): StoryEvent | undefined {
		return this.index.world.events.get(this.momentKey);
	}

	get moment(): Moment {
		return this.momentEvent ?? (this.momentKey === 'end' ? 'end' : 'start');
	}

	get selected(): string | null {
		return this.selectedKey && this.index.world.characters.has(this.selectedKey) ? this.selectedKey : null;
	}

	setBook(path: string | null): void {
		if (path === this.bookKey) return;
		this.bookKey = path;
		void this.app.workspace.requestSaveLayout();
		this.index.events.trigger('book');
		this.index.events.trigger('focus');
	}

	setTwist(path: string | null): void {
		if (path === this.twistKey) return;
		this.twistKey = path;
		void this.app.workspace.requestSaveLayout();
		this.index.events.trigger('book');
	}

	/** Takes back the book and twist a view was showing when it was last open. */
	restoreBook(state: unknown): void {
		const { book, twist } = (state ?? {}) as { book?: unknown; twist?: unknown };
		if (typeof book === 'string') this.setBook(book);
		if (typeof twist === 'string') this.setTwist(twist);
	}

	/** An event's path, "start" or "end". */
	setMoment(key: string): void {
		if (key === this.momentKey) return;
		this.momentKey = key;
		this.index.events.trigger('focus');
	}

	select(path: string | null): void {
		if (path === this.selectedKey) return;
		this.selectedKey = path;
		this.index.events.trigger('selected');
	}

	private follow(file: TFile | null): void {
		const known = file !== null && this.index.world.characters.has(file.path);
		this.unread = known ? null : file?.path ?? null;
		if (known) this.select(file.path);
	}

	/** Shows a character in the side panel, or opens the note with Ctrl or Cmd held. */
	showCharacter(path: string, event?: MouseEvent): void {
		if (event && Keymap.isModEvent(event)) {
			this.openNote(path, event);
			return;
		}
		this.select(path);
		void this.openPanel();
	}

	/** Goes to the note's tab if it is already open. */
	openNote(path: string, event?: MouseEvent): void {
		const { workspace } = this.app;
		const where = event && Keymap.isModEvent(event);
		const open = where ? undefined : workspace.getLeavesOfType('markdown').find((leaf) => leaf.getViewState().state?.file === path);
		if (open) workspace.setActiveLeaf(open, { focus: true });
		else void workspace.openLinkText(path, '', where || 'tab');
	}

	/**
	 * Obsidian guesses that these properties are calendar dates, and its date
	 * box refuses a bare year or a made-up calendar. Leaves any type the person
	 * chose. The type manager is undocumented, so do nothing if it has changed.
	 */
	private async keepDatesAsText(): Promise<void> {
		const { characters, events } = this.index.world;
		if (this.datesAreText || characters.size + events.size === 0) return;
		this.datesAreText = true;
		const types = (this.app as App & { metadataTypeManager?: Partial<TypeManager> }).metadataTypeManager;
		for (const key of ['born', 'died', 'when'].flatMap((name) => propertyNames(this.index.world.format, name))) {
			if (types?.getAssignedWidget?.(key) === null) await types.setType?.(key, 'text');
		}
	}

	async saveSettings(): Promise<void> {
		await this.saveData(this.settings);
		this.index.rebuild();
	}

	async useLanguage(language: Language): Promise<void> {
		this.settings.language = language;
		setLanguage(language);
		this.addCommands();
		this.ribbon?.setAttribute('aria-label', t('Open Story Deck'));
		for (const type of [...TABS.map(([view]) => view), CHARACTER_VIEW, CHECKS_VIEW]) {
			// Undocumented, and only changes the name on an open tab and above the view.
			for (const leaf of this.app.workspace.getLeavesOfType(type)) {
				(leaf as WorkspaceLeaf & { updateHeader?: () => void }).updateHeader?.();
				(leaf.view as View & { titleEl?: HTMLElement }).titleEl?.setText(leaf.view.getDisplayText());
			}
		}
		await this.saveSettings();
	}

	showAddMenu(event: MouseEvent): void {
		const menu = new Menu();
		for (const { name, icon, open } of this.forms) menu.addItem((item) => item.setTitle(t(name)).setIcon(icon).onClick(open));
		menu.showAtMouseEvent(event);
	}

	/** The main views share one tab. */
	openMain(type: string): Promise<void> {
		return this.show(type, this.mainLeaf(type) ?? this.app.workspace.getLeaf('tab'), true);
	}

	private mainLeaf(prefer = ''): WorkspaceLeaf | undefined {
		return [prefer, ...TABS.map(([type]) => type)].flatMap((type) => this.app.workspace.getLeavesOfType(type))[0];
	}

	openChecks(): Promise<void> {
		return this.openSide(CHECKS_VIEW, true);
	}

	/** Leaves the keyboard where it is, so clicking through characters isn't interrupted. */
	private openPanel(): Promise<void> {
		return this.openSide(CHARACTER_VIEW, false);
	}

	private openSide(type: string, active: boolean): Promise<void> {
		const { workspace } = this.app;
		return this.show(type, workspace.getLeavesOfType(type)[0] ?? workspace.getRightLeaf(false), active);
	}

	private async show(type: string, leaf: WorkspaceLeaf | null, active: boolean): Promise<void> {
		if (!leaf) return;
		if (leaf.view.getViewType() !== type) await leaf.setViewState({ type, active });
		await this.app.workspace.revealLeaf(leaf);
		// Revealing a tab shows it but leaves the old one active, so Ctrl+W would close the wrong tab.
		if (active) this.app.workspace.setActiveLeaf(leaf, { focus: true });
	}
}
