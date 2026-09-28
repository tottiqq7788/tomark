import type { Schema } from "hast-util-sanitize";
import { defaultSchema } from "rehype-sanitize";

/**
 * Sanitize schema for HTML document preview: keep styles and structure,
 * strip scripts / event handlers / dangerous embeds.
 */
export const htmlSanitizeSchema: Schema = {
  ...defaultSchema,
  tagNames: [
    ...(defaultSchema.tagNames ?? []),
    "style",
    "link",
    "section",
    "article",
    "header",
    "footer",
    "nav",
    "main",
    "aside",
    "figure",
    "figcaption",
    "picture",
    "source",
    "div",
    "span",
    "mark",
    "time",
    "details",
    "summary",
  ],
  attributes: {
    ...defaultSchema.attributes,
    "*": [
      ...(defaultSchema.attributes?.["*"] ?? []),
      "dataSourceLine",
      "dataSourceEnd",
      "dataAnchorId",
      "dataTmFrom",
      "dataTmTo",
      "className",
      "id",
      "title",
      "role",
      "ariaDescribedBy",
      "ariaLabel",
      "ariaHidden",
    ],
    style: [...(defaultSchema.attributes?.style ?? []), "type", "media"],
    link: [
      ...(defaultSchema.attributes?.link ?? []),
      "href",
      "rel",
      "type",
      "media",
      "as",
    ],
    a: [...(defaultSchema.attributes?.a ?? []), "href", "title", "target", "rel"],
    img: [
      ...(defaultSchema.attributes?.img ?? []),
      "src",
      "alt",
      "title",
      "width",
      "height",
      "loading",
    ],
    source: ["src", "srcSet", "type", "media"],
    code: [...(defaultSchema.attributes?.code ?? []), "className"],
    pre: [...(defaultSchema.attributes?.pre ?? []), "className"],
    div: [...(defaultSchema.attributes?.div ?? []), "className", "id"],
  },
  protocols: {
    ...defaultSchema.protocols,
    href: [...new Set([...(defaultSchema.protocols?.href ?? []), "http", "https", "mailto"])],
    src: [...new Set([...(defaultSchema.protocols?.src ?? []), "http", "https", "data"])],
  },
  // Keep author ids for in-page anchors.
  clobberPrefix: "",
  // Drop script / iframe / object / embed explicitly if present in defaults.
  strip: [
    ...(defaultSchema.strip ?? []),
    "script",
    "iframe",
    "object",
    "embed",
    "form",
  ],
};
