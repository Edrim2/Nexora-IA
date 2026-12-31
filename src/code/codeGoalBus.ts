/**
 * Barramento mínimo para levar um pedido do chat para o composer do Code.
 *
 * O App troca de seção e o CodeScreen (que monta depois) consome o objetivo
 * pendente no mount. Guardar aqui fora do React evita corrida de evento
 * (o clique troca a seção antes do CodeScreen registrar listeners).
 */
let pendingGoal: string | null = null;

export function queueCodeGoal(goal: string): void {
  const clean = goal.trim();
  if (clean) pendingGoal = clean;
}

/** Lê e limpa o objetivo pendente (uma única vez). */
export function takeQueuedCodeGoal(): string | null {
  const goal = pendingGoal;
  pendingGoal = null;
  return goal;
}

export function hasQueuedCodeGoal(): boolean {
  return pendingGoal !== null;
}
