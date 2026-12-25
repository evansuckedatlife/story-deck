# Story Deck

Story Deck is an Obsidian plugin for planning several connected books. It reads your ordinary Markdown notes and shows the foreshadowing, the plot, the characters and how they connect. It also lists contradictions, such as a character who appears after dying.

It works in English and Simplified Chinese.

![One twist on its board, with clues, false leads and guesses in chapter order](vault-kit/pictures/board.png)

## What it does

- **Foreshadowing:** a row for each twist, with its clues, false leads, guesses and reveal in reading order across all your books. Open a twist as a board and step through what readers believe, chapter by chapter.
- **Plot:** plotlines by chapter or by date. Drag events to move them, and rest the pointer on one to see its details.
- **Connections:** a map of your characters and their relationships at any point in the story, grouped by world.
- **Stats:** each character's numbers, how they change over the story, and your own formulas for working out new ones.
- **Deck:** for a book that gives each character a playing card.
- **Checks:** contradictions and gaps, each linked to its note.

![The plot table, with a card showing the details of one event](vault-kit/pictures/hover.png)

## Install

1. Download `Story-Deck.zip` from the [latest release](https://github.com/evansuckedatlife/story-deck/releases/latest) and unzip it.
2. Open `Start here.html` and follow the steps.

Try it on a copy of your vault first.

## Using it with an AI

The plugin has no AI in it and never goes online. It is made to work alongside an assistant that can edit files in your vault, such as Codex or Google Antigravity.

Click **Get ready** in the import window. It backs up every note, then adds instructions and a skill to your vault. The assistant uses those to bring in notes you already have, and to add new chapters later. **Check** compares every note with the backup and can put back anything that went missing.

The note format is in [`guide.md`](vault-kit/skill/references/guide.md).

## What has been tested

Story Deck has been tested in Obsidian 1.15.1 on Windows, with made-up vaults. It hasn't been tested on macOS or on phones. The Chinese text hasn't been reviewed by a native speaker.

## Build it yourself

You need Node.js.

```
npm install
npm test
npm run build
```

`npm run build` also copies the plugin into `test-vault`, a made-up vault with deliberate mistakes for the checks to find. `npm run gift` makes the folder that goes in the release.

## License

[MIT](LICENSE). The built plugin includes [Cytoscape.js](https://github.com/cytoscape/cytoscape.js), which is also under the MIT license.
