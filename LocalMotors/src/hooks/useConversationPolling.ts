/**
 * src/hooks/useConversationPolling.ts
 *
 * Hook generico para polling HTTP como fallback do WebSocket.
 *
 * Garantias:
 * - Executa imediatamente quando ativado (immediate=true por padrao).
 * - setTimeout recursivo: nunca sobrepoe requisicoes.
 * - Pausa automaticamente quando document.visibilityState !== 'visible'.
 * - Pausa quando navigator.onLine === false.
 * - Atualiza imediatamente ao voltar para a aba ou recuperar conexao.
 * - Nao atualiza estado apos desmontagem.
 * - Nao registra tokens nem conteudo sensiveis em log.
 */
import { useCallback, useEffect, useRef } from 'react';

export interface UseConversationPollingOptions {
  /** Ativar polling. false para parar e limpar o timer. */
  enabled: boolean;
  /** Intervalo entre o fim de uma requisicao e o inicio da proxima (ms). */
  intervalMs: number;
  /**
   * Funcao chamada a cada ciclo. Deve retornar uma Promise.
   * Se lancar, o polling continua normalmente no proximo ciclo.
   */
  onPoll: () => Promise<void>;
  /**
   * Executar imediatamente ao ativar (padrao: true).
   * false = aguarda intervalMs antes do primeiro disparo.
   */
  immediate?: boolean;
}

export function useConversationPolling({
  enabled,
  intervalMs,
  onPoll,
  immediate = true,
}: UseConversationPollingOptions): void {
  const isMountedRef = useRef(true);
  const isRunningRef = useRef(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const onPollRef = useRef(onPoll);

  // Mantém referencia estavel sem re-disparar o efeito
  useEffect(() => {
    onPollRef.current = onPoll;
  });

  const clearTimer = useCallback(() => {
    if (timerRef.current !== null) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      clearTimer();
    };
  }, [clearTimer]);

  useEffect(() => {
    if (!enabled) {
      clearTimer();
      isRunningRef.current = false;
      return;
    }

    let effectActive = true;

    function shouldSkip(): boolean {
      return (
        !effectActive ||
        !isMountedRef.current ||
        (typeof document !== 'undefined' && document.visibilityState !== 'visible') ||
        (typeof navigator !== 'undefined' && !navigator.onLine)
      );
    }

    async function tick() {
      if (shouldSkip()) {
        isRunningRef.current = false;
        return;
      }
      if (isRunningRef.current) return;

      isRunningRef.current = true;
      try {
        await onPollRef.current();
      } catch {
        // erros sao silenciosos: o chamador os trata internamente
      } finally {
        isRunningRef.current = false;
        if (effectActive && isMountedRef.current) {
          timerRef.current = setTimeout(() => {
            void tick();
          }, intervalMs);
        }
      }
    }

    if (immediate) {
      void tick();
    } else {
      timerRef.current = setTimeout(() => {
        void tick();
      }, intervalMs);
    }

    function handleVisibilityChange() {
      if (!effectActive || !isMountedRef.current) return;
      if (document.visibilityState === 'visible' && !isRunningRef.current) {
        clearTimer();
        void tick();
      }
    }

    function handleOnline() {
      if (!effectActive || !isMountedRef.current) return;
      if (!isRunningRef.current) {
        clearTimer();
        void tick();
      }
    }

    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('online', handleOnline);

    return () => {
      effectActive = false;
      clearTimer();
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('online', handleOnline);
    };
  // onPoll estabilizado via onPollRef; intervalMs nao causa loop
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, clearTimer, immediate]);
}