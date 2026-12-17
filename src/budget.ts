import type { BudgetSnapshot } from "./schema.js";

export interface BudgetLimits {
  maxModelCalls: number;
  maxTokens: number;
  maxReflections: number;
}

export const DEFAULT_BUDGET_LIMITS: BudgetLimits = Object.freeze({
  maxModelCalls: 8,
  maxTokens: 30_000,
  maxReflections: 1,
});

export class BudgetTracker {
  private modelCalls = 0;
  private tokensUsed = 0;
  private reflectionCount = 0;

  constructor(readonly limits: BudgetLimits = DEFAULT_BUDGET_LIMITS) {}

  canCallModel(): boolean {
    return (
      this.modelCalls < this.limits.maxModelCalls &&
      this.tokensUsed < this.limits.maxTokens
    );
  }

  recordModelCall(tokensUsed = 0): void {
    this.modelCalls += 1;
    this.tokensUsed += Math.max(0, Math.trunc(tokensUsed));
  }

  canReflect(): boolean {
    return this.reflectionCount < this.limits.maxReflections;
  }

  recordReflection(): void {
    this.reflectionCount += 1;
  }

  snapshot(): BudgetSnapshot {
    return {
      modelCalls: this.modelCalls,
      maxModelCalls: this.limits.maxModelCalls,
      tokensUsed: this.tokensUsed,
      maxTokens: this.limits.maxTokens,
      reflectionCount: this.reflectionCount,
      maxReflections: this.limits.maxReflections,
      exhausted: !this.canCallModel(),
    };
  }
}
