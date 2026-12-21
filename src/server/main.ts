import { app } from "./app.js";
import { host, port } from "../shared/local.js";

app.listen(port, host, (error) => {
  if (error) {
    console.error("Could not start the local server.");
    process.exitCode = 1;
    return;
  }
  console.log(`Calorie Tracker running at http://${host}:${port}`);
});
