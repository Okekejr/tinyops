import { Github, Triangle, Database, HelpCircle } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import type { SuggestionSource } from '@tinyops/shared';

export interface SourceConfig {
  icon: LucideIcon;
  label: string;
  tint: string;
  iconColor: string;
  dotColor: string;
  hoverGlowClass: string;
  activeBorderClass: string;
}

export const SOURCE_CONFIG: Record<SuggestionSource, SourceConfig> = {
  github: {
    icon: Github,
    label: 'GitHub',
    tint: 'bg-[#f0f6fc]/[0.06]',
    iconColor: 'text-[#e6edf3]',
    dotColor: 'bg-[#e6edf3]',
    hoverGlowClass: 'group-hover:shadow-[0_0_8px_-2px_rgba(230,237,243,0.3)]',
    activeBorderClass: 'border-[#e6edf3]/20',
  },
  vercel: {
    icon: Triangle,
    label: 'Vercel',
    tint: 'bg-white/[0.06]',
    iconColor: 'text-white',
    dotColor: 'bg-white',
    hoverGlowClass: 'group-hover:shadow-[0_0_8px_-2px_rgba(255,255,255,0.3)]',
    activeBorderClass: 'border-white/20',
  },
  supabase: {
    icon: Database,
    label: 'Supabase',
    tint: 'bg-[#3ECF8E]/[0.08]',
    iconColor: 'text-[#3ECF8E]',
    dotColor: 'bg-[#3ECF8E]',
    hoverGlowClass: 'group-hover:shadow-[0_0_8px_-2px_rgba(62,207,142,0.3)]',
    activeBorderClass: 'border-[#3ECF8E]/20',
  },
};

const UNKNOWN_SOURCE: SourceConfig = {
  icon: HelpCircle,
  label: 'Unknown',
  tint: 'bg-content-tertiary/[0.06]',
  iconColor: 'text-content-tertiary',
  dotColor: 'bg-content-tertiary',
  hoverGlowClass: 'group-hover:shadow-[0_0_8px_-2px_rgba(128,128,128,0.3)]',
  activeBorderClass: 'border-content-tertiary/20',
};

export function getSourceConfig(source: string | null | undefined): SourceConfig {
  if (!source) return UNKNOWN_SOURCE;
  return SOURCE_CONFIG[source as SuggestionSource] ?? UNKNOWN_SOURCE;
}
