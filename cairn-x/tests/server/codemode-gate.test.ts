/**
 * codemode 接入回归：脚本里的嵌套工具调用必须走同一条工具管线，
 * 也就是收尾闸门对「脚本内调用」同样生效。
 *
 * 闸门装在扩展 tool_call 层（见 control/session 的 gateExtension）：直调经
 * agent.beforeToolCall → _beforeToolCall，嵌套调用经 runToolCall → _beforeToolCall，
 * 两条路径共用一个处理器。直接覆盖 agent.beforeToolCall 只能拦住直调。
 */

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { serve } from "@hono/node-server";
import { createAssistantMessageEventStream } from "@earendil-works/pi-ai";
import { z } from "zod";
import { expect, onTestFinished, test } from "vitest";
import type { ActivitySnapshot } from "../../src/contracts/configuration.js";
import { openDatabase } from "../../src/server/db.js";
import { createConfigurationControl } from "../../src/control/index.js";
import { createApp } from "../../src/server/app.js";
import { createConfiguredSession } from "../../src/control/session.js";
import { makeTool, toolResult, toolSchema } from "../../src/shared/toolkit.js";
import { testConfig } from "../orchestrator/helpers.js";

const GATE_REASON = "现在是收尾阶段：禁止新探索和环境修改";

test.each([
	["harvest", "probe", {}, GATE_REASON, 0],
	["planning coverage", "get_graph", { view: "planning" }, "Call get_graph", 0],
	["business failure", "probe", {}, "Business request rejected", 1],
] as const)("codemode enforces %s for nested calls", async (mode, name, args, reason, calls) => {
	const root = mkdtempSync(path.join(tmpdir(), "cairn-codemode-"));
	onTestFinished(() => rmSync(root, { recursive: true, force: true }));
	const db = openDatabase(path.join(root, "db"));
	onTestFinished(() => {
		db.close();
	});
	const control = createConfigurationControl(db, root, testConfig("http://unused"));
	const auth = { user: "admin", password: "test", apiToken: "machine" };
	const app = createApp(db, auth, undefined, root, {
		configuration: control,
		executions: {
			db,
			auth,
			configuration: control,
			workerControlUrl: "http://unused",
			bash_timeout_seconds: 120,
			dataRoot: root,
		},
	});
	const req = (url: string, method: string, body?: unknown) =>
		app.request(url, {
			method,
			headers: { "Content-Type": "application/json", Authorization: `Bearer machine` },
			body: body === undefined ? undefined : JSON.stringify(body),
		});

	const created = (await (
		await req("/projects", "POST", { title: "Codemode gate", origin: "start", goal: "finish" })
	).json()) as { project: { id: string } };
	const pid = created.project.id;
	const worker = randomUUID();
	db.prepare("UPDATE projects SET decide_worker=?, decide_expires_at=? WHERE id=?").run(
		worker,
		new Date(Date.now() + 60_000).toISOString(),
		pid,
	);
	const response = await req("/internal/activities/decide", "POST", { project_id: pid, worker });
	expect(response.status).toBe(200);
	const { snapshot, token } = (await response.json()) as {
		snapshot: ActivitySnapshot;
		token: string;
	};

	let probeCalls = 0;
	const probe = makeTool(
		name,
		name,
		"测试用工具：记录被调用的次数",
		toolSchema(z.strictObject({ view: z.literal("planning").optional() })),
		async () => {
			probeCalls++;
			return toolResult("Business request rejected", { error: true });
		},
	);

	const runtime = await control.models.runtime(snapshot.provider);
	let turn = 0;
	runtime.registerProvider(snapshot.provider.sdk_id, {
		baseUrl: "http://faux",
		api: "openai-completions",
		models: snapshot.provider.models.map((m) => ({
			...m,
			input: ["text"],
			cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
		})),
		streamSimple: (model) => {
			turn++;
			const message: any = {
				role: "assistant",
				content:
					turn === 1
						? [
								{
									type: "toolCall",
									id: "call-1",
									name: "codemode",
									arguments: { code: `return await tools.${name}(${JSON.stringify(args)});` },
								},
							]
						: [{ type: "text", text: "Verified" }],
				api: model.api,
				provider: model.provider,
				model: model.id,
				usage: {
					input: 1,
					output: 1,
					cacheRead: 0,
					cacheWrite: 0,
					totalTokens: 2,
					cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
				},
				stopReason: turn === 1 ? "toolUse" : "stop",
				timestamp: Date.now(),
			};
			const stream = createAssistantMessageEventStream();
			stream.push({ type: "done", reason: message.stopReason, message });
			stream.end();
			return stream;
		},
	});

	const server = serve({ fetch: app.fetch, hostname: "127.0.0.1", port: 0 });
	await new Promise<void>((r) => server.on("listening", r));
	const port = (server.address() as any).port;
	onTestFinished(() => new Promise<void>((r) => server.close(() => r())));

	const session = await createConfiguredSession({
		snapshot,
		token,
		controlUrl: `http://127.0.0.1:${port}`,
		workspace: root,
		dataRoot: root,
		variables: {},
		tools: [probe],
		logger: { debug() {}, info() {}, warn() {}, error() {} },
	});
	onTestFinished(() => session.dispose());

	const toolResults: string[] = [];
	session.agent.subscribe((event) => {
		if (event.type !== "message_end" || event.message.role !== "toolResult") return;
		toolResults.push(
			event.message.content.map((block: any) => (block.type === "text" ? block.text : "")).join(""),
		);
	});

	if (mode === "harvest") session.setToolGate((tool) => (tool === name ? GATE_REASON : undefined));
	await session.agent.prompt({ role: "user", content: "Test", timestamp: Date.now() });

	expect(probeCalls).toBe(calls);
	expect(toolResults).toHaveLength(1);
	expect(toolResults[0]).toContain("Script failed");
	expect(toolResults[0]).toContain(reason);
});
