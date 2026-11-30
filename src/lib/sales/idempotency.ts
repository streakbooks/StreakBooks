type RpcError = { code?: string; message?: string } | null;

export type IdempotencyRpcClient = {
  rpc: (name: string, args: Record<string, unknown>) => Promise<{ data: unknown; error: RpcError }>;
};

export async function sha256Hex(value: string): Promise<string> {
  const bytes = await globalThis.crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(bytes), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

type BeginResult = {
  state: "new" | "conflict" | "in_progress" | "replay";
  status?: number;
  response?: unknown;
};

export async function runIdempotently<T>(input: {
  client: IdempotencyRpcClient;
  actor: string;
  key: string;
  route: string;
  requestHash: string;
  execute: () => Promise<T>;
}): Promise<T> {
  const { data, error } = await input.client.rpc("billing_api_idempotency_begin", {
    _actor: input.actor,
    _key: input.key,
    _route: input.route,
    _hash: input.requestHash,
  });
  if (error) throw new Error(error.message ?? "Could not start the payment request");

  const begin = data as BeginResult | null;
  if (begin?.state === "conflict") {
    throw new Error(
      "This payment request key was used with different details. Check the Sales receipt before starting another payment.",
    );
  }
  if (begin?.state === "in_progress") {
    throw new Error(
      "This payment request is still processing. Wait, then retry to retrieve its result.",
    );
  }
  if (begin?.state === "replay") {
    if (begin.status !== 200 || begin.response == null) {
      throw new Error("The saved payment result is unavailable. Check Sales receipts.");
    }
    return begin.response as T;
  }
  if (begin?.state !== "new") throw new Error("Could not start the payment request");

  let result: T;
  try {
    result = await input.execute();
  } catch (executeError) {
    if (isDefinitiveDatabaseRollback(executeError)) {
      await finish(input, 500, { error: "Payment transaction was rejected" });
    }
    throw executeError;
  }

  await finish(input, 200, result);
  return result;
}

function isDefinitiveDatabaseRollback(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const code = (error as { code?: unknown }).code;
  if (typeof code !== "string") return false;
  // SQLSTATE class 08 indicates a connection failure, where commit outcome can be unknown.
  return (/^[0-9A-Z]{5}$/.test(code) && !code.startsWith("08")) || code === "PGRST202";
}

async function finish(
  input: { client: IdempotencyRpcClient; actor: string; key: string },
  status: number,
  response: unknown,
): Promise<void> {
  try {
    const { error } = await input.client.rpc("billing_api_idempotency_finish", {
      _actor: input.actor,
      _key: input.key,
      _status: status,
      _response: response,
    });
    if (error) console.error("Payment idempotency result could not be recorded", error.code);
  } catch (error) {
    console.error(
      "Payment idempotency result could not be recorded",
      error instanceof Error ? error.message : "unknown error",
    );
  }
}
