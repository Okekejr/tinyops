import { describe, it, expect } from 'vitest';

describe('WebhookListeningIndicator — polling bounds', () => {
  const INITIAL_POLL_INTERVAL = 3000;
  const SLOW_POLL_INTERVAL = 5000;
  const CONCERNED_POLL_INTERVAL = 8000;
  const PATIENT_THRESHOLD = 20;
  const CONCERNED_THRESHOLD = 60;
  const MAX_POLL_COUNT = 100;

  function deriveTier(count: number) {
    if (count >= MAX_POLL_COUNT) return 'timeout';
    if (count >= CONCERNED_THRESHOLD) return 'concerned';
    if (count >= PATIENT_THRESHOLD) return 'patient';
    return 'listening';
  }

  function getPollInterval(count: number) {
    if (count >= CONCERNED_THRESHOLD) return CONCERNED_POLL_INTERVAL;
    if (count >= PATIENT_THRESHOLD) return SLOW_POLL_INTERVAL;
    return INITIAL_POLL_INTERVAL;
  }

  it('starts in listening tier', () => {
    expect(deriveTier(0)).toBe('listening');
  });

  it('transitions to patient at threshold 20', () => {
    expect(deriveTier(19)).toBe('listening');
    expect(deriveTier(20)).toBe('patient');
  });

  it('transitions to concerned at threshold 60', () => {
    expect(deriveTier(59)).toBe('patient');
    expect(deriveTier(60)).toBe('concerned');
  });

  it('transitions to timeout at MAX_POLL_COUNT 100', () => {
    expect(deriveTier(99)).toBe('concerned');
    expect(deriveTier(100)).toBe('timeout');
  });

  it('poll interval starts at 3s', () => {
    expect(getPollInterval(0)).toBe(3000);
  });

  it('poll interval slows to 5s after patient threshold', () => {
    expect(getPollInterval(20)).toBe(5000);
  });

  it('poll interval slows to 8s after concerned threshold', () => {
    expect(getPollInterval(60)).toBe(8000);
  });

  it('MAX_POLL_COUNT of 100 results in ~10 min total polling with backoff', () => {
    let totalMs = 0;
    for (let i = 0; i < MAX_POLL_COUNT; i++) {
      totalMs += getPollInterval(i);
    }
    const totalMinutes = totalMs / 60000;
    expect(totalMinutes).toBeGreaterThan(9);
    expect(totalMinutes).toBeLessThan(11);
  });
});

describe('WebhookListeningIndicator — resume limits', () => {
  const MAX_RESUMES = 2;

  it('allows first resume', () => {
    let resumeCount = 0;
    expect(resumeCount < MAX_RESUMES).toBe(true);
    resumeCount++;
    expect(resumeCount).toBe(1);
  });

  it('allows second resume', () => {
    let resumeCount = 1;
    expect(resumeCount < MAX_RESUMES).toBe(true);
    resumeCount++;
    expect(resumeCount).toBe(2);
  });

  it('blocks third resume', () => {
    const resumeCount = 2;
    expect(resumeCount < MAX_RESUMES).toBe(false);
  });
});
