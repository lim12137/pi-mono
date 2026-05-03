Quickstart for `packages/openai-gateway`
Prerequisites: local upstream at `http://127.0.0.1:18080/v1`, model `DeepSeek-V3.2`, any API key.
Start the gateway with `PI_GATEWAY_API_KEY=test-key` and upstream settings pointing to the local server.
Expose `GET /health`, `GET /v1/models`, and `POST /v1/chat/completions`.
Send `Authorization: Bearer test-key` and `model: "local-openai/DeepSeek-V3.2"`.
Example request body: `{"model":"local-openai/DeepSeek-V3.2","stream":false,"messages":[{"role":"user","content":"Say pong."}]}`.
Read the reply from `choices[0].message.content`.
