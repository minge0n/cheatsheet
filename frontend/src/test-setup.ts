import "@testing-library/jest-dom/vitest";

if (typeof globalThis.ResizeObserver === "undefined") {
  class ResizeObserverShim implements ResizeObserver {
    observe(): void {}

    unobserve(): void {}

    disconnect(): void {}
  }
  globalThis.ResizeObserver = ResizeObserverShim;
}

if (!Reflect.has(Element.prototype, "hasPointerCapture")) {
  Element.prototype.hasPointerCapture = () => false;
}

if (!Reflect.has(Element.prototype, "releasePointerCapture")) {
  Element.prototype.releasePointerCapture = () => undefined;
}

if (!Reflect.has(Element.prototype, "scrollTo")) {
  Element.prototype.scrollTo = () => undefined;
}

if (!Reflect.has(Element.prototype, "scrollIntoView")) {
  Element.prototype.scrollIntoView = () => undefined;
}
