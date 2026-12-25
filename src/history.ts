import { App, TFile } from 'obsidian';
import { t } from './i18n';
import { noteName } from './model/text';

interface Written {
	path: string;
	/** Null when the note was made by this change. */
	before: string | null;
	after: string;
}

export interface Step {
	/** Such as "Moved The Siege." */
	done: string;
	files: Written[];
}

const MOST_STEPS = 50;

/** What the plugin has written since it started, so that each change can be taken back. */
export class History {
	private readonly steps: Step[] = [];
	private current: Step | null = null;
	private last: Promise<unknown> = Promise.resolve();

	constructor(private readonly app: App) {}

	/** Runs one change after any that are still being saved, and remembers what it writes. */
	act<T>(done: string, run: () => Promise<T>): Promise<T> {
		return this.queue(async () => {
			const step: Step = { done, files: [] };
			this.current = step;
			try {
				return await run();
			} finally {
				this.current = null;
				if (step.files.length > 0) this.steps.push(step);
				if (this.steps.length > MOST_STEPS) this.steps.shift();
			}
		});
	}

	/** Called for every note the plugin writes. */
	wrote(path: string, before: string | null, after: string): void {
		if (!this.current || before === after) return;
		const same = this.current.files.find((file) => file.path === path);
		if (same) same.after = after;
		else this.current.files.push({ path, before, after });
	}

	moved(oldPath: string, path: string): void {
		for (const { files } of this.steps) for (const file of files) if (file.path === oldPath) file.path = path;
	}

	/** The last change that wrote something. */
	get latest(): Step | undefined {
		return this.steps[this.steps.length - 1];
	}

	/** Takes back this change, or the last one, and says what happened. A note that was edited since is never overwritten. */
	undo(chosen?: Step): Promise<string> {
		return this.queue(async () => {
			const step = chosen ?? this.latest;
			const at = step ? this.steps.indexOf(step) : -1;
			if (at >= 0) this.steps.splice(at, 1);
			if (!step || at < 0) return t('There is nothing to undo.');
			const { vault, fileManager } = this.app;
			const files: { file: TFile; written: Written }[] = [];
			for (const written of step.files) {
				const file = vault.getAbstractFileByPath(written.path);
				if (!(file instanceof TFile) || (await vault.read(file)) !== written.after) {
					return t('{note} has changed since then, so nothing was undone.', { note: noteName(written.path) });
				}
				files.push({ file, written });
			}
			for (const { file, written: { before, after } } of files) {
				// Obsidian before 1.6.6 has no setting for this.
				if (before === null) await (fileManager.trashFile ? fileManager.trashFile(file) : vault.trash(file, true));
				else await vault.process(file, (now) => (now === after ? before : now));
			}
			return t('Undone: {done}', { done: step.done });
		});
	}

	private queue<T>(run: () => Promise<T>): Promise<T> {
		const result = this.last.then(run);
		this.last = result.catch(() => undefined);
		return result;
	}
}
