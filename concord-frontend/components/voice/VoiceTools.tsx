'use client';

/** Extra tools for this app, shown in its own room (see components/tool-bench). */
import dynamic from 'next/dynamic';
import { ToolBench, ToolLoading, type BenchTool } from '@/components/tool-bench/ToolBench';
import { PipingProvider } from '@/components/panel-polish';

const VoiceBoothPanel = dynamic(() => import('./VoiceBoothPanel').then((m) => m.VoiceBoothPanel), { ssr: false, loading: ToolLoading });
const VoiceMeetings = dynamic(() => import('./VoiceMeetings').then((m) => m.VoiceMeetings), { ssr: false, loading: ToolLoading });
const VoiceActionPanel = dynamic(() => import('./VoiceActionPanel').then((m) => m.VoiceActionPanel), { ssr: false, loading: ToolLoading });
const VoiceRecordingStudio = dynamic(() => import('./VoiceRecordingStudio').then((m) => m.VoiceRecordingStudio), { ssr: false, loading: ToolLoading });

const TOOLS: BenchTool[] = [
  {
    id: 'booth', name: "Recording booth", about: "Record takes, shape the sound with effects and keep the best one.",
    render: () => <VoiceBoothPanel />,
  },
  {
    id: 'meetings', name: "Meetings", about: "Plan a meeting, take live notes and turn them into a recording page.",
    render: () => <VoiceMeetings />,
  },
  {
    id: 'bench', name: "Study a transcript", about: "Who spoke, the tone, and where a word comes up.",
    render: () => <PipingProvider><VoiceActionPanel /></PipingProvider>,
  },
  {
    id: 'studio', name: "Share, comment and translate", about: "Label speakers, comment on a line, translate and share a recording.",
    render: () => <VoiceRecordingStudio />,
  },
];

export function VoiceTools() {
  return <ToolBench title="Booth" intro="Record takes with effects, take notes in meetings and study what was said." tools={TOOLS} />;
}
