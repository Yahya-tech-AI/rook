# Rook brand guide

![Rook banner](banner.svg)

## 1. Brand at a glance

| | |
| --- | --- |
| **Name** | Rook |
| **Command** | `rook` |
| **Essence** | Quietly capable. |
| **Tagline** | Your command line, handled. |
| **Descriptor** | An agent in your terminal. Offline or online. |
| **Category** | Agentic terminal coding assistant for PCs and laptops |
| **Audience** | Developers, makers, and technical teams who want useful AI help in the terminal without losing control, privacy, or speed |
| **Personality** | Steady, direct, resourceful, candid |

### Positioning

Rook is the terminal agent for people who want useful work done without the noise. It runs with a local model when the internet is gone, and with a cloud model when you need more reach. It shows each step and asks before it changes files or runs commands.

### The name

A rook is the chess piece that guards the back rank. It is not flashy. It is dependable, always on the board, and strong when the position gets tight. That is the promise: Rook watches your back rank while you work.

The logo turns the rook into a block-built tower and carves a terminal prompt (`>_`) into its body. The coral underscore is the cursor. Old strategy, new command line.

### One-liners

- **Tagline:** Your command line, handled.
- **Short description (25 words):** Rook is an agentic terminal assistant for PCs and laptops. It edits files, runs checks, and asks before it acts, with local and online models.
- **Elevator version (60 words):** Rook is an agentic terminal assistant that works offline and online. Point it at a task and it reads your project, uses focused tools, and shows each step. It asks before it writes files or runs commands. Use a local Ollama model when you are offline, or switch to a cloud model through an OpenAI-compatible API when you need more reach.

## 2. Logo system

### Files

| File | Use |
| --- | --- |
| `logo-mark.svg` | App icon, favicon, avatar, small placements, dark or light backgrounds |
| `favicon.svg` | Browser tab icon and compact site icon |
| `logo-wordmark-on-dark.svg` | "Rook" wordmark only, for dark backgrounds |
| `logo-wordmark-on-light.svg` | "Rook" wordmark only, for light backgrounds |
| `logo-lockup-on-dark.svg` | Primary horizontal lockup with tagline, for dark backgrounds |
| `logo-lockup-on-light.svg` | Horizontal lockup with tagline, for light backgrounds |
| `banner.svg` | README hero, repository social preview, 1200 × 630 |
| `brand-board.html` | Visual overview of the full identity |

### Construction

- **Mark:** a rounded Ink tile with a Parchment chess rook built from simple blocks. A terminal prompt is cut into the tower body in Ink. The underscore is Signal Coral. The tile has a 1.5 px `#2B3D36` inner keyline.
- **Wordmark:** "Rook" set in a bold serif with tight tracking. The serif gives the name a calm, editorial, strategic feel. The terminal gets its energy from the mark and the mono tagline.
- **Lockup:** mark at left, wordmark at right, tagline in small uppercase mono under the wordmark. Do not stack the lockup vertically.

### Clear space and minimum size

- Keep clear space around the mark equal to at least 25% of its width on every side.
- Keep clear space around the lockup equal to at least the height of the rook's top crenellation (about 12% of the mark width).
- Minimum mark size: 24 px on screen, 8 mm in print.
- Minimum horizontal lockup width: 240 px on screen. Below that, use the mark alone.

### Color variants

- Use **on-dark** files on Rook Ink, Board Panel, photography with a dark scrim, or any dark surface that keeps strong contrast.
- Use **on-light** files on Parchment or white.
- Do not place the primary mark on busy photos. Use a solid tile or a dark scrim.
- The mark always keeps its Ink tile and Parchment rook. Do not flatten it to one color or remove the coral cursor.

### Logo do nots

- Do not stretch, squeeze, rotate, or skew the logo.
- Do not change the order of the elements or add words inside the lockup.
- Do not recolor the rook or the coral cursor.
- Do not add drop shadows, glows, bevels, or outlines.
- Do not set the name in all caps or add a space ("R ook").
- Do not use the ASCII terminal banner as a replacement for the SVG logo in marketing.
- Do not use the mark as a generic bullet or pattern.

## 3. Color

Rook pairs deep green-black ink and warm parchment with a sharp coral signal. Colors are tuned for long terminal sessions: calm surfaces, clear type, and one accent that means "here".

| Name | Hex | RGB | Role |
| --- | --- | --- | --- |
| **Rook Ink** | `#0F1B17` | 15, 27, 23 | Primary dark background, primary text on light |
| **Board Panel** | `#172823` | 23, 40, 35 | Raised dark surfaces, terminal windows, cards |
| **Parchment** | `#F4EFE6` | 244, 239, 230 | Primary light background, primary text on dark |
| **Signal Coral** | `#FF7A59` | 255, 122, 89 | Brand accent, cursor, focus, key highlights |
| **Mint** | `#7FE0C4` | 127, 224, 196 | Tool and success accents on dark surfaces |
| **Slate** | `#5C6B64` | 92, 107, 100 | Secondary text and lines on light surfaces |
| **Mist** | `#93A39C` | 147, 163, 156 | Secondary text and labels on dark surfaces |

### Usage ratio

Use roughly 60% dark or light base, 30% text and surfaces, 10% accent.

- **Signal Coral** is for small marks, cursors, active states, and large display moments on dark. It is not for small body text on Parchment.
- **Mint** is for positive tool steps and success on dark. It is not readable on light surfaces as text.
- Use **Slate** for secondary text on light and **Mist** for secondary text on dark.
- Use the neutral keyline `#2B3D36` for borders on dark surfaces.

### Contrast check (WCAG)

| Pair | Ratio | Result |
| --- | --- | --- |
| Parchment `#F4EFE6` on Rook Ink `#0F1B17` | 15.4 : 1 | AAA |
| Signal Coral `#FF7A59` on Rook Ink `#0F1B17` | 6.9 : 1 | AA normal text |
| Mint `#7FE0C4` on Rook Ink `#0F1B17` | 11.2 : 1 | AAA |
| Mist `#93A39C` on Rook Ink `#0F1B17` | 6.7 : 1 | AA normal text |
| Slate `#5C6B64` on Parchment `#F4EFE6` | 4.9 : 1 | AA normal text |
| Signal Coral `#FF7A59` on Parchment `#F4EFE6` | 2.2 : 1 | Large graphics only; never body text |
| Mint `#7FE0C4` on Parchment `#F4EFE6` | 1.4 : 1 | Do not use |

The terminal UI keeps all body text in the terminal's own foreground color so it stays readable on dark and light themes. It uses fixed brand colors only for symbols and large art. In a terminal the user can set `NO_COLOR=1` to turn color off.

## 4. Typography

Rook uses three system font stacks so it works fully offline and on any PC or laptop with no web font download.

| Role | Stack | Use |
| --- | --- | --- |
| **Display serif** | Georgia, "Iowan Old Style", "Palatino Linotype", "Times New Roman", serif | Wordmark, headlines, pull quotes, large statements |
| **Interface sans** | ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, Helvetica, Arial, sans-serif | Body copy, docs, settings, buttons |
| **Terminal mono** | ui-monospace, "Cascadia Code", "SFMono-Regular", Consolas, "Liberation Mono", monospace | Commands, code, labels, status lines, taglines in lockups |

### Type scale

| Level | Size / line height | Face | Notes |
| --- | --- | --- | --- |
| Hero | 64–96 px / 0.98 | Display serif, bold | Tight tracking, sentence case |
| H1 | 40–48 px / 1.08 | Display serif, bold | One per page |
| H2 | 26–30 px / 1.15 | Display serif, bold | Section titles |
| H3 / label | 13–14 px / 1.3 | Terminal mono, uppercase | Letter spacing 0.08em |
| Body | 16–17 px / 1.6 | Interface sans | Maximum 72 characters per line |
| Small | 13–14 px / 1.5 | Interface sans or mono | Captions, footnotes |

### Type rules

- Headlines use sentence case. Example: "A calm agent for a loud terminal."
- Labels are short and uppercase mono, with wide tracking.
- Do not use the serif for dense UI copy or code.
- Do not use more than two weights of any one stack on a single screen.
- Keep code and commands in mono, always. Inline commands use backticks in Markdown.

## 5. Graphic language

- **Grid:** a faint board grid (40 px cells) suggests a chessboard and a terminal grid. Keep it under 5% opacity.
- **Shapes:** rounded rectangles (radius 18–28 px for cards, 4–8 px for tiny UI marks). The rook stays blocky, while the tile and cards stay soft.
- **Lines:** 1–1.5 px keylines in `#2B3D36` on dark. No heavy shadows.
- **Symbols:** `›` for a session prompt, `▸` for a tool step, `✓` and `✗` for outcomes, `·` for a short plan line. Do not add emoji.
- **Imagery:** prefer real terminal captures and simple product diagrams. If a photo is used, keep it dark, calm, and out of the logo's way.
- **Motion:** quick and quiet. A spinner, a cursor blink, a 120–180 ms fade. No bouncing, confetti, or parallax.

## 6. Voice in one line

Calm, direct, quietly capable. Say what changed, how it was checked, and what is not verified. Full guidance and copy bank: [TONE-OF-VOICE.md](TONE-OF-VOICE.md).

## 7. Asset checklist for new material

- Use the current SVG files in this folder. Do not redraw the mark.
- Use Parchment on Ink or Ink on Parchment for body copy.
- Keep Signal Coral for accents and large display text on dark.
- Add the tagline exactly as written. Keep the period.
- Add alt text: `Rook logo`, `Rook — Your command line, handled.`
- Run new copy through the say/don't table in the tone guide.
- Check that every screenshot hides API keys, tokens, and private file paths.
