import { Predicate } from "effect";

type UserDataKvEnv = { USER_DATA_KV?: unknown };

/** Minimal KV surface shared by every KV-backed cache in this codebase. */
export type KvLike = Pick<KVNamespace, "get" | "put">;

export function isKvLike(value: unknown): value is KvLike {
  return (
    Predicate.hasProperty(value, "get") &&
    Predicate.isFunction(value.get) &&
    Predicate.hasProperty(value, "put") &&
    Predicate.isFunction(value.put)
  );
}

export function getUserDataKv(env: UserDataKvEnv): KvLike | null {
  return isKvLike(env?.USER_DATA_KV) ? env.USER_DATA_KV : null;
}
