import { randomUUID } from "node:crypto";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AgentMessage } from "@mariozechner/pi-agent-core";
import type { AssistantMessage, Model, ThinkingContent } from "@mariozechner/pi-ai";
import {
	type AgentSessionEvent,
	AuthStorage,
	type CreateAgentSessionResult,
	createAgentSession,
	createBashToolDefinition,
	createReadToolDefinition,
	createWriteToolDefinition,
	ModelRegistry,
	SessionManager,
} from "@mariozechner/pi-coding-agent";

type OpenAIContentPart =
	| {
			type: "text";
			text: string;
	  }
	| {
			type: string;
			[key: string]: unknown;
	  };

export interface OpenAIMessage {
	role: "system" | "user" | "assistant" | "tool";
	content: string | OpenAIContentPart[] | null;
}

export interface OpenAIChatCompletionRequest {
	model?: string;
	messages: OpenAIMessage[];
	stream?: boolean;
}

export interface OpenAIGatewayOptions {
	port?: number;
	apiKey?: string;
	cwd?: string;
	upstreamBaseUrl?: string;
	upstreamModel?: string;
	upstreamApiKey?: string;
}

export interface OpenAIGatewayServer {
	port: number;
	server: Server;
}

interface OpenAIErrorBody {
	error: {
		message: string;
		type: string;
	};
}

interface OpenAIModelCard {
	id: string;
	object: "model";
	created: number;
	owned_by: string;
}

interface OpenAIToolCallDelta {
	index: number;
	id?: string;
	type?: "function";
	function?: {
		name?: string;
		arguments?: string;
	};
}

interface OpenAIToolCallMessage {
	id: string;
	type: "function";
	function: {
		name: string;
		arguments: string;
	};
}

interface PiToolCallSummary {
	id: string;
	name: string;
	arguments: Record<string, unknown>;
	resultText?: string;
	isError?: boolean;
}

interface PiToolExecutionSummary {
	toolCallId: string;
	toolName: string;
	isError: boolean;
	resultText?: string;
}

const JSON_HEADERS = { "content-type": "application/json; charset=utf-8" };
const DEFAULT_UPSTREAM_PROVIDER = "local-openai";
const DEFAULT_UPSTREAM_BASE_URL = "http://127.0.0.1:18080/v1";
const DEFAULT_UPSTREAM_MODEL = "DeepSeek-V3.2";
const DEFAULT_UPSTREAM_API_KEY = "sk-local-placeholder";

function nowSeconds(): number {
	return Math.floor(Date.now() / 1000);
}

function parseBearerToken(req: IncomingMessage): string | undefined {
	const header = req.headers.authorization;
	if (!header) return undefined;
	const match = header.match(/^Bearer\s+(.+)$/i);
	return match?.[1];
}

function sendJson(res: ServerResponse, statusCode: number, body: unknown): void {
	res.writeHead(statusCode, JSON_HEADERS);
	res.end(JSON.stringify(body));
}

function sendError(res: ServerResponse, statusCode: number, message: string, type = "invalid_request_error"): void {
	const body: OpenAIErrorBody = {
		error: {
			message,
			type,
		},
	};
	sendJson(res, statusCode, body);
}

async function readJsonBody<T>(req: IncomingMessage): Promise<T> {
	const chunks: Buffer[] = [];
	for await (const chunk of req) {
		chunks.push(typeof chunk === "string" ? Buffer.from(chunk) : chunk);
	}
	const raw = Buffer.concat(chunks).toString("utf8");
	return JSON.parse(raw) as T;
}

function extractText(content: OpenAIMessage["content"]): string {
	if (typeof content === "string") return content;
	if (!content) return "";
	return content
		.filter((part): part is { type: "text"; text: string } => part.type === "text" && typeof part.text === "string")
		.map((part) => part.text)
		.join("");
}

function buildSystemPrompt(messages: OpenAIMessage[]): string | undefined {
	const systemTexts = messages
		.filter((message) => message.role === "system")
		.map((message) => extractText(message.content));
	const prompt = systemTexts.filter((text) => text.trim().length > 0).join("\n\n");
	return prompt || undefined;
}

function toHistoryMessage(message: OpenAIMessage): AgentMessage | undefined {
	const text = extractText(message.content).trim();
	if (!text) return undefined;
	const timestamp = Date.now();

	if (message.role === "user") {
		return {
			role: "user",
			content: text,
			timestamp,
		};
	}

	if (message.role === "assistant") {
		return {
			role: "assistant",
			content: [{ type: "text", text }],
			api: "openai-completions",
			provider: "openai",
			model: "history",
			usage: {
				input: 0,
				output: 0,
				cacheRead: 0,
				cacheWrite: 0,
				totalTokens: 0,
				cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
			},
			stopReason: "stop",
			timestamp,
		};
	}

	if (message.role === "tool") {
		return {
			role: "user",
			content: `Tool result:\n${text}`,
			timestamp,
		};
	}

	return undefined;
}

function getAssistantText(message: AssistantMessage | undefined): string {
	if (!message) return "";
	return message.content
		.map((item: AssistantMessage["content"][number]) => {
			if (item.type === "text") return item.text;
			if (item.type === "thinking") return (item as ThinkingContent).thinking;
			return "";
		})
		.join("");
}

function getAssistantToolCalls(message: AssistantMessage | undefined): OpenAIToolCallMessage[] {
	if (!message) return [];
	return message.content
		.filter(
			(item): item is Extract<AssistantMessage["content"][number], { type: "toolCall" }> => item.type === "toolCall",
		)
		.map((item) => ({
			id: item.id,
			type: "function",
			function: {
				name: item.name,
				arguments: JSON.stringify(item.arguments ?? {}),
			},
		}));
}

function getRequestedModel(models: Model<any>[], requested: string | undefined): Model<any> {
	if (models.length === 0) {
		throw new Error("No configured models are available. Set provider credentials first.");
	}

	if (!requested) return models[0];

	const exact = models.find((model) => `${model.provider}/${model.id}` === requested);
	if (exact) return exact;

	const byId = models.filter((model) => model.id === requested);
	if (byId.length === 1) return byId[0];
	if (byId.length > 1) {
		throw new Error(`Model "${requested}" is ambiguous. Use provider/model form instead.`);
	}

	throw new Error(`Model "${requested}" is not available.`);
}

function toModelCard(model: Model<any>): OpenAIModelCard {
	return {
		id: `${model.provider}/${model.id}`,
		object: "model",
		created: 0,
		owned_by: model.provider,
	};
}

function createGatewayToolAliases(cwd: string) {
	const read = createReadToolDefinition(cwd) as any;
	const bash = createBashToolDefinition(cwd) as any;
	const write = createWriteToolDefinition(cwd) as any;

	return [
		{
			...read,
			name: "default_api:read",
			label: "default_api:read",
			description: `${read.description} Alias for compatibility with legacy tool names.`,
		},
		{
			...read,
			name: "read_file",
			label: "read_file",
			description: `${read.description} Alias for compatibility with legacy tool names.`,
			prepareArguments: (args: any) => ({
				path: args?.path ?? args?.file_path,
				offset: args?.offset,
				limit: args?.limit,
			}),
		},
		{
			...bash,
			name: "default_api:bash",
			label: "default_api:bash",
			description: `${bash.description} Alias for compatibility with legacy tool names.`,
		},
		{
			...write,
			name: "write_file",
			label: "write_file",
			description: `${write.description} Alias for compatibility with legacy tool names.`,
			prepareArguments: (args: any) => ({
				path: args?.path ?? args?.file_path,
				content: args?.content,
			}),
		},
	];
}

async function createSessionFromRequest(
	request: OpenAIChatCompletionRequest,
	cwd: string,
	options: OpenAIGatewayOptions = {},
): Promise<{
	session: CreateAgentSessionResult["session"];
	model: Model<any>;
	prompt: string;
}> {
	if (!Array.isArray(request.messages) || request.messages.length === 0) {
		throw new Error("Request must include at least one message.");
	}

	const { authStorage, modelRegistry } = createConfiguredModelRegistry(options);
	const model = getRequestedModel(modelRegistry.getAvailable(), request.model);

	const { session } = await createAgentSession({
		cwd,
		model,
		authStorage,
		modelRegistry,
		sessionManager: SessionManager.inMemory(cwd),
		customTools: createGatewayToolAliases(cwd),
	});

	const promptMessages = request.messages.filter((message) => message.role !== "system");
	const lastMessage = promptMessages[promptMessages.length - 1];
	if (!lastMessage || lastMessage.role !== "user") {
		throw new Error("The last non-system message must be a user message.");
	}

	const history = promptMessages
		.slice(0, -1)
		.map(toHistoryMessage)
		.filter((message): message is AgentMessage => Boolean(message));
	if (history.length > 0) {
		session.agent.state.messages = history;
	}

	const systemPrompt = buildSystemPrompt(request.messages);
	if (systemPrompt) {
		session.agent.state.systemPrompt = `${session.agent.state.systemPrompt}\n\nAdditional system instructions:\n${systemPrompt}`;
	}

	return {
		session,
		model,
		prompt: extractText(lastMessage.content),
	};
}

function buildCompletionBody(
	model: Model<any>,
	sessionId: string,
	content: string,
	toolCalls: OpenAIToolCallMessage[],
	toolExecutionSummary: PiToolExecutionSummary[],
) {
	return {
		id: `chatcmpl-${randomUUID()}`,
		object: "chat.completion",
		created: nowSeconds(),
		model: `${model.provider}/${model.id}`,
		choices: [
			{
				index: 0,
				message: {
					role: "assistant",
					content: content || null,
					...(toolCalls.length > 0 ? { tool_calls: toolCalls } : {}),
				},
				finish_reason: toolCalls.length > 0 ? "tool_calls" : "stop",
			},
		],
		usage: {
			prompt_tokens: 0,
			completion_tokens: 0,
			total_tokens: 0,
		},
		pi_session_id: sessionId,
		pi_tool_execution_summary: toolExecutionSummary,
	};
}

function writeSseChunk(res: ServerResponse, chunk: unknown): void {
	res.write(`data: ${JSON.stringify(chunk)}\n\n`);
}

function createConfiguredModelRegistry(options: OpenAIGatewayOptions): {
	authStorage: AuthStorage;
	modelRegistry: ModelRegistry;
} {
	const authStorage = AuthStorage.inMemory();
	const modelRegistry = ModelRegistry.inMemory(authStorage);
	const upstreamBaseUrl = options.upstreamBaseUrl ?? process.env.PI_UPSTREAM_BASE_URL ?? DEFAULT_UPSTREAM_BASE_URL;
	const upstreamModel = options.upstreamModel ?? process.env.PI_UPSTREAM_MODEL ?? DEFAULT_UPSTREAM_MODEL;
	const upstreamApiKey = options.upstreamApiKey ?? process.env.PI_UPSTREAM_API_KEY ?? DEFAULT_UPSTREAM_API_KEY;

	authStorage.setRuntimeApiKey(DEFAULT_UPSTREAM_PROVIDER, upstreamApiKey);
	modelRegistry.registerProvider(DEFAULT_UPSTREAM_PROVIDER, {
		name: "Local OpenAI Compatible",
		baseUrl: upstreamBaseUrl,
		apiKey: upstreamApiKey,
		api: "openai-completions",
		models: [
			{
				id: upstreamModel,
				name: upstreamModel,
				reasoning: false,
				input: ["text"],
				cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
				contextWindow: 128000,
				maxTokens: 16384,
			},
		],
	});

	return { authStorage, modelRegistry };
}

function summarizeToolResult(result: unknown): string | undefined {
	if (!result || typeof result !== "object") return undefined;
	const content = (result as { content?: Array<{ type?: string; text?: string }> }).content;
	if (!Array.isArray(content)) return undefined;
	return content
		.filter((part) => part?.type === "text" && typeof part.text === "string")
		.map((part) => part.text)
		.join("\n")
		.trim();
}

async function handleModels(res: ServerResponse, cwd: string, options: OpenAIGatewayOptions): Promise<void> {
	const { modelRegistry } = createConfiguredModelRegistry(options);
	const models = modelRegistry.getAvailable().map(toModelCard);
	sendJson(res, 200, { object: "list", data: models, cwd });
}

async function handleChat(
	req: IncomingMessage,
	res: ServerResponse,
	cwd: string,
	options: OpenAIGatewayOptions,
): Promise<void> {
	const body = await readJsonBody<OpenAIChatCompletionRequest>(req);
	const isStream = Boolean(body.stream);
	const { session, model, prompt } = await createSessionFromRequest(body, cwd, options);
	const sessionId = session.sessionId;
	const toolCalls = new Map<string, PiToolCallSummary>();
	const toolExecutionSummary: PiToolExecutionSummary[] = [];

	const unsubscribe = session.subscribe((event: AgentSessionEvent) => {
		if (isStream && event.type === "message_update" && event.assistantMessageEvent.type === "text_delta") {
			writeSseChunk(res, {
				id: `chatcmpl-${sessionId}`,
				object: "chat.completion.chunk",
				created: nowSeconds(),
				model: `${model.provider}/${model.id}`,
				choices: [
					{
						index: 0,
						delta: { content: event.assistantMessageEvent.delta },
						finish_reason: null,
					},
				],
			});
		}

		if (isStream && event.type === "message_update" && event.assistantMessageEvent.type === "toolcall_start") {
			const contentIndex = event.assistantMessageEvent.contentIndex;
			const delta: OpenAIToolCallDelta = {
				index: contentIndex,
				type: "function",
				function: { arguments: "" },
			};
			writeSseChunk(res, {
				id: `chatcmpl-${sessionId}`,
				object: "chat.completion.chunk",
				created: nowSeconds(),
				model: `${model.provider}/${model.id}`,
				choices: [{ index: 0, delta: { tool_calls: [delta] }, finish_reason: null }],
			});
		}

		if (isStream && event.type === "message_update" && event.assistantMessageEvent.type === "toolcall_delta") {
			const contentIndex = event.assistantMessageEvent.contentIndex;
			const delta: OpenAIToolCallDelta = {
				index: contentIndex,
				function: { arguments: event.assistantMessageEvent.delta },
			};
			writeSseChunk(res, {
				id: `chatcmpl-${sessionId}`,
				object: "chat.completion.chunk",
				created: nowSeconds(),
				model: `${model.provider}/${model.id}`,
				choices: [{ index: 0, delta: { tool_calls: [delta] }, finish_reason: null }],
			});
		}

		if (isStream && event.type === "message_update" && event.assistantMessageEvent.type === "toolcall_end") {
			const contentIndex = event.assistantMessageEvent.contentIndex;
			const toolCall = event.assistantMessageEvent.toolCall;
			toolCalls.set(toolCall.id, {
				id: toolCall.id,
				name: toolCall.name,
				arguments: toolCall.arguments,
			});
			const delta: OpenAIToolCallDelta = {
				index: contentIndex,
				id: toolCall.id,
				type: "function",
				function: {
					name: toolCall.name,
					arguments: JSON.stringify(toolCall.arguments),
				},
			};
			writeSseChunk(res, {
				id: `chatcmpl-${sessionId}`,
				object: "chat.completion.chunk",
				created: nowSeconds(),
				model: `${model.provider}/${model.id}`,
				choices: [{ index: 0, delta: { tool_calls: [delta] }, finish_reason: null }],
			});
		}

		if (isStream && event.type === "tool_execution_start") {
			writeSseChunk(res, {
				type: "pi.tool_execution_start",
				toolCallId: event.toolCallId,
				toolName: event.toolName,
				args: event.args,
			});
		}

		if (isStream && event.type === "tool_execution_update") {
			writeSseChunk(res, {
				type: "pi.tool_execution_update",
				toolCallId: event.toolCallId,
				toolName: event.toolName,
				partialResult: event.partialResult,
			});
		}

		if (event.type === "tool_execution_end") {
			const existing = toolCalls.get(event.toolCallId);
			const resultText = summarizeToolResult(event.result);
			if (existing) {
				existing.resultText = resultText;
				existing.isError = event.isError;
				toolCalls.set(event.toolCallId, existing);
			}
			toolExecutionSummary.push({
				toolCallId: event.toolCallId,
				toolName: event.toolName,
				isError: event.isError,
				resultText,
			});
			if (isStream) {
				writeSseChunk(res, {
					type: "pi.tool_execution_end",
					toolCallId: event.toolCallId,
					toolName: event.toolName,
					isError: event.isError,
					result: event.result,
				});
			}
		}
	});

	if (!body.stream) {
		try {
			await session.prompt(prompt);
			const finalMessage = [...session.messages]
				.reverse()
				.find((message): message is AssistantMessage => message.role === "assistant");
			if (finalMessage) {
				for (const item of finalMessage.content) {
					if (item.type === "toolCall") {
						toolCalls.set(item.id, {
							id: item.id,
							name: item.name,
							arguments: item.arguments,
						});
					}
				}
			}

			const responseBody = {
				...buildCompletionBody(
					model,
					sessionId,
					getAssistantText(finalMessage),
					getAssistantToolCalls(finalMessage),
					toolExecutionSummary,
				),
				pi_tool_calls: [...toolCalls.values()],
			};
			sendJson(res, 200, responseBody);
		} finally {
			unsubscribe();
			session.dispose();
		}
		return;
	}

	res.writeHead(200, {
		"content-type": "text/event-stream; charset=utf-8",
		"cache-control": "no-cache, no-transform",
		connection: "keep-alive",
	});

	writeSseChunk(res, {
		id: `chatcmpl-${randomUUID()}`,
		object: "chat.completion.chunk",
		created: nowSeconds(),
		model: `${model.provider}/${model.id}`,
		choices: [{ index: 0, delta: { role: "assistant" }, finish_reason: null }],
	});

	try {
		await session.prompt(prompt);
		writeSseChunk(res, {
			id: `chatcmpl-${sessionId}`,
			object: "chat.completion.chunk",
			created: nowSeconds(),
			model: `${model.provider}/${model.id}`,
			choices: [{ index: 0, delta: {}, finish_reason: "stop" }],
		});
		res.write("data: [DONE]\n\n");
		res.end();
	} finally {
		unsubscribe();
		session.dispose();
	}
}

export function createGatewayHandler(options: OpenAIGatewayOptions = {}) {
	const cwd = options.cwd ?? process.cwd();
	const requiredApiKey = options.apiKey ?? process.env.PI_GATEWAY_API_KEY;

	return async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
		try {
			if (requiredApiKey && parseBearerToken(req) !== requiredApiKey) {
				sendError(res, 401, "Invalid API key provided.", "authentication_error");
				return;
			}

			if (req.method === "GET" && req.url === "/health") {
				sendJson(res, 200, { ok: true });
				return;
			}

			if (req.method === "GET" && req.url === "/v1/models") {
				await handleModels(res, cwd, options);
				return;
			}

			if (req.method === "POST" && req.url === "/v1/chat/completions") {
				await handleChat(req, res, cwd, options);
				return;
			}

			sendError(res, 404, `Route not found: ${req.method} ${req.url}`, "not_found_error");
		} catch (error) {
			const message = error instanceof Error ? error.message : String(error);
			sendError(res, 400, message);
		}
	};
}

export async function startGatewayServer(options: OpenAIGatewayOptions = {}): Promise<OpenAIGatewayServer> {
	const port = options.port ?? 3000;
	const server = createServer((req, res) => {
		void createGatewayHandler(options)(req, res);
	});

	await new Promise<void>((resolve) => {
		server.listen(port, resolve);
	});

	return { port, server };
}
