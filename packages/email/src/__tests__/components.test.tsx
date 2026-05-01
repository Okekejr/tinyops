import { createElement } from 'react';
import { render } from '@react-email/render';
import { describe, it, expect } from 'vitest';
import { AlertBox } from '../components/alert-box';
import { CtaButton } from '../components/cta-button';
import { StatusIndicator } from '../components/status-indicator';
import { ProgressBar } from '../components/progress-bar';
import { StepList } from '../components/step-list';

describe('AlertBox', () => {
  it('does not use borderLeft', async () => {
    const html = await render(createElement(AlertBox, {
      severity: 'danger',
      title: 'Test',
      children: 'Content',
    }));
    expect(html).not.toMatch(/border-left:\s*3px/);
  });

  it('has 8px border-radius', async () => {
    const html = await render(createElement(AlertBox, {
      severity: 'warning',
      title: 'Test',
      children: 'Content',
    }));
    expect(html).toContain('border-radius:8px');
  });

  it('shows severity icon for danger', async () => {
    const html = await render(createElement(AlertBox, {
      severity: 'danger',
      title: 'Alert',
      children: 'Content',
    }));
    expect(html).toContain('✕');
  });

  it('shows severity icon for warning', async () => {
    const html = await render(createElement(AlertBox, {
      severity: 'warning',
      title: 'Alert',
      children: 'Content',
    }));
    expect(html).toContain('⚠');
  });

  it('shows severity icon for info', async () => {
    const html = await render(createElement(AlertBox, {
      severity: 'info',
      title: 'Alert',
      children: 'Content',
    }));
    expect(html).toContain('ℹ');
  });
});

describe('CtaButton', () => {
  it('hides URL preview text by default', async () => {
    const html = await render(createElement(CtaButton, {
      href: 'https://example.com/test',
      children: 'Click me',
    }));
    expect(html).not.toContain('word-break');
  });

  it('shows URL preview text when showUrl is true', async () => {
    const html = await render(createElement(CtaButton, {
      href: 'https://example.com/test',
      children: 'Click me',
      showUrl: true,
    }));
    expect(html).toContain('word-break');
    expect(html).toContain('Geist Mono');
  });
});

describe('StatusIndicator', () => {
  it('shows checkmark for success', async () => {
    const html = await render(createElement(StatusIndicator, {
      status: 'success',
      label: 'OK',
    }));
    expect(html).toContain('✓');
  });

  it('shows warning icon for warning', async () => {
    const html = await render(createElement(StatusIndicator, {
      status: 'warning',
      label: 'Caution',
    }));
    expect(html).toContain('⚠');
  });

  it('shows X for danger', async () => {
    const html = await render(createElement(StatusIndicator, {
      status: 'danger',
      label: 'Error',
    }));
    expect(html).toContain('✕');
  });

  it('shows info icon for info', async () => {
    const html = await render(createElement(StatusIndicator, {
      status: 'info',
      label: 'Note',
    }));
    expect(html).toContain('ℹ');
  });

  it('shows dot for neutral', async () => {
    const html = await render(createElement(StatusIndicator, {
      status: 'neutral',
      label: 'Neutral',
    }));
    expect(html).toContain('●');
  });
});

describe('ProgressBar', () => {
  it('renders with correct percentage', async () => {
    const html = await render(createElement(ProgressBar, { percentage: 50 }));
    expect(html).toContain('width:50%');
  });

  it('auto-colors green below 70%', async () => {
    const html = await render(createElement(ProgressBar, { percentage: 60 }));
    expect(html).toContain('#10B981');
  });

  it('auto-colors amber at 70-89%', async () => {
    const html = await render(createElement(ProgressBar, { percentage: 75 }));
    expect(html).toContain('#F59E0B');
  });

  it('auto-colors red at 90%+', async () => {
    const html = await render(createElement(ProgressBar, { percentage: 95 }));
    expect(html).toContain('#EF4444');
  });

  it('respects color override', async () => {
    const html = await render(createElement(ProgressBar, {
      percentage: 50,
      color: '#FF00FF',
    }));
    expect(html).toContain('#FF00FF');
  });

  it('clamps to 0-100', async () => {
    const html = await render(createElement(ProgressBar, { percentage: 150 }));
    expect(html).not.toContain('width:150%');
  });

  it('handles 0% without collapsing', async () => {
    const html = await render(createElement(ProgressBar, { percentage: 0 }));
    expect(html).toContain('width:100%');
    expect(html).not.toContain('width:0%');
  });

  it('handles 100% with full border-radius', async () => {
    const html = await render(createElement(ProgressBar, { percentage: 100 }));
    expect(html).toContain('border-radius:3px');
    expect(html).not.toContain('width:0%');
  });
});

describe('StepList', () => {
  it('renders numbered steps', async () => {
    const html = await render(createElement(StepList, {
      steps: ['First', 'Second', 'Third'],
    }));
    expect(html).toContain('First');
    expect(html).toContain('Second');
    expect(html).toContain('Third');
    expect(html).toMatch(/1.*\./);
    expect(html).toMatch(/2.*\./);
    expect(html).toMatch(/3.*\./);
  });

  it('returns null for empty array', () => {
    const result = StepList({ steps: [] });
    expect(result).toBeNull();
  });
});
