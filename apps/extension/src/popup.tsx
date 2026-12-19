import { createRoot } from "react-dom/client";
import { Select } from "../../../packages/ui/src/Select";
import { collectPage, importHTML } from "../../../packages/shared/src/dom";
import { summary, type Journal } from "../../../packages/shared/src/model";
const $ = <T extends HTMLElement>(id: string) =>
  document.getElementById(id) as T;
let tables: string[] = [],
  data: Journal | null = null,
  selectedIndex = 0;
const tableRoot = createRoot(document.getElementById("table")!);
function showTables() {
  tableRoot.render(
    <Select
      aria-label="Таблица"
      value={selectedIndex}
      onChange={(e) => {
        selectedIndex = Number(e.target.value);
        showTables();
        refresh();
      }}
    >
      {tables.map((html, i) => (
        <option key={i} value={i}>
          Таблица {i + 1} ·{" "}
          {
            new DOMParser()
              .parseFromString(html, "text/html")
              .querySelectorAll("tbody tr").length
          }{" "}
          строк
        </option>
      ))}
    </Select>,
  );
}
const status = $("status"),
  form = $("form"),
  group = $<HTMLInputElement>("group"),
  discipline = $<HTMLInputElement>("discipline"),
  copy = $<HTMLButtonElement>("copy"),
  download = $<HTMLButtonElement>("download");
function refresh() {
  data = null;
  copy.disabled = download.disabled = true;
  try {
    data = importHTML(
      tables[selectedIndex],
      group.value,
      discipline.value,
    ).data;
    const s = summary(data);
    const days = new Set(data.dates.map((item) => item.date)).size;
    const first = data.dates[0].date.split("-").reverse().join(".");
    const last = data.dates.at(-1)!.date.split("-").reverse().join(".");
    $("summary").textContent = [
      `Студентов — ${data.students.length} · пар — ${data.dates.length} · дней — ${days}`,
      days === 1 ? first : `${first} — ${last}`,
      `Присутствий — ${s.present} · отсутствий — ${s.absent} · пустых — ${s.empty}`,
    ].join("\n");
    status.textContent = "Данные готовы к переносу";
    status.className = "";
    copy.disabled = download.disabled = false;
  } catch (e) {
    status.textContent = (e as Error).message;
    status.className = "error";
    $("summary").textContent =
      "Проверьте таблицу и заполните группу и дисциплину.";
  }
}
async function capture() {
  status.textContent = "Читаем страницу…";
  form.hidden = true;
  try {
    const [tab] = await chrome.tabs.query({
      active: true,
      currentWindow: true,
    });
    if (!tab?.id)
      throw new Error("Откройте страницу БРС и нажмите значок расширения.");
    const [result] = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: collectPage,
    });
    const page = result.result;
    if (!page?.tables.length)
      throw new Error(
        "Таблица посещаемости ещё не загрузилась или её структура изменилась. Откройте таблицу с «ФИО», датами и столбцами «П»/«О», затем нажмите «Обновить».",
      );
    tables = page.tables;
    group.value = page.group;
    discipline.value = page.discipline;
    selectedIndex = 0;
    showTables();
    $("table-label").hidden = tables.length === 1;
    $("manual").textContent =
      !page.group || !page.discipline
        ? "Не удалось определить все названия. Заполните недостающие поля вручную."
        : "";
    form.hidden = false;
    refresh();
  } catch (e) {
    status.textContent = `Не удалось прочитать страницу. ${(e as Error).message}`;
    status.className = "error";
  }
}
for (const el of [group, discipline]) el.addEventListener("change", refresh);
group.addEventListener("input", refresh);
discipline.addEventListener("input", refresh);
copy.onclick = async () => {
  if (!data) return;
  try {
    await navigator.clipboard.writeText(JSON.stringify(data, null, 2));
    status.textContent = "Скопировано. Вставьте данные в приложение «Журнал».";
  } catch {
    status.textContent = "Буфер обмена недоступен. Скачайте .journal.json.";
  }
};
download.onclick = () => {
  if (!data) return;
  const url = URL.createObjectURL(
    new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }),
  );
  const a = document.createElement("a");
  a.href = url;
  a.download = `${data.group.replace(/[^\p{L}\p{N}-]/gu, "_")}.journal.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
};
$("retry").onclick = capture;
void capture();
