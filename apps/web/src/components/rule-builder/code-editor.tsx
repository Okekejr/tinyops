'use client';

import { useMemo, Component, type ReactNode } from 'react';
import CodeMirror, { EditorView } from '@uiw/react-codemirror';
import { yaml } from '@codemirror/lang-yaml';
import { HighlightStyle, syntaxHighlighting } from '@codemirror/language';
import { tags } from '@lezer/highlight';
import { Check, X, AlertTriangle } from 'lucide-react';
import { cn } from '@/lib/utils';

interface CodeEditorProps {
  value: string;
  onChange: (value: string) => void;
  validationErrors: { line: number; message: string }[];
  className?: string;
}

const darkTheme = EditorView.theme({
  '&': {
    backgroundColor: 'rgb(9 9 11)',
    color: 'rgb(212 212 216)',
    fontSize: '13px',
  },
  '.cm-content': {
    fontFamily: 'var(--font-geist-mono), monospace',
    padding: '16px 0',
  },
  '.cm-gutters': {
    backgroundColor: 'rgb(9 9 11)',
    color: 'rgb(113 113 122)',
    border: 'none',
    paddingLeft: '8px',
  },
  '.cm-activeLineGutter': {
    backgroundColor: 'transparent',
    color: 'rgb(161 161 170)',
  },
  '.cm-activeLine': {
    backgroundColor: 'rgba(39 39 42 / 0.5)',
  },
  '.cm-selectionBackground': {
    backgroundColor: 'rgba(52 211 153 / 0.15) !important',
  },
  '.cm-cursor': {
    borderLeftColor: 'rgb(52 211 153)',
  },
  '.cm-focused .cm-selectionBackground': {
    backgroundColor: 'rgba(52 211 153 / 0.2) !important',
  },
  '.cm-focused': {
    outline: 'none',
  },
}, { dark: true });

const highlightStyle = HighlightStyle.define([
  { tag: tags.propertyName, color: 'rgb(52 211 153)' },
  { tag: tags.string, color: 'rgb(253 186 116)' },
  { tag: tags.number, color: 'rgb(186 230 253)' },
  { tag: tags.bool, color: 'rgb(186 230 253)' },
  { tag: tags.null, color: 'rgb(161 161 170)' },
  { tag: tags.comment, color: 'rgb(113 113 122)' },
  { tag: tags.atom, color: 'rgb(212 212 216)' },
  { tag: tags.keyword, color: 'rgb(52 211 153)' },
  { tag: tags.meta, color: 'rgb(161 161 170)' },
]);

class EditorErrorBoundary extends Component<{ children: ReactNode; fallback: ReactNode }, { hasError: boolean }> {
  state = { hasError: false };
  static getDerivedStateFromError() { return { hasError: true }; }
  render() {
    if (this.state.hasError) return this.props.fallback;
    return this.props.children;
  }
}

export function CodeEditor({ value, onChange, validationErrors, className }: CodeEditorProps) {
  const extensions = useMemo(() => [yaml(), darkTheme, syntaxHighlighting(highlightStyle)], []);

  const hasErrors = validationErrors.length > 0;
  const isValid = value.trim().length > 0 && !hasErrors;

  return (
    <EditorErrorBoundary
      fallback={
        <div className="rounded-xl border border-edge p-8 text-center">
          <AlertTriangle className="h-5 w-5 text-warning mx-auto mb-2" />
          <p className="text-sm text-content-secondary">Editor failed to load.</p>
          <p className="text-xs text-content-tertiary mt-1">Use the Visual tab or refresh the page.</p>
        </div>
      }
    >
      <div className={cn('rounded-xl border border-edge overflow-hidden', className)}>
        <div className="flex items-center justify-between px-4 py-2 border-b border-edge bg-surface-secondary/50">
          <span className="text-2xs font-medium text-content-tertiary uppercase tracking-wider">YAML</span>
          <span className="text-2xs text-content-tertiary font-mono">{value.split('\n').length} lines</span>
        </div>

        <CodeMirror
          value={value}
          onChange={onChange}
          extensions={extensions}
          basicSetup={{
            lineNumbers: true,
            foldGutter: false,
            highlightActiveLine: true,
            highlightSelectionMatches: true,
            bracketMatching: true,
            autocompletion: false,
          }}
          minHeight="300px"
          maxHeight="600px"
        />

        <div className={cn(
          'flex items-center gap-3 px-4 py-2 border-t border-edge text-2xs',
          hasErrors ? 'bg-danger/5' : isValid ? 'bg-success/5' : 'bg-surface-secondary/30',
        )}>
          {hasErrors ? (
            <>
              <X className="h-3 w-3 text-danger" />
              <span className="text-danger">{validationErrors[0].message}</span>
              {validationErrors.length > 1 && (
                <span className="text-danger/70">+{validationErrors.length - 1} more</span>
              )}
            </>
          ) : isValid ? (
            <>
              <Check className="h-3 w-3 text-success" />
              <span className="text-success">Valid YAML</span>
              <Check className="h-3 w-3 text-success" />
              <span className="text-success">Schema valid</span>
            </>
          ) : (
            <span className="text-content-tertiary">Enter YAML to validate</span>
          )}
        </div>
      </div>
    </EditorErrorBoundary>
  );
}
