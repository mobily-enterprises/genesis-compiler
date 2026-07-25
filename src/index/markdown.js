export function scanMarkdownHeadings(source) {
  const lines = source.split('\n');
  const headings = [];
  let fence = null;

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    if (fence !== null) {
      const closing = line.match(/^[ \t]{0,3}(`{3,}|~{3,})[ \t]*$/u)?.[1] || null;
      if (
        closing
        && closing[0] === fence.marker
        && closing.length >= fence.length
      ) {
        fence = null;
      }
      continue;
    }

    const opening = line.match(/^[ \t]{0,3}(`{3,}|~{3,})(.*)$/u);
    if (
      opening
      && (opening[1][0] !== '`' || !opening[2].includes('`'))
    ) {
      fence = {
        marker: opening[1][0],
        length: opening[1].length,
      };
      continue;
    }

    const heading = line.match(/^(#{1,6})[ \t]+(.+?)[ \t]*$/u);
    if (heading) {
      headings.push({
        index,
        level: heading[1].length,
        name: heading[2],
      });
    }
  }

  return { headings, lines };
}

export function markdownSection(lines, headings, heading) {
  const following = headings.find((candidate) => (
    candidate.index > heading.index
    && candidate.level <= heading.level
  ));
  return {
    start: heading.index + 1,
    end: following?.index ?? lines.length,
  };
}

export function normalizedMarkdownSection(lines, section) {
  return lines.slice(section.start, section.end).join('\n').trim();
}
