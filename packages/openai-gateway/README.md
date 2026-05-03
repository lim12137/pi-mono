# pi OpenAI Gateway

Minimal OpenAI-compatible gateway for pi agent sessions.

## Endpoints

- `GET /v1/models`
- `POST /v1/chat/completions`

## Environment

- `PI_GATEWAY_API_KEY`: optional bearer token required by the gateway
- `PORT`: optional server port, defaults to `3000`
- provider credentials such as `ANTHROPIC_API_KEY`, `OPENAI_API_KEY`

## Notes

- `messages` currently supports text history only
- pi internal tool calls are exposed in streaming mode as OpenAI-style `tool_calls` deltas (`toolcall_start/toolcall_delta/toolcall_end` -> `choices[].delta.tool_calls[]`)
- non-streaming responses include:
  - standard OpenAI-style `message.tool_calls` when the final assistant message has tool calls
  - `pi_tool_execution_summary` for executed tool results (`toolCallId`, `toolName`, `isError`, `resultText`)
  - `pi_tool_calls` for pi-side tool call metadata
- pi can still use its own internal tools during the run

## Current limitations

- OpenAI request-side `tools` / `tool_choice` inputs are not mapped to pi tool registry yet
- tool result output is exposed through pi extension fields (`pi_tool_execution_summary` / `pi_tool_calls`), not OpenAI `role=tool` replay messages
- streaming `tool_calls` delta index currently follows pi assistant content index
