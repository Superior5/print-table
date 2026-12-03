import { useEffect, useMemo, useRef, useState } from "react";
import type { RenderRequest } from "../../../packages/shared/src/model";
import { api } from "./api";

type Job = { request: RenderRequest; mode: "page" | "layer"; key: string };
/** Debounce edits, keep one export in flight, and never accept an obsolete result. */
export function useAutoPreview(
  request: RenderRequest | null,
  mode: "page" | "layer",
  enabled: boolean,
) {
  const [result, setResult] = useState<{
    key: string;
    bytes: Uint8Array;
    sourceGeneration: number;
    page: number;
    mode: string;
  } | null>(null);
  const [failure, setFailure] = useState<{
    key: string;
    message: string;
  } | null>(null);
  const [retry, setRetry] = useState(0);
  const key = useMemo(
    () => (request && enabled ? JSON.stringify([request, mode, retry]) : ""),
    [request, mode, enabled, retry],
  );
  const latest = useRef(key),
    queued = useRef<Job | null>(null),
    inFlight = useRef(false),
    mounted = useRef(true);
  latest.current = key;
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      queued.current = null;
    };
  }, []);
  useEffect(() => {
    queued.current = null;
    if (!key || !request) return;
    async function flush() {
      if (inFlight.current || !queued.current) return;
      const job = queued.current;
      queued.current = null;
      inFlight.current = true;
      try {
        const bytes = await api.preview({
          request: job.request,
          mode: job.mode,
        });
        if (mounted.current && latest.current === job.key) {
          setResult({
            key: job.key,
            bytes,
            sourceGeneration: job.request.sourceGeneration,
            page: job.request.page,
            mode: job.mode,
          });
          setFailure(null);
        }
      } catch (e) {
        if (mounted.current && latest.current === job.key)
          setFailure({ key: job.key, message: (e as Error).message });
      } finally {
        inFlight.current = false;
        if (mounted.current && queued.current) void flush();
      }
    }
    const timer = setTimeout(() => {
      queued.current = { request, mode, key };
      void flush();
    }, 250);
    return () => {
      clearTimeout(timer);
      queued.current = null;
    };
  }, [key, request, mode]);
  const current = !!key && result?.key === key;
  const error = failure?.key === key ? failure.message : null;
  return {
    bytes:
      result &&
      request &&
      result.sourceGeneration === request.sourceGeneration &&
      result.page === request.page &&
      result.mode === mode
        ? result.bytes
        : null,
    current,
    pending: !!key && !current && !error,
    error,
    retry: () => setRetry((n) => n + 1),
  };
}
