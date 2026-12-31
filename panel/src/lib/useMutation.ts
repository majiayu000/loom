import { useEffect, useState } from "react";

export interface MutationState {
  busy: boolean;
  error: string | null;
  success: string | null;
}

export function useMutation() {
  const [state, setState] = useState<MutationState>({ busy: false, error: null, success: null });

  useEffect(() => {
    if (state.success === null) return;
    const timer = window.setTimeout(() => {
      setState((current) => current === state ? { ...current, success: null } : current);
    }, 3000);
    return () => window.clearTimeout(timer);
  }, [state]);

  async function run(label: string, fn: () => Promise<unknown>, onDone?: (result: unknown) => void) {
    setState({ busy: true, error: null, success: null });
    try {
      const result = await fn();
      setState({ busy: false, error: null, success: label });
      onDone?.(result);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      setState({ busy: false, error: `${label}: ${message}`, success: null });
    }
  }

  return { ...state, run };
}
