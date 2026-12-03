const DEFAULTS = {
  enabled: true,
  minCount: 2
};

const enabled = document.getElementById("enabled");
const minCount = document.getElementById("minCount");

chrome.storage.local.get(DEFAULTS, (stored) => {
  enabled.checked = stored.enabled !== false;
  minCount.value = String(Math.max(2, Number(stored.minCount) || 2));
});

function save() {
  const value = Math.max(2, Math.min(50, Number(minCount.value) || 2));
  minCount.value = String(value);
  chrome.storage.local.set({
    enabled: enabled.checked,
    minCount: value
  });
}

enabled.addEventListener("change", save);
minCount.addEventListener("change", save);
