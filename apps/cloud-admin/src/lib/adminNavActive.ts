// CLOUD.01 — exactly one sidebar entry is highlighted: the longest nav path that
// matches the current location on a segment boundary ("/licenses/portal" must
// not also highlight "/licenses").
export function activeNavPath(pathname: string, paths: readonly string[]): string | null {
  let best: string | null = null;
  for (const to of paths) {
    const matches =
      to === "/" ? pathname === "/" : pathname === to || pathname.startsWith(`${to}/`);
    if (matches && (best === null || to.length > best.length)) best = to;
  }
  return best;
}
