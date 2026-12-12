/** Extension settings, kept in chrome.storage.local ("settings"). Every page of the extension reads them from here. */

export interface ExtSettings {
  /** Run due searches from this browser in the background. Off until the person turns it on. */
  autoDiscover: boolean;
  /** Set once the person flips the background-search switch themselves. */
  autoChosen?: boolean;
  /** Minutes between background checks. */
  discoverEvery: number;
  /** Source ids this browser must not fetch (e.g. LinkedIn if you'd rather not). */
  skipSources: string[];
  /** Floating Jobingo button on job pages. */
  showWidget: boolean;
  /** Tabs opened by "Open and fill" fill themselves. */
  autoFillQueue: boolean;
  /** Fill new fields on multi-step forms (Workday, Easy Apply) after the first fill. */
  keepFilling: boolean;
  /** Ask the AI for questions the answer bank doesn't know. */
  useAi: boolean;
  /** Attach the best-matching CV to resume fields. */
  attachCv: boolean;
  /** Auto apply all: show the answers and count down before clicking Submit, with a Cancel button. */
  pauseBeforeSubmit: boolean;
  /** Default count for "Open and fill". */
  queueCount: number;
  /** Open sites that block robots (Glassdoor, ZipRecruiter, Wellfound...) in background tabs to read their jobs. */
  tabScan: boolean;
  /** Search LinkedIn as the signed-in user (more results; LinkedIn may limit accounts that automate, so off by default). */
  linkedinSignedIn: boolean;
}

export const DEFAULTS: ExtSettings = {
  autoDiscover: false,
  discoverEvery: 60,
  skipSources: [],
  showWidget: true,
  autoFillQueue: true,
  keepFilling: true,
  useAi: true,
  attachCv: true,
  pauseBeforeSubmit: true,
  queueCount: 5,
  tabScan: true,
  linkedinSignedIn: false,
};

export async function getSettings(): Promise<ExtSettings> {
  const { settings } = (await chrome.storage.local.get("settings")) as { settings?: Partial<ExtSettings> };
  const s = { ...DEFAULTS, ...(settings ?? {}) };
  // Older installs saved the old default (on, every 5 min) without anyone choosing it: manual until they switch it on.
  if (!s.autoChosen) Object.assign(s, { autoDiscover: false, discoverEvery: DEFAULTS.discoverEvery });
  return s;
}

export async function saveSettings(patch: Partial<ExtSettings>): Promise<ExtSettings> {
  const next = { ...(await getSettings()), ...patch, ...("autoDiscover" in patch ? { autoChosen: true } : {}) };
  await chrome.storage.local.set({ settings: next });
  return next;
}
