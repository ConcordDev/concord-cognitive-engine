import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";

// FIX-voice-007 (pull slice 18): the Transcripts form note must render
// OUTSIDE the {showNew && ...} New-form block. create() closes the form
// in the same state batch that sets the success note ("Recording
// added."), so a note mounted only inside the form is set but never
// seen. Source-level pin, cwd-relative (jsdom import.meta.url is not a
// file URL in this harness).
const src = readFileSync("components/voice/VoiceTranscripts.tsx", "utf8");

describe("FIX-voice-007 form note placement", () => {
  it("renders the formNote outside the showNew form block", () => {
    const formBlockEnd = src.indexOf("{showNew && (");
    expect(formBlockEnd).toBeGreaterThan(-1);
    // The form block closes with the `)}` following the Add recording button.
    const addBtn = src.indexOf("Add recording</button>", formBlockEnd);
    const blockClose = src.indexOf(")}", addBtn);
    const noteAt = src.indexOf("{formNote &&", blockClose);
    expect(noteAt).toBeGreaterThan(blockClose);
    // And the note is NOT still rendered inside the form block.
    const insideNote = src.indexOf("{formNote &&", formBlockEnd);
    expect(insideNote === -1 || insideNote > blockClose).toBe(true);
  });
  it("still sets the success and validation notes in create()", () => {
    expect(src).toContain("setFormNote('Recording added.')");
    expect(src).toContain("setFormNote('A title and a transcript are required.')");
  });
});
