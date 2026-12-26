# App Maker — product sheet

Status: stages 0–5 drafted, identity pitched (owner picks) · last updated 2026-12-17 · builder: open · tester: open

**One line:** build a small working app without writing code: lay out the screens, define the tables, wire the buttons, test it in a live preview, and hand your team a link they can use, or start from a described app and take the code with you.

## 0. Intake

Lenses merged in: `app-maker` (home), `custom`, `forge` (the owner's fold list in `docs/SHELF_LIST.md`; the plan for each is in "Folded lenses" below). `maker` was in the sort's list but failed the three tests and goes to Home's DIY workshop. No row in `docs/SUPER_APPS_MERGE_MAP.md` sends pieces here or takes pieces away. There is no walk dossier yet. `lib/lenses/lens-status.ts:949` already marks `app-maker` as a standalone product.

| Domain | Actions | Keep / merge / move / drop |
|---|---|---|
| app-maker projects and editor (`projectCreate/List/Get/Duplicate/Rename/Delete`, `editorPalette/AddPage/SavePage/DeletePage`) | 10 | **Keep as the core:** one project store, pages with a 12-element palette, drag and resize, props and style |
| app-maker data model (`dataFieldTypes`, `dataAddTable/SaveTable/DeleteTable`, `dataAddRelation/DeleteRelation`) | 6 | Keep: 9 field types, relations. Add a real row store (fix 7) |
| app-maker workflows (`workflowOptions/Save/Delete`) | 3 | Keep: 7 triggers, 8 actions. Custom's wirings and template steps merge in |
| app-maker preview (`previewRender`, `previewBridge`, `previewSessionClose`) | 3 | Keep: a sandboxed iframe (`allow-scripts` only) whose table writes go through the server and are checked against the field types |
| app-maker publish and history (`deployPublish`, `deployStatus`, `versionSnapshot/List/Restore`) | 5 | Keep. Publish is an honest snapshot today; a hosted run link is to build |
| app-maker library and market (`librarySave/List/Delete`, `marketPublish/Browse/Install/Unpublish`) | 7 | Keep, free only; prices wait on payments |
| app-maker connectors and bindings (`connectorKinds/Save/List/Delete/Test`, `dataBindElement/Unbind`, `dataBindings`) | 8 | Keep. Private and loopback hosts are refused on save and on test. Custom's Concord-action binding joins as a kind |
| app-maker quests (`questGraphCreate/List/Get/Delete`, `questNodeSave/Delete`, `questEdgeAdd/Delete`, `questGraphValidate`) | 9 | **Move to Game Design**, into its narrative graph (`narrative-graph`), which does the same branching-story job for the people who write stories. App count unchanged |
| app-maker compute (`scaffoldApp`, `uiComplexity`, `wireframeValidate`) | 3 | Keep the last two as a "Check my app" panel in Preview. **Drop** `scaffoldApp` (a component and route plan; Forge's generator is the code path) |
| custom (`server/domains/custom.js`) | 23 | Merge as listed in Folded lenses: 16 kept in Studio's tabs and the Apps and Packages views, 7 dropped with their second canvas store |
| forge (16 in `server/domains/forge.js`, 9 inline in `server.js`) | 25 | Merge as listed in Folded lenses: Ask and Code tabs, History, Preview, Deploy. `manual`, `hybrid`, `auto`, `fromSource` go to Mind of Concord; `verify_constraints` drops |
| `/api/apps` REST (`server/emergent/app-maker.js`: list, get, create, validate, promote, put) | 6 routes | **Merge** into the one project store. Studio projects are already projected into this list; the Apps view's own records stop being made |

Totals: 54 + 23 + 25 = 102 actions, plus the six `/api/apps` routes and the `/api/forge/*` routes (templates, sections, generate, validate, export, check-avoidance) that `ForgeWorkbench` calls with `fetch`. Forge's capability map counts 13 actions in `forge.js`; it now has 16 (`workbench-config-get`, `workbench-config-save` and `deleteProject` were added).

Surfaces: app-maker's four views stay as the app's frame. Studio (`AppBuilderStudio.tsx`, 1,674 lines) keeps its tabs minus Quests. Compute becomes the Check panel. Apps (`AppsPanel.tsx`) becomes the one app list with the describe-an-app start and import and export. Packages (npm search) keeps, with custom's gists beside it. Custom's `CanvasBuilder` and `DataUtilities` fold into Studio; forge's `ForgeStudio`, `ForgeWorkbench` and `TemplateCatalogue` fold into Ask, Code and the start screen; `ForgeSharedView` becomes the signed-out share page. Shared chrome in the body (`NorthStarFrame`, `LiveIndicator`, `DTUExportButton`, `ConnectiveTissueBar`, `DepthBadge`) comes out under playbook rule 1. The `/lenses/custom` and `/lenses/forge` routes redirect into App Maker; no domain is deleted.

**Fix before ship** (ranked):
1. **The Apps view says "deployed" when nothing is.** `handleDeploy` (`AppsPanel.tsx:157`) creates a draft record in `/api/apps` holding a template name and then shows "deployed". Nothing is built or hosted. Studio's own Deploy tab is honest ("There is no hosted deployment yet"); the Apps view must say the same or go.
2. **The Apps view lists everyone's apps.** `GET /api/apps` returns `listApps()` with no author filter, so every account sees every other account's app names and author keys mixed into "your" list. "Promote" moves an app through draft, published, marketplace and global by its owner alone and emits an `app:published` event, with no review and nothing listed or hosted behind the label.
3. **Forge's preview fakes a run.** `buildSandboxDoc` (`forge.js:237`) prints "$ node index.mjs … database ready … listening" under a file tree. No code runs. Show the files and routes as what they are and say "Download to run it".
4. **"From a screenshot" reads no image.** `fromImage` takes a typed caption and labels and maps keywords to one of five templates or blank; the panel asks the user to "describe the screen". Rename it "Start from a description" or build real image reading.
5. **"Refine by asking" understands five instructions.** `refine` matches recolour, rename, change port, add a header comment and remove console logs by regular expression (`REFINEMENT_RULES`). Anything else gets "I couldn't map that". Say so in the Ask tab, or wire a model whose edits arrive as diffs to accept or discard, the way Code (Proof) does.
6. **Templates are labels.** The Apps view's four templates (CRM, e-commerce, portfolio, dashboard) save only the template's name; `projectCreate` stores `template` and opens one empty Home page. A new user gets nothing to start from.
7. **A built app has no real data and no users.** Table rows exist only in preview sessions: in memory, 500 rows a table, 50 sessions a user, dropped after 30 idle minutes or on close. Nobody but the builder can open the app. This is the gap between a mock-up tool and Bubble or Glide.
8. **Connector credentials are thrown away.** `connectorSave` keeps only "••••" and the last four characters, so an API that needs a key can never be called, and the form does not say so. `call_api`, `send_email` and `schedule` steps do not run in preview (the preview's warning strip says so; the workflow builder does not).
9. **"Publish into my Concord menu" reaches no menu.** `custom.publish` writes a list that only `CanvasBuilder` reads; nothing in the shell shows it.
10. **Share links never end.** `forge.share` tokens have no expiry and no revoke, and `openShare` returns the full source to anyone holding the token, signed out. The error text even says "or expired".
11. **Forge may lose work on restart.** `forge.js` never calls the debounced state save, so a project made or refined just before a restart survives only if some other save happened (inference from the code; test it).
12. **Five places an app lives.** App-maker projects, `/api/apps` records, custom canvases, forge projects, and the generic lens artifact the Compute view writes a copy into on every run. Also two binding systems (custom bindings, app-maker connectors), two event systems (custom wirings, workflows), two previews and two version histories.

## 1. Users and jobs

| Role | Reference | Job | Start state | Result outside the app | How we know it worked |
|---|---|---|---|---|---|
| Operations lead at a small business | Glide, Retool | Build an equipment check-out tracker | A shared spreadsheet nobody updates | Staff check gear in and out on their phones | A second account opens the app link, adds a row, and the lead sees it |
| Small business owner | Bubble, Glide | Make a request form for customers | Requests arrive by text message | Customers send requests through a link | The form works signed out; each submission lands as a row and a notification |
| Analyst | Retool | Put an API's numbers on one screen | Numbers live behind an API key | The team watches one dashboard | A chart bound to an authenticated REST connector refreshes on a button |
| Concord member | Airtable interfaces, Notion | Make a personal mini-app from Concord data | A habit list scattered across lenses | The app sits in their own Concord menu | Bound to a Concord action; appears in the sidebar after "Add to my menu" |
| Developer | v0, Bolt.new | Start a Node server from a template and a description | An idea and an evening | The server runs on their own machine | The downloaded file runs with `node`; its routes answer; Open in Code works |
| Template maker | Bubble template marketplace | Share a component others can reuse | A polished card or form | Another member installs it | Published free; installs count; the installer's copy works |

Real devices: a laptop at 1280 px and up to build; a phone at 390 px to use the built app; a second account (or a signed-out browser) to prove someone else can use it.

Won't do: native iOS or Android store builds; custom domains until hosting exists (the link is a Concord link); charging an app's users or paid templates, since payments wait on money work; running generated server code on Concord's machines (download and run it yourself); turning any sentence into an app until a real model is wired and its limits are stated.

## 2. Parity sheet (Musts)

| Job · step | Feature | Tier | Depth (controls) | Content | Backend | Test |
|---|---|---|---|---|---|---|
| Start · template | Starter apps | Must | pick, preview, create with pages, tables and workflows filled in | 4 real templates (check-out tracker, request form, CRM, dashboard) | `projectCreate` plus **template content to build** | a template opens with working pages and sample rows labelled as samples |
| Build · screen | Page editor | Must | 12 elements, drag, resize, align, props, style, pages and routes, undo | element palette | `editor*` | a moved element keeps its place after reload |
| Build · data | Tables and relations | Must | 9 field types, required, defaults, rules, relations | none | `data*`, custom `evaluateSchema`, `validateData` | a row breaking a rule is refused with the rule's words |
| Build · data | Real rows | Must | rows that persist per app, owned by the builder, readable by the app's users | none | **to build** | rows survive a restart; another builder's app cannot read them |
| Build · logic | Workflows | Must | 7 triggers, steps for rows, navigate, toast, state, call API, fill template, transform | none | `workflow*`, custom `templateRender`, `transformData` | a button creates a row and refreshes the list |
| Connect · API | Connectors with secrets | Must | REST, GraphQL, webhook; method; key kept in a per-user secret store and used server-side | none | `connector*` plus **secret store to build** | an API needing a key answers through the app |
| Connect · bind | Bind an element | Must | to a table, a connector or a Concord action, with a query | none | `dataBind*`, custom `binding*` | a bound table shows the source's rows |
| Test · preview | Live preview | Must | runs the app in a sandbox, row writes checked, says which steps do not run | none | `preview*`, `uiComplexity`, `wireframeValidate` | a form submit adds a row in preview |
| Ship · publish | Publish to a link | Must | snapshot, then a hosted link, signed-in or public, take down | none | `deployPublish` plus **hosting to build** | a signed-out phone opens the link and uses the form |
| Ship · menu | Add to my Concord menu | Expected | label, icon, remove | none | custom `publish`, `unpublish` plus the shell reading it | the app shows in the sidebar |
| Keep · history | Versions | Must | snapshot, list, diff, restore | none | `version*`, forge `versions`, `diff`, `restoreVersion` | restore brings back a deleted page |
| Move · file | Export and import an app | Must | one app file with pages, tables, workflows, no secrets | none | custom `exportCanvas`, `importCanvas` widened to projects | export, delete, import gives the same app |
| Code · start | Describe or pick a server template | Expected | name, template, tables, 13-part settings, refine, regenerate a part, download | forge templates | forge actions, `/api/forge/*` | the downloaded file runs with `node` |
| Share · reuse | Component marketplace | Expected | publish, browse, search, install, unpublish | none | `library*`, `market*` | an installed component renders in the installer's app |

## 3. Identity (pitch: three directions, owner picks)

Checked against the registry and every A pitched in this PR: not The Switchboard's patch cords (Projects), not The Prototype Box's kraft box and playmat (Game Design), not The Fan Club's mailed kit (Creator), not Proof's seal (Code).

**A. The Model Kit (recommended).** A plastic model kit laid out on the table before assembly: grey parts still attached to their sprue frames, each part with a tiny moulded number, and the fold-out instruction sheet with numbered steps and exploded line drawings showing where each part goes. Building an app is following and writing that sheet: elements, tables and workflows are numbered parts; a page is an assembly step.
- **Signature: the new instruction step.** When the server confirms a snapshot (`deployPublish` or `versionSnapshot`), a new numbered step is drawn on the app's instruction sheet as an exploded line drawing of what changed since the last step: the parts added and the parts taken away, counted from the two stored snapshots. A part leaves the sprue in the palette only when the server has saved the page it was placed on.
- **Palette family:** light grey styrene, bright white instruction paper with black line art, the smoky blue-grey of clear parts, and vermilion as the only action colour (the colour of the part-number circles on the sheet).
- **Type:** Unbounded for app names and step titles (wide and toy-like, large sizes only), Mona Sans for controls, Cascadia Code for part numbers, field names and generated code (confirm it is served by `next/font/google` before building).
- **Rooms:** Apps (the shelf of kits), Studio (Editor, Data, Workflows, Connectors, Components, Ask, Code, Preview, Publish, History), Packages.
- **Check at pitch:** vermilion sits between The Booth's tape red, The Production Office's gaffer red and The Transcript Page's signal orange. Keep it a true orange-red, used only on step numbers and the one action. Model kits are close in spirit to The Prototype Box and The Fan Club's kit: show no box, lid, kraft paper or mailer, only sprues and the instruction sheet.

**B. The Wireframe Pad.** A UX designer's sketch pad of printed browser frames and a steel stencil of button and input shapes. Signature: a pencil-sketched page redraws as a crisp screen when the preview runs with no issues. Risk: pencil on paper sits near The Notebook and The Marker Tray, and it reads as mock-ups, which is exactly the gap the build must close.

**C. The Pegboard.** A workshop pegboard with each component hung over its painted outline. Signature: an outline fills when a component installed from the market is confirmed by the server. Risk: a wall of hung things is close to The Cork Wall, and the workshop feel is close to The Job Box.

## 4. First ten minutes and defaults

First open: "What do you want to build?" with four starter tiles (check-out tracker, request form, CRM, dashboard), "Start blank", and "Describe a server app (code)". A starter opens in Studio on its first page with sample rows marked "sample, delete any time", and Preview one click away.

| "New" action | Name | Type/role | Lands where | Selected after |
|---|---|---|---|---|
| New app from a starter | the starter's name | pages, tables, workflows, sample rows | Apps, top of list, then Studio | the first page, palette open |
| New blank app | "Untitled app" | one Home page | Studio | the page, palette open |
| Add page | "Page 2" with route `/page-2` | blank | Editor page list | the new page |
| Add table | "Table 1" with a `name` text field | empty | Data | the first field |
| Add workflow | "When <element> is clicked" | button click | Workflows | the first step picker |
| Add connector | "<kind> connector" | REST, GET | Connectors | the URL field, with the secret field and its storage note |

Empty states: Data empty says "Add a table, or bind an element to an API." Workflows empty says "Pick a button on a page to make it do something." Publish before hosting exists says "Publishing saves a version you can restore. A link others can open is coming." History empty says "Publish once to start your history."

Selection rules: the open app and page stay open across tabs and after reload; Preview never moves the editor's scroll or selection; the site's music bar and install banner stay hidden while the editor has focus.

## 5. Data, in and out, edges

Save: a real app is 5 to 20 pages, 3 to 10 tables, 10 to 40 workflows, under 1 MB. Element moves save per drop, not per pixel; a busy server keeps the change locally and says "saving…" until it lands. Rows for published apps belong in their own store, not in `STATE.appMakerLens`, so a state save never carries app data. Old custom canvases and forge projects need a one-time import.

| In / out path | Round-trip test |
|---|---|
| App file out and in | export, delete, import: same pages, tables, workflows, bindings; secrets never in the file |
| Old custom canvas in | a saved canvas opens as an App Maker page with its widgets and bindings |
| Table rows as CSV, in and out | 1,000 rows import with types checked; export matches |
| Forge server file out | `POST /api/forge/export` file runs with `node` on a clean machine |
| Open in Code | the generated files open in Proof as a project |
| Share link | opens signed out; stops working after revoke |
| Component install | the installed copy renders the same as the publisher's |

| Job | Edge case | Test or reason |
|---|---|---|
| Build | two tabs editing one page | the later save names the conflict, never silently overwrites |
| Data | a field type changed with rows in it | rows that no longer fit are listed, not dropped |
| Connect | API returns 500 or HTML | the element shows the API's error in words |
| Connect | URL resolves to a private address | refused on save and on test (tested today) |
| Preview | a workflow loops on itself | stopped after a step limit, said in words |
| Publish | the builder deletes a table the live app uses | publish refuses with the pages that use it |
| Share | a second account reads another's project by id | refused, tested |

## Build plan

1. Owner picks the identity, and confirms Quests move to Game Design.
2. Honesty first: the Apps view's "deployed" and its everyone's-apps list, the fake boot log, the screenshot and refine wording, the credential note, the menu publish, share revoke and expiry, forge's state save.
3. One store: app-maker projects hold every app; import custom canvases and forge projects; stop the Compute view's artifact copy; custom bindings and wirings become connector kinds and workflow steps.
4. Starter content: four real templates with sample rows.
5. The missing half of the product: a real row store per app, a per-user secret store for connectors, and a hosted run link (signed-in and public) with take-down. Server-side `call_api` runs through the existing SSRF guard.
6. Rooms in the chosen identity, with the folded tabs (Ask, Code, Check) in place.
7. Builder walk at 1280, 1440 and 1920 px, then a role walk as an operations lead building the check-out tracker and handing it to a second account on a phone.

Reuse: the project, editor, data, workflow and version actions; the sandboxed preview runtime and its server-checked bridge; `fetchPublicUrl` and `assessPublicUrl`; custom's import and export envelope and its rules and transform engines; forge's generator, versions, diff and export route; npm search; the component market.

## Folded lenses

Taken in whole from `docs/lens-specs/app-maker-folds.md`.

App Maker's navigation today (`app/lenses/app-maker/page.tsx`, `components/app-maker/AppBuilderStudio.tsx`): the views Studio, Compute, Apps and Packages, and inside Studio the tabs Editor, Data Model, Workflows, Connectors, Components, Quests, Preview, Deploy and History. The forge fold adds two Studio tabs, **Ask** and **Code**, used when an app was started by describing it.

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

## 8. Role walk
Not yet.

## 9. Re-walk
Not yet.

## Finished-product checklist
Copy from `docs/LENS_ASSEMBLY_LINE.md` and tick at stage 10.
