import { Schema } from "effect";

/** Reject the legacy shared fallback even on grants issued before this check. */
export const isVerifiedShopperId = Schema.is(
  Schema.String.check(
    Schema.makeFilter((id) => id.trim().length > 0 && id !== "unknown" && id === id.trim()),
  ),
);
