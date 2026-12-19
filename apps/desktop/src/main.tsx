import React, { useEffect, useMemo, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import {
  validateJournal,
  lessonKey,
  summary,
  defaultStyle,
  matchStudents,
  type Journal,
  type Geometry,
  type Match,
  type Preferences,
  type Style,
  type RenderRequest,
  type ExportMode,
  type PrinterCalibration,
} from "../../../packages/shared/src/model";
import { importHTML, candidates } from "../../../packages/shared/src/dom";
import { api, type PDFInfo } from "./api";
import { PdfPreview, type Point } from "./PdfPreview";
import "./styles.css";
import { Select } from "../../../packages/ui/src/Select";
import { useAutoPreview } from "./useAutoPreview";
const steps = [
  "Импорт данных",
  "PDF-журнал",
  "Сверка студентов",
  "Предпросмотр",
  "Сохранение и печать",
];
function dateLabel(key: string) {
  const [day, number] = key.split("#");
  const label = day.split("-").reverse().join(".");
  return number ? label + " · " + Number(number) + "-я пара" : label;
}
const emptyPrefs: Preferences = {
  style: defaultStyle,
  profiles: {},
  printers: {},
};
const defaultCal: PrinterCalibration = {
  x: 0,
  y: 0,
  feed: "Не определено — проверьте тестовым листом",
  flip: "Не определено — проверьте тестовым листом",
  margin: 5,
};
function App() {
  const [step, setStep] = useState(0),
    [raw, setRaw] = useState(""),
    [group, setGroup] = useState(""),
    [discipline, setDiscipline] = useState(""),
    [tableIndex, setTableIndex] = useState(0),
    [tableCount, setTableCount] = useState(0);
  const [data, setData] = useState<Journal | null>(null),
    [pdf, setPdf] = useState<PDFInfo | null>(null),
    [page, setPage] = useState<number | null>(null),
    [geometry, setGeometry] = useState<Geometry | null>(null),
    [matches, setMatches] = useState<Match[]>([]),
    [available, setAvailable] = useState<number[]>([]);
  const [prefs, setPrefs] = useState<Preferences>(emptyPrefs),
    [style, setStyle] = useState<Style>(defaultStyle),
    [busy, setBusy] = useState(""),
    [error, setError] = useState(""),
    [notice, setNotice] = useState(""),
    [view, setView] = useState<"before" | "after" | "layer">("after");
  const [dates, setDates] = useState<string[]>([]),
    [filter, setFilter] = useState("all"),
    [overprint, setOverprint] = useState(false),
    [printers, setPrinters] = useState<
      { name: string; displayName: string; isDefault: boolean }[]
    >([]),
    [printer, setPrinter] = useState(""),
    [cal, setCal] = useState(defaultCal);
  const [manual, setManual] = useState(false),
    [points, setPoints] = useState<Point[]>([]),
    [rowCount, setRowCount] = useState(26),
    [colCount, setColCount] = useState(22),
    [rotation, setRotation] = useState<0 | 90>(90),
    [profileName, setProfileName] = useState("");
  const prefsReady = useRef(false),
    prefsRef = useRef(prefs);
  prefsRef.current = prefs;
  const [reviewed, setReviewed] = useState(false),
    [sheetCheck, setSheetCheck] = useState(false);
  const running = useRef(false);
  const stats = useMemo(
    () => (data ? summary(data, dates) : null),
    [data, dates],
  );
  const duplicated = matches.some(
    (m) => m.row !== null && matches.filter((x) => x.row === m.row).length > 1,
  );
  const resolved =
    !!data &&
    matches.length === data.students.length &&
    matches.every(
      (m) =>
        m.row !== null && (m.status === "matched" || m.status === "manual"),
    ) &&
    !duplicated;
  const fits =
    !!geometry && dates.length > 0 && dates.length < geometry.columns.length;
  const ready = !!data && !!pdf && !!page && !!geometry && resolved && fits;
  const request = useMemo<RenderRequest | null>(
    () =>
      ready
        ? {
            sourceGeneration: pdf!.generation,
            data: data!,
            page: page!,
            geometry: geometry!,
            matches,
            dates,
            style,
            shiftX: overprint ? cal.x : 0,
            shiftY: overprint ? cal.y : 0,
          }
        : null,
    [
      ready,
      pdf?.generation,
      data,
      page,
      geometry,
      matches,
      dates,
      style,
      overprint,
      cal.x,
      cal.y,
    ],
  );
  const autoPreview = useAutoPreview(
    request,
    view === "layer" ? "layer" : "page",
    step >= 2 && !manual,
  );
  const [renderedBytes, setRenderedBytes] = useState<Uint8Array | null>(null);
  const preview = autoPreview.bytes,
    previewReady = autoPreview.current && ready && renderedBytes === preview;

  async function run(label: string, fn: () => Promise<void>) {
    if (running.current) return;
    running.current = true;
    setBusy(label);
    setError("");
    setNotice("");
    try {
      await fn();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy("");
      running.current = false;
    }
  }
  useEffect(() => {
    void api
      .preferences()
      .then((p) => {
        setPrefs(p);
        setStyle(p.style);
        prefsReady.current = true;
      })
      .catch((e) => setError(e.message));
    void api
      .printers()
      .then((p) => {
        setPrinters(p);
        const name = p.find((x) => x.isDefault)?.name || p[0]?.name || "";
        setPrinter(name);
      })
      .catch(() => {});
  }, []);
  useEffect(() => {
    if (!prefsReady.current) return;
    const t = setTimeout(() => {
      void savePrefs({ ...prefsRef.current, style }).catch((e) =>
        setError(e.message),
      );
    }, 400);
    return () => clearTimeout(t);
  }, [style]);
  useEffect(() => {
    setCal(prefs.printers[`${printer}|A4`] || defaultCal);
    setSheetCheck(false);
  }, [printer, prefs.printers]);
  useEffect(() => {
    setReviewed(false);
  }, [request, view === "layer"]);
  useEffect(() => {
    setSheetCheck(false);
  }, [printer, cal.x, cal.y, cal.feed, cal.flip]);
  function importText(text = raw) {
    try {
      let imported: Journal;
      if (text.trim().startsWith("<")) {
        const count = candidates(
          new DOMParser().parseFromString(text, "text/html"),
        ).length;
        setTableCount(count);
        if (count > 1 && tableCount !== count)
          throw new Error(
            "В HTML несколько таблиц. Выберите нужную в списке ниже, затем повторите импорт.",
          );
        imported = importHTML(text, group, discipline, tableIndex).data;
      } else {
        imported = validateJournal(JSON.parse(text));
        setTableCount(0);
      }
      setData(imported);
      setGroup(imported.group);
      setDiscipline(imported.discipline);
      setDates(imported.dates.map(lessonKey));
      setPdf(null);
      setPage(null);
      setGeometry(null);
      setMatches([]);
      setError("");
      setNotice("Данные проверены и импортированы. Добавьте PDF-журнал.");
      setStep(1);
    } catch (e) {
      setError(
        e instanceof SyntaxError
          ? "Не удалось прочитать JSON. Скопируйте данные кнопкой расширения или откройте .journal.json."
          : (e as Error).message,
      );
    }
  }
  async function fileData(file: File) {
    if (file.size > 8_000_000) throw new Error("Файл данных превышает 8 МБ.");
    const text = await file.text();
    setRaw(text);
    setStep(0);
    if (!text.trim().startsWith("<")) importText(text);
    else
      setNotice(
        "HTML загружен. Укажите группу и дисциплину, затем нажмите «Импортировать».",
      );
  }
  function metadata(key: "group" | "discipline", value: string) {
    key === "group" ? setGroup(value) : setDiscipline(value);
    if (data) {
      setData({ ...data, [key]: value });
      setPage(null);
      setGeometry(null);
      setMatches([]);
      setAvailable([]);
    }
  }
  async function attachPDF(file?: File) {
    if (!data) return;
    if (file && file.size > 80_000_000)
      throw new Error("Выберите PDF размером до 80 МБ.");
    const result = file
      ? await api.dropPDF({
          bytes: new Uint8Array(await file.arrayBuffer()),
          name: file.name,
          group,
          discipline,
        })
      : await api.openPDF({ group, discipline });
    if (result) {
      setPdf(result);
      setAvailable(result.matches);
      setPage(null);
      setGeometry(null);
      setMatches([]);
      if (result.matches.length === 1) {
        await choosePage(result.matches[0]);
      } else if (result.matches.length > 1)
        setNotice(
          `Найдено ${result.matches.length} страниц. Выберите нужную явно.`,
        );
      else
        setNotice(
          "Совпадений по группе и дисциплине нет. Проверьте названия или выберите страницу вручную.",
        );
    }
  }
  async function choosePage(n: number) {
    setPage(n);
    setManual(false);
    setPoints([]);
    setMatches([]);
    setGeometry(null);
    const result = await api.analyze(n);
    setGeometry(result.geometry);
    if (result.geometry) {
      setMatches(matchStudents(data!, result.rows));
      setRowCount(result.rows.length);
      setColCount(result.geometry.columns.length - 1);
      setProfileName(result.geometry.fingerprint);
    } else {
      setManual(true);
      setRowCount(data!.students.length);
      setNotice(result.warning || "Выполните ручную калибровку.");
    }
  }
  async function refreshSearch() {
    const r = await api.search({ group, discipline });
    setAvailable(r.matches);
    setPage(null);
    setGeometry(null);
    setMatches([]);
    if (r.matches.length === 1) await choosePage(r.matches[0]);
    else
      setNotice(
        r.matches.length
          ? "Выберите нужную страницу из найденных."
          : "Совпадений нет. Проверьте названия или выберите страницу вручную.",
      );
  }
  async function savePrefs(p: Preferences) {
    await api.savePreferences(p);
    setPrefs(p);
  }
  async function goPreview() {
    setStep(3);
    setView(overprint ? "layer" : "after");
  }
  function manualApply() {
    if (points.length !== 4 || !pdf || !page || !data) return;
    const [a, b, c, d] = points;
    if (!(b.x > a.x && b.y > a.y && d.x > c.x && d.y > c.y && c.y >= b.y - 1))
      throw new Error(
        "Проверьте порядок точек: сначала углы области дат, затем углы сетки студентов. Области не должны пересекаться.",
      );
    if (rowCount < 1 || rowCount > 200 || colCount < 1 || colCount > 100)
      throw new Error("Укажите от 1 до 200 строк и от 1 до 100 столбцов.");
    const info = pdf.pages[page - 1];
    const rows = Array.from({ length: rowCount }, (_, i) => ({
      id: i + 1,
      label: "",
      top: c.y + ((d.y - c.y) * i) / rowCount,
      bottom: c.y + ((d.y - c.y) * (i + 1)) / rowCount,
    }));
    const g: Geometry = {
      width: info.width,
      height: info.height,
      headerTop: a.y,
      headerBottom: b.y,
      columns: Array.from(
        { length: colCount + 1 },
        (_, i) => c.x + ((d.x - c.x) * i) / colCount,
      ),
      rows,
      dateRotation: rotation,
      fingerprint: `manual-${info.width}x${info.height}-${rowCount}-${colCount}`,
      source: "manual",
    };
    setGeometry(g);
    setMatches(
      data.students.map((_, student) => ({
        student,
        row: null,
        status: "missing",
        candidates: [],
      })),
    );
    setManual(false);
    setPoints([]);
    setNotice(
      "Разметка создана. Подтвердите каждое соответствие ФИО на шаге сверки. Границы отдельных строк можно уточнить ниже.",
    );
  }
  async function exportPDF(mode: ExportMode) {
    if (!request) return;
    const result = await api.save({ request, mode });
    if (result) setNotice("Сохранено: " + result);
  }
  async function saveCalibration() {
    const p = {
      ...prefs,
      style,
      printers: { ...prefs.printers, [`${printer}|A4`]: cal },
    };
    await savePrefs(p);
    setNotice("Сдвиг и ориентация сохранены для выбранного принтера и A4.");
  }
  async function calibration(action: "save" | "print") {
    if (!geometry || !data || !page) return;
    const r = {
      sourceGeneration: pdf!.generation,
      data,
      page,
      geometry,
      matches,
      dates: dates.length ? dates : [lessonKey(data.dates[0])],
      style,
      shiftX: cal.x,
      shiftY: cal.y,
    };
    if (action === "save") {
      const f = await api.save({ request: r, mode: "calibration" });
      if (f) setNotice("Калибровочный лист сохранён: " + f);
    } else await api.print({ request: r, mode: "calibration", printer });
  }
  const showPreview = step >= 2 && pdf && page;
  const previewBytes =
    view === "before" || manual ? pdf?.bytes || null : preview;
  const canStep = (i: number) =>
    i === 0 ||
    (i === 1 && !!data) ||
    (i === 2 && !!geometry) ||
    (i >= 3 && ready);
  return (
    <div
      className="app-shell"
      onDragOver={(e) => {
        e.preventDefault();
      }}
      onDrop={(e) => {
        e.preventDefault();
        const file = e.dataTransfer.files[0];
        if (!file) return;
        void run("Открываем файл…", async () => {
          if (file.name.toLowerCase().endsWith(".pdf")) {
            if (!data)
              throw new Error("Сначала импортируйте данные посещаемости.");
            setStep(1);
            await attachPDF(file);
          } else await fileData(file);
        });
      }}
    >
      <aside className="sidebar">
        <div className="brand">
          <div className="brand-mark">ж</div>
          <div>
            <strong>Журнал</strong>
          </div>
        </div>
        <div className="side-label">ПЕРЕНОС ПОСЕЩАЕМОСТИ</div>
        <nav>
          {steps.map((s, i) => (
            <button
              key={s}
              disabled={!canStep(i) || !!busy}
              className={
                "step " +
                (step === i ? "active" : "") +
                (step > i ? " done" : "")
              }
              onClick={() => {
                setStep(i);
                setError("");
              }}
            >
              <span>{step > i ? "✓" : i + 1}</span>
              {s}
            </button>
          ))}
        </nav>
        <div className="side-document">
          {data ? (
            <>
              <span className="side-label">ТЕКУЩИЕ ДАННЫЕ</span>
              <strong>{data.group}</strong>
              <p>{data.discipline}</p>
              <small>
                {data.students.length} студентов · пар — {data.dates.length}
              </small>
            </>
          ) : (
            <></>
          )}
        </div>
      </aside>
      <main>
        <header className="topbar">
          <span>Журнал преподавателя</span>
          <span className="version">
            macOS <i /> версия 1.0.2
          </span>
        </header>
        <div className="workspace">
          <div className="page-heading">
            <div>
              <div className="eyebrow">ШАГ {step + 1} ИЗ 5</div>
              <h1>{steps[step]}</h1>
              <p>
                {
                  [
                    "Скопируйте данные из расширения или откройте сохранённый файл.",
                    "Выберите PDF и страницу с нужной группой и дисциплиной.",
                    "Проверьте, кому принадлежит каждая строка бумажного журнала.",
                    "Посмотрите, как записи будут выглядеть на бумаге.",
                    "Сохраните PDF или отправьте выбранную страницу в системный диалог печати.",
                  ][step]
                }
              </p>
            </div>
          </div>
          {error && (
            <div className="banner error" role="alert">
              <strong>Не удалось продолжить</strong>
              <span>{error}</span>
              <button aria-label="Скрыть ошибку" onClick={() => setError("")}>
                ×
              </button>
            </div>
          )}
          {notice && (
            <div className="banner notice" role="status">
              {notice}
            </div>
          )}
          {autoPreview.error && (
            <div className="banner error" role="alert">
              <span>{autoPreview.error}</span>
              <button className="retry-preview" onClick={autoPreview.retry}>
                Повторить предпросмотр
              </button>
            </div>
          )}
          {busy && (
            <div className="banner progress" role="status">
              <span className="spinner" />
              {busy}
            </div>
          )}
          <div className={showPreview ? "two-columns" : "single-column"}>
            <div className="controls-column">
              {step === 0 && (
                <>
                  <section className="card import-card">
                    <div className="card-title">
                      <div className="icon-box">↳</div>
                      <div>
                        <h2>Данные из БРС</h2>
                        <p>В расширении нажмите «Скопировать данные»</p>
                      </div>
                    </div>
                    <label className="field-label" htmlFor="paste">
                      Данные посещаемости
                    </label>
                    <textarea
                      id="paste"
                      value={raw}
                      onChange={(e) => {
                        setRaw(e.target.value);
                        setTableCount(0);
                        setError("");
                      }}
                      placeholder={
                        "Вставьте JSON из расширения сюда…\n\nТакже можно перенести .journal.json в это окно."
                      }
                      spellCheck={false}
                    />
                    <div className="import-bottom">
                      <span>JSON версии 1 · HTML-таблица</span>
                      <button
                        className="button primary"
                        disabled={!raw.trim() || !!busy}
                        onClick={() => importText()}
                      >
                        Импортировать данные <span>→</span>
                      </button>
                    </div>
                  </section>
                  <div className="or-row">
                    <span />
                    или откройте файл
                    <span />
                  </div>
                  <button
                    className="drop-zone"
                    disabled={!!busy}
                    onClick={() =>
                      void run("Открываем данные…", async () => {
                        const f = await api.openData();
                        if (f) {
                          setRaw(f.text);
                          if (f.text.trim().startsWith("<"))
                            setNotice(
                              "Укажите группу и дисциплину для HTML, затем импортируйте данные.",
                            );
                          else importText(f.text);
                        }
                      })
                    }
                  >
                    <span className="upload-icon">⇧</span>
                    <strong>Открыть файл данных</strong>
                    <span>
                      .journal.json, .html или .txt · можно перетащить в окно
                    </span>
                  </button>
                  <section className="card compact">
                    <h3>Резервный импорт HTML</h3>
                    <p>
                      Если в HTML нет выбранных названий, укажите их вручную.
                    </p>
                    <div className="field-row">
                      <label>
                        Группа
                        <input
                          value={group}
                          onChange={(e) => setGroup(e.target.value)}
                          placeholder="Например, ИВТ-25-э"
                        />
                      </label>
                      <label>
                        Дисциплина
                        <input
                          value={discipline}
                          onChange={(e) => setDiscipline(e.target.value)}
                          placeholder="Например, IT-практикум"
                        />
                      </label>
                    </div>
                    {tableCount > 1 && (
                      <label>
                        Найдено таблиц: {tableCount}
                        <Select
                          value={tableIndex}
                          onChange={(e) =>
                            setTableIndex(Number(e.target.value))
                          }
                        >
                          {Array.from({ length: tableCount }, (_, i) => (
                            <option key={i} value={i}>
                              Таблица {i + 1}
                            </option>
                          ))}
                        </Select>
                      </label>
                    )}
                  </section>
                  <div className="info-line">
                    <span>ⓘ</span>
                    <p>
                      Расширение считывает только уже открытую таблицу. ФИО,
                      посещаемость и PDF обрабатываются на вашем компьютере.
                    </p>
                  </div>
                </>
              )}
              {step === 1 && data && (
                <>
                  <section className="card">
                    <h2>Проверьте названия</h2>
                    <p>Они используются для поиска страницы PDF.</p>
                    <div className="field-row">
                      <label>
                        Группа
                        <input
                          value={group}
                          onChange={(e) => metadata("group", e.target.value)}
                        />
                      </label>
                      <label>
                        Дисциплина
                        <input
                          value={discipline}
                          onChange={(e) =>
                            metadata("discipline", e.target.value)
                          }
                        />
                      </label>
                    </div>
                    <Stats
                      stats={stats!}
                      students={data.students.length}
                      dates={dates.length}
                    />
                  </section>
                  <section className="card">
                    <div className="card-title">
                      <div className="icon-box">▤</div>
                      <div>
                        <h2>Исходный PDF-журнал</h2>
                        <p>Файл будет открыт без изменения оригинала.</p>
                      </div>
                    </div>
                    <button
                      className="drop-zone short"
                      disabled={!!busy || !group.trim() || !discipline.trim()}
                      onClick={() =>
                        void run("Читаем PDF и ищем страницу…", () =>
                          attachPDF(),
                        )
                      }
                    >
                      <span className="upload-icon">＋</span>
                      <strong>
                        {pdf ? "Выбрать другой PDF" : "Добавить PDF-журнал"}
                      </strong>
                      <span>
                        {pdf
                          ? `${pdf.name} · ${pdf.pages.length} страниц`
                          : "Нажмите или перетащите PDF в окно"}
                      </span>
                    </button>
                    {pdf && (
                      <>
                        <div className="found-pages">
                          <span className="chip">
                            {available.length} совпадений
                          </span>
                          <button
                            className="link-button"
                            disabled={!!busy}
                            onClick={() =>
                              void run("Ищем страницу…", refreshSearch)
                            }
                          >
                            Повторить поиск
                          </button>
                        </div>
                        <label>
                          Выбранная страница
                          <Select
                            value={page || ""}
                            disabled={!!busy}
                            onChange={(e) =>
                              e.target.value &&
                              void run("Определяем сетку и читаем ФИО…", () =>
                                choosePage(Number(e.target.value)),
                              )
                            }
                          >
                            <option value="">Выберите страницу</option>
                            {pdf.pages.map((p) => (
                              <option key={p.page} value={p.page}>
                                {available.includes(p.page) ? "★ " : ""}Страница{" "}
                                {p.page}
                                {p.hasText
                                  ? ""
                                  : " · скан, нужна ручная калибровка"}
                              </option>
                            ))}
                          </Select>
                        </label>
                        {page && (
                          <div className="success-note">
                            {geometry
                              ? `Страница ${page}: найдены ${geometry.rows.filter((r) => r.label).length} ФИО и ${geometry.columns.length - 1} столбца дат.`
                              : "Страница требует ручной калибровки."}
                          </div>
                        )}
                        {page && !geometry && (
                          <button
                            className="button secondary"
                            onClick={() => {
                              setStep(2);
                              setManual(true);
                              setView("before");
                            }}
                          >
                            Открыть ручную калибровку →
                          </button>
                        )}
                      </>
                    )}
                  </section>
                  <section className="card">
                    <details>
                      <summary>
                        Импортированные студенты и отметки ·{" "}
                        {data.students.length}
                      </summary>
                      <DataTable data={data} />
                    </details>
                  </section>
                  <div className="actions">
                    <button
                      className="button secondary"
                      onClick={() => setStep(0)}
                    >
                      Назад
                    </button>
                    <button
                      className="button primary"
                      disabled={!geometry || !!busy}
                      onClick={() => {
                        setStep(2);
                        setView("before");
                      }}
                    >
                      Проверить совпадения →
                    </button>
                  </div>
                </>
              )}
              {step === 2 && data && (
                <>
                  <section className="card">
                    <h2>Соответствия ФИО</h2>
                    <p>
                      Сопоставление по фамилии и двум инициалам. Для каждого
                      исправления выберите строку и подтвердите её по PDF
                      справа.
                    </p>
                    <div className="match-summary">
                      <span className="chip green">
                        Сверено {matches.filter((m) => m.row !== null).length}
                      </span>
                      <span className="chip amber">
                        Не найдено{" "}
                        {matches.filter((m) => m.status === "missing").length}
                      </span>
                      <span className="chip">
                        Неоднозначно{" "}
                        {matches.filter((m) => m.status === "ambiguous").length}
                      </span>
                    </div>
                    {duplicated && (
                      <div className="inline-error">
                        Одна строка назначена нескольким студентам. Исправьте
                        повтор.
                      </div>
                    )}
                    <Select
                      value={filter}
                      onChange={(e) => setFilter(e.target.value)}
                      aria-label="Фильтр сверки"
                    >
                      <option value="all">Все студенты</option>
                      <option value="issues">Требуют проверки</option>
                      <option value="matched">Совпавшие</option>
                    </Select>
                    <div className="match-list">
                      {matches
                        .filter(
                          (m) =>
                            filter === "all" ||
                            (filter === "issues"
                              ? m.status === "missing" ||
                                m.status === "ambiguous"
                              : m.status === "matched" ||
                                m.status === "manual"),
                        )
                        .map((m) => (
                          <div
                            className={
                              "match-row " +
                              (m.row === null ? "unresolved" : "")
                            }
                            key={m.student}
                          >
                            <span className="match-number">
                              {data.students[m.student].number}
                            </span>
                            <div>
                              <strong>
                                {data.students[m.student].fullName}
                              </strong>
                              <small>
                                {m.status === "matched"
                                  ? "Фамилия и инициалы совпали"
                                  : m.status === "manual"
                                    ? "Подтверждено вручную"
                                    : m.status === "ambiguous"
                                      ? "Несколько одинаковых ФИО"
                                      : "Нужно указать строку PDF"}
                              </small>
                              <Select
                                aria-label={
                                  "Строка для " +
                                  data.students[m.student].fullName
                                }
                                value={m.row || ""}
                                onChange={(e) => {
                                  const row = Number(e.target.value) || null;
                                  setMatches((prev) =>
                                    prev.map((x) =>
                                      x.student === m.student
                                        ? {
                                            ...x,
                                            row,
                                            status: row ? "manual" : "missing",
                                          }
                                        : x,
                                    ),
                                  );
                                }}
                              >
                                <option value="">Выберите строку PDF</option>
                                {geometry?.rows.map((r) => (
                                  <option value={r.id} key={r.id}>
                                    {r.id} ·{" "}
                                    {r.label || "Пустая строка / ФИО на скане"}
                                  </option>
                                ))}
                              </Select>
                            </div>
                            <span
                              className={m.row !== null ? "check" : "question"}
                            >
                              {m.row !== null ? "✓" : "?"}
                            </span>
                          </div>
                        ))}
                    </div>
                  </section>
                  <section className="card compact">
                    <h3>Разметка бланка</h3>
                    <p>
                      {geometry
                        ? `${geometry.source === "auto" ? "Определена автоматически" : geometry.source === "profile" ? "Загружена из профиля" : "Задана вручную"} · ${geometry.columns.length - 1} столбца · ${geometry.rows.length} строк`
                        : "Не определена"}
                    </p>
                    <div className="button-row">
                      <button
                        className="button secondary"
                        onClick={() => {
                          setManual(!manual);
                          setPoints([]);
                          setView("before");
                        }}
                      >
                        Ручная калибровка
                      </button>
                      {geometry && (
                        <button
                          className="button secondary"
                          onClick={() =>
                            void run("Сохраняем профиль…", async () => {
                              const key =
                                profileName.trim() || geometry.fingerprint;
                              await savePrefs({
                                ...prefs,
                                profiles: {
                                  ...prefs.profiles,
                                  [key]: {
                                    ...geometry,
                                    rows: geometry.rows.map((r) => ({
                                      ...r,
                                      label: "",
                                    })),
                                  },
                                },
                              });
                              setNotice("Профиль разметки сохранён без ФИО.");
                            })
                          }
                        >
                          Сохранить профиль
                        </button>
                      )}
                    </div>
                    {geometry && (
                      <label>
                        Название профиля
                        <input
                          value={profileName}
                          onChange={(e) => setProfileName(e.target.value)}
                          maxLength={100}
                        />
                      </label>
                    )}
                    {Object.keys(prefs.profiles).length > 0 && (
                      <label>
                        Загрузить сохранённую разметку
                        <Select
                          defaultValue=""
                          onChange={(e) => {
                            const g = prefs.profiles[e.target.value];
                            if (!g || !pdf || !page) return;
                            const p = pdf.pages[page - 1];
                            if (
                              Math.abs(g.width - p.width) > 1 ||
                              Math.abs(g.height - p.height) > 1
                            ) {
                              setError(
                                "Профиль рассчитан на другой формат листа.",
                              );
                              return;
                            }
                            const rows = g.rows.map((r) => ({
                              ...r,
                              label:
                                geometry?.rows.find((x) => x.id === r.id)
                                  ?.label || "",
                            }));
                            setGeometry({ ...g, rows, source: "profile" });
                            setMatches(
                              data.students.map((_, student) => ({
                                student,
                                row: null,
                                status: "missing",
                                candidates: [],
                              })),
                            );
                            setNotice(
                              "Проверьте разметку и вручную подтвердите все ФИО для загруженного профиля.",
                            );
                          }}
                        >
                          <option value="">Выберите профиль</option>
                          {Object.keys(prefs.profiles).map((k) => (
                            <option key={k}>{k}</option>
                          ))}
                        </Select>
                      </label>
                    )}
                  </section>
                  {manual && (
                    <section className="card calibration">
                      <h3>Укажите четыре угла на странице</h3>
                      <ol>
                        <li>Верхний левый угол области дат.</li>
                        <li>Нижний правый угол области дат.</li>
                        <li>Верхний левый угол сетки отметок первой строки.</li>
                        <li>
                          Нижний правый угол последней строки и последнего
                          столбца.
                        </li>
                      </ol>
                      <p className="highlight">
                        Следующая точка: {Math.min(points.length + 1, 4)} из 4
                      </p>
                      <div className="field-row">
                        <label>
                          Число строк
                          <input
                            type="number"
                            min="1"
                            max="200"
                            value={rowCount}
                            onChange={(e) => setRowCount(+e.target.value)}
                          />
                        </label>
                        <label>
                          Столбцы дат
                          <input
                            type="number"
                            min="1"
                            max="100"
                            value={colCount}
                            onChange={(e) => setColCount(+e.target.value)}
                          />
                        </label>
                      </div>
                      <label>
                        Направление дат
                        <Select
                          value={rotation}
                          onChange={(e) =>
                            setRotation(+e.target.value as 0 | 90)
                          }
                        >
                          <option value="90">Вертикально, снизу вверх</option>
                          <option value="0">Горизонтально</option>
                        </Select>
                      </label>
                      <div className="button-row">
                        <button
                          className="button secondary"
                          onClick={() => setPoints([])}
                        >
                          Сбросить точки
                        </button>
                        <button
                          className="button primary"
                          disabled={points.length !== 4}
                          onClick={() => {
                            try {
                              manualApply();
                            } catch (e) {
                              setError((e as Error).message);
                            }
                          }}
                        >
                          Применить разметку
                        </button>
                      </div>
                      <p>
                        Разметка сначала строится с равным шагом. После
                        применения можно уточнить границы отдельных строк и
                        столбцов.
                      </p>
                    </section>
                  )}
                  {geometry &&
                    (geometry.source === "manual" ||
                      geometry.source === "profile") && (
                      <section className="card">
                        <details>
                          <summary>
                            Уточнить границы строк и столбцов, пт
                          </summary>
                          <label>
                            Начало области дат
                            <input
                              type="number"
                              step="0.1"
                              value={geometry.headerTop}
                              onChange={(e) =>
                                setGeometry({
                                  ...geometry,
                                  headerTop: +e.target.value,
                                })
                              }
                            />
                          </label>
                          <label>
                            Конец области дат
                            <input
                              type="number"
                              step="0.1"
                              value={geometry.headerBottom}
                              onChange={(e) =>
                                setGeometry({
                                  ...geometry,
                                  headerBottom: +e.target.value,
                                })
                              }
                            />
                          </label>
                          {geometry.columns.map((x, i) => (
                            <label className="coordinate-row" key={"c" + i}>
                              Граница столбца {i}
                              <input
                                type="number"
                                step="0.1"
                                value={x}
                                onChange={(e) =>
                                  setGeometry({
                                    ...geometry,
                                    columns: geometry.columns.map((v, j) =>
                                      j === i ? +e.target.value : v,
                                    ),
                                  })
                                }
                              />
                            </label>
                          ))}
                          {geometry.rows.map((r, i) => (
                            <div className="field-row small" key={r.id}>
                              <label>
                                Строка {r.id} · верх
                                <input
                                  type="number"
                                  step="0.1"
                                  value={r.top}
                                  onChange={(e) =>
                                    setGeometry({
                                      ...geometry,
                                      rows: geometry.rows.map((v, j) =>
                                        j === i
                                          ? { ...v, top: +e.target.value }
                                          : v,
                                      ),
                                    })
                                  }
                                />
                              </label>
                              <label>
                                низ
                                <input
                                  type="number"
                                  step="0.1"
                                  value={r.bottom}
                                  onChange={(e) =>
                                    setGeometry({
                                      ...geometry,
                                      rows: geometry.rows.map((v, j) =>
                                        j === i
                                          ? { ...v, bottom: +e.target.value }
                                          : v,
                                      ),
                                    })
                                  }
                                />
                              </label>
                            </div>
                          ))}
                        </details>
                      </section>
                    )}
                  <div className="actions">
                    <button
                      className="button secondary"
                      onClick={() => setStep(1)}
                    >
                      Назад
                    </button>
                    <button
                      className="button primary"
                      disabled={!ready || !!busy}
                      onClick={() =>
                        void run("Готовим заполненную страницу…", goPreview)
                      }
                    >
                      Посмотреть страницу →
                    </button>
                  </div>
                  {resolved && !fits && (
                    <div className="banner notice">
                      Выбрано пар — {dates.length},{" "}
                      столбцов — {geometry ? geometry.columns.length - 1 : 0}.
                      Выберите диапазон ниже.
                    </div>
                  )}
                  {geometry && (
                    <Dates
                      data={data}
                      dates={dates}
                      setDates={setDates}
                      capacity={geometry.columns.length - 1}
                    />
                  )}
                </>
              )}
              {step === 3 && data && (
                <>
                  <StyleControls style={style} setStyle={setStyle} />
                  <Dates
                    data={data}
                    dates={dates}
                    setDates={setDates}
                    capacity={geometry!.columns.length - 1}
                  />
                  <p className="auto-preview-note">
                    Предпросмотр обновляется автоматически при изменении
                    настроек.
                  </p>
                  <div className="actions">
                    <button
                      className="button secondary"
                      onClick={() => setStep(2)}
                    >
                      Назад
                    </button>
                    <button
                      className="button primary"
                      disabled={!previewReady || !!busy}
                      onClick={() => setStep(4)}
                    >
                      Сохранить или распечатать →
                    </button>
                  </div>
                </>
              )}
              {step === 4 && data && (
                <>
                  <section className="card">
                    <h2>Проверка перед выводом</h2>
                    <div className="review-meta">
                      <strong>{data.group}</strong>
                      <span>{data.discipline}</span>
                      <span>
                        Страница {page} из {pdf!.pages.length} · A4
                      </span>
                      <span>
                        {dateLabel(dates[0])}
                        {dates.length > 1 && " — " + dateLabel(dates.at(-1)!)}
                      </span>
                    </div>
                    <Stats
                      stats={stats!}
                      students={data.students.length}
                      dates={dates.length}
                    />
                    <p className="muted">
                      Присутствие: «{style.presentSymbol}» · отсутствие: «
                      {style.absentSymbol}» ·{" "}
                      {style.addScores
                        ? "ненулевые баллы включены"
                        : "баллы не вписываются"}
                    </p>
                    <label className="toggle">
                      <input
                        type="checkbox"
                        checked={reviewed}
                        disabled={!previewReady}
                        onChange={(e) => setReviewed(e.target.checked)}
                      />
                      <span>
                        Я проверил ФИО, даты и расположение отметок в
                        предпросмотре.
                      </span>
                    </label>
                  </section>
                  <section className="card">
                    <h3>Сохранить PDF</h3>
                    <div className="export-list">
                      <button
                        disabled={!previewReady || !reviewed || !!busy}
                        onClick={() =>
                          void run("Сохраняем одну страницу…", () =>
                            exportPDF("page"),
                          )
                        }
                      >
                        <span>▤</span>
                        <div>
                          <strong>Заполненная страница</strong>
                          <small>Один лист: бланк и новые записи</small>
                        </div>
                        <b>↓</b>
                      </button>
                      <button
                        disabled={!previewReady || !reviewed || !!busy}
                        onClick={() =>
                          void run("Сохраняем полный журнал…", () =>
                            exportPDF("full"),
                          )
                        }
                      >
                        <span>▥</span>
                        <div>
                          <strong>Полный журнал</strong>
                          <small>
                            Все {pdf!.pages.length} страниц, изменена только
                            выбранная
                          </small>
                        </div>
                        <b>↓</b>
                      </button>
                      <button
                        disabled={!previewReady || !reviewed || !!busy}
                        onClick={() =>
                          void run("Сохраняем слой…", () => exportPDF("layer"))
                        }
                      >
                        <span>⋮</span>
                        <div>
                          <strong>Слой для готового листа</strong>
                          <small>Только новые записи, без сетки и ФИО</small>
                        </div>
                        <b>↓</b>
                      </button>
                    </div>
                  </section>
                  <section className="card">
                    <h3>Печать одной страницы</h3>
                    <label>
                      Принтер
                      <Select
                        value={printer}
                        onChange={(e) => setPrinter(e.target.value)}
                      >
                        <option value="">Выбрать в системном диалоге</option>
                        {printers.map((p) => (
                          <option value={p.name} key={p.name}>
                            {p.displayName || p.name}
                            {p.isDefault ? " · по умолчанию" : ""}
                          </option>
                        ))}
                      </Select>
                    </label>
                    <label className="toggle">
                      <input
                        type="checkbox"
                        checked={overprint}
                        onChange={(e) => {
                          setOverprint(e.target.checked);
                          setView(e.target.checked ? "layer" : "after");
                        }}
                      />
                      <span>Лист уже распечатан</span>
                    </label>
                    {overprint && (
                      <>
                        <div className="instruction">
                          Положите готовый лист в лоток по сохранённой
                          инструкции. Сначала проверьте ориентацию и сдвиг на
                          тестовом листе.
                        </div>
                        <div className="field-row">
                          <label>
                            Сдвиг X, мм
                            <input
                              type="number"
                              min="-20"
                              max="20"
                              step="0.1"
                              value={cal.x}
                              onChange={(e) =>
                                setCal({ ...cal, x: +e.target.value })
                              }
                            />
                          </label>
                          <label>
                            Сдвиг Y, мм
                            <input
                              type="number"
                              min="-20"
                              max="20"
                              step="0.1"
                              value={cal.y}
                              onChange={(e) =>
                                setCal({ ...cal, y: +e.target.value })
                              }
                            />
                          </label>
                        </div>
                        <small className="muted">
                          Плюс X — вправо; плюс Y — вниз.
                        </small>
                        <label>
                          Какая сторона обращена к вам
                          <Select
                            value={cal.feed}
                            onChange={(e) =>
                              setCal({ ...cal, feed: e.target.value })
                            }
                          >
                            <option>
                              Не определено — проверьте тестовым листом
                            </option>
                            <option>Напечатанная сторона вверх</option>
                            <option>Напечатанная сторона вниз</option>
                          </Select>
                        </label>
                        <label>
                          Какой край входит первым
                          <Select
                            value={cal.flip}
                            onChange={(e) =>
                              setCal({ ...cal, flip: e.target.value })
                            }
                          >
                            <option>
                              Не определено — проверьте тестовым листом
                            </option>
                            <option>Верхний край страницы вперёд</option>
                            <option>Нижний край страницы вперёд</option>
                          </Select>
                        </label>
                        <label>
                          Безопасное поле принтера, мм
                          <input
                            type="number"
                            min="0"
                            max="30"
                            step="0.5"
                            value={cal.margin}
                            onChange={(e) =>
                              setCal({ ...cal, margin: +e.target.value })
                            }
                          />
                        </label>
                        <button
                          className="link-button"
                          disabled={!!busy}
                          onClick={() =>
                            void run(
                              "Получаем безопасные поля принтера…",
                              async () => {
                                const r = await api.printerMargins(printer);
                                if (!r || !r.printer.trim())
                                  throw new Error(
                                    "Поля недоступны. Выберите установленный принтер или укажите их по его свойствам.",
                                  );
                                setCal({
                                  ...cal,
                                  margin: Math.ceil(r.margin * 10) / 10,
                                });
                                setNotice(
                                  `Поля для A4 получены от принтера «${r.printer}»: ${Math.ceil(r.margin * 10) / 10} мм.`,
                                );
                              },
                            )
                          }
                        >
                          Получить поля принтера
                        </button>
                        <p className="muted">
                          Пунктир показывает безопасную область. Получите поля
                          от драйвера или укажите их вручную по свойствам
                          принтера.
                        </p>
                        <div className="button-row">
                          <button
                            className="button secondary"
                            disabled={!!busy}
                            onClick={() =>
                              void run("Сохраняем калибровку…", saveCalibration)
                            }
                          >
                            Запомнить для принтера
                          </button>
                          <button
                            className="button secondary"
                            disabled={!!busy}
                            onClick={() =>
                              void run("Открываем печать калибровки…", () =>
                                calibration("print"),
                              )
                            }
                          >
                            Тестовые метки
                          </button>
                          <button
                            className="link-button"
                            disabled={!!busy}
                            onClick={() =>
                              void run("Сохраняем калибровку…", () =>
                                calibration("save"),
                              )
                            }
                          >
                            Скачать тест PDF
                          </button>
                        </div>
                        <label className="toggle">
                          <input
                            type="checkbox"
                            checked={sheetCheck}
                            onChange={(e) => setSheetCheck(e.target.checked)}
                          />
                          <span>
                            Тестовый лист проверен. Масштаб 100%, A4, одна
                            сторона; ориентация и сдвиг верны.
                          </span>
                        </label>
                      </>
                    )}
                    <p className="print-note">
                      Откроется системный диалог. Печатается ровно один лист.
                      Масштаб — 100%, бумага — A4, печать с одной стороны.
                    </p>
                    <button
                      className="button primary full"
                      disabled={
                        !previewReady ||
                        !reviewed ||
                        !!busy ||
                        (overprint && !sheetCheck)
                      }
                      onClick={() =>
                        void run(
                          "Открыт системный диалог печати…",
                          async () => {
                            await api.print({
                              request: request!,
                              mode: overprint ? "layer" : "page",
                              printer,
                            });
                          },
                        )
                      }
                    >
                      Печать{" "}
                      {overprint ? "только записей" : "выбранной страницы"} ↗
                    </button>
                  </section>
                  <div className="actions">
                    <button
                      className="button secondary"
                      onClick={() => setStep(3)}
                    >
                      Назад
                    </button>
                    <button
                      className="link-button"
                      disabled={!!busy}
                      onClick={() =>
                        void run("Сохраняем настройки…", async () => {
                          await savePrefs({ ...prefs, style });
                          setNotice(
                            "Стиль сохранён. Импортированные ФИО и отметки не сохранены.",
                          );
                        })
                      }
                    >
                      Запомнить стиль
                    </button>
                  </div>
                </>
              )}
            </div>
            {showPreview && (
              <aside className="preview-panel">
                <div className="preview-toolbar">
                  <div>
                    <strong>Страница {page}</strong>
                    <small>{pdf.pages.length} листов в оригинале · A4</small>
                  </div>
                  <div className="segmented">
                    <button
                      className={view === "before" ? "selected" : ""}
                      onClick={() => setView("before")}
                    >
                      До
                    </button>
                    <button
                      className={view === "after" ? "selected" : ""}
                      onClick={() => setView("after")}
                    >
                      После
                    </button>
                    <button
                      className={view === "layer" ? "selected" : ""}
                      disabled={!ready}
                      onClick={() => setView("layer")}
                    >
                      Только записи
                    </button>
                  </div>
                </div>
                <div
                  className="preview-scroll"
                  data-preview-status={
                    autoPreview.pending
                      ? "pending"
                      : autoPreview.error
                        ? "error"
                        : previewReady
                          ? "ready"
                          : "unavailable"
                  }
                >
                  <PdfPreview
                    onRendered={(bytes) => {
                      if (bytes === preview) setRenderedBytes(bytes);
                    }}
                    usedColumns={dates.length}
                    usedRows={matches.flatMap((m) =>
                      m.row === null ? [] : [m.row],
                    )}
                    updating={view !== "before" && autoPreview.pending}
                    bytes={previewBytes}
                    page={view === "before" || manual ? page! : 1}
                    geometry={geometry}
                    margin={cal.margin}
                    calibrating={manual}
                    points={points}
                    onPoint={(p) =>
                      setPoints((prev) =>
                        prev.length < 4 ? [...prev, p] : prev,
                      )
                    }
                    onError={setError}
                  />
                </div>
                <div className="preview-footer">
                  <span className="safe-dash" />
                  Безопасные поля: {cal.margin} мм{" "}
                  <span>Печать: 100%</span>
                </div>
              </aside>
            )}
          </div>
        </div>
      </main>
    </div>
  );
}
function Stats({
  stats,
  students,
  dates,
}: {
  stats: ReturnType<typeof summary>;
  students: number;
  dates: number;
}) {
  return (
    <div className="stats">
      <div>
        <strong>{students}</strong>
        <small>студентов</small>
      </div>
      <div>
        <strong>{dates}</strong>
        <small>пар</small>
      </div>
      <div>
        <strong className="green-text">{stats.present}</strong>
        <small>присутствий</small>
      </div>
      <div>
        <strong>{stats.absent}</strong>
        <small>отсутствий</small>
      </div>
      <div>
        <strong>{stats.empty}</strong>
        <small>пустых</small>
      </div>
    </div>
  );
}
function Dates({
  data,
  dates,
  setDates,
  capacity,
}: {
  data: Journal;
  dates: string[];
  setDates: (d: string[]) => void;
  capacity: number;
}) {
  return (
    <section className="card">
      <h3>Пары в журнале</h3>
      <p>
        Выбрано {dates.length} из {data.dates.length} · столбцов на листе — {capacity}
      </p>
      {dates.length > capacity && (
        <div className="inline-error">
          Все пары не помещаются. Выберите диапазон для этого листа, затем
          экспортируйте следующий диапазон отдельно.
        </div>
      )}
      <div className="date-chips">
        {data.dates.map((d) => (
          <label
            key={lessonKey(d)}
            className={dates.includes(lessonKey(d)) ? "chosen" : ""}
          >
            <input
              type="checkbox"
              checked={dates.includes(lessonKey(d))}
              onChange={(e) =>
                setDates(
                  e.target.checked
                    ? [...dates, lessonKey(d)].sort()
                    : dates.filter((x) => x !== lessonKey(d)),
                )
              }
            />
            <span>
              {dateLabel(lessonKey(d))}
              <small>{d.lessonType || "Без типа"}</small>
            </span>
          </label>
        ))}
      </div>
      <button
        className="link-button"
        onClick={() =>
          setDates(data.dates.slice(0, capacity).map(lessonKey))
        }
      >
        Выбрать первые {Math.min(capacity, data.dates.length)}
      </button>
      <span> · </span>
      <button
        className="link-button"
        onClick={() => setDates(data.dates.map(lessonKey))}
      >
        Все пары
      </button>
    </section>
  );
}
function StyleControls({
  style,
  setStyle,
}: {
  style: Style;
  setStyle: (s: Style) => void;
}) {
  return (
    <section className="card">
      <h2>Параметры заполнения</h2>
      <label className="toggle">
        <input
          type="checkbox"
          checked={style.writeDates}
          onChange={(e) => setStyle({ ...style, writeDates: e.target.checked })}
        />
        <span>Вписать даты</span>
      </label>
      <label className="toggle">
        <input
          type="checkbox"
          checked={style.addScores}
          onChange={(e) => setStyle({ ...style, addScores: e.target.checked })}
        />
        <span>Добавлять ненулевые баллы рядом с отметкой</span>
      </label>
      <p className="muted">
        Ноль и пустой балл не добавляются. Пустая посещаемость остаётся без
        отметки.
      </p>
      <label>
        Стиль почерка
        <Select
          value={style.style}
          onChange={(e) =>
            setStyle({ ...style, style: e.target.value as Style["style"] })
          }
        >
          <option value="careful">Аккуратный</option>
          <option value="lively">Живой</option>
          <option value="compact">Сдержанный</option>
        </Select>
      </label>
      <label>
        Насыщенность чернил · {Math.round(style.ink * 100)}%
        <input
          type="range"
          min="0.5"
          max="1.5"
          step="0.05"
          value={style.ink}
          onChange={(e) => setStyle({ ...style, ink: +e.target.value })}
        />
      </label>
      <div className="field-row">
        <label>
          Присутствие
          <input
            maxLength={3}
            value={style.presentSymbol}
            onChange={(e) =>
              setStyle({ ...style, presentSymbol: e.target.value })
            }
          />
        </label>
        <label>
          Отсутствие
          <input
            maxLength={3}
            value={style.absentSymbol}
            onChange={(e) =>
              setStyle({ ...style, absentSymbol: e.target.value })
            }
          />
        </label>
      </div>
      <p className="muted">Для этого бланка: точка «.» и кириллическая «н».</p>
    </section>
  );
}
function DataTable({ data }: { data: Journal }) {
  return (
    <div className="data-scroll">
      <table className="data-table">
        <thead>
          <tr>
            <th>ФИО</th>
            {data.dates.map((d) => (
              <th key={lessonKey(d)}>
                {dateLabel(lessonKey(d))}
                <small>{d.lessonType}</small>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {data.students.map((s) => {
            const entries = new Map(s.entries.map((e) => [lessonKey(e), e]));
            return <tr key={s.number}>
              <td>{s.fullName}</td>
              {data.dates.map((d) => {
                const e = entries.get(lessonKey(d))!;
                return (
                  <td key={lessonKey(d)}>
                    <span
                      className={e.attendance === "present" ? "green-text" : ""}
                    >
                      {e.rawAttendance ?? "—"}
                    </span>
                    <small>О: {e.rawScore ?? "пусто"}</small>
                  </td>
                );
              })}
            </tr>;
          })}
        </tbody>
      </table>
    </div>
  );
}
createRoot(document.getElementById("root")!).render(<App />);
