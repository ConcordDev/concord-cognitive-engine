'use client';

/**
 * TEST fixture for the model-editor walk (tests/walk/model-editor.walk.mjs).
 * Not a lens and not linked from anywhere. Dev-only: production builds
 * render nothing. It opens the editor either on a real owned record
 * seeded by the walk through the real API — only via that record's own
 * stream URL, never an arbitrary URL (see lib/model-editor/walk-fixture)
 * — or on a generated two-box TEST model declared a local import
 * (licence unknown).
 */
import { useEffect, useState } from 'react';
import dynamic from 'next/dynamic';
import { DEFAULT_MATERIAL, type ModelState } from '@/lib/model-editor/parts';
import { exportGlb } from '@/lib/model-editor/scene-io';
import { parseWalkFixtureParams, type WalkFixtureParams } from '@/lib/model-editor/walk-fixture';

const ModelEditor = dynamic(() => import('@/components/model-editor/ModelEditor'), { ssr: false });

function box(name: string, offset: number, color: string): ModelState['parts'][number] {
  // 24-vertex box via indexed triangles (12 triangles).
  const h = 0.5;
  const corners: Array<[number, number, number]> = [
    [-h, -h, -h], [h, -h, -h], [h, h, -h], [-h, h, -h],
    [-h, -h, h], [h, -h, h], [h, h, h], [-h, h, h],
  ];
  const faces = [
    [0, 1, 2, 0, 2, 3], [4, 6, 5, 4, 7, 6], [0, 4, 5, 0, 5, 1],
    [2, 6, 7, 2, 7, 3], [0, 3, 7, 0, 7, 4], [1, 5, 6, 1, 6, 2],
  ];
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  faces.forEach((face, f) => {
    const base = f * 4;
    const quad = [face[0], face[1], face[2], face[5]];
    quad.forEach((c, i) => {
      positions.push(corners[c][0] + offset, corners[c][1], corners[c][2]);
      uvs.push(i % 2, Math.floor(i / 2));
    });
    indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
  });
  return {
    id: name, name,
    positions: new Float32Array(positions),
    normals: null,
    uvs: new Float32Array(uvs),
    colors: null,
    indices: new Uint32Array(indices),
    material: { ...DEFAULT_MATERIAL, color, textures: {}, textureSourceIds: {} },
    visible: true, sourceDtuId: null, localImport: false,
  };
}

export default function WalkFixture() {
  const [bytes, setBytes] = useState<ArrayBuffer | null>(null);
  const [params, setParams] = useState<WalkFixtureParams | null>(null);
  useEffect(() => {
    const parsed = parseWalkFixtureParams(window.location.search, process.env.NODE_ENV);
    setParams(parsed);
    if (!parsed.gated && !parsed.sourceUrl) {
      exportGlb({ parts: [box('base', 0, '#888888'), box('top', 1.2, '#3366cc')] })
        .then(setBytes)
        .catch(() => {});
    }
  }, []);
  if (!params || params.gated) return null;
  if (!params.sourceUrl && !bytes) return <p>Preparing TEST fixture…</p>;
  return (
    <ModelEditor
      sourceUrl={params.sourceUrl}
      sourceBytes={params.sourceUrl ? undefined : bytes ?? undefined}
      sourceLocalImport={params.localImport}
      title={params.title || 'TEST fixture model'}
      parentDtuId={params.parentDtuId}
      parentVersion={1}
      onClose={() => {}}
    />
  );
}
