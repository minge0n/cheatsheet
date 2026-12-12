import { describe, expect, it } from "vitest";
import {
  buildSandboxedWidgetSrcDoc,
  parseSandboxBridgeMessage,
} from "../open-intelligent-ui-sandbox";
import { parseInteractiveUiPayload, splitStudyContentSegments } from "../study-content-parser";

describe("splitStudyContentSegments", () => {
  it("preserves LaTeX braces while extracting problem directives and OpenIntelligentUI widgets", () => {
    const doc = [
      "# 연쇄법칙 (Chain Rule)",
      "",
      "수식 $\\frac{dy}{dx} = \\frac{dy}{du}\\cdot\\frac{du}{dx}$ 과 행렬 $$\\begin{pmatrix} a & b \\\\ c & d \\end{pmatrix}$$ 을 유지합니다.",
      "",
      ":::interactive-ui",
      JSON.stringify({
        title: "Slope Explorer",
        initialHeight: 320,
        css: ".box { color: var(--cs-fg); }",
        html: "<div class='box'>Graph</div>",
        jsFunctions: "function draw() {}",
        jsExpressions: "draw();",
      }),
      ":::",
      "",
      "연습 문제를 풀어보세요.",
      "",
      ':::problem{id="prob-uuid-1"}',
      ":::",
    ].join("\n");

    const segments = splitStudyContentSegments(doc);

    expect(segments).toHaveLength(4);
    expect(segments[0]).toEqual({
      kind: "markdown",
      markdown:
        "# 연쇄법칙 (Chain Rule)\n\n수식 $\\frac{dy}{dx} = \\frac{dy}{du}\\cdot\\frac{du}{dx}$ 과 행렬 $$\\begin{pmatrix} a & b \\\\ c & d \\end{pmatrix}$$ 을 유지합니다.",
    });
    expect(segments[1]).toEqual({
      kind: "interactive_ui",
      widget: {
        title: "Slope Explorer",
        initialHeight: 320,
        css: ".box { color: var(--cs-fg); }",
        html: "<div class='box'>Graph</div>",
        jsFunctions: "function draw() {}",
        jsExpressions: "draw();",
      },
    });
    expect(segments[2]).toEqual({
      kind: "markdown",
      markdown: "연습 문제를 풀어보세요.",
    });
    expect(segments[3]).toEqual({
      kind: "problem",
      problemId: "prob-uuid-1",
    });
  });

  it("rejects malformed interactive UI payloads safely", () => {
    expect(parseInteractiveUiPayload({ title: "Missing HTML" })).toBeNull();
  });
});

describe("OpenIntelligentUI sandbox builder and postMessage validator", () => {
  it("injects theme CSS tokens and validates frame-scoped postMessage payloads", () => {
    const srcDoc = buildSandboxedWidgetSrcDoc(
      {
        title: "Dark Widget",
        initialHeight: 280,
        css: ".root { background: var(--cs-surface); }",
        html: "<div class='root'>Hello</div>",
        jsFunctions: "",
        jsExpressions: "",
      },
      "dark",
      "frame-42"
    );

    expect(srcDoc).toContain("--cs-bg:");
    expect(srcDoc).toContain("cheatsheetSandbox");
    expect(srcDoc).toContain("createScene3D");
    expect(srcDoc).toContain("setupCanvas");
    expect(srcDoc).toContain("arrow3D");
    expect(srcDoc).toContain("polygon3D");
    expect(srcDoc).toContain("frame-42");

    const validPrompt = parseSandboxBridgeMessage(
      {
        source: "cheatsheet-sandbox",
        frameId: "frame-42",
        type: "send_prompt",
        text: "Explain this tangent line",
      },
      "frame-42"
    );
    expect(validPrompt).toEqual({
      type: "send_prompt",
      text: "Explain this tangent line",
    });

    const wrongFrame = parseSandboxBridgeMessage(
      {
        source: "cheatsheet-sandbox",
        frameId: "frame-99",
        type: "resize",
        height: 400,
      },
      "frame-42"
    );
    expect(wrongFrame).toBeNull();
  });
});
