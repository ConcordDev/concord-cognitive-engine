import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const read = (p: string) => fs.readFileSync(path.join(__dirname, '..', p), 'utf8');

describe('no test-looking placeholders or "1 frames" counts', () => {
  it('Emergency services placeholders are examples, not TEST records', () => {
    expect(read('components/emergency-services/DispatchBoard.tsx')).not.toMatch(/placeholder="TEST/);
  });
  it('Animation and Fashion counts agree with the number', () => {
    expect(read('components/animation/AnimationStudioSection.tsx')).toMatch(/frameCount === 1 \? 'frame' : 'frames'/);
    expect(read('components/fashion/CleanersRail.tsx')).not.toMatch(/\{item\.timesWorn\} wears/);
    expect(read('components/fashion/CleanersRail.tsx')).not.toMatch(/\{agg\.pieces\} pieces/);
  });
  it('Daily browse explains where entries come from', () => {
    expect(read('components/daily/FiveYearDiary.tsx')).toContain('Everything you write on Today shows up here to browse.');
  });
});

describe('plain names for rooms and headings', () => {
  it('Voice, Sky and Law enforcement use plain words', () => {
    expect(read('components/voice/Spectrograph.tsx')).not.toContain('SOUND SPECTROGRAPH');
    expect(read('app/lenses/law-enforcement/page.tsx')).toContain("label: 'Records and dispatch'");
    expect(read('components/law-enforcement/CaseManagementPanel.tsx')).not.toContain('RMS/CAD Console');
    expect(read('components/astronomy/Dome.tsx')).not.toContain('never claims a position');
  });
});

describe('Experience and Writing say what they are', () => {
  it('uses plain subtitles and section names', () => {
    expect(read('app/lenses/experience/page.tsx')).toContain('Your career portfolio and resume');
    expect(read('components/creative-writing/CreativeWritingSection.tsx')).not.toContain('Manuscript Studio');
  });
  it('Pharmacy and Math open with plain words, not build notes', () => {
    expect(read('components/pharmacy/PharmacyOverview.tsx')).toContain('Save a drug lookup as a card and ask questions about your medicines.');
    expect(read('components/pharmacy/PharmacyOverview.tsx')).not.toMatch(/DM it, publish a public brief/);
    expect(read('app/lenses/math/page.tsx')).toContain('Solve, simplify and graph math, with the steps shown');
    expect(read('app/lenses/math/page.tsx')).not.toMatch(/same engine as the macros/);
  });
  it('Database query help names GROUP BY, which the engine runs', () => {
    expect(read('components/database/CardIndex.tsx')).toContain('WHERE / GROUP BY / ORDER BY');
  });
  it('Daily takes a deleted entry off the page as it says Entry deleted', () => {
    const src = read('components/daily/FiveYearDiary.tsx');
    const at = src.indexOf("setNotice('Entry deleted.')");
    expect(src.lastIndexOf('setEntries((list) => list.filter((x) => x.id !== e.id))', at)).toBeGreaterThan(src.lastIndexOf('const remove = async', at));
  });
  it('Podcast names the episode form in sentence case', () => {
    expect(read('components/podcast/CreateEpisodePanel.tsx')).toContain('<Plus className="w-4 h-4" /> New episode</h2>');
  });
  it('Security evidence fields carry visible labels', () => {
    const src = read('components/security/NightWatchDesk.tsx');
    expect(src).toMatch(/<label[^>]*>Evidence label\s*<input/);
    expect(src).toMatch(/<label[^>]*>Evidence handler\s*<input/);
  });
  it('Math explains asking in plain words, without server notes', () => {
    const src = read('components/math/SymbolicWorkbench.tsx');
    expect(src).not.toMatch(/server-side by the CAS|server-persisted/);
    expect(src).toContain('Your saved answers.');
  });
  it('History points to the import box that exists; Construction tiles in sentence case', () => {
    expect(read('app/lenses/history/page.tsx')).not.toMatch(/via the Import tab/);
    const c = read('components/construction/ProjectRegistryPanel.tsx');
    expect(c).toContain("'Active projects'");
    expect(c).not.toMatch(/'Budget Total'/);
  });
  it('Legal and Game design drop build notes from their first screens', () => {
    expect(read('components/legal/chambers/ChambersShell.tsx')).not.toMatch(/contract depth lives here now/);
    expect(read('components/game-design/PrototypeBox.tsx')).not.toMatch(/Prototype numbers honesty/);
  });
  it('Mind puts the check-in first on phones, above the cairn art', () => {
    const src = read('components/mind/MindApp.tsx');
    expect(src).toMatch(/order-1 mx-auto w-full max-w-2xl space-y-4 sm:order-2" data-testid="mind-checkin-block"/);
    expect(src).toMatch(/order-2 sm:order-1"><CairnScene/);
  });
  it('Productivity says it is working while Confirm and file waits', () => {
    expect(read('components/productivity/TicklerFile.tsx')).toContain('{busy ? "Working…" : "Confirm and file"}');
  });
  it('Animation names its new-animation title box', () => {
    expect(read('components/animation/AnimationStudioSection.tsx')).toMatch(/Title of the new animation\s*<input id="anim-new-title"/);
  });
  it('Film script dropdowns are labelled', () => {
    const src = read('components/film-studios/FsScriptPanel.tsx');
    expect(src.match(/<select aria-label="(Inside or outside|Time of day|Revision colour|Revision for this scene)"/g)?.length).toBe(6);
  });
  it('Public Safety goes by one name', () => {
    expect(read('lib/lens-registry.ts')).toMatch(/id: 'law-enforcement',\s*name: 'Public Safety'/);
    expect(read('app/lenses/law-enforcement/page.tsx')).toContain("label: 'Quick analysis'");
  });
  it('Math tabs and results use plain words', () => {
    const src = read('components/math/SymbolicWorkbench.tsx');
    expect(src).toContain("label: 'Step by step'");
    expect(src).not.toContain('Solution · {res.kind}');
  });
  it('Fashion counts use the singular for one', () => {
    const src = read('components/fashion/CleanersRail.tsx');
    expect(src).not.toMatch(/\{o\.timesWorn\} wears/);
    expect(src).not.toMatch(/\{d\.timesWorn\} wears/);
    expect(read('components/fashion/FashionCalendarPanel.tsx')).not.toMatch(/\{entries\.length\} wears/);
  });
  it('Personas tabs read plainly, with no key hints on them', () => {
    const src = read('app/lenses/personas/page.tsx');
    expect(src).toContain("label: 'Game characters'");
    expect(src).not.toContain('>{t.hint}</kbd>');
  });
  it('"All …" filter options are in sentence case', () => {
    for (const f of ['components/household/HouseholdHome.tsx', 'components/aviation/ArtifactBench.tsx', 'components/security/SecurityOpsPanel.tsx']) {
      expect(read(f)).not.toMatch(/>All (Statuses|Types|Categories|Priorities)</);
    }
  });
  it('live sources are badged in plain words', () => {
    for (const f of ['components/chem/PubChemPanel.tsx', 'components/global/WorldBankPanel.tsx', 'components/history/WikipediaOnThisDayPanel.tsx']) {
      expect(read(f)).not.toContain('REAL data<');
    }
  });
  it('Operations and Writing go by their shelf names', () => {
    const src = read('lib/lens-registry.ts');
    expect(src).toMatch(/id: 'manufacturing',\s*name: 'Operations'/);
    expect(src).toMatch(/id: 'creative-writing',\s*name: 'Writing'/);
  });
});
