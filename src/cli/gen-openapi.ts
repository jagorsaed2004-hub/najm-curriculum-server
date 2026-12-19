import fs from "node:fs";
import { generateOpenApiYaml } from "../api/openapi.js";

const yaml = generateOpenApiYaml();
fs.writeFileSync("openapi.yaml", yaml);
console.log("wrote openapi.yaml");
