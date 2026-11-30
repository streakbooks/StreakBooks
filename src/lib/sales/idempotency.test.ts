import { describe, expect, it, vi } from "vitest";
import { runIdempotently, sha256Hex, type IdempotencyRpcClient } from "./idempotency";

function clientWithState() {
  let beginState: "new" | "in_progress" | "done" = "new";
  let savedResponse: unknown;
  const rpc = vi.fn(async (name: string, args: Record<string, unknown>) => {
    if (name === "billing_api_idempotency_begin") {
      if (beginState === "done")
        return { data: { state: "replay", status: 200, response: savedResponse }, error: null };
      return { data: { state: beginState }, error: null };
    }
    if (name === "billing_api_idempotency_finish") {
      if (args["_status"] === 200) {
        beginState = "done";
        savedResponse = args["_response"];
      } else {
        beginState = "new";
      }
      return { data: null, error: null };
    }
    throw new Error(`Unexpected RPC: ${name}`);
  });
  return { client: { rpc } as unknown as IdempotencyRpcClient, rpc };
}

const request = (client: IdempotencyRpcClient, execute: () => Promise<{ receiptId: string }>) =>
  runIdempotently({
    client,
    actor: "company:user",
    key: "8a8c3374-4976-4e5a-a5d4-1f6d64a8a353",
    route: "sales.record_customer_receipt",
    requestHash: "a".repeat(64),
    execute,
  });

describe("runIdempotently", () => {
  it("hashes normalized request content with SHA-256", async () => {
    await expect(sha256Hex("abc")).resolves.toBe(
      "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
    );
  });

  it("replays a completed receipt without executing the financial operation again", async () => {
    const { client, rpc } = clientWithState();
    const execute = vi.fn(async () => ({ receiptId: "receipt-1" }));

    await expect(request(client, execute)).resolves.toEqual({ receiptId: "receipt-1" });
    await expect(request(client, execute)).resolves.toEqual({ receiptId: "receipt-1" });

    expect(execute).toHaveBeenCalledTimes(1);
    expect(rpc.mock.calls.map(([name]) => name)).toEqual([
      "billing_api_idempotency_begin",
      "billing_api_idempotency_finish",
      "billing_api_idempotency_begin",
    ]);
  });

  it("does not execute while an earlier request is still in progress", async () => {
    const { client } = clientWithState();
    const execute = vi.fn(async () => ({ receiptId: "receipt-1" }));
    const { rpc } = client as unknown as { rpc: ReturnType<typeof vi.fn> };
    rpc.mockImplementation(async (name: string) =>
      name === "billing_api_idempotency_begin"
        ? { data: { state: "in_progress" }, error: null }
        : { data: null, error: null },
    );

    await expect(request(client, execute)).rejects.toThrow(/still processing/i);
    expect(execute).not.toHaveBeenCalled();
  });

  it("rejects key reuse for a different request without posting", async () => {
    const { client } = clientWithState();
    const execute = vi.fn(async () => ({ receiptId: "receipt-1" }));
    const { rpc } = client as unknown as { rpc: ReturnType<typeof vi.fn> };
    rpc.mockResolvedValue({ data: { state: "conflict" }, error: null });

    await expect(request(client, execute)).rejects.toThrow(/different details/i);
    expect(execute).not.toHaveBeenCalled();
  });

  it("releases the key after a definitive database rejection", async () => {
    const { client, rpc } = clientWithState();
    const failure = Object.assign(new Error("Allocation exceeds outstanding balance"), {
      code: "P0001",
    });

    await expect(request(client, async () => Promise.reject(failure))).rejects.toBe(failure);
    expect(rpc.mock.calls.map(([name, args]) => [name, args?.["_status"]])).toEqual([
      ["billing_api_idempotency_begin", undefined],
      ["billing_api_idempotency_finish", 500],
    ]);
  });

  it("keeps an ambiguous connection failure in progress to prevent duplicate posting", async () => {
    const { client, rpc } = clientWithState();
    const failure = Object.assign(new Error("Connection lost"), { code: "08006" });

    await expect(request(client, async () => Promise.reject(failure))).rejects.toBe(failure);
    expect(rpc).toHaveBeenCalledTimes(1);
  });
});
