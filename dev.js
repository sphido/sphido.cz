#!/usr/bin/env node

import { spawn } from "node:child_process";
import { serve } from "@sphido/dev";

// A build that hangs (a stalled fetch in index.js) would block every later rebuild
const BUILD_TIMEOUT = 60_000;
const isWindows = process.platform === "win32";

let running;

// Kill the build with everything it started: pnpm, index.js and the Tailwind CLI
function kill(child) {
	if (isWindows) {
		spawn("taskkill", ["/pid", String(child.pid), "/t", "/f"], { stdio: "ignore" });
		return;
	}
	try {
		process.kill(-child.pid, "SIGKILL");
	} catch {
		// the build has already exited
	}
}

// The build is two steps, pages through index.js and CSS through the Tailwind CLI
function build() {
	return new Promise((resolve, reject) => {
		// The shell lets Windows find pnpm.cmd. Elsewhere the build leads its own
		// process group, so kill() reaches the processes pnpm starts too.
		const child = spawn("pnpm run build", { shell: true, stdio: "inherit", detached: !isWindows });
		running = child;
		let timedOut = false;
		const timer = setTimeout(() => {
			timedOut = true;
			kill(child);
		}, BUILD_TIMEOUT);
		const settle = (error) => {
			clearTimeout(timer);
			running = undefined;
			error ? reject(error) : resolve();
		};
		child.once("error", settle);
		child.once("exit", (code) => {
			if (timedOut) {
				settle(new Error(`build did not finish in ${BUILD_TIMEOUT / 1000} s and was killed`));
			} else {
				settle(code === 0 ? undefined : new Error(`build exited with code ${code}`));
			}
		});
	});
}

// Outside the terminal's process group the build misses Ctrl+C and hangups, so stop it here
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) {
	process.once(signal, () => {
		if (running) {
			kill(running);
		}
		process.kill(process.pid, signal);
	});
}

await serve({
	watch: ["content", "src", "static"],
	output: "public",
	build,
});
