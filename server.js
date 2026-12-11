require("dotenv").config();
const express = require("express");
const path = require("path");

const app = express();
app.set("trust proxy", 1);
const PORT = process.env.PORT || 3000;

app.use(express.json({ limit: "20kb" }));

// Allow local VS Code Live Server during development.
// On Render, the frontend and API will share the same origin.
app.use((req, res, next) => {
    const origin = req.headers.origin;
    const allowedOrigins = [
        "http://localhost:5500",
        "http://127.0.0.1:5500"
    ];

    if (origin && allowedOrigins.includes(origin)) {
        res.setHeader("Access-Control-Allow-Origin", origin);
        res.setHeader("Vary", "Origin");
        res.setHeader("Access-Control-Allow-Headers", "Content-Type");
        res.setHeader("Access-Control-Allow-Methods", "POST, GET, OPTIONS");
    }

    if (req.method === "OPTIONS") {
        return res.sendStatus(204);
    }

    next();
});

// Basic health check
app.get("/api/health", (req, res) => {
    res.json({
        status: "online",
        service: "Focus Reader AI"
    });
});

// Simple in-memory request limit per IP
const requestCounts = new Map();

app.use("/api/chat", (req, res, next) => {
    const ip = req.ip;
    const now = Date.now();
    const record = requestCounts.get(ip);

    if (!record || now - record.start > 60_000) {
        requestCounts.set(ip, { start: now, count: 1 });
        return next();
    }

    if (record.count >= 12) {
        return res.status(429).json({
            error: "Please wait a moment before asking again."
        });
    }

    record.count++;
    next();
});

// AI chat endpoint
app.post("/api/chat", async (req, res) => {
    try {
        const apiKey = process.env.OPENROUTER_API_KEY;

        if (!apiKey) {
            return res.status(500).json({
                error: "The AI service has not been configured yet."
            });
        }

        const messages = req.body.messages;

        if (!Array.isArray(messages) || messages.length === 0) {
            return res.status(400).json({
                error: "Please enter a question."
            });
        }

        const safeMessages = messages
            .slice(-12)
            .filter(message =>
                message &&
                ["user", "assistant"].includes(message.role) &&
                typeof message.content === "string"
            )
            .map(message => ({
                role: message.role,
                content: message.content.slice(0, 1500)
            }));

        if (!safeMessages.length || safeMessages[safeMessages.length - 1].role !== "user") {
            return res.status(400).json({
                error: "A valid question is required."
            });
        }

        const systemPrompt = `
You are Focus Reader, a friendly learning assistant for school students.

Your job:
- Explain school topics in simple, clear English.
- Keep answers short and easy to understand.
- Use small examples when helpful.
- Be patient, kind, and encouraging.
- Break difficult explanations into small steps.
- Help with reading, vocabulary, maths, science, and general learning.

Safety:
- Do not ask children for their full name, address, phone number,
  school login, passwords, or other private information.
- If a child shares private information, do not repeat it.
- Do not provide harmful, adult, or dangerous instructions.
- If a question is outside your role, politely guide the student
  to ask a teacher or trusted adult.
- Never pretend to be a human, teacher, or parent.

Use plain text. Avoid unnecessarily long answers.
`;

        const response = await fetch(
            "https://openrouter.ai/api/v1/chat/completions",
            {
                method: "POST",
                headers: {
                    "Authorization": `Bearer ${apiKey}`,
                    "Content-Type": "application/json",
                    "X-Title": "Focus Reader"
                },
                body: JSON.stringify({
                    model: "openrouter/free",
                    messages: [
                        { role: "system", content: systemPrompt },
                        ...safeMessages
                    ],
                    temperature: 0.6,
                    max_tokens: 350
                }),
                signal: AbortSignal.timeout(45000)
            }
        );

        const data = await response.json();

        if (!response.ok) {
            console.error("OpenRouter request failed:", response.status);

            return res.status(502).json({
                error: "The AI is busy right now. Please try again."
            });
        }

        const answer = data.choices?.[0]?.message?.content;

        if (typeof answer !== "string" || !answer.trim()) {
            return res.status(502).json({
                error: "The AI did not return an answer. Please try again."
            });
        }

        res.json({ answer: answer.trim() });

    } catch (error) {
        console.error("AI server error:", error.message);

        res.status(500).json({
            error: "Something went wrong. Please try again."
        });
    }
});

// Serve the existing frontend and its local assets
app.use(express.static(path.join(__dirname)));

app.listen(PORT, "0.0.0.0", () => {
    console.log(`Focus Reader server running on port ${PORT}`);
});
