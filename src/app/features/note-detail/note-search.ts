const BLOCK_TAGS = new Set([
  'ADDRESS', 'ARTICLE', 'ASIDE', 'BLOCKQUOTE', 'DIV', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6',
  'LI', 'OL', 'P', 'PRE', 'SECTION', 'TABLE', 'TBODY', 'TD', 'TH', 'THEAD', 'TR', 'UL',
]);

export function findNoteMatches(root: HTMLElement, query: string): Range[] {
  if (query.length < 3) {
    return [];
  }

  const matches: Range[] = [];
  const expression = new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'giu');
  let text = '';
  let nodes: { node: Text; start: number; end: number }[] = [];

  const flush = () => {
    for (const match of text.matchAll(expression)) {
      const start = match.index;
      const end = start + match[0].length;
      const first = nodes.find((part) => part.end > start);
      const last = nodes.find((part) => part.end >= end);
      if (first && last) {
        const range = document.createRange();
        range.setStart(first.node, start - first.start);
        range.setEnd(last.node, end - last.start);
        matches.push(range);
      }
    }
    text = '';
    nodes = [];
  };

  const visit = (node: Node) => {
    if (node.nodeType === Node.TEXT_NODE) {
      const value = node.textContent ?? '';
      nodes.push({ node: node as Text, start: text.length, end: text.length + value.length });
      text += value;
      return;
    }
    if (!(node instanceof HTMLElement)) {
      return;
    }
    if (node.matches('button, .qn-row-zone, .qn-col-zone, .qn-checkbox')) {
      flush();
      return;
    }
    const boundary = node.tagName === 'BR' || (node !== root && BLOCK_TAGS.has(node.tagName));
    if (boundary) {
      flush();
    }
    node.childNodes.forEach(visit);
    if (boundary) {
      flush();
    }
  };

  visit(root);
  flush();
  return matches;
}
