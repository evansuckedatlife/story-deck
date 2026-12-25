import esbuild from 'esbuild';
import { copyFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { builtinModules } from 'node:module';

const prod = process.argv[2] === 'production';
const testPlugin = 'test-vault/.obsidian/plugins/story-deck';
// Cytoscape is built into main.js, and its license asks for this notice in every copy.
const notice = `/*\nThis file includes Cytoscape.js.\n\n${readFileSync('node_modules/cytoscape/LICENSE', 'utf8').trim()}\n*/`;

// Keeps the plugin inside test-vault in step with every build.
const copyToTestVault = {
	name: 'copy-to-test-vault',
	setup(build) {
		build.onEnd((result) => {
			if (result.errors.length > 0 || !existsSync('test-vault')) return;
			mkdirSync(testPlugin, { recursive: true });
			for (const file of ['main.js', 'manifest.json', 'styles.css']) copyFileSync(file, `${testPlugin}/${file}`);
		});
	},
};

const context = await esbuild.context({
	entryPoints: ['src/main.ts'],
	bundle: true,
	external: ['obsidian', 'electron', '@codemirror/*', '@lezer/*', ...builtinModules],
	loader: { '.md': 'text' },
	format: 'cjs',
	banner: { js: notice },
	target: 'es2021',
	logLevel: 'info',
	sourcemap: prod ? false : 'inline',
	treeShaking: true,
	outfile: 'main.js',
	minify: prod,
	plugins: [copyToTestVault],
});

if (prod) {
	await context.rebuild();
	await context.dispose();
} else {
	await context.watch();
}
