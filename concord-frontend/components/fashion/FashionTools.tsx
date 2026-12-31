'use client';

/** Extra tools for this app, shown in its own room (see components/tool-bench). */
import dynamic from 'next/dynamic';
import { ToolBench, ToolLoading, type BenchTool } from '@/components/tool-bench/ToolBench';

const FashionAIStylistPanel = dynamic(() => import('./FashionAIStylistPanel').then((m) => m.FashionAIStylistPanel), { ssr: false, loading: ToolLoading });
const FashionClosetPanel = dynamic(() => import('./FashionClosetPanel').then((m) => m.FashionClosetPanel), { ssr: false, loading: ToolLoading });
const FashionOutfitCollagePanel = dynamic(() => import('./FashionOutfitCollagePanel').then((m) => m.FashionOutfitCollagePanel), { ssr: false, loading: ToolLoading });
const FashionMoodboardPanel = dynamic(() => import('./FashionMoodboardPanel').then((m) => m.FashionMoodboardPanel), { ssr: false, loading: ToolLoading });
const FashionCapsulePanel = dynamic(() => import('./FashionCapsulePanel').then((m) => m.FashionCapsulePanel), { ssr: false, loading: ToolLoading });
const FashionPlanPanel = dynamic(() => import('./FashionPlanPanel').then((m) => m.FashionPlanPanel), { ssr: false, loading: ToolLoading });
const FashionCalendarPanel = dynamic(() => import('./FashionCalendarPanel').then((m) => m.FashionCalendarPanel), { ssr: false, loading: ToolLoading });
const FashionWishlistPanel = dynamic(() => import('./FashionWishlistPanel').then((m) => m.FashionWishlistPanel), { ssr: false, loading: ToolLoading });
const FashionStyleQuizPanel = dynamic(() => import('./FashionStyleQuizPanel').then((m) => m.FashionStyleQuizPanel), { ssr: false, loading: ToolLoading });
const FashionTrendSandboxPanel = dynamic(() => import('./FashionTrendSandboxPanel').then((m) => m.FashionTrendSandboxPanel), { ssr: false, loading: ToolLoading });

// The bench has nothing else on screen to refresh when one of these saves.
const noop = () => {};

const TOOLS: BenchTool[] = [
  {
    id: 'stylist', name: "Outfit ideas", about: "Get outfits from your own closet for the weather and the occasion.",
    render: () => <FashionAIStylistPanel onChange={noop} />,
  },
  {
    id: 'closet', name: "Closet photo tools", about: "Read a clothing photo, clean up its background and log what you wore.",
    render: () => <FashionClosetPanel onChange={noop} />,
  },
  {
    id: 'collage', name: "Outfit collage", about: "Arrange the pieces of an outfit by hand.",
    render: () => <FashionOutfitCollagePanel />,
  },
  {
    id: 'moodboards', name: "Moodboards", about: "Collect images, colours and notes for a look.",
    render: () => <FashionMoodboardPanel />,
  },
  {
    id: 'capsules', name: "Capsules and challenges", about: "Build a small wardrobe and take on a wearing challenge.",
    render: () => <FashionCapsulePanel />,
  },
  {
    id: 'packing', name: "Packing and lookbooks", about: "Pack for a trip and put outfits into a lookbook.",
    render: () => <FashionPlanPanel />,
  },
  {
    id: 'calendar', name: "Outfit calendar", about: "Plan and look back on what you wore each day.",
    render: () => <FashionCalendarPanel onChange={noop} />,
  },
  {
    id: 'wishlist', name: "Wish list", about: "Keep pieces you want and move them to your closet when you buy them.",
    render: () => <FashionWishlistPanel />,
  },
  {
    id: 'quiz', name: "Style quiz", about: "Answer a few questions to find your style.",
    render: () => <FashionStyleQuizPanel />,
  },
  {
    id: 'trends', name: "Trend check", about: "Compare trends from numbers you enter.",
    render: () => <FashionTrendSandboxPanel />,
  },
];

export function FashionTools() {
  return <ToolBench title="Studio" intro="Style ideas, moodboards, capsules, packing lists and photo tools for your closet." tools={TOOLS} />;
}
