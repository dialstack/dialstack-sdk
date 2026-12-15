/** A set that forgets its oldest entry past `max`: for state only a late event needs. */
export function boundedSet(max: number) {
  const s = new Set<string>();
  return {
    add(v: string): void {
      s.add(v);
      if (s.size > max) s.delete(s.values().next().value as string);
    },
    has: (v: string) => s.has(v),
    delete: (v: string) => s.delete(v),
    get size() {
      return s.size;
    },
  };
}
