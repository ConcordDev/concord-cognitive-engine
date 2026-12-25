'use client';

import { useState, useEffect } from 'react';
import {
  Brain, Shield, Network, Sparkles,
  ChevronRight, Zap, Cpu, Receipt, Sigma,
  Database, GitBranch, Layers, Activity
} from 'lucide-react';

interface LandingPageProps {
  onEnter?: () => void;
}

export function LandingPage(_props: LandingPageProps) {
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    setMounted(true);
  }, []);

  if (!mounted) return null;

  return (
    <div className="min-h-screen bg-lattice-void overflow-hidden">
      {/* Animated background */}
      <div className="fixed inset-0 pointer-events-none">
        <div className="absolute inset-0 bg-gradient-to-br from-neon-blue/5 via-transparent to-neon-purple/5" />
        <div className="absolute top-1/4 left-1/4 w-96 h-96 bg-neon-cyan/10 rounded-full blur-3xl animate-pulse" />
        <div className="absolute bottom-1/4 right-1/4 w-96 h-96 bg-neon-purple/10 rounded-full blur-3xl animate-pulse delay-1000" />
      </div>

      {/* Header */}
      <header className="relative z-10 flex items-center justify-between px-8 py-6">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-lg bg-gradient-to-br from-neon-cyan to-neon-blue flex items-center justify-center">
            <Brain className="w-6 h-6 text-white" />
          </div>
          <span className="text-2xl font-bold text-white">Concord</span>
        </div>
        <nav className="hidden md:flex items-center gap-6">
          <a href="#features" className="text-gray-400 hover:text-white transition-colors">Features</a>
          <a href="#receipts" className="text-gray-400 hover:text-white transition-colors">Receipts</a>
          <a href="#architecture" className="text-gray-400 hover:text-white transition-colors">Architecture</a>
          <a
            href="/login"
            className="px-4 py-2 text-gray-300 hover:text-white transition-colors font-medium"
          >
            Sign In
          </a>
          <a
            href="/register"
            className="px-4 py-2 bg-neon-blue/20 border border-neon-blue/50 rounded-lg text-neon-blue hover:bg-neon-blue/30 transition-all"
          >
            Get Started
          </a>
        </nav>
      </header>

      {/* Hero Section */}
      <section className="relative z-10 px-8 pt-20 pb-32 max-w-6xl mx-auto text-center">
        <div className="inline-flex items-center gap-2 px-4 py-2 bg-neon-purple/20 border border-neon-purple/30 rounded-full text-sm text-neon-purple-bright mb-8">
          <Zap className="w-4 h-4" />
          <span>Engineering first: checked answers, not guesses</span>
        </div>

        <h1 className="text-5xl md:text-7xl font-bold mb-6 leading-tight">
          <span className="text-white">Everything you need.</span>
          <br />
          <span className="bg-gradient-to-r from-neon-cyan via-neon-blue to-neon-purple bg-clip-text text-transparent">
            Bring your agent.
          </span>
        </h1>

        <p className="text-xl text-gray-400 max-w-2xl mx-auto mb-4">
          Every answer comes with its working: the formula, the inputs, the check, and a record you can re-run, starting with engineering, where ConKay checks a beam against the textbook hand calculation.
        </p>
        <p className="text-base text-gray-400 max-w-2xl mx-auto mb-4">
          The same engine also powers music, art and games.
        </p>
        <p className="mb-8">
          <a href="/conkay/demo" className="text-sm text-neon-cyan hover:underline">
            Try the beam check now, no account needed →
          </a>
        </p>

        {/* Trust Signal — above the fold, before CTA */}
        <div className="flex flex-col items-center gap-1.5 mb-10">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-sm font-semibold">
            <span className="px-4 py-2 rounded-lg bg-neon-cyan/10 border border-neon-cyan/20 text-neon-cyan text-center">No ads. Ever.</span>
            <span className="px-4 py-2 rounded-lg bg-neon-blue/10 border border-neon-blue/20 text-neon-blue text-center">No subscriptions.</span>
            <span className="px-4 py-2 rounded-lg bg-neon-purple/10 border border-neon-purple/20 text-neon-purple-bright text-center">No data extraction.</span>
            <span className="px-4 py-2 rounded-lg bg-neon-green/10 border border-neon-green/20 text-neon-green text-center">Free for all services.</span>
          </div>
        </div>

        <div className="flex flex-col sm:flex-row items-center justify-center gap-4">
          <a
            href="/hub"
            className="px-8 py-4 border border-gray-700 rounded-xl text-gray-200 font-semibold text-lg hover:border-neon-cyan/50 hover:text-white transition-all"
          >
            Look around first
          </a>
          <a
            href="/register"
            className="group px-8 py-4 bg-gradient-to-r from-neon-cyan to-neon-blue rounded-xl text-white font-semibold text-lg hover:shadow-lg hover:shadow-neon-cyan/25 transition-all flex items-center gap-2"
          >
            Create account
            <ChevronRight className="w-5 h-5 group-hover:translate-x-1 transition-transform" />
          </a>
        </div>

        {/* Generalized value hooks — no drift-prone counts */}
        <div className="grid grid-cols-2 md:grid-cols-4 gap-6 mt-20">
          <Hook title="One substrate" sub="Every lens, every domain, one shared memory." />
          <Hook title="Your choice of AI" sub="Concord's own, your own key, or your own agent." />
          <Hook title="Shows its work" sub="Formula, inputs, check and a record you can re-run." />
          <Hook title="Grows with you" sub="Ideas compound as you build." />
        </div>
      </section>

      {/* Features Section */}
      <section id="features" className="relative z-10 px-8 py-24 bg-lattice-deep/50">
        <div className="max-w-6xl mx-auto">
          <h2 className="text-3xl md:text-4xl font-bold text-center mb-4 text-white">
            One engine, many workspaces
          </h2>
          <p className="text-gray-400 text-center max-w-2xl mx-auto mb-16">
            Concord puts knowledge, AI and real computation in one system, and shows
            the working behind what it computes.
          </p>

          <div className="grid md:grid-cols-2 lg:grid-cols-3 gap-6">
            <FeatureCard
              icon={<Database className="w-6 h-6" />}
              title="DTU-Based Memory"
              description="Every piece of knowledge is a DTU - atomic, linkable, and evolvable. Watch ideas compound into Mega and Hyper nodes."
              color="cyan"
            />
            <FeatureCard
              icon={<Network className="w-6 h-6" />}
              title="Domain Lenses"
              description="View your knowledge through hundreds of specialized perspectives: healthcare, education, legal, trades, creative arts, science, AI, finance, and far more — each a purpose-built app over one shared substrate."
              color="blue"
            />
            <FeatureCard
              icon={<Brain className="w-6 h-6" />}
              title="Bring your own AI"
              description="Start with Concord's free AI, or use your own key or agent. For now, Concord's AI runs on a cloud model from an outside provider, so what you send to it goes to that provider."
              color="purple"
            />
            <FeatureCard
              icon={<Activity className="w-6 h-6" />}
              title="Resonance Tracking"
              description="Ideas that matter surface automatically. The system learns what resonates with you."
              color="pink"
            />
            <FeatureCard
              icon={<GitBranch className="w-6 h-6" />}
              title="Federation Ready"
              description="Share knowledge across instances with consent-based federation. Connect without compromising."
              color="green"
            />
            <FeatureCard
              icon={<Layers className="w-6 h-6" />}
              title="Checked Answers"
              description="Engineering numbers come from real solvers and are checked against the textbook hand calculation, with a receipt you can re-run."
              color="orange"
            />
          </div>
        </div>
      </section>

      {/* Receipts Section */}
      <section id="receipts" className="relative z-10 px-8 py-24">
        <div className="max-w-6xl mx-auto">
          <div className="grid lg:grid-cols-2 gap-12 items-center">
            <div>
              <div className="inline-flex items-center gap-2 px-3 py-1 bg-neon-cyan/10 border border-neon-cyan/30 rounded-full text-sm text-neon-cyan mb-6">
                <Receipt className="w-4 h-4" />
                <span>Show your work</span>
              </div>
              <h2 className="text-3xl md:text-4xl font-bold mb-6 text-white">
                Every number comes with a receipt
              </h2>
              <p className="text-gray-400 mb-8">
                When Concord computes something, it keeps the working, so you can see how an
                answer was reached and run it again yourself.
              </p>

              <div className="space-y-4">
                <ReceiptItem icon={<Sigma className="w-5 h-5" />} label="FORMULA" description="The method and the equations used" />
                <ReceiptItem icon={<Database className="w-5 h-5" />} label="INPUTS" description="Exactly what went in, with units" />
                <ReceiptItem icon={<Shield className="w-5 h-5" />} label="CHECK" description="An independent check, such as the hand calculation" />
                <ReceiptItem icon={<GitBranch className="w-5 h-5" />} label="RECORD" description="A record you can re-run to get the same answer" />
              </div>
            </div>

            <div className="relative">
              <div className="bg-lattice-surface border border-lattice-border rounded-2xl p-8 text-center">
                <div className="inline-flex items-center justify-center w-20 h-20 rounded-full bg-neon-cyan/10 border-2 border-neon-cyan/60 mb-4">
                  <Cpu className="w-10 h-10 text-neon-cyan" />
                </div>
                <h3 className="text-2xl font-bold text-white mb-3">Try it on a steel beam</h3>
                <p className="text-gray-400 mb-6">
                  Size an I-beam, run the finite-element solver, and see stress, deflection and
                  the hand check side by side. No account needed.
                </p>
                <a
                  href="/conkay/demo"
                  className="group inline-flex items-center gap-2 px-6 py-3 rounded-xl bg-gradient-to-r from-neon-cyan to-neon-blue text-white font-semibold hover:shadow-lg hover:shadow-neon-cyan/25 transition-all"
                >
                  Open the beam check
                  <ChevronRight className="w-5 h-5 group-hover:translate-x-1 transition-transform" />
                </a>
              </div>

              {/* Decorative glow */}
              <div className="absolute -inset-4 bg-neon-cyan/5 rounded-3xl blur-2xl -z-10" />
            </div>
          </div>
        </div>
      </section>

      {/* Architecture Section */}
      <section id="architecture" className="relative z-10 px-8 py-24 bg-lattice-deep/50">
        <div className="max-w-6xl mx-auto text-center">
          <h2 className="text-3xl md:text-4xl font-bold mb-4 text-white">
            Cognitive Architecture
          </h2>
          <p className="text-gray-400 max-w-2xl mx-auto mb-16">
            A living mesh of neural organs working in harmony. Goal systems, world models,
            reasoning chains, metacognition, and more.
          </p>

          <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
            <ArchItem label="Goal System" desc="Constructive objectives" />
            <ArchItem label="World Model" desc="Entity relationships" />
            <ArchItem label="Semantic Engine" desc="Finds related ideas" />
            <ArchItem label="Transfer Learning" desc="Cross-domain patterns" />
            <ArchItem label="Commonsense" desc="Foundational knowledge" />
            <ArchItem label="Grounding" desc="Real-world actions" />
            <ArchItem label="Reasoning Chains" desc="Traceable logic" />
            <ArchItem label="Hypothesis Engine" desc="Scientific method" />
            <ArchItem label="Metacognition" desc="Self-assessment" />
            <ArchItem label="Explanation" desc="Why it thinks" />
            <ArchItem label="Meta-Learning" desc="Strategy adaptation" />
            <ArchItem label="Governor" desc="Safety heartbeat" />
          </div>
        </div>
      </section>

      {/* CTA Section */}
      <section className="relative z-10 px-8 py-24">
        <div className="max-w-4xl mx-auto text-center">
          <h2 className="text-3xl md:text-4xl font-bold mb-6 text-white">
            See the working for yourself
          </h2>
          <p className="text-gray-400 text-lg mb-8">
            Create a free account to save your work, keep results as citable DTUs
            and talk to ConKay about your designs.
          </p>
          <a
            href="/register"
            className="group px-10 py-5 bg-gradient-to-r from-neon-cyan to-neon-blue rounded-xl text-white font-semibold text-xl hover:shadow-xl hover:shadow-neon-cyan/30 transition-all inline-flex items-center gap-3 mx-auto"
          >
            <Sparkles className="w-6 h-6" />
            Create Your Account
            <ChevronRight className="w-6 h-6 group-hover:translate-x-1 transition-transform" />
          </a>
        </div>
      </section>

      {/* Footer */}
      <footer className="relative z-10 px-8 py-8 border-t border-lattice-border">
        <div className="max-w-6xl mx-auto flex flex-col md:flex-row items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="w-8 h-8 rounded-lg bg-gradient-to-br from-neon-cyan to-neon-blue flex items-center justify-center">
              <Brain className="w-4 h-4 text-white" />
            </div>
            <span className="text-gray-400">Concord</span>
          </div>
          <p className="text-gray-400 text-sm">
            A system for the people.
          </p>
        </div>
      </footer>
    </div>
  );
}

function Hook({ title, sub }: { title: string; sub: string }) {
  return (
    <div className="text-center">
      <div className="text-lg font-semibold bg-gradient-to-r from-neon-cyan to-neon-blue bg-clip-text text-transparent">
        {title}
      </div>
      <div className="text-gray-400 text-sm mt-1 leading-snug">{sub}</div>
    </div>
  );
}

function FeatureCard({
  icon,
  title,
  description,
  color
}: {
  icon: React.ReactNode;
  title: string;
  description: string;
  color: 'cyan' | 'blue' | 'purple' | 'pink' | 'green' | 'orange';
}) {
  const colorClasses = {
    cyan: 'border-neon-cyan/30 bg-neon-cyan/10 text-neon-cyan',
    blue: 'border-neon-blue/30 bg-neon-blue/10 text-neon-blue',
    purple: 'border-neon-purple/30 bg-neon-purple/10 text-neon-purple-bright',
    pink: 'border-neon-pink/30 bg-neon-pink/10 text-neon-pink-bright',
    green: 'border-neon-green/30 bg-neon-green/10 text-neon-green',
    orange: 'border-neon-orange/30 bg-neon-orange/10 text-neon-orange',
  };

  return (
    <div className="p-6 bg-lattice-surface border border-lattice-border rounded-xl hover:border-gray-600 transition-colors group">
      <div className={`inline-flex items-center justify-center w-12 h-12 rounded-lg border ${colorClasses[color]} mb-4`}>
        {icon}
      </div>
      <h3 className="text-lg font-semibold text-white mb-2 group-hover:text-neon-cyan transition-colors">
        {title}
      </h3>
      <p className="text-gray-400 text-sm leading-relaxed">
        {description}
      </p>
    </div>
  );
}

function ReceiptItem({ icon, label, description }: { icon: React.ReactNode; label: string; description: string }) {
  return (
    <div className="flex items-start gap-4 p-4 bg-lattice-surface border border-lattice-border rounded-lg">
      <div className="text-neon-cyan mt-0.5">{icon}</div>
      <div>
        <div className="font-mono text-neon-cyan font-semibold">{label}</div>
        <div className="text-gray-400 text-sm">{description}</div>
      </div>
    </div>
  );
}

function ArchItem({ label, desc }: { label: string; desc: string }) {
  return (
    <div className="p-4 bg-lattice-surface border border-lattice-border rounded-lg hover:border-neon-cyan/50 transition-colors">
      <div className="font-semibold text-white text-sm">{label}</div>
      <div className="text-gray-400 text-xs mt-1">{desc}</div>
    </div>
  );
}
