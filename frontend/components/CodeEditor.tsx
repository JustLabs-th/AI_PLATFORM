"use client";
import React from "react";
import Editor from "react-simple-code-editor";
import Prism from "prismjs";
import "prismjs/components/prism-python";

// Tokyo Night (VS Code theme) palette, mapped onto Prism's token classes.
const TOKYO_NIGHT_CSS = `
.tokyo-night-editor .token.comment,
.tokyo-night-editor .token.prolog,
.tokyo-night-editor .token.doctype,
.tokyo-night-editor .token.cdata { color: #565f89; font-style: italic; }
.tokyo-night-editor .token.keyword,
.tokyo-night-editor .token.operator.arrow,
.tokyo-night-editor .token.control-flow { color: #bb9af7; }
.tokyo-night-editor .token.string,
.tokyo-night-editor .token.triple-quoted-string,
.tokyo-night-editor .token.char { color: #9ece6a; }
.tokyo-night-editor .token.number,
.tokyo-night-editor .token.boolean { color: #ff9e64; }
.tokyo-night-editor .token.function,
.tokyo-night-editor .token.function-variable { color: #7aa2f7; }
.tokyo-night-editor .token.class-name,
.tokyo-night-editor .token.builtin { color: #2ac3de; }
.tokyo-night-editor .token.decorator,
.tokyo-night-editor .token.property,
.tokyo-night-editor .token.parameter { color: #e0af68; }
.tokyo-night-editor .token.punctuation,
.tokyo-night-editor .token.operator { color: #89ddff; }
.tokyo-night-editor .token.variable { color: #c0caf5; }
.tokyo-night-editor .token.self,
.tokyo-night-editor .token.important { color: #f7768e; }
`;

let injected = false;
function injectTheme() {
  if (injected || typeof document === "undefined") return;
  const style = document.createElement("style");
  style.setAttribute("data-tokyo-night-editor", "true");
  style.textContent = TOKYO_NIGHT_CSS;
  document.head.appendChild(style);
  injected = true;
}

interface CodeEditorProps {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  minHeight?: number;
  disabled?: boolean;
}

/** Python code editor styled after VS Code's Tokyo Night theme. */
export const CodeEditor: React.FC<CodeEditorProps> = ({ value, onChange, placeholder, minHeight = 180, disabled }) => {
  React.useEffect(() => { injectTheme(); }, []);

  return (
    <Editor
      value={value}
      onValueChange={onChange}
      highlight={(code) => Prism.highlight(code, Prism.languages.python, "python")}
      padding={12}
      disabled={disabled}
      placeholder={placeholder}
      textareaClassName="tokyo-night-editor-textarea"
      preClassName="tokyo-night-editor"
      style={{
        fontFamily: "ui-monospace, SFMono-Regular, Menlo, Consolas, monospace",
        fontSize: 12,
        lineHeight: "18px",
        minHeight,
        background: "#1a1b26",
        color: "#c0caf5",
        border: "1px solid #333",
        borderRadius: 6,
      }}
    />
  );
};
