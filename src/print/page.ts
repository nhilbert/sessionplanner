/** A CSS string: quotes and backslashes escaped, no line breaks. */
const cssString = (s: string) => `"${s.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/[\r\n]+/g, ' ')}"`

/**
 * The page box: A4, room for a running footer with the workshop and the page number. Chromium prints the margin
 * boxes; browsers that do not know them (Firefox, Safari) print their own header line instead when it is switched on.
 */
export function pageCss(landscape: boolean, footer: string, page: string, of: string): string {
  const font = 'font: 8.5pt/1 "Figtree Variable", "Inter Variable", system-ui, sans-serif; color: #555;'
  return `@page { size: A4 ${landscape ? 'landscape' : 'portrait'}; margin: 14mm 12mm 16mm 12mm;
  @bottom-left { content: ${cssString(footer)}; ${font} }
  @bottom-right { content: ${cssString(`${page} `)} counter(page) ${cssString(` ${of} `)} counter(pages); ${font} } }`
}
