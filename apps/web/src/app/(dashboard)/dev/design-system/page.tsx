'use client';

import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { Toggle } from '@/components/ui/toggle';
import { Card, CardHeader, CardTitle, CardDescription, CardContent, CardFooter } from '@/components/ui/card';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogBody, DialogFooter, DialogClose } from '@/components/ui/dialog';
import { Progress } from '@/components/ui/progress';
import { EmptyState } from '@/components/ui/empty-state';
import { Breadcrumb } from '@/components/ui/breadcrumb';
import { Spinner } from '@/components/ui/spinner';
import { Skeleton } from '@/components/ui/skeleton';
import { Tabs } from '@/components/ui/tabs';
import { Tooltip } from '@/components/ui/tooltip';
import { Kbd } from '@/components/ui/kbd';
import { Table } from '@/components/ui/table';
import { PageTransition } from '@/components/ui/motion';
import { toast } from 'sonner';
import { Search, Plus, Trash2, Settings, Mail, AlertCircle, Package } from 'lucide-react';

const sections = [
  'Colors', 'Typography', 'Shadows', 'Button', 'Input', 'Select', 'Textarea', 'Toggle',
  'Card', 'Badge', 'Dialog', 'Table', 'Tabs', 'Progress', 'Empty State', 'Breadcrumb',
  'Tooltip', 'Skeleton', 'Spinner', 'Kbd', 'Toast',
];

function Section({ id, title, children }: { id: string; title: string; children: React.ReactNode }) {
  return (
    <section id={id} className="scroll-mt-8">
      <h2 className="text-heading text-text-primary mb-6">{title}</h2>
      {children}
      <div className="border-t border-line-subtle mt-10 mb-10" />
    </section>
  );
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="mb-6">
      <p className="text-caption text-text-tertiary mb-3">{label}</p>
      <div className="flex flex-wrap items-center gap-3">{children}</div>
    </div>
  );
}

const selectOptions = [
  { value: 'react', label: 'React' },
  { value: 'vue', label: 'Vue' },
  { value: 'svelte', label: 'Svelte' },
  { value: 'angular', label: 'Angular' },
  { value: 'solid', label: 'SolidJS' },
];

const tableData = [
  { name: 'main', status: 'Protected', deploys: 142, lastDeploy: '2 hours ago' },
  { name: 'staging', status: 'Monitored', deploys: 89, lastDeploy: '30 min ago' },
  { name: 'develop', status: 'Open', deploys: 256, lastDeploy: '5 min ago' },
];

export default function DesignSystemPage() {
  const [selectValue, setSelectValue] = useState('');
  const [toggleChecked, setToggleChecked] = useState(true);
  const [toggleUnchecked, setToggleUnchecked] = useState(false);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [dialogSize, setDialogSize] = useState<'sm' | 'md' | 'lg'>('md');
  const [activeTab, setActiveTab] = useState('overview');

  return (
    <PageTransition>
      <div className="flex gap-8">
        <nav className="sticky top-8 hidden lg:block w-48 shrink-0 self-start">
          <p className="text-caption font-medium text-text-tertiary uppercase tracking-wide mb-3">Components</p>
          <ul className="space-y-1">
            {sections.map((s) => (
              <li key={s}>
                <a
                  href={`#${s.toLowerCase().replace(/\s/g, '-')}`}
                  className="text-body-sm text-text-secondary hover:text-text-primary transition-colors block py-1"
                >
                  {s}
                </a>
              </li>
            ))}
          </ul>
        </nav>

        <div className="flex-1 min-w-0 max-w-4xl">
          <h1 className="text-display text-text-primary mb-2">Design System</h1>
          <p className="text-body text-text-secondary mb-10">Component library and token reference for TinyOps.</p>

          {/* Colors */}
          <Section id="colors" title="Colors">
            <Row label="Backgrounds">
              {['bg-base', 'bg-surface', 'bg-raised', 'bg-elevated', 'bg-inset'].map((c) => (
                <div key={c} className="flex flex-col items-center gap-2">
                  <div className={`h-16 w-16 rounded-lg border border-line-subtle bg-${c}`} />
                  <span className="text-2xs text-text-tertiary">{c}</span>
                </div>
              ))}
            </Row>
            <Row label="Accent">
              {['accent', 'accent-hover', 'accent-muted', 'accent-subtle', 'accent-text'].map((c) => (
                <div key={c} className="flex flex-col items-center gap-2">
                  <div className={`h-12 w-12 rounded-lg`} style={{ backgroundColor: `rgb(var(--${c.replace('accent', 'accent-base').replace('accent-base-', 'accent-')}))` }} />
                  <span className="text-2xs text-text-tertiary">{c}</span>
                </div>
              ))}
            </Row>
            <Row label="Status">
              {['status-danger', 'status-warning', 'status-success', 'status-info'].map((c) => (
                <div key={c} className="flex flex-col items-center gap-2">
                  <div className={`h-12 w-12 rounded-lg`} style={{ backgroundColor: `rgb(var(--${c}))` }} />
                  <span className="text-2xs text-text-tertiary">{c}</span>
                </div>
              ))}
            </Row>
          </Section>

          {/* Typography */}
          <Section id="typography" title="Typography">
            <div className="space-y-4">
              <p className="text-display-lg">Display LG — 3rem (hero)</p>
              <p className="text-display">Display — 2.75rem</p>
              <p className="text-heading">Heading — 1.5rem</p>
              <p className="text-title">Title — 1.125rem</p>
              <p className="text-subheading">Subheading — 0.9375rem</p>
              <p className="text-body">Body — 0.875rem</p>
              <p className="text-body-sm">Body Sm — 0.8125rem</p>
              <p className="text-caption text-text-secondary">Caption — 0.75rem</p>
              <p className="text-overline text-text-tertiary uppercase">Overline — 0.6875rem</p>
              <p className="text-code font-mono text-accent-text">Code — 0.8125rem mono</p>
              <p className="text-code-sm font-mono text-accent-text">Code Sm — 0.75rem mono</p>
            </div>
            <div className="mt-8 rounded-lg bg-glow-hero p-12 text-center">
              <p className="text-display-lg text-text-primary">Hero Glow Background</p>
              <p className="text-body text-text-secondary mt-2">bg-glow-hero — subtle emerald radial gradient</p>
            </div>
          </Section>

          {/* Shadows */}
          <Section id="shadows" title="Shadows & Elevation">
            <Row label="Shadow scale">
              {['shadow-sm', 'shadow', 'shadow-md', 'shadow-lg'].map((s) => (
                <div key={s} className={`h-20 w-20 rounded-lg bg-bg-surface border border-line-subtle ${s}`}>
                  <span className="text-2xs text-text-tertiary p-2 block">{s}</span>
                </div>
              ))}
            </Row>
            <Row label="Glow & special">
              <div className="h-20 w-20 rounded-lg bg-bg-surface shadow-glow-accent">
                <span className="text-2xs text-text-tertiary p-2 block">glow-accent</span>
              </div>
              <div className="h-20 w-20 rounded-lg bg-bg-surface shadow-glow-danger">
                <span className="text-2xs text-text-tertiary p-2 block">glow-danger</span>
              </div>
              <div className="h-20 w-20 rounded-lg bg-bg-surface shadow-card">
                <span className="text-2xs text-text-tertiary p-2 block">card</span>
              </div>
            </Row>
          </Section>

          {/* Button */}
          <Section id="button" title="Button">
            <Row label="Variants">
              <Button variant="primary">Primary</Button>
              <Button variant="secondary">Secondary</Button>
              <Button variant="ghost">Ghost</Button>
              <Button variant="danger">Danger</Button>
              <Button variant="danger-solid">Danger Solid</Button>
              <Button variant="inverse">Inverse</Button>
              <Button variant="link">Link</Button>
            </Row>
            <Row label="Sizes">
              <Button size="xs">Extra Small</Button>
              <Button size="sm">Small</Button>
              <Button size="md">Medium</Button>
              <Button size="lg">Large</Button>
              <Button size="icon"><Plus className="h-4 w-4" /></Button>
              <Button size="icon-sm"><Plus className="h-3.5 w-3.5" /></Button>
            </Row>
            <Row label="States">
              <Button loading>Loading</Button>
              <Button disabled>Disabled</Button>
              <Button leftIcon={<Plus className="h-4 w-4" />}>With Icon</Button>
              <Button variant="danger-solid" leftIcon={<Trash2 className="h-4 w-4" />}>Delete</Button>
            </Row>
          </Section>

          {/* Input */}
          <Section id="input" title="Input">
            <div className="grid grid-cols-2 gap-6 max-w-xl">
              <Input label="Name" placeholder="Enter name..." />
              <Input label="Email" placeholder="Enter email..." leftIcon={<Mail className="h-4 w-4" />} />
              <Input label="With error" placeholder="Invalid input" error="This field is required" />
              <Input label="Disabled" placeholder="Cannot edit" disabled />
              <Input label="Ghost variant" placeholder="Ghost input" variant="ghost" />
              <Input label="Small" placeholder="Small input" size="sm" />
            </div>
          </Section>

          {/* Select */}
          <Section id="select" title="Select">
            <div className="grid grid-cols-2 gap-6 max-w-xl">
              <Select
                label="Framework"
                options={selectOptions}
                value={selectValue}
                onChange={setSelectValue}
                placeholder="Pick a framework..."
              />
              <Select
                label="Searchable"
                options={selectOptions}
                value=""
                onChange={() => {}}
                searchable
                placeholder="Search frameworks..."
              />
              <Select
                label="With error"
                options={selectOptions}
                value=""
                onChange={() => {}}
                error="Selection required"
              />
              <Select
                label="Loading"
                options={[]}
                value=""
                onChange={() => {}}
                loading
              />
            </div>
          </Section>

          {/* Textarea */}
          <Section id="textarea" title="Textarea">
            <div className="grid grid-cols-2 gap-6 max-w-xl">
              <Textarea label="Description" placeholder="Enter description..." />
              <Textarea label="Auto-resize" placeholder="Type to grow..." autoResize maxRows={6} />
              <Textarea label="With error" placeholder="Invalid" error="Description too short" />
              <Textarea label="Disabled" placeholder="Cannot edit" disabled />
            </div>
          </Section>

          {/* Toggle */}
          <Section id="toggle" title="Toggle">
            <div className="space-y-4 max-w-sm">
              <Toggle checked={toggleChecked} onChange={setToggleChecked} label="Enabled toggle" description="This feature is currently on" />
              <Toggle checked={toggleUnchecked} onChange={setToggleUnchecked} label="Disabled toggle" />
              <Toggle checked={true} onChange={() => {}} disabled label="Disabled (on)" />
              <Toggle checked={false} onChange={() => {}} disabled label="Disabled (off)" />
              <Toggle checked={true} onChange={() => {}} size="sm" aria-label="Small toggle" />
            </div>
          </Section>

          {/* Card */}
          <Section id="card" title="Card">
            <div className="grid grid-cols-2 gap-6">
              <Card variant="default"><p className="text-body-sm text-text-secondary">Default card</p></Card>
              <Card variant="raised"><p className="text-body-sm text-text-secondary">Raised card with shadow</p></Card>
              <Card variant="interactive" onClick={() => {}}><p className="text-body-sm text-text-secondary">Interactive — click me</p></Card>
              <Card variant="inset"><p className="text-body-sm text-text-secondary">Inset card</p></Card>
              <Card variant="feature"><p className="text-body-sm text-text-secondary">Feature card — hover for glow</p></Card>
              <Card variant="default" padding="none" className="col-span-2">
                <CardHeader className="px-6 pt-6">
                  <div>
                    <CardTitle>Compound Card</CardTitle>
                    <CardDescription>With header, content, and footer</CardDescription>
                  </div>
                </CardHeader>
                <CardContent className="px-6">
                  <p className="text-body-sm text-text-secondary">Card body content goes here.</p>
                </CardContent>
                <CardFooter className="px-6 pb-6">
                  <Button variant="ghost" size="sm">Cancel</Button>
                  <Button size="sm">Save</Button>
                </CardFooter>
              </Card>
            </div>
          </Section>

          {/* Badge */}
          <Section id="badge" title="Badge">
            <Row label="Variants">
              <Badge variant="default">Default</Badge>
              <Badge variant="accent">Accent</Badge>
              <Badge variant="success">Success</Badge>
              <Badge variant="warning">Warning</Badge>
              <Badge variant="danger">Danger</Badge>
              <Badge variant="info">Info</Badge>
              <Badge variant="outline">Outline</Badge>
              <Badge variant="shadow">Shadow</Badge>
            </Row>
            <Row label="Sizes">
              <Badge size="sm">Small</Badge>
              <Badge size="md">Medium</Badge>
              <Badge size="lg">Large</Badge>
            </Row>
            <Row label="Features">
              <Badge dot variant="success">Active</Badge>
              <Badge icon={<Settings className="h-3 w-3" />} variant="accent">With icon</Badge>
              <Badge removable onRemove={() => {}} variant="info">Removable</Badge>
            </Row>
          </Section>

          {/* Dialog */}
          <Section id="dialog" title="Dialog">
            <Row label="Trigger sizes">
              {(['sm', 'md', 'lg'] as const).map((s) => (
                <Button key={s} variant="secondary" onClick={() => { setDialogSize(s); setDialogOpen(true); }}>
                  Open {s}
                </Button>
              ))}
            </Row>
            <Dialog open={dialogOpen} onClose={() => setDialogOpen(false)}>
              <DialogContent size={dialogSize}>
                <DialogHeader>
                  <div>
                    <DialogTitle>Dialog Title</DialogTitle>
                    <DialogDescription>This is a {dialogSize} dialog with focus trap and scroll lock.</DialogDescription>
                  </div>
                  <DialogClose onClose={() => setDialogOpen(false)} />
                </DialogHeader>
                <DialogBody>
                  <p className="text-body-sm text-text-secondary">Dialog body content. Press Escape or click outside to close.</p>
                </DialogBody>
                <DialogFooter>
                  <Button variant="ghost" onClick={() => setDialogOpen(false)}>Cancel</Button>
                  <Button onClick={() => setDialogOpen(false)}>Confirm</Button>
                </DialogFooter>
              </DialogContent>
            </Dialog>
          </Section>

          {/* Table */}
          <Section id="table" title="Table">
            <Table.Root aria-label="Branches">
              <Table.Header>
                <tr>
                  <Table.HeaderCell sortable sortDirection="asc">Branch</Table.HeaderCell>
                  <Table.HeaderCell>Status</Table.HeaderCell>
                  <Table.HeaderCell sortable>Deploys</Table.HeaderCell>
                  <Table.HeaderCell>Last Deploy</Table.HeaderCell>
                </tr>
              </Table.Header>
              <Table.Body>
                {tableData.map((row) => (
                  <Table.Row key={row.name}>
                    <Table.Cell className="font-mono text-accent-text">{row.name}</Table.Cell>
                    <Table.Cell><Badge variant={row.status === 'Protected' ? 'success' : row.status === 'Monitored' ? 'warning' : 'default'} size="sm">{row.status}</Badge></Table.Cell>
                    <Table.Cell>{row.deploys}</Table.Cell>
                    <Table.Cell className="text-text-tertiary">{row.lastDeploy}</Table.Cell>
                  </Table.Row>
                ))}
              </Table.Body>
            </Table.Root>
          </Section>

          {/* Tabs */}
          <Section id="tabs" title="Tabs">
            <Tabs
              tabs={[{ id: 'overview', label: 'Overview' }, { id: 'settings', label: 'Settings' }, { id: 'logs', label: 'Logs' }]}
              activeTab={activeTab}
              onTabChange={setActiveTab}
            >
              <p className="text-body-sm text-text-secondary">Active tab: {activeTab}</p>
            </Tabs>
          </Section>

          {/* Progress */}
          <Section id="progress" title="Progress">
            <div className="space-y-6 max-w-md">
              <Progress value={72} label="Default" showValue />
              <Progress value={90} variant="success" label="Success" showValue />
              <Progress value={45} variant="warning" label="Warning" showValue size="md" />
              <Progress value={20} variant="danger" label="Danger" showValue />
              <Progress value={0} indeterminate label="Indeterminate" />
              <Progress value={65} label="Static (no animation)" showValue animated={false} />
            </div>
          </Section>

          {/* Empty State */}
          <Section id="empty-state" title="Empty State">
            <Card variant="inset">
              <EmptyState
                icon={<Package className="h-6 w-6 text-text-tertiary" />}
                title="No rules yet"
                description="Create your first deployment rule to start protecting your branches."
                action={{ label: 'Create Rule', onClick: () => {} }}
                secondaryAction={{ label: 'Learn more', onClick: () => {} }}
              />
            </Card>
            <div className="mt-6">
              <Card variant="inset">
                <EmptyState compact title="No results" description="Try adjusting your filters." />
              </Card>
            </div>
          </Section>

          {/* Breadcrumb */}
          <Section id="breadcrumb" title="Breadcrumb">
            <Breadcrumb items={[
              { label: 'Dashboard', href: '/dashboard' },
              { label: 'Rules', href: '/rules' },
              { label: 'Deploy Protection Rule' },
            ]} />
          </Section>

          {/* Tooltip */}
          <Section id="tooltip" title="Tooltip">
            <Row label="Sides">
              <Tooltip content="Top tooltip" side="top"><Button variant="secondary" size="sm">Top</Button></Tooltip>
              <Tooltip content="Bottom tooltip" side="bottom"><Button variant="secondary" size="sm">Bottom</Button></Tooltip>
              <Tooltip content="Left tooltip" side="left"><Button variant="secondary" size="sm">Left</Button></Tooltip>
              <Tooltip content="Right tooltip" side="right"><Button variant="secondary" size="sm">Right</Button></Tooltip>
            </Row>
          </Section>

          {/* Skeleton */}
          <Section id="skeleton" title="Skeleton">
            <Row label="Variants">
              <Skeleton width={200} />
              <Skeleton variant="circular" width={40} height={40} />
              <Skeleton variant="rectangular" width={200} height={80} />
            </Row>
            <Row label="Multi-line">
              <Skeleton lines={3} width="300px" />
            </Row>
          </Section>

          {/* Spinner */}
          <Section id="spinner" title="Spinner">
            <Row label="Sizes">
              <Spinner size="sm" />
              <Spinner size="md" />
              <Spinner size="lg" />
            </Row>
          </Section>

          {/* Kbd */}
          <Section id="kbd" title="Kbd">
            <Row label="Key combinations">
              <span className="flex items-center gap-1"><Kbd>⌘</Kbd><Kbd>K</Kbd></span>
              <span className="flex items-center gap-1"><Kbd>Ctrl</Kbd><Kbd>Shift</Kbd><Kbd>P</Kbd></span>
              <Kbd>Esc</Kbd>
              <Kbd>Enter</Kbd>
            </Row>
          </Section>

          {/* Toast */}
          <Section id="toast" title="Toast">
            <Row label="Trigger toasts">
              <Button variant="secondary" size="sm" onClick={() => toast.success('Successfully saved!')}>Success</Button>
              <Button variant="secondary" size="sm" onClick={() => toast.error('Something went wrong')}>Error</Button>
              <Button variant="secondary" size="sm" onClick={() => toast('A neutral message')}>Default</Button>
            </Row>
          </Section>
        </div>
      </div>
    </PageTransition>
  );
}
