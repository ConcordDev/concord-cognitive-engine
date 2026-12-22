# App Maker: folded lenses

App Maker has no product sheet yet; when `docs/lens-specs/app-maker-product-sheet.md` is written, it absorbs this file under "## Folded lenses".

App Maker's navigation today (`app/lenses/app-maker/page.tsx`, `components/app-maker/AppBuilderStudio.tsx`): the views Studio, Compute, Apps and Packages, and inside Studio the tabs Editor, Data Model, Workflows, Connectors, Components, Quests, Preview, Deploy and History. The forge fold adds two Studio tabs, **Ask** and **Code**, used when an app was started by describing it.

## Folded lenses

### custom (from STANDALONE_APPS_SORT)

| Capability | Where it lives |
|---|---|
| Bind a widget to a Concord action or a REST URL and test that it answers (`bindingCreate`, `bindingList`, `bindingDelete`, `bindingTest`) | Studio, Connectors, as a "Concord action" kind beside REST; the element side uses the Editor's Data binding |
| Button click runs an action and refreshes a widget (`wiringCreate`, `wiringList`, `wiringDelete`) | Studio, Workflows, with "refresh an element" as a step |
| Publish an app into your own Concord menu, and take it back (`publish`, `unpublish`, `publishedList`) | Studio, Deploy, as an "Add to my Concord menu" target |
| Export and import an app file (`exportCanvas`, `importCanvas`) | Apps view, Export and Import |
| Field rules and checking test records against them (`evaluateSchema`, `validateData`) | Studio, Data Model, Rules |
| Fill a template from a record, and field transforms (`templateRender`, `transformData`) | Studio, Workflows, as "Fill a template" and "Transform fields" steps |
| Public GitHub gists as starting points (`PublicGistGallery`) | Packages view, a Gists section beside npm search |

Dropped: `palette`, `canvasList`, `canvasGet`, `canvasCreate`, `canvasSave`, `canvasDelete` and `previewRender` (a second canvas and preview; the Editor and Preview tabs do this with pages, data binding and workflows). Existing canvases need a one-time import as App Maker pages.

### forge (from STANDALONE_APPS_SORT)

| Capability | Where it lives |
|---|---|
| Start an app by describing it or from a screenshot (`createProject`, `fromImage`, `list` templates) | Apps view, "Describe an app" beside the starter templates |
| Your described apps, resume and delete (`listProjects`, `deleteProject`) | Apps view, the app list |
| Refine by asking, with the conversation kept (`refine`, `thread`) | Studio, Ask (new tab) |
| Generated files, regenerate one part, the 13-part generator settings, validate (`files`, `regenerateSection`, `workbench-config-get`, `workbench-config-save`, `sections`, `generate`, `validate`) | Studio, Code (new tab), with "Open in Code" to hand the files to Proof |
| Versions, diff between two, restore (`versions`, `diff`, `restoreVersion`) | Studio, History |
| Live preview in a sandbox (`sandbox`) | Studio, Preview |
| Share link that opens read-only (`share`, `openShare`) | Studio, Deploy, Share link |
| Publish the app as a DTU (`PublishForgeAppDialog`, `forge_marketplace.mint`) | Studio, Deploy, free publish only; the price tiers wait on payments |

Dropped: `manual`, `hybrid`, `auto`, `fromSource` (the older prompt-to-knowledge-unit forge, unrelated to apps; it goes to Mind of Concord with the DTU tools); `verify_constraints` (a server-side publish check with no user job).

Note: maker is not here. Its page is a bench of "makes" (a name and a spec of materials and steps), not an app builder, so it goes to Home's DIY build workshop. The old `components/maker/` builder files are mounted nowhere and are copies of App Maker's builder.
