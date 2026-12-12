import { render } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { MathMarkdown } from "../math-markdown";

describe("MathMarkdown Korean inside LaTeX", () => {
  it("renders Hangul inside math and \\text{} using hangul_fallback spans without KaTeX strict warnings", () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => undefined);

    const { container } = render(
      <MathMarkdown
        markdown={
          "수식 $f(한글) = \\frac{분자}{분모} + x^2$ 및 $\\text{고유값(Eigenvalue)} = \\lambda_1$"
        }
      />
    );

    const hangulNodes = Array.from(container.querySelectorAll(".katex .hangul_fallback"));
    const renderedHangul = hangulNodes.map((node) => node.textContent).join("");
    expect(renderedHangul).toContain("한글");
    expect(renderedHangul).toContain("분자");
    expect(renderedHangul).toContain("분모");
    expect(renderedHangul).toContain("고유값");

    expect(warnSpy).not.toHaveBeenCalled();
    warnSpy.mockRestore();
  });

  it("renders fenced ```svg schematic diagrams inline as sanitized vector figures while stripping scripts and event handlers", () => {
    const markdown = [
      "개념 설명 문단입니다.",
      "",
      "```svg",
      '<svg viewBox="0 0 320 120" xmlns="http://www.w3.org/2000/svg" onload="alert(1)">',
      '  <script>alert("xss")</script>',
      '  <rect x="12" y="16" width="120" height="60" rx="8" stroke="currentColor" fill="none" onclick="evil()" />',
      '  <text x="28" y="52" fill="currentColor">코일 자속 Φ_B</text>',
      "</svg>",
      "```",
    ].join("\n");

    const { container } = render(<MathMarkdown markdown={markdown} />);

    const figure = container.querySelector("figure.markdown-diagram");
    if (figure === null) {
      throw new Error("Expected figure.markdown-diagram to be rendered");
    }
    const svg = container.querySelector("figure.markdown-diagram svg");
    if (svg === null) {
      throw new Error("Expected inline svg inside figure.markdown-diagram");
    }
    expect(container.querySelector("figure.markdown-diagram script")).toBeNull();
    expect(svg.getAttribute("onload")).toBeNull();
    const rect = container.querySelector("figure.markdown-diagram rect");
    if (rect === null) {
      throw new Error("Expected rect inside sanitized svg");
    }
    expect(rect.getAttribute("onclick")).toBeNull();
    expect(figure.textContent).toContain("코일 자속 Φ_B");
  });
});
