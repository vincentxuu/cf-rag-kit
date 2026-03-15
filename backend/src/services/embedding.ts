import { Env } from '../types';

const DEFAULT_EMBEDDING_MODEL = '@cf/baai/bge-m3';
const BATCH_SIZE = 100;

interface EmbeddingResponse {
  shape: number[];
  data: number[][];
}

export class EmbeddingService {
  constructor(private env: Env) {}

  // Read embedding model name from ai_config; fall back to default
  private async getModel(): Promise<string> {
    const row = await this.env.DB.prepare(
      `SELECT value FROM ai_config WHERE key = 'embedding_model'`
    ).first<{ value: string }>();
    return row?.value ?? DEFAULT_EMBEDDING_MODEL;
  }

  private gatewayOptions() {
    if (!this.env.AI_GATEWAY_SLUG) return undefined;
    return { gateway: { id: this.env.AI_GATEWAY_SLUG } };
  }

  // Embed a single text string
  async embed(text: string): Promise<number[]> {
    if (!text || text.trim().length === 0) {
      throw new Error('Embedding input text cannot be empty');
    }

    const model = await this.getModel();

    const response = (await this.env.AI.run(
      model as Parameters<typeof this.env.AI.run>[0],
      { text: [text.trim()] },
      this.gatewayOptions()
    )) as EmbeddingResponse;

    if (!response?.data?.[0]) {
      throw new Error('Embedding response is empty or invalid');
    }
    return response.data[0];
  }

  // Embed a batch of texts (chunked to avoid payload limits)
  async embedBatch(texts: string[]): Promise<number[][]> {
    if (texts.length === 0) return [];

    const model = await this.getModel();
    const results: number[][] = [];

    for (let i = 0; i < texts.length; i += BATCH_SIZE) {
      const batch = texts.slice(i, i + BATCH_SIZE).map((t) => t.trim()).filter(Boolean);
      if (batch.length === 0) continue;

      const response = (await this.env.AI.run(
        model as Parameters<typeof this.env.AI.run>[0],
        { text: batch },
        this.gatewayOptions()
      )) as EmbeddingResponse;

      if (response?.data) {
        results.push(...response.data);
      }
    }

    return results;
  }
}
