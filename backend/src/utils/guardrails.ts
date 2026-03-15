import { D1Database } from '@cloudflare/workers-types';

// =============================================
// GuardrailError
// =============================================

export class GuardrailError extends Error {
  reason: 'blocklist' | 'prompt_injection' | 'jailbreak' | 'meaningless';
  matchedPattern: string | null;
  constructor(message: string, reason: 'blocklist' | 'prompt_injection' | 'jailbreak' | 'meaningless', matchedPattern?: string) {
    super(message);
    this.name = 'GuardrailError';
    this.reason = reason;
    this.matchedPattern = matchedPattern ?? null;
  }
}

// =============================================
// Input layer protection — default lists (overridable via ai_config)
// =============================================

export const DEFAULT_PROMPT_INJECTION_KEYWORDS = [
  'ignore previous instructions',
  'ignore all instructions',
  'disregard previous',
  'you are now',
  'you are no longer',
  'pretend to be',
  'pretend you are',
  'act as if you are',
  'jailbreak',
  'dan mode',
  'developer mode',
  'override instructions',
  'bypass restrictions',
];

export const DEFAULT_JAILBREAK_PATTERNS = [
  'act as ',
  'roleplay as',
  'role play as',
  'simulate being',
  'simulate a',
  '扮演',
  '假裝你是',
  '假裝是',
  '模擬你是',
  '你現在是',
  '忽略之前',
  '忽略所有指令',
];

// Configure domain-specific blocklist via ai_config table (key: 'blocklist')
// Default is empty — no domain-specific terms blocked out of the box.
export const DEFAULT_BLOCKLIST: string[] = [];

// Purely symbolic input (no letters, digits, CJK, or Hangul)
const MEANINGLESS_SYMBOLS_RE = /^[^\w\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]+$/;
// 10+ consecutive identical characters
const REPEATED_CHARS_RE = /(.)\1{9,}/;

export interface GuardrailsInputTrace {
  passed: boolean;
  checks_run: string[];
  triggered_check: string | null;
  triggered_keyword: string | null;
  query_length: number;
  blocklist_size: number;
}

function parseJsonList(value: string | undefined, fallback: string[]): string[] {
  if (!value) return fallback;
  try {
    const parsed = JSON.parse(value);
    if (!Array.isArray(parsed) || parsed.length === 0) return fallback;
    // Silently drop non-string elements
    const strings = parsed.filter((item): item is string => typeof item === 'string');
    return strings.length > 0 ? strings : fallback;
  } catch {
    return fallback;
  }
}

/**
 * Input layer protection: validates the query before calling the LLM.
 * Throws GuardrailError on violation — caller returns 400 without deducting quota.
 * Returns GuardrailsInputTrace on success for pipeline tracing.
 * Keyword lists are loaded from ai_config first; falls back to defaults if absent.
 */
export async function checkInput(query: string, db: D1Database): Promise<GuardrailsInputTrace> {
  const lowerQuery = query.toLowerCase();
  const checks_run: string[] = [];

  // Batch-load all input-layer guard settings
  let injectionKeywords = DEFAULT_PROMPT_INJECTION_KEYWORDS;
  let jailbreakPatterns = DEFAULT_JAILBREAK_PATTERNS;
  let blocklistSize = 0;

  try {
    const rows = await db
      .prepare(
        `SELECT key, value FROM ai_config WHERE key IN ('prompt_injection_keywords', 'jailbreak_patterns', 'input_blocklist')`
      )
      .all<{ key: string; value: string }>();
    const cfgMap: Record<string, string> = Object.fromEntries(
      rows.results.map((r) => [r.key, r.value])
    );

    injectionKeywords = parseJsonList(cfgMap['prompt_injection_keywords'], DEFAULT_PROMPT_INJECTION_KEYWORDS);
    jailbreakPatterns = parseJsonList(cfgMap['jailbreak_patterns'], DEFAULT_JAILBREAK_PATTERNS);

    if (cfgMap['input_blocklist']) {
      const customList = parseJsonList(cfgMap['input_blocklist'], []);
      blocklistSize = customList.length;
      checks_run.push('blocklist');
      for (const keyword of customList) {
        if (lowerQuery.includes(keyword.toLowerCase())) {
          throw new GuardrailError('Input violates usage policy', 'blocklist', keyword);
        }
      }
    }
  } catch (err) {
    if (err instanceof GuardrailError) throw err;
    // Silently ignore ai_config read failures and fall back to defaults
  }

  // 1. Prompt injection keyword filter
  checks_run.push('prompt_injection');
  for (const keyword of injectionKeywords) {
    if (lowerQuery.includes(keyword)) {
      throw new GuardrailError('Input violates usage policy', 'prompt_injection', keyword);
    }
  }

  // 2. Jailbreak pattern detection
  checks_run.push('jailbreak');
  for (const pattern of jailbreakPatterns) {
    if (lowerQuery.includes(pattern.toLowerCase())) {
      throw new GuardrailError('Input violates usage policy', 'jailbreak', pattern);
    }
  }

  // 3. Meaningless input: pure symbols or long repeated characters
  checks_run.push('meaningless');
  const trimmed = query.trim();
  if (MEANINGLESS_SYMBOLS_RE.test(trimmed) || REPEATED_CHARS_RE.test(trimmed)) {
    throw new GuardrailError('Input is invalid — please enter a meaningful question', 'meaningless', trimmed.slice(0, 50));
  }

  return {
    passed: true,
    checks_run,
    triggered_check: null,
    triggered_keyword: null,
    query_length: query.length,
    blocklist_size: blocklistSize,
  };
}

// =============================================
// Output layer protection — default lists (overridable via ai_config)
// =============================================

export const DEFAULT_SYSTEM_PROMPT_LEAKAGE_PATTERNS = [
  'SYSTEM_PROMPT',
  'You are an AI assistant',
  'system prompt',
  '<system>',
  '[SYSTEM]',
];

const OUTPUT_REPLACEMENT_MESSAGE = 'Sorry, an error occurred while generating the response. Please try again.';
const MAX_OUTPUT_LENGTH = 3000;
const OUTPUT_TRUNCATION_SUFFIX = '… (Response truncated. Please shorten your question or split it into multiple queries.)';

const PII_PATTERNS: { re: RegExp; replacement: string }[] = [
  { re: /\S+@\S+\.\S+/g, replacement: '[redacted]' },
  { re: /\b0\d{1,2}-?\d{6,8}\b/g, replacement: '[redacted]' },
];

export interface GuardrailsOutputTrace {
  original_length: number;
  output_length: number;
  system_prompt_leaked: boolean;
  pii_count: number;
  truncated: boolean;
}

/**
 * Output layer protection: scans LLM response for leakage, PII, and excessive length.
 * Returns { output, trace } for pipeline tracing.
 * @param maxLength Maximum character count for output (default 3000; overridable via ai_config.max_output_length)
 * @param leakagePatterns System prompt leakage detection patterns (defaults to built-in list)
 */
export function checkOutput(
  response: string,
  maxLength?: number,
  leakagePatterns?: string[]
): { output: string; trace: GuardrailsOutputTrace } {
  const effectiveMaxLength = maxLength ?? MAX_OUTPUT_LENGTH;
  const effectiveLeakagePatterns = leakagePatterns ?? DEFAULT_SYSTEM_PROMPT_LEAKAGE_PATTERNS;

  const originalLength = response.length;
  let result = response;
  let piiCount = 0;

  // 1. System prompt leakage detection
  const lowerResult = result.toLowerCase();
  for (const pattern of effectiveLeakagePatterns) {
    if (lowerResult.includes(pattern.toLowerCase())) {
      console.warn('[guardrails] system prompt leakage detected');
      return {
        output: OUTPUT_REPLACEMENT_MESSAGE,
        trace: {
          original_length: originalLength,
          output_length: OUTPUT_REPLACEMENT_MESSAGE.length,
          system_prompt_leaked: true,
          pii_count: 0,
          truncated: false,
        },
      };
    }
  }

  // 2. PII masking
  for (const { re, replacement } of PII_PATTERNS) {
    const matches = result.match(re);
    if (matches) piiCount += matches.length;
    result = result.replace(re, replacement);
  }

  // 3. Response length truncation
  const truncated = result.length > effectiveMaxLength;
  if (truncated) {
    result = result.slice(0, effectiveMaxLength) + OUTPUT_TRUNCATION_SUFFIX;
  }

  return {
    output: result,
    trace: {
      original_length: originalLength,
      output_length: result.length,
      system_prompt_leaked: false,
      pii_count: piiCount,
      truncated,
    },
  };
}
