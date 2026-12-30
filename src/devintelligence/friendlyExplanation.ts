/**
 * Explicação amigável (em português) de erros técnicos de build, TypeScript e testes
 * para apoiar usuários novatos no ecossistema GitHub / código.
 */

import type { DetectedError } from "./types.ts";

export interface FriendlyExplanation {
  title: string;
  explanation: string;
  suggestion: string;
}

export function explainError(err: DetectedError): FriendlyExplanation {
  const code = err.code ?? "";
  const msg = err.message.toLowerCase();
  const fileInfo = err.file ? ` no arquivo **${err.file}**${err.line ? ` (linha ${err.line})` : ""}` : "";

  // TypeScript TS errors comuns
  if (code.startsWith("TS")) {
    switch (code) {
      case "TS2322":
        return {
          title: "Tipo incompatível",
          explanation: `O código tentou atribuir um valor de um tipo que não bate com o esperado${fileInfo}.`,
          suggestion: "Verifique se a variável ou propriedade está recebendo o tipo correto (por exemplo, texto em vez de número)."
        };
      case "TS2304":
        return {
          title: "Variável ou função não encontrada",
          explanation: `O programa tentou usar algo que não foi declarado ou importado${fileInfo}.`,
          suggestion: "Confirme se o nome foi digitado corretamente e se o arquivo necessário foi importado no topo."
        };
      case "TS2307":
        return {
          title: "Módulo não encontrado",
          explanation: `Um pacote ou arquivo importado não pôde ser localizado${fileInfo}.`,
          suggestion: "Verifique se o caminho do arquivo está correto ou se precisa rodar `npm install` para baixar a dependência."
        };
      case "TS6133":
        return {
          title: "Variável não utilizada",
          explanation: `Existe uma variável ou importação declarada que não está sendo usada${fileInfo}.`,
          suggestion: "Remova a declaração para manter o código limpo e sem avisos de compilação."
        };
      default:
        return {
          title: `Erro de TypeScript (${code})`,
          explanation: `O compilador encontrou um problema de tipagem${fileInfo}: ${err.message}`,
          suggestion: "Revise a linha indicada para garantir que os tipos e parâmetros estão corretos."
        };
    }
  }

  // Erros de Módulo / Node / npm
  if (msg.includes("cannot find module") || msg.includes("module not found") || msg.includes("could not resolve")) {
    return {
      title: "Módulo ou Dependência Ausente",
      explanation: `O projeto tentou carregar uma biblioteca ou arquivo que não existe no ambiente${fileInfo}.`,
      suggestion: "Execute `npm install` para instalar as dependências ou verifique se o caminho do arquivo importado está certo."
    };
  }

  if (msg.includes("syntaxerror")) {
    return {
      title: "Erro de Sintaxe",
      explanation: `Há um caractere inválido, chave/parêntese esquecido ou erro de digitação estrutural${fileInfo}.`,
      suggestion: "Verifique a pontuação (aspas, chaves `{}` ou parênteses `()`) perto da linha indicada."
    };
  }

  // Gradle / Android
  if (err.kind === "gradle" || msg.includes("gradle") || msg.includes("task failed")) {
    return {
      title: "Falha no Build Android / Gradle",
      explanation: "O processo de compilação do aplicativo Android encontrou um obstáculo.",
      suggestion: "Verifique se as dependências do Gradle, SDK ou o arquivo AndroidManifest estão corretos."
    };
  }

  // Genérico útil
  return {
    title: `Erro (${err.kind || "geral"})`,
    explanation: `${err.message}${fileInfo}`,
    suggestion: "A Nexora pode tentar corrigir automaticamente esse trecho com a sua autorização."
  };
}
