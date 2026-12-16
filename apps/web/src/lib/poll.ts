/**
 * Chama `load` agora e a cada `intervalMs`, mas só com a tela visível — painel esquecido em segundo plano não gasta
 * tráfego do banco. Ao voltar pra tela, atualiza na hora. Devolve a função que desliga.
 */
export function pollWhileVisible(load: () => void, intervalMs: number): () => void {
  const loadIfVisible = () => {
    if (document.visibilityState === "visible") load();
  };
  load();
  const interval = setInterval(loadIfVisible, intervalMs);
  document.addEventListener("visibilitychange", loadIfVisible);
  return () => {
    clearInterval(interval);
    document.removeEventListener("visibilitychange", loadIfVisible);
  };
}
