# Colour Scheme

The admin UI defines semantic colours in [index.css](../ui/src/index.css)
and exposes them through [Tailwind](../ui/tailwind.config.js).

## The Palette

Values are HSL triples from the UI stylesheet. The paired foreground tokens
keep text tied to the surface it appears on.

### Background scale

| Token | HSL | Use |
|---|---|---|
| `background` | `220.00 17.65% 96.67%` | Main page |
| `sidebar` | `210.00 25.00% 98.43%` | Navigation |
| `card`, `popover` | `0 0% 100%` | Panels and floating surfaces |
| `muted` | `216.00 16.13% 93.92%` | Subdued surfaces |

### Brand / interactive

| Token | HSL | Use |
|---|---|---|
| `primary` | `225.00 13.79% 11.37%` | Primary actions |
| `secondary` | `222.86 17.07% 91.96%` | Secondary actions |
| `accent` | `220.00 24.32% 92.75%` | Interactive surfaces |
| `ring` | `214.80 23.81% 41.18%` | Focus indication |

### Text

Use `foreground` for default text and `muted-foreground` for secondary
text. Use a surface's matching foreground token for actions and panels.

### Border

Use `border` for dividers and `input` for form control boundaries.

### Status

Use `success` for completed states, `warning` for caution, and
`destructive` for destructive actions and errors.

## Contrast

Check text and focus contrast against the actual component background.
Pair status colours with a label or icon so the meaning is readable without
colour.

## Rules

Reuse existing semantic classes and UI components before adding a colour.
The admin UI palette and generated e-paper palette are separate. Use
[the output processor](../src/generation/einkProcessorLab.ts) and the screen
display settings when changing a generated PNG's colour handling.
