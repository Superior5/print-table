import { test } from "node:test";
import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";
import { JSDOM } from "jsdom";
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import type { RenderRequest } from "../packages/shared/src/model";

test("automatic preview serialises exports and ignores obsolete responses", async () => {
  const dom = new JSDOM('<div id="root"></div>');
  const calls: {
    request: RenderRequest;
    resolve: (bytes: Uint8Array) => void;
  }[] = [];
  Object.assign(globalThis, {
    window: dom.window,
    document: dom.window.document,
    IS_REACT_ACT_ENVIRONMENT: true,
  });
  (dom.window as any).journal = {
    preview: ({ request }: { request: RenderRequest }) =>
      new Promise<Uint8Array>((resolve) => calls.push({ request, resolve })),
  };
  const { useAutoPreview } = await import("../apps/desktop/src/useAutoPreview");
  let state: ReturnType<typeof useAutoPreview>;
  const base = {
    sourceGeneration: 1,
    page: 1,
    style: { ink: 1 },
  } as RenderRequest;
  function Probe({ request }: { request: RenderRequest }) {
    state = useAutoPreview(request, "page", true);
    return null;
  }
  const root = createRoot(document.getElementById("root")!);
  async function render(ink: number) {
    await act(async () =>
      root.render(
        React.createElement(Probe, {
          request: { ...base, style: { ...base.style, ink } },
        }),
      ),
    );
  }
  try {
    await render(1);
    await act(() => delay(280));
    assert.equal(calls.length, 1);
    await render(1.2);
    await act(() => delay(280));
    assert.equal(calls.length, 1, "no concurrent PDF exports");
    await act(async () => {
      calls[0].resolve(new Uint8Array([1]));
      await delay(1);
    });
    assert.equal(calls.length, 2);
    assert.equal(state!.current, false);
    assert.equal(state!.bytes, null);
    await act(async () => {
      calls[1].resolve(new Uint8Array([2]));
      await delay(1);
    });
    assert.equal(state!.current, true);
    assert.deepEqual(state!.bytes, new Uint8Array([2]));
    await render(1.3);
    await act(() => delay(280));
    await render(1.4);
    await act(() => delay(280));
    assert.equal(calls.length, 3);
    await act(async () => {
      calls[2].resolve(new Uint8Array([3]));
      await delay(1);
    });
    assert.equal(calls.length, 4);
    assert.equal(state!.current, false);
    assert.deepEqual(state!.bytes, new Uint8Array([2]));
    await act(async () => {
      calls[3].resolve(new Uint8Array([4]));
      await delay(1);
    });
    assert.equal(state!.current, true);
    assert.deepEqual(state!.bytes, new Uint8Array([4]));
  } finally {
    await act(async () => root.unmount());
    dom.window.close();
  }
});
