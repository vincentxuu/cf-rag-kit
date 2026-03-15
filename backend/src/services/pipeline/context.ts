import { Env, AIAskRequest, AIChatMessage } from '../../types';
import { PipelineContext, PipelineConfig, PipelineTokenBreakdown, QueryServiceStepMethods } from './types';
import { CircuitBreaker } from '../../utils/circuit-breaker';

export function createPipelineContext(opts: {
  env: Env;
  queryService: QueryServiceStepMethods;
  request: AIAskRequest;
  userId?: string;
  pipelineConfig: PipelineConfig;
  prompts: Record<string, string>;
  gatewayOptions?: { gateway: { id: string } };
  cacheKey: string;
  recentHistory: AIChatMessage[];
  isAnonymousNoHistory: boolean;
  earlyQueryVector: number[] | null;
  memorySummary: string | null;
  activityContext: string | null;
  expertiseLevel: number | null;
  streamingMode: boolean;
  onToken?: (token: string) => Promise<void>;
  waitUntilCtx?: { waitUntil(promise: Promise<unknown>): void };
  extraTrace?: Record<string, unknown>;
  abortSignal?: AbortSignal;
  circuitBreaker?: CircuitBreaker;
}): PipelineContext {
  return {
    env: opts.env,
    request: opts.request,
    userId: opts.userId,
    pipelineConfig: opts.pipelineConfig,
    prompts: opts.prompts,
    gatewayOptions: opts.gatewayOptions,
    trace: opts.extraTrace ? { ...opts.extraTrace } : {},
    tokenBreakdown: {} as PipelineTokenBreakdown,
    queryService: opts.queryService,
    startTime: Date.now(),

    cacheKey: opts.cacheKey,
    cacheTtl: opts.pipelineConfig.cache_ttl,
    recentHistory: opts.recentHistory,
    isAnonymousNoHistory: opts.isAnonymousNoHistory,
    earlyQueryVector: opts.earlyQueryVector,

    // Default values
    vectorFilter: {},
    hydeDoc: '',
    expandedQueries: [],
    excludeDocumentId: null,
    referenceDocumentInfo: null,

    // Flow control
    streamingMode: opts.streamingMode,
    onToken: opts.onToken,
    waitUntilCtx: opts.waitUntilCtx,

    // Personalization
    memorySummary: opts.memorySummary,
    activityContext: opts.activityContext,
    expertiseLevel: opts.expertiseLevel,

    // Tool selection confidence
    toolConfidence: 1.0,
    fallbackEnabled: false,

    // Retrieval method
    retrievalMethod: 'hybrid',

    // Looping
    loopCount: 0,

    // Other defaults
    selfReflectionTriggered: 0,

    // Timeouts and degradation
    abortSignal: opts.abortSignal,
    degradedStages: [],
    circuitBreaker: opts.circuitBreaker,
  };
}
