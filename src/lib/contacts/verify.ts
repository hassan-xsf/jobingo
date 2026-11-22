import { promises as dns } from "node:dns";
import net from "node:net";
import { randomBytes } from "node:crypto";

const publicDns = new dns.Resolver({ timeout: 5000, tries: 2 });
publicDns.setServers(["1.1.1.1", "8.8.8.8"]);

/** System resolver first; if it's broken (e.g. a local 127.0.0.1 stub refusing c-ares), public DNS. NODATA/NOTFOUND are real answers. */
async function resolveMx(domain: string) {
  try {
    return await dns.resolveMx(domain);
  } catch (err) {
    if (/ENODATA|ENOTFOUND/.test((err as NodeJS.ErrnoException).code ?? "")) throw err;
    return publicDns.resolveMx(domain);
  }
}

/** MX lookups, cached for the process (domains don't change MX often). */
const mxCache = new Map<string, Promise<string[]>>();

export function mxHosts(domain: string): Promise<string[]> {
  const d = domain.toLowerCase();
  let p = mxCache.get(d);
  if (!p) {
    p = resolveMx(d)
      .then((r) => r.sort((a, b) => a.priority - b.priority).map((x) => x.exchange).filter(Boolean))
      .catch(() => []);
    mxCache.set(d, p);
  }
  return p;
}

export async function hasMx(domain: string): Promise<boolean> {
  return (await mxHosts(domain)).length > 0;
}

export type ProbeResult = "valid" | "invalid" | "catch_all" | "unknown";

/**
 * Port 25 is blocked on most home ISPs and clouds. After the first connection that times out or is refused,
 * stop probing for the rest of the process so a contacts run doesn't spend 8s per address learning that again.
 */
let port25Blocked = false;
export const smtpProbeDisabled = () => port25Blocked;

/** One SMTP conversation: EHLO, MAIL FROM, then RCPT TO for each address. Codes per address, or null. */
async function rcpt(mx: string, addresses: string[], timeoutMs = 8000): Promise<{ code: number; text: string }[] | null> {
  return new Promise((resolve) => {
    const socket = net.createConnection({ host: mx, port: 25 });
    const codes: { code: number; text: string }[] = [];
    let buffer = "";
    let step = 0; // 0 greeting, 1 ehlo, 2 mail from, 3.. rcpt
    let connected = false;
    const done = (r: { code: number; text: string }[] | null) => {
      clearTimeout(timer);
      socket.removeAllListeners();
      socket.on("error", () => {});
      socket.end("QUIT\r\n");
      socket.destroy();
      resolve(r);
    };
    const timer = setTimeout(() => {
      if (!connected) port25Blocked = true;
      done(null);
    }, timeoutMs);
    socket.on("connect", () => (connected = true));
    socket.on("error", (err: NodeJS.ErrnoException) => {
      if (!connected && /ECONNREFUSED|ETIMEDOUT|EHOSTUNREACH|ENETUNREACH|EACCES/.test(err.code ?? "")) port25Blocked = true;
      done(null);
    });
    socket.on("data", (chunk) => {
      buffer += chunk.toString("utf8");
      // A reply is complete when a line has "NNN " (space, not dash) after the code.
      const lines = buffer.split(/\r?\n/);
      const last = lines.filter(Boolean).pop() ?? "";
      if (!/^\d{3} /.test(last)) return;
      buffer = "";
      const code = Number(last.slice(0, 3));
      if (step === 0) {
        if (code !== 220) return done(null);
        socket.write("EHLO jobingo.local\r\n");
      } else if (step === 1) {
        if (code !== 250) return done(null);
        socket.write("MAIL FROM:<verify@jobingo.local>\r\n");
      } else if (step === 2) {
        if (code !== 250) return done(null);
        socket.write(`RCPT TO:<${addresses[0]}>\r\n`);
      } else {
        codes.push({ code, text: last });
        if (codes.length === addresses.length) return done(codes);
        socket.write(`RCPT TO:<${addresses[codes.length]}>\r\n`);
      }
      step++;
    });
  });
}

/**
 * valid = server accepted the address and rejected a random one at the same domain.
 * catch_all = server accepts anything. invalid = 550-class rejection. unknown = couldn't tell.
 */
export async function smtpProbe(email: string): Promise<ProbeResult> {
  if (port25Blocked) return "unknown";
  const domain = email.split("@")[1];
  const [mx] = await mxHosts(domain);
  if (!mx) return "invalid";
  const fake = `zz${randomBytes(6).toString("hex")}@${domain}`;
  const codes = await rcpt(mx, [email, fake]);
  if (!codes) return "unknown";
  const [real, random] = codes;
  // A 5xx about our IP/reputation says nothing about the mailbox.
  if (/block|spam|policy|reputation|denied|5\.7\.\d/i.test(real.text)) return "unknown";
  if (real.code >= 500 && real.code < 600) return "invalid";
  if (real.code === 250 || real.code === 251) return random.code === 250 || random.code === 251 ? "catch_all" : "valid";
  return "unknown";
}
