import { describe, expect, it } from "vitest";
import {
  documentKindFromPath,
  isHtmlPath,
  isSupportedDocumentPath,
} from "@/shared/documentKind";
import {
  extractPreviewRoot,
  renderHtmlDocument,
} from "@/html/renderHtmlDocument";
import { resolvePathAgainstDocument } from "@/html/resolveHtmlAssetPath";
import { scopeHtmlAuthorCss } from "@/html/scopeHtmlAuthorCss";
import {
  deepEventElement,
  mountHtmlPreview,
  unmountHtmlPreview,
} from "@/html/mountHtmlPreview";
import { unified } from "unified";
import rehypeParse from "rehype-parse";
import type { Root } from "hast";

describe("documentKind", () => {
  it("detects html and markdown paths", () => {
    expect(documentKindFromPath("/tmp/a.html")).toBe("html");
    expect(documentKindFromPath("/tmp/a.HTM")).toBe("html");
    expect(documentKindFromPath("/tmp/a.md")).toBe("markdown");
    expect(isHtmlPath("/tmp/x.html")).toBe(true);
    expect(isSupportedDocumentPath("/tmp/x.htm")).toBe(true);
    expect(isSupportedDocumentPath("/tmp/x.txt")).toBe(false);
  });
});

describe("resolvePathAgainstDocument", () => {
  it("resolves relative stylesheet paths", () => {
    expect(resolvePathAgainstDocument("/docs/page.html", "style.css")).toBe(
      "/docs/style.css",
    );
    expect(
      resolvePathAgainstDocument("/docs/nested/page.html", "../assets/a.css"),
    ).toBe("/docs/assets/a.css");
    expect(resolvePathAgainstDocument("/docs/page.html", "https://x/a.css")).toBe(
      null,
    );
  });
});

describe("scopeHtmlAuthorCss", () => {
  it("rewrites body to the inner preview body only, not :host", () => {
    const scoped = scopeHtmlAuthorCss(
      "body { max-width: 42rem; margin: 2rem auto; background: #f8fafc; } html { background: red; } :root { color: blue; } .card { padding: 1rem; }",
    );
    expect(scoped).toContain("[data-preview-html-body]");
    expect(scoped).toContain("max-width: 42rem");
    expect(scoped).toContain(".card { padding: 1rem; }");
    expect(scoped).not.toContain(":host, [data-preview-html-body]");
    expect(scoped).not.toMatch(
      /:host\s*,\s*\[data-preview-html-body\]/,
    );
    // body rules must not also target :host (avoids outer white chrome block).
    expect(scoped).not.toMatch(
      /:host[^{]*\[data-preview-html-body\][^{]*\{[^}]*max-width/,
    );
    expect(scoped).not.toMatch(/(^|[^\w-])body\s*\{/);
    expect(scoped).not.toMatch(/(^|[^\w-])html\s*\{/);
    expect(scoped).not.toMatch(/:root\s*\{/);
    expect(scoped).toMatch(/:host\s*\{\s*background:\s*red/);
  });
});

describe("mountHtmlPreview", () => {
  it("keeps author styles inside shadow and off the host document body", () => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    document.body.style.maxWidth = "";
    document.body.style.margin = "";

    const mounted = mountHtmlPreview(
      host,
      `<style>body { max-width: 42rem; margin: 2rem auto; background: #f8fafc; } .card { color: teal; }</style><h1>Title</h1><div class="card">Card</div>`,
    );

    expect(host.shadowRoot).toBeTruthy();
    expect(mounted.body.textContent).toContain("Title");
    expect(mounted.body.querySelector(".card")?.textContent).toBe("Card");
    expect(host.innerHTML).toBe("");
    expect(document.body.querySelector("style")).toBeNull();
    expect(getComputedStyle(document.body).maxWidth).not.toBe("42rem");

    const styleText = [...(host.shadowRoot?.querySelectorAll("style") ?? [])]
      .map((el) => el.textContent ?? "")
      .join("\n");
    expect(styleText).toContain("[data-preview-html-body]");
    expect(styleText).not.toMatch(
      /:host\s*,\s*\[data-preview-html-body\]/,
    );
    const rootLayout = host.shadowRoot?.querySelector(
      'style[data-preview-html-root-layout="1"]',
    );
    const chrome = host.shadowRoot?.querySelector(
      'style[data-preview-html-chrome="1"]',
    );
    expect(chrome?.textContent).toContain("display: flow-root");
    expect(rootLayout).toBeTruthy();
    expect(rootLayout?.textContent).toContain("max-width: none !important");
    expect(rootLayout?.textContent).toContain("margin: 0 !important");
    expect(host.shadowRoot?.lastElementChild).toBe(rootLayout);

    unmountHtmlPreview(host);
    host.remove();
  });

  it("exposes deep event targets through open shadow roots", () => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    const mounted = mountHtmlPreview(host, `<p id="hit">Hello</p>`);
    const hit = mounted.body.querySelector("#hit")!;
    const event = new MouseEvent("click", { bubbles: true, composed: true });
    Object.defineProperty(event, "composedPath", {
      value: () => [
        hit,
        mounted.body,
        mounted.shadowRoot,
        host,
        document.body,
        document,
      ],
    });
    expect(deepEventElement(event)).toBe(hit);
    unmountHtmlPreview(host);
    host.remove();
  });
});

describe("renderHtmlDocument", () => {
  it("strips scripts and keeps body content with line anchors", () => {
    const source = `<!doctype html>
<html>
<head>
  <style>.x{color:red}</style>
  <script>alert(1)</script>
</head>
<body>
  <h1 onclick="evil()">Title</h1>
  <p>Hello</p>
  <div class="mermaid">
flowchart LR
  A-->B
  </div>
</body>
</html>`;
    const result = renderHtmlDocument(source);
    expect(result.html).toContain("Title");
    expect(result.html).toContain("Hello");
    expect(result.html).toContain("color:red");
    expect(result.html).not.toContain("<script");
    expect(result.html).not.toContain("onclick");
    expect(result.html).toContain('class="mermaid"');
    expect(result.html).toContain("data-source-line");
    expect(result.lineToAnchor.size).toBeGreaterThan(0);
  });

  it("extracts styles from head into preview root", () => {
    const tree = unified()
      .use(rehypeParse, { fragment: false })
      .parse(
        `<html><head><style>a{}</style></head><body><p>x</p></body></html>`,
      ) as Root;
    const preview = extractPreviewRoot(tree);
    const tags = preview.children
      .filter((n) => n.type === "element")
      .map((n) => (n.type === "element" ? n.tagName : ""));
    expect(tags).toContain("style");
    expect(tags).toContain("p");
  });
});
