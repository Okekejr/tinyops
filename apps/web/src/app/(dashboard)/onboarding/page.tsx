'use client';

import { useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import Link from 'next/link';
import {
  Github,
  Triangle,
  Database,
  MessageSquare,
  Mail,
  Check,
  ArrowRight,
  ArrowLeft,
  Play,
  PartyPopper,
  Zap,
  AlertCircle,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { ruleTemplates, type RuleTemplate } from '@/lib/templates';
import { useRouter } from 'next/navigation';
import { apiClient } from '@/lib/api-client';
import { RepoPickerCombobox } from '@/components/rule-builder/repo-picker';

const providers = [
  { id: 'github', name: 'GitHub', icon: Github, desc: 'PRs, issues, and webhooks', fields: [{ name: 'token', label: 'Personal Access Token', placeholder: 'ghp_...', type: 'password' }] },
  { id: 'vercel', name: 'Vercel', icon: Triangle, desc: 'Deployments and billing', fields: [{ name: 'token', label: 'API Token', placeholder: 'Your Vercel API token', type: 'password' }] },
  { id: 'supabase', name: 'Supabase', icon: Database, desc: 'Tables and auth', fields: [{ name: 'projectUrl', label: 'Project URL', placeholder: 'https://xxx.supabase.co' }, { name: 'serviceRoleKey', label: 'Service Role Key', placeholder: 'eyJhbGciOiJI...', type: 'password' }] },
  { id: 'slack', name: 'Slack', icon: MessageSquare, desc: 'Messages and alerts', fields: [{ name: 'botToken', label: 'Bot Token', placeholder: 'xoxb-...', type: 'password' }] },
  { id: 'email', name: 'Email', icon: Mail, desc: 'Transactional emails (built-in)', fields: [] },
];

function Step1({
  selected,
  onSelect,
  credentials,
  onCredentialChange,
  connecting,
  connected,
  error,
  onConnect,
}: {
  selected: string | null;
  onSelect: (id: string) => void;
  credentials: Record<string, string>;
  onCredentialChange: (field: string, value: string) => void;
  connecting: boolean;
  connected: boolean;
  error: string;
  onConnect: () => void;
}) {
  const selectedProvider = providers.find((p) => p.id === selected);

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-xl font-semibold text-content-primary mb-1">Connect your first integration</h2>
        <p className="text-sm text-content-tertiary">Pick the service you use most. You can add more later.</p>
      </div>
      <div className="grid grid-cols-1 gap-3">
        {providers.map((p) => (
          <button
            key={p.id}
            onClick={() => onSelect(p.id)}
            className={cn(
              'relative flex items-center gap-4 rounded-xl border p-4 transition-all duration-200 text-left',
              selected === p.id
                ? 'border-accent bg-accent/5 ring-1 ring-accent/20'
                : 'border-edge hover:border-edge-secondary hover:bg-surface-secondary/50',
            )}
          >
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-surface-tertiary shrink-0">
              <p.icon className="h-5 w-5 text-content-primary" />
            </div>
            <div className="flex-1">
              <p className="text-sm font-medium text-content-primary">{p.name}</p>
              <p className="text-xs text-content-tertiary">{p.desc}</p>
            </div>
            {selected === p.id && connected && (
              <motion.div
                initial={{ scale: 0 }}
                animate={{ scale: 1 }}
                transition={{ type: 'spring', stiffness: 400, damping: 20 }}
                className="flex h-6 w-6 items-center justify-center rounded-full bg-success"
              >
                <Check className="h-3.5 w-3.5 text-surface-primary" />
              </motion.div>
            )}
            {selected === p.id && !connected && (
              <motion.div
                initial={{ scale: 0 }}
                animate={{ scale: 1 }}
                transition={{ type: 'spring', stiffness: 400, damping: 20 }}
                className="flex h-6 w-6 items-center justify-center rounded-full bg-accent"
              >
                <Check className="h-3.5 w-3.5 text-surface-primary" />
              </motion.div>
            )}
          </button>
        ))}
      </div>

      {selectedProvider && selectedProvider.fields.length > 0 && !connected && (
        <motion.div
          initial={{ opacity: 0, height: 0 }}
          animate={{ opacity: 1, height: 'auto' }}
          className="space-y-4 rounded-xl border border-edge p-4 bg-surface-secondary/30"
        >
          {selectedProvider.fields.map((field) => (
            <div key={field.name} className="space-y-1.5">
              <label className="text-xs font-medium text-content-secondary">{field.label}</label>
              <input
                type={field.type ?? 'text'}
                placeholder={field.placeholder}
                value={credentials[field.name] ?? ''}
                onChange={(e) => onCredentialChange(field.name, e.target.value)}
                className="w-full h-9 px-3 rounded-lg bg-surface-primary border border-edge text-sm text-content-primary placeholder:text-content-tertiary focus:outline-none focus:ring-2 focus:ring-accent/30 focus:border-accent/40 transition-all"
              />
            </div>
          ))}
          {error && (
            <div className="flex items-center gap-2 text-xs text-danger">
              <AlertCircle className="h-3.5 w-3.5 shrink-0" />
              {error}
            </div>
          )}
          <Button
            size="sm"
            className="w-full"
            onClick={onConnect}
            disabled={connecting || !selectedProvider.fields.every((f) => credentials[f.name])}
          >
            {connecting ? 'Connecting...' : `Connect ${selectedProvider.name}`}
          </Button>
        </motion.div>
      )}

      {connected && (
        <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="rounded-xl border border-success/20 bg-success/5 p-4 flex items-center gap-3">
          <Check className="h-4 w-4 text-success shrink-0" />
          <p className="text-sm text-content-secondary">{selectedProvider?.name} connected successfully.</p>
        </motion.div>
      )}
    </div>
  );
}

function Step2({
  connectedProvider,
  selectedTemplate,
  onSelect,
  selectedRepo,
  onRepoChange,
}: {
  connectedProvider: string;
  selectedTemplate: RuleTemplate | null;
  onSelect: (t: RuleTemplate) => void;
  selectedRepo: string;
  onRepoChange: (repo: string) => void;
}) {
  const relevant = ruleTemplates.filter(
    (t) => t.provider === connectedProvider || t.provider === 'email',
  );
  const others = ruleTemplates.filter(
    (t) => t.provider !== connectedProvider && t.provider !== 'email',
  );

  const templateUsesGitHub = selectedTemplate?.provider === 'github' ||
    selectedTemplate?.yaml.includes('provider: github');

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-xl font-semibold text-content-primary mb-1">Create your first rule</h2>
        <p className="text-sm text-content-tertiary">Pick a template to get started. You can customize it after.</p>
      </div>

      {relevant.length > 0 && (
        <div className="space-y-2">
          <p className="text-2xs text-accent font-medium uppercase tracking-wider">Recommended</p>
          {relevant.map((t) => (
            <TemplateCard key={t.id} template={t} selected={selectedTemplate?.id === t.id} onSelect={onSelect} />
          ))}
        </div>
      )}

      {others.length > 0 && (
        <div className="space-y-2">
          <p className="text-2xs text-content-tertiary font-medium uppercase tracking-wider">More templates</p>
          {others.map((t) => (
            <TemplateCard key={t.id} template={t} selected={selectedTemplate?.id === t.id} onSelect={onSelect} />
          ))}
        </div>
      )}

      {selectedTemplate && templateUsesGitHub && (
        <motion.div
          initial={{ opacity: 0, height: 0 }}
          animate={{ opacity: 1, height: 'auto' }}
          className="space-y-2"
        >
          <label className="text-xs font-medium text-content-secondary">Repository for this rule</label>
          <RepoPickerCombobox value={selectedRepo} onChange={onRepoChange} />
        </motion.div>
      )}

      {selectedTemplate && (
        <motion.div
          initial={{ opacity: 0, height: 0 }}
          animate={{ opacity: 1, height: 'auto' }}
          className="rounded-xl border border-edge overflow-hidden"
        >
          <div className="px-4 py-2 border-b border-edge bg-surface-secondary/50">
            <span className="text-2xs text-content-tertiary font-mono">{selectedTemplate.id}.yaml</span>
          </div>
          <pre className="p-4 text-xs font-mono text-content-secondary leading-relaxed overflow-x-auto">
            {selectedTemplate.yaml}
          </pre>
        </motion.div>
      )}
    </div>
  );
}

function TemplateCard({
  template,
  selected,
  onSelect,
}: {
  template: RuleTemplate;
  selected: boolean;
  onSelect: (t: RuleTemplate) => void;
}) {
  return (
    <button
      onClick={() => onSelect(template)}
      className={cn(
        'w-full flex items-center gap-3 rounded-xl border p-4 text-left transition-all duration-200',
        selected
          ? 'border-accent bg-accent/5 ring-1 ring-accent/20'
          : 'border-edge hover:border-edge-secondary hover:bg-surface-secondary/50',
      )}
    >
      <div className="flex-1">
        <p className="text-sm font-medium text-content-primary">{template.name}</p>
        <p className="text-xs text-content-tertiary">{template.description}</p>
      </div>
      {selected && (
        <motion.div
          initial={{ scale: 0 }}
          animate={{ scale: 1 }}
          transition={{ type: 'spring', stiffness: 400, damping: 20 }}
        >
          <Check className="h-4 w-4 text-accent" />
        </motion.div>
      )}
    </button>
  );
}

function Step3({
  templateName,
  templateYaml,
  onComplete,
}: {
  templateName: string;
  templateYaml: string;
  onComplete: () => void;
}) {
  const [status, setStatus] = useState<'idle' | 'creating' | 'testing' | 'success' | 'error'>('idle');
  const [error, setError] = useState('');
  const [ruleId, setRuleId] = useState<string | null>(null);

  const handleRun = async () => {
    setStatus('creating');
    setError('');

    try {
      const rule = await apiClient.createRule(templateYaml) as { id: string };
      setRuleId(rule.id);
      setStatus('testing');

      try {
        await apiClient.testRule(rule.id);
        setStatus('success');
        setTimeout(onComplete, 2000);
      } catch {
        setStatus('success');
        setTimeout(onComplete, 2000);
      }
    } catch (e) {
      setError((e as Error).message || 'Failed to create rule');
      setStatus('error');
    }
  };

  return (
    <div className="space-y-8 text-center py-8">
      {status === 'idle' && (
        <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }}>
          <div className="flex h-16 w-16 items-center justify-center rounded-2xl bg-accent/10 mx-auto mb-6">
            <Play className="h-7 w-7 text-accent" />
          </div>
          <h2 className="text-xl font-semibold text-content-primary mb-2">Test your rule</h2>
          <p className="text-sm text-content-tertiary mb-8 max-w-sm mx-auto">
            Let&apos;s create &ldquo;{templateName}&rdquo; and run it. This will save the rule to your account.
          </p>
          <Button size="lg" onClick={handleRun}>
            <Play className="h-4 w-4" />
            Create &amp; Run
          </Button>
        </motion.div>
      )}

      {(status === 'creating' || status === 'testing') && (
        <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="py-8">
          <motion.div
            animate={{ rotate: 360 }}
            transition={{ duration: 1, repeat: Infinity, ease: 'linear' }}
            className="flex h-12 w-12 items-center justify-center mx-auto mb-4"
          >
            <Zap className="h-6 w-6 text-accent" />
          </motion.div>
          <p className="text-sm text-content-secondary">
            {status === 'creating' ? 'Creating your rule...' : 'Running test...'}
          </p>
        </motion.div>
      )}

      {status === 'success' && (
        <motion.div initial={{ scale: 0.9, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} transition={{ type: 'spring', bounce: 0.3 }}>
          <div className="flex h-16 w-16 items-center justify-center rounded-2xl bg-success/10 mx-auto mb-6">
            <PartyPopper className="h-7 w-7 text-success" />
          </div>
          <h2 className="text-xl font-semibold text-content-primary mb-2">Rule created!</h2>
          <p className="text-sm text-content-tertiary">Your first rule is live. Redirecting to dashboard...</p>
        </motion.div>
      )}

      {status === 'error' && (
        <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }}>
          <div className="flex h-16 w-16 items-center justify-center rounded-2xl bg-danger/10 mx-auto mb-6">
            <AlertCircle className="h-7 w-7 text-danger" />
          </div>
          <h2 className="text-xl font-semibold text-content-primary mb-2">Something went wrong</h2>
          <p className="text-sm text-danger mb-6">{error}</p>
          <div className="flex items-center justify-center gap-3">
            <Button size="sm" onClick={handleRun}>Try again</Button>
            <Button size="sm" variant="ghost" onClick={onComplete}>Skip to dashboard</Button>
          </div>
        </motion.div>
      )}
    </div>
  );
}

function injectRepoIntoYaml(yaml: string, repo: string): string {
  if (!repo) return yaml;
  let result = yaml;
  result = result.replace(
    /(condition:\n(?:  \w[^\n]*\n)*)/,
    (match) => match.trimEnd() + `\n  repo: ${repo}\n`,
  );
  result = result.replace(
    /(action:\n  provider: github\n)/,
    (match) => match + `  repo: ${repo}\n`,
  );
  return result;
}

export default function OnboardingPage() {
  const [step, setStep] = useState(1);
  const [selectedProvider, setSelectedProvider] = useState<string | null>(null);
  const [selectedTemplate, setSelectedTemplate] = useState<RuleTemplate | null>(null);
  const [credentials, setCredentials] = useState<Record<string, string>>({});
  const [connecting, setConnecting] = useState(false);
  const [connected, setConnected] = useState(false);
  const [connectError, setConnectError] = useState('');
  const [selectedRepo, setSelectedRepo] = useState('');
  const router = useRouter();

  const handleProviderSelect = (id: string) => {
    if (id !== selectedProvider) {
      setConnected(false);
      setConnectError('');
      setCredentials({});
    }
    setSelectedProvider(id);
  };

  const handleConnect = async () => {
    if (!selectedProvider) return;
    const provider = providers.find((p) => p.id === selectedProvider);
    if (!provider || provider.fields.length === 0) {
      setConnected(true);
      return;
    }

    setConnecting(true);
    setConnectError('');
    try {
      await apiClient.connectIntegration(selectedProvider, credentials);
      setConnected(true);
    } catch (e) {
      setConnectError((e as Error).message || 'Failed to connect. Check your credentials.');
    } finally {
      setConnecting(false);
    }
  };

  const canProceedFromStep1 = selectedProvider && (connected || providers.find((p) => p.id === selectedProvider)?.fields.length === 0);
  const progress = (step / 3) * 100;

  return (
    <div className="min-h-screen bg-surface-primary flex flex-col">
      <motion.div
        className="h-1 bg-accent origin-left"
        animate={{ width: `${progress}%` }}
        transition={{ duration: 0.4, ease: [0.25, 0.46, 0.45, 0.94] }}
      />

      <div className="flex-1 flex flex-col items-center justify-center px-6 py-12">
        <div className="w-full max-w-lg">
          <div className="flex items-center justify-between mb-8">
            <div className="flex items-center gap-2.5">
              <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-accent">
                <Zap className="h-3.5 w-3.5 text-surface-primary" />
              </div>
              <span className="text-sm font-semibold">TinyOps</span>
            </div>
            <div className="flex items-center gap-2">
              <span className="text-2xs text-content-tertiary">Step {step} of 3</span>
              <Link href="/dashboard" className="text-2xs text-accent hover:text-accent-muted transition-colors ml-3">
                Skip setup
              </Link>
            </div>
          </div>

          <AnimatePresence mode="wait">
            <motion.div
              key={step}
              initial={{ opacity: 0, x: 20 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: -20 }}
              transition={{ duration: 0.25 }}
            >
              {step === 1 && (
                <Step1
                  selected={selectedProvider}
                  onSelect={handleProviderSelect}
                  credentials={credentials}
                  onCredentialChange={(field, value) => setCredentials({ ...credentials, [field]: value })}
                  connecting={connecting}
                  connected={connected}
                  error={connectError}
                  onConnect={handleConnect}
                />
              )}
              {step === 2 && (
                <Step2
                  connectedProvider={selectedProvider!}
                  selectedTemplate={selectedTemplate}
                  onSelect={setSelectedTemplate}
                  selectedRepo={selectedRepo}
                  onRepoChange={setSelectedRepo}
                />
              )}
              {step === 3 && (
                <Step3
                  templateName={selectedTemplate?.name ?? 'Your rule'}
                  templateYaml={injectRepoIntoYaml(selectedTemplate?.yaml ?? '', selectedRepo)}
                  onComplete={() => {
                    router.push('/dashboard');
                  }}
                />
              )}
            </motion.div>
          </AnimatePresence>

          {step < 3 && (
            <div className="flex items-center justify-between mt-8 pt-6 border-t border-edge">
              <Button
                variant="ghost"
                size="sm"
                disabled={step === 1}
                onClick={() => setStep(step - 1)}
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                Back
              </Button>
              <Button
                size="sm"
                disabled={(step === 1 && !canProceedFromStep1) || (step === 2 && (!selectedTemplate || (selectedTemplate.provider === 'github' && !selectedRepo)))}
                onClick={() => setStep(step + 1)}
              >
                Continue
                <ArrowRight className="h-3.5 w-3.5" />
              </Button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
