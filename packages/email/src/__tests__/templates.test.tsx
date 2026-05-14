import { createElement } from 'react';
import { render } from '@react-email/render';
import { describe, it, expect } from 'vitest';
import { templates, type TemplateEntry } from '../index';

describe.each(Object.entries(templates))('Template: %s', (name: string, entry: TemplateEntry) => {
  const component = entry.component;
  const props = (component as any).PreviewProps;

  it('renders without undefined values', async () => {
    const html = await render(createElement(component, props));
    expect(html).not.toContain('>undefined<');
  });

  it('does not use borderLeft pattern', async () => {
    const html = await render(createElement(component, props));
    expect(html).not.toMatch(/border-left:\s*3px/);
  });

  it('renders to non-empty HTML', async () => {
    const html = await render(createElement(component, props));
    expect(html.length).toBeGreaterThan(100);
  });

  it('contains TinyOps branding', async () => {
    const html = await render(createElement(component, props));
    expect(html).toContain('TinyOps');
  });
});
