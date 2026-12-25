import { App, PluginSettingTab, Setting } from 'obsidian';
import { Language, t } from './i18n';
import type StoryDeckPlugin from './main';
import { DEFAULT_INVERSES, DEFAULT_OPPOSITES, DEFAULT_RULES, parsePairs } from './model/defaults';
import { Rules, SUITS, SUIT_SYMBOL, SUIT_WORD, Suit } from './model/types';
import { ImportModal } from './views/import';
import { languageSetting } from './views/language';

export interface StoryDeckSettings {
	language: Language;
	suits: Record<Suit, { name: string; meaning: string }>;
	aceHigh: boolean;
	statMin: number;
	statMax: number;
	folder: string;
	inverses: string;
	opposites: string;
}

export const DEFAULT_SETTINGS: StoryDeckSettings = {
	language: 'en',
	suits: {
		S: { name: '', meaning: '' }, H: { name: '', meaning: '' }, D: { name: '', meaning: '' }, C: { name: '', meaning: '' },
	},
	aceHigh: true,
	statMin: DEFAULT_RULES.statMin,
	statMax: DEFAULT_RULES.statMax,
	folder: '',
	inverses: DEFAULT_INVERSES,
	opposites: DEFAULT_OPPOSITES,
};

export function rulesFrom(settings: StoryDeckSettings): Rules {
	return {
		statMin: settings.statMin,
		statMax: settings.statMax,
		inverses: parsePairs(settings.inverses),
		opposites: parsePairs(settings.opposites),
	};
}

export class StoryDeckSettingTab extends PluginSettingTab {
	constructor(app: App, private readonly plugin: StoryDeckPlugin) {
		super(app, plugin);
	}

	display(): void {
		const { containerEl, plugin } = this;
		const { settings } = plugin;
		const save = (): void => void plugin.saveSettings();
		containerEl.empty();

		languageSetting(containerEl, plugin, () => this.display());

		new Setting(containerEl).setName(t('Import this vault')).setDesc(t('Sets up notes you already have, with ChatGPT\'s help.'))
			.addButton((b) => b.setButtonText(t('Import')).onClick(() => new ImportModal(plugin).open()));

		new Setting(containerEl).setName(t('Suits')).setDesc(t('What each suit stands for. Shown beside the deck.')).setHeading();
		for (const suit of SUITS) {
			new Setting(containerEl)
				.setName(`${SUIT_SYMBOL[suit]} ${t(SUIT_WORD[suit])}`)
				.addText((input) => input.setPlaceholder(t('Name')).setValue(settings.suits[suit].name).onChange((v) => {
					settings.suits[suit].name = v.trim();
					save();
				}))
				.addText((input) => input.setPlaceholder(t('What it means')).setValue(settings.suits[suit].meaning).onChange((v) => {
					settings.suits[suit].meaning = v.trim();
					save();
				}));
		}
		new Setting(containerEl).setName(t('Ace is the most important rank')).setDesc(t('Turn off to put the ace after the 2.'))
			.addToggle((input) => input.setValue(settings.aceHigh).onChange((v) => {
				settings.aceHigh = v;
				save();
			}));

		new Setting(containerEl).setName(t('Notes')).setHeading();
		const stat = (name: string, key: 'statMin' | 'statMax'): void => {
			new Setting(containerEl).setName(name).addText((input) => {
				input.inputEl.type = 'number';
				input.setValue(String(settings[key])).onChange((v) => {
					if (v.trim() === '' || !Number.isFinite(Number(v))) return;
					settings[key] = Number(v);
					save();
				});
			});
		};
		stat(t('Lowest stat'), 'statMin');
		stat(t('Highest stat'), 'statMax');
		new Setting(containerEl).setName(t('Folder for new notes')).setDesc(t('Leave empty to use Characters, Events and so on at the top of the vault.'))
			.addText((input) => input.setPlaceholder('Story').setValue(settings.folder).onChange((v) => {
				settings.folder = v.trim().replace(/^\/+|\/+$/g, '');
				save();
			}));

		new Setting(containerEl).setName(t('Relationships')).setHeading();
		const pairs = (name: string, desc: string, key: 'inverses' | 'opposites'): void => {
			new Setting(containerEl).setName(name).setDesc(desc).addTextArea((input) => {
				input.inputEl.rows = 7;
				input.setValue(settings[key]).onChange((v) => {
					settings[key] = v;
					save();
				});
			});
		};
		pairs(t('Two sides of one relationship'), t('One pair per line, like "mentor of = student of".'), 'inverses');
		pairs(t('Can\'t both be true'), t('One pair per line, like "ally of = enemy of".'), 'opposites');
	}
}
