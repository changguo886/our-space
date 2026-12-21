const status = document.getElementById("status");
const buttons = Array.from(document.querySelectorAll("button[data-command]"));

async function open(command) {
  buttons.forEach((item) => { item.disabled = true; });
  status.textContent = "Connecting… / 正在连接…";
  try {
    await window.__TAURI__.core.invoke(command);
    status.textContent = "";
  } catch (error) {
    status.textContent = String(error);
  } finally {
    buttons.forEach((item) => { item.disabled = false; });
  }
}

for (const button of buttons) {
  button.addEventListener("click", () => void open(button.dataset.command));
}
void open("open_task_list");
