// Recomendação de modelo local por faixa de RAM (Sprint 5/NCS).
// Estimativas conservadoras para inferência Q4_K_M no aparelho:
// o arquivo GGUF costuma ter ~60-70% da RAM que a execução ocupa com contexto.

export interface ModelRecommendation {
  tier: "leve" | "basico" | "intermediario" | "avancado" | "desconhecido";
  label: string;
  model: string;
  approxFileGB: number | null;
  notes: string;
}

const UNKNOWN: ModelRecommendation = {
  tier: "desconhecido",
  label: "Não identificado",
  model: "Comece por um modelo pequeno (0.5B–1B, Q4)",
  approxFileGB: null,
  notes: "Este navegador/esquema não informou a RAM. Teste um modelo 0.5B/1B e suba só se rodar liso."
};

export function recommendModelForMemory(memoryGB: number | null): ModelRecommendation {
  if (memoryGB === null || !Number.isFinite(memoryGB) || memoryGB <= 0) {
    return UNKNOWN;
  }

  if (memoryGB <= 2) {
    return {
      tier: "leve",
      label: "Leve (até 2 GB)",
      model: "qwen2.5:0.5b-instruct (Q4_K_M)",
      approxFileGB: 0.4,
      notes: "Para celular antigo/1-2 GB: respostas curtas. Contexto pequeno e nada de modelo maior."
    };
  }

  if (memoryGB <= 4) {
    return {
      tier: "basico",
      label: "Básico (3–4 GB)",
      model: "llama3.2:1b (Q4_K_M)",
      approxFileGB: 0.8,
      notes: "Equilíbrio para celular comum. Se engasgar, volte para o 0.5B."
    };
  }

  if (memoryGB <= 8) {
    return {
      tier: "intermediario",
      label: "Intermediário (5–8 GB)",
      model: "qwen2.5:3b-instruct (Q4_K_M)",
      approxFileGB: 2.0,
      notes: "Boa qualidade para programar/estudar. Atenção: browsers limitam deviceMemory a 8 GB, então PCs maiores podem cair aqui."
    };
  }

  return {
    tier: "avancado",
    label: "Avançado (mais de 8 GB)",
    model: "llama3.1:8b-instruct (Q4_K_M)",
    approxFileGB: 4.7,
    notes: "PC/Mac com sobra de RAM. Modelos 8B+ pedem contexto moderado para não estourar a memória."
  };
}
