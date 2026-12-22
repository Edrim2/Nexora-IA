/**
 * Prepara um HTML para rodar no visualizador do chat.
 *
 * O iframe recebe só o HTML; arquivos externos (`style.css`, `script.js`)
 * precisam ser embutidos no lugar das referências relativas. Puro e testável.
 */
export function resolveRelative(basePath: string, reference: string): string {
  const ref = (reference ?? "").trim();
  if (!ref || /^(https?:)?\/\//i.test(ref) || ref.startsWith("data:") || ref.startsWith("#")) return "";

  const clean = ref.replace(/^\.\//, "").replace(/^\//, "");
  const directory = basePath.includes("/") ? basePath.slice(0, basePath.lastIndexOf("/")) : "";
  const combined = ref.startsWith("/") ? clean : (directory ? `${directory}/${clean}` : clean);

  const parts: string[] = [];
  for (const part of combined.split("/")) {
    if (part === "." || part === "") continue;
    if (part === "..") parts.pop();
    else parts.push(part);
  }
  return parts.join("/");
}

const LINK = /<link\b[^>]*href=(["'])([^"']+)\1[^>]*>/gi;
const SCRIPT = /<script\b[^>]*\bsrc=(["'])([^"']+)\1[^>]*>\s*<\/script>/gi;

/** Embute CSS/JS locais referenciados pelo HTML. Referências ausentes ficam como estão. */
export function inlineHtmlAssets(
  html: string,
  htmlPath: string,
  files: Record<string, string>
): string {
  let result = html;

  result = result.replace(LINK, (tag, _quote: string, href: string) => {
    if (!/stylesheet/i.test(tag) && !/\.css($|\?)/i.test(href)) return tag;
    const target = resolveRelative(htmlPath, href);
    const content = target ? files[target] : undefined;
    return content === undefined ? tag : `<style>\n${content}\n</style>`;
  });

  result = result.replace(SCRIPT, (tag, _quote: string, src: string) => {
    const target = resolveRelative(htmlPath, src);
    const content = target ? files[target] : undefined;
    return content === undefined ? tag : `<script>\n${content}\n</script>`;
  });

  return result;
}
