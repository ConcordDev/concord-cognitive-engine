'use client';

/** Extra tools for this app, shown in its own room (see components/tool-bench). */
import dynamic from 'next/dynamic';
import { ToolBench, ToolLoading, type BenchTool } from '@/components/tool-bench/ToolBench';
import { PipingProvider } from '@/components/panel-polish';

const WordTools = dynamic(() => import('./WordTools').then((m) => m.WordTools), { ssr: false, loading: ToolLoading });
const WordLookup = dynamic(() => import('./WordLookup').then((m) => m.WordLookup), { ssr: false, loading: ToolLoading });
const LinguisticsActionPanel = dynamic(() => import('./LinguisticsActionPanel').then((m) => m.LinguisticsActionPanel), { ssr: false, loading: ToolLoading });
const QuizEngine = dynamic(() => import('./QuizEngine').then((m) => m.QuizEngine), { ssr: false, loading: ToolLoading });
const WordDecks = dynamic(() => import('./WordDecks').then((m) => m.WordDecks), { ssr: false, loading: ToolLoading });
const VocabularyBuilder = dynamic(() => import('./VocabularyBuilder').then((m) => m.VocabularyBuilder), { ssr: false, loading: ToolLoading });
const ProgressDashboard = dynamic(() => import('./ProgressDashboard').then((m) => m.ProgressDashboard), { ssr: false, loading: ToolLoading });
const LanguageNotebook = dynamic(() => import('./LanguageNotebook').then((m) => m.LanguageNotebook), { ssr: false, loading: ToolLoading });

const TOOLS: BenchTool[] = [
  {
    id: 'words', name: "Word tools", about: "Pronunciation, origins, parts of a word and how it is used.",
    render: () => <WordTools />,
  },
  {
    id: 'lookup', name: "Find a word", about: "Definitions, rhymes and words with a similar meaning.",
    render: () => <WordLookup />,
  },
  {
    id: 'text', name: "Study a text", about: "Reading level, tone and which words come up most.",
    render: () => <PipingProvider><LinguisticsActionPanel /></PipingProvider>,
  },
  {
    id: 'quiz', name: "Quiz", about: "Questions that adjust to how you are doing.",
    render: () => <QuizEngine />,
  },
  {
    id: 'decks', name: "Word decks", about: "Make a deck or paste in a list.",
    render: () => <WordDecks />,
  },
  {
    id: 'vocab', name: "Vocabulary list", about: "Edit your words and review the ones that are due.",
    render: () => <VocabularyBuilder />,
  },
  {
    id: 'goal', name: "Daily goal", about: "Set a goal and follow your progress.",
    render: () => <ProgressDashboard />,
  },
  {
    id: 'notebook', name: "Language notebook", about: "Keep grammar notes, sounds and comparisons between languages.",
    render: () => <LanguageNotebook />,
  },
];

export function LinguisticsTools() {
  return <ToolBench title="Word tools" intro="Pull words apart, quiz yourself, study a text and keep language notes." tools={TOOLS} />;
}
