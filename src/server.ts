import { createServer } from "node:http";
import { initializeApp } from "./initialize.js";

async function start() {
  const { app, port, close } = await initializeApp();
  const server = createServer(app);
  let stopping = false;

  async function shutdown() {
    if (stopping) return;
    stopping = true;
    if (server.listening) {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
    try {
      await close();
    } catch {
      console.error("MongoDB client shutdown failed.");
      process.exitCode = 1;
    }
  }

  process.once("SIGINT", shutdown);
  process.once("SIGTERM", shutdown);
  server.on("error", () => {
    console.error("HTTP server failed to start.");
    process.exitCode = 1;
    void shutdown();
  });
  server.listen(port, () => {
    console.log(`MongoDB ping succeeded. Server listening on port ${port}`);
  });
}

start().catch((error: unknown) => {
  console.error(error instanceof Error && error.message.startsWith("Invalid environment variable")
    ? error.message
    : "Server startup failed.");
  process.exitCode = 1;
});
