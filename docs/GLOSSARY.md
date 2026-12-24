# Glossary

Concord's code uses a lot of its own names. Here is what they mean.

## Everyday words

| Name | In plain words |
|---|---|
| **App** | One of the 83 products on the shelf, such as Trades or Studio. |
| **Lens** | What the code calls one screen. An app is made of one or more. Addresses look like `/lenses/trades`. |
| **DTU** | A saved record: a note, design, dataset or answer, with who made it and what it was built from. Short for "Discrete Thought Unit". |
| **Chat, Kay** | The assistant. Chat answers questions; **Kay** is the same assistant working inside ConKay. |
| **ConKay** | The 3D workshop: describe a thing, get a model, test it, change it. |
| **Concordia** | The 3D world. |
| **Threads** | How work moves between apps: a finished quote becomes a job, and the job becomes an invoice, with a link back to the original. |
| **Concord Coin (CC)** | The site's own credit. It cannot be bought or cashed out today. |
| **Home, the Orrery** | The front page after you sign in. Your apps circle like planets in a clockwork model; that is all "orrery" means. |

## Words you meet in the code

| Name | In plain words |
|---|---|
| **Macro** | A server function. The screen sends an app name and a function name to `POST /api/lens/run`. |
| **Domain** | A group of those functions, one file per subject in `server/domains/`. |
| **Heartbeat** | A background job that repeats, checked every 15 seconds. |
| **Emergent modules** | Background jobs that act on their own, such as characters in the 3D world. Code in `server/emergent/`. |
| **Detectors** | Scripts that scan the code for known mistakes. They run on every pull request. |
| **Brain** | One AI model with one role: long answers, quick tasks, repairs, or pictures. |
| **MEGA, HYPER** | A summary of several records, and a summary of those summaries. |
| **Citation, royalty cascade** | When a record is built from someone else's, it keeps the credit. If money is ever switched on, a share goes back along those credits. |
| **Refusal field** | A rule in the 3D world that temporarily blocks some actions. |
| **Affect, qualia** | Numbers that track mood for a character or for the assistant. They change tone and behaviour. They are not feelings. |
| **CAS, FEA** | A computer algebra system (exact maths) and finite element analysis (how a part bends or breaks). |
