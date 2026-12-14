import { defaults } from "./preferences.js";

const status = document.querySelector("#status");
const preview = document.querySelector(".bookmark-preview");

function applySetting(key, value) {
  if (key === "theme") document.body.dataset.theme = value;
  if (key === "size") preview.dataset.size = value;
  const part = preview.querySelector(`[data-preview="${key}"]`);
  if (part) {
    part.hidden = !value;
    const detail = preview.querySelector(".result-detail");
    detail.hidden = !detail.querySelector(":scope > :not([hidden])");
  }
}

async function load() {
  const settings = await chrome.storage.local.get(defaults);
  for (const key of Object.keys(settings)) {
    const controls = document.querySelectorAll(`input[name="${key}"], #${key}`);
    applySetting(key, settings[key]);
    for (const control of controls) {
      control.checked = control.type === "radio" ? control.value === settings[key] : settings[key];
      control.addEventListener("change", async () => {
        const value = control.type === "radio" ? control.value : control.checked;
        applySetting(key, value);
        try {
          await chrome.storage.local.set({ [key]: value });
          status.textContent = "";
        } catch {
          status.textContent = "Couldn’t save that setting. Try again.";
        }
      });
    }
  }
  await loadShortcuts();
}

async function loadShortcuts() {
  const commands = await chrome.commands.getAll();
  const shortcuts = document.querySelector("#shortcuts");
  shortcuts.replaceChildren();
  for (const { name, description, shortcut } of commands) {
    if (name !== "search-bookmarks") continue;
    const row = document.createElement("div");
    row.className = "preference";
    const label = document.createElement("dt");
    label.textContent = description;
    const binding = document.createElement("dd");
    if (shortcut) {
      const key = document.createElement("kbd");
      key.textContent = shortcut;
      binding.append(key);
    } else binding.textContent = "Unassigned";
    row.append(label, binding);
    shortcuts.append(row);
  }
}

window.addEventListener("focus", () => void loadShortcuts().catch(() => {}));

document.querySelector("#edit").addEventListener("click", async () => {
  try { await chrome.tabs.create({ url: "chrome://extensions/shortcuts" }); }
  catch { status.textContent = "Open chrome://extensions/shortcuts to edit your shortcuts."; }
});
void load().catch(() => { status.textContent = "Couldn’t load BookMark Launcher settings. Reload to try again."; });

