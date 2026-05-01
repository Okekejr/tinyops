'use client';

import { useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { Plus, Webhook, X, Check, ChevronDown, ChevronRight } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { toast } from 'sonner';
import { cn } from '@/lib/utils';

interface WebhookEndpoint {
  id: string;
  url: string;
  events: string[];
  status: 'active' | 'failing';
  lastDelivery: string | null;
}

const AVAILABLE_EVENTS = [
  { value: 'rule.failed', label: 'Rule failed' },
  { value: 'rule.succeeded', label: 'Rule succeeded' },
  { value: 'pr.merged', label: 'PR merged' },
  { value: 'deploy.blocked', label: 'Deploy blocked' },
  { value: 'policy.violated', label: 'Policy violated' },
  { value: 'approval.requested', label: 'Approval requested' },
  { value: 'approval.completed', label: 'Approval completed' },
  { value: 'member.invited', label: 'Member invited' },
  { value: 'member.removed', label: 'Member removed' },
];

function AddEndpointModal({ onClose, onAdd }: { onClose: () => void; onAdd: (endpoint: WebhookEndpoint) => void }) {
  const [url, setUrl] = useState('');
  const [events, setEvents] = useState<string[]>([]);

  const toggleEvent = (value: string) => {
    setEvents((prev) => prev.includes(value) ? prev.filter((e) => e !== value) : [...prev, value]);
  };

  const handleAdd = () => {
    const endpoint: WebhookEndpoint = {
      id: crypto.randomUUID(),
      url,
      events,
      status: 'active',
      lastDelivery: null,
    };
    onAdd(endpoint);
    toast('Webhook management is coming soon. Your request has been noted.');
    onClose();
  };

  const isValidUrl = url.startsWith('https://') && url.length > 10;

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm"
      onClick={onClose}
    >
      <motion.div
        initial={{ scale: 0.95, opacity: 0 }}
        animate={{ scale: 1, opacity: 1 }}
        exit={{ scale: 0.95, opacity: 0 }}
        transition={{ type: 'spring', bounce: 0.15, duration: 0.3 }}
        className="w-full max-w-md rounded-xl border border-edge bg-surface-secondary p-6 max-h-[80vh] overflow-y-auto"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between mb-5">
          <h3 className="text-sm font-semibold text-content-primary">Add Webhook Endpoint</h3>
          <button onClick={onClose} className="flex h-7 w-7 items-center justify-center rounded-lg hover:bg-surface-tertiary transition-colors">
            <X className="h-4 w-4 text-content-tertiary" />
          </button>
        </div>

        <div className="space-y-4">
          <div className="space-y-1.5">
            <label className="text-xs font-medium text-content-secondary">Endpoint URL</label>
            <input
              type="url"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              placeholder="https://your-server.com/webhooks"
              className="w-full h-9 px-3 rounded-lg bg-surface-primary border border-edge text-sm text-content-primary placeholder:text-content-tertiary focus:outline-none focus:ring-2 focus:ring-accent/30 focus:border-accent/40 transition-all"
              autoFocus
            />
            {url && !isValidUrl && <p className="text-2xs text-danger">URL must start with https://</p>}
          </div>

          <div className="space-y-2">
            <label className="text-xs font-medium text-content-secondary">Events to subscribe</label>
            <div className="space-y-1">
              {AVAILABLE_EVENTS.map((evt) => (
                <label key={evt.value} className="flex items-center gap-2.5 px-3 py-2 rounded-lg hover:bg-surface-tertiary/50 cursor-pointer transition-colors">
                  <input
                    type="checkbox"
                    checked={events.includes(evt.value)}
                    onChange={() => toggleEvent(evt.value)}
                    className="accent-accent"
                  />
                  <span className="text-xs text-content-secondary">{evt.label}</span>
                </label>
              ))}
            </div>
          </div>

          <div className="flex gap-2 pt-2">
            <Button variant="ghost" size="sm" onClick={onClose}>Cancel</Button>
            <Button size="sm" className="flex-1" onClick={handleAdd} disabled={!isValidUrl || events.length === 0}>
              Add Endpoint
            </Button>
          </div>

          <a
            href="https://docs.tinyops.cc/docs/webhooks"
            target="_blank"
            rel="noopener noreferrer"
            className="block text-center text-2xs text-accent hover:underline"
          >
            Webhook event reference →
          </a>
        </div>
      </motion.div>
    </motion.div>
  );
}

export function WebhookManager() {
  const [endpoints, setEndpoints] = useState<WebhookEndpoint[]>([]);
  const [showAdd, setShowAdd] = useState(false);
  const [expandedId, setExpandedId] = useState<string | null>(null);

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h3 className="text-sm font-medium text-content-primary">Webhooks</h3>
        <Button size="sm" variant="secondary" onClick={() => setShowAdd(true)}>
          <Plus className="h-3.5 w-3.5" />
          Add Endpoint
        </Button>
      </div>

      {endpoints.length === 0 ? (
        <div className="rounded-xl border border-dashed border-edge bg-surface-secondary/30 p-8 text-center">
          <Webhook className="h-7 w-7 text-content-tertiary mx-auto mb-3" />
          <p className="text-sm font-medium text-content-primary mb-1">No webhook endpoints</p>
          <p className="text-xs text-content-tertiary mb-4">Add one to receive real-time events from TinyOps.</p>
          <Button size="sm" variant="secondary" onClick={() => setShowAdd(true)}>Add Endpoint</Button>
        </div>
      ) : (
        <div className="rounded-xl border border-edge divide-y divide-edge">
          {endpoints.map((ep) => (
            <div key={ep.id}>
              <button
                onClick={() => setExpandedId(expandedId === ep.id ? null : ep.id)}
                className="w-full flex items-center gap-3 px-4 py-3 text-left hover:bg-surface-secondary/30 transition-colors"
              >
                <div className={cn('h-2 w-2 rounded-full', ep.status === 'active' ? 'bg-success' : 'bg-danger')} />
                <code className="text-xs font-mono text-content-secondary flex-1 truncate">{ep.url}</code>
                <Badge variant={ep.status === 'active' ? 'accent' : 'danger'} className="capitalize">{ep.status}</Badge>
                <span className="text-2xs text-content-tertiary">{ep.events.length} events</span>
                {expandedId === ep.id ? <ChevronDown className="h-3.5 w-3.5 text-content-tertiary" /> : <ChevronRight className="h-3.5 w-3.5 text-content-tertiary" />}
              </button>
              <AnimatePresence>
                {expandedId === ep.id && (
                  <motion.div
                    initial={{ height: 0, opacity: 0 }}
                    animate={{ height: 'auto', opacity: 1 }}
                    exit={{ height: 0, opacity: 0 }}
                    className="overflow-hidden"
                  >
                    <div className="px-4 pb-3 pt-1 space-y-2 border-t border-edge/30">
                      <p className="text-2xs text-content-tertiary">Subscribed events:</p>
                      <div className="flex flex-wrap gap-1">
                        {ep.events.map((evt) => (
                          <Badge key={evt} variant="default" className="text-2xs">{evt}</Badge>
                        ))}
                      </div>
                      <p className="text-2xs text-content-tertiary">
                        Last delivery: {ep.lastDelivery ?? 'Never'}
                      </p>
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
          ))}
        </div>
      )}

      <AnimatePresence>
        {showAdd && (
          <AddEndpointModal
            onClose={() => setShowAdd(false)}
            onAdd={(ep) => setEndpoints((prev) => [ep, ...prev])}
          />
        )}
      </AnimatePresence>
    </div>
  );
}
