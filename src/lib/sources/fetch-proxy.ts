import { ProxyAgent, Socks5ProxyAgent, fetch as proxyFetch } from "undici";
import { env } from "@/lib/env";
import { setBlockedRetry } from "./util";

// Boards that 403 or drop the server's datacenter IP get one more try through FETCH_PROXY (WARP on the VM).
if (env.FETCH_PROXY) {
  const dispatcher = env.FETCH_PROXY.startsWith("socks") ? new Socks5ProxyAgent(env.FETCH_PROXY) : new ProxyAgent(env.FETCH_PROXY);
  setBlockedRetry((url, init) => proxyFetch(url, { ...(init as object), dispatcher }) as unknown as Promise<Response>);
}
