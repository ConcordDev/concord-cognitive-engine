import { describe, expect, it } from 'vitest';
import { buildLineageChain, computeRoyaltyCascade, previewRoyaltyObligations } from '@/lib/music/royalty-cascade';
import { marketplaceQuoteCents } from '@/lib/economic-policy';

const parents: Record<string, string> = { d: 'c', c: 'b', b: 'a' };
const chain = (id: string, max?: number) => buildLineageChain(id, (x) => (parents[x] ? { parentId: parents[x], licenseId: `lic-${x}` } : null), max);
const people = new Map(['a', 'b', 'c'].map((id) => [id, { userId: `u-${id}`, userName: id.toUpperCase(), artifactId: id, artifactTitle: `Song ${id}`, depth: 1 }]));

describe('royalty quote', () => {
  it('walks parents from nearest to root and stops at the limit', () => {
    expect(chain('d').map((e) => [e.sourceArtifactId, e.depth])).toEqual([['c', 1], ['b', 2], ['a', 3]]);
    expect(chain('d', 2)).toHaveLength(2);
    expect(chain('a')).toEqual([]);
  });

  it('a $10 remix pays the source $1.97 of the $9.40 net', () => {
    const r = computeRoyaltyCascade(10, 'u-b', chain('b'), people);
    expect(r).toMatchObject({ platformFee: 0.6, netRevenue: 9.4, creatorNet: 7.43 });
    expect(r.distributions.map((d) => [d.recipientId, d.amount])).toEqual([['u-a', 1.97]]);
  });

  it('caps a deep chain at 30% of net and loses no cent', () => {
    const r = computeRoyaltyCascade(10, 'u-d', chain('d'), people);
    const paid = r.distributions.reduce((s, d) => s + Math.round(d.amount * 100), 0);
    expect(paid).toBe(282);
    expect(paid + Math.round(r.creatorNet * 100) + 60).toBe(1000);
    expect(r.distributions.map((d) => d.recipientId)).toEqual(['u-c', 'u-b', 'u-a']);
  });

  it('sellers owe themselves nothing, and people sharing a generation split its rate', () => {
    expect(computeRoyaltyCascade(10, 'u-a', chain('b'), people).distributions).toEqual([]);
    const both = [...chain('b'), { ...chain('b')[0], sourceArtifactId: 'c' }];
    expect(computeRoyaltyCascade(100, 'x', both, people).distributions.map((d) => d.amount)).toEqual([9.87, 9.87]);
  });

  it('the preview names who is owed what', () => {
    expect(previewRoyaltyObligations(10, chain('b'), people).obligations).toEqual([{ name: 'A', title: 'Song a', rate: '21.0%', amount: '$1.97' }]);
  });

  it('a sale quote rounds the fee once and leaves the exact remainder', () => {
    expect(marketplaceQuoteCents(9.99)).toEqual({ grossCents: 999, feeCents: 60, netCents: 939 });
  });
});
