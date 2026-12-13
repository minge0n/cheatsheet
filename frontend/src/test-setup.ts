import "@testing-library/jest-dom/vitest";

if (
  typeof globalThis.localStorage !== "object" ||
  globalThis.localStorage === null ||
  typeof globalThis.localStorage.getItem !== "function"
) {
  const store = new Map<string, string>();
  const memoryStorage: Storage = {
    get length(): number {
      return store.size;
    },
    clear(): void {
      store.clear();
    },
    getItem(key: string): string | null {
      const found = store.get(key);

      return found === undefined ? null : found;
    },
    key(index: number): string | null {
      const keys = Array.from(store.keys());
      const item = keys[index];

      return item === undefined ? null : item;
    },
    removeItem(key: string): void {
      store.delete(key);
    },
    setItem(key: string, value: string): void {
      store.set(key, String(value));
    },
  };
  Object.defineProperty(globalThis, "localStorage", {
    value: memoryStorage,
    configurable: true,
    writable: true,
  });
}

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

if (typeof globalThis.PointerEvent === "undefined") {
  class PointerEventShim extends MouseEvent {
    readonly pointerId: number;

    constructor(type: string, init: PointerEventInit = {}) {
      super(type, init);
      this.pointerId = init.pointerId === undefined ? 0 : init.pointerId;
    }
  }
  Object.defineProperty(globalThis, "PointerEvent", {
    value: PointerEventShim,
    configurable: true,
    writable: true,
  });
}
