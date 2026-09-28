/**
 * Resolve a relative href against an absolute document path (POSIX or Windows).
 */
export function resolvePathAgainstDocument(
  documentPath: string,
  relativeHref: string,
): string | null {
  const href = relativeHref.trim();
  if (!href) {
    return null;
  }
  if (/^(https?:|data:|blob:|asset:|tauri:)/i.test(href)) {
    return null;
  }
  if (href.startsWith("//") || /^\s*javascript:/i.test(href)) {
    return null;
  }
  // Already absolute filesystem path.
  if (href.startsWith("/") || /^[a-zA-Z]:[\\/]/.test(href)) {
    return href.replace(/\\/g, "/");
  }

  const normalizedDoc = documentPath.replace(/\\/g, "/");
  const winDrive = /^([a-zA-Z]:)/.exec(normalizedDoc);
  const dirOnly = normalizedDoc.slice(0, normalizedDoc.lastIndexOf("/") + 1);
  const withoutDrive = winDrive
    ? dirOnly.slice(winDrive[1].length)
    : dirOnly;
  const stack = withoutDrive.split("/").filter((part, index, all) => {
    if (part.length > 0) {
      return true;
    }
    // Keep a single leading empty segment for POSIX roots.
    return !winDrive && index === 0 && all.length > 1;
  });

  for (const segment of href.replace(/\\/g, "/").split("/")) {
    if (!segment || segment === ".") {
      continue;
    }
    if (segment === "..") {
      if (stack.length > 0 && stack[stack.length - 1] !== "") {
        stack.pop();
      }
      continue;
    }
    stack.push(segment);
  }

  const joined = stack.join("/");
  if (winDrive) {
    return `${winDrive[1]}${joined.startsWith("/") ? joined : `/${joined}`}`;
  }
  return joined.startsWith("/") ? joined : `/${joined}`;
}
