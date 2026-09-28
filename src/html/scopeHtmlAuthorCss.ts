/**
 * Rewrite document-level selectors so author CSS stays inside Shadow DOM
 * instead of styling the application <html>/<body>.
 *
 * `body` maps only to the inner preview body container — not `:host` —
 * so max-width / margin / background do not create an outer chrome block.
 * `html` / `:root` map to `:host` for document-level inheritance.
 */
export function scopeHtmlAuthorCss(cssText: string): string {
  return cssText.replace(
    /(^|[\s,{>+~])((?:html|:root|body)\b)/gi,
    (_match, prefix: string, selector: string) => {
      const lower = selector.toLowerCase();
      if (lower === "body") {
        return `${prefix}[data-preview-html-body]`;
      }
      return `${prefix}:host`;
    },
  );
}
