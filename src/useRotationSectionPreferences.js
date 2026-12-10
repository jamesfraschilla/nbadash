import { useEffect, useMemo, useSyncExternalStore } from "react";
import { useAuth } from "./auth/useAuth.js";
import { supabase } from "./supabaseClient.js";
import { readLocalStorage, writeLocalStorage } from "./storage.js";
import { rotationPreferenceKey } from "./rotationPatterns.js";
import { createPreferenceSync } from "./rotationPreferenceSync.js";
const controllers = new Map();
function getController(user) {
  const userId = user?.id || "";
  const key = `rotations:user-sections:v2:${userId || "guest"}`;
  if (controllers.has(key)) return controllers.get(key);
  const listeners = new Set();
  let legacy;
  try { legacy = JSON.parse(readLocalStorage(rotationPreferenceKey(userId)) || "null"); } catch { /* Use account legacy preferences. */ }
  const remote = user?.user_metadata?.rotation_section_preferences;
  const initial = Number(remote?.updatedAt || 0) > Number(legacy?.updatedAt || 0) ? remote : legacy || remote || {};
  const controller = createPreferenceSync({
    userId, initial,
    read: () => readLocalStorage(key), write: value => writeLocalStorage(key, value),
    notify: () => listeners.forEach(listener => listener()),
    load: async ownerId => {
      if (!supabase) throw new Error("Account storage unavailable");
      const { data, error } = await supabase.schema("public").from("rotation_section_preferences").select("section,collapsed,revision").eq("user_id", ownerId);
      if (error) throw error;
      return data || [];
    },
    save: async (ownerId, section, action) => {
      const { data, error } = await supabase.schema("public").rpc("save_rotation_section_preference", {
        p_user_id: ownerId, p_section: section, p_collapsed: action.collapsed,
        p_base_revision: action.baseRevision, p_operation_id: action.operationId,
      });
      if (error) throw error;
      return data;
    },
  });
  controller.subscribe = listener => { listeners.add(listener); return () => listeners.delete(listener); };
  controller.storageKey = key;
  controllers.set(key, controller);
  return controller;
}
export function useRotationSectionPreferences() {
  const { user } = useAuth();
  // The controller is scoped to an immutable account ID. RPC checks that same
  // ID against auth.uid(), even if sign-out occurs while a request is in flight.
  const controller = useMemo(() => getController(user), [user]);
  const state = useSyncExternalStore(controller.subscribe, controller.getSnapshot, controller.getSnapshot);
  useEffect(() => {
    const sync = () => { void controller.sync(); };
    const storage = event => { if (event.key === controller.storageKey) { controller.reload(); sync(); } };
    const focus = () => { if (document.visibilityState === "visible") sync(); };
    sync();
    const timer = window.setInterval(sync, 30_000);
    window.addEventListener("online", sync);
    window.addEventListener("focus", sync);
    document.addEventListener("visibilitychange", focus);
    window.addEventListener("storage", storage);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("online", sync); window.removeEventListener("focus", sync);
      document.removeEventListener("visibilitychange", focus); window.removeEventListener("storage", storage);
    };
  }, [controller]);
  return [state, controller.toggle, state.error];
}
