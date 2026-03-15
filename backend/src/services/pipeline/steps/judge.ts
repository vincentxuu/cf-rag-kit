import { PipelineStep, PipelineContext } from '../types';
import { checkOutput } from '../../../utils/guardrails';

export const judgeStep: PipelineStep = {
  id: 'judge',
  name: 'Judge Quality Assessment',
  description: 'Evaluate answer groundedness and quality, inject disclaimer when needed',
  phase: 'evaluation',
  defaultEnabled: true,
  defaultOrder: 12,
  requires: ['answer', 'context'],
  provides: ['groundedness', 'quality'],
  skipWhen: [{ field: 'queryType', operator: 'in', value: ['general-knowledge', 'sql', 'clarification-needed'] }],

  async execute(ctx: PipelineContext): Promise<PipelineContext> {
    const { pipelineConfig, prompts, trace, queryService } = ctx;

    // Streaming mode: tokens have already been pushed; judge runs async in engine post-pipeline
    if (ctx.streamingMode) {
      return ctx;
    }

    // Skip quality assessment for generation failures or timeout responses
    const ERROR_ANSWERS = new Set([
      'Sorry, AI response generation timed out. Please try again.',
      'Sorry, the AI service encountered a temporary issue. Please try again.',
      'Sorry, unable to generate a response. Please try again.',
      'Sorry, unable to generate a response at this time. Please rephrase your question or try again later.',
    ]);
    if (ctx.degradedStages?.includes('llm-generation') || ERROR_ANSWERS.has(ctx.answer ?? '')) {
      trace.judge_detail = { skipped: true, reason: 'generation_failed_or_timeout' };
      return ctx;
    }

    const context = ctx.context ?? '';
    const parsedAnswer = ctx.parsedAnswer ?? '';

    const judgeResult = await queryService.runJudge(
      ctx.request.query, context, parsedAnswer,
      {
        model: pipelineConfig.lightweight_model,
        timeoutMs: pipelineConfig.judge_timeout_ms,
        contextTruncate: pipelineConfig.judge_context_truncate,
        promptTemplate: prompts['JUDGE_PROMPT'],
      }
    );

    ctx.groundedness = judgeResult.groundedness;
    ctx.quality = judgeResult.quality;

    if (judgeResult.usage) {
      ctx.tokenBreakdown.judge = { ...judgeResult.usage, model: pipelineConfig.lightweight_model };
    }

    trace.judge_detail = {
      criteria: ['groundedness', 'quality'],
      raw_scores: { groundedness: ctx.groundedness, quality: ctx.quality },
      raw_llm_response: judgeResult.rawResponse,
      context_chars: judgeResult.contextChars,
      context_truncated: judgeResult.contextTruncated,
      response_chars: parsedAnswer.length,
    };

    // Disclaimer injection based on groundedness score
    if (ctx.groundedness !== null && !ctx.cannotAnswer) {
      if (ctx.groundedness < pipelineConfig.groundedness_disclaimer_low) {
        ctx.answer = `[Low confidence] The following information is inferred from available data. Please verify independently.\n\n${ctx.answer}`;
      } else if (ctx.groundedness < pipelineConfig.groundedness_disclaimer_mid) {
        ctx.answer = `[Partial inference] Some information is inferred. Please verify where needed.\n\n${ctx.answer}`;
      }
    }

    // Output layer protection
    const { output: filteredAnswer, trace: outputTrace } = checkOutput(
      ctx.answer ?? '', pipelineConfig.max_output_length, pipelineConfig.system_prompt_leakage_patterns
    );
    ctx.answer = filteredAnswer;
    trace.guardrails_output = outputTrace;

    return ctx;
  },
};
