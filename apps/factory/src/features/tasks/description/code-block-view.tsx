// A code block in the description editor, drawn in Streamdown's frame (the language row, Download
// and Copy, line numbers) like the read-only view's, so the editor swaps in without the block
// changing height (packages/ui/src/components/code-block-frame.tsx). Only the code is editable.
import {
  CODE_BLOCK_BODY_CLASS,
  CODE_BLOCK_CLASS,
  CodeBlockTop,
  CodeLineNumbers,
} from "@birdwatch/factory-ui/src/components/code-block-frame";
import { NodeViewContent, NodeViewWrapper, type ReactNodeViewProps } from "@tiptap/react";

/** The lines the editor shows for the code: a trailing newline shows an empty last line. */
export function codeLineCount(code: string): number {
  return code.split("\n").length;
}

export function CodeBlockView({ node }: ReactNodeViewProps) {
  const language = typeof node.attrs.language === "string" ? node.attrs.language : "";
  const code = node.textContent;
  return (
    <NodeViewWrapper
      className={CODE_BLOCK_CLASS}
      data-language={language}
      data-streamdown="code-block"
      dir="ltr"
    >
      <div className="contents" contentEditable={false} suppressContentEditableWarning>
        <CodeBlockTop code={code} language={language} />
      </div>
      <div
        className={CODE_BLOCK_BODY_CLASS}
        data-language={language}
        data-streamdown="code-block-body"
      >
        {/* The lines never wrap, as in the read-only view: a long line scrolls the body. */}
        <div className="flex">
          <span className="contents" contentEditable={false} suppressContentEditableWarning>
            <CodeLineNumbers count={codeLineCount(code)} />
          </span>
          <pre className="flex-1" style={{ whiteSpace: "pre" }}>
            <NodeViewContent<"code"> as="code" style={{ whiteSpace: "pre" }} />
          </pre>
        </div>
      </div>
    </NodeViewWrapper>
  );
}
