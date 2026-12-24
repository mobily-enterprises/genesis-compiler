// Optional, read-only interpretation. The consumer owns source selection,
// revision checks, Helper execution and caching; this is not Program material.
export const SOURCE_EXPLANATION_PROMPT_VERSION = 'informational-source-v1';

export function sourceExplanationGuidance({ presentation = 'description', scope = 'file' } = {}) {
  if (!['description', 'steps'].includes(presentation) || !['file', 'selection'].includes(scope)) {
    throw new TypeError('Choose presentation description or steps, and scope file or selection.');
  }
  return [
    'Create an informational interpretation of the supplied source, not a design contract or instructions for a coding agent.',
    'Use only the bounded source context. Do not use tools, inspect repositories, access the network or edit files. State uncertainty and distinguish observed behavior from inferred intent.',
    scope === 'file'
      ? 'Explain the file as a unit: responsibility, major operations and how its parts interact. Do not list imports or paraphrase every line.'
      : 'Explain this declaration: what callers ask it to do, inputs, result, effects, dependencies and meaningful failure conditions. Exports can be internal to a subsystem; do not invent API intent.',
    'Start with one concrete overview sentence of at most 220 characters, suitable for a signature list. Name the purpose and outcome, not language syntax.',
    presentation === 'description'
      ? 'Then write a short plain-English summary of behavior, data flow and constraints. Do not emit pseudocode or pseudo-variables.'
      : 'Then write concise numbered steps in English as pseudocode: meaningful data names, decisions, ordering, effects and failures. Do not reproduce language-specific source syntax.',
    'Components, callable operations, values and types need explanations appropriate to what they provide. Do not invent return types, callers or effects absent from the evidence.',
    'A consumer must compare actual source content and this prompt revision before reuse. Changed source invalidates the interpretation even if an older explanation sounds plausible. Authored architectural intent is reviewed separately.'
  ].join('\n');
}

export function sourceExplanationReviewGuidance() {
  return [
    'Review an optional informational source explanation against supplied current source evidence.',
    'Identify claims no longer supported, missing effects or failure conditions, and inferred intent presented as fact. Source or prompt changes invalidate cached freshness; do not certify reuse from prose similarity.',
    'Recommend regeneration when evidence changed. If source is incomplete, report the limit explicitly. Changes to intended responsibility or API boundaries require a separate human-reviewable design proposal.',
    'Do not edit source, create mandatory documentation, promote interpretations into Program or supply them as coding-agent context.'
  ].join('\n');
}
