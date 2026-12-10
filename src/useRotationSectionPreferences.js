import { useEffect, useState } from "react";
import { useAuth } from "./auth/useAuth.js";
import { supabase } from "./supabaseClient.js";
import { readLocalStorage, writeLocalStorage } from "./storage.js";
import { readRotationPreferences, rotationPreferenceKey } from "./rotationPatterns.js";
let saveQueue = Promise.resolve();
export function useRotationSectionPreferences() {
  const { user } = useAuth();
  const key = rotationPreferenceKey(user?.id);
  const [, refresh] = useState(0);
  const [error, setError] = useState("");
  useEffect(() => {
    const listener = event => { if (event.key === key) refresh(value => value + 1); };
    window.addEventListener("storage", listener);
    return () => window.removeEventListener("storage", listener);
  }, [key]);
  let local;
  try { local = JSON.parse(readLocalStorage(key) || "null"); } catch { local = null; }
  const remote = user?.user_metadata?.rotation_section_preferences;
  const latest = Number(remote?.updatedAt || 0) > Number(local?.updatedAt || 0) ? remote : local || remote;
  const preferences = readRotationPreferences(latest);
  const toggle = section => {
    const next = { ...preferences, [section]: !preferences[section], updatedAt: Date.now() };
    writeLocalStorage(key, JSON.stringify(next));
    refresh(value => value + 1);
    setError("");
    if (!user?.id || !supabase) return;
    const ownerId = user.id;
    saveQueue = saveQueue.catch(() => {}).then(async () => {
      const { data } = await supabase.auth.getSession();
      if (data.session?.user?.id !== ownerId) return;
      const result = await supabase.auth.updateUser({ data: { rotation_section_preferences: next } });
      if (result.error) setError("Table preference saved in this browser; account sync is unavailable.");
    }).catch(() => setError("Table preference saved in this browser; account sync is unavailable."));
  };
  return [preferences, toggle, error];
}
