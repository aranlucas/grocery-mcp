import type { RequestCustomization } from "@test/authenticated-request.js";
import { Schema } from "effect";
import { McpSchema } from "effect/ai";
import type { ToolConfig } from "@/utils/effect-mcp.js";

/** Decode the wire shape and expose the text convenience property for tool tests. */
export function parseTestToolResult(value: unknown) {
  const result = Schema.decodeUnknownSync(McpSchema.CallToolResult)(value);

  return {
    _meta: result._meta,
    content: result.content,
    structuredContent: result.structuredContent,
    text: result.content.find((item) => item.type === "text")?.text ?? "",
    isError: result.isError ?? false,
  };
}

export type TestToolResult = ReturnType<typeof parseTestToolResult>;

export type ToolArguments = typeof McpSchema.CallTool.payloadSchema.Type.arguments;

export type TestToolHandler = (
  args: ToolArguments,
  requestContext?: RequestCustomization,
) => Promise<TestToolResult>;

export type TestToolConfig = ToolConfig<Schema.ConstraintDecoder<unknown>>;
