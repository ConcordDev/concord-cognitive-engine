# Art (The Atelier): folded lenses

Art has no product sheet yet; when `docs/lens-specs/art-product-sheet.md` is written, it absorbs this file under "## Folded lenses".

The Atelier's navigation today (`components/art/atelier/Atelier.tsx`, `ArtCanvas.tsx`): the easel, the brush tray, the mixing slab, the studio wall (Layers, References with Your boards and Museums, Colour, Tools, Notes), the Pieces drawer and Put on sale. The fold adds a **Fractal** panel on the studio wall's Tools.

## Folded lenses

### fractal (from STANDALONE_APPS_SORT)

| Capability | Where it lives |
|---|---|
| Explore Mandelbrot, Julia, Burning Ship, Tricorn and Multibrot with zoom and pan, colour schemes (`render`, `paletteFor`) | Studio wall, Tools, Fractal panel, with "Place as layer" onto the open piece |
| Orbit of a clicked point (`orbit`) | Fractal panel, Orbit |
| 3D Mandelbulb view (`mandelbulb`) | Fractal panel, 3D |
| Zoom animation between two views (`zoomPath`) | Fractal panel, Zoom |
| High-resolution render and render history (`recordRender`, `listRenders`) | Fractal panel, Renders; a render can also go to the Pieces drawer as a new piece |
| Presets: save, load, delete, import, export (`savePreset`, `listPresets`, `deletePreset`, `importPreset`, `exportPreset`) | Fractal panel, Presets |
| Measure the current view: dimension, self-similarity, complexity (`fractalDimension`, `selfSimilarity`, `complexityMeasure`) | Fractal panel, "Measure this view" |
| Generative art tools on GitHub (`FractalRepos`) | Studio wall, References, a "Generative tools" list beside Museums |

Not here: artistry (a Behance-style portfolio network) goes to Social, not Art.
