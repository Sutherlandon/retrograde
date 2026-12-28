// deploy/server_build.ts
// The server build, with the one thing React Router fixes at build time and a
// self-hosted instance only knows at startup: the address people open it at.
//
// React Router refuses a form whose Origin differs from the request's. Behind an
// HTTPS proxy it always does: the browser says https, and the proxy hands the
// server plain http. So the instance's own address is allowed by name.
// react-router-serve serves this module; Vercel serves the build itself.
// @ts-ignore: made by "npm run build", so it may not exist when types are checked
import * as build from "../build/server/index.js";

// @ts-ignore: as above
export * from "../build/server/index.js";
export const allowedActionOrigins: string[] = build.entry.module.actionOrigins;
