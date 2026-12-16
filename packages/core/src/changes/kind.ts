import { IS_TEST } from "../features.js";
import type { ChangeFile } from "./types.js";

/** Extensions of what a product is made of: its code, its screens, its styles and its queries. */
const PRODUCT = /\.(?:[cm]?[jt]sx?|vue|svelte|astro|html?|css|s[ac]ss|less|styl|php|py|rb|erb|go|rs|java|kts?|scala|groovy|cs|cshtml|razor|vb|fs|swift|m|mm|c|cc|cpp|cxx|h|hpp|dart|ex|exs|eex|heex|clj|elm|lua|pl|pm|r|sol|sql|graphql|gql|proto|prisma|twig|hbs|ejs|pug|liquid)$/i;
/** Code that configures tools, or that someone else wrote or a tool generates. */
const NOT_PRODUCT = /(^|\/)(\.[^/]+|node_modules|vendor|dist|coverage)\/|(^|\/)(\.[^/]+|[^/]*\.config\.[^/]+|[^/]*\.min\.(js|css)|[^/]*\.generated\.[^/]+|[^/]*\.d\.ts)$/i;

/** What a file of a change is for, by its path: how much of the product changes is not the size of the diff. */
export function fileKind(path: string): ChangeFile["kind"] {
  if (IS_TEST.test(path) || /(^|\/)__snapshots__\/|\.snap$/.test(path)) return "test";
  return PRODUCT.test(path) && !NOT_PRODUCT.test(path) ? "product" : "other";
}
