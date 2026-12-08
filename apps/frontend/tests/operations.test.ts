import { afterEach, describe, expect, test } from "bun:test";
import { ApiError, request } from "../src/services/api";

const originalFetch = globalThis.fetch;
const originalTimeout = globalThis.setTimeout;
afterEach(() => {
  globalThis.fetch = originalFetch;
  globalThis.setTimeout = originalTimeout;
});

function simulate(responses: Response[]) {
  const requests: { url: string; method: string }[] = [];
  globalThis.fetch = (async (url: string, options: RequestInit) => {
    requests.push({ url, method: options.method ?? "GET" });
    const response = responses.shift();
    if (!response) throw new Error("Unexpected duplicate request");
    return response;
  }) as any;
  globalThis.setTimeout = ((
    callback: (...args: any[]) => void,
    delay: number,
    ...args: any[]
  ) => {
    if (delay === 1000) {
      queueMicrotask(() => callback(...args));
      return 0;
    }
    return originalTimeout(callback, delay, ...args);
  }) as any;
  return requests;
}
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });

describe("Pending operation HTTP handling", () => {
  test("polls the original outcome without resubmitting the order", async () => {
    const calls = simulate([
      json({ status: "pending", operationId: "op1" }, 202),
      json({ status: "pending", operationId: "op1" }),
      json({
        status: "completed",
        reply: { status: "accepted" },
        response: {
          status: "success",
          message: "Order filled completely",
          orderId: "o1",
        },
      }),
    ]);
    let pending = 0;
    const result = await request("/orders", {
      method: "POST",
      token: "test",
      body: "{}",
      onPending: () => pending++,
    });
    expect(pending).toBe(1);
    expect(result.orderId).toBe("o1");
    expect(calls[0]!.url).toBe("/api/orders");
    expect(calls.filter((call) => call.method === "POST")).toHaveLength(1);
    expect(calls.filter((call) => call.url === "/api/operations/op1")).toHaveLength(
      2,
    );
  });

  test("confirmed expiration is an error and never reports a successful deposit", async () => {
    const calls = simulate([
      json({ status: "pending", operationId: "op1" }, 202),
      json({
        status: "completed",
        reply: {
          status: "rejected",
          message: "Operation expired",
          code: "OPERATION_EXPIRED",
        },
      }),
    ]);
    const error = await request("/onramp", {
      method: "POST",
      token: "test",
      body: "{}",
    }).catch((error) => error);
    expect(error).toBeInstanceOf(ApiError);
    expect(error.message).toBe("Operation expired");
    expect(error.status).toBe(422);
    expect(calls.filter((call) => call.method === "POST")).toHaveLength(1);
  });

  test("status-service failure keeps the operation pending instead of rolling back or retrying", async () => {
    const calls = simulate([
      json({ status: "pending", operationId: "op1" }, 202),
      json({ status: "error", message: "Unavailable" }, 503),
    ]);
    const error = await request("/onramp", {
      method: "POST",
      token: "test",
      body: "{}",
    }).catch((error) => error);
    expect(error.code).toBe("OPERATION_PENDING");
    expect(error.message).toBe("Operation is pending");
    expect(error.details.operationId).toBe("op1");
    expect(calls.filter((call) => call.method === "POST")).toHaveLength(1);
  });
});
