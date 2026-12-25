import { EventRef, Modal, Notice, Setting } from 'obsidian';
import { count, listed, t } from '../i18n';
import type StoryDeckPlugin from '../main';
import { KIND_PLURAL, Kind } from '../model/types';
import { saveError } from '../notes';
import { Backup, FORMAT_PATH, IMPORT_PATH, Lost, backUp, findLost, importMessage, latestBackup, prepareImport, putBack } from '../setup';
import { languageSetting } from './language';

/** Gets a vault that already has notes ready for ChatGPT, then checks that no writing was lost. */
export class ImportModal extends Modal {
	private backup: Backup | null = null;
	private lost: Lost[] | null = null;
	private working = '';
	private problem = '';
	private listener: EventRef | null = null;

	constructor(private readonly plugin: StoryDeckPlugin) {
		super(plugin.app);
	}

	async onOpen(): Promise<void> {
		this.modalEl.addClass('story-deck-form');
		this.listener = this.plugin.index.events.on('changed', () => this.draw());
		this.backup = await latestBackup(this.plugin);
		this.draw();
	}

	onClose(): void {
		if (this.listener) this.plugin.index.events.offref(this.listener);
		this.listener = null;
		this.contentEl.empty();
	}

	private draw(): void {
		if (!this.listener) return;
		const { contentEl, plugin } = this;
		const { read, kinds, unread } = plugin.index.counts();
		const total = read + [...unread.values()].reduce((a, b) => a + b, 0);
		const problems = plugin.index.findings.filter((f) => f.severity === 'problem').length;
		this.titleEl.setText(t('Import this vault'));
		contentEl.empty();
		languageSetting(contentEl, plugin, () => this.draw());

		const kindList = listed([...kinds].map(([kind, n]) => `${t(KIND_PLURAL[kind as Kind])} ${n}`));
		contentEl.createEl('p', { text: kindList ? t('Story Deck reads {read} of your {total} notes ({kinds}).', { read, total, kinds: kindList }) : t('Story Deck reads none of your {total} notes yet.', { total }) });
		if (this.problem) contentEl.createDiv({ text: this.problem, cls: 'story-deck-error', attr: { role: 'alert' } });

		if (!this.app.vault.getAbstractFileByPath(IMPORT_PATH) || !this.backup) {
			new Setting(contentEl).setName(t('Get ready'))
				.setDesc(t('Backs up every note, then adds instructions for ChatGPT: a Story Deck folder, a skill and a short AGENTS.md. Your own notes stay as they are.'))
				.addButton((b) => b.setButtonText(this.working || t('Get ready')).setCta().setDisabled(this.working !== '')
					.onClick(() => void this.run(t('Backing up…'), () => prepareImport(plugin))));
			return;
		}

		const message = new Setting(contentEl).setName(t('Send this to ChatGPT')).addButton((b) => b.setButtonText(t('Copy message')).setCta().onClick(async () => {
			await navigator.clipboard.writeText(importMessage());
			new Notice(t('Copied. Paste it into ChatGPT.'));
		}));
		message.descEl.createDiv({ text: importMessage(), cls: 'story-deck-message' });
		message.descEl.createDiv({ text: t('Keep Obsidian open while it works. It can take several messages for a large vault.') });

		new Setting(contentEl).setName(t('See what is left')).setDesc(problems > 0 ? t('{n} to fix. ChatGPT can read the same list.', { n: problems }) : t('Nothing to fix.'))
			.addButton((b) => b.setButtonText(t('Open checks')).onClick(() => {
				this.close();
				void plugin.openChecks();
			}));
		new Setting(contentEl).setName(t('What this vault calls things')).setDesc(t('The folders, properties, headings and stats Story Deck looks for. You or ChatGPT can change them.'))
			.addButton((b) => b.setButtonText(t('Open format')).onClick(() => {
				this.close();
				plugin.openNote(plugin.index.world.format.path ?? FORMAT_PATH);
			}));

		const { backup } = this;
		new Setting(contentEl).setName(t('Check that no writing was lost')).setDesc(t('Compares your notes with the backup from {date}.', { date: backup.made }))
			.addButton((b) => b.setButtonText(this.working || t('Check')).setDisabled(this.working !== '').onClick(() => void this.run(t('Checking…'), async () => {
				this.lost = await findLost(plugin, backup);
			})));
		if (this.lost) this.drawLost(this.lost);

		new Setting(contentEl).setName(t('Start again from here')).setDesc(t('Makes a new backup and updates the instructions. The older backup is kept.'))
			.addButton((b) => b.setButtonText(t('Start again')).setDisabled(this.working !== '').onClick(() => void this.run(t('Backing up…'), async () => {
				await backUp(plugin);
				await prepareImport(plugin);
				this.lost = null;
			})));
	}

	private drawLost(lost: Lost[]): void {
		if (lost.length === 0) {
			this.contentEl.createEl('p', { text: t('All of your writing is still here.') });
			return;
		}
		const list = this.contentEl.createDiv({ cls: 'story-deck-lost' });
		for (const item of lost) {
			const what = item.lines ? `${count(item.lines.length, '{n} line is missing or changed:', '{n} lines are missing or changed:')} "${item.lines[0]?.trim()}"` : t('This note is gone.');
			new Setting(list).setName(item.path.replace(/\.md$/, '')).setDesc(what)
				.addButton((b) => b.setButtonText(t('Put back')).setTooltip(item.lines ? t('Adds the missing lines at the end of the note') : t('Creates the note again')).onClick(() => void this.run('', async () => {
					await putBack(this.plugin, item);
					this.lost = lost.filter((other) => other !== item);
				})));
		}
	}

	private async run(label: string, task: () => Promise<void>): Promise<void> {
		this.working = label;
		this.problem = '';
		this.draw();
		try {
			await task();
		} catch (error) {
			this.problem = saveError(error);
		}
		this.working = '';
		this.backup = await latestBackup(this.plugin);
		this.draw();
	}
}
