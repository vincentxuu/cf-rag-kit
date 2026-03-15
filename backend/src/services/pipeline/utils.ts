/**
 * Parses suggested questions from a raw LLM response.
 * Returns the clean answer and a suggestions array.
 *
 * Supports two formats:
 * 1. Explicit separator `---SUGGESTIONS---`
 * 2. Auto-detection of trailing consecutive question lines (≥2 lines)
 */
export function parseSuggestedQuestions(raw: string): { answer: string; suggested_questions: string[] } {
  const SEP = '---SUGGESTIONS---';
  const idx = raw.indexOf(SEP);
  if (idx !== -1) {
    const rawAnswer = raw.slice(0, idx).trim();
    const suggestionsBlock = raw.slice(idx + SEP.length).trim();
    const suggested_questions = suggestionsBlock
      .split('\n')
      .map((line) => line.replace(/^\d+\.\s*/, '').trim())
      .filter((line) => line.length > 0 && (line.endsWith('？') || line.endsWith('?')))
      .slice(0, 3);

    const answerLines = rawAnswer.split('\n');
    let cutIndex = answerLines.length;
    for (let i = answerLines.length - 1; i >= 0; i--) {
      const trimmed = answerLines[i].trim();
      if (trimmed === '') continue;
      const cleaned = trimmed.replace(/^\d+\.\s*/, '').trim();
      if (cleaned.endsWith('？') || cleaned.endsWith('?')) {
        cutIndex = i;
      } else {
        break;
      }
    }
    const answer = answerLines.slice(0, cutIndex).join('\n').trim();
    // Guard: if stripping questions leaves answer empty, keep the original (avoids empty response when LLM outputs only questions)
    return { answer: answer || rawAnswer, suggested_questions };
  }

  const lines = raw.trim().split('\n');
  const questions: string[] = [];
  let cutIndex = lines.length;
  for (let i = lines.length - 1; i >= 0; i--) {
    const trimmed = lines[i].trim();
    if (trimmed === '') continue;
    const cleaned = trimmed.replace(/^\d+\.\s*/, '').trim();
    if (cleaned.endsWith('？') || cleaned.endsWith('?')) {
      questions.unshift(cleaned);
      cutIndex = i;
    } else {
      break;
    }
  }
  if (questions.length >= 2) {
    const answerLines = lines.slice(0, cutIndex);
    while (answerLines.length > 0 && answerLines[answerLines.length - 1].trim() === '') {
      answerLines.pop();
    }
    const answer = answerLines.join('\n').trim();
    // Guard: if stripping questions leaves answer empty, keep the original
    return { answer: answer || raw.trim(), suggested_questions: questions.slice(0, 3) };
  }
  return { answer: raw.trim(), suggested_questions: [] };
}
