import type StoryDeckPlugin from '../main';
import { listed, t } from '../i18n';
import { eventDetails } from '../model/details';
import { showDate } from '../model/story';
import { withoutChapter } from '../model/text';
import { plainText, showPlace } from '../model/twists';
import { HINT_NAME, StoryEvent, Twist } from '../model/types';

const MOST = 4;

/** Draws what the notes say about an event, for a hover card. */
export function eventCard(plugin: StoryDeckPlugin, event: StoryEvent): (el: HTMLElement) => void {
	return (el) => {
		const { planeName, book, characters, threads, hints, changes } = eventDetails(plugin.index.world, event);
		el.createDiv({ text: withoutChapter(event.name), cls: 'story-deck-hover-name' });
		const facts = [book && showPlace({ book, chapter: event.chapter }), event.place?.text, event.when && showDate(event.when), planeName];
		const line = facts.filter(Boolean).join(' · ');
		if (line) el.createDiv({ text: line.charAt(0).toUpperCase() + line.slice(1), cls: 'story-deck-muted' });
		if (event.about) el.createEl('p', { text: event.about });

		const grid = el.createDiv({ cls: 'story-deck-hover-rows' });
		const row = (label: string, lines: string[], before?: (cell: HTMLElement, i: number) => void): void => {
			if (lines.length === 0) return;
			grid.createDiv({ text: label, cls: 'story-deck-muted' });
			const cell = grid.createDiv();
			lines.slice(0, MOST).forEach((text, i) => {
				before?.(cell, i);
				cell.createDiv({ text });
			});
			if (lines.length > MOST) cell.createDiv({ text: t('and {n} more', { n: lines.length - MOST }), cls: 'story-deck-muted' });
		};
		row(t('Characters'), characters.length > 0 ? [listed(characters)] : []);
		row(t('Plotlines'), threads.map(({ thread, opens, resolves }) => {
			const roles = [opens && t('opens here'), resolves && t('resolves here')].filter((role) => role !== false);
			return roles.length > 0 ? t('{name} ({note})', { name: thread.name, note: listed(roles) }) : thread.name;
		}));
		// Each twist is named once, above what this event says about it.
		let named: Twist | null = null;
		row(t('Foreshadowing'), hints.map(({ twist, hint }) => {
			const text = plainText(hint.text || (hint.kind === 'reveal' ? twist.truth : ''));
			return text ? `${t('{label}: ', { label: t(HINT_NAME[hint.kind]) })}${text}` : t(HINT_NAME[hint.kind]);
		}), (cell, i) => {
			const { twist } = hints[i] as (typeof hints)[number];
			if (twist !== named) cell.createDiv({ text: twist.name, cls: 'story-deck-hover-twist' });
			named = twist;
		});
		row(t('Changes'), changes.map(({ character, text }) => `${t('{label}: ', { label: character.name })}${text}`));
		if (!event.about && grid.childElementCount === 0) grid.createDiv({ text: t('Nothing else is written about this yet.'), cls: 'story-deck-muted' });
	};
}
