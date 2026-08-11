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
  modelMetadata?: Array<{ toolKey: string; task: string }>;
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
let activeModelMetadata: Array<{ toolKey: string; task: string }> = [];

const configurePython: BeforeMount = (monaco) => {
  if (pythonLanguageConfigured) return;
  pythonLanguageConfigured = true;

  monaco.languages.registerCompletionItemProvider('python', {
    triggerCharacters: ['.'],
    provideCompletionItems(model: editor.ITextModel, position: Position) {
      const prefix = model.getLineContent(position.lineNumber).slice(0, position.column - 1);
      const word = model.getWordUntilPosition(position);
      const range = {
        startLineNumber: position.lineNumber,
        endLineNumber: position.lineNumber,
        startColumn: word.startColumn,
        endColumn: word.endColumn,
      };
      const fieldSuggestion = (name: string, type: string, description: string) => ({
          label: name,
          kind: monaco.languages.CompletionItemKind.Field,
          insertText: name,
          detail: type,
          documentation: description,
          range,
          sortText: `0-${name}`,
      });
      if (/\bevent\.\w*$/.test(prefix)) {
        return { suggestions: [
          ...EVENT_FIELDS.map(([name, type, description]) => fieldSuggestion(name, `EventMetadata.${name}: ${type}`, description)),
          fieldSuggestion('models', 'EventMetadata.models: ModelResults', 'Results correlated from every Model node for this camera frame.'),
        ] };
      }
      if (/\bevent\.models\.\w*$/.test(prefix)) {
        return { suggestions: activeModelMetadata
          .filter(({ toolKey }) => /^[A-Za-z_]\w*$/.test(toolKey))
          .map(({ toolKey, task }) => fieldSuggestion(toolKey, `ModelResults.${toolKey}: ${task === 'pose' ? 'PoseResult' : 'DetectionResult'}`, `Metadata from Model node ${toolKey}.`)) };
      }
      const resultMatch = prefix.match(/\bevent\.models\.([A-Za-z_]\w*)\.\w*$/);
      if (resultMatch) {
        const spec = activeModelMetadata.find(({ toolKey }) => toolKey === resultMatch[1]);
        if (!spec) return { suggestions: [] };
        return { suggestions: spec.task === 'pose'
          ? [fieldSuggestion('task', 'PoseResult.task: str', 'The value is pose.'), fieldSuggestion('people', 'PoseResult.people: list[PosePerson]', 'People with normalized bbox and COCO keypoints.')]
          : [fieldSuggestion('task', 'DetectionResult.task: str', 'The value is detect.'), fieldSuggestion('objects', 'DetectionResult.objects: list[Detection]', 'Tracked detections from the primary model.')] };
      }
      return { suggestions: [] };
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
  modelMetadata = [],
}) => {
  activeModelMetadata = modelMetadata;
  return <Editor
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
  />;
};
