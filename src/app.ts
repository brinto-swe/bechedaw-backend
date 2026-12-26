import type { IncomingMessage, ServerResponse } from "node:http";
import { initializeApp } from "./initialize.js";

export { createApp } from "./create-app.js";

let initialization: ReturnType<typeof initializeApp> | undefined;

export default async function handler(req: IncomingMessage, res: ServerResponse) {
  initialization ??= initializeApp().catch((error) => {
    initialization = undefined;
    console.error("Application initialization failed.");
    throw error;
  });
  const instance = await initialization.catch(() => null);
  if (!instance) {
    res.writeHead(503, { "Content-Type": "application/json", "Cache-Control": "no-store" });
    res.end(JSON.stringify({ message: "Service unavailable" }));
    return;
  }
  instance.app(req, res);
}
