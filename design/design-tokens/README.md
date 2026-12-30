# Design tokens

`tokens.json` (W3C design-token shape) is the tool-facing source;
`tokens.css` carries the same foundations and per-lens identity
palettes as CSS custom properties. Foundations are shared; palettes
belong to each lens. External design tools mirror these files from
Git — tokens travel in the repository, so no external account or key
gates a build. See `../DESIGN-STANDARDS.md`.
