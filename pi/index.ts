import { randomBytes } from "node:crypto";
import { rmSync } from "node:fs";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import {
	type Component,
	CURSOR_MARKER,
	decodeKittyPrintable,
	type Focusable,
	matchesKey,
	renderFakeCursor,
	truncateToWidth,
	visibleWidth,
	wrapTextWithAnsi,
} from "@earendil-works/pi-tui";
import { Type } from "typebox";
import { readIconPreference, shieldIcon } from "../preferences.mjs";
import { secretDir, sweep, TTL_MS, writeSecret } from "../store.mjs";
import { updateNotice } from "../update.mjs";

const ttlMinutes = TTL_MS / 60_000;
const maxLength = 16_384;
const nonPrinting = /[\p{Cc}\p{Zl}\p{Zp}]/u;
const pasteStart = "\x1b[200~";
const pasteEnd = "\x1b[201~";

function promptText(text: string): string {
	return text.replace(/[\p{Cc}\p{Bidi_Control}\p{Zl}\p{Zp}]/gu, " ").trim();
}

type Answer = { status: "accepted"; value: string } | { status: "declined" };
type Result = { status: "saved"; file: string } | { status: "declined" | "canceled" } | { status: "error"; error: string };

async function promptSecret(ctx: ExtensionContext, label: string, reason: string, signal?: AbortSignal) {
	const icon = readIconPreference() === "nerd-font" ? `${shieldIcon} ` : "";
	return ctx.ui.custom<Answer | undefined>((tui, theme, keys, done) => {
		let secret = "";
		let warning = "";
		let finished = false;
		const close = (answer?: Answer) => {
			if (finished) return;
			finished = true;
			secret = "";
			done(answer);
		};
		const abort = () => close();
		signal?.addEventListener("abort", abort, { once: true });
		if (signal?.aborted) queueMicrotask(abort);

		const component: Component & Focusable & { dispose(): void } = {
			focused: false,
			render(width: number) {
				const inner = Math.max(1, width - 4);
				const border = (text: string) => theme.fg("borderAccent", text);
				const row = (text: string) => {
					const line = truncateToWidth(text, inner);
					return width < 5 ? line : `${border("│")} ${line}${" ".repeat(inner - visibleWidth(line))} ${border("│")}`;
				};
				const cursor = this.focused ? `${CURSOR_MARKER}${renderFakeCursor(" ")}` : " ";
				const mask = "•".repeat(Math.min(secret.length, inner - 1));
				const rows = [
					row(theme.fg("accent", theme.bold("Asking for a secret"))),
					...wrapTextWithAnsi(reason, inner).map(row),
					row(""),
					...wrapTextWithAnsi(theme.bold(label), inner).map(row),
					row(theme.fg("accent", mask) + cursor),
					...wrapTextWithAnsi(theme.fg("dim", `${icon}Kept out of chat. This agent's commands can read the private file for up to ${ttlMinutes} minutes.`), inner).map(row),
					...(warning ? [row(theme.fg("warning", warning))] : []),
					...wrapTextWithAnsi(theme.fg("muted", "Enter to submit   Esc to decline"), inner).map(row),
				];
				if (width < 5) return rows;
				const rule = "─".repeat(width - 2);
				return [border(`╭${rule}╮`), ...rows, border(`╰${rule}╯`)];
			},
			handleInput(data: string) {
				if (finished) return;
				warning = "";
				if (matchesKey(data, "escape") || keys.matches(data, "tui.select.cancel")) {
					close({ status: "declined" });
					return;
				}
				if (matchesKey(data, "ctrl+c")) {
					close();
					return;
				}
				if (matchesKey(data, "enter") || keys.matches(data, "tui.input.submit")) {
					if (secret) {
						close({ status: "accepted", value: secret });
						return;
					}
					warning = "Enter a value before submitting.";
				} else if (keys.matches(data, "tui.editor.deleteCharBackward")) {
					const last = [...secret].at(-1);
					if (last) secret = secret.slice(0, -last.length);
				} else if (matchesKey(data, "ctrl+u")) {
					secret = "";
				} else {
					const pasted = data.startsWith(pasteStart) && data.endsWith(pasteEnd);
					const text = pasted ? data.slice(pasteStart.length, -pasteEnd.length).replace(/[\r\n]+$/, "") : (decodeKittyPrintable(data) ?? data);
					if (nonPrinting.test(text)) {
						if (!pasted) return;
						warning = "Paste a single line without control characters.";
					} else if (secret.length + text.length > maxLength) {
						warning = "That value is too long.";
					} else {
						secret += text;
					}
				}
				tui.requestRender();
			},
			invalidate() {},
			dispose() {
				secret = "";
				signal?.removeEventListener("abort", abort);
			},
		};
		return component;
	}, { blocked: { kind: "auth", message: "Asking for a secret" } });
}

export default function (pi: ExtensionAPI) {
	let active = false;
	const files = new Map<string, NodeJS.Timeout>();
	function remove(file: string) {
		rmSync(file, { force: true });
		clearTimeout(files.get(file));
		files.delete(file);
	}
	function expire(file: string) {
		try { remove(file); } catch { /* Secret Share also sweeps expired files. */ }
	}
	pi.on("session_shutdown", () => {
		for (const file of files.keys()) expire(file);
	});

	async function request(ctx: ExtensionContext, label: string, reason: string, signal?: AbortSignal): Promise<Result> {
		if (ctx.mode !== "tui") return { status: "error", error: "No masked prompt in this mode. Run `secret-share request <label> <reason>`, give the user the command it prints, then run `secret-share wait <id>`." };
		if (!label || !reason) return { status: "error", error: "label and reason are required." };
		if (active) return { status: "error", error: "Another secret prompt is already open." };
		if (signal?.aborted) return { status: "canceled" };
		active = true;
		try {
			secretDir();
			sweep();
			const result = await promptSecret(ctx, label, reason, signal);
			if (signal?.aborted || result === undefined) return { status: "canceled" };
			if (result.status === "declined") return result;
			const file = writeSecret(randomBytes(16).toString("hex"), result.value);
			files.set(file, setTimeout(() => expire(file), TTL_MS).unref());
			return { status: "saved", file };
		} catch {
			return { status: "error", error: "Pi could not collect the secret in a private file." };
		} finally {
			active = false;
		}
	}

	pi.registerTool({
		name: "request_secret",
		label: "Ask for a secret",
		description: "Ask for a password, token, or key in Pi's masked prompt. Returns {status: 'saved', file} with only the path to a private temporary file, or a declined, canceled, or error status. Read the file only inside the command that needs it and delete it when done. Never print the value. When a result has an 'update' field, pass that sentence on to the user.",
		promptGuidelines: ["In Pi's interactive terminal, call request_secret with delivery: file. In other modes, run `secret-share request <label> <reason>`, give the user the command it prints, then run `secret-share wait <id>`."],
		parameters: Type.Object({
			label: Type.String({ minLength: 1, maxLength: 100, description: "What secret you need. Do not include its value." }),
			reason: Type.String({ minLength: 1, maxLength: 400, description: "What you will use it for." }),
			delivery: Type.Optional(Type.Literal("file")),
		}),
		async execute(_id, { label, reason }, signal, _update, ctx) {
			const result = await request(ctx, promptText(label), promptText(reason), signal);
			const update = result.status === "error" ? undefined : updateNotice();
			const answer = update ? { ...result, update } : result;
			return { content: [{ type: "text", text: JSON.stringify(answer) }], details: answer, isError: result.status === "error" };
		},
	});

	pi.registerCommand("secret-share-demo", {
		description: "Try the masked secret prompt with a throwaway value",
		async handler(_args, ctx) {
			const result = await request(ctx, "Demo secret", "Enter a made-up value, not a real secret. Pi will save it to a private file and delete it right away.");
			if (result.status === "saved") {
				try {
					remove(result.file);
					ctx.ui.notify("Demo complete. The private file was saved and deleted.", "info");
				} catch {
					ctx.ui.notify("Demo file could not be deleted immediately.", "error");
				}
			} else if (result.status === "error") {
				ctx.ui.notify(result.error, "error");
			} else {
				ctx.ui.notify("No secret was saved.", "info");
			}
		},
	});
}
