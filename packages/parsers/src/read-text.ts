import { readFileSync } from "node:fs";
import { normalizeEol } from "@flowbrain/core";

/**
 * Reads a text file with `\n` line endings, whatever the file has (a Windows checkout brings `\r\n`). Every reader that
 * splits a file into lines or matches line by line goes through it, so line numbers and matches are the same with CRLF.
 */
export const readText = (path: string): string => normalizeEol(readFileSync(path, "utf8"));
