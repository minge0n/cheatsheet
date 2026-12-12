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
});
