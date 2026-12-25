import { ItemView, Keymap, TFile, WorkspaceLeaf } from 'obsidian';
import { t } from '../i18n';
import type StoryDeckPlugin from '../main';
import { noteName } from '../model/text';
import { Finding, Severity } from '../model/types';
import { CHECKS_VIEW, redraw } from './bar';
import { eventCard } from './event-card';
import { hoverCard } from './hover';

export class ChecksView extends ItemView {
	constructor(leaf: WorkspaceLeaf, private readonly plugin: StoryDeckPlugin) {
		super(leaf);
		this.icon = 'list-checks';
	}

	getViewType(): string {
		return CHECKS_VIEW;
	}

	getDisplayText(): string {
		return t('Story checks');
	}

	async onOpen(): Promise<void> {
		this.contentEl.addClass('story-deck-checks');
		this.registerEvent(this.plugin.index.events.on('changed', () => this.renderChecks()));
		this.renderChecks();
	}

	private renderChecks(): void {
		redraw(this.contentEl, () => this.drawChecks());
	}

	private drawChecks(): void {
		const { contentEl } = this;
		const { findings } = this.plugin.index;
		if (findings.length === 0) {
			contentEl.createEl('p', { text: t('Nothing to fix.'), cls: 'story-deck-muted' });
			return;
		}
		this.group('problem', t('Problems'), findings);
		this.group('gap', t('Gaps and things to look at'), findings);
	}

	private group(severity: Severity, title: string, findings: Finding[]): void {
		const list = findings.filter((f) => f.severity === severity);
		if (list.length === 0) return;
		this.contentEl.createEl('h4', { text: `${title} (${list.length})` });
		for (const finding of list) {
			const row = this.contentEl.createEl('button', { cls: `story-deck-finding is-${severity}` });
			row.createDiv({ text: noteName(finding.path), cls: 'story-deck-finding-note' });
			row.createDiv({ text: finding.message });
			const about = this.plugin.index.world.events.get(finding.path);
			if (about) hoverCard(row, eventCard(this.plugin, about));
			row.addEventListener('click', (event) => void this.showNote(finding, event));
		}
	}

	/** Not called `open`: Obsidian's View has an undocumented method with that name. */
	private async showNote(finding: Finding, event: MouseEvent): Promise<void> {
		const file = this.app.vault.getAbstractFileByPath(finding.path);
		if (!(file instanceof TFile)) return;
		const leaf = this.app.workspace.getLeaf(Keymap.isModEvent(event));
		await leaf.openFile(file, finding.line === undefined ? {} : { eState: { line: finding.line } });
	}
}
