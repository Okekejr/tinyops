import { SUGGESTION_LIMITS } from '@tinyops/shared';

export function computeConfidence(detected: number, total: number): number {
  if (total < 1) return 0;
  const baseScore = (detected / total) * 100;
  const sampleSizeMultiplier = Math.min(3.0, 1.0 + Math.log2(total / 5));
  const raw = baseScore * Math.max(1, sampleSizeMultiplier);
  return Math.max(SUGGESTION_LIMITS.MIN_CONFIDENCE, Math.min(95, Math.round(raw)));
}

export function confidenceTierLabel(confidence: number): string {
  const { CONFIDENCE_TIERS } = SUGGESTION_LIMITS;
  if (confidence >= CONFIDENCE_TIERS.HIGH.min) return CONFIDENCE_TIERS.HIGH.description;
  if (confidence >= CONFIDENCE_TIERS.MEDIUM.min) return CONFIDENCE_TIERS.MEDIUM.description;
  return CONFIDENCE_TIERS.LOW.description;
}
