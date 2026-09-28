export type DocumentKind = "markdown" | "html";

const MARKDOWN_EXT = new Set(["md", "markdown"]);
const HTML_EXT = new Set(["html", "htm"]);

export function extensionOfPath(path: string | null | undefined): string {
  if (!path) {
    return "";
  }
  const base = path.replace(/\\/g, "/").split("/").pop() ?? "";
  const dot = base.lastIndexOf(".");
  if (dot <= 0 || dot === base.length - 1) {
    return "";
  }
  return base.slice(dot + 1).toLowerCase();
}

export function documentKindFromPath(
  path: string | null | undefined,
): DocumentKind {
  const ext = extensionOfPath(path);
  if (HTML_EXT.has(ext)) {
    return "html";
  }
  return "markdown";
}

export function isHtmlPath(path: string | null | undefined): boolean {
  return documentKindFromPath(path) === "html";
}

export function isMarkdownPath(path: string | null | undefined): boolean {
  const ext = extensionOfPath(path);
  return !ext || MARKDOWN_EXT.has(ext);
}

export function isSupportedDocumentPath(path: string | null | undefined): boolean {
  const ext = extensionOfPath(path);
  return MARKDOWN_EXT.has(ext) || HTML_EXT.has(ext);
}
