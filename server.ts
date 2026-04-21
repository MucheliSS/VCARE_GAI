import express from "express";
import { createServer as createViteServer } from "vite";
import path from "path";
import fs from "fs/promises";
import dotenv from "dotenv";

dotenv.config();

const PORT = 3000;
const LOGS_FILE = path.join(process.cwd(), 'audit_logs.json');
const CASES_FILE = path.join(process.cwd(), 'data', 'cases.json');
const CORPUS_FILE = path.join(process.cwd(), 'data', 'corpus.json');

async function ensureFile(filePath: string, defaultData: any) {
  try {
    await fs.access(filePath);
  } catch {
    await fs.mkdir(path.dirname(filePath), { recursive: true });
    await fs.writeFile(filePath, JSON.stringify(defaultData, null, 2));
  }
}

async function addLog(entry: any) {
  try {
    let data = [];
    try {
      data = JSON.parse(await fs.readFile(LOGS_FILE, 'utf-8'));
    } catch(e) {} // Initial empty file is fine
    
    entry.timestamp = new Date().toISOString();
    data.push(entry);
    await fs.writeFile(LOGS_FILE, JSON.stringify(data, null, 2));
  } catch (err) {
    console.error("Error writing log:", err);
  }
}

async function startServer() {
  await ensureFile(LOGS_FILE, []);
  
  const app = express();
  app.use(express.json());

  // Log endpoints
  app.post("/api/log", async (req, res) => {
    await addLog(req.body);
    res.json({ success: true });
  });

  // Export De-ID logs
  app.get("/api/export", async (req, res) => {
    try {
      const data = await fs.readFile(LOGS_FILE, 'utf-8');
      res.setHeader('Content-disposition', 'attachment; filename=prototype_audit_logs.json');
      res.setHeader('Content-type', 'application/json');
      res.send(data);
      await addLog({ event: "logs_exported_safely" });
    } catch (err) {
      res.status(500).json({ error: "Failed to read logs." });
    }
  });

  // Data endpoints
  app.get("/api/cases", async (req, res) => {
    try {
      const data = await fs.readFile(CASES_FILE, 'utf-8');
      res.json(JSON.parse(data));
    } catch (err) {
      res.status(500).json({ error: "Failed to load cases" });
    }
  });

  // Prompt build / Retrieval Orchestration (Hybrid Architecture)
  app.post("/api/build_prompt", async (req, res) => {
    try {
      const { userInput, caseId, nodeId, tags } = req.body;
      
      // Load corpus for grounded retrieval
      const corpusData = await fs.readFile(CORPUS_FILE, 'utf-8');
      const corpus = JSON.parse(corpusData);
      
      // Lightweight exact-tag-match retrieval (simulated Vector Search for Prototype)
      let retrievedDocs = corpus.filter((c: any) => 
        c.tags.some((tag: string) => tags.includes(tag))
      );

      // Deterministic fallback if retrieval is completely empty
      if (retrievedDocs.length === 0) {
        retrievedDocs = [{
          id: "sys-fallback-00",
          title: "System Fallback Evidence",
          content: "No strictly mapped guidelines found. Apply general principles of safe practice, patient stability, and conservative management."
        }];
      }

      // Build context chunk
      const guidelinesContext = retrievedDocs.map((doc: any) => `[${doc.id}]: ${doc.content}`).join("\n\n");

      const prompt = `System: You are an expert clinical educator evaluating a learner in a simulated environment. Review the learner's reasoning for this step of a clinical case.\n\n` + 
                     `REQUIRED DIRECTIVES:\n` +
                     `- You MUST NOT give away the final diagnosis or precise next answers immediately.\n` + 
                     `- Use Socratic questioning to guide their logic based on their stated thoughts.\n` +
                     `- Base your feedback strictly on the provided Evidence Grounding below. Do not contradict it.\n\n` +
                     `Evidence Grounding from Local Guidelines:\n` +
                     `${guidelinesContext}\n\n` +
                     `Learner Input:\n"${userInput}"\n\n` +
                     `Feedback (Respond in direct conversational tone to the learner):`;
      
      const responsePayload = {
        prompt,
        retrievedCitations: retrievedDocs.map((doc: any) => ({ 
          id: doc.id, 
          title: doc.title, 
          content: doc.content 
        })),
        wasFallback: retrievedDocs[0].id === 'sys-fallback-00'
      };
      
      res.json(responsePayload);
    } catch (err: any) {
      console.error("Error in build_prompt orchestration:", err);
      res.status(500).json({ error: "Failed to build prompt" });
    }
  });

  // Vite middleware for development
  if (process.env.NODE_ENV !== "production") {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*all', (req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`Server running on http://localhost:${PORT}`);
  });
}

startServer();
