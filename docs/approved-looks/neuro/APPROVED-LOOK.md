# Neuro — The Signal Bench (room inside Lab, Benches)

Identity A picked by Ramaj 2026-12-22. Concept: `concept-signalbench.webp` — approval pending. No code.

Full-product rule: workspace fills everything except slim top bar + icon rail, no title masthead, advanced/clean/intuitive, distinct layout (waveform scope hero, not card columns), scalable aggregates where people/counts appear, ecosystem links plain.

Rooms: Signals · Models · Experiments · Safety.
Tokens: Lab Bench kept — lab-coat white, brushed stainless, borosilicate green-grey, flame orange sole primary action; Inter / IBM Plex Mono numbers.
Signature: model vs measured traces never blended — dashed teaching-model prediction and solid measured trace stay separate with source chips ("teaching model" / "sensor · recorded in Lab") and the shaded gap labelled "Difference to explain".
Honesty: banner "Teaching model — simulated signal, not a medical reading" + "This is a teaching example, not a health result"; no diagnosis claims; Safety checklist (sensor on skin only, stop if uncomfortable, not for diagnosis) + plain Healthcare referral "Worried about your health? Talk to a clinician — see Healthcare".
Layout: signal picker (teaching examples labelled) + plain frequency/amplitude sliders + sole orange "Run comparison" left; waveform scope hero centre with legend, axes (seconds / microvolts), playhead, scrubber; right rail "What am I seeing?" plain explanation, Experiments 3-step (record baseline → change one thing → compare traces) with Save result disabled-until-run explained, Safety card. Plain next-step bar. Ecosystem strip: Notebook in Lab · Analyse in Analytics · Files on your computer · Healthcare.

Render nits (do not reproduce): breadcrumb "Lab Bench > Teaching room / Classroom" in top bar; traces vertically offset (model roughly +7…+14 µV, measured −9…−2 µV) so the shaded "difference" is mostly a DC offset, not a shape difference — real traces share a baseline or the offset is named; frequency slider 9.8 Hz but drawn trace is ~3 cycles over the window (~1.3 Hz) and amplitude 12 µV does not match either trace's swing — slider values must drive the drawn model; "2 s window" / 2.00 s scrubber while axis runs past 2.0 to ~2.3 s; Pause button shown while transport shows Play — one transport state; source chips duplicated (legend row + floating labels on traces); "Simulated" dropdown, sampling 250 Hz / 250 samples/s, sensor channel and all values illustrative — real source/freshness from actual recording, no fake connected-hardware claim; invented avatar.
Signal Bench approved Ramaj 2026-12-22 12:47 ET.
