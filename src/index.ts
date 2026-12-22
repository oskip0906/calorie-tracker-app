import express from "express";
import { installRoutes } from "./server/app.js";
import { settings } from "./server/config.js";

const app = express();
installRoutes(app, () => settings(process.env));
export default app;
