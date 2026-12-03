import express from "express";
import path from "node:path";
import { PORT } from "../config";
import { copilot } from "./copilot/router";
const app = express();
app.disable("x-powered-by");
app.use(express.json({ limit: "4kb" }));
app.use("/copilot-api", copilot);
const assets = path.resolve(process.cwd(), "../frontend-app/dist");
app.use(express.static(assets));
app.get(["/", "/copilot"], (_, res) =>
  res.sendFile(path.join(assets, "index.html")),
);
app.listen(PORT);
