import path from 'node:path';
import GithubSlugger from 'github-slugger';
import { fromMarkdown } from 'mdast-util-from-markdown';
import { toString } from 'mdast-util-to-string';
import { visit } from 'unist-util-visit';

export interface AllowedBrokenLink {
  file: string;
  target: string;
  reason: string;
}

interface Document {
  anchors: Set<string>;
  links: { target: string; line: number }[];
  problems: string[];
}

/**
 * Validates relative links, heading anchors and `json` code blocks.
 *
 * @param files Repository-relative POSIX paths. Markdown files map to their
 * content; the content of other files is not read.
 * @param allowed Links that are known to be broken. An entry that no longer
 * matches a broken link is itself a problem, so the list cannot go stale.
 */
export function checkDocs(
  files: ReadonlyMap<string, string>,
  allowed: readonly AllowedBrokenLink[] = [],
): string[] {
  const directories = new Set(['.']);
  const documents = new Map<string, Document>();
  for (const [file, content] of files) {
    for (
      let dir = path.posix.dirname(file);
      dir !== '.';
      dir = path.posix.dirname(dir)
    ) {
      directories.add(dir);
    }
    if (file.endsWith('.md')) documents.set(file, parse(file, content));
  }

  const problems: string[] = [];
  const unused = new Set(allowed);
  for (const [file, document] of documents) {
    problems.push(...document.problems);
    for (const { target, line } of document.links) {
      const reason = brokenReason(file, target);
      if (reason === undefined) continue;
      const exception = allowed.find(
        (entry) => entry.file === file && entry.target === target,
      );
      if (exception) unused.delete(exception);
      else problems.push(`${file}:${line}: ${reason}: ${target}`);
    }
  }
  for (const { file, target } of unused) {
    problems.push(
      `${file}: allowlisted link is no longer broken, remove the entry: ${target}`,
    );
  }
  return problems;

  function brokenReason(file: string, target: string): string | undefined {
    // External links are not fetched: CI must not depend on other sites.
    if (/^([a-z][a-z\d+.-]*:|\/\/)/i.test(target)) return undefined;

    const [, rawPath = '', rawAnchor] =
      /^([^?#]*)(?:\?[^#]*)?(?:#(.*))?$/s.exec(target) ?? [];
    let linkPath: string;
    let anchor: string | undefined;
    try {
      linkPath = decodeURIComponent(rawPath);
      anchor =
        rawAnchor === undefined ? undefined : decodeURIComponent(rawAnchor);
    } catch {
      return 'malformed link';
    }

    let resolved = file;
    if (linkPath !== '') {
      const base = linkPath.startsWith('/') ? '.' : path.posix.dirname(file);
      resolved = path.posix.join(base, linkPath).replace(/(?<=.)\/$/, '');
    }
    const isFile = files.has(resolved) && !linkPath.endsWith('/');
    if (!isFile && !directories.has(resolved)) return 'broken link';

    const document = documents.get(resolved);
    if (anchor && document && !document.anchors.has(anchor))
      return 'broken anchor';
    return undefined;
  }
}

function parse(file: string, content: string): Document {
  const document: Document = { anchors: new Set(), links: [], problems: [] };
  const slugger = new GithubSlugger();
  visit(fromMarkdown(content), (node) => {
    const line = node.position?.start.line ?? 0;
    switch (node.type) {
      case 'heading':
        document.anchors.add(slugger.slug(toString(node)));
        break;
      case 'html':
        for (const [, name, , value = ''] of node.value
          .replace(/<!--.*?-->/gs, '')
          .matchAll(/\s(id|name|href|src)\s*=\s*(["'])(.*?)\2/gis)) {
          if (/^(id|name)$/i.test(name ?? '')) document.anchors.add(value);
          else document.links.push({ target: value, line });
        }
        break;
      case 'text': {
        // A defined reference parses as a link, so one left in text is broken.
        // Read the source, where escaped brackets keep their backslash.
        const source = content.slice(
          node.position?.start.offset,
          node.position?.end.offset,
        );
        for (const [reference] of source.matchAll(
          /(?<![\\\w\]])\[[^[\]]+\]\[[^[\]]+\]/g,
        )) {
          document.problems.push(
            `${file}:${line}: undefined reference: ${reference}`,
          );
        }
        break;
      }
      case 'link':
      case 'image':
      case 'definition':
        document.links.push({ target: node.url, line });
        break;
      case 'code':
        if (node.lang?.toLowerCase() !== 'json') break;
        try {
          JSON.parse(node.value);
        } catch (error) {
          const message =
            error instanceof Error ? error.message : String(error);
          document.problems.push(
            `${file}:${line}: invalid JSON block: ${message}`,
          );
        }
        break;
    }
  });
  return document;
}
