#!/usr/bin/env node

import { startGatewayServer } from "./server.js";

const portValue = process.env.PORT;
const port = portValue ? Number(portValue) : 3000;

if (!Number.isInteger(port) || port <= 0) {
	throw new Error(`Invalid PORT value: ${portValue}`);
}

const server = await startGatewayServer({ port });

process.on("SIGINT", () => {
	server.server.close(() => process.exit(0));
});

process.on("SIGTERM", () => {
	server.server.close(() => process.exit(0));
});
