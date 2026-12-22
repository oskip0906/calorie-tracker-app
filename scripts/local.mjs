import { startDemo } from "./demo.mjs";

const port = Number(process.env.PORT ?? 3000);
if (!Number.isInteger(port) || port < 1 || port > 65535) throw Error("Invalid port.");
const { origin } = await startDemo({ port });
console.log("Calorie Tracker demo running at " + origin);
console.log("Use synthetic data only. All demo data disappears on exit.");
