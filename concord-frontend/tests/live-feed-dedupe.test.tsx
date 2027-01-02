/// <reference types="@testing-library/jest-dom/vitest" />
import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import LiveFeed from '@/components/lens/LiveFeed';

const story = (title: string, link: string) => ({ source: 'arXiv', title, link, pubDate: new Date().toISOString() });

describe('live feed', () => {
  it('shows a story once even when two categories carry it, with no offline badge over it', () => {
    render(<LiveFeed domain="research" articles={[story('Silent Influence', 'https://arxiv.org/abs/1'), story('Silent Influence', 'https://arxiv.org/abs/1'), story('Other paper', 'https://arxiv.org/abs/2')] as never} />);
    expect(screen.getAllByText('Silent Influence')).toHaveLength(1);
    expect(screen.getByText('Other paper')).toBeInTheDocument();
    expect(screen.queryByText('offline')).toBeNull();
  });
});
