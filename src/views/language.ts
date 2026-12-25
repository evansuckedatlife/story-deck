import { Setting } from 'obsidian';
import { LANGUAGES, Language } from '../i18n';
import type StoryDeckPlugin from '../main';

/** Its name is in both languages, so it can be found from either. */
export function languageSetting(el: HTMLElement, plugin: StoryDeckPlugin, redraw: () => void): void {
	new Setting(el).setName('Language / 语言').addDropdown((d) => d.addOptions(LANGUAGES).setValue(plugin.settings.language).onChange(async (v) => {
		await plugin.useLanguage(v as Language);
		redraw();
	}));
}
