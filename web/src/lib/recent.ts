/**
 * The home page's "Recent on this device" list: names of files the tools
 * worked on, and what they did. Kept in this browser's local storage only.
 */

export interface RecentItem {
  name: string;
  /** What happened, short: "Mastered · −11 LUFS". */
  detail: string;
  /** The tool's page, to open it again. */
  page: string;
  at: number;
}

const KEY = "lacquer.recent";
const MAX_ITEMS = 6;

export function recentItems(): RecentItem[] {
  try {
    const items: unknown = JSON.parse(localStorage.getItem(KEY) ?? "[]");
    return Array.isArray(items) ? (items as RecentItem[]).filter((i) => typeof i?.name === "string") : [];
  } catch {
    return [];
  }
}

/** Adds an item at the top, replacing an earlier one for the same file and page. */
export function remember(name: string, detail: string, page: string): void {
  const others = recentItems().filter((i) => i.name !== name || i.page !== page);
  const items = [{ name, detail, page, at: Date.now() }, ...others].slice(0, MAX_ITEMS);
  try {
    localStorage.setItem(KEY, JSON.stringify(items));
  } catch {
    // Storage full or blocked: the list is a convenience, so carry on.
  }
}

export function forgetRecent(): void {
  try {
    localStorage.removeItem(KEY);
  } catch {
    // As above.
  }
}
