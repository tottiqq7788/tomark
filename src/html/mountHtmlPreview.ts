import { scopeHtmlAuthorCss } from "@/html/scopeHtmlAuthorCss";

export const PREVIEW_HTML_BODY_ATTR = "data-preview-html-body";

/** Minimal chrome so Mermaid / image wrappers still look right inside the shadow tree. */
const PREVIEW_HTML_CHROME_CSS = `
:host {
  display: block;
  color: #1f2937;
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue",
    Arial, "Noto Sans", "PingFang SC", "Microsoft YaHei", sans-serif;
  font-size: 15px;
  line-height: 1.7;
  word-wrap: break-word;
}
[${PREVIEW_HTML_BODY_ATTR}] {
  /* Contain first/last child margins so the authored body background reaches
     the embedded viewport edges instead of exposing the white host chrome. */
  display: flow-root;
  box-sizing: border-box;
  min-height: 100%;
}
.mermaid-diagram {
  margin: 1em 0;
  overflow: auto;
  text-align: center;
}
.mermaid-diagram svg {
  max-width: 100%;
  height: auto;
}
.mermaid-error {
  margin: 1em 0;
  padding: 0.75em 1em;
  border-radius: 8px;
  background: #fef2f2;
  color: #991b1b;
}
.preview-image {
  display: inline-block;
  max-width: 100%;
  line-height: 0;
  vertical-align: middle;
}
.preview-image img {
  display: block;
  max-width: 100%;
  height: auto;
}
.preview-flash {
  outline: 2px solid #93c5fd;
  outline-offset: 2px;
  border-radius: 4px;
}
[data-anchor-id],
.preview-flash {
  scroll-margin-top: 12px;
}
`;

/**
 * HTML documents are embedded in a split pane rather than owning a browser
 * viewport. Keep root layout fluid so authored page-width caps do not turn the
 * preview into a narrow island. Typography, colors, padding, backgrounds and
 * all descendant rules remain authored CSS.
 */
const PREVIEW_HTML_ROOT_LAYOUT_CSS = `
:host {
  width: 100% !important;
  min-width: 0 !important;
  max-width: none !important;
  margin: 0 !important;
}
[${PREVIEW_HTML_BODY_ATTR}] {
  width: 100% !important;
  min-width: 0 !important;
  max-width: none !important;
  margin: 0 !important;
}
`;

export type MountedHtmlPreview = {
  host: HTMLElement;
  shadowRoot: ShadowRoot;
  body: HTMLElement;
};

function isElement(node: ChildNode): node is HTMLElement {
  return node.nodeType === Node.ELEMENT_NODE;
}

function rewriteStyleElement(styleEl: HTMLStyleElement) {
  styleEl.textContent = scopeHtmlAuthorCss(styleEl.textContent ?? "");
}

/**
 * Mount sanitized HTML into an open Shadow DOM so author CSS cannot style the
 * application shell. Rebuilds head assets + a body container for document CSS.
 */
export function mountHtmlPreview(
  host: HTMLElement,
  sanitizedHtml: string,
): MountedHtmlPreview {
  const shadow =
    host.shadowRoot ?? host.attachShadow({ mode: "open" });
  shadow.innerHTML = "";

  const chrome = document.createElement("style");
  chrome.setAttribute("data-preview-html-chrome", "1");
  chrome.textContent = PREVIEW_HTML_CHROME_CSS;
  shadow.appendChild(chrome);

  const staging = document.createElement("div");
  staging.innerHTML = sanitizedHtml;

  const body = document.createElement("div");
  body.setAttribute(PREVIEW_HTML_BODY_ATTR, "");

  const nodes = [...staging.childNodes];
  for (const node of nodes) {
    if (!isElement(node)) {
      body.appendChild(node);
      continue;
    }
    const tag = node.tagName.toLowerCase();
    if (tag === "style") {
      rewriteStyleElement(node as HTMLStyleElement);
      shadow.appendChild(node);
      continue;
    }
    if (
      tag === "link" &&
      (node.getAttribute("rel") || "")
        .toLowerCase()
        .split(/\s+/)
        .includes("stylesheet")
    ) {
      shadow.appendChild(node);
      continue;
    }
    body.appendChild(node);
  }

  shadow.appendChild(body);

  // Append last so the embedded-viewport invariant wins over author root
  // width/margin declarations without changing descendant layout.
  const rootLayout = document.createElement("style");
  rootLayout.setAttribute("data-preview-html-root-layout", "1");
  rootLayout.textContent = PREVIEW_HTML_ROOT_LAYOUT_CSS;
  shadow.appendChild(rootLayout);

  return { host, shadowRoot: shadow, body };
}

export function unmountHtmlPreview(host: HTMLElement | null) {
  if (!host?.shadowRoot) {
    return;
  }
  host.shadowRoot.innerHTML = "";
}

/** Deepest Element from an event, piercing open Shadow DOM retargeting. */
export function deepEventElement(event: Event): Element | null {
  const path =
    typeof event.composedPath === "function" ? event.composedPath() : [];
  for (const node of path) {
    if (node instanceof Element) {
      return node;
    }
  }
  return event.target instanceof Element ? event.target : null;
}
