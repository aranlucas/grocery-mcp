import {
  type Dispatch,
  type SetStateAction,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";

type ResettableState<T> = [T, Dispatch<SetStateAction<T>>];

/**
 * Render-phase reset avoids a stale frame after upstream data changes.
 * https://react.dev/learn/you-might-not-need-an-effect#adjusting-some-state-when-a-prop-changes
 */
export function useResettableState<S, T>(source: S, derive: (source: S) => T): ResettableState<T> {
  const [value, setValue] = useState<T>(() => derive(source));
  const [seenSource, setSeenSource] = useState(source);

  if (!Object.is(source, seenSource)) {
    setSeenSource(source);
    setValue(derive(source));
  }

  return [value, setValue];
}

type RowActionState = "idle" | "loading" | "done" | "error";

type RowAction = readonly [RowActionState, () => Promise<void>];

const ERROR_RESET_MS = 2000;

/**
 * Runs one row action and tracks its button state. A success settles on
 * `settled` ("done" for removals, "idle" for repeatable actions); a failure shows
 * "error" for two seconds. The reset is cancelled on retry and on unmount, so a
 * stale timer cannot clear a later loading state.
 */
export function useRowAction(action: () => Promise<void>, settled: "idle" | "done"): RowAction {
  const [state, setState] = useState<RowActionState>("idle");
  const resetTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  useEffect(() => () => clearTimeout(resetTimer.current), []);

  const run = useCallback(async () => {
    clearTimeout(resetTimer.current);
    setState("loading");

    try {
      await action();
      setState(settled);
    } catch {
      setState("error");
      resetTimer.current = setTimeout(() => setState("idle"), ERROR_RESET_MS);
    }
  }, [action, settled]);

  return [state, run] as const;
}
