import express from "express";
import { initializeApp } from "./initialize.js";

export { createApp } from "./create-app.js";

const app = express();
let initialization: ReturnType<typeof initializeApp> | undefined;

app.use(async (req, res) => {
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
});

export default app;
