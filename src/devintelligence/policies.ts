import { DEFAULT_TEST_POLICY, type TestPolicy } from "./TestRunner.ts";

/**
 * Política das missões rodando em um NEXORA Dev Core (servidor do usuário).
 *
 * Mais ampla que a de testes (o agente precisa ler, editar, instalar e rodar
 * projetos), mas mantém os bloqueios destrutivos. O executor remoto também
 * confina o `cwd` dentro do workspace.
 */
export const DEV_MISSION_POLICY: TestPolicy = {
  allowedCommandPrefixes: [
    "ls", "cat", "head", "tail", "grep", "find", "pwd", "echo", "printf",
    "mkdir", "touch", "cp", "mv", "rm", "sed", "awk", "wc", "sort", "uniq",
    "chmod", "chown", "git", "npm", "npx", "node", "pnpm", "yarn", "bun",
    "python", "python3", "pip", "pip3", "pytest", "tsc", "vite", "jest", "vitest",
    "go", "cargo", "rustc", "make", "gradle", "./gradlew", "java", "javac", "mvn",
    "dotnet", "composer", "php", "ruby", "bundle", "docker", "true", "test"
  ],
  deniedCommandPatterns: [
    ...DEFAULT_TEST_POLICY.deniedCommandPatterns,
    "rm -rf /",
    "git push --force",
    "git reset --hard",
    "npm publish",
    "sudo",
    "shutdown",
    "reboot"
  ],
  allowedCwdRoots: [],
  timeoutMs: 600_000,
  maxOutputBytes: 400_000
};
