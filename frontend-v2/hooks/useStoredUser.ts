"use client";

import { useSyncExternalStore } from "react";
import { getStoredUser, type AiUser } from "@/lib/aiAuth";

// getStoredUser() JSON.parses on every call, returning a new object each
// time — fine for a one-off read, but useSyncExternalStore requires its
// snapshot function to return a referentially stable value when the
// underlying data hasn't changed, or it re-renders forever ("The result of
// getSnapshot should be cached to avoid an infinite loop"). Cache by the
// raw string so repeated calls between actual localStorage writes return
// the same object.
let cachedRaw: string | null | undefined;
let cachedUser: AiUser | null = null;

function getSnapshot(): AiUser | null {
  const raw = localStorage.getItem("userData");
  if (raw === cachedRaw) return cachedUser;
  cachedRaw = raw;
  cachedUser = getStoredUser();
  return cachedUser;
}

function getServerSnapshot(): AiUser | null {
  return null;
}

// No subscription source — the stored user only changes via a fresh login,
// which navigates away from every page currently mounted.
const subscribeNever = () => () => {};

/** Hydration-safe read of the logged-in user from localStorage. */
export function useStoredUser(): AiUser | null {
  return useSyncExternalStore(subscribeNever, getSnapshot, getServerSnapshot);
}
