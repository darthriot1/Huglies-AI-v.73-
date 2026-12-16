import React from 'react';

interface TokenSegment {
  text: string;
  className: string;
}

const JS_KEYWORDS = new Set([
  'const',
  'let',
  'var',
  'function',
  'async',
  'await',
  'return',
  'if',
  'else',
  'for',
  'while',
  'switch',
  'case',
  'break',
  'continue',
  'try',
  'catch',
  'finally',
  'throw',
  'new',
  'class',
  'extends',
  'import',
  'export',
  'from',
  'default',
  'true',
  'false',
  'null',
  'undefined',
  'typeof',
  'return',
]);

export function tokenizeCodeLine(line: string, language: string): TokenSegment[] {
  if (!line) return [{ text: ' ', className: 'text-zinc-200' }];

  const lang = language.toLowerCase();

  // Single-line comments
  if (
    (lang.includes('js') || lang.includes('ts') || lang.includes('css')) &&
    line.trimStart().startsWith('//')
  ) {
    return [{ text: line, className: 'text-zinc-500 italic' }];
  }
  if (lang.includes('html') && line.trimStart().startsWith('<!--')) {
    return [{ text: line, className: 'text-zinc-500 italic' }];
  }

  const regex =
    /("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`|<\/?[a-zA-Z0-9-]+|\b\d+(?:\.\d+)?\b|\b[a-zA-Z_$][a-zA-Z0-9_$]*\b|===|!==|=>|[{}()[\]<>:=;,.])/g;

  const segments: TokenSegment[] = [];
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = regex.exec(line)) !== null) {
    if (match.index > lastIndex) {
      segments.push({
        text: line.slice(lastIndex, match.index),
        className: 'text-zinc-300',
      });
    }

    const token = match[0];
    let cls = 'text-zinc-200';

    if (token.startsWith('"') || token.startsWith("'") || token.startsWith('`')) {
      cls = 'text-amber-300';
    } else if (token.startsWith('<')) {
      cls = 'text-sky-400';
    } else if (/^\d/.test(token)) {
      cls = 'text-emerald-300';
    } else if (JS_KEYWORDS.has(token)) {
      cls = 'text-violet-300';
    } else if (/^[{}()[\]<>:=;,.]$/.test(token) || token === '===' || token === '!==' || token === '=>') {
      cls = 'text-zinc-400';
    } else if (lang.includes('css') && line.includes(':') && line.indexOf(':') > match.index) {
      cls = 'text-sky-300';
    }

    segments.push({ text: token, className: cls });
    lastIndex = regex.lastIndex;
  }

  if (lastIndex < line.length) {
    segments.push({
      text: line.slice(lastIndex),
      className: 'text-zinc-300',
    });
  }

  return segments;
}

export function renderHighlightedLine(line: string, language: string): React.ReactNode {
  const tokens = tokenizeCodeLine(line, language);
  return tokens.map((seg, i) => (
    <span key={i} className={seg.className}>
      {seg.text}
    </span>
  ));
}

export function computeChangedLineIndices(previousContent: string | undefined, nextContent: string): Set<number> {
  const changed = new Set<number>();
  const nextLines = nextContent.split('\n');
  if (!previousContent) {
    for (let i = 0; i < nextLines.length; i++) changed.add(i);
    return changed;
  }
  const prevLineSet = new Set(previousContent.split('\n'));
  for (let i = 0; i < nextLines.length; i++) {
    if (!prevLineSet.has(nextLines[i])) {
      changed.add(i);
    }
  }
  return changed;
}
