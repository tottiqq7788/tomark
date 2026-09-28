import { unified } from "unified";
import rehypeParse from "rehype-parse";
import rehypeSanitize from "rehype-sanitize";
import rehypeStringify from "rehype-stringify";
import type { Element, Parents, Root, RootContent } from "hast";
import type { PreviewAnchor } from "@/shared/types";
import { buildLineAnchorMap } from "@/markdown/buildLineAnchorMap";
import type { RenderResult } from "@/shared/types";
import { htmlSanitizeSchema } from "./htmlSanitizeSchema";

const HTML_ANCHORABLE_TAGS = new Set([
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "p",
  "pre",
  "blockquote",
  "ul",
  "ol",
  "li",
  "table",
  "thead",
  "tbody",
  "tr",
  "hr",
  "div",
  "section",
  "article",
  "header",
  "footer",
  "nav",
  "main",
  "aside",
  "figure",
  "figcaption",
]);

function isElement(node: RootContent | Parents): node is Element {
  return node.type === "element";
}

function classNameTokens(value: unknown): string[] {
  if (Array.isArray(value)) {
    return value.map((item) => String(item));
  }
  if (typeof value === "string") {
    return value.split(/\s+/).filter(Boolean);
  }
  return [];
}

function hasClass(node: Element, name: string): boolean {
  const target = name.toLowerCase();
  return classNameTokens(node.properties?.className).some(
    (token) => token.toLowerCase() === target,
  );
}

function relTokens(node: Element): string[] {
  const relRaw = node.properties?.rel as unknown;
  if (Array.isArray(relRaw)) {
    return relRaw.map(String);
  }
  if (typeof relRaw === "string") {
    return relRaw.split(/\s+/).filter(Boolean);
  }
  return [];
}

function readLine(node: Element): { start: number; end: number } | null {
  const pos = node.position;
  if (!pos?.start?.line || !pos?.end?.line) {
    return null;
  }
  return { start: pos.start.line, end: pos.end.line };
}

function stripEventHandlers(tree: Root) {
  const visit = (node: Root | Element) => {
    if (isElement(node) && node.properties) {
      const next: Record<string, unknown> = { ...node.properties };
      for (const key of Object.keys(next)) {
        if (/^on/i.test(key)) {
          delete next[key];
        }
      }
      for (const attr of ["href", "src", "action"] as const) {
        const raw = next[attr];
        if (typeof raw === "string" && /^\s*javascript:/i.test(raw)) {
          delete next[attr];
        }
      }
      node.properties = next as typeof node.properties;
    }
    const children =
      isElement(node) || node.type === "root" ? node.children : [];
    for (const child of children) {
      if (isElement(child)) {
        visit(child);
      }
    }
  };
  visit(tree);
}

function findElement(tree: Root, tagName: string): Element | null {
  const target = tagName.toLowerCase();
  const walk = (nodes: RootContent[]): Element | null => {
    for (const node of nodes) {
      if (!isElement(node)) {
        continue;
      }
      if (node.tagName.toLowerCase() === target) {
        return node;
      }
      const nested = walk(node.children);
      if (nested) {
        return nested;
      }
    }
    return null;
  };
  return walk(tree.children);
}

function collectHeadAssets(head: Element | null): Element[] {
  if (!head) {
    return [];
  }
  const assets: Element[] = [];
  for (const child of head.children) {
    if (!isElement(child)) {
      continue;
    }
    const tag = child.tagName.toLowerCase();
    if (tag === "style") {
      assets.push(child);
      continue;
    }
    if (
      tag === "link" &&
      relTokens(child).some((token) => token.toLowerCase() === "stylesheet")
    ) {
      assets.push(child);
    }
  }
  return assets;
}

function normalizeMermaidNodes(tree: Root) {
  const visit = (node: Root | Element) => {
    if (isElement(node) && node.tagName.toLowerCase() === "div" && hasClass(node, "mermaid")) {
      const tokens = classNameTokens(node.properties?.className);
      if (!tokens.some((t) => t.toLowerCase() === "mermaid")) {
        tokens.push("mermaid");
      }
      node.properties = {
        ...node.properties,
        className: tokens,
      };
    }
    const children =
      isElement(node) || node.type === "root" ? node.children : [];
    for (const child of children) {
      if (isElement(child)) {
        visit(child);
      }
    }
  };
  visit(tree);
}

export function attachHtmlAnchors(tree: Root): PreviewAnchor[] {
  const anchors: PreviewAnchor[] = [];
  let counter = 0;

  const visit = (node: Root | Element) => {
    if (!isElement(node)) {
      if (node.type === "root") {
        for (const child of node.children) {
          if (isElement(child)) {
            visit(child);
          }
        }
      }
      return;
    }

    const lines = readLine(node);
    const tag = node.tagName.toLowerCase();
    const shouldAnchor = HTML_ANCHORABLE_TAGS.has(tag) && lines !== null;

    if (shouldAnchor && lines) {
      counter += 1;
      const id = `tm-a-${counter}`;
      node.properties = {
        ...node.properties,
        dataSourceLine: String(lines.start),
        dataSourceEnd: String(lines.end),
        dataAnchorId: id,
      };
      anchors.push({
        id,
        sourceLineStart: lines.start,
        sourceLineEnd: lines.end,
        blockType: tag,
      });
    }

    for (const child of node.children) {
      if (isElement(child)) {
        visit(child);
      }
    }
  };

  visit(tree);
  return anchors;
}

/**
 * Build a preview HAST from a full HTML document or fragment:
 * head styles/links + body children (or original root children for fragments).
 */
export function extractPreviewRoot(tree: Root): Root {
  const htmlEl = findElement(tree, "html");
  const head = findElement(tree, "head");
  const body = findElement(tree, "body");
  const assets = collectHeadAssets(head);

  if (body || htmlEl) {
    return {
      type: "root",
      children: [
        ...assets,
        ...(body ? body.children : htmlEl ? htmlEl.children : tree.children),
      ],
      position: tree.position,
    };
  }

  return tree;
}

export function renderHtmlDocument(source: string): RenderResult {
  const parsed = unified()
    .use(rehypeParse, { fragment: false })
    .parse(source) as Root;

  stripEventHandlers(parsed);
  const previewRoot = extractPreviewRoot(parsed);
  normalizeMermaidNodes(previewRoot);

  const sanitized = unified()
    .use(rehypeSanitize, htmlSanitizeSchema)
    .runSync(previewRoot) as Root;

  const anchors = attachHtmlAnchors(sanitized);
  const html = String(unified().use(rehypeStringify).stringify(sanitized));
  const lineToAnchor = buildLineAnchorMap(source, anchors);

  return { html, lineToAnchor, anchors };
}
