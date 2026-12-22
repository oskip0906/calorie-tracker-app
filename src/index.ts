import { createApp } from "./server/app.js";
import { settings } from "./server/config.js";

const app = createApp(settings(process.env));
export default app;
