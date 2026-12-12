import { pickOption, strongMatch } from "@/lib/apply/match";

/**
 * Runs in the page's own JS world (manifest "world": "MAIN"). react-select ignores synthetic (untrusted) clicks/keys on
 * some sites (Greenhouse), so we find the component instance through React's fiber and call selectOption() directly.
 * Protocol with content.ts: it sets data-jobingo-req='{"op":"options"|"select","value","query"}' on the <input> and
 * dispatches "jobingo-combo"; we answer in data-jobingo-res (JSON) when done.
 */

interface SelectInstance {
  props: {
    options?: unknown[];
    getOptionLabel?: (o: unknown) => string;
    loadOptions?: (q: string, cb: (o: unknown[]) => void) => Promise<unknown[]> | void;
    onInputChange?: (v: string, meta: { action: string; prevInputValue: string }) => void;
  };
  selectOption: (o: unknown) => void;
}

function instanceOf(el: Element): SelectInstance | null {
  const key = Object.keys(el).find((k) => k.startsWith("__reactFiber"));
  let f = key ? (el as unknown as Record<string, { stateNode?: unknown; return?: unknown }>)[key] : null;
  for (let d = 0; f && d < 80; d++) {
    const s = f.stateNode as SelectInstance | undefined;
    if (s && typeof s.selectOption === "function") return s;
    f = f.return as typeof f;
  }
  return null;
}

const flat = (opts: unknown[] = []) => opts.flatMap((o) => ((o as { options?: unknown[] })?.options ? (o as { options: unknown[] }).options : [o]));
const labelOf = (i: SelectInstance, o: unknown) => String(i.props.getOptionLabel ? i.props.getOptionLabel(o) : ((o as { label?: unknown })?.label ?? "")).trim();
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Options now, or after typing `query` (async lists: loadOptions, or a parent that fetches on input change). */
async function optionsFor(inst: SelectInstance, query: string): Promise<unknown[]> {
  let opts = flat(inst.props.options);
  if (opts.length || !query) return opts;
  if (inst.props.loadOptions) {
    opts = await new Promise<unknown[]>((resolve) => {
      const r = inst.props.loadOptions!(query, resolve);
      if (r && typeof (r as Promise<unknown[]>).then === "function") (r as Promise<unknown[]>).then(resolve, () => resolve([]));
      setTimeout(() => resolve([]), 5000);
    });
    return flat(opts);
  }
  inst.props.onInputChange?.(query, { action: "input-change", prevInputValue: "" });
  for (let t = 0; t < 4000 && !opts.length; t += 200) {
    await sleep(200);
    opts = flat(inst.props.options);
  }
  return opts;
}

document.addEventListener(
  "jobingo-combo",
  (e) => {
    const el = e.target as HTMLElement;
    let req: { op: string; value?: string; query?: string };
    try {
      req = JSON.parse(el.getAttribute("data-jobingo-req") ?? "{}");
    } catch {
      return;
    }
    const done = (res: unknown) => el.setAttribute("data-jobingo-res", JSON.stringify(res));
    const inst = instanceOf(el);
    if (!inst) return done({ noInstance: true });
    if (req.op === "options") return done({ options: flat(inst.props.options).map((o) => labelOf(inst, o)).slice(0, 80) });
    void (async () => {
      const opts = await optionsFor(inst, req.query ?? "");
      const labels = opts.map((o) => labelOf(inst, o));
      // Only the same thing, never a shared word ("Aalborg University" for "University of Texas").
      const loose = pickOption(req.value ?? "", labels);
      const pick = loose && strongMatch(req.value ?? "", loose) ? loose : null;
      if (pick) inst.selectOption(opts[labels.indexOf(pick)]);
      done({ chosen: pick });
    })().catch(() => done({ chosen: null }));
  },
  true,
);
