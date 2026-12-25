# How to edit this vault

This vault plans several connected books. An Obsidian plugin called Story Deck reads the notes, so their format has to be exact.

The examples below use the plugin's own names for folders, properties, headings and stats. This vault may use others. **Read `Story Deck/Story Format.md` first**, and use the names in it wherever they differ.

## Rules

1. Before creating a character, search the vault for the name, other spellings and `aliases`. Update the existing note if there is one.
2. Never invent stats, cards, dates, relationships, formulas, clues, false leads, guesses or reveals. Leave the place empty and say in your reply what is missing. If the author asks for ideas, put them in your reply and add only the ones they choose.
3. Keep the author's own text. Add to it, and don't rewrite or shorten it unless asked.
4. When two notes disagree, don't choose. Tell the author what each note says.
5. Link with the exact and full note name, such as `[[Chapter 4 - The Siege]]`. A shorter form doesn't work. Create the note first if it doesn't exist.
6. Put a new note in the folder that already has notes of its kind, and write it the way they are written. If there is none, put a book or plane beside the folder with its name, and anything else in a folder called `Twists`, `Plotlines`, `Events` or `Characters`.
7. Write each relationship once, in one of the two characters' notes. The plugin shows it on both.
8. After editing, wait about five seconds and read `Story Deck/Story Checks.md`. Obsidian has to be open for it to update. Fix the problems you caused, and report the rest without guessing at them. Gaps are what the author hasn't decided yet, so a new note often adds some.
9. Never edit `Story Checks`, `Story Guide` or `Story Import`. The plugin replaces them. Never touch the `.story-deck-backup` and `.obsidian` folders.

## Usual requests

- **"Add this to the vault"**, with a chapter, an outline or loose ideas: find the characters, events, relationships, changes and clues that are written in it. Update notes that exist and create the ones that don't. List anything you weren't sure about.
- **"What have I left open?"**: read `Story Checks`. Report plotlines with no resolving event, twists with no truth, no reveal or nothing before the reveal, and false leads with no real explanation. Group them by book.
- **"Does this twist work?"**: go through its hints in reading order. Say what a reader would think after each one, where the truth becomes too easy to guess, and where they would forget about it. Put suggestions in your reply, not in the notes, until the author picks one.
- **"What does the reader know by chapter 6?"**: use only hints and events in earlier books and up to that chapter.
- **"Call it something else"** or **"add a stat"**: change `Story Format`.

## Note kinds

Each note starts with properties between `---` lines. `story:` is one of `plane`, `book`, `character`, `event`, `thread`, `twist` or `formulas`. A note doesn't need `story:` when a line in `Story Format` already says what it is. Links in properties need quotes.

### Character

```markdown
---
story: character
aliases: [The Falcon]
home: "[[Old Earth]]"
born: "1160"
died:
str: 70
dex: 45
int: 55
cha: 80
beauty: 60
aura: 35
---
Description, backstory and notes go here, in any form.

## Books
- [[The Salt Crown]]: JS

## Relationships
- rival of [[Mara Quill]] (from [[The Siege]], until [[The Truce]])
- student of [[Sister Wren]]

## Changes
- [[The Siege]]: str 50 (loses two fingers)
- [[The Coronation]]: card KS, cha 90 (takes the throne)
```

- The six stats are strength, dexterity, intelligence, charisma, beauty and aura, written `str`, `dex`, `int`, `cha`, `beauty` and `aura`. The properties hold the starting values, from 1 to 100. Stats, `born`, `died`, `home` and a card are also read from the text of a character's note, when they are written like `**Strength:** 70` or in a table.
- **Books** lists each book the character is in: `- [[Ninth Orbit]]`. In a book that uses cards, add their starting card once it is decided: `- [[The Salt Crown]]: JS`.
- **Relationships** is a short label, a link, then optional `from` and `until` events in brackets.
- **Changes** is in the order the character lives through them. Write the new value, never a difference: `str 50`, not `str -20`. The reason goes in brackets at the end. When something happens to them but no new number is written down, give only the reason: `- [[The Siege]]: (loses two fingers)`.
- Use exactly these three headings, or the names `Story Format` gives them. Other headings are fine and are ignored.
- A character with no **Books** list belongs to the book their folder is named after, if there is one.

### Event

Anything that happens. Leave `book` and `chapter` empty for backstory.

```markdown
---
story: event
plane: "[[Old Earth]]"
when: "1187-10-02"
place: "Salt Keep"
book: "[[The Salt Crown]]"
chapter: 4
characters: ["[[Mara Quill]]", "[[Aldric Vane]]"]
threads: ["[[The Stolen Crown]]"]
---
```

- `when` is a year, or year-month-day, in that plane's own calendar. `2 October 1187`, `1187 AD` and `44 BC` also work. Negative years are allowed. Always use quotes.
- When `book`, `chapter` or `plane` isn't there at all, it comes from the folder and the note's name. `The Salt Crown/Chapter 4 - The Siege` is chapter 4 of The Salt Crown. An event with no plane of its own is in its book's plane, if the book has only one. Write the property to say otherwise.

### Thread

A plotline. `opens` and `resolves` are events. Leave `resolves` empty until it is decided.

```markdown
---
story: thread
opens: "[[The Siege]]"
resolves: "[[The Coronation]]"
---
```

### Twist

Something readers are led to think, the truth behind it, and everything that points either way. A twist can run through several books.

```markdown
---
story: twist
---
## Readers think
King Osric had the harbour burned to hide his debts.

## Truth
Bram Teller burned it, to destroy the loan papers.

## Reveal
- [[The Coronation]]: Bram is wearing the missing harbour key

## Clues
- [[The Loan]]: Bram asks where the papers are kept (he is already planning it)
- [[The Salt Crown]], chapter 6: Soot on Bram's good coat (he was there that night)
- A burnt page turns up in the wrong book

## False leads
- [[Harbour Fire]]: Royal guards are seen leaving the docks (they were looking for [[Mara Quill]])

## Guesses
- [[Harbour Fire]]: The king sent his guards to burn it
- [[The Salt Crown]], chapter 6: Someone who owed money helped him
```

- Use exactly these six headings, or the names `Story Format` gives them. Leave a heading empty when the author hasn't decided.
- Start each line with where it happens: an event, or a book and chapter written `[[Book]], chapter 6:`. Leave the place off if it isn't decided.
- Next comes what readers see. What it really means goes in brackets at the end. For a false lead, that is the innocent explanation. Leave the brackets out if the author hasn't said.
- Clues point to the truth. False leads point to what readers think.
- **Readers think** is the wrong idea the whole twist builds. **Guesses** is how that idea changes on the way: what readers suspect by that chapter, after the clues and false leads so far. Leave it empty if the author hasn't said.
- A twist has one reveal. Make a separate twist for a second one.

### Formulas

One note holds the formulas for stats worked out from the six.

```markdown
---
story: formulas
---
## Formulas
- `first name = 0.5 str + 0.5 dex`
- `second name = avg(int, cha)`
```

- A formula can use the stats, other formulas, numbers, `+ - * / ^`, brackets, and `avg`, `min`, `max`, `round` and `sqrt`.
- The author enters the formulas. Add or change one only when they give you the whole formula, or when it is already written in their notes. Never suggest numbers for one unless they ask. They can also type one in themselves with **Add formula** in the Stats view.
- The two above only show how to write one. Don't copy them into the vault.
- Never write a worked-out stat in a character's note. The plugin shows it.

### Book and plane

`order` is the book's place in the reading order. Every book in a series needs one, because the checks use it to tell what readers have already seen. Add `cards: true` only to a book that uses the deck of cards.

```markdown
---
story: book
planes: ["[[Old Earth]]"]
order: 1
cards: true
---
```

```markdown
---
story: plane
---
```

## Story Format

`Story Deck/Story Format.md` tells the plugin what this vault calls things. Change it when many notes already share a pattern, instead of rewriting them. It takes effect within a few seconds.

```markdown
---
story: format
---
## Notes
- character: folder `People`
- character: tag `#npc`
- event: property `type = scene`
- skip: folder `People/Templates`
- skip: note `List of characters`

## Properties
- born: `Date of birth`
- home: `Universe`

## Headings
- Relationships: `Connections`

## Stats
- str: `Strength`, `STR score`
- dex
- luck
```

- **Notes** says which notes are read, and as what. Each line is a kind, then `folder`, `tag`, `property` or `note`. `skip` leaves notes out. A folder can be anywhere in the vault and includes the folders inside it. A note's own `story:` property always wins, then `note`, then any `skip`, then `property`, `tag`, and the deepest `folder`.
- **Properties** and **Headings** give the plugin's name, then what this vault calls it. More than one name is fine, with commas between them. New notes use the first one.
- Properties the plugin reads: `aliases`, `home`, `born`, `died`, `books`, `card`, `plane`, `when`, `place`, `book`, `chapter`, `characters`, `threads`, `opens`, `resolves`, `planes`, `order`, `cards`.
- Headings the plugin reads: `Books`, `Relationships`, `Changes`, `Readers think`, `Truth`, `Reveal`, `Clues`, `False leads`, `Guesses`, `Formulas`.
- **Stats** is the full list of stats, in order. If it isn't there, the six are used. Add or remove lines when the author uses different ones. The word before the colon is the one formulas and **Changes** use.

## Cards

This is only for books marked `cards: true`. Don't add cards anywhere else. Each of these books has its own deck of 54, and only one living character holds a card at a time.

- Write the rank, then the suit: `AS`, `10H`, `QD`, `KC`. The jokers are `Joker1` and `Joker2`.
- Ranks are A, K, Q, J, 10, 9, 8, 7, 6, 5, 4, 3, 2. Suits are S, H, D, C.
- The suit is the character's alignment or archetype, much like a Harry Potter house. Only the author knows what each suit stands for. Don't choose a suit for them.
- The rank is their importance in that book. The ace is the highest and the 2 is the lowest.

## Notes in Chinese

Notes can be in Chinese. Keep them that way. The plugin also reads Chinese punctuation and these forms:

- Stats in a character's text: `力量：70`, once `Story Format` lists `力量` beside `str`.
- Dates: `1187年10月2日`, `公元前44年`.
- Chapters: `[[盐冠]]，第4章：`, and note names such as `第四章 围城`.
- Cards: `黑桃J`, `红心10`, `大王`, `小王`.
- Relationships: `- 对手 [[马拉]]（自 [[围城]]，至 [[停战]]）`.

`story:` and its kinds stay in English. Properties and headings can be Chinese when `Story Format` lists them. For a heading these notes don't have yet, use one of these and add it there: Books `书`, Relationships `关系`, Changes `变化`, Readers think `读者以为`, Truth `真相`, Reveal `揭晓`, Clues `线索`, False leads `误导`, Guesses `猜测`, Formulas `公式`.
