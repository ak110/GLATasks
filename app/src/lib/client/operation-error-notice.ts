import { checkConnectivity } from "#lib/client/sse/connection-recovery.svelte.ts";

export async function shouldNotifyFailure(
  target: "operation" | "query" = "operation",
): Promise<boolean> {
  const health = await checkConnectivity();
  return target === "query" ? health === "healthy" : health !== "intercepted";
}
