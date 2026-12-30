import type { DetectedError } from "./types.ts";
import { explainError } from "./friendlyExplanation.ts";

export interface EnhancedDiagnosis {
  originalError: DetectedError;
  friendlyTitle: string;
  explanation: string;
  suggestion: string;
  autoFixable: boolean;
}

export function enhanceDiagnosis(error: DetectedError): EnhancedDiagnosis {
  const friendly = explainError(error);
  const autoFixable = Boolean(error.code === "TS2322" || error.code === "TS6133" || error.kind === "node" || error.kind === "typescript");

  return {
    originalError: error,
    friendlyTitle: friendly.title,
    explanation: friendly.explanation,
    suggestion: friendly.suggestion,
    autoFixable
  };
}
