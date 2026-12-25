---
name: story-deck
description: Install Story Deck in an author's Obsidian vault, import their existing notes, and add or change characters, events, books, planes, plotlines, relationships, stats, cards, clues, false leads and reveals. Use for any request about planning or checking books in a vault that has Story Deck, or that should have it.
---

# Story Deck

Story Deck is an Obsidian plugin for planning several connected books. It reads ordinary notes, so editing the notes in the right format is how you change what it shows. It has no AI in it. You do the writing and it does the checking.

You have to be able to read and write files in the vault's folder. The vault is the folder that has `.obsidian` in it. If you can't reach it, say so and ask the author to give you access. Don't work from pasted notes and claim the vault was changed.

Answer in the language the author writes in. Keep their names, headings and properties the way the vault already has them.

## Which job this is

| What you find in the vault | Do this |
|---|---|
| No `.obsidian/plugins/story-deck` folder | **Install** |
| The plugin is there, and the author wants their existing notes in it | **Import** |
| `Story Deck/Story Checks.md` lists their notes as read | **Everyday editing** |

## Install

Skip this job when `.obsidian/plugins/story-deck` is already there, unless the author asks for an update. For an update, compare `version` in the two `manifest.json` files, do step 1 only if this skill's is newer, and ask the author to turn the plugin off and on again.

1. Copy `main.js`, `manifest.json` and `styles.css` from `assets/plugin/` in this skill into `.obsidian/plugins/story-deck/` in the vault. Leave `data.json` alone, because it holds the author's settings. Change nothing else in `.obsidian`.
2. Ask the author to do the part you can't: open **Settings → Community plugins**, turn community plugins on if they are off, click the refresh icon beside **Installed plugins**, and turn on **Story Deck**.
3. A window called **Import this vault** opens the first time. It is also in the command list (Ctrl+P, or Cmd+P on a Mac). Ask the author to click **Get ready** there and to tell you when it is done.

## Import

Read `Story Deck/Story Import.md` in the vault and do what it says. It has the full steps and a survey of this vault.

If that note isn't there, the author hasn't clicked **Get ready** yet. Wait for it, because that click also makes the backup.

## Everyday editing

1. Read `Story Deck/Story Guide.md` in the vault. It matches the installed version. If it isn't there, read `references/guide.md`.
2. Read `Story Deck/Story Format.md`, if there is one, for the names this vault uses.
3. Make the change. The guide says how to handle the usual requests.
4. Wait about five seconds, read `Story Deck/Story Checks.md`, and fix any problem you caused.
5. Tell the author which notes you changed and what you still need from them.

To change what the plugin reads or what it calls things, edit `Story Format`. Never edit the plugin's own files.
