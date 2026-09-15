import express from "express";
import cors from "cors";
import helmet from "helmet";
import morgan from "morgan";
import dotenv from "dotenv";

// Load Environment Variables FIRST before importing anything else
dotenv.config();

// Import Middleware
import { errorHandler } from "./middleware/errorHandler";
import { defaultRateLimiter } from "./middleware/rateLimiter";

// Import Routes
import analyzeRoutes from "./routes/analyze";
import complaintRoutes from "./routes/complaint";
import phoneRoutes from "./routes/phone";
import reportsRoutes from "./routes/reports";
import feedbackRoutes from "./routes/feedback";
import statisticsRoutes from "./routes/statistics";
import familyRoutes from "./routes/family";
import testAuriginRoutes from "./routes/testAurigin";
import authRoutes from "./routes/auth";

const app = express();
const PORT = process.env.PORT || 3001;

// 1. Security & Logging Middleware
app.use(helmet());
app.use(cors({
  origin: (origin, callback) => {
    if (!origin) return callback(null, true);
    const frontendEnv = process.env.FRONTEND_URL;
    if (!frontendEnv || frontendEnv === "*") return callback(null, true);
    const allowed = frontendEnv.split(",").map((s) => s.trim());
    if (allowed.includes(origin) || origin.endsWith(".vercel.app") || origin.includes("localhost")) {
      return callback(null, true);
    }
    return callback(null, true);
  },
  credentials: true,
}));
app.use(morgan("dev"));
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// 2. Rate Limiting (Global)
app.use(defaultRateLimiter);

// 3. Health Check
app.get("/health", (_req, res) => {
  res.json({ status: "ok", timestamp: new Date().toISOString() });
});

// 4. Feature Routes
app.use("/api/analyze", analyzeRoutes);
app.use("/api/auth", authRoutes);
app.use("/api/complaints", complaintRoutes);
app.use("/api/phone", phoneRoutes);
app.use("/api/reports", reportsRoutes);
app.use("/api/feedback", feedbackRoutes);
app.use("/api/statistics", statisticsRoutes);
app.use("/api/family", familyRoutes);
app.use("/api/test-aurigin", testAuriginRoutes);

// 5. Error Handling (Must be last)
app.use(errorHandler);

// Start Server
const server = app.listen(PORT, () => {
  console.log(`
  🛡️  VoiceGuard API is running!
  🚀 Port: ${PORT}
  🌍 Frontend URL: ${process.env.FRONTEND_URL || "http://localhost:8080"}
  `);
});

// Graceful shutdown — ensures port 3001 is freed when nodemon restarts
function shutdown() {
  server.close(() => {
    console.log("[Server] Gracefully shut down.");
    process.exit(0);
  });
}
process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
