function browserStorage(): Storage | null {
  if (
    typeof window === "undefined" ||
    typeof window.localStorage !== "object" ||
    window.localStorage === null ||
    typeof window.localStorage.getItem !== "function"
  ) {
    return null;
  }

  return window.localStorage;
}

export function readStoredValue(key: string): string | null {
  const storage = browserStorage();

  return storage === null ? null : storage.getItem(key);
}

export function writeStoredValue(key: string, value: string): void {
  const storage = browserStorage();
  if (storage !== null) {
    storage.setItem(key, value);
  }
}
