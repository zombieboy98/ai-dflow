import { appendFile, readFile } from "node:fs/promises";
import { stripVTControlCharacters } from "node:util";
import { setting } from "../developer/github.ts";

const log = await readFile(setting("DELIVERY_FAILURE_LOG"), "utf8");
const tail = stripVTControlCharacters(log).trim().slice(-3000);
await appendFile(
  setting("GITHUB_OUTPUT"),
  `diagnostic=${JSON.stringify(tail)}\n`,
);
