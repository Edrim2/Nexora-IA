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

export interface HtmlAssetStatus {
  embedded: string[];
  missing: string[];
}

/** Quais referências locais existem (serão embutidas) e quais faltaram. */
export function htmlAssetStatus(
  html: string,
  htmlPath: string,
  files: Record<string, string>
): HtmlAssetStatus {
  const embedded: string[] = [];
  const missing: string[] = [];

  for (const match of html.matchAll(LINK)) {
    const [tag, , href] = match;
    if (!/stylesheet/i.test(tag) && !/\.css($|\?)/i.test(href)) continue;
    const target = resolveRelative(htmlPath, href);
    if (!target) continue;
    (files[target] === undefined ? missing : embedded).push(href);
  }

  for (const match of html.matchAll(SCRIPT)) {
    const [, , src] = match;
    const target = resolveRelative(htmlPath, src);
    if (!target) continue;
    (files[target] === undefined ? missing : embedded).push(src);
  }

  return { embedded: [...new Set(embedded)], missing: [...new Set(missing)] };
}

/**
 * Arquivos referenciados por HTMLs entregues que não existem.
 * Serve para o app recusar uma entrega incompleta (index.html sem game.js).
 */
export function missingReferencedAssets(
  htmlFiles: ReadonlyArray<{ path: string; content: string }>,
  extraFiles: Record<string, string> = {}
): string[] {
  const available: Record<string, string> = { ...extraFiles };
  for (const file of htmlFiles) available[file.path] = file.content;

  const missing = new Set<string>();
  for (const file of htmlFiles) {
    if (!/\.html?$/i.test(file.path)) continue;
    for (const reference of htmlAssetStatus(file.content, file.path, available).missing) {
      missing.add(reference);
    }
  }
  return [...missing];
}
