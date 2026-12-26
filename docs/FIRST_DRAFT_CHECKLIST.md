# First-draft checklist

For whoever drafts an app before it is finished. Each line is something finishing the earlier drafts kept having to put
right. A draft that passes is much cheaper to finish. Mark what you could not do; never mark it done.

**Before you start.** Cut the branch from today's `main`, one app per branch. Run
`node scripts/redesign.mjs brief <lens>` and read [`the playbook`](LENS_REDESIGN_PLAYBOOK.md).

**The job**
- [ ] The person's main job works from start to finish: made, saved, still there after a reload, changed, removed.
- [ ] Every button calls a real action and shows what the server answered. No button that only changes the screen.
- [ ] No made-up numbers, names, dates or "coming soon". An empty app says it is empty and how to start.
- [ ] Every backend action the brief lists is marked use, merge, retire or held in the dossier.
- [ ] No existing feature was lost. If `main` has something newer than your draft, keep `main`'s.

**The build**
- [ ] The app loads and saves through `useAppBoard`, and its forms and cards come from `appPieces`. Don't write them again.
- [ ] The server checks numbers, dates, lengths and who owns the record. A refusal changes nothing.
- [ ] Hostile tests as well as happy ones: someone else's id, the same press twice, nonsense numbers.
- [ ] Money is off: no prices to pay, checkout, fees or payouts.

**The look**
- [ ] It differs from every line of `node scripts/redesign.mjs looks`, and has its own bars, fonts and material.
- [ ] No huge headings, no stretched cards, no empty half-screens. The work itself is the biggest thing on the page.
- [ ] On a 390px phone nothing is cut off, overlaps, or scrolls sideways. No bare `grid-cols-3` or `grid-cols-4`.
- [ ] Every field has a name and a label. Every icon button says what it does.
- [ ] Reduced motion shows the finished state. Pictures are `webp`.

**Before you hand over**
- [ ] `node scripts/redesign.mjs check <lens>` was run, and its last line is copied into the handoff, pass or fail.
- [ ] You opened it in a real browser, as a visitor and signed in. The handoff says what you pressed and what you didn't.
- [ ] The handoff lists what is unfinished, in plain words. "Done" means seen working, not only written.
