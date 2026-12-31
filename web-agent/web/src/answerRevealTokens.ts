export type RevealToken = {
  start: number;
  end: number;
  text: string;
};

// Only the most recent words can still be entering. Keep the rest in one
// text node, and avoid rescanning a long paragraph on each playback frame.
export function revealTail(tokens: RevealToken[], visibleLength: number) {
  let low = 0, high = tokens.length;
  while (low < high) {
    const mid = Math.floor((low + high) / 2);
    if (tokens[mid]!.start < visibleLength) low = mid + 1;
    else high = mid;
  }
  return tokens.slice(Math.max(0, low - 64), low);
}

const segmenter = new Intl.Segmenter(undefined, {granularity: 'grapheme'});
const CJK_RE = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u;
const WORD_CORE_RE = /^[\p{L}\p{N}_]$/u;
const ASCII_WORD_JOINER_RE = /^[._/:+%-]$/;
const CLOSING_PUNCT_RE = /^[。，、；：！？）】》」』”’.,;:!?)\]}~～…]$/;
const INLINE_SPACE_RE = /^[ \t]+$/;

/**
 * Splits prose into lossless reveal tokens using grapheme segmentation.
 * Keeps Latin words/identifiers/metrics whole, groups CJK graphemes in pairs,
 * and attaches trailing closing punctuation and inline spaces to the preceding token.
 */
export function splitRevealTokens(text: string): RevealToken[] {
  if (!text) return [];
  const graphemes = Array.from(segmenter.segment(text), (s) => ({
    text: s.segment,
    start: s.index,
    end: s.index + s.segment.length,
  }));

  const tokens: RevealToken[] = [];
  let i = 0;

  while (i < graphemes.length) {
    const g = graphemes[i]!;
    const ch = g.text;

    // Leading inline spaces or newlines
    if (ch === '\n' || ch === '\r') {
      const start = g.start;
      let end = g.end;
      i += 1;
      while (i < graphemes.length && (graphemes[i]!.text === '\n' || graphemes[i]!.text === '\r')) {
        end = graphemes[i]!.end;
        i += 1;
      }
      if (tokens.length > 0) {
        const prev = tokens[tokens.length - 1]!;
        prev.end = end;
        prev.text = text.slice(prev.start, prev.end);
      } else {
        tokens.push({start, end, text: text.slice(start, end)});
      }
      continue;
    }

    if (INLINE_SPACE_RE.test(ch)) {
      const start = g.start;
      let end = g.end;
      i += 1;
      while (i < graphemes.length && INLINE_SPACE_RE.test(graphemes[i]!.text)) {
        end = graphemes[i]!.end;
        i += 1;
      }
      if (tokens.length > 0) {
        const prev = tokens[tokens.length - 1]!;
        prev.end = end;
        prev.text = text.slice(prev.start, prev.end);
      } else {
        tokens.push({start, end, text: text.slice(start, end)});
      }
      continue;
    }

    const start = g.start;
    let end = g.end;

    if (CJK_RE.test(ch)) {
      // Group up to 2 CJK graphemes
      i += 1;
      if (i < graphemes.length && CJK_RE.test(graphemes[i]!.text)) {
        end = graphemes[i]!.end;
        i += 1;
      }
    } else if (!CJK_RE.test(ch) && WORD_CORE_RE.test(ch)) {
      // Keep ASCII/Latin word, identifier, or numeric metric intact
      i += 1;
      while (i < graphemes.length) {
        const cur = graphemes[i]!.text;
        if (!CJK_RE.test(cur) && WORD_CORE_RE.test(cur)) {
          end = graphemes[i]!.end;
          i += 1;
          continue;
        }
        if (ASCII_WORD_JOINER_RE.test(cur)) {
          const next = graphemes[i + 1]?.text;
          const isTrailingUnit = cur === '%' && (!next || !WORD_CORE_RE.test(next));
          const isConnected = !!next && !CJK_RE.test(next) && (WORD_CORE_RE.test(next) || ASCII_WORD_JOINER_RE.test(next));
          if (isTrailingUnit || isConnected) {
            end = graphemes[i]!.end;
            i += 1;
            continue;
          }
        }
        break;
      }
    } else {
      // Single grapheme (emoji, opening bracket, symbol, standalone punctuation)
      i += 1;
    }

    // Attach trailing closing punctuation (so punctuation never orphans onto its own fade)
    while (i < graphemes.length && CLOSING_PUNCT_RE.test(graphemes[i]!.text)) {
      // Avoid swallowing a decimal/dot inside a number if somehow separated
      const cur = graphemes[i]!.text;
      if (cur === '.' && graphemes[i + 1] && /\d/.test(graphemes[i + 1]!.text)) break;
      end = graphemes[i]!.end;
      i += 1;
    }

    // Attach trailing inline whitespace (spaces/tabs) so whitespace isn't its own animation step
    while (i < graphemes.length && INLINE_SPACE_RE.test(graphemes[i]!.text)) {
      end = graphemes[i]!.end;
      i += 1;
    }

    tokens.push({start, end, text: text.slice(start, end)});
  }

  return tokens;
}
