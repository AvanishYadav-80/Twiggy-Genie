import "dotenv/config";
import express from "express";
import cors from "cors";
import path from "node:path";
import fs from "node:fs";
import { seedDatabase } from "./db/seed.js";
import { createCommerceRouter } from "./commerce/routes.js";
import { handleMcpHttpRequest } from "./mcp/server.js";
import { requireAuth, type AuthedRequest } from "./auth/auth.js";
import { clearChatHistory, loadChatHistory, runGenieTurn } from "./agent/genie.js";
import { resumePendingOrders } from "./commerce/simulator.js";
import { resolveLlmProvider } from "./agent/llm.js";

export function createApp() {
  seedDatabase();
  resumePendingOrders();

  const app = express();
  app.use(cors({ origin: true, credentials: true }));
  app.use(express.json({ limit: "2mb" }));

  // ==========================================
  // REQUIRED CONTRACT: Remote MCP Server (Streamable HTTP) at /mcp
  // ==========================================
  app.all("/mcp", (req, res) => {
    void handleMcpHttpRequest(req, res);
  });

  // ==========================================
  // Commerce API + /api/eval/token + Auth + SSE + Group Orders
  // ==========================================
  app.use("/api", createCommerceRouter());

  // ==========================================
  // Genie Agent Chat API (Streaming SSE & history)
  // ==========================================
  app.get("/api/chat/history", requireAuth, (req: AuthedRequest, res) => {
    res.json({
      messages: loadChatHistory(req.user!.id, 50),
      llm_configured: resolveLlmProvider() !== null,
      provider: resolveLlmProvider()?.provider ?? null,
      model: resolveLlmProvider()?.model ?? null,
    });
  });

  app.delete("/api/chat/history", requireAuth, (req: AuthedRequest, res) => {
    clearChatHistory(req.user!.id);
    res.json({ ok: true });
  });

  app.post("/api/chat/stream", requireAuth, async (req: AuthedRequest, res) => {
    const message = String(req.body?.message ?? "").trim();
    if (!message) {
      res.status(400).json({ error: "INVALID_INPUT", message: "Message is required." });
      return;
    }

    res.setHeader("Content-Type", "text/event-stream");
    res.setHeader("Cache-Control", "no-cache");
    res.setHeader("Connection", "keep-alive");
    res.flushHeaders?.();

    const writeEvent = (event: string, data: unknown) => {
      if (!res.writableEnded) {
        res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
      }
    };

    try {
      await runGenieTurn(req.user!, message, {
        persist: true,
        onEvent: (evt) => writeEvent(evt.type, evt.data),
      });
    } catch (err) {
      console.error("Genie chat error:", err);
      writeEvent("error", {
        message: err instanceof Error ? err.message : "Genie encountered an error.",
      });
    } finally {
      if (!res.writableEnded) res.end();
    }
  });

  app.post("/api/chat", requireAuth, async (req: AuthedRequest, res) => {
    const message = String(req.body?.message ?? "").trim();
    if (!message) {
      res.status(400).json({ error: "INVALID_INPUT", message: "Message is required." });
      return;
    }
    try {
      const result = await runGenieTurn(req.user!, message, { persist: true });
      res.json(result);
    } catch (err) {
      console.error("Genie chat error:", err);
      res.status(500).json({
        error: "AGENT_ERROR",
        message: err instanceof Error ? err.message : "Genie encountered an error.",
      });
    }
  });

  // ==========================================
  // Serve Built Genie Web App (SPA)
  // ==========================================
  const webDist = path.resolve(process.cwd(), "web/dist");
  if (fs.existsSync(webDist)) {
    app.use(express.static(webDist));
    app.get(/^(?!\/api|\/mcp).*/, (_req, res) => {
      res.sendFile(path.join(webDist, "index.html"));
    });
  } else {
    app.get("/", (_req, res) => {
      res.json({
        service: "Twiggy Genie API & MCP Server",
        mcp_endpoint: "/mcp",
        eval_token_endpoint: "POST /api/eval/token",
        health: "/api/health",
        note: "Build web/ with `npm run build` to serve the Genie web UI.",
      });
    });
  }

  return app;
}

const isMain = process.argv[1] && (process.argv[1].endsWith("server.ts") || process.argv[1].endsWith("server.js"));
if (isMain) {
  const port = Number(process.env.PORT || 3000);
  const app = createApp();
  const server = app.listen(port, () => {
    const llm = resolveLlmProvider();
    console.log(`Twiggy Genie server running at http://localhost:${port}`);
    console.log(`  MCP Streamable HTTP endpoint: http://localhost:${port}/mcp`);
    console.log(`  Eval Token endpoint:          POST http://localhost:${port}/api/eval/token`);
    console.log(`  Genie LLM provider:           ${llm ? `${llm.provider} (${llm.model})` : "NOT CONFIGURED"}`);
  });
  server.on("error", (err: NodeJS.ErrnoException) => {
    if (err.code === "EADDRINUSE") {
      console.error(`Port ${port} is already in use. Stop the existing server or set PORT=<other>.`);
      process.exit(1);
    }
    console.error("Server error:", err);
    process.exit(1);
  });
}
