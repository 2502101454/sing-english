// Ground vocabulary against literal spoken text, not the comparison normalizer:
// expanding contractions or equivalents could introduce words the source never used.
const WORDS = /[\p{L}\p{N}]+(?:['-][\p{L}\p{N}]+)*/gu;
const HEADINGS = /(?<![\p{L}\p{N}_])(?:\*\*|__)?(Topic|Context|Names|Key[ \t]+terms|Keywords|Key[ \t]+words|Background|Summary|Listening[ \t]+focus|Pronunciation(?:[ \t]+notes)?|Notes)[ \t]*(?:\*\*|__)?[ \t]*:[ \t]*(?:\*\*|__)?/giu;
const KEY_HEADING = /^(?:key\s+terms|keywords|key\s+words)$/iu;

function words(text) {
  return String(text ?? '').normalize('NFKC')
    .replace(/[\u2018\u2019]/gu, "'")
    .replace(/[\u2010\u2011\u2212]/gu, '-')
    .toLocaleLowerCase('en-US').match(WORDS) ?? [];
}

function sourceMatcher(tasks) {
  const references = (Array.isArray(tasks) ? tasks : []).map(task => {
    const text = typeof task === 'string' ? task : task?.text ?? task?.displayText ?? task?.compareText ?? '';
    return ` ${words(text).join(' ')} `;
  });
  return term => {
    const tokens = words(term);
    return Boolean(tokens.length) && references.some(reference => reference.includes(` ${tokens.join(' ')} `));
  };
}

function entries(text) {
  return text.split(/[;,\r\n]/u).map(entry => entry.trim()
    .replace(/^(?:[-*•]\s+|\d+[.)]\s+)/u, '').trim()).filter(Boolean);
}

function keySections(summary) {
  const headings = Array.from(summary.matchAll(HEADINGS));
  return headings.flatMap((heading, index) => {
    if (!KEY_HEADING.test(heading[1])) return [];
    const start = heading.index;
    const bodyStart = start + heading[0].length;
    const end = headings[index + 1]?.index ?? summary.length;
    return [{ start, bodyStart, end, body: summary.slice(bodyStart, end) }];
  });
}

function fields(brief) {
  return {
    summary: typeof brief?.summary === 'string' ? brief.summary
      : typeof brief?.recognitionContext === 'string' ? brief.recognitionContext : '',
    keywords: Array.isArray(brief?.keywords) ? brief.keywords : [],
  };
}

/** Remove unsupported vocabulary only; general Topic/Context/Names prose stays independent. */
export function groundBriefKeyTerms(brief, tasks) {
  const { summary, keywords } = fields(brief);
  const supported = sourceMatcher(tasks);
  let grounded = summary;
  // Work backwards so offsets remain tied to the original, unmodified note.
  for (const section of keySections(summary).reverse()) {
    const terms = entries(section.body);
    const retained = terms.filter(supported);
    if (retained.length === terms.length) continue;
    const leading = section.body.match(/^\s*/u)[0];
    const tail = section.body.match(/\s*$/u)[0];
    const replacement = retained.length
      ? summary.slice(section.start, section.bodyStart) + leading + retained.join('; ') + tail : '';
    grounded = grounded.slice(0, section.start) + replacement + grounded.slice(section.end);
  }
  return {
    summary: grounded,
    keywords: keywords.filter(keyword => typeof keyword === 'string' && supported(keyword)),
  };
}

/** Manual saves must name real source vocabulary rather than silently accepting invented terms. */
export function validateBriefKeyTerms(brief, tasks) {
  const { summary, keywords } = fields(brief);
  const supported = sourceMatcher(tasks);
  const terms = [...keySections(summary).flatMap(section => entries(section.body)), ...keywords];
  const invalidTerms = [...new Set(terms.filter(term => typeof term !== 'string' || !supported(term))
    .map(term => typeof term === 'string' ? term : 'Invalid keyword'))];
  if (!invalidTerms.length) return { ok: true };
  const example = invalidTerms.slice(0, 5).map(term => `"${term.slice(0, 100)}"`).join(', ');
  return {
    ok: false, rule: 'keyword_not_in_source', invalidTerms,
    message: `Use only key terms that appear in the chapter transcript. Unsupported terms: ${example}.`,
  };
}
