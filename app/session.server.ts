import { createCookieSessionStorage } from "react-router";
import { sessionCookieSecure, sessionSecret } from "~/server/db_config";

export const sessionStorage = createCookieSessionStorage({
  cookie: {
    name: "__session",
    httpOnly: true,
    sameSite: "lax",
    secure: sessionCookieSecure,
    secrets: [sessionSecret],
    path: "/",
    maxAge: 60 * 60 * 24 * 30, // 30 days
  },
});

export const {
  getSession,
  commitSession,
  destroySession,
} = sessionStorage;
