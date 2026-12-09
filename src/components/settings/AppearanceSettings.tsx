import { bind, setEnabled, setVolume, unlock } from "cuelume";
import { useState } from "react";

const THEME_KEY = "oficina.theme";
const SOUND_KEY = "oficina.interaction-sounds";
type Theme = "system" | "light" | "dark";

function readTheme(): Theme {
  const value = localStorage.getItem(THEME_KEY);
  return value === "light" || value === "dark" ? value : "system";
}

function applyTheme(theme: Theme, prefersDark: boolean) {
  document.documentElement.dataset.theme =
    theme === "system" ? (prefersDark ? "dark" : "light") : theme;
}

export function initializePreferences() {
  const systemTheme = window.matchMedia?.("(prefers-color-scheme: dark)");
  function syncTheme() {
    applyTheme(readTheme(), systemTheme?.matches ?? false);
  }
  syncTheme();
  systemTheme?.addEventListener?.("change", syncTheme);
  setEnabled(localStorage.getItem(SOUND_KEY) !== "off");
  setVolume(0.35);
  const unbind = bind();
  return () => {
    unbind();
    systemTheme?.removeEventListener?.("change", syncTheme);
    delete document.documentElement.dataset.theme;
  };
}

export function AppearanceSettings() {
  const [theme, setTheme] = useState(readTheme);
  const [sound, setSound] = useState(() => localStorage.getItem(SOUND_KEY) !== "off");
  const [audioAvailable, setAudioAvailable] = useState(true);

  return (
    <div className="space-y-5">
      <label className="flex max-w-xs flex-col gap-1.5 text-sm font-medium text-slate-700">
        Tema
        <select
          value={theme}
          data-cuelume-select=""
          onChange={(event) => {
            const nextTheme = event.target.value as Theme;
            setTheme(nextTheme);
            localStorage.setItem(THEME_KEY, nextTheme);
            applyTheme(
              nextTheme,
              window.matchMedia?.("(prefers-color-scheme: dark)").matches ?? false,
            );
          }}
          className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-slate-900"
        >
          <option value="system">Usar tema do sistema</option>
          <option value="light">Claro</option>
          <option value="dark">Escuro</option>
        </select>
      </label>
      <label className="flex cursor-pointer items-center gap-2 text-sm font-medium text-slate-700">
        <input
          type="checkbox"
          checked={sound}
          onChange={(event) => {
            const enabled = event.target.checked;
            setSound(enabled);
            localStorage.setItem(SOUND_KEY, enabled ? "on" : "off");
            setEnabled(enabled);
            if (enabled) void unlock().then(setAudioAvailable);
          }}
          className="h-4 w-4 accent-blue-600"
        />
        Sons da interface
      </label>
      {sound && !audioAvailable ? (
        <p role="status" className="text-xs text-slate-600">
          O áudio não está disponível nesta janela.
        </p>
      ) : null}
    </div>
  );
}
