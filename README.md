# List to Mermaid

Turn a nested Markdown list — or a note outline — into a Mermaid tree diagram in one step, and convert a diagram back into a list.

选中嵌套列表或标题大纲，右键即可转成 Mermaid 树状图；也能把图转回列表。

## Features

- Right-click a selected list → **Convert to Mermaid tree**
- Right-click a selected heading outline → **Convert heading outline to Mermaid tree**
- Right-click Mermaid source → **Convert Mermaid back to nested list**
- Right-click Mermaid source → **Export as SVG** / **Export as PNG** (saved next to the note)
- Existing export files prompt for confirmation; confirmed exports get a `(1)`, `(2)`… suffix
- All three are also commands, so any hotkey can be bound
- Supports `-`, `*`, `+` and ordered lists (`1.`, `1)`); heading levels `#`–`######`
- Skips frontmatter and code fences when reading headings
- Handles spaces or tabs for indentation, multiple roots, and multi-line selection
- Escapes special characters in labels (`"`, `|`) so the diagram never breaks
- Reverse conversion is lossless for trees; multi-parent and cyclic graphs degrade gracefully with a notice
- Options: direction (TD / LR / BT / RL), node shape, edge curve, color scheme
- **Soft palette** colors nodes by depth and switches between light and dark themes automatically
- Optional centering for all rendered Mermaid diagrams
- Interface follows Obsidian's language: Chinese when Obsidian runs in Chinese, English otherwise

## Usage

### List → Mermaid

Given a list:

```markdown
- Project
  - Requirements
    - Login
  - Design
```

Select it, right-click, choose **Convert to Mermaid tree**. You get:

````markdown
```mermaid
%%{init: {"flowchart": {"curve": "basis", "nodeSpacing": 28, "rankSpacing": 50, "htmlLabels": true}}}%%
graph TD
    n0("Project")
    n1("Requirements")
    n2("Login")
    n3("Design")
    n0 --> n1
    n1 --> n2
    n0 --> n3
```
````

### Headings → Mermaid

Given an outline:

```markdown
# Chapter 1
## 1.1 Basics
### 1.1.1 Details
## 1.2 More
# Chapter 2
```

Select it, right-click, choose **Convert heading outline to Mermaid tree**.

### Mermaid → List / Headings

Select a Mermaid flowchart (or a block of `a --> b` edges) and choose either:

- **Mermaid 转回嵌套列表** → nested bullet list
- **Mermaid 转回标题大纲** → heading outline (`#` / `##` / `###` by depth)

```markdown
- Project
  - Requirements
    - Login
  - Design
```

Note: a tree loses the original heading levels, so `#` jumping straight to `###` comes back as `# → ## → ###`. Multi-parent and cyclic graphs degrade to parallel items with a notice.

### Export SVG / PNG

Select the Mermaid block (with or without the fence) and right-click:

- **Export as SVG** → `<note name>-diagram.svg`
- **Export as PNG** → `<note name>-diagram.png` (2× resolution, white background)

Files are written next to the current note. If a file with that name already exists, a dialog asks before writing; confirmed exports become `-diagram(1).svg`, `-diagram(2).svg`, and so on. PNG rendering needs an Electron canvas, so it is desktop only.

## Hotkey

Settings → Hotkeys → search for **Mermaid tree** / **Mermaid back** → assign a hotkey.

## Settings

| Setting | Options | Default |
| --- | --- | --- |
| Direction | Top-down / Left-right / Bottom-up / Right-left | Top-down |
| Node shape | Rounded / Stadium / Rectangle | Rounded |
| Edge curve | Basis / Step / Linear | Basis |
| Color scheme | Follow theme / Soft palette | Follow theme |
| Center diagrams | On / Off | On |
| Insert mode | Replace selection / Append | Replace |
| Wrap in code fence | On / Off | On |

## Installation (manual)

1. Copy this folder to `<your-vault>/.obsidian/plugins/list-to-mermaid/`
2. Open **Settings → Community plugins**, disable Restricted mode if needed
3. Enable **List to Mermaid**

## License

MIT
