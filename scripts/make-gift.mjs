// Fills gift/ with what goes on his computers: the plugin, the ChatGPT skill as a zip, and the page that explains both.
import { copyFileSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { crc32, deflateRawSync } from 'node:zlib';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const PLUGIN = ['main.js', 'manifest.json', 'styles.css'];

/** A plain zip, so the build needs nothing installed. Names use "/" on every system. */
function zip(files) {
	const [parts, index] = [[], []];
	let at = 0;
	for (const [name, data] of files) {
		const [path, packed] = [Buffer.from(name, 'utf8'), deflateRawSync(data, { level: 9 })];
		const about = Buffer.alloc(26);
		about.writeUInt16LE(20, 0); // version needed
		about.writeUInt16LE(0x0800, 2); // names are UTF-8
		about.writeUInt16LE(8, 4); // deflate
		about.writeUInt16LE(0x5d99, 8); // a fixed date, so the same files give the same zip
		about.writeUInt32LE(crc32(data), 10);
		about.writeUInt32LE(packed.length, 14);
		about.writeUInt32LE(data.length, 18);
		about.writeUInt16LE(path.length, 22);
		const entry = Buffer.concat([Buffer.from('PK\x03\x04', 'latin1'), about, path, packed]);
		const listing = Buffer.alloc(14);
		listing.writeUInt32LE(at, 10);
		index.push(Buffer.concat([Buffer.from('PK\x01\x02\x14\x00', 'latin1'), about, listing, path]));
		parts.push(entry);
		at += entry.length;
	}
	const listed = Buffer.concat(index);
	const end = Buffer.alloc(22);
	end.write('PK\x05\x06', 0, 'latin1');
	end.writeUInt16LE(files.length, 8);
	end.writeUInt16LE(files.length, 10);
	end.writeUInt32LE(listed.length, 12);
	end.writeUInt32LE(at, 16);
	return Buffer.concat([...parts, listed, end]);
}

const gift = join(root, 'gift');
mkdirSync(join(gift, 'story-deck'), { recursive: true });
for (const file of PLUGIN) copyFileSync(join(root, file), join(gift, 'story-deck', file));
// The pictures go inside the page, so it is one file that can't lose them.
const page = readFileSync(join(root, 'vault-kit/start-here.html'), 'utf8')
	.replace(/src="(pictures\/[\w-]+\.png)"/g, (_, path) => `src="data:image/png;base64,${readFileSync(join(root, 'vault-kit', path)).toString('base64')}"`);
writeFileSync(join(gift, 'Start here.html'), page);

const skill = join(root, 'vault-kit/skill');
const text = readdirSync(skill, { recursive: true, encoding: 'utf8', withFileTypes: true }).filter((f) => f.isFile())
	.map((f) => join(f.parentPath, f.name)).map((path) => [path.slice(skill.length + 1).replace(/\\/g, '/'), readFileSync(path)]);
const files = [...text, ...PLUGIN.map((file) => [`assets/plugin/${file}`, readFileSync(join(root, file))])].sort(([a], [b]) => (a < b ? -1 : 1));
writeFileSync(join(gift, 'story-deck-skill.zip'), zip(files.map(([name, data]) => [`story-deck/${name}`, data])));
console.log(`gift/ is ready: version ${JSON.parse(readFileSync(join(root, 'manifest.json'), 'utf8')).version}, ${files.length} files in the skill`);
