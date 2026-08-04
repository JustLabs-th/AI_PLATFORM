'use client';

import React from 'react';
import Editor, { type BeforeMount } from '@monaco-editor/react';
import type { editor, Position } from 'monaco-editor';
import { formatPythonSource } from '@/components/workflow/pythonFormatting';

interface CodeEditorProps {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  minHeight?: number;
  disabled?: boolean;
}

const EVENT_FIELDS = [
  ['camera_key', 'str', 'Stable camera key configured on the Edge.'],
  ['track_id', 'int', 'DeepStream tracker identity for this object.'],
  ['class_id', 'int', 'Numeric class emitted by the model.'],
  ['class_name', 'str', 'Resolved model class name, for example motortruck.'],
  ['confidence', 'float', 'Inference confidence from 0.0 to 1.0.'],
  ['bbox', 'list[float]', 'Normalized [x, y, width, height] bounding box.'],
  ['zone_id', 'str', 'Stable identifier of the matched zone.'],
  ['zone_name', 'str', 'Display name of the matched zone.'],
  ['inside', 'bool', 'Whether the tracked object is currently inside the zone.'],
  ['transition', 'str', 'Zone transition: entered or exited.'],
  ['occurred_at', 'str', 'UTC RFC3339 timestamp assigned by the Edge Agent.'],
] as const;

let pythonLanguageConfigured = false;

const configurePython: BeforeMount = (monaco) => {
  if (pythonLanguageConfigured) return;
  pythonLanguageConfigured = true;

  monaco.languages.registerCompletionItemProvider('python', {
    triggerCharacters: ['.'],
    provideCompletionItems(model: editor.ITextModel, position: Position) {
      const prefix = model.getLineContent(position.lineNumber).slice(0, position.column - 1);
      if (!/\bevent\.\w*$/.test(prefix)) return { suggestions: [] };
      const word = model.getWordUntilPosition(position);
      const range = {
        startLineNumber: position.lineNumber,
        endLineNumber: position.lineNumber,
        startColumn: word.startColumn,
        endColumn: word.endColumn,
      };
      return {
        suggestions: EVENT_FIELDS.map(([name, type, description]) => ({
          label: name,
          kind: monaco.languages.CompletionItemKind.Field,
          insertText: name,
          detail: `EventMetadata.${name}: ${type}`,
          documentation: description,
          range,
          sortText: `0-${name}`,
        })),
      };
    },
  });

  monaco.languages.registerHoverProvider('python', {
    provideHover(model: editor.ITextModel, position: Position) {
      const word = model.getWordAtPosition(position);
      if (!word) return null;
      const field = EVENT_FIELDS.find(([name]) => name === word.word);
      if (!field) return null;
      const [name, type, description] = field;
      return {
        range: new monaco.Range(position.lineNumber, word.startColumn, position.lineNumber, word.endColumn),
        contents: [
          { value: `\`EventMetadata.${name}: ${type}\`` },
          { value: description },
        ],
      };
    },
  });

  monaco.languages.registerDocumentFormattingEditProvider('python', {
    provideDocumentFormattingEdits(model: editor.ITextModel) {
      return [{
        range: model.getFullModelRange(),
        text: formatPythonSource(model.getValue()),
      }];
    },
  });
};

export const CodeEditor: React.FC<CodeEditorProps> = ({
  value,
  onChange,
  placeholder,
  minHeight = 180,
  disabled,
}) => (
  <Editor
    height={`${minHeight}px`}
    language="python"
    theme="vs-dark"
    value={value}
    beforeMount={configurePython}
    onChange={(next) => onChange(next || '')}
    options={{
      readOnly: disabled,
      minimap: { enabled: minHeight >= 400 },
      fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
      fontSize: 13,
      lineHeight: 20,
      padding: { top: 12, bottom: 12 },
      automaticLayout: true,
      scrollBeyondLastLine: false,
      quickSuggestions: { other: true, comments: false, strings: false },
      suggestOnTriggerCharacters: true,
      tabSize: 4,
      insertSpaces: true,
      wordWrap: 'on',
      ariaLabel: placeholder || 'Python code editor',
    }}
  />
);
