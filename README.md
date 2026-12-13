# List to Mermaid

Turn a nested Markdown list into a Mermaid tree diagram in one step.

选中一段嵌套列表，右键即可转成 Mermaid 树状图。

## Features

- Right-click a selected list → **Convert to Mermaid tree**
- Also available as a command, so you can bind any hotkey
- Supports `-`, `*`, `+` and ordered lists (`1.`, `1)`)
- Handles spaces or tabs for indentation, multiple roots, and multi-line selection
- Escapes special characters in labels (`"`, `|`) so the diagram never breaks
- Options: direction (TD / LR / BT / RL), node shape, edge curve, color scheme
- **Soft palette** colors nodes by depth and switches between light and dark themes automatically
- Optional centering for all rendered Mermaid diagrams

## Usage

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

## Hotkey

Settings → Hotkeys → search for **Mermaid tree** → assign a hotkey.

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
