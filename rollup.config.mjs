import resolve from "@rollup/plugin-node-resolve";
import typescript from "@rollup/plugin-typescript";
import terser from "@rollup/plugin-terser";
import ts from "typescript";

/**
 * docs/59 §7 (1.84.0): terser does not look inside template literals, so every
 * comment and indent of the `css` blocks shipped with the card. They stay in
 * the source and are left out of the build. Only `css` — in `html` white space
 * between tags is content. A TypeScript transformer, because the plugin reads
 * the sources itself and never sees what a Rollup `transform` returned.
 */
const slimCss = (ctx) => (file) => {
  const f = ctx.factory;
  const slim = (t) => t.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\s*\n\s*/g, "\n");
  const visit = (n) => {
    if (ts.isTaggedTemplateExpression(n) && ts.isIdentifier(n.tag) && n.tag.text === "css") {
      const t = n.template;
      const two = (x) => [slim(x.text), slim(x.rawText ?? x.text)];
      const template = ts.isNoSubstitutionTemplateLiteral(t)
        ? f.createNoSubstitutionTemplateLiteral(...two(t))
        : f.createTemplateExpression(
          f.createTemplateHead(...two(t.head)),
          t.templateSpans.map((s) => f.createTemplateSpan(
            s.expression,
            ts.isTemplateTail(s.literal) ? f.createTemplateTail(...two(s.literal)) : f.createTemplateMiddle(...two(s.literal)),
          )),
        );
      return f.updateTaggedTemplateExpression(n, n.tag, n.typeArguments, template);
    }
    return ts.visitEachChild(n, visit, ctx);
  };
  return ts.visitNode(file, visit);
};

/**
 * The bundle shipped unminified until 1.1.0, which cost roughly half the
 * download on every dashboard load. Measured on the 1.1.0 source:
 *
 *   unminified          486.3 KiB raw / 133.7 KiB gzip
 *   minified            252.5 KiB raw /  66.3 KiB gzip
 *   minified + names    254.2 KiB raw /  66.6 KiB gzip   <- what we ship
 *
 * No source map, on purpose: HACS installs only `anyvac-card.js` (see
 * hacs.json / release.yml), so a `sourceMappingURL` would point at a file that
 * is never installed — a guaranteed 404 in every user's devtools. Instead
 * `keep_fnames`/`keep_classnames` buys back readable stack traces for 0.3 KiB
 * gzipped, which matters because field reports on this card routinely arrive
 * as a pasted console trace.
 *
 * Property mangling stays off (terser's default), so the HA-facing surface —
 * `setConfig`, `getCardSize`, `hass`, `@state` fields read live from the
 * console during field diagnosis — keeps its names too.
 */
export default {
  input: "src/index.ts",
  output: {
    file: "dist/anyvac-card.js",
    format: "es",
    inlineDynamicImports: true,
  },
  plugins: [
    resolve(),
    typescript({
      declaration: false,
      sourceMap: false,
      transformers: { before: [slimCss] },
    }),
    terser({
      keep_fnames: true,
      keep_classnames: true,
      format: {
        preamble: "/* AnyVac Card — https://github.com/Michailjovic/anyvac-card */",
      },
    }),
  ],
};
