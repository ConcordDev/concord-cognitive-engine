import { describe, expect, it } from 'vitest';
import { readGpx, readTcx } from '@/components/fitness/platform/files';
import { readTags } from '@/components/fitness/platform/tags';

const GPX = `<?xml version="1.0"?><!DOCTYPE gpx><!-- <trk> not this --><gpx xmlns:gpxtpx="x"><metadata><name>Not this name</name></metadata>
<trk><name><![CDATA[Hill & <dale>]]></name><type>cycling</type><trkseg>
<trkpt lat="51.5" lon='-0.1'><ele>12.5</ele><time>2026-05-04T07:00:00Z</time><extensions><gpxtpx:TrackPointExtension><gpxtpx:hr>141</gpxtpx:hr></gpxtpx:TrackPointExtension></extensions></trkpt>
<trkpt lat="51.6" lon="-0.2"/></trkseg></trk></gpx>`;
const TCX = `<TrainingCenterDatabase><Activities><Activity Sport="Running"><Lap><TotalTimeSeconds>300</TotalTimeSeconds><DistanceMeters>1000</DistanceMeters><Track>
<Trackpoint><Time>2026-05-04T07:00:00Z</Time><Position><LatitudeDegrees>51.5</LatitudeDegrees><LongitudeDegrees>-0.1</LongitudeDegrees></Position><DistanceMeters>900</DistanceMeters><HeartRateBpm><Value>150</Value></HeartRateBpm></Trackpoint></Track></Lap>
<Lap><TotalTimeSeconds>320</TotalTimeSeconds><DistanceMeters>1000</DistanceMeters></Lap></Activity></Activities></TrainingCenterDatabase>`;

describe('workout files', () => {
  it('reads a GPX with namespaces, comments and quoted names', () => {
    expect(readGpx(GPX)).toMatchObject({ name: 'Hill & <dale>', kind: 'ride', start: '2026-05-04T07:00:00.000Z', points: [{ lat: 51.5, lon: -0.1, ele: 12.5, hr: 141 }, { lat: 51.6, lon: -0.2, ele: null, hr: null, t: null }] });
  });
  it('adds up TCX laps without counting the distance inside each point', () => {
    expect(readTcx(TCX)).toMatchObject({ kind: 'run', km: 2, secs: 620, avgHr: 150, maxHr: 150, points: [{ lat: 51.5, lon: -0.1, hr: 150 }] });
  });
  it('reads marks and a ">" inside quotes as text', () => {
    expect(readTags('<a t="1 > 0 &amp; &#65;&#x42;">x &lt;b&gt; &nope; &#x110000;</a>').kids[0]).toEqual({ name: 'a', at: { t: '1 > 0 & AB' }, kids: [], text: 'x <b> &nope; &#x110000;' });
  });
  it('refuses a file that is cut short, crossed over or empty', () => {
    for (const bad of ['<gpx', '<gpx>', '<a><b></a></b>', '</a>', '<!-- open', '<![CDATA[ open', '', 'just words', '< >x</ >', '<a t="1>']) expect(() => readTags(bad), bad).toThrow('That file is damaged');
  });
  it('refuses tags nested without end', () => { expect(() => readTags('<a>'.repeat(50_000) + '</a>'.repeat(50_000))).toThrow('That file is damaged'); });
  it('stays quick on a long ride and on a hostile file', () => {
    const t = performance.now(); readTags(`<g>${'<p lat="1" lon="2"><hr>1</hr></p>'.repeat(60_000)}</g>`); expect(() => readTags('<a '.repeat(100_000))).toThrow(); readTags(`<a ${' '.repeat(100_000)}/>`);
    expect(performance.now() - t).toBeLessThan(5_000);
  });
});
