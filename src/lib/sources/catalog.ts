import { arcSource, landingjobsSource, reedSource, simplyhiredSource, talentSource, ycSource } from "./aggregators";
import { arbeitnowSource } from "./arbeitnow";
import { ashbySource } from "./ashby";
import { bamboohrSource } from "./bamboohr";
import { baytSource } from "./bayt";
import { breezySource } from "./breezy";
import { jobspressoSource, nodeskSource, pythonorgSource, remotefirstSource, vuejobsSource } from "./feeds";
import { greenhouseSource } from "./greenhouse";
import { hnSource } from "./hn";
import { HTML_BOARDS } from "./html-boards";
import { leverSource } from "./lever";
import { linkedinSource } from "./linkedin";
import { pkCompaniesSource } from "./pk-companies";
import { PK_MORE } from "./pk-more";
import { brightspyreSource, careerokaySource, rozeeSource } from "./pakistan";
import { srSearchSource, workableSearchSource } from "./pk-apis";
import { himalayasSource, jobicySource, weworkremotelySource, workingnomadsSource } from "./remote-feeds";
import { remoteokSource } from "./remoteok";
import { recruiteeSource } from "./recruitee";
import { REMOTE_BOARDS } from "./remote-boards";
import { remotiveSource } from "./remotive";
import { simplifySource } from "./simplify";
import { smartrecruitersSource } from "./smartrecruiters";
import { TAB_BOARDS } from "./tab-boards";
import { teamtailorSource } from "./teamtailor";
import type { JobSource } from "./types";
import { workableSource } from "./workable";
import { workdaySource } from "./workday";
import { zohoSource } from "./zoho";

/**
 * Every source both the server and the extension can run (browser-safe: no Node, env or DB imports).
 * Adding a job board = write its file, add it here. The server list (index.ts), the extension and every UI read this.
 * Indeed is passed in: the server drives Playwright, the extension fetches with the user's cookies.
 */
export const catalog = (indeed: JobSource): JobSource[] => [
  // Pakistan & Gulf
  rozeeSource,
  baytSource,
  brightspyreSource,
  careerokaySource,
  workableSearchSource,
  srSearchSource,
  ...PK_MORE,
  pkCompaniesSource,
  // Global
  linkedinSource,
  indeed,
  talentSource,
  simplyhiredSource,
  reedSource,
  landingjobsSource,
  arbeitnowSource,
  // Remote
  remotiveSource,
  remoteokSource,
  himalayasSource,
  jobicySource,
  weworkremotelySource,
  workingnomadsSource,
  remotefirstSource,
  jobspressoSource,
  nodeskSource,
  arcSource,
  ...REMOTE_BOARDS,
  // Startups & tech
  ycSource,
  hnSource,
  simplifySource,
  pythonorgSource,
  vuejobsSource,
  // ATS boards
  greenhouseSource,
  leverSource,
  ashbySource,
  smartrecruitersSource,
  workableSource,
  breezySource,
  recruiteeSource,
  workdaySource,
  bamboohrSource,
  teamtailorSource,
  zohoSource,
  // Plain-HTML boards read by the generic card reader (Mustakbil, Jobz.pk, Job Bank…).
  ...HTML_BOARDS,
  // Real-browser boards: the extension opens these in background tabs.
  ...TAB_BOARDS,
];
