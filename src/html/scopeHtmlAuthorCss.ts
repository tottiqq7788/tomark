/**
 * Rewrite document-level selectors so author CSS targets the preview host
 * inside Shadow DOM instead of the application <html>/<body>.
 */
export function scopeHtmlAuthorCss(cssText: string): string {
  return cssText.replace(
    /(^|[\s,{>+~])((?:html|:root|body)\b)/gi,
    (_match, prefix: string, selector: string) => {
      const lower = selector.toLowerCase();
      if (lower === "body") {
        return `${prefix}:host, ${prefix}[data-preview-html-body]`;
      }
      return `${prefix}:host`;
    },
  );
}
