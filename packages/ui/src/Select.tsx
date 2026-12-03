import {
  Children,
  Fragment,
  isValidElement,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type KeyboardEvent,
} from "react";
import { createPortal } from "react-dom";
import "./select.css";

type Choice = { value: string; label: string; disabled: boolean };
interface Props {
  children: ReactNode;
  value?: string | number;
  defaultValue?: string | number;
  disabled?: boolean;
  id?: string;
  "aria-label"?: string;
  onChange?: (event: { target: { value: string } }) => void;
}
function text(node: ReactNode): string {
  if (node == null || typeof node === "boolean") return "";
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(text).join("");
  return isValidElement<{ children?: ReactNode }>(node)
    ? text(node.props.children)
    : "";
}
function choices(children: ReactNode): Choice[] {
  const result: Choice[] = [];
  Children.forEach(children, (child) => {
    if (
      !isValidElement<{
        value?: string | number;
        children?: ReactNode;
        disabled?: boolean;
      }>(child)
    )
      return;
    if (child.type === Fragment) result.push(...choices(child.props.children));
    else if (child.type === "option")
      result.push({
        value: String(child.props.value ?? text(child.props.children)),
        label: text(child.props.children),
        disabled: !!child.props.disabled,
      });
  });
  return result;
}
const normalise = (s: string) => s.toLowerCase().replace(/ё/g, "е");

/** A shared local select: keyboard navigation, search, and a menu outside clipped cards. */
export function Select(props: Props) {
  const options = choices(props.children);
  const [internal, setInternal] = useState(
    String(props.defaultValue ?? options[0]?.value ?? ""),
  );
  const value = String(props.value ?? internal);
  const chosen = options.find((o) => o.value === value);
  const [open, setOpen] = useState(false),
    [query, setQuery] = useState(""),
    [active, setActive] = useState(0);
  const [position, setPosition] = useState({
    left: 0,
    top: 0,
    width: 200,
    maxHeight: 300,
  });
  const trigger = useRef<HTMLButtonElement>(null),
    menu = useRef<HTMLDivElement>(null),
    search = useRef<HTMLInputElement>(null);
  const id = "select-" + useId().replace(/:/g, "");
  const filtered = options.filter((o) =>
    normalise(o.label).includes(normalise(query)),
  );
  const searchable = options.length > 8;
  function close(focus = false) {
    setOpen(false);
    setQuery("");
    if (focus) trigger.current?.focus();
  }
  function choose(option: Choice) {
    if (option.disabled) return;
    setInternal(option.value);
    props.onChange?.({ target: { value: option.value } });
    close(true);
  }
  function show() {
    if (props.disabled) return;
    setQuery("");
    setActive(
      Math.max(
        0,
        options.findIndex((o) => o.value === value),
      ),
    );
    setOpen(true);
  }
  useLayoutEffect(() => {
    if (!open) return;
    function place() {
      const r = trigger.current!.getBoundingClientRect();
      const roomBelow = window.innerHeight - r.bottom - 12,
        roomAbove = r.top - 12;
      const desired = Math.min(
        320,
        options.length * 36 + (searchable ? 54 : 12),
      );
      const above = roomBelow < Math.min(desired, 200) && roomAbove > roomBelow;
      const maxHeight = Math.max(
        90,
        Math.min(desired, above ? roomAbove : roomBelow),
      );
      setPosition({
        left: Math.max(8, Math.min(r.left, window.innerWidth - r.width - 8)),
        top: above ? r.top - maxHeight - 6 : r.bottom + 6,
        width: r.width,
        maxHeight,
      });
    }
    place();
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => {
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
    };
  }, [open, options.length, searchable]);
  useEffect(() => {
    if (!open) return;
    const outside = (e: PointerEvent) => {
      if (
        !trigger.current?.contains(e.target as Node) &&
        !menu.current?.contains(e.target as Node)
      )
        close();
    };
    document.addEventListener("pointerdown", outside);
    if (searchable) search.current?.focus();
    return () => document.removeEventListener("pointerdown", outside);
  }, [open, searchable]);
  useEffect(() => {
    if (props.disabled) close();
  }, [props.disabled]);
  useEffect(() => {
    if (open)
      document
        .getElementById(id + "-" + active)
        ?.scrollIntoView({ block: "nearest" });
  }, [active, open, id]);
  function key(e: KeyboardEvent) {
    if (e.key === "Escape") {
      if (open) {
        e.preventDefault();
        e.stopPropagation();
        close(true);
      }
      return;
    }
    if (e.key === "Tab") {
      close();
      return;
    }
    if (["ArrowDown", "ArrowUp", "Home", "End"].includes(e.key)) {
      e.preventDefault();
      if (!open) {
        show();
        return;
      }
      setActive((n) =>
        e.key === "Home"
          ? 0
          : e.key === "End"
            ? filtered.length - 1
            : Math.max(
                0,
                Math.min(
                  filtered.length - 1,
                  n + (e.key === "ArrowDown" ? 1 : -1),
                ),
              ),
      );
      return;
    }
    if (e.key === "Enter" || (e.key === " " && e.target === trigger.current)) {
      e.preventDefault();
      if (!open) show();
      else if (filtered[active]) choose(filtered[active]);
    }
  }
  return (
    <span className="select-control">
      <button
        ref={trigger}
        id={props.id}
        type="button"
        className="select-trigger"
        role="combobox"
        aria-label={props["aria-label"]}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        aria-activedescendant={
          open && !searchable ? `${id}-${active}` : undefined
        }
        disabled={props.disabled}
        onClick={() => (open ? close() : show())}
        onKeyDown={key}
      >
        <span>{chosen?.label || "Выберите значение"}</span>
        <svg
          width="14"
          height="14"
          viewBox="0 0 16 16"
          fill="none"
          aria-hidden="true"
        >
          <path
            d="m4 6 4 4 4-4"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      </button>
      {open &&
        createPortal(
          <div
            ref={menu}
            className="select-menu"
            style={position}
            onKeyDown={key}
          >
            {searchable && (
              <div className="select-search">
                <input
                  ref={search}
                  aria-label="Поиск в списке"
                  role="searchbox"
                  placeholder="Поиск…"
                  value={query}
                  onChange={(e) => {
                    setQuery(e.target.value);
                    setActive(0);
                  }}
                  aria-controls={id}
                  aria-activedescendant={
                    filtered[active] ? `${id}-${active}` : undefined
                  }
                />
              </div>
            )}
            <div
              id={id}
              role="listbox"
              aria-label={props["aria-label"] || "Варианты"}
              className="select-options"
            >
              {filtered.map((option, i) => (
                <div
                  id={`${id}-${i}`}
                  key={option.value}
                  role="option"
                  data-value={option.value}
                  aria-selected={option.value === value}
                  aria-disabled={option.disabled}
                  className={
                    "select-option " +
                    (i === active ? "active " : "") +
                    (option.value === value ? "selected" : "")
                  }
                  onPointerMove={() => setActive(i)}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => choose(option)}
                >
                  <span>{option.label}</span>
                  {option.value === value && (
                    <span className="select-check" aria-hidden="true">
                      ✓
                    </span>
                  )}
                </div>
              ))}
              {!filtered.length && (
                <div className="select-no-results">Нет совпадений</div>
              )}
            </div>
          </div>,
          document.body,
        )}
    </span>
  );
}
