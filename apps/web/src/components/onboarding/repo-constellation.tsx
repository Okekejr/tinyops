'use client';

import { useMemo } from 'react';
import { motion, useReducedMotion } from 'framer-motion';
import { cn } from '@/lib/utils';

export interface RepoNode {
  id: string;
  name: string;
  status: 'queued' | 'scanning' | 'protected' | 'unprotected' | 'partial';
}

interface RepoConstellationProps {
  nodes: RepoNode[];
  maxVisible?: number;
  className?: string;
  reconnecting?: boolean;
}

const goldenAngle = Math.PI * (3 - Math.sqrt(5));

function getNodePosition(index: number, total: number): { cx: number; cy: number } {
  const radius = 100 * Math.sqrt((index + 1) / (total + 1));
  const angle = (index + 1) * goldenAngle;
  return {
    cx: 150 + radius * Math.cos(angle),
    cy: 150 + radius * Math.sin(angle),
  };
}

const statusColor: Record<RepoNode['status'], string> = {
  queued: 'rgb(63 63 70)',
  scanning: 'rgb(52 211 153)',
  protected: 'rgb(34 197 94)',
  unprotected: 'rgb(239 68 68)',
  partial: 'rgb(234 179 8)',
};

export function RepoConstellation({ nodes, maxVisible = 20, className, reconnecting = false }: RepoConstellationProps) {
  const shouldReduceMotion = useReducedMotion();
  const visibleNodes = nodes.slice(0, maxVisible);
  const overflowCount = Math.max(0, nodes.length - maxVisible);

  const protectedCount = nodes.filter(n => n.status === 'protected').length;
  const unprotectedCount = nodes.filter(n => n.status === 'unprotected' || n.status === 'partial').length;

  const nodeCount = visibleNodes.length;
  const positions = useMemo(
    () => Array.from({ length: nodeCount }, (_, i) => getNodePosition(i, nodeCount)),
    [nodeCount],
  );

  return (
    <>
      <div className={cn('hidden sm:block', className)}>
        <svg
          viewBox="0 0 300 300"
          className="w-full max-w-[200px] md:max-w-[300px] mx-auto"
          role="img"
          aria-label={`Repository scan: ${protectedCount} protected, ${unprotectedCount} need attention`}
        >
          <title>Repository scan progress</title>
          {visibleNodes.map((node, i) => (
            <motion.circle
              key={node.id}
              cx={positions[i]?.cx ?? 150}
              cy={positions[i]?.cy ?? 150}
              r={node.status === 'scanning' ? 8 : 6}
              fill={statusColor[node.status]}
              initial={shouldReduceMotion ? { opacity: 1 } : { scale: 0, opacity: 0 }}
              animate={{
                scale: node.status === 'scanning' && !shouldReduceMotion ? [1, 1.3, 1] : 1,
                opacity: reconnecting
                  ? (shouldReduceMotion ? 0.7 : [0.5, 1, 0.5])
                  : 1,
                fill: statusColor[node.status],
              }}
              transition={{
                scale: node.status === 'scanning'
                  ? { repeat: Infinity, duration: 1.5, ease: 'easeInOut' }
                  : { type: 'spring', stiffness: 300, damping: 20 },
                opacity: reconnecting && !shouldReduceMotion
                  ? { repeat: Infinity, duration: 2, ease: 'easeInOut' }
                  : shouldReduceMotion ? { duration: 0 } : { duration: 0.3, delay: i * 0.05 },
                fill: { duration: 0.6, delay: i * 0.03 },
              }}
            >
              <title>{node.name} — {node.status}</title>
            </motion.circle>
          ))}
          {overflowCount > 0 && (
            <g>
              <circle cx={150} cy={280} r={12} fill="rgb(39 39 42)" />
              <text x={150} y={284} textAnchor="middle" fontSize={10} fill="rgb(161 161 170)">
                +{overflowCount}
              </text>
            </g>
          )}
        </svg>
        <div className="flex items-center justify-center gap-4 text-2xs text-content-tertiary mt-2">
          <span className="flex items-center gap-1">
            <span className="w-2 h-2 rounded-full bg-success" /> Protected
          </span>
          <span className="flex items-center gap-1">
            <span className="w-2 h-2 rounded-full bg-danger" /> Needs attention
          </span>
        </div>
      </div>
      <div className="block sm:hidden text-center text-xs text-content-tertiary">
        {nodes.some(n => n.status === 'scanning' || n.status === 'queued')
          ? `Scanning repos...`
          : `${protectedCount} protected, ${unprotectedCount} need attention`
        }
      </div>
    </>
  );
}
