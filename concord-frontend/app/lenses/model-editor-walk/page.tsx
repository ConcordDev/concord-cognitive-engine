'use client';

/**
 * TEST fixture for the model-editor walk (tests/walk/model-editor.walk.mjs).
 * Not a lens and not linked from anywhere: it opens the editor either on a
 * real owned record (?parent=<dtuId>&url=<streamUrl>&title=<t>) seeded by
 * the walk through the real API, or on a generated two-box TEST model.
 */
import { useEffect, useState } from 'react';
import dynamic from 'next/dynamic';
import { DEFAULT_MATERIAL, type ModelState } from '@/lib/model-editor/parts';
import { exportGlb } from '@/lib/model-editor/scene-io';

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

export default function ModelEditorWalkPage() {
  const [bytes, setBytes] = useState<ArrayBuffer | null>(null);
  const [params, setParams] = useState<{ parent?: string; url?: string; title?: string }>({});
  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    setParams({
      parent: q.get('parent') || undefined,
      url: q.get('url') || undefined,
      title: q.get('title') || undefined,
    });
    if (!q.get('url')) {
      exportGlb({ parts: [box('base', 0, '#888888'), box('top', 1.2, '#3366cc')] })
        .then(setBytes)
        .catch(() => {});
    }
  }, []);
  if (!params.url && !bytes) return <p>Preparing TEST fixture…</p>;
  return (
    <ModelEditor
      sourceUrl={params.url}
      sourceBytes={params.url ? undefined : bytes ?? undefined}
      sourceLocalImport={!params.url}
      title={params.title || 'TEST fixture model'}
      parentDtuId={params.parent}
      parentVersion={1}
      onClose={() => {}}
    />
  );
}
